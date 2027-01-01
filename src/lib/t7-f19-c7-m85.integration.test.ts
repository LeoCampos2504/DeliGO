/// <reference types="bun-types" />
// T7-F19-C7 etapa 1: M85 sobre PostgreSQL efímero, en bases propias con todas las migraciones.
//   V · verificador, estado inicial apagado y control del encendido.
//   F · fases A → B → C: recorrido completo, orden, plazos, fases incompletas, retenciones, adjuntos y no reapertura.
//   E · las excepciones de M80, M82 y M84 no sirven fuera de su fase.
//   K · concurrencia: apagado, retención, acceso y mensaje en ambos órdenes.
//   R · registro de decisiones: triggers, intención, sellado, exportación, cortes, duplicados y conflicto.
// El ejecutor de las fases es de prueba (tests/t7-f19-c7-apoyo.ts): el de la aplicación es la etapa 2.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import type { PrismaClient } from "@prisma/client"
import { verificarM80 } from "@/lib/adjuntos-chat/verificador-m80"
import { verificarM82 } from "@/lib/adjuntos-chat/verificador-m82"
import { NEUTRAL_NOTIFICATION_COPY } from "@/lib/notification-account-deletion"
import { claveDecision, hashCuerpo, prefijoDecisiones, verificarCadena } from "@/lib/registro-decisiones/formato"
import {
  abrir, adjunto, borrarBasesDePrueba, buscarEnTodaLaBase, cambiosDeFase, COLUMNA, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, DIA,
  ejecutarFase, encender, esperarBloqueadas, faseEn, marcar, negocio, pausa, pedidoInvitado, retencion, simulada, sql, TEXTOS, vincular, type Fase, type Tx,
  cuerpoDe, iniciarRegistro, RegistroDePrueba, relleno, sincronizarRegistro,
} from "../../tests/t7-f19-c7-apoyo"
import { anularIntencion, anunciarDecision, controlRegistro, exportarPendientes, RegistroConflictoError, RegistroNoIniciadoError, sellarPendientes, usarIntencion } from "@/lib/registro-decisiones/registro"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"

setDefaultTimeout(120_000)

const FASES: Fase[] = ["fase_a", "fase_b", "fase_c"]
let plantilla: string
let db: PrismaClient // C7 encendido, sólo en esta base
let neg: string
const almacen = new RegistroDePrueba()
let numero = 0
const baseNueva = async () => abrir(await copiarBase(plantilla, `b${++numero}`))

beforeAll(async () => {
  plantilla = await crearPlantilla()
  db = await baseNueva()
  neg = await negocio(db)
  await encender(db, { acceso: 30, datos: 60, vinculos: 90, auditoria: 0 })
})
afterAll(borrarBasesDePrueba)

const viejo = (p: { sesionId?: string } = {}) => pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA, ...p })
const fase = (id: string, f: Fase, dentro?: (tx: Tx) => Promise<unknown>) => codigo(ejecutarFase(db, almacen, id, f, dentro))
async function hasta(id: string, f: Fase) {
  for (const x of FASES) { expect(await fase(id, x)).toBe("ok"); if (x === f) return }
}
const decisiones = (c: PrismaClient, sujetoId: string) =>
  c.registroDecision.findMany({ where: { sujetoId }, orderBy: { id: "asc" } })

// ------------------------------------------------------------------------------------------------ V

test("V1 · M85 completa, apagada y sin plazos; el verificador detecta un trigger apagado y una función cambiada", async () => {
  const c = await baseNueva()
  const r = await verificarM85(c)
  expect(r).toMatchObject({ ok: true, apagadoPorDefecto: true, funcionesDistintas: [], triggersFaltantesODeshabilitados: [], pendientes: { sinSellar: 0, sinExportar: 0, intencionesAbiertas: 0 } })
  expect((await verificarM80(c)).ok).toBe(true)
  expect((await verificarM82(c)).ok).toBe(true)
  await sql(c, `ALTER TABLE "pedidos_invitado" DISABLE TRIGGER "c7_marcas"`)
  await sql(c, `CREATE OR REPLACE FUNCTION "fn_c7_impedimento"(p_pedido TEXT, p_fase TEXT) RETURNS TEXT LANGUAGE sql AS 'SELECT NULL::text'`)
  expect(await verificarM85(c)).toMatchObject({ ok: false, triggersFaltantesODeshabilitados: ["pedidos_invitado.c7_marcas"], funcionesDistintas: ["fn_c7_impedimento"] })
})

test("V2 · apagada, ninguna fase se ejecuta aunque el pedido sea viejo y la intención esté exportada", async () => {
  const c = await baseNueva()
  const p = await pedidoInvitado(c, await negocio(c), { cerradoHaceMs: 900 * DIA })
  const s = new RegistroDePrueba()
  expect(await codigo(ejecutarFase(c, s, p.id, "fase_a"))).toBe("REGISTRO_NO_INICIADO")
  await iniciarRegistro(c, "local")
  for (const f of FASES) expect(await codigo(ejecutarFase(c, s, p.id, f))).toBe(f === "fase_a" ? "DELIGO_C7_APAGADO" : "DELIGO_C3_AUTORIA_INMUTABLE")
  expect(await buscarEnTodaLaBase(c, TEXTOS.direccion)).toEqual(["notificaciones", "pedidos"])
})

test("V3 · encender exige registro, plazos y una simulación reciente; en ACTIVO los plazos no cambian", async () => {
  const c = await baseNueva()
  const poner = (data: object) => codigo(c.retencionInvitadosControl.update({ where: { id: 1 }, data }))
  const plazos = { diasAcceso: 30, diasDatos: 60, diasVinculos: 90, diasAuditoria: 30, enmascararNegocio: false }
  expect(await poner({ modo: "ACTIVO" })).toBe("DELIGO_C7_SIN_SIMULACION")
  expect(await poner({ modo: "SIMULACION" })).toBe("ok")
  await simulada(c, 25)
  expect(await poner({ modo: "ACTIVO" })).toBe("DELIGO_C7_SIN_SIMULACION")
  await simulada(c)
  expect(await poner({ modo: "ACTIVO" })).toBe("DELIGO_C7_SIN_REGISTRO")
  await iniciarRegistro(c, "local")
  expect(await poner({ modo: "ACTIVO" })).toContain("retencion_invitados_control_activo_check")
  expect(await poner({ ...plazos, diasAcceso: 29 })).toContain("retencion_invitados_control_plazos_check")
  expect(await poner({ ...plazos, modo: "ACTIVO", ultimaSimulacionEn: new Date() })).toBe("DELIGO_C7_SIN_SIMULACION") // M90: la simulación no es de esos plazos
  expect([await poner(plazos), await poner({ modo: "ACTIVO" })]).toEqual(["ok", "DELIGO_C7_SIN_SIMULACION"])
  expect(await poner({ modo: "ACTIVO", ultimaSimulacionEn: new Date() })).toBe("DELIGO_C7_SIMULACION_INVALIDA") // M91: no se puede declarar a mano
  await simulada(c)
  expect(await poner({ modo: "ACTIVO" })).toBe("ok")
  expect(await poner({ diasDatos: 1 })).toBe("DELIGO_C7_PLAZOS_EN_ACTIVO")
  expect(await poner({ modo: "APAGADO" })).toBe("ok")
  expect((await decisiones(c, "retencion_invitados")).map((d) => (d.datos as { valor: string }).valor)).toEqual(["SIMULACION", "ACTIVO", "APAGADO"])
  expect(await codigo(c.retencionInvitadosControl.deleteMany())).toBe("DELIGO_RD_PERMANENTE")
})

// ------------------------------------------------------------------------------------------------ F

test("F1 · A → B → C completo: sin datos personales ni sesión en ninguna tabla; el resto del pedido no cambia", async () => {
  const p = await viejo()
  const hermano = await viejo({ sesionId: p.sesionId })
  await adjunto(db, p, "eliminado")
  await db.auditLog.create({ data: { userId: "x", userType: "cliente", accion: "pedido.prueba", recurso: "pedido", recursoId: p.id, detalle: JSON.stringify({ sesionInvitadaId: p.sesionId, estado: "e" }), ip: "" } })
  const antes = await db.pedido.findUniqueOrThrow({ where: { id: p.id } })
  const hermanoAntes = await db.pedido.findUniqueOrThrow({ where: { id: hermano.id } })
  await hasta(p.id, "fase_c")

  const b = await db.pedido.findUniqueOrThrow({ where: { id: p.id } })
  expect(b).toEqual({ ...antes, clienteNombre: "Invitado", direccion: null, referencia: null, lat: null, lng: null, notas: null, canceladoMotivo: null, idempotencyFingerprint: null, chatRevision: b.chatRevision })
  const inv = await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p.id } })
  expect([inv.accesoCerradoEn, inv.ultimaRevocacionEn, inv.sanitizadoEn, inv.desvinculadoEn].every(Boolean)).toBe(true)
  // La sesión queda sólo en su propia fila y en el hermano; del pedido no queda nada que lleve a ella.
  for (const tabla of ["chat_mensajes", "adjuntos_chat", "accesos_pedido_invitado", "claves_recuperacion_invitado", "pedidos_invitado", "audit_logs"]) {
    const columna = tabla === "audit_logs" ? "recursoId" : "pedidoId"
    const filas = await db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "${tabla}" x WHERE "${columna}" = $1 AND x::text LIKE '%' || $2 || '%'`, p.id, p.sesionId)
    expect([tabla, filas.length]).toEqual([tabla, 0])
  }
  const textos = await db.$queryRawUnsafe<Array<{ t: string }>>(`SELECT x::text AS t FROM "chat_mensajes" x WHERE "pedidoId" = $1 UNION ALL SELECT x::text FROM "adjuntos_chat" x WHERE "pedidoId" = $1`, p.id)
  for (const t of textos) for (const dato of [TEXTOS.mensaje, TEXTOS.archivo, "a".repeat(64), "b".repeat(64), "c".repeat(64)]) expect(t.t).not.toContain(dato)
  expect(await db.pedido.findUniqueOrThrow({ where: { id: hermano.id } })).toEqual(hermanoAntes)
  expect(await db.accesoPedidoInvitado.count({ where: { pedidoId: hermano.id, revocadoEn: null } })).toBe(1)
  expect((await decisiones(db, p.id)).map((d) => [d.tipo, d.intencionId !== null, d.datos])).toEqual(FASES.map((f) => [f, true, f === "fase_b" ? { enmascararNegocio: false } : {}]))
  expect(await verificarM85(db)).toMatchObject({ ok: true, apagadoPorDefecto: false })
  expect((await verificarM80(db)).ok).toBe(true)
  expect((await verificarM82(db)).ok).toBe(true)
})

test("F2 · el orden no se puede saltear, las marcas nacen vacías y no se reescriben", async () => {
  const p = await viejo()
  expect(await fase(p.id, "fase_b")).toBe("DELIGO_C7_ORDEN")
  expect(await fase(p.id, "fase_c")).toBe("DELIGO_C7_ORDEN")
  await hasta(p.id, "fase_a")
  expect(await fase(p.id, "fase_c")).toBe("DELIGO_C7_ORDEN")
  await hasta((await viejo()).id, "fase_c")
  for (const valor of ["NULL", "now()"]) expect(await codigo(sql(db, `UPDATE "pedidos_invitado" SET "accesoCerradoEn" = ${valor} WHERE "pedidoId" = $1`, p.id))).toBe("DELIGO_C7_MARCA_INMUTABLE")
  expect(await codigo(sql(db, `UPDATE "pedidos_invitado" SET "ultimaRevocacionEn" = now() WHERE "pedidoId" = $1`, p.id))).toBe("DELIGO_C7_MARCA_INMUTABLE")
  expect(await codigo(db.pedidoInvitado.create({ data: { pedidoId: "no-existe", sesionOrigenId: p.sesionId, accesoCerradoEn: new Date() } }))).toBe("DELIGO_C7_ORDEN")
})

test("F3 · los plazos se miden desde el cierre con el reloj de la base; un pedido abierto no entra", async () => {
  const justo = await pedidoInvitado(db, neg, { cerradoHaceMs: 30 * DIA - 60_000 })
  expect(await fase(justo.id, "fase_a")).toBe("DELIGO_C7_PLAZO")
  const pasado = await pedidoInvitado(db, neg, { cerradoHaceMs: 30 * DIA + 60_000 })
  expect(await fase(pasado.id, "fase_a")).toBe("ok")
  expect(await fase(pasado.id, "fase_b")).toBe("DELIGO_C7_PLAZO")
  const mediano = await pedidoInvitado(db, neg, { cerradoHaceMs: 61 * DIA })
  await hasta(mediano.id, "fase_b")
  expect(await fase(mediano.id, "fase_c")).toBe("DELIGO_C7_PLAZO")
  const abierto = await pedidoInvitado(db, neg)
  expect(await fase(abierto.id, "fase_a")).toBe("DELIGO_C7_PEDIDO_SIN_CIERRE")
})

test("F4 · una fase incompleta no se marca y no deja ningún cambio", async () => {
  const p = await viejo()
  const soloMarca = (f: Fase, cambio = "SELECT 1") => codigo(conIntencion(db, almacen, f, p.id, async (tx) => {
    await cambiosDeFase(tx, p.id, f); await sql(tx, cambio); await marcar(tx, p.id, f)
  }))
  expect(await codigo(conIntencion(db, almacen, "fase_a", p.id, (tx) => marcar(tx, p.id, "fase_a")))).toBe("DELIGO_C7_INCOMPLETA")
  expect(await db.accesoPedidoInvitado.count({ where: { pedidoId: p.id, revocadoEn: null } })).toBe(1)
  await hasta(p.id, "fase_a")
  for (const cambio of [`"notas" = 'x'`, `"clienteNombre" = 'Otro'`, `"direccion" = 'x'`, `"lat" = 1`, `"idempotencyFingerprint" = 'x'`]) {
    expect([cambio, await soloMarca("fase_b", `UPDATE "pedidos" SET ${cambio} WHERE "id" = '${p.id}'`)]).toEqual([cambio, "DELIGO_C7_INCOMPLETA"])
  }
  expect(await codigo(conIntencion(db, almacen, "fase_b", p.id, async (tx) => {
    await cambiosDeFase(tx, p.id, "fase_b")
    await sql(tx, `UPDATE "chat_mensajes" SET "texto" = 'otra vez' WHERE "id" = $1`, p.mensajeId)
    await marcar(tx, p.id, "fase_b")
  }))).toBe("DELIGO_C7_INCOMPLETA")
  expect(await fase(p.id, "fase_b")).toBe("ok")
  // C sin limpiar la sesión de origen, con una auditoría sin tocar o con un valor que no es un seudónimo.
  await db.auditLog.create({ data: { userId: "x", userType: "cliente", accion: "a", recurso: "pedido", recursoId: p.id, detalle: JSON.stringify({ sesionInvitadaId: p.sesionId }), ip: "" } })
  expect(await codigo(conIntencion(db, almacen, "fase_c", p.id, async (tx) => {
    await cambiosDeFase(tx, p.id, "fase_c")
    await sql(tx, `UPDATE "audit_logs" SET "detalle" = $2 WHERE "recursoId" = $1`, p.id, JSON.stringify({ sesionInvitadaId: p.sesionId }))
    await marcar(tx, p.id, "fase_c")
  }))).toBe("DELIGO_C7_INCOMPLETA")
  expect(await codigo(conIntencion(db, almacen, "fase_c", p.id, async (tx) => {
    await cambiosDeFase(tx, p.id, "fase_c")
    await sql(tx, `UPDATE "pedidos_invitado" SET "desvinculadoEn" = now(), "sesionOrigenId" = 'otra' WHERE "pedidoId" = $1`, p.id)
  }))).toBe("DELIGO_C7_INCOMPLETA")
  expect((await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p.id } })).sesionOrigenId).toBe(p.sesionId)
  expect(await fase(p.id, "fase_c")).toBe("ok")
})

test("F5 · cualquier retención vigente o en gracia frena B y C, no A; resuelta y pasada la gracia deja seguir", async () => {
  for (const [desde, hastaDias] of [[-10, 20], [-40, -29]] as const) {
    const p = await viejo()
    await retencion(db, p.id, { desde, hasta: hastaDias })
    expect(await fase(p.id, "fase_a")).toBe("ok")
    expect(await fase(p.id, "fase_b")).toBe("DELIGO_C3_EVIDENCIA_RETENIDA")
  }
  const p = await viejo()
  await retencion(db, p.id, { desde: -90, hasta: -31 })
  await hasta(p.id, "fase_b")
  await retencion(db, p.id, { desde: 0, hasta: 10 })
  expect(await fase(p.id, "fase_c")).toBe("DELIGO_C3_EVIDENCIA_RETENIDA")
  // De alcance «selección»: protege el pedido entero también para C7.
  const q = await viejo()
  await db.$transaction(async (tx) => {
    const id = await retencion(tx, q.id, { desde: 0, hasta: 10, alcance: "seleccion" })
    await sql(tx, `INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "mensajeId") VALUES (gen_random_uuid(), $1, $2, $3)`, id, q.id, q.mensajeId)
  })
  await hasta(q.id, "fase_a")
  expect(await fase(q.id, "fase_b")).toBe("DELIGO_C3_EVIDENCIA_RETENIDA")
})

test("F6 · con un archivo todavía guardado, B espera", async () => {
  const p = await viejo()
  await adjunto(db, p, "vinculado")
  await hasta(p.id, "fase_a")
  expect(await fase(p.id, "fase_b")).toBe("DELIGO_C7_ADJUNTO_PENDIENTE")
})

test("F7 · nada se reabre: acceso, clave y reserva después de A; mensajes y datos después de B", async () => {
  const p = await viejo()
  const acceso = () => codigo(db.accesoPedidoInvitado.create({ data: { pedidoId: p.id, sesionId: p.sesionId } }))
  await hasta(p.id, "fase_a")
  expect(await acceso()).toBe("DELIGO_C7_ACCESO_CERRADO")
  expect(await codigo(sql(db, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = NULL, "motivoRevocacion" = NULL WHERE "pedidoId" = $1`, p.id))).toBe("DELIGO_C7_ACCESO_CERRADO")
  const clave = { pedidoId: p.id, digest: randomUUID().replaceAll("-", "").repeat(2), versionSecreto: "0123456789abcdef", emitidaPorSesionId: p.sesionId }
  expect(await codigo(db.claveRecuperacionInvitado.create({ data: clave }))).toBe("DELIGO_C7_ACCESO_CERRADO")
  const k = await db.claveRecuperacionInvitado.findFirstOrThrow({ where: { pedidoId: p.id } })
  expect(await codigo(sql(db, `INSERT INTO "reservas_canje_invitado" ("claveId", "sesionId", "venceEn", "topeEn") VALUES ($1, $2, now() + interval '5 minutes', now() + interval '10 minutes')`, k.id, p.sesionId))).toBe("DELIGO_C7_ACCESO_CERRADO")
  expect(await fase(p.id, "fase_b")).toBe("ok")
  expect(await codigo(db.chatMensaje.create({ data: { pedidoId: p.id, remitente: "vendedor", texto: "tarde" } }))).toBe("DELIGO_C7_SANITIZADO")
  expect(await codigo(sql(db, `UPDATE "chat_mensajes" SET "texto" = 'x' WHERE "id" = $1`, p.mensajeId))).toBe("DELIGO_C7_SANITIZADO")
  for (const c of [`"direccion" = 'x'`, `"clienteNombre" = 'Ana'`, `"notas" = ''`, `"clienteTelefono" = '1'`]) {
    expect([c, await codigo(sql(db, `UPDATE "pedidos" SET ${c} WHERE "id" = $1`, p.id))]).toEqual([c, "DELIGO_C7_SANITIZADO"])
  }
  expect(await codigo(sql(db, `UPDATE "pedidos" SET "total" = "total" WHERE "id" = $1`, p.id))).toBe("ok")
  // Un pedido invitado sin fases y uno sin fila invitada siguen igual que antes.
  const otro = await pedidoInvitado(db, neg)
  expect(await codigo(db.chatMensaje.create({ data: { pedidoId: otro.id, remitente: "vendedor", texto: "hola" } }))).toBe("ok")
  expect(await codigo(sql(db, `UPDATE "pedidos" SET "direccion" = 'y' WHERE "id" = $1`, otro.id))).toBe("ok")
})

test("F8 · con enmascararNegocio, B también exige los mensajes del negocio (D-C7-6)", async () => {
  const c = await baseNueva()
  await encender(c, { acceso: 30, datos: 60, vinculos: 90, auditoria: 0, negocio: true })
  const s = new RegistroDePrueba()
  const p = await pedidoInvitado(c, await negocio(c), { cerradoHaceMs: 100 * DIA })
  expect(await codigo(ejecutarFase(c, s, p.id, "fase_a"))).toBe("ok")
  expect(await codigo(conIntencion(c, s, "fase_b", p.id, (tx) => faseEn(tx, p.id, "fase_b", false)))).toBe("DELIGO_C7_INCOMPLETA")
  expect(await codigo(ejecutarFase(c, s, p.id, "fase_b"))).toBe("ok")
  expect((await decisiones(c, p.id)).at(-1)!.datos).toEqual({ enmascararNegocio: true })
  // Y sin esa política no se puede enmascarar de más.
  const q = await viejo()
  await hasta(q.id, "fase_a")
  expect(await codigo(conIntencion(db, almacen, "fase_b", q.id, (tx) => faseEn(tx, q.id, "fase_b", true)))).toBe("DELIGO_C7_EXCESO")
})

test("F10 · la base no marca B mientras quede cualquiera de los datos de §5.6, y dice cuál", async () => {
  const p = await viejo()
  await adjunto(db, p, "eliminado")
  await hasta(p.id, "fase_a")
  const pendientes = async (t: Tx | PrismaClient, negocio = false) => (await t.$queryRaw<Array<{ x: string[] }>>`SELECT "fn_c7_datos_pendientes"(${p.id}, ${negocio}) AS x`)[0].x
  expect(await pendientes(db)).toEqual(["adjuntos", "auditoria", "avisos", "cobertura", "eventos", "intento_compra", "mensajes", "motivo_cancelacion", "pedido"])
  const aviso = (tipo: string, userType = "negocio") => `INSERT INTO "notificaciones" ("id", "userId", "userType", "tipo", "titulo", "cuerpo", "pedidoId") VALUES (gen_random_uuid()::text, 'x', '${userType}', '${tipo}', 'Ana', 'Calle 1', '${p.id}')`
  const casos: Array<[string, string]> = [
    ["motivo_cancelacion", `UPDATE "pedidos" SET "canceladoMotivo" = 'Ana no atiende' WHERE "id" = '${p.id}'`],
    ["eventos", `UPDATE "pedido_eventos" SET "nota" = 'Ana no atiende' WHERE "pedidoId" = '${p.id}'`],
    ["auditoria", `UPDATE "audit_logs" SET "detalle" = '{"nota": "Ana"}' WHERE "recursoId" = '${p.id}'`],
    ["avisos", aviso("chat")],
    ["avisos", aviso("un_tipo_nuevo")], // lo que no se reconoce cuenta como pendiente
    ["cobertura", `UPDATE "evaluaciones_cobertura" SET "distanciaBordeMetros" = 5 WHERE "pedidoId" = '${p.id}'`],
    ["cobertura", `UPDATE "evaluaciones_cobertura" SET "grupoIntento" = repeat('g', 16) WHERE "pedidoId" = '${p.id}'`],
    ["intento_compra", `INSERT INTO "intentos_compra_invitado" SELECT "negocioId", "idempotencyKey"::uuid, '${p.sesionId}', gen_random_uuid(), repeat('e', 64), t, t + interval '15 minutes', NULL FROM "pedidos", (SELECT now()::timestamp(3) AS t) h WHERE "id" = '${p.id}'`],
    ["mensajes", `UPDATE "chat_mensajes" SET "archivoNombre" = 'dni-ana.pdf' WHERE "id" = '${p.mensajeId}'`],
  ]
  for (const [categoria, cambio] of casos) {
    let vistas: string[] = []
    const r = await codigo(conIntencion(db, almacen, "fase_b", p.id, async (tx) => {
      await cambiosDeFase(tx, p.id, "fase_b"); await sql(tx, cambio); vistas = await pendientes(tx); await marcar(tx, p.id, "fase_b")
    }))
    expect([cambio, vistas, r]).toEqual([cambio, [categoria], "DELIGO_C7_INCOMPLETA"])
  }
  // Se admiten los textos neutros y lo que §5.6 no toca: el aviso de la propia cuenta y una auditoría sin nota.
  expect(await fase(p.id, "fase_b", async (tx) => {
    await sql(tx, aviso("order_update", "cliente"))
    // Los textos neutros de la base son los de la aplicación, para todos los tipos.
    for (const [tipo, t] of Object.entries(NEUTRAL_NOTIFICATION_COPY)) await tx.notificacion.create({ data: { userId: "x", userType: "empleado", tipo, titulo: t.titulo, cuerpo: t.cuerpo, pedidoId: p.id } })
    await sql(tx, `UPDATE "pedido_eventos" SET "nota" = 'Motivo no disponible' WHERE "pedidoId" = $1`, p.id)
  })).toBe("ok")
  for (const dato of Object.values(TEXTOS)) {
    const filas = await db.$queryRawUnsafe<Array<{ t: string }>>(["pedidos:id", "pedido_eventos:pedidoId", "audit_logs:recursoId", "notificaciones:pedidoId", "evaluaciones_cobertura:pedidoId", "chat_mensajes:pedidoId", "adjuntos_chat:pedidoId"]
      .map((x) => x.split(":")).map(([t, c]) => `SELECT '${t}' AS t FROM "${t}" x WHERE "${c}" = $1 AND x::text LIKE '%' || $2 || '%'`).join(" UNION ALL "), p.id, dato)
    expect([dato, filas]).toEqual([dato, []])
  }
  expect(await codigo(sql(db, `UPDATE "pedidos" SET "canceladoMotivo" = 'Ana' WHERE "id" = $1`, p.id))).toBe("DELIGO_C7_SANITIZADO")
  // El verificador lo ve aunque alguien lo vuelva a cargar por un camino que la base no bloquea.
  await sql(db, `UPDATE "pedido_eventos" SET "nota" = 'Ana' WHERE "pedidoId" = $1`, p.id)
  expect((await verificarM85(db)).invariantes.sanitizado_con_datos_personales).toBe(1)
  await sql(db, `UPDATE "pedido_eventos" SET "nota" = '' WHERE "pedidoId" = $1`, p.id)
})

test("F9 · el plazo de auditoría de C corre desde la última revocación, no desde el cierre", async () => {
  const c = await baseNueva()
  await encender(c, { acceso: 30, datos: 60, vinculos: 90, auditoria: 5 })
  const s = new RegistroDePrueba()
  const p = await pedidoInvitado(c, await negocio(c), { cerradoHaceMs: 500 * DIA })
  expect(await codigo(ejecutarFase(c, s, p.id, "fase_a"))).toBe("ok")
  expect(await codigo(ejecutarFase(c, s, p.id, "fase_b"))).toBe("ok")
  expect(await codigo(ejecutarFase(c, s, p.id, "fase_c"))).toBe("DELIGO_C7_PLAZO")
})

// ------------------------------------------------------------------------------------------------ E

test("E1 · fuera de su fase, las tres funciones reemplazadas rechazan lo mismo que antes", async () => {
  const p = await viejo()
  const adj = await adjunto(db, p, "eliminado")
  const intentos: Array<[string, unknown[], RegExp]> = [
    [`UPDATE "chat_mensajes" SET "autorRef" = 'anon-x' WHERE "id" = $1`, [p.mensajeId], /DELIGO_C3_/],
    [`UPDATE "chat_mensajes" SET "claveIdempotencia" = NULL, "huellaIdempotencia" = NULL, "enmascaradoEn" = now() WHERE "id" = $1`, [p.mensajeId], /DELIGO_C3_/],
    [`UPDATE "adjuntos_chat" SET "nombrePresentacion" = NULL, "huella" = repeat('0', 64), "sha256" = repeat('0', 64) WHERE "id" = $1`, [adj], /DELIGO_C3_/],
    [`UPDATE "adjuntos_chat" SET "autorRef" = 'anon-x' WHERE "id" = $1`, [adj], /DELIGO_C3_/],
    [`UPDATE "pedidos_invitado" SET "sesionOrigenId" = 'anon-x' WHERE "pedidoId" = $1`, [p.id], /DELIGO_C6_FILA_INVITADA_INMUTABLE/],
  ]
  // Sin intención; con la intención de OTRO pedido; y con la de otra fase del mismo pedido.
  const otro = await viejo()
  const contextos = [null, await anunciarDecision(db, almacen, "fase_b", otro.id), await anunciarDecision(db, almacen, "fase_a", p.id)]
  for (const i of contextos) for (const [consulta, v, esperado] of intentos) {
    expect(await codigo(db.$transaction(async (tx) => { if (i) await usarIntencion(tx, i); await sql(tx, consulta, ...v) }))).toMatch(esperado)
  }
  // Dentro de B: ni texto nuevo, ni otra autoría, ni un dato distinto del vacío.
  for (const consulta of [
    `UPDATE "chat_mensajes" SET "autorTipo" = 'cuenta' WHERE "id" = '${p.mensajeId}'`,
    `UPDATE "chat_mensajes" SET "claveIdempotencia" = gen_random_uuid() WHERE "id" = '${p.mensajeId}'`,
    `UPDATE "adjuntos_chat" SET "nombrePresentacion" = 'otro.pdf' WHERE "id" = '${adj}'`,
    `UPDATE "adjuntos_chat" SET "nombrePresentacion" = NULL, "huella" = repeat('d', 64) WHERE "id" = '${adj}'`,
    `UPDATE "adjuntos_chat" SET "nombrePresentacion" = NULL, "bytes" = 11 WHERE "id" = '${adj}'`,
  ]) expect(await codigo(conIntencion(db, almacen, "fase_b", p.id, (tx) => sql(tx, consulta)))).toMatch(/DELIGO_C3_/)
})

test("E2 · una transacción que no es READ COMMITTED no puede ejecutar fases", async () => {
  const p = await viejo()
  const i = await anunciarDecision(db, almacen, "fase_a", p.id)
  for (const nivel of ["RepeatableRead", "Serializable"] as const) {
    expect(await codigo(db.$transaction(async (tx) => { await usarIntencion(tx, i); await faseEn(tx, p.id, "fase_a") }, { isolationLevel: nivel }))).toBe("DELIGO_C7_AISLAMIENTO")
  }
})

// ------------------------------------------------------------------------------------------------ K

/** Transacción que queda abierta hasta soltarla. */
function abierta(fn: (tx: Tx) => Promise<unknown>) {
  let soltar!: () => void
  const espera = new Promise<void>((r) => { soltar = r })
  let listo!: () => void
  const hecho = new Promise<void>((r) => { listo = r })
  const fin = codigo(db.$transaction(async (tx) => { await fn(tx); listo(); await espera }, { maxWait: 10_000, timeout: 60_000 }))
  return { hecho: Promise.race([hecho, fin.then((r) => { throw new Error(`la transacción terminó antes de tiempo: ${r}`) })]), soltar: () => { soltar(); return fin } }
}

test("K1 · el apagado espera a la fase en curso y ninguna posterior entra (H-C7-12)", async () => {
  const [p, q] = [await viejo(), await viejo()]
  const [ip, iq] = [await anunciarDecision(db, almacen, "fase_a", p.id), await anunciarDecision(db, almacen, "fase_a", q.id)]
  const enCurso = abierta(async (tx) => { await usarIntencion(tx, ip); await faseEn(tx, p.id, "fase_a") })
  await enCurso.hecho
  const apagado = codigo(db.retencionInvitadosControl.update({ where: { id: 1 }, data: { modo: "APAGADO" } }))
  await esperarBloqueadas(db, 1)
  const posterior = codigo(db.$transaction(async (tx) => { await usarIntencion(tx, iq); await faseEn(tx, q.id, "fase_a") }, { timeout: 30_000 }))
  await esperarBloqueadas(db, 2)
  expect(await enCurso.soltar()).toBe("ok")
  expect(await apagado).toBe("ok")
  expect(await posterior).toBe("DELIGO_C7_APAGADO")
  await encender(db, { acceso: 30, datos: 60, vinculos: 90, auditoria: 0 })
})

test("K2 · retención y fase B a la vez: la que confirma primero gana y la otra lo ve", async () => {
  const p = await viejo()
  await hasta(p.id, "fase_a")
  const r = abierta((tx) => retencion(tx, p.id, { desde: 0, hasta: 10 }))
  await r.hecho
  const b = fase(p.id, "fase_b")
  await esperarBloqueadas(db, 1)
  expect(await r.soltar()).toBe("ok")
  expect(await b).toBe("DELIGO_C3_EVIDENCIA_RETENIDA")

  const q = await viejo()
  await hasta(q.id, "fase_a")
  const i = await anunciarDecision(db, almacen, "fase_b", q.id)
  const enCurso = abierta(async (tx) => { await usarIntencion(tx, i); await faseEn(tx, q.id, "fase_b") })
  await enCurso.hecho
  const tardia = codigo(retencion(db, q.id, { desde: 0, hasta: 10 }))
  await esperarBloqueadas(db, 1)
  expect(await enCurso.soltar()).toBe("ok")
  expect(await tardia).toBe("ok") // queda registrada después de B: por eso se reaplica en orden histórico
  expect((await decisiones(db, q.id)).map((d) => d.tipo)).toEqual(["fase_a", "fase_b", "retencion_creada"])
})

test("K3 · un acceso o un mensaje en curso detiene a la fase, y al revés se rechaza", async () => {
  const p = await pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA, sinAcceso: true })
  const nueva = await viejo()
  const alta = abierta((tx) => tx.accesoPedidoInvitado.create({ data: { pedidoId: p.id, sesionId: nueva.sesionId } }))
  await alta.hecho
  const i = await anunciarDecision(db, almacen, "fase_a", p.id)
  const a = codigo(db.$transaction(async (tx) => { await usarIntencion(tx, i); await marcar(tx, p.id, "fase_a") }, { timeout: 30_000 }))
  await esperarBloqueadas(db, 1)
  const alConfirmar = await alta.soltar()
  const marca = await a
  // Sin importar cuál gane (o si PostgreSQL corta un interbloqueo), nunca quedan una marca y un acceso vigente juntos.
  expect([alConfirmar, marca].filter((x) => x === "ok").length).toBeLessThanOrEqual(1)
  expect((await verificarM85(db)).invariantes.acceso_cerrado_con_acceso_o_clave_vigente).toBe(0)

  const q = await viejo()
  await hasta(q.id, "fase_a")
  const ib = await anunciarDecision(db, almacen, "fase_b", q.id)
  const b = abierta(async (tx) => { await usarIntencion(tx, ib); await faseEn(tx, q.id, "fase_b") })
  await b.hecho
  const mensaje = codigo(db.chatMensaje.create({ data: { pedidoId: q.id, remitente: "vendedor", texto: "tarde" } }))
  await esperarBloqueadas(db, 1)
  expect(await b.soltar()).toBe("ok")
  expect(await mensaje).toBe("DELIGO_C7_SANITIZADO")
})

// ------------------------------------------------------------------------------------------------ R

test("R1 · la base escribe la decisión aunque el código no la conozca: baja de cuenta y retenciones", async () => {
  const c = await baseNueva()
  const p = await pedidoInvitado(c, await negocio(c))
  const id = await cuenta(c)
  await sql(c, `DELETE FROM "clientes" WHERE "id" = $1`, id)
  expect((await decisiones(c, id)).map((d) => [d.tipo, d.datos, d.secuencia])).toEqual([["cuenta_eliminada", {}, null]])
  // Deshecha la transacción, se deshace la decisión.
  const otra = await cuenta(c)
  await codigo(c.$transaction(async (tx) => { await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, otra); throw new Error("no") }))
  expect(await decisiones(c, otra)).toEqual([])

  let r = ""
  await c.$transaction(async (tx) => {
    r = await retencion(tx, p.id, { desde: 0, hasta: 10, alcance: "seleccion" })
    await sql(tx, `INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "mensajeId") VALUES ('e1', $1, $2, $3)`, r, p.id, p.mensajeId)
  })
  const m2 = await c.chatMensaje.create({ data: { pedidoId: p.id, remitente: "vendedor", texto: "otro" } })
  await sql(c, `INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "mensajeId") VALUES ('e2', $1, $2, $3)`, r, p.id, m2.id)
  await sql(c, `UPDATE "retenciones_pedido" SET "resueltaEn" = now(), "estadoFinal" = 'resuelta' WHERE "id" = $1`, r)
  const d = await decisiones(c, p.id)
  expect(d.map((x) => x.tipo)).toEqual(["retencion_creada", "retencion_ampliada", "retencion_resuelta"])
  expect(d[0].datos).toMatchObject({ retencionId: r, motivo: "reclamo", alcance: "seleccion", elementos: [{ id: "e1", mensajeId: p.mensajeId, adjuntoId: null }] })
  expect(d[1].datos).toMatchObject({ retencionId: r, elementos: [{ id: "e2" }] })
  expect(JSON.stringify(d.map((x) => x.datos))).not.toMatch(/admin|creadaPor|ses-/)
})

test("R2 · con exigirIntencion, una baja o una retención sin anunciar se rechaza; anunciada, la cierra", async () => {
  const c = await baseNueva()
  const s = new RegistroDePrueba()
  const p = await pedidoInvitado(c, await negocio(c))
  expect(await codigo(c.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } }))).toContain("registro_control_inicio_check")
  await iniciarRegistro(c, "local")
  await c.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } })
  const id = await cuenta(c)
  const baja = (tx: Tx | PrismaClient) => sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, id)
  expect(await codigo(baja(c))).toBe("DELIGO_RD_SIN_INTENCION")
  expect(await codigo(retencion(c, p.id, { desde: 0, hasta: 5 }))).toBe("DELIGO_RD_SIN_INTENCION")
  // También una vinculación: perderla devolvería el pedido al comprador invitado.
  const titular = await cuenta(c)
  expect(await codigo(c.$transaction((tx) => vincular(tx, p, titular)))).toBe("DELIGO_RD_SIN_INTENCION")
  await conIntencion(c, s, "vinculacion", p.id, (tx) => vincular(tx, p, titular))
  expect((await decisiones(c, p.id)).map((d) => [d.tipo, d.datos])).toEqual([["vinculacion", { clienteId: titular, vinculadoEn: expect.any(String), mensajes: [p.mensajeId] }]])
  // La intención de otra cuenta no sirve, y una sin exportar tampoco.
  const ajena = await anunciarDecision(c, s, "cuenta_eliminada", "otra")
  expect(await codigo(c.$transaction(async (tx) => { await usarIntencion(tx, ajena); await baja(tx) }))).toBe("DELIGO_RD_SIN_INTENCION")
  s.caido = true
  expect(await codigo(anunciarDecision(c, s, "cuenta_eliminada", id))).toBe("REGISTRO_INACCESIBLE")
  s.caido = false
  const suelta = await c.intencionDecision.findFirstOrThrow({ where: { sujetoId: id } })
  expect(await codigo(c.$transaction(async (tx) => { await usarIntencion(tx, suelta.id); await baja(tx) }))).toBe("DELIGO_RD_INTENCION_SIN_EXPORTAR")
  const i = await conIntencion(c, s, "cuenta_eliminada", id, baja)
  expect(await c.intencionDecision.findUniqueOrThrow({ where: { id: i } })).toMatchObject({ resultado: "ejecutada" })
  expect((await decisiones(c, id)).map((d) => d.intencionId)).toEqual([i])
  // Usada una vez, no se reutiliza; y lo ejecutado no se anula.
  await cuenta(c, id)
  expect(await codigo(c.$transaction(async (tx) => { await usarIntencion(tx, i); await baja(tx) }))).toBe("DELIGO_RD_INTENCION_CERRADA")
  expect(await anularIntencion(c, i)).toBe(false)
  expect(await anularIntencion(c, ajena)).toBe(true)
  expect((await decisiones(c, "otra")).map((d) => [d.tipo, d.intencionId, d.datos])).toEqual([["intencion_anulada", ajena, { tipoAnulado: "cuenta_eliminada", motivo: "no_ejecutada", exportada: true }]])
})

test("R3 · anular espera a la transacción que está usando la intención: nunca quedan las dos cosas", async () => {
  const id = await cuenta(db)
  const i = await anunciarDecision(db, almacen, "cuenta_eliminada", id)
  const baja = abierta(async (tx) => { await usarIntencion(tx, i); await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, id) })
  await baja.hecho
  const anulacion = anularIntencion(db, i)
  await esperarBloqueadas(db, 1)
  expect(await baja.soltar()).toBe("ok")
  expect(await anulacion).toBe(false)
  expect((await decisiones(db, id)).map((d) => d.tipo)).toEqual(["cuenta_eliminada"])
})

test("R4 · el registro no se borra, no se reescribe y sólo se numera en secuencia y con su hash", async () => {
  const c = await baseNueva()
  await sql(c, `INSERT INTO "registro_decisiones" ("tipo", "sujetoId") VALUES ('cuenta_eliminada', 'previa')`)
  await expect(relleno(c)).rejects.toBeInstanceOf(RegistroNoIniciadoError)
  await iniciarRegistro(c, "local")
  expect(await codigo(iniciarRegistro(c, "testing"))).toBe("REGISTRO_YA_INICIADO")
  await relleno(c)
  expect(await sellarPendientes(c)).toBe(2)
  // Lo anterior al inicio entra después del inicio; el orden de las demás es el de la base.
  expect((await c.registroDecision.findMany({ orderBy: { secuencia: "asc" } })).map((d) => d.tipo)).toEqual(["inicio_registro", "cuenta_eliminada", "control"])
  const ultima = await c.registroDecision.findFirstOrThrow({ orderBy: { secuencia: "desc" } })
  for (const q of [`UPDATE "registro_decisiones" SET "sujetoId" = 'x'`, `UPDATE "registro_decisiones" SET "datos" = '{"a":1}'`, `UPDATE "registro_decisiones" SET "secuencia" = 9, "cuerpo" = 'x' WHERE "id" = ${ultima.id}`,
    `UPDATE "registro_control" SET "ultimoHash" = repeat('1', 64)`, `UPDATE "registro_control" SET "entorno" = 'production'`]) expect([q, await codigo(sql(c, q))]).toEqual([q, "DELIGO_RD_INMUTABLE"])
  for (const t of ["registro_decisiones", "intenciones_decision", "registro_control"]) {
    for (const q of [`DELETE FROM "${t}"`, `TRUNCATE "${t}" CASCADE`]) expect([q, await codigo(sql(c, q))]).toEqual([q, "DELIGO_RD_PERMANENTE"])
  }
  // Sellado manual: secuencia salteada, hash ajeno, cuerpo de otra decisión.
  await relleno(c)
  const d = await c.registroDecision.findFirstOrThrow({ where: { secuencia: null } })
  const cuerpo = (secuencia: number, cambio: object = {}) => JSON.stringify({ v: 1, entorno: "local", secuencia, decisionId: d.decisionId, tipo: "control", sujetoId: "registro", datos: { campo: "prueba" }, decididaEn: d.decididaEn.toISOString(), intencionId: null, hashAnterior: ultima.hash, ...cambio })
  const sellar = (n: number, b: string, h = hashCuerpo(b)) => codigo(sql(c, `UPDATE "registro_decisiones" SET "secuencia" = $2, "cuerpo" = $3, "hash" = $4, "selladaEn" = now() WHERE "id" = $1`, d.id, n, b, h))
  expect(await sellar(5, cuerpo(5))).toBe("DELIGO_RD_SECUENCIA")
  expect(await sellar(4, cuerpo(4, { hashAnterior: "1".repeat(64) }))).toBe("DELIGO_RD_SECUENCIA")
  expect(await sellar(4, cuerpo(4), "1".repeat(64))).toBe("DELIGO_RD_HASH")
  for (const cambio of [{ sujetoId: "x" }, { entorno: "testing" }, { decisionId: "x" }, { datos: { a: 1 } }]) expect(await sellar(4, cuerpo(4, cambio))).toBe("DELIGO_RD_CUERPO")
  expect(await sellar(4, cuerpo(4))).toBe("ok")
  expect((await verificarM85(c)).ok).toBe(true)
})

test("R5 · exportación en secuencia: cortes antes y después de guardar, almacenamiento caído y dos selladores a la vez", async () => {
  const c = await baseNueva()
  const s = new RegistroDePrueba()
  await iniciarRegistro(c, "local")
  for (let i = 0; i < 6; i++) await relleno(c)
  expect((await Promise.all([sellarPendientes(c), sellarPendientes(c)])).reduce((a, b) => a + b)).toBe(6)
  const externo = async () => (await s.listar(prefijoDecisiones("local"))).length
  s.fallaProxima = "antes_de_guardar"
  expect(await codigo(exportarPendientes(c, s))).toBe("REGISTRO_INACCESIBLE")
  expect([await externo(), await c.registroDecision.count({ where: { exportadaEn: { not: null } } })]).toEqual([0, 0])
  s.fallaProxima = "despues_de_guardar" // se guardó, pero la base no se enteró
  expect(await codigo(exportarPendientes(c, s))).toBe("REGISTRO_INACCESIBLE")
  expect([await externo(), await c.registroDecision.count({ where: { exportadaEn: { not: null } } })]).toEqual([1, 0])
  await Promise.all([exportarPendientes(c, s), exportarPendientes(c, s)]) // dos exportadores: sin duplicados ni conflicto
  expect([await externo(), await c.registroDecision.count({ where: { exportadaEn: null } })]).toEqual([7, 0])
  expect((await controlRegistro(c)).conflictoEn).toBeNull()
  const objetos = [...s.objetos].map(([clave, contenido]) => ({ clave, contenido }))
  expect(verificarCadena("local", objetos, s.llavero).ok).toBe(true)
  expect(objetos.map((o) => cuerpoDe(s.objetos, o.clave)).sort()).toEqual((await c.registroDecision.findMany()).map((d) => d.cuerpo!).sort())
})

test("R6 · otra base escribió la misma secuencia: se detiene, queda marcado y C7 no se ejecuta", async () => {
  const c = await baseNueva()
  const s = new RegistroDePrueba()
  await encender(c, { acceso: 30, datos: 60, vinculos: 90, auditoria: 0 })
  const p = await pedidoInvitado(c, await negocio(c), { cerradoHaceMs: 100 * DIA })
  const i = await anunciarDecision(c, s, "fase_a", p.id)
  s.objetos.set(claveDecision("local", 2), "ajeno")
  await sellarPendientes(c)
  await expect(exportarPendientes(c, s)).rejects.toBeInstanceOf(RegistroConflictoError)
  expect(await s.leer(claveDecision("local", 2))).toBe("ajeno")
  expect((await s.listar(prefijoDecisiones("local"))).length).toBe(2) // nada después del conflicto
  expect((await controlRegistro(c)).conflictoEn).not.toBeNull()
  expect(await codigo(c.$transaction(async (tx) => { await usarIntencion(tx, i); await faseEn(tx, p.id, "fase_a") }))).toBe("DELIGO_C7_APAGADO")
  expect(await codigo(c.registroControl.update({ where: { id: 1 }, data: { conflictoEn: null } }))).toBe("DELIGO_RD_CONFLICTO")
})

test("Z · al final: todo exportado, invariantes en cero y verificadores anteriores vigentes", async () => {
  await pausa(50)
  await sincronizarRegistro(db, almacen)
  const r = await verificarM85(db)
  expect(r.invariantes).toEqual(Object.fromEntries(Object.keys(r.invariantes).map((k) => [k, 0])))
  expect(r).toMatchObject({ ok: true, pendientes: { sinSellar: 0, sinExportar: 0 } })
  expect((await verificarM80(db)).ok).toBe(true)
  expect((await verificarM82(db)).ok).toBe(true)
  expect(Object.keys(COLUMNA)).toEqual(FASES)
})
