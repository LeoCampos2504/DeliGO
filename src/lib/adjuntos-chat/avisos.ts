// T7-F19-C3-A1: efectos posteriores al commit de un adjunto vinculado (§3.9): evento realtime con la proyección
// permitida y avisos push con el mismo flujo del POST de texto. Best-effort: nunca cambian la respuesta confirmada.
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { chatMessageNotification, createNotification } from "@/lib/push"
import { notifyPyrChatMessage } from "@/lib/pyr-chat-notification"
import { publishRealtimeEvent } from "@/lib/realtime-publish"
import { MENSAJE_FUENTE_SELECT, proyectarMensajeChat, type MensajeChatProyectado } from "./proyeccion"

export function vistaPreviaAdjunto(texto: string, tipo: "imagen" | "pdf" | null): string {
  if (texto) return texto.slice(0, 100)
  return tipo === "pdf" ? "📄 Comprobante" : "📷 Archivo adjunto"
}

/** Mensaje vinculado con la proyección de la cuenta (la misma del GET y del evento). */
export async function mensajeProyectado(mensajeId: string): Promise<MensajeChatProyectado | null> {
  const m = await db.chatMensaje.findUnique({ where: { id: mensajeId }, select: MENSAJE_FUENTE_SELECT })
  return m ? proyectarMensajeChat(m) : null
}

/** Evento realtime y avisos push del adjunto nuevo enviado desde una cuenta (Cliente o dueño). */
export async function avisarAdjuntoCuenta(p: { mensaje: MensajeChatProyectado; userType: "cliente" | "negocio"; texto: string; tipo: "imagen" | "pdf" | null }) {
  const { mensaje, userType } = p
  await publishRealtimeEvent({
    version: 1,
    type: "chat.message.created",
    eventId: mensaje.id,
    resourceId: mensaje.pedidoId,
    occurredAt: mensaje.fecha,
    payload: mensaje,
  })
  try {
    const pedido = await db.pedido.findUnique({
      where: { id: mensaje.pedidoId },
      select: { clienteId: true, negocioId: true, negocioNombre: true, clienteNombre: true, metodoEntrega: true },
    })
    if (!pedido) return
    const preview = vistaPreviaAdjunto(p.texto, p.tipo)
    if (userType === "cliente" && pedido.negocioId) {
      const reservedPushEndpoints = new Set<string>()
      const negocio = await db.negocio.findUnique({ where: { id: pedido.negocioId }, select: { pushSubscription: true } })
      const payload = chatMessageNotification(mensaje.pedidoId, pedido.clienteNombre, preview, mensaje.id)
      await createNotification({
        userId: pedido.negocioId,
        userType: "negocio",
        tipo: "chat",
        titulo: payload.title,
        cuerpo: payload.body,
        pedidoId: mensaje.pedidoId,
        negocioId: pedido.negocioId,
        sourceClienteId: pedido.clienteId,
        pushSubscription: negocio?.pushSubscription ?? null,
        pushPayload: payload,
        cleanupExpired: { model: "negocio", id: pedido.negocioId },
        reservedPushEndpoints,
      })
      if (pedido.metodoEntrega !== "mesa") {
        await notifyPyrChatMessage({
          pedidoId: mensaje.pedidoId,
          negocioId: pedido.negocioId,
          senderName: pedido.clienteNombre,
          messagePreview: preview,
          reservedPushEndpoints,
        }).catch((e) => console.error("[Push] Falló el aviso PyR de un adjunto:", safeErrorForLog(e)))
      }
    } else if (userType === "negocio" && pedido.clienteId) {
      const cliente = await db.cliente.findUnique({ where: { id: pedido.clienteId }, select: { pushSubscription: true } })
      const payload = chatMessageNotification(mensaje.pedidoId, pedido.negocioNombre, preview, mensaje.id)
      await createNotification({
        userId: pedido.clienteId,
        userType: "cliente",
        tipo: "chat",
        titulo: payload.title,
        cuerpo: payload.body,
        pedidoId: mensaje.pedidoId,
        negocioId: pedido.negocioId,
        pushSubscription: cliente?.pushSubscription ?? null,
        pushPayload: payload,
        cleanupExpired: { model: "cliente", id: pedido.clienteId },
      })
    }
  } catch (e) {
    console.error("[Push] Falló el aviso de un adjunto:", safeErrorForLog(e))
  }
}
