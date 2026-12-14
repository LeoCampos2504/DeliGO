// T7-F19-C3-C: lectura del chat del comprador invitado (diseño C3 §5.3 y §5.4).
// - Sólo la cookie invitada y el predicado de C1 (familia, ventana de 30 días, sesión y permiso vigentes); nunca la
//   cookie de cuenta.
// - `knownRevision` (entero exacto) igual a la revisión vigente: `unchanged` sin leer mensajes ni marcar nada (camino
//   del sondeo de 10 s). Cualquier otro caso es una lectura completa. `unchanged` informa igual `abierto`: un cambio
//   de estado (p. ej. a terminal) no incrementa `chatRevision` y el compositor debe cerrarse igual.
// - Lectura completa: bloquea el pedido (FOR UPDATE), revalida la sesión y el permiso bajo el bloqueo (mismo orden
//   que C3-B), lee los mensajes con la proyección común y marca como leídos los del negocio y del repartidor; la
//   revisión sube sólo si se marcó algo, en la misma transacción. La revisión devuelta corresponde exactamente a la
//   instantánea devuelta (los marcados salen ya como leídos).
import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { TERMINAL_ESTADOS } from "@/lib/order-transitions"
import { bloquearPedido } from "@/lib/adjuntos-chat/autoridad"
import { MENSAJE_FUENTE_SELECT, proyectarMensajeChat, type MensajeChatProyectado } from "@/lib/adjuntos-chat/proyeccion"
import { bloquearAccesoPedidoInvitado, pedidoAccesibleInvitado } from "@/lib/sesion-invitado"

/** Remitentes cuyos mensajes cuentan como no leídos para el comprador (igual que la cuenta). */
export const REMITENTES_PARA_COMPRADOR = ["vendedor", "repartidor"] as const

const POSTGRES_INT4_MAX = 2_147_483_647

/** Igual que la cuenta: sólo un entero exacto no negativo dentro de int4 es comparable; si no, lectura completa. */
export function revisionConocida(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n <= POSTGRES_INT4_MAX ? n : null
}

export interface PedidoChatInvitado {
  id: string
  negocioNombre: string
  estado: string
  total: number
  metodoEntrega: string
  metodoPago: string
}

export type LecturaChatInvitado =
  | { unchanged: true; historyRevision: number; abierto: boolean; mensajes: [] }
  | { unchanged: false; historyRevision: number; abierto: boolean; mensajes: MensajeChatProyectado[]; pedido: PedidoChatInvitado }

const esTerminal = (estado: string) => (TERMINAL_ESTADOS as readonly string[]).includes(estado)

/** null = sin acceso (respuesta uniforme). */
export async function leerChatInvitado(
  req: NextRequest, pedidoId: string, knownRevision: number | null, ahora = new Date(),
): Promise<LecturaChatInvitado | null> {
  const filtro = pedidoAccesibleInvitado(req, ahora)
  if (!filtro) return null
  const vigente = await db.pedido.findFirst({ where: { AND: [{ id: pedidoId }, filtro] }, select: { chatRevision: true, estado: true } })
  if (!vigente) return null
  if (knownRevision !== null && knownRevision === vigente.chatRevision) {
    return { unchanged: true, historyRevision: vigente.chatRevision, abierto: !esTerminal(vigente.estado), mensajes: [] }
  }
  return db.$transaction(async (tx) => {
    const bloqueado = await bloquearPedido(tx, pedidoId)
    if (!bloqueado || !(await bloquearAccesoPedidoInvitado(tx, req, pedidoId, ahora))) return null
    const pedido = await tx.pedido.findUnique({
      where: { id: pedidoId },
      select: { id: true, negocioNombre: true, estado: true, total: true, metodoEntrega: true, metodoPago: true, chatRevision: true },
    })
    if (!pedido) return null
    const filas = await tx.chatMensaje.findMany({ where: { pedidoId }, orderBy: { fecha: "asc" }, select: MENSAJE_FUENTE_SELECT })
    const marcados = await tx.chatMensaje.updateMany({
      where: { pedidoId, remitente: { in: [...REMITENTES_PARA_COMPRADOR] }, leido: false },
      data: { leido: true },
    })
    let historyRevision = pedido.chatRevision
    if (marcados.count > 0) {
      await tx.pedido.update({ where: { id: pedidoId }, data: { chatRevision: { increment: 1 } } })
      historyRevision += 1
    }
    const mensajes = filas.map(proyectarMensajeChat)
    for (const m of mensajes) if ((REMITENTES_PARA_COMPRADOR as readonly string[]).includes(m.remitente)) m.leido = true
    return {
      unchanged: false,
      historyRevision,
      abierto: !esTerminal(pedido.estado),
      mensajes,
      pedido: {
        id: pedido.id,
        negocioNombre: pedido.negocioNombre,
        estado: pedido.estado,
        total: pedido.total,
        metodoEntrega: pedido.metodoEntrega,
        metodoPago: pedido.metodoPago,
      },
    } as const
  })
}
