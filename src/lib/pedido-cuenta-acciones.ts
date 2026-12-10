"use client"

import { useChatStore } from "@/store/chat-store"

// T7-F19-C2 (acceso unificado): reglas de presentación de las acciones de un pedido de la CUENTA
// cliente (chat y seguimiento). Sólo deciden si se ofrece el botón: el servidor sigue siendo la
// autoridad de permisos (chat: `/api/chat/*`; seguimiento: `/api/tracking/*`).

/** Igual que `/api/chat/conversaciones`: archivados entregados/cancelados con fecha de pedido ≥ hoy − 10 días. */
export const DIAS_VENTANA_CHAT_ARCHIVADO = 10

const ESTADOS_TERMINADOS = new Set(["entregado", "cancelado"])

export function chatDisponibleParaPedidoCuenta(pedido: { estado: string; fecha: string }, ahora = Date.now()): boolean {
  if (!ESTADOS_TERMINADOS.has(pedido.estado)) return true
  const fecha = Date.parse(pedido.fecha)
  if (!Number.isFinite(fecha)) return false
  const corte = new Date(ahora)
  corte.setDate(corte.getDate() - DIAS_VENTANA_CHAT_ARCHIVADO)
  return fecha >= corte.getTime()
}

/** Misma condición que el botón «Seguir delivery en vivo» de `ClientOrdersPanel`. */
export function puedeSeguirDeliveryCuenta(pedido: { metodoEntrega: string; estado: string; seguimientoDeliveryActivo?: boolean }): boolean {
  return pedido.metodoEntrega === "domicilio" && pedido.estado === "en_camino" && pedido.seguimientoDeliveryActivo !== false
}

/** Abre la conversación existente del pedido en el ChatSheet global (motor, sockets y permisos sin cambios). */
export function abrirChatPedidoCuenta(pedidoId: string) {
  const chat = useChatStore.getState()
  chat.openConversation(pedidoId)
  chat.setSheetOpen(true)
}

/** Abre la lista de conversaciones (activas y archivadas según la política vigente). */
export function abrirListaChatsCuenta() {
  const chat = useChatStore.getState()
  chat.closeConversation()
  chat.setSheetOpen(true)
}
