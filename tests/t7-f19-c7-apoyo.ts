/// <reference types="bun-types" />
// T7-F19-C7 — Apoyo de las pruebas de M85 y de la recuperación. SÓLO contra PostgreSQL local y efímero.
//   · Vive fuera de src/: los contratos estáticos tratan todo src/ que no sea *.test.ts como código de producción.
//   · Cada archivo crea sus propias bases con TODAS las migraciones: encender C7 o iniciar el registro no afecta a otras pruebas.
//   · `ejecutarFase` es un ejecutor DE PRUEBA, independiente del de la aplicación (src/lib/retencion-invitados): prueba la base por separado.
import { createHash, generateKeyPairSync, randomUUID } from "crypto"
import { Prisma, PrismaClient } from "@prisma/client"
import { AlmacenRegistroSimulado } from "@/lib/registro-decisiones/almacen"
import { NEUTRAL_NOTIFICATION_COPY } from "@/lib/notification-account-deletion"
import { abrirSobre, cerrarSobre, crearFirmante, type Firmante, type Llavero } from "@/lib/registro-decisiones/firma"
import { hashCuerpo, type CuerpoDecision, type Entorno, type TipoIntencion } from "@/lib/registro-decisiones/formato"
import { emitirLatido } from "@/lib/registro-decisiones/latidos"
import * as registro from "@/lib/registro-decisiones/registro"
import { anunciarDecision, usarIntencion, type ContextoRegistro } from "@/lib/registro-decisiones/registro"

// ------------------------------------------------------------------------------------------------ registro con claves de prueba

/** Claves Ed25519 nuevas en cada corrida: ninguna clave privada vive en el repositorio. */
export const nuevaClave = (): Firmante => crearFirmante(generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"))
export const CLAVE_A = nuevaClave()
export const CLAVE_B = nuevaClave()
const publica = (f: Firmante) => ({ id: f.id, publica: f.publica })

/** Almacenamiento en memoria más las claves de prueba: sirve como contexto completo del registro. */
export class RegistroDePrueba extends AlmacenRegistroSimulado implements ContextoRegistro {
  entorno: Entorno = "local"
  llavero: Llavero = [publica(CLAVE_A), publica(CLAVE_B)]
  firmantes: readonly Firmante[] = [CLAVE_A]
  get almacen() { return this }
  /** Copia con cambios, para simular alteraciones. */
  con(cambio: (m: Map<string, string>) => void) {
    const x = new RegistroDePrueba()
    x.entorno = this.entorno; x.llavero = this.llavero; x.firmantes = this.firmantes
    for (const [k, v] of this.objetos) x.objetos.set(k, v)
    cambio(x.objetos)
    return x
  }
}
export function cuerpoDe(m: Map<string, string>, clave: string): string {
  const s = abrirSobre(clave, m.get(clave)!, [publica(CLAVE_A), publica(CLAVE_B)])
  if (!s.ok) throw new Error(s.problema)
  return s.cuerpo
}
/** Guarda un cuerpo cualquiera, bien firmado: lo que podría hacer alguien con la clave privada. */
export const ponerFirmado = (m: Map<string, string>, clave: string, cuerpo: string, f = CLAVE_A) => m.set(clave, cerrarSobre(clave, cuerpo, f))

export const iniciarRegistro = (db: PrismaClient, entorno: Entorno) => registro.iniciarRegistro(db, { entorno, firmantes: [CLAVE_A] })
/** Una decisión cualquiera que no cambia datos de personas. */
export async function relleno(db: PrismaClient) {
  if (!(await registro.controlRegistro(db)).iniciadoEn) throw new registro.RegistroNoIniciadoError()
  await db.registroDecision.create({ data: { tipo: "control", sujetoId: "registro", datos: { campo: "prueba" } } })
}
/** Lo que hace el proceso del servidor en cada vuelta: sellar, exportar y latir. */
export async function sincronizarRegistro(db: PrismaClient, reg: ContextoRegistro) {
  await registro.sincronizarRegistro(db, reg)
  await emitirLatido(db, reg)
}
export { hashCuerpo, type CuerpoDecision }

export type Tx = Prisma.TransactionClient
export type Fase = "fase_a" | "fase_b" | "fase_c"

const conexion = process.env.DELIGO_TEST_DATABASE_URL ?? ""
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || conexion !== process.env.DATABASE_URL ||
  !/^postgres(?:ql)?:\/\/[^@]*@(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(conexion)) {
  throw new Error("Integración C7: requiere la base efímera local (DELIGO_EPHEMERAL_TEST_DB=1)")
}

const PREFIJO = `c7_${randomUUID().slice(0, 8)}`
export const urlDe = (base: string) => { const u = new URL(conexion); u.pathname = `/${base}`; return u.toString() }
const admin = new PrismaClient({ datasourceUrl: conexion, log: [] })
const clientes: PrismaClient[] = []
const bases: string[] = []

export function abrir(base: string): PrismaClient {
  const c = new PrismaClient({ datasourceUrl: urlDe(base), log: [] })
  clientes.push(c)
  return c
}

async function correr(orden: string[], env: Record<string, string> = {}) {
  const p = Bun.spawn(orden, { env: { ...process.env, ...env } as Record<string, string>, stdout: "pipe", stderr: "pipe" })
  const [salida, error, codigo] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  if (codigo !== 0) throw new Error(`${orden[0]} falló: ${(salida + error).slice(-600)}`)
}

/** Base nueva con todas las migraciones aplicadas por Prisma. Se usa como plantilla: no se escribe en ella. */
export async function crearPlantilla(): Promise<string> {
  const base = `${PREFIJO}_plantilla`
  await admin.$executeRawUnsafe(`CREATE DATABASE "${base}"`)
  bases.push(base)
  await correr([process.execPath, "--no-env-file", "run", "prisma", "migrate", "deploy", "--schema", "prisma/schema.prisma"], { DATABASE_URL: urlDe(base) })
  return base
}

/**
 * Copia completa de una base. El origen no puede tener conexiones. Con DELIGO_C7_PG_BIN usa pg_dump y pg_restore reales
 * (corrida local); sin él, CREATE DATABASE … TEMPLATE, que copia los mismos datos, funciones y triggers.
 */
export async function copiarBase(origen: string, nombre: string): Promise<string> {
  const base = `${PREFIJO}_${nombre}`
  const bin = process.env.DELIGO_C7_PG_BIN
  if (bin && !origen.endsWith("_plantilla")) {
    const archivo = `${process.env.DELIGO_C7_DIR ?? "."}/${base}.dump`
    const psqlUrl = (b: string) => urlDe(b).split("?")[0]
    await correr([`${bin}/pg_dump`, "-Fc", "-f", archivo, psqlUrl(origen)])
    await admin.$executeRawUnsafe(`CREATE DATABASE "${base}"`)
    bases.push(base)
    await correr([`${bin}/pg_restore`, "--exit-on-error", "--clean", "--if-exists", "-d", psqlUrl(base), archivo])
    return base
  }
  await admin.$executeRawUnsafe(`CREATE DATABASE "${base}" TEMPLATE "${origen}"`)
  bases.push(base)
  return base
}

/**
 * Limpieza con el mejor esfuerzo y tope de tiempo: cada DROP DATABASE fuerza un checkpoint y el servidor es efímero. Con
 * DELIGO_C7_CONSERVAR (corrida local, con varios archivos en paralelo) se dejan: las borra quien descarta el servidor.
 */
export async function borrarBasesDePrueba() {
  const limite = Date.now() + 40_000
  await Promise.all(clientes.map((c) => c.$disconnect().catch(() => {})))
  if (process.env.DELIGO_C7_CONSERVAR !== "1") for (const b of bases) if (Date.now() < limite) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${b}" WITH (FORCE)`)
  await admin.$disconnect()
}

export const sql = (t: Tx | PrismaClient, texto: string, ...v: unknown[]) => t.$executeRawUnsafe(texto, ...v)
export const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Prisma antepone al mensaje un fragmento del código que llamó, que puede nombrar otros códigos: vale el último. */
export function codigoDe(e: unknown): string {
  const x = e as { message?: unknown; meta?: unknown }
  const texto = String(x?.message ?? e)
  return texto.match(/DELIGO_[A-Z0-9]+_[A-Z_]+/g)?.at(-1) ?? (x?.meta ? `${texto} ${JSON.stringify(x.meta)}` : texto).slice(-300)
}
export async function codigo(p: Promise<unknown>): Promise<string> {
  try { await p; return "ok" } catch (e) { return codigoDe(e) }
}

// ------------------------------------------------------------------------------------------------ datos ficticios

export const TEXTOS = { alias: "ZALIASZ", direccion: "ZDIRECCIONZ", referencia: "ZREFERENCIAZ", nota: "ZNOTAZ", mensaje: "ZMENSAJEZ", archivo: "ZARCHIVOZ.pdf", motivo: "ZMOTIVOZ" }

export async function negocio(db: PrismaClient): Promise<string> {
  const slug = `neg-${randomUUID().slice(0, 8)}`
  return (await db.negocio.create({ data: { nombre: slug, slug, usuario: slug, email: `${slug}@example.test`, password: "fixture", aprobado: true } })).id
}

export async function cuenta(db: PrismaClient, id = `cli-${randomUUID()}`): Promise<string> {
  await db.cliente.create({ data: { id, nombre: `Nombre ${id}`, email: `${id}@example.test`, telefono: "" } })
  return id
}

export async function sesion(db: PrismaClient): Promise<string> {
  const id = `ses-${randomUUID()}`
  await db.sesionInvitado.create({ data: { id, tokenHash: createHash("sha256").update(id).digest("hex"), expiraSinPedidosEn: new Date(Date.now() + 86_400_000) } })
  return id
}

export const DIA = 86_400_000

/** Pedido invitado con todos los datos que alcanza la fase B: destino, notas, motivo, eventos, auditoría, avisos, cobertura, intento y chat. */
export async function pedidoInvitado(db: PrismaClient, negocioId: string, p: { cerradoHaceMs?: number; sesionId?: string; sinAcceso?: boolean } = {}) {
  const id = `ped-${randomUUID()}`
  const sesionId = p.sesionId ?? (await sesion(db))
  const cerrado = p.cerradoHaceMs !== undefined
  const idempotencyKey = randomUUID()
  const preparadoEn = new Date()
  await db.pedido.create({
    data: {
      id, negocioId, negocioSlug: "slug", negocioNombre: "negocio", clienteNombre: TEXTOS.alias, clienteTelefono: "", direccion: TEXTOS.direccion,
      referencia: TEXTOS.referencia, lat: -34.7, lng: -58.7, notas: TEXTOS.nota, total: 1234.5, totalProductos: 1234.5, metodoEntrega: "delivery",
      estado: cerrado ? "entregado" : "recibido", entregadoFecha: cerrado ? new Date(Date.now() - p.cerradoHaceMs!) : null,
      idempotencyKey, idempotencyFingerprint: createHash("sha256").update(id).digest("hex"), canceladoMotivo: TEXTOS.motivo,
    },
  })
  await db.pedidoEvento.create({ data: { pedidoId: id, estado: "entregado", nota: TEXTOS.motivo } })
  await db.auditLog.create({ data: { userId: negocioId, userType: "negocio", accion: "pedido.estado_cambiado", recurso: "pedido", recursoId: id, detalle: JSON.stringify({ estadoNuevo: "entregado", nota: TEXTOS.motivo }) } })
  await db.notificacion.createMany({ data: (["new_order", "order_update", "new_delivery", "chat"] as const).map((tipo) => ({ userId: negocioId, userType: "negocio", tipo, titulo: TEXTOS.alias, cuerpo: TEXTOS.direccion, pedidoId: id })) })
  await db.evaluacionCobertura.create({ data: { negocioId, modo: "OBSERVE", metodo: "domicilio", resultado: "permitido", motivo: "ok", lectura: "valida", precisionMetros: 12, distanciaBordeMetros: 34, negocioConfigurado: true, pedidoId: id, grupoIntento: "0123456789abcdef" } })
  await db.intentoCompraInvitado.create({ data: { negocioId, idempotencyKey, sesionId, preparacionId: randomUUID(), huella: "d".repeat(64), preparadoEn, venceEn: new Date(preparadoEn.getTime() + 15 * 60_000) } })
  await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: sesionId } })
  if (!p.sinAcceso) {
    await db.accesoPedidoInvitado.create({ data: { pedidoId: id, sesionId } })
    await db.claveRecuperacionInvitado.create({ data: { pedidoId: id, digest: createHash("sha256").update(randomUUID()).digest("hex"), versionSecreto: "0123456789abcdef", emitidaPorSesionId: sesionId } })
  }
  const mensaje = await db.chatMensaje.create({
    data: { pedidoId: id, remitente: "cliente", texto: TEXTOS.mensaje, autorInvitado: true, autorTipo: "invitado", autorRef: sesionId, claveIdempotencia: randomUUID(), huellaIdempotencia: "a".repeat(64) },
  })
  await db.chatMensaje.create({ data: { pedidoId: id, remitente: "vendedor", texto: "del negocio", autorTipo: "negocio", autorRef: negocioId } })
  return { id, sesionId, mensajeId: mensaje.id }
}

/** Adjunto en un estado cualquiera, sin recorrer sus transiciones (los CHECK sí se aplican). */
export async function adjunto(db: PrismaClient, p: { id: string; sesionId: string; mensajeId: string }, estado: "eliminado" | "vinculado") {
  const id = `adj-${randomUUID()}`
  await db.$transaction(async (tx) => {
    await sql(tx, `SET LOCAL session_replication_role = replica`)
    await sql(tx, `INSERT INTO "adjuntos_chat" ("id", "pedidoId", "mensajeId", "origen", "autorTipo", "autorRef", "idempotencyKey", "huella", "tipo", "mimeType",
        "bytes", "bytesReservados", "sha256", "storageKey", "nombrePresentacion", "estado", "subidaLeaseVersion", "creadoEn", "subidoEn", "vinculadoEn", "eliminadoEn")
      VALUES ($1, $2, $3, 'subida', 'invitado', $4, gen_random_uuid(), repeat('b', 64), 'pdf', 'application/pdf', 10, 10, repeat('c', 64), $5, $6, $7, 1,
        now() - interval '90 days', now() - interval '90 days', now() - interval '90 days', $8)`,
      id, p.id, p.mensajeId, p.sesionId, `chat-adjuntos/${id}`, TEXTOS.archivo, estado, estado === "eliminado" ? new Date() : null)
    if (estado === "eliminado") {
      await sql(tx, `INSERT INTO "chat_attachment_deletion_jobs" ("id", "provider", "resourceType", "identifier", "adjuntoId", "reclamadoEn")
        VALUES (gen_random_uuid(), 'cloudinary_privado', 'raw', $2, $1, now())`, id, `chat-adjuntos/${id}`)
    }
  })
  return id
}

// ------------------------------------------------------------------------------------------------ encendido y fases

export interface Plazos { acceso: number; datos: number; vinculos: number; auditoria: number; negocio?: boolean }

/** Anota una simulación como la aplicación: con su constancia, en la misma transacción (M91). `hace`: horas de antigüedad, salteando los triggers. */
export async function simulada(db: PrismaClient, hace = 0) {
  await db.$transaction(async (tx) => {
    const { version } = await tx.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })
    const a = await tx.auditLog.create({ data: { userId: "prueba", userType: "sistema", accion: "retencion_invitados.simulacion", recurso: "retencion_invitados", recursoId: "1", detalle: JSON.stringify({ valida: true, version }) } })
    if (hace > 0) await sql(tx, `SET LOCAL session_replication_role = replica`)
    await tx.retencionInvitadosControl.update({ where: { id: 1 }, data: { ultimaSimulacionEn: new Date(Date.now() - hace * 3_600_000), simulacionVersion: version, simulacionAuditoriaId: a.id } })
  })
}

export async function encender(db: PrismaClient, p: Plazos) {
  if (!(await db.registroControl.findUniqueOrThrow({ where: { id: 1 } })).iniciadoEn) await iniciarRegistro(db, "local")
  await db.retencionInvitadosControl.update({ where: { id: 1 }, data: { modo: "APAGADO" } })
  await db.retencionInvitadosControl.update({
    where: { id: 1 },
    data: { modo: "SIMULACION", diasAcceso: p.acceso, diasDatos: p.datos, diasVinculos: p.vinculos, diasAuditoria: p.auditoria, enmascararNegocio: p.negocio ?? false },
  })
  await simulada(db)
  await db.retencionInvitadosControl.update({ where: { id: 1 }, data: { modo: "ACTIVO" } })
}

/**
 * Cambios de cada fase, en el orden de bloqueo del diseño (§6.2). Sin la marca, para probar fases incompletas.
 * `negocio`: política sobre los mensajes del negocio; por defecto la vigente. Al reaplicar se pasa la histórica.
 */
export async function cambiosDeFase(tx: Tx, pedidoId: string, fase: Fase, negocio?: boolean) {
  await sql(tx, `SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, pedidoId)
  await sql(tx, `SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = $1 FOR NO KEY UPDATE`, pedidoId)
  if (fase === "fase_a") {
    await sql(tx, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'retencion' WHERE "pedidoId" = $1 AND "revocadoEn" IS NULL`, pedidoId)
    await sql(tx, `DELETE FROM "reservas_canje_invitado" WHERE "claveId" IN (SELECT "id" FROM "claves_recuperacion_invitado" WHERE "pedidoId" = $1)`, pedidoId)
    await sql(tx, `UPDATE "claves_recuperacion_invitado" SET "estado" = 'REVOCADA', "revocadaEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'retencion' WHERE "pedidoId" = $1 AND "estado" = 'ACTIVA'`, pedidoId)
  } else if (fase === "fase_b") {
    await sql(tx, `UPDATE "pedidos" SET "clienteNombre" = CASE WHEN "clienteNombre" = 'Usuario eliminado' THEN "clienteNombre" ELSE 'Invitado' END, "clienteTelefono" = '',
      "direccion" = NULL, "referencia" = NULL, "lat" = NULL, "lng" = NULL, "notas" = NULL, "idempotencyFingerprint" = NULL, "canceladoMotivo" = NULL, "chatRevision" = "chatRevision" + 1 WHERE "id" = $1`, pedidoId)
    await sql(tx, `UPDATE "pedido_eventos" SET "nota" = '' WHERE "pedidoId" = $1`, pedidoId)
    await sql(tx, `UPDATE "audit_logs" SET "detalle" = jsonb_set("detalle"::jsonb, '{nota}', '""')::text WHERE "recurso" = 'pedido' AND "recursoId" = $1 AND "detalle" LIKE '%"nota"%'`, pedidoId)
    for (const [tipo, neutro] of Object.entries(NEUTRAL_NOTIFICATION_COPY)) {
      await sql(tx, `UPDATE "notificaciones" SET "titulo" = $3, "cuerpo" = $4 WHERE "pedidoId" = $1 AND "tipo" = $2 AND "userType" <> 'cliente'`, pedidoId, tipo, neutro.titulo, neutro.cuerpo)
    }
    await sql(tx, `UPDATE "evaluaciones_cobertura" SET "precisionMetros" = NULL, "distanciaBordeMetros" = NULL, "grupoIntento" = NULL WHERE "pedidoId" = $1`, pedidoId)
    await sql(tx, `DELETE FROM "intentos_compra_invitado" i USING "pedidos" p WHERE p."id" = $1 AND i."negocioId" = p."negocioId" AND i."idempotencyKey"::text = p."idempotencyKey"`, pedidoId)
    if (negocio ?? (await tx.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })).enmascararNegocio) {
      await sql(tx, `UPDATE "chat_mensajes" SET "texto" = 'Mensaje no disponible', "enmascaradoEn" = COALESCE("enmascaradoEn", "fn_c3_ahora_utc"()),
        "claveIdempotencia" = NULL, "huellaIdempotencia" = NULL WHERE "pedidoId" = $1 AND "remitente" <> 'cliente'`, pedidoId)
    }
    await sql(tx, `UPDATE "chat_mensajes" SET "texto" = 'Mensaje no disponible', "archivoNombre" = NULL, "enmascaradoEn" = COALESCE("enmascaradoEn", "fn_c3_ahora_utc"()),
      "claveIdempotencia" = NULL, "huellaIdempotencia" = NULL WHERE "pedidoId" = $1 AND "autorTipo" = 'invitado'`, pedidoId)
    await sql(tx, `UPDATE "adjuntos_chat" SET "nombrePresentacion" = NULL, "huella" = CASE WHEN "huella" IS NOT NULL THEN repeat('0', 64) END,
      "sha256" = CASE WHEN "sha256" IS NOT NULL THEN repeat('0', 64) END WHERE "pedidoId" = $1 AND "estado" IN ('eliminado', 'rechazado')`, pedidoId)
  } else {
    await sql(tx, `DELETE FROM "accesos_pedido_invitado" WHERE "pedidoId" = $1`, pedidoId)
    await sql(tx, `DELETE FROM "claves_recuperacion_invitado" WHERE "pedidoId" = $1`, pedidoId)
    const seudonimo = `anon-${randomUUID()}`
    await sql(tx, `UPDATE "chat_mensajes" SET "autorRef" = $2 WHERE "pedidoId" = $1 AND "autorTipo" = 'invitado'`, pedidoId, seudonimo)
    await sql(tx, `UPDATE "adjuntos_chat" SET "autorRef" = $2 WHERE "pedidoId" = $1 AND "autorTipo" = 'invitado'`, pedidoId, seudonimo)
    await sql(tx, `UPDATE "operaciones_adjunto_chat" SET "actorRef" = $2 WHERE "pedidoId" = $1 AND "actorTipo" = 'invitado'`, pedidoId, seudonimo)
    await sql(tx, `UPDATE "audit_logs" SET "detalle" = jsonb_set("detalle"::jsonb, '{sesionInvitadaId}', to_jsonb($2::text))::text
      WHERE "recurso" = 'pedido' AND "recursoId" = $1 AND "detalle" LIKE '%"sesionInvitadaId"%'`, pedidoId, seudonimo)
  }
}

export const COLUMNA: Record<Fase, string> = { fase_a: "accesoCerradoEn", fase_b: "sanitizadoEn", fase_c: "desvinculadoEn" }

export async function marcar(tx: Tx | PrismaClient, pedidoId: string, fase: Fase) {
  const extra = fase === "fase_c" ? `, "sesionOrigenId" = 'anon-' || gen_random_uuid()` : ""
  await sql(tx, `UPDATE "pedidos_invitado" SET "${COLUMNA[fase]}" = "fn_c3_ahora_utc"()${extra} WHERE "pedidoId" = $1`, pedidoId)
}

export async function faseEn(tx: Tx, pedidoId: string, fase: Fase, negocio?: boolean) {
  // Mismo candado que los triggers, tomado antes que cualquier fila (diseño §6.2).
  await sql(tx, `SELECT "fn_c7_candado"(false)`)
  await cambiosDeFase(tx, pedidoId, fase, negocio)
  await marcar(tx, pedidoId, fase)
}

/** Mismos efectos y orden que la vinculación de C6, sin su autenticación. */
export async function vincular(tx: Tx, p: { id: string; sesionId: string }, clienteId: string) {
  await sql(tx, `SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, p.id)
  await sql(tx, `UPDATE "pedidos" SET "clienteId" = $2 WHERE "id" = $1`, p.id, clienteId)
  await sql(tx, `UPDATE "pedidos_invitado" SET "vinculadoClienteId" = $2, "vinculadoEn" = "fn_c3_ahora_utc"() WHERE "pedidoId" = $1`, p.id, clienteId)
  await sql(tx, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'vinculacion' WHERE "pedidoId" = $1 AND "revocadoEn" IS NULL`, p.id)
  await sql(tx, `UPDATE "claves_recuperacion_invitado" SET "estado" = 'REVOCADA', "revocadaEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'vinculacion' WHERE "pedidoId" = $1 AND "estado" = 'ACTIVA'`, p.id)
  await sql(tx, `UPDATE "chat_mensajes" SET "borradoConClienteId" = $2 WHERE "pedidoId" = $1 AND "autorTipo" = 'invitado' AND "autorRef" = $3 AND "enmascaradoEn" IS NULL`, p.id, clienteId, p.sesionId)
}

/** Recorrido completo: intención exportada → transacción con la fase → decisión escrita por el trigger. */
export async function ejecutarFase(db: PrismaClient, almacen: ContextoRegistro, pedidoId: string, fase: Fase, dentro?: (tx: Tx) => Promise<unknown>) {
  await conIntencion(db, almacen, fase, pedidoId, async (tx) => { await faseEn(tx, pedidoId, fase); await dentro?.(tx) })
}

export async function conIntencion(db: PrismaClient, almacen: ContextoRegistro, tipo: TipoIntencion, sujetoId: string, fn: (tx: Tx) => Promise<unknown>) {
  const intencion = await anunciarDecision(db, almacen, tipo, sujetoId)
  await db.$transaction(async (tx) => { await usarIntencion(tx, intencion); await fn(tx) },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10_000, timeout: 30_000 })
  return intencion
}

export async function esperarBloqueadas(db: PrismaClient, n: number) {
  for (let i = 0; i < 200; i++) {
    const [r] = await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
    if (r.n >= n) return
    await pausa(25)
  }
  throw new Error(`no se llegó a ${n} conexiones en espera`)
}

/** Retención cargada por SQL, con fechas elegidas: los días son relativos a hoy. */
export async function retencion(t: Tx | PrismaClient, pedidoId: string, p: { desde: number; hasta: number; alcance?: "pedido" | "seleccion"; id?: string }) {
  const id = p.id ?? `ret-${randomUUID()}`
  await sql(t, `INSERT INTO "retenciones_pedido" ("id", "pedidoId", "motivo", "alcance", "desde", "hasta", "creadaPor") VALUES ($1, $2, 'reclamo', $3, $4, $5, 'admin')`,
    id, pedidoId, p.alcance ?? "pedido", new Date(Date.now() + p.desde * DIA), new Date(Date.now() + p.hasta * DIA))
  return id
}

export async function buscarEnTodaLaBase(db: PrismaClient, valor: string): Promise<string[]> {
  const tablas = await db.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`
  const consulta = tablas.map(({ t }) => `SELECT '${t}' AS t FROM "${t}" x WHERE x::text LIKE '%' || $1 || '%'`).join(" UNION ")
  return (await db.$queryRawUnsafe<Array<{ t: string }>>(`SELECT t FROM (${consulta}) q ORDER BY 1`, valor)).map((f) => f.t)
}

/** Huella del contenido completo de cada tabla: dos iguales significan que no cambió ninguna fila de ninguna columna. */
export async function foto(db: PrismaClient, tablas?: string[]): Promise<Record<string, string>> {
  const nombres = tablas ?? (await db.$queryRaw<Array<{ t: string }>>`SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`).map((f) => f.t)
  const consulta = nombres.map((t) => `SELECT '${t}' AS t, count(*) || ':' || COALESCE(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM "${t}" x`).join(" UNION ALL ")
  return Object.fromEntries((await db.$queryRawUnsafe<Array<{ t: string; h: string }>>(consulta)).map((f) => [f.t, f.h]))
}
