// ============================================
// T7-F19-C3-B — núcleos compartidos de las acciones del comprador (diseño C3 §4)
// ============================================
// Cancelar y confirmar la recepción de un pedido, para la cuenta (PUT /api/cliente/pedidos/[id]) y
// para el invitado (POST /api/invitado/pedidos/[id]/cancelar|confirmar). La lógica salió sin cambios
// de la ruta de la cuenta: mismos estados, mismo CAS, mismos efectos financieros y de reservas
// (`aplicarEfectosCancelacion`, R3A) y el mismo incremento condicional de deuda (Seguridad-2B).
//
// Diferencias deliberadas, iguales para los dos compradores:
//   - el pedido se bloquea `FOR UPDATE` al empezar (orden global pedido → sesión/permiso → negocio →
//     reservas, §4.2);
//   - la tolerancia de cancelación se evalúa DENTRO de la transacción, después del bloqueo, con
//     `clock_timestamp()` (no `now()`, que es el inicio de la transacción, ni la hora de la app);
//   - la confirmación se reintenta hasta 3 veces ante 40P01/40001 (F-C3-01): toda la operación está
//     en la transacción y el CAS es idempotente, así que el reintento no duplica efectos.
// El invitado revalida su permiso bajo bloqueo (`bloquearAccesoPedidoInvitado`) y su CAS exige
// `clienteId: null`. Los errores de dominio (`DeudaReversionError`, `DebtLimitExceededError`) siguen
// revirtiendo toda la transacción y nunca se reintentan.
import { Prisma, type PrismaClient } from "@prisma/client"
import type { NextRequest } from "next/server"
import { db as dbGlobal } from "@/lib/db"
import { createNotification, orderCancelledByClienteNotification, clientConfirmedNotification } from "@/lib/push"
import { notifyOperationsOrderCancelled } from "@/lib/operations-cancellation-notification"
import { aplicarEfectosCancelacion } from "@/lib/stock-lifecycle"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { notifySuperadmins, crossedDebtAlertThreshold } from "@/lib/superadmin-notifications"
import { bloquearAccesoPedidoInvitado } from "@/lib/sesion-invitado"

// Confirmar recepción es la única operación que procesa tarifa/deuda del pedido
// (Seguridad-2B). Este error de dominio dispara el rollback completo de la
// transacción (confirmación + deuda) cuando el negocio no tiene cupo; nunca
// revela saldo, límite ni importe al comprador.
export class DebtLimitExceededError extends Error {}

export type CompradorPedido =
  | { tipo: "cuenta"; clienteId: string }
  | { tipo: "invitado"; req: NextRequest }

type Tx = Prisma.TransactionClient

/** Estados desde los que el comprador puede cancelar (P2-T29B: incluye `aceptado`). */
export const ESTADOS_CANCELABLES_COMPRADOR = ["recibido", "confirmado", "aceptado"]
/** Estados en los que el comprador puede confirmar la recepción. */
export const ESTADOS_CONFIRMABLES_COMPRADOR = ["listo_para_retirar", "en_camino"]
/** Tolerancia por defecto cuando el negocio no la configuró (minutos). */
export const TOLERANCIA_CANCELACION_DEFECTO = 5

function propietario(comprador: CompradorPedido): { clienteId: string | null } {
  return comprador.tipo === "cuenta" ? { clienteId: comprador.clienteId } : { clienteId: null }
}

/** Bloquea el pedido y, para el invitado, revalida su permiso bajo ese bloqueo. */
async function bloquearYAutorizar(tx: Tx, pedidoId: string, comprador: CompradorPedido): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${pedidoId} FOR UPDATE`
  if (comprador.tipo === "invitado") return bloquearAccesoPedidoInvitado(tx, comprador.req, pedidoId)
  return true
}

/** Hora de PostgreSQL en este instante (no la del inicio de la transacción). */
async function relojDb(tx: Tx): Promise<Date> {
  const [fila] = await tx.$queryRaw<Array<{ ahora: Date }>>`SELECT clock_timestamp() AS ahora`
  return new Date(fila.ahora)
}

export type ResultadoCancelacionComprador =
  | { resultado: "cancelado"; canceladoFecha: Date }
  | { resultado: "fuera_de_tolerancia"; toleranciaMin: number }
  | { resultado: "no_cancelable" }
  | { resultado: "conflicto" }
  | { resultado: "no_encontrado" }

export async function cancelarPorComprador(
  tx: Tx, { pedidoId, comprador }: { pedidoId: string; comprador: CompradorPedido },
): Promise<ResultadoCancelacionComprador> {
  if (!(await bloquearYAutorizar(tx, pedidoId, comprador))) return { resultado: "no_encontrado" }
  const dueno = propietario(comprador)
  // Lectura fresca bajo bloqueo: la decisión de cancelar y de revertir deuda nunca se basa en un
  // `pedido` leído antes de esta acción.
  const current = await tx.pedido.findFirst({
    where: { id: pedidoId, ...dueno },
    select: { negocioId: true, estado: true, fecha: true, negocio: { select: { toleranciaCancelacion: true } } },
  })
  if (!current) return { resultado: "no_encontrado" }

  // Regla de negocio: 0 (o menos) = el negocio no permite cancelaciones.
  const toleranciaMin = current.negocio.toleranciaCancelacion ?? TOLERANCIA_CANCELACION_DEFECTO
  if (toleranciaMin <= 0) return { resultado: "no_cancelable" }
  const transcurridoMs = (await relojDb(tx)).getTime() - current.fecha.getTime()
  if (transcurridoMs > toleranciaMin * 60 * 1000) return { resultado: "fuera_de_tolerancia", toleranciaMin }

  if (!ESTADOS_CANCELABLES_COMPRADOR.includes(current.estado)) return { resultado: "conflicto" }

  const now = new Date()
  // CAS: solo gana quien encuentre el pedido todavía en un estado cancelable.
  // Evita que dos requests concurrentes (doble click, dos pestañas, reintento,
  // o una cancelación desde otro rol) cancelen y reviertan deuda dos veces.
  const cas = await tx.pedido.updateMany({
    where: { id: pedidoId, ...dueno, estado: { in: ESTADOS_CANCELABLES_COMPRADOR } },
    data: {
      estado: "cancelado",
      canceladoPor: "cliente",
      canceladoFecha: now,
    },
  })
  if (cas.count !== 1) return { resultado: "conflicto" }

  // Reversión única de deuda + liberación de reservas ACTIVA del pedido (P2-T56-R3A-I2), en esta
  // misma transacción. Si no hay cupo para revertir, lanza DeudaReversionError y hace rollback de
  // todo (incluido el CAS de arriba).
  await aplicarEfectosCancelacion(tx, {
    pedidoId,
    negocioId: current.negocioId,
    motivo: "CANCELADO_CLIENTE",
  })
  return { resultado: "cancelado", canceladoFecha: now }
}

export type AlertaDeuda = { negocioId: string; negocioNombre: string; recipientIds: string[] }

export type ResultadoConfirmacionComprador =
  | { resultado: "confirmado"; clienteConfirmaFecha: Date; debtAlert: AlertaDeuda | null }
  | { resultado: "ya_confirmado"; clienteConfirmaFecha: Date | null }
  | { resultado: "estado_invalido" }
  | { resultado: "no_encontrado" }

export async function confirmarRecepcionPorComprador(
  tx: Tx, { pedidoId, comprador }: { pedidoId: string; comprador: CompradorPedido },
): Promise<ResultadoConfirmacionComprador> {
  if (!(await bloquearYAutorizar(tx, pedidoId, comprador))) return { resultado: "no_encontrado" }
  const dueno = propietario(comprador)
  const current = await tx.pedido.findFirst({
    where: { id: pedidoId, ...dueno },
    select: {
      negocioId: true,
      estado: true,
      tarifaServicio: true,
      clienteConfirmaRecibido: true,
      clienteConfirmaFecha: true,
      deudaAcumulada: true,
    },
  })
  if (!current) return { resultado: "no_encontrado" }
  if (current.clienteConfirmaRecibido) {
    return { resultado: "ya_confirmado", clienteConfirmaFecha: current.clienteConfirmaFecha }
  }
  if (!ESTADOS_CONFIRMABLES_COMPRADOR.includes(current.estado)) return { resultado: "estado_invalido" }

  const now = new Date()
  // CAS: solo gana quien encuentre el pedido todavía sin confirmar. Evita que dos requests
  // concurrentes (doble click, dos pestañas, reintento) confirmen y cobren dos veces.
  const cas = await tx.pedido.updateMany({
    where: { id: pedidoId, ...dueno, clienteConfirmaRecibido: false, estado: { in: ESTADOS_CONFIRMABLES_COMPRADOR } },
    data: { clienteConfirmaRecibido: true, clienteConfirmaFecha: now, deudaAcumulada: true },
  })
  if (cas.count !== 1) {
    // Perdió la carrera: otra request ya confirmó, o el estado cambió entre la lectura y el CAS.
    const after = await tx.pedido.findFirst({
      where: { id: pedidoId, ...dueno },
      select: { clienteConfirmaRecibido: true, clienteConfirmaFecha: true },
    })
    if (after?.clienteConfirmaRecibido) {
      return { resultado: "ya_confirmado", clienteConfirmaFecha: after.clienteConfirmaFecha }
    }
    return { resultado: "estado_invalido" }
  }

  // Única operación financiera del ciclo de vida del pedido: se procesa acá, una única vez, atada al
  // ganador del CAS. `pedido.tarifaServicio` es el único monto usado. Los pedidos con
  // tarifaServicio=0 nunca generan deuda.
  let debtAlert: AlertaDeuda | null = null
  if (current.tarifaServicio > 0 && !current.deudaAcumulada) {
    const negocio = await tx.negocio.findUnique({
      where: { id: current.negocioId },
      select: { nombre: true, deudaTarifa: true, limiteDeuda: true },
    })
    if (!negocio) throw new DebtLimitExceededError()

    const limiteDeuda = negocio.limiteDeuda ?? 10000
    const negocioUpdate = await tx.negocio.updateMany({
      where: { id: current.negocioId, deudaTarifa: { lte: limiteDeuda - current.tarifaServicio } },
      data: { deudaTarifa: { increment: current.tarifaServicio } },
    })
    // Sin cupo de deuda: revertir también la confirmación (rollback de toda la transacción).
    if (negocioUpdate.count !== 1) throw new DebtLimitExceededError()

    // P2-T26-R2: alerta de deuda a SuperAdmin sólo al CRUZAR el 80% del límite. `deudaDespues` se
    // relee DENTRO de esta transacción, después del incremento (nunca la lectura previa al CAS más
    // el importe), para que dos confirmaciones concurrentes del mismo negocio no dupliquen la alerta.
    // Participa de esta transacción: si se revierte, la alerta tampoco queda huérfana.
    const negocioTrasIncremento = await tx.negocio.findUniqueOrThrow({
      where: { id: current.negocioId },
      select: { deudaTarifa: true },
    })
    const deudaDespues = negocioTrasIncremento.deudaTarifa
    const deudaAntes = deudaDespues - current.tarifaServicio
    if (crossedDebtAlertThreshold(deudaAntes, deudaDespues, limiteDeuda)) {
      const notified = await notifySuperadmins(tx, {
        tipo: "negocio_deuda",
        titulo: "Alerta de deuda",
        cuerpo: `${negocio.nombre} superó el 80% de su límite de deuda.`,
        datos: { entityId: current.negocioId, navigateTo: "deudas", level: "alert" },
      })
      if (notified.recipientIds.length > 0) {
        debtAlert = { negocioId: current.negocioId, negocioNombre: negocio.nombre, recipientIds: notified.recipientIds }
      }
    }
  }
  return { resultado: "confirmado", clienteConfirmaFecha: now, debtAlert }
}

// ---------------------------------------------------------------------------
// F-C3-01: reintento acotado de la confirmación ante interbloqueo o conflicto de serialización.
// ---------------------------------------------------------------------------
export const INTENTOS_CONFIRMACION = 3

/** 40P01 (deadlock) / 40001 (serialización), en cualquiera de las formas en que Prisma los expone. */
export function esConflictoReintentable(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2034") return true
    const codigo = (error.meta as { code?: unknown } | undefined)?.code
    if (codigo === "40P01" || codigo === "40001") return true
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientUnknownRequestError) {
    return /\b40P01\b|\b40001\b|deadlock detected/i.test(String(error.message))
  }
  return false
}

const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function ejecutarConReintentoAcotado<T>(
  operacion: () => Promise<T>,
  { intentos = INTENTOS_CONFIRMACION, espera = () => 20 + Math.floor(Math.random() * 60) }: { intentos?: number; espera?: () => number } = {},
): Promise<T> {
  for (let intento = 1; ; intento++) {
    try {
      return await operacion()
    } catch (error) {
      if (intento >= intentos || !esConflictoReintentable(error)) throw error
      await esperar(espera())
    }
  }
}

type Transacciones = Pick<PrismaClient, "$transaction">

/** Cancelación completa en su propia transacción. */
export function cancelarPedidoComprador(pedidoId: string, comprador: CompradorPedido, db: Transacciones = dbGlobal) {
  return db.$transaction((tx) => cancelarPorComprador(tx, { pedidoId, comprador }))
}

/** Confirmación completa en su propia transacción, con el reintento acotado de F-C3-01. */
export function confirmarRecepcionPedidoComprador(pedidoId: string, comprador: CompradorPedido, db: Transacciones = dbGlobal) {
  return ejecutarConReintentoAcotado(() => db.$transaction((tx) => confirmarRecepcionPorComprador(tx, { pedidoId, comprador })))
}

// ---------------------------------------------------------------------------
// Avisos posteriores al commit (fuera del núcleo; un fallo nunca revierte la acción).
// ---------------------------------------------------------------------------
export interface PedidoParaAvisos {
  id: string
  negocioId: string
  clienteNombre: string
  metodoEntrega: string
  mesaNumero: number | null
}

/**
 * Avisa al negocio y a Operaciones que el comprador canceló. `sourceClienteId` es la cuenta que
 * ejecutó la acción, o null para el invitado (el cuerpo embebe el alias del snapshot del pedido).
 */
export async function notificarCancelacionComprador(pedido: PedidoParaAvisos, sourceClienteId: string | null) {
  try {
    const cancellationPushEndpoints = new Set<string>()
    const negocioData = await dbGlobal.negocio.findUnique({ where: { id: pedido.negocioId }, select: { pushSubscription: true } })
    const payload = orderCancelledByClienteNotification(pedido.id, pedido.clienteNombre)
    await createNotification({
      userId: pedido.negocioId,
      userType: "negocio",
      tipo: "order_update",
      titulo: payload.title,
      cuerpo: payload.body,
      pedidoId: pedido.id,
      // 19-B0.2E1: el cuerpo embebe clienteNombre.
      sourceClienteId,
      pushSubscription: negocioData?.pushSubscription ?? null,
      pushPayload: payload,
      reservedPushEndpoints: cancellationPushEndpoints,
      cleanupExpired: { model: "negocio", id: pedido.negocioId },
    })
    await notifyOperationsOrderCancelled({
      pedidoId: pedido.id,
      negocioId: pedido.negocioId,
      metodoEntrega: pedido.metodoEntrega,
      mesaNumero: pedido.mesaNumero,
      canceladoPor: "cliente",
      reservedPushEndpoints: cancellationPushEndpoints,
    })
  } catch (pushError) {
    console.error("[Push] Failed to send cancellation notification:", safeErrorForLog(pushError))
  }
}

/** Avisa al negocio y, en domicilio, a sus repartidores activos que el comprador confirmó. */
export async function notificarConfirmacionComprador(pedido: PedidoParaAvisos, sourceClienteId: string | null) {
  try {
    const negocioData = await dbGlobal.negocio.findUnique({ where: { id: pedido.negocioId }, select: { pushSubscription: true } })
    const confirmedPayload = clientConfirmedNotification(pedido.id, pedido.clienteNombre)
    await createNotification({
      userId: pedido.negocioId,
      userType: "negocio",
      tipo: "order_update",
      titulo: confirmedPayload.title,
      cuerpo: confirmedPayload.body,
      pedidoId: pedido.id,
      // 19-B0.2E1: el cuerpo embebe clienteNombre.
      sourceClienteId,
      pushSubscription: negocioData?.pushSubscription ?? null,
      pushPayload: confirmedPayload,
      cleanupExpired: { model: "negocio", id: pedido.negocioId },
    })
    if (pedido.metodoEntrega === "domicilio") {
      const repartidores = await dbGlobal.repartidorNegocio.findMany({
        where: { negocioId: pedido.negocioId },
        include: { repartidor: { select: { id: true, pushSubscription: true, activo: true } } },
      })
      for (const rn of repartidores) {
        if (!rn.repartidor.activo) continue
        const repPayload = clientConfirmedNotification(pedido.id, pedido.clienteNombre)
        await createNotification({
          userId: rn.repartidor.id,
          userType: "repartidor",
          tipo: "order_update",
          titulo: repPayload.title,
          cuerpo: repPayload.body,
          pedidoId: pedido.id,
          sourceClienteId,
          pushSubscription: rn.repartidor.pushSubscription,
          pushPayload: repPayload,
          cleanupExpired: { model: "repartidor", id: rn.repartidor.id },
        })
      }
    }
  } catch (pushError) {
    console.error("[Push] Failed to send confirmation notification:", safeErrorForLog(pushError))
  }
}

/** Mensajes visibles, idénticos para la cuenta y el invitado. */
export const MENSAJES_ACCION_COMPRADOR = {
  noCancelable: "Este negocio no permite cancelaciones",
  fueraDeTolerancia: (min: number) => `El tiempo de cancelación de ${min} min ya pasó`,
  conflictoCancelacion: "Este pedido ya no se puede cancelar",
  deudaCancelacion: "No se pudo cancelar este pedido en este momento.",
  estadoConfirmacion: "Este pedido no se puede confirmar todavía",
  deudaConfirmacion: "No se pudo confirmar la recepción de este pedido en este momento.",
} as const
