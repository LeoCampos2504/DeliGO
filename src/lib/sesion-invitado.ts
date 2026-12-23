import { randomBytes } from "crypto"
import type { Prisma, PrismaClient } from "@prisma/client"
import type { NextRequest, NextResponse } from "next/server"
import { hashSessionToken } from "@/lib/auth"
import { ESTADOS_PEDIDO, TERMINAL_ESTADOS } from "@/lib/order-transitions"

export const INVITADO_COOKIE = "__Host-deligo_invitado"
const TOKEN_VALIDO = /^[A-Za-z0-9_-]{43}$/
const DIA_SEGUNDOS = 86_400
const VENTANA_ACCESO_MS = 30 * DIA_SEGUNDOS * 1000
/** D6: un pedido cerrado sigue accesible como invitado durante 30 días desde su cierre registrado. */
export const VENTANA_ACCESO_INVITADO_MS = VENTANA_ACCESO_MS
const ROTAR_DESPUES_MS = 180 * DIA_SEGUNDOS * 1000
const REINTENTO_RENOVACION_MS = 60_000
const COOKIE = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const

type LectorSesion = Pick<Prisma.TransactionClient, "sesionInvitado">
type LectorAcceso = Pick<Prisma.TransactionClient, "accesoPedidoInvitado">
type Transacciones = Pick<PrismaClient, "$transaction">

function credencial(hash: string): Prisma.SesionInvitadoWhereInput {
  return { revocadaEn: null, OR: [{ tokenHash: hash }, { tokenPendienteHash: hash }] }
}

function hashCookie(req: NextRequest): string | null {
  const token = req.cookies.get(INVITADO_COOKIE)?.value
  return token && TOKEN_VALIDO.test(token) ? hashSessionToken(token) : null
}

/**
 * Hora con la que se revalida bajo bloqueo. `ahora` se toma al empezar la solicitud; si esperó un bloqueo, otra
 * transacción pudo cerrar el pedido después y con la hora vieja ese cierre quedaría «en el futuro» y fuera de la ventana
 * (F-C5-01; P6 de C6). Las marcas que se escriben siguen usando `ahora` (H-C5-04).
 */
export function horaBajoBloqueo(ahora: Date): Date {
  return new Date(Math.max(ahora.getTime(), Date.now()))
}

// Ventana y familia del pedido, sin la condición de vínculo (la agregan pedidoEnVentana y pedidoVigente).
function ventanaYFamilia(ahora: Date): Prisma.PedidoWhereInput {
  const desde = new Date(ahora.getTime() - VENTANA_ACCESO_MS)
  const cierreVigente = { gt: desde, lte: ahora }
  return {
    clienteId: null,
    metodoEntrega: { in: ["retiro", "domicilio"] },
    OR: [
      { estado: { notIn: [...TERMINAL_ESTADOS] } },
      { estado: "cancelado", canceladoFecha: cierreVigente },
      { estado: "entregado", entregadoFecha: cierreVigente },
    ],
  }
}

// T7-F19-C6 (§4.1, exclusión permanente): un pedido vinculado a una cuenta (`vinculadoEn` no nulo) deja de existir para
// TODAS las vías invitadas, para siempre: también después del borrado de la cuenta, cuando `clienteId` vuelve a NULL.
// Este predicado es la base de C1 (lecturas, listas, resumen, acciones y chat), C4 (token, sala, servicio y G2) y C5
// (emisión, reserva y confirmación). No depende de que la vinculación haya revocado accesos y claves (M84 lo verifica
// al commit): es una segunda capa independiente.
function pedidoEnVentana(ahora: Date): Prisma.PedidoWhereInput {
  return { ...ventanaYFamilia(ahora), pedidoInvitado: { is: { vinculadoEn: null } } }
}

// T7-F19-C5: único predicado de «pedido recuperable con clave»: vínculo invitado explícito, sin vincular a una cuenta
// (C6) y la misma ventana y familia que la lectura de C1 (sin cuenta, retiro o domicilio, activo o cerrado dentro de
// 30 días).
export function pedidoRecuperableInvitado(ahora: Date): Prisma.PedidoWhereInput {
  return pedidoEnVentana(ahora)
}

function pedidoVigente(ahora: Date): Prisma.PedidoInvitadoWhereInput {
  return { vinculadoEn: null, pedido: ventanaYFamilia(ahora) }
}

function sesionVigente(hash: string, ahora: Date): Prisma.SesionInvitadoWhereInput {
  return {
    AND: [
      credencial(hash),
      {
        OR: [
          { expiraSinPedidosEn: { gt: ahora } },
          { accesos: { some: { revocadoEn: null, invitado: pedidoVigente(ahora) } } },
        ],
      },
    ],
  }
}

// La emisión pública exige flag y presupuesto. T7-F19-C5: la recuperación sólo llama a este helper dentro de la
// transacción que valida la clave privada y su presupuesto de reserva, con un plazo sin pedidos de 24 h: una sesión
// creada por un canje que no se confirma queda purgable al día siguiente.
export async function crearSesionInvitado(db: LectorSesion, ahora: Date, expiraSinPedidosMs = VENTANA_ACCESO_MS) {
  const token = randomBytes(32).toString("base64url")
  const { id } = await db.sesionInvitado.create({
    data: { tokenHash: hashSessionToken(token), creadaEn: ahora, expiraSinPedidosEn: new Date(ahora.getTime() + expiraSinPedidosMs) },
    select: { id: true },
  })
  return { id, token }
}

export function setSesionInvitadoCookie(response: NextResponse, token: string): void {
  response.cookies.set(INVITADO_COOKIE, token, { ...COOKIE, maxAge: 365 * DIA_SEGUNDOS })
}

export async function resolverSesionInvitado(db: LectorSesion, req: NextRequest, ahora = new Date()) {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  return db.sesionInvitado.findFirst({
    where: sesionVigente(tokenHash, ahora),
    select: { id: true },
  })
}

// F19-B deberá llamar a esta guarda dentro de la transacción, antes de efectos o replays.
export async function bloquearSesionInvitadoParaCompra(
  tx: Prisma.TransactionClient, req: NextRequest, sesionEsperadaId: string,
) {
  const hash = hashCookie(req)
  if (!hash) return null
  const where = { id: sesionEsperadaId, tokenHash: hash, ...sesionVigente(hash, new Date()) }
  const sesion = await tx.sesionInvitado.findFirst({ where, select: { id: true } })
  if (!sesion) return null
  await tx.$queryRaw`SELECT id FROM "sesiones_invitado" WHERE id = ${sesion.id} FOR UPDATE`
  return tx.sesionInvitado.findFirst({
    where: { ...where, ...sesionVigente(hash, new Date()) },
    select: { id: true },
  })
}

export async function resolverAccesoPedidoInvitado(db: LectorAcceso, req: NextRequest, pedidoId: string, ahora = new Date()) {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  // Se comprueban en una consulta el vínculo explícito, el permiso, la sesión y la ventana del pedido.
  return db.accesoPedidoInvitado.findFirst({
    where: { pedidoId, revocadoEn: null, sesion: credencial(tokenHash), invitado: pedidoVigente(ahora) },
    select: { pedidoId: true, sesionId: true },
  })
}

// T7-F19-C1: predicado único para LEER pedidos como invitado. Exige el vínculo explícito
// `PedidoInvitado`, un permiso sin revocar de la credencial de la cookie y la ventana del pedido,
// con las mismas condiciones que `resolverAccesoPedidoInvitado`. Se usa como `where` de la misma
// consulta que lee los datos: autorización y lectura ocurren sobre la misma instantánea. No lee la
// cookie de cuenta, no escribe y no renueva la sesión. Sin cookie válida devuelve null.
export function pedidoAccesibleInvitado(req: NextRequest, ahora: Date): Prisma.PedidoWhereInput | null {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  return {
    AND: [
      pedidoEnVentana(ahora),
      { pedidoInvitado: { accesos: { some: { revocadoEn: null, sesion: credencial(tokenHash) } } } },
    ],
  }
}

// T7-F19-C2: sesión de la credencial de la cookie, sin revocar. Sólo sirve para derivar valores
// opacos (ámbito y claves de novedad); nunca autoriza por sí misma una lectura.
export async function sesionDeCredencialInvitado(db: LectorSesion, req: NextRequest): Promise<{ id: string } | null> {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  return db.sesionInvitado.findFirst({ where: credencial(tokenHash), select: { id: true } })
}

// T7-F19-C2: novedad pendiente = el permiso vigente de ESTA credencial no revisó el estado actual
// del pedido (`COALESCE(estadoRevisado, 'recibido') <> pedido.estado`). Prisma no compara columnas de
// tablas distintas, así que se expresa como disyunción finita sobre los estados conocidos. Se combina
// SIEMPRE con `pedidoAccesibleInvitado` (que aporta ventana y familia); el índice parcial de la
// migración 76 admite un solo permiso activo por pedido, así que el permiso es el mismo.
export function pedidoConNovedadInvitado(req: NextRequest): Prisma.PedidoWhereInput | null {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  return {
    OR: ESTADOS_PEDIDO.map((estado) => ({
      estado,
      pedidoInvitado: { accesos: { some: {
        revocadoEn: null,
        sesion: credencial(tokenHash),
        OR: estado === "recibido"
          ? [{ estadoRevisado: { not: "recibido" } }]
          : [{ estadoRevisado: null }, { estadoRevisado: { not: estado } }],
      } } },
    })),
  }
}

export type ResultadoRevisionInvitado = "revisado" | "no_disponible" | "desactualizado"

// T7-F19-C2 (D-C2-3): marca como revisado el estado que el invitado efectivamente vio. Una sola
// transacción (READ COMMITTED), con el orden global de bloqueo Pedido → sesión → permiso:
//   1. `FOR NO KEY UPDATE` del pedido: una transición concurrente espera, o esta marca espera a que la
//      transición confirme. No alcanza `FOR SHARE`: escribir el permiso dispara la verificación diferida de M84, que
//      al commit pide el pedido `FOR NO KEY UPDATE`, y dos marcas simultáneas con `FOR SHARE` se interbloqueaban.
//   2. `FOR SHARE` de la sesión de la credencial y `FOR NO KEY UPDATE` de su permiso: una revocación concurrente
//      espera hasta el final, y el `updateMany` del paso 5 ya no espera nada (P6: la ventana no puede vencer entre la
//      comprobación y la escritura).
//   3. Autorización completa de C1 (`pedidoAccesibleInvitado`) leída DESPUÉS de los bloqueos. Sin
//      acceso → no_disponible, antes de mirar el estado (no revela si el pedido avanzó).
//   4. Estado vigente distinto del mostrado → desactualizado: nunca se marca un estado posterior.
//   5. `updateMany` del permiso vigente de esa sesión; sólo `count === 1` es éxito.
// No toca `Pedido`, `SesionInvitado`, stock ni finanzas. No crea una autoridad de estado nueva.
export async function marcarEstadoRevisadoInvitado(
  db: Transacciones, req: NextRequest, pedidoId: string, estado: string, ahora = new Date(),
): Promise<ResultadoRevisionInvitado> {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return "no_disponible"
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${pedidoId} FOR NO KEY UPDATE`
    const sesion = await tx.sesionInvitado.findFirst({ where: credencial(tokenHash), select: { id: true } })
    if (!sesion) return "no_disponible"
    await tx.$queryRaw`SELECT id FROM "sesiones_invitado" WHERE id = ${sesion.id} FOR SHARE`
    await tx.$queryRaw`SELECT "pedidoId" FROM "accesos_pedido_invitado" WHERE "pedidoId" = ${pedidoId} AND "sesionId" = ${sesion.id} FOR NO KEY UPDATE`
    // P6: la ventana se evalúa con la hora posterior a TODOS los bloqueos.
    const filtro = pedidoAccesibleInvitado(req, horaBajoBloqueo(ahora))
    if (!filtro) return "no_disponible"
    const pedido = await tx.pedido.findFirst({ where: { AND: [{ id: pedidoId }, filtro] }, select: { estado: true } })
    if (!pedido) return "no_disponible"
    if (pedido.estado !== estado) return "desactualizado"
    const marcado = await tx.accesoPedidoInvitado.updateMany({
      where: { pedidoId, sesionId: sesion.id, revocadoEn: null, sesion: credencial(tokenHash) },
      data: { estadoRevisado: estado },
    })
    return marcado.count === 1 ? "revisado" : "no_disponible"
  })
}

// T7-F19-C3-B (diseño §4.2): revalida el permiso del invitado para ACTUAR sobre un pedido, dentro de
// la transacción del llamador y con el pedido YA bloqueado `FOR UPDATE` por él. Orden global:
// pedido → sesión (`FOR SHARE`) → permiso (`FOR SHARE`) → autorización completa de C1 leída después
// de los bloqueos. Una revocación o un cierre de sesión concurrentes esperan al final de la acción;
// si ganaron antes, la acción ve el permiso caído. Sin permiso → false (el llamador responde 404).
export async function bloquearAccesoPedidoInvitado(
  tx: Prisma.TransactionClient, req: NextRequest, pedidoId: string, ahora = new Date(), sesionEsperadaId?: string,
): Promise<boolean> {
  return (await sesionConAccesoBloqueado(tx, req, pedidoId, ahora, { sesionEsperadaId })) !== null
}

/**
 * T7-F19-C6 etapa 6: la misma revalidación para VINCULAR el pedido a una cuenta. Toma el permiso `FOR UPDATE` (la
 * vinculación lo revoca en la misma transacción) y devuelve la sesión vinculante, o null sin permiso (404).
 */
export async function bloquearAccesoParaVincular(
  tx: Prisma.TransactionClient, req: NextRequest, pedidoId: string, ahora = new Date(),
): Promise<string | null> {
  return sesionConAccesoBloqueado(tx, req, pedidoId, ahora, { exclusivo: true })
}

async function sesionConAccesoBloqueado(
  tx: Prisma.TransactionClient, req: NextRequest, pedidoId: string, ahora: Date,
  { sesionEsperadaId, exclusivo = false }: { sesionEsperadaId?: string; exclusivo?: boolean },
): Promise<string | null> {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  const sesion = await tx.sesionInvitado.findFirst({ where: credencial(tokenHash), select: { id: true } })
  if (!sesion) return null
  // T7-F19-C3-C: el autor registrado (autorRef) debe ser la misma sesión que se revalida.
  if (sesionEsperadaId !== undefined && sesion.id !== sesionEsperadaId) return null
  await tx.$queryRaw`SELECT id FROM "sesiones_invitado" WHERE id = ${sesion.id} FOR SHARE`
  if (exclusivo) {
    await tx.$queryRaw`SELECT "pedidoId" FROM "accesos_pedido_invitado" WHERE "pedidoId" = ${pedidoId} AND "sesionId" = ${sesion.id} FOR UPDATE`
  } else {
    await tx.$queryRaw`SELECT "pedidoId" FROM "accesos_pedido_invitado" WHERE "pedidoId" = ${pedidoId} AND "sesionId" = ${sesion.id} FOR SHARE`
  }
  // P6 (residuo de F-C5-01): ventana, familia y exclusión de C6 con la hora posterior a los bloqueos.
  const filtro = pedidoAccesibleInvitado(req, horaBajoBloqueo(ahora))
  if (!filtro) return null
  const visible = await tx.pedido.findFirst({ where: { AND: [{ id: pedidoId }, filtro] }, select: { id: true } })
  return visible ? sesion.id : null
}

export async function renovarSesionInvitado(db: LectorSesion, req: NextRequest, ahora = new Date()) {
  const hash = hashCookie(req)
  if (!hash) return { kind: "invalida" } as const
  const sesion = await db.sesionInvitado.findFirst({
    where: sesionVigente(hash, ahora),
    select: { id: true, tokenHash: true, creadaEn: true, tokenRenovadoEn: true, tokenPendienteHash: true, tokenPendienteEn: true },
  })
  if (!sesion) return { kind: "invalida" } as const
  const vigente = { id: sesion.id, revocadaEn: null, ...sesionVigente(hash, ahora) }

  // La credencial anterior sigue vigente hasta que el navegador confirma la recepción.
  if (sesion.tokenPendienteHash === hash) {
    const resultado = await db.sesionInvitado.updateMany({
      where: { ...vigente, tokenPendienteHash: hash },
      data: { tokenHash: hash, tokenRenovadoEn: sesion.tokenPendienteEn, tokenPendienteHash: null, tokenPendienteEn: null },
    })
    return { kind: resultado.count ? "vigente" : "conflicto" } as const
  }

  const ultimaEmision = sesion.tokenRenovadoEn ?? sesion.creadaEn
  if (ahora.getTime() - ultimaEmision.getTime() < ROTAR_DESPUES_MS) return { kind: "vigente" } as const

  const token = randomBytes(32).toString("base64url")
  const reintentarAntesDe = new Date(ahora.getTime() - REINTENTO_RENOVACION_MS)
  const resultado = await db.sesionInvitado.updateMany({
    where: {
      ...vigente,
      tokenHash: hash,
      OR: [{ tokenPendienteEn: null }, { tokenPendienteEn: { lte: reintentarAntesDe } }],
    },
    data: { tokenPendienteHash: hashSessionToken(token), tokenPendienteEn: ahora },
  })
  return resultado.count ? { kind: "emitida", token } as const : { kind: "conflicto" } as const
}

// T7-F19-C4: sesión invitada activa por id (comprobación del servicio de chat al conectar). Mismo criterio que
// `sesionVigente`, pero por id: sin revocar y con vencimiento sin pedidos futuro o algún permiso vigente.
export async function sesionInvitadoActivaPorId(db: LectorSesion, id: string, ahora = new Date()): Promise<boolean> {
  const sesion = await db.sesionInvitado.findFirst({
    where: {
      id,
      revocadaEn: null,
      OR: [
        { expiraSinPedidosEn: { gt: ahora } },
        { accesos: { some: { revocadoEn: null, invitado: pedidoVigente(ahora) } } },
      ],
    },
    select: { id: true },
  })
  return Boolean(sesion)
}

// T7-F19-C4 (G2): sesión del único permiso invitado vigente de un pedido, con el predicado completo de
// `resolverAccesoPedidoInvitado` pero por pedido: vínculo PedidoInvitado, permiso sin revocar, sesión sin revocar y
// pedido en su ventana (sin cuenta y fuera de mesa). El índice único parcial garantiza a lo sumo uno.
export async function sesionDestinatariaPedidoInvitado(db: LectorAcceso, pedidoId: string, ahora = new Date()): Promise<string | null> {
  const acceso = await db.accesoPedidoInvitado.findFirst({
    where: { pedidoId, revocadoEn: null, sesion: { revocadaEn: null }, invitado: pedidoVigente(ahora) },
    select: { sesionId: true },
  })
  return acceso?.sesionId ?? null
}

export async function revocarSesionInvitado(db: LectorSesion, req: NextRequest, response: NextResponse, ahora = new Date()) {
  const tokenHash = hashCookie(req)
  let revocada: string | null = null
  if (tokenHash) {
    const sesion = await db.sesionInvitado.findFirst({ where: credencial(tokenHash), select: { id: true } })
    if (sesion) {
      const r = await db.sesionInvitado.updateMany({
        where: { id: sesion.id, revocadaEn: null },
        data: { revocadaEn: ahora, tokenPendienteHash: null, tokenPendienteEn: null },
      })
      if (r.count) revocada = sesion.id
    }
  }
  response.cookies.set(INVITADO_COOKIE, "", { ...COOKIE, maxAge: 0 })
  // T7-F19-C4: id de la sesión revocada por esta llamada (para la orden G3 después del commit), o null.
  return revocada
}

export async function purgarSesionesInvitadoVacias(db: Transacciones, ahora = new Date()): Promise<number> {
  return db.$transaction(async (tx) => {
    const sesiones = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT sesion.id
      FROM "sesiones_invitado" sesion
      WHERE sesion."expiraSinPedidosEn" <= (${ahora}::timestamptz AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM "accesos_pedido_invitado" acceso WHERE acceso."sesionId" = sesion.id)
      ORDER BY sesion."expiraSinPedidosEn", sesion.id
      LIMIT 256
      FOR UPDATE OF sesion SKIP LOCKED
    `
    if (sesiones.length === 0) return 0
    // Nueva lectura con los locks tomados. Una concesión concurrente gana o ve la sesión purgada.
    const { count } = await tx.sesionInvitado.deleteMany({
      where: { id: { in: sesiones.map(({ id }) => id) }, expiraSinPedidosEn: { lte: ahora }, accesos: { none: {} } },
    })
    return count
  }, { isolationLevel: "ReadCommitted" })
}
