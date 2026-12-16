import { createHash, createHmac, randomBytes } from "crypto"
import type { Prisma, PrismaClient } from "@prisma/client"
import type { NextRequest } from "next/server"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { claveDesdeValores, LARGO_CUERPO_CLAVE, normalizarClaveRecuperacion, presentarClaveRecuperacion } from "@/lib/recuperacion-invitado-formato"
import {
  bloquearAccesoPedidoInvitado, crearSesionInvitado, pedidoRecuperableInvitado, purgarSesionesInvitadoVacias,
  resolverAccesoPedidoInvitado, resolverSesionInvitado,
} from "@/lib/sesion-invitado"

// ============================================================================================================
// T7-F19-C5: recuperación de pedidos invitados con clave privada (diseño T7_F19_C5_DISENO_TECNICO.md).
//
// - La clave nunca se guarda ni se registra: sólo su derivado HMAC-SHA256 con un secreto independiente
//   (INVITADO_RECUPERACION_HMAC_KEY, rotable con INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR). Sin secreto válido: cerrado.
// - Dos pasos: (1) reservar con la clave, sin consumirla; (2) confirmar con la reserva y la cookie de la sesión
//   que la tomó. La confirmación revoca SÓLO el permiso de ese pedido en la sesión anterior y concede el nuevo.
// - Orden de bloqueo: pedidos → pedidos_invitado → clave → sesiones (FOR SHARE, por id) → accesos. Compatible con
//   C3-B, el núcleo del chat y los adjuntos, que también empiezan por el pedido. No toca chat_mensajes.
// - Presupuestos persistentes con UPSERT atómico en su propia sentencia, fuera de la transacción principal: un
//   rollback no devuelve cupo. Las claves válidas nunca consumen el presupuesto de inválidas. H-C5-02: un camino
//   inválido detectado recién bajo bloqueo se cobra después de la transacción, igual que en la comprobación previa.
// - H-C5-01: la confirmación también exige el secreto vigente (503 cerrado) y que la clave pertenezca a un secreto
//   todavía aceptado (vigente o anterior). Una reserva de una clave cuyo secreto se retiró no se confirma.
// - Ningún paso lee el interruptor de compras invitadas ni su presupuesto: funciona con compras OFF.
// ============================================================================================================

const CONTEXTO_DIGEST = "deligo:f19:recuperacion:v1"
const CONTEXTO_VERSION = "deligo:f19:recuperacion:version"
const MIN_SECRETO = 32
export const RESERVA_RENOVACION_MS = 10 * 60_000
export const RESERVA_TOPE_MS = 30 * 60_000
export const SESION_RECUPERACION_MS = 24 * 60 * 60_000
const RETENCION_PRESUPUESTO_MS = 2 * 24 * 60 * 60_000
const RESERVA_ID = /^[A-Za-z0-9_-]{1,64}$/

/** D-C5-3: límites piloto (diseño C5 §4). Ventanas fijas en UTC. */
export const LIMITES_CANJE = {
  invalidas_min: { ventanaMs: 60_000, limite: 20 },
  invalidas_dia: { ventanaMs: 24 * 60 * 60_000, limite: 600 },
  reserva: { ventanaMs: 60 * 60_000, limite: 10 },
  emision: { ventanaMs: 24 * 60 * 60_000, limite: 10 },
  confirmacion_invalida: { ventanaMs: 60 * 60_000, limite: 10 },
} as const
export type AmbitoCanje = keyof typeof LIMITES_CANJE

type Secreto = { valor: Buffer; version: string }
type Secretos = { vigente: Secreto; anterior: Secreto | null }
type Entorno = Record<string, string | undefined>
type Db = PrismaClient

function secreto(valor: string): Secreto {
  return {
    valor: Buffer.from(valor, "utf8"),
    version: createHash("sha256").update(CONTEXTO_VERSION).update("\0").update(valor, "utf8").digest("hex").slice(0, 16),
  }
}

let avisoAnterior = false
/** D-C5-4: secreto vigente (obligatorio, ≥ 32 caracteres) y anterior opcional para la rotación. Sólo nombres en logs. */
export function secretosRecuperacion(env: Entorno = process.env): Secretos | null {
  const vigente = env.INVITADO_RECUPERACION_HMAC_KEY
  if (typeof vigente !== "string" || vigente.length < MIN_SECRETO) return null
  const anterior = env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR
  const anteriorValido = typeof anterior === "string" && anterior.length >= MIN_SECRETO && anterior !== vigente
  if (anterior && !anteriorValido && !avisoAnterior) {
    avisoAnterior = true
    console.warn("[Recuperación invitada] INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR no es válida y se ignora.")
  }
  return { vigente: secreto(vigente), anterior: anteriorValido ? secreto(anterior) : null }
}

export function digestClaveRecuperacion(s: Secreto, normalizada: string): string {
  return createHmac("sha256", s.valor).update(CONTEXTO_DIGEST).update("\0").update(normalizada).digest("hex")
}

/** 130 bits de crypto.randomBytes: cada byte aporta sus 5 bits bajos (256 es múltiplo de 32: sin sesgo). */
export function generarClaveRecuperacion(): string {
  return claveDesdeValores(Array.from(randomBytes(LARGO_CUERPO_CLAVE), (b) => b & 31))
}

/** Siempre dos HMAC (vigente y anterior, o el vigente dos veces): el costo no revela si hay rotación en curso. */
function digestsCandidatos(secretos: Secretos, normalizada: string): string[] {
  return [digestClaveRecuperacion(secretos.vigente, normalizada), digestClaveRecuperacion(secretos.anterior ?? secretos.vigente, normalizada)]
}

// ------------------------------------------------------------------------------------------------------------
// Presupuestos
// ------------------------------------------------------------------------------------------------------------

/** Cuenta una operación real. false = presupuesto agotado (429). Sentencia propia: no se revierte con la operación. */
export async function consumirPresupuestoCanje(db: Pick<Db, "$queryRaw" | "$executeRaw">, ambito: AmbitoCanje, clave: string, ahora: Date): Promise<boolean> {
  const { ventanaMs, limite } = LIMITES_CANJE[ambito]
  const inicio = new Date(Math.floor(ahora.getTime() / ventanaMs) * ventanaMs)
  const filas = await db.$queryRaw<Array<{ usados: number }>>`
    INSERT INTO "presupuesto_canje_invitado" ("ambito", "clave", "ventanaInicio", "usados", "limite")
    VALUES (${ambito}, ${clave}, (${inicio}::timestamptz AT TIME ZONE 'UTC'), 1, ${limite}::int)
    ON CONFLICT ("ambito", "clave", "ventanaInicio") DO UPDATE
      SET "usados" = "presupuesto_canje_invitado"."usados" + 1
      WHERE "presupuesto_canje_invitado"."usados" < "presupuesto_canje_invitado"."limite"
    RETURNING "usados"
  `
  if (filas.length === 1 && Number(filas[0].usados) === 1) await purgarCanjesVencidos(db, ahora)
  return filas.length === 1
}

/** Limpieza oportunista (una vez por ventana nueva): contadores de más de 2 días y reservas pasadas de su tope. */
async function purgarCanjesVencidos(db: Pick<Db, "$executeRaw">, ahora: Date): Promise<void> {
  try {
    const limite = new Date(ahora.getTime() - RETENCION_PRESUPUESTO_MS)
    await db.$executeRaw`
      DELETE FROM "presupuesto_canje_invitado" WHERE ctid IN (
        SELECT ctid FROM "presupuesto_canje_invitado" WHERE "ventanaInicio" < (${limite}::timestamptz AT TIME ZONE 'UTC') LIMIT 256)
    `
    await db.$executeRaw`
      DELETE FROM "reservas_canje_invitado" WHERE ctid IN (
        SELECT ctid FROM "reservas_canje_invitado" WHERE "topeEn" < (${ahora}::timestamptz AT TIME ZONE 'UTC') LIMIT 256)
    `
  } catch (error) {
    console.error("[Recuperación invitada] Falló la limpieza de presupuestos y reservas:", safeErrorForLog(error))
  }
}

async function cobrarInvalida(db: Db, ahora: Date): Promise<{ kind: "no_verificable" } | { kind: "limitada" }> {
  if (!(await consumirPresupuestoCanje(db, "invalidas_min", "global", ahora))) return { kind: "limitada" }
  if (!(await consumirPresupuestoCanje(db, "invalidas_dia", "global", ahora))) return { kind: "limitada" }
  return { kind: "no_verificable" }
}

// ------------------------------------------------------------------------------------------------------------
// Bloqueos y lecturas compartidas
// ------------------------------------------------------------------------------------------------------------

async function bloquearPedidoYVinculo(tx: Prisma.TransactionClient, pedidoId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${pedidoId} FOR UPDATE`
  await tx.$queryRaw`SELECT "pedidoId" FROM "pedidos_invitado" WHERE "pedidoId" = ${pedidoId} FOR UPDATE`
}

/**
 * Hora con la que se revalida bajo bloqueo. `ahora` se toma al empezar la solicitud; si esperó el bloqueo del pedido,
 * otra transacción pudo cerrarlo después (p. ej., el invitado anterior lo canceló) y con la hora vieja ese cierre
 * quedaría «en el futuro» y fuera de la ventana. Las marcas que se escriben siguen usando `ahora` (H-C5-04).
 */
function horaBajoBloqueo(ahora: Date): Date {
  return new Date(Math.max(ahora.getTime(), Date.now()))
}

async function pedidoRecuperable(tx: Prisma.TransactionClient, pedidoId: string, ahora: Date) {
  return tx.pedido.findFirst({
    where: { AND: [{ id: pedidoId }, pedidoRecuperableInvitado(ahora)] },
    select: { id: true, negocio: { select: { nombre: true } } },
  })
}

// ------------------------------------------------------------------------------------------------------------
// Emisión (detalle del pedido y recibo de la compra)
// ------------------------------------------------------------------------------------------------------------

export type ResultadoEmision =
  | { kind: "emitida"; clave: string; emitidaEn: Date }
  | { kind: "no_disponible" } | { kind: "limitada" } | { kind: "sin_configurar" }

/**
 * Emite una clave nueva para un pedido con permiso vigente de la sesión de la cookie. Revoca la ACTIVA anterior
 * (`regenerada`) y sus reservas. Precisión 8: después de un canje, la sesión nueva puede emitir otra.
 */
export async function emitirClaveRecuperacion(db: Db, req: NextRequest, pedidoId: string, ahora = new Date(), env: Entorno = process.env): Promise<ResultadoEmision> {
  const secretos = secretosRecuperacion(env)
  if (!secretos) return { kind: "sin_configurar" }
  const acceso = await resolverAccesoPedidoInvitado(db, req, pedidoId, ahora)
  if (!acceso) return { kind: "no_disponible" }
  if (!(await consumirPresupuestoCanje(db, "emision", pedidoId, ahora))) return { kind: "limitada" }

  const normalizada = generarClaveRecuperacion()
  const digest = digestClaveRecuperacion(secretos.vigente, normalizada)
  const emitida = await db.$transaction(async (tx) => {
    await bloquearPedidoYVinculo(tx, pedidoId)
    const activas = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "claves_recuperacion_invitado" WHERE "pedidoId" = ${pedidoId} AND estado = 'ACTIVA' FOR UPDATE
    `
    // Revalidación bajo bloqueo con la misma sesión que pasó la comprobación previa.
    const t = horaBajoBloqueo(ahora)
    if (!(await bloquearAccesoPedidoInvitado(tx, req, pedidoId, t, acceso.sesionId))) return false
    if (!(await pedidoRecuperable(tx, pedidoId, t))) return false
    if (activas.length) {
      const ids = activas.map(({ id }) => id)
      await tx.reservaCanjeInvitado.deleteMany({ where: { claveId: { in: ids } } })
      await tx.claveRecuperacionInvitado.updateMany({
        where: { id: { in: ids }, estado: "ACTIVA" },
        data: { estado: "REVOCADA", revocadaEn: ahora, motivoRevocacion: "regenerada" },
      })
    }
    await tx.claveRecuperacionInvitado.create({
      data: { pedidoId, digest, versionSecreto: secretos.vigente.version, emitidaPorSesionId: acceso.sesionId, creadaEn: ahora },
      select: { id: true },
    })
    return true
  })
  return emitida ? { kind: "emitida", clave: presentarClaveRecuperacion(normalizada), emitidaEn: ahora } : { kind: "no_disponible" }
}

/** Sólo si hay una clave ACTIVA y cuándo se emitió; nunca la clave ni su derivado. null = sin permiso (404). */
export async function estadoClaveRecuperacion(db: Db, req: NextRequest, pedidoId: string, ahora = new Date()) {
  const acceso = await resolverAccesoPedidoInvitado(db, req, pedidoId, ahora)
  if (!acceso) return null
  const activa = await db.claveRecuperacionInvitado.findFirst({ where: { pedidoId, estado: "ACTIVA" }, select: { creadaEn: true } })
  return { emitida: !!activa, emitidaEn: activa?.creadaEn ?? null }
}

// ------------------------------------------------------------------------------------------------------------
// Paso 1: reserva
// ------------------------------------------------------------------------------------------------------------

export type ResultadoReserva =
  | { kind: "reservado"; reserva: string; codigo: string; negocioNombre: string; tokenNuevo: string | null; sesionCreada: boolean }
  | { kind: "ya_autorizado"; pedidoId: string }
  | { kind: "no_verificable" } | { kind: "limitada" } | { kind: "sin_configurar" }

/**
 * Valida la clave sin consumirla y reserva el canje para la sesión de la cookie (o una sesión nueva de 24 h).
 * Una clave inválida, revocada o consumida por otra sesión cobra el presupuesto global de inválidas y responde igual.
 */
export async function reservarCanjeInvitado(db: Db, req: NextRequest, entrada: unknown, ahora = new Date(), env: Entorno = process.env): Promise<ResultadoReserva> {
  const secretos = secretosRecuperacion(env)
  if (!secretos) return { kind: "sin_configurar" }
  const normalizada = normalizarClaveRecuperacion(entrada)
  // Mal formada (el carácter de control no coincide): nunca puede ser válida; no se consulta ni cobra.
  if (!normalizada) return { kind: "no_verificable" }

  const clave = await db.claveRecuperacionInvitado.findFirst({
    where: { digest: { in: digestsCandidatos(secretos, normalizada) } },
    select: { id: true, pedidoId: true, estado: true, consumidaPorSesionId: true },
  })
  if (!clave || clave.estado === "REVOCADA") return cobrarInvalida(db, ahora)
  if (clave.estado === "CONSUMIDA") {
    // Respuesta perdida del paso 2 con la cookie aplicada: la misma sesión conserva el permiso.
    const sesion = await resolverSesionInvitado(db, req, ahora)
    if (sesion && sesion.id === clave.consumidaPorSesionId) {
      const acceso = await resolverAccesoPedidoInvitado(db, req, clave.pedidoId, ahora)
      if (acceso?.sesionId === sesion.id) return { kind: "ya_autorizado", pedidoId: clave.pedidoId }
    }
    return cobrarInvalida(db, ahora)
  }

  // H-C5-02: la clave de un pedido fuera de su ventana (o que dejó de ser invitado) no recupera nada y responde
  // como cualquier clave inválida: cobra el presupuesto global, no el de reserva.
  const recuperable = await db.pedido.findFirst({ where: { AND: [{ id: clave.pedidoId }, pedidoRecuperableInvitado(ahora)] }, select: { id: true } })
  if (!recuperable) return cobrarInvalida(db, ahora)

  // Clave válida: sólo su presupuesto de reserva (cada paso 1, también las renovaciones).
  if (!(await consumirPresupuestoCanje(db, "reserva", clave.id, ahora))) return { kind: "limitada" }

  const resultado = await db.$transaction(async (tx): Promise<ResultadoReserva | { kind: "invalida" }> => {
    await bloquearPedidoYVinculo(tx, clave.pedidoId)
    const filas = await tx.$queryRaw<Array<{ estado: string; consumidaPorSesionId: string | null }>>`
      SELECT estado, "consumidaPorSesionId" FROM "claves_recuperacion_invitado" WHERE id = ${clave.id} FOR UPDATE
    `
    const bloqueada = filas[0]
    const t = horaBajoBloqueo(ahora)
    if (bloqueada?.estado !== "ACTIVA") {
      // Consumida mientras esperaba el bloqueo: si fue esta misma sesión (paso 2 concurrente) y conserva el permiso,
      // es un reintento; si no, la clave dejó de servir y se cobra como inválida.
      if (bloqueada?.estado === "CONSUMIDA") {
        const propia = await resolverSesionInvitado(tx, req, t)
        if (propia && propia.id === bloqueada.consumidaPorSesionId &&
            await tx.accesoPedidoInvitado.findFirst({ where: { pedidoId: clave.pedidoId, sesionId: propia.id, revocadoEn: null }, select: { sesionId: true } })) {
          return { kind: "ya_autorizado", pedidoId: clave.pedidoId }
        }
      }
      return { kind: "invalida" }
    }
    const pedido = await pedidoRecuperable(tx, clave.pedidoId, t)
    if (!pedido) return { kind: "invalida" }

    let sesionId: string
    let tokenNuevo: string | null = null
    const existente = await resolverSesionInvitado(tx, req, t)
    if (existente) {
      await tx.$queryRaw`SELECT id FROM "sesiones_invitado" WHERE id = ${existente.id} FOR SHARE`
      const revalidada = await resolverSesionInvitado(tx, req, t)
      if (revalidada?.id !== existente.id) return { kind: "no_verificable" }
      sesionId = existente.id
      const propio = await tx.accesoPedidoInvitado.findFirst({ where: { pedidoId: clave.pedidoId, sesionId, revocadoEn: null }, select: { sesionId: true } })
      if (propio) return { kind: "ya_autorizado", pedidoId: clave.pedidoId }
    } else {
      const creada = await crearSesionInvitado(tx, ahora, SESION_RECUPERACION_MS)
      sesionId = creada.id
      tokenNuevo = creada.token
    }

    const previa = await tx.reservaCanjeInvitado.findUnique({ where: { claveId_sesionId: { claveId: clave.id, sesionId } }, select: { topeEn: true } })
    if (previa && previa.topeEn > ahora) {
      const vence = Math.min(ahora.getTime() + RESERVA_RENOVACION_MS, previa.topeEn.getTime())
      await tx.reservaCanjeInvitado.update({ where: { claveId_sesionId: { claveId: clave.id, sesionId } }, data: { venceEn: new Date(vence) } })
    } else {
      if (previa) await tx.reservaCanjeInvitado.delete({ where: { claveId_sesionId: { claveId: clave.id, sesionId } } })
      await tx.reservaCanjeInvitado.create({
        data: {
          claveId: clave.id, sesionId, creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + RESERVA_RENOVACION_MS), topeEn: new Date(ahora.getTime() + RESERVA_TOPE_MS),
        },
      })
    }
    return {
      kind: "reservado", reserva: clave.id, codigo: pedido.id.slice(-6), negocioNombre: pedido.negocio.nombre,
      tokenNuevo, sesionCreada: tokenNuevo !== null,
    }
  })

  if (resultado.kind === "invalida") return cobrarInvalida(db, ahora)
  if (resultado.kind === "reservado" && resultado.sesionCreada) {
    try {
      await purgarSesionesInvitadoVacias(db, ahora)
    } catch (error) {
      console.error("[Recuperación invitada] Falló la purga de sesiones vacías:", safeErrorForLog(error))
    }
  }
  return resultado
}

// ------------------------------------------------------------------------------------------------------------
// Paso 2: confirmación
// ------------------------------------------------------------------------------------------------------------

export type ResultadoConfirmacion =
  | { kind: "autorizado"; pedidoId: string; sesionAnterior: string | null }
  | { kind: "repetir_reserva" } | { kind: "no_verificable" } | { kind: "limitada" } | { kind: "sin_configurar" }

/**
 * Consume la clave para la sesión de la cookie que tomó la reserva. Idempotente: si la clave ya fue consumida por
 * esta sesión y conserva el permiso, responde autorizado sin efectos (aunque su secreto se haya retirado: no concede
 * nada nuevo). Precisión 2 y H-C5-02: cobra el presupuesto de la sesión toda confirmación inválida, se detecte antes
 * o bajo el bloqueo: clave inexistente, revocada, consumida por otra sesión, de un pedido fuera de su ventana, o
 * ACTIVA sin una reserva de esta sesión (no revela qué claves existen). No cobran: la reserva propia vencida
 * (REPETIR_RESERVA), los reintentos idempotentes, la sesión cerrada mientras esperaba ni el secreto retirado.
 */
export async function confirmarCanjeInvitado(db: Db, req: NextRequest, reserva: unknown, ahora = new Date(), env: Entorno = process.env): Promise<ResultadoConfirmacion> {
  // H-C5-01: sin secreto vigente válido, cerrado como el resto de la recuperación.
  const secretos = secretosRecuperacion(env)
  if (!secretos) return { kind: "sin_configurar" }
  const aceptadas = new Set([secretos.vigente.version, secretos.anterior?.version].filter((v): v is string => !!v))
  const sesion = await resolverSesionInvitado(db, req, ahora)
  // Sin la cookie de la reserva (respuesta del paso 1 perdida antes de aplicarla): se repite el paso 1.
  if (!sesion) return { kind: "repetir_reserva" }
  const cobrar = async (): Promise<ResultadoConfirmacion> =>
    (await consumirPresupuestoCanje(db, "confirmacion_invalida", sesion.id, ahora)) ? { kind: "no_verificable" } : { kind: "limitada" }
  const previa = typeof reserva === "string" && RESERVA_ID.test(reserva)
    ? await db.claveRecuperacionInvitado.findUnique({
        where: { id: reserva },
        select: { id: true, pedidoId: true, estado: true, consumidaPorSesionId: true, versionSecreto: true },
      })
    : null
  const reservaPropia = previa?.estado === "ACTIVA"
    ? await db.reservaCanjeInvitado.findUnique({ where: { claveId_sesionId: { claveId: previa.id, sesionId: sesion.id } }, select: { claveId: true } })
    : null
  const legitima = !!previa && ((previa.estado === "ACTIVA" && !!reservaPropia) || (previa.estado === "CONSUMIDA" && previa.consumidaPorSesionId === sesion.id))
  if (!previa || !legitima) return cobrar()
  // H-C5-01: reserva de una clave cuyo secreto ya no se acepta (ANTERIOR retirado): no se confirma ni se cobra.
  if (previa.estado === "ACTIVA" && !aceptadas.has(previa.versionSecreto)) return { kind: "no_verificable" }

  const resultado = await db.$transaction(async (tx): Promise<ResultadoConfirmacion | { kind: "invalida" }> => {
    const { pedidoId } = previa
    await bloquearPedidoYVinculo(tx, pedidoId)
    const filas = await tx.$queryRaw<Array<{ estado: string; consumidaPorSesionId: string | null; versionSecreto: string }>>`
      SELECT estado, "consumidaPorSesionId", "versionSecreto" FROM "claves_recuperacion_invitado" WHERE id = ${previa.id} FOR UPDATE
    `
    const clave = filas[0]
    if (!clave) return { kind: "invalida" }

    // Sesiones FOR SHARE en orden de id: la titular del permiso activo (si hay) y la de la cookie.
    const activo = await tx.accesoPedidoInvitado.findFirst({ where: { pedidoId, revocadoEn: null }, select: { sesionId: true } })
    for (const id of [...new Set([sesion.id, activo?.sesionId].filter((v): v is string => !!v))].sort()) {
      await tx.$queryRaw`SELECT id FROM "sesiones_invitado" WHERE id = ${id} FOR SHARE`
    }
    await tx.$queryRaw`SELECT "sesionId" FROM "accesos_pedido_invitado" WHERE "pedidoId" = ${pedidoId} AND "revocadoEn" IS NULL FOR UPDATE`

    // Precisión 5: autorización vigente revalidada bajo bloqueo, con la hora actual (H-C5-04).
    const t = horaBajoBloqueo(ahora)
    const vigente = await resolverSesionInvitado(tx, req, t)
    if (vigente?.id !== sesion.id) return { kind: "no_verificable" }
    if (!(await pedidoRecuperable(tx, pedidoId, t))) return { kind: "invalida" }
    const titular = await tx.accesoPedidoInvitado.findFirst({ where: { pedidoId, revocadoEn: null }, select: { sesionId: true } })

    if (clave.estado === "CONSUMIDA") {
      return clave.consumidaPorSesionId === sesion.id && titular?.sesionId === sesion.id
        ? { kind: "autorizado", pedidoId, sesionAnterior: null }
        : { kind: "invalida" }
    }
    if (clave.estado !== "ACTIVA") return { kind: "invalida" }
    if (!aceptadas.has(clave.versionSecreto)) return { kind: "no_verificable" }

    const reservaFila = await tx.reservaCanjeInvitado.findUnique({
      where: { claveId_sesionId: { claveId: previa.id, sesionId: sesion.id } }, select: { venceEn: true },
    })
    // Sin reserva propia (borrada por otro canje o una regeneración mientras esperaba): inválida. Vencida: repetir.
    if (!reservaFila) return { kind: "invalida" }
    if (reservaFila.venceEn <= t) return { kind: "repetir_reserva" }

    if (titular?.sesionId === sesion.id) {
      // Ya tenía el permiso (carrera con otro canje propio): no consume la clave.
      await tx.reservaCanjeInvitado.delete({ where: { claveId_sesionId: { claveId: previa.id, sesionId: sesion.id } } })
      return { kind: "autorizado", pedidoId, sesionAnterior: null }
    }
    // Precisión 3 y 6: se revoca el permiso del pedido aunque la sesión anterior ya esté revocada; sus otros
    // pedidos y los de la sesión nueva no se tocan.
    if (titular) {
      await tx.accesoPedidoInvitado.update({
        where: { pedidoId_sesionId: { pedidoId, sesionId: titular.sesionId } },
        data: { revocadoEn: ahora, motivoRevocacion: "canje" },
      })
    }
    await tx.accesoPedidoInvitado.upsert({
      where: { pedidoId_sesionId: { pedidoId, sesionId: sesion.id } },
      create: { pedidoId, sesionId: sesion.id, concedidoEn: ahora },
      update: { revocadoEn: null, motivoRevocacion: null, concedidoEn: ahora },
    })
    await tx.claveRecuperacionInvitado.update({
      where: { id: previa.id },
      data: { estado: "CONSUMIDA", consumidaEn: ahora, consumidaPorSesionId: sesion.id },
    })
    await tx.reservaCanjeInvitado.deleteMany({ where: { claveId: previa.id } })
    return { kind: "autorizado", pedidoId, sesionAnterior: titular?.sesionId ?? null }
  })
  // H-C5-02: el cobro va en su propia sentencia, después de la transacción principal.
  return resultado.kind === "invalida" ? cobrar() : resultado
}
