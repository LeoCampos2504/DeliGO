// T7-F19-C3-A1: efectos posteriores al commit de un adjunto vinculado (§3.9): evento realtime con la proyección
// permitida y avisos push con el mismo flujo del POST de texto. Best-effort: nunca cambian la respuesta confirmada.
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { chatMessageNotification, createNotification } from "@/lib/push"
import { notifyPyrChatMessage } from "@/lib/pyr-chat-notification"
import { publicarMensajeComprador } from "@/lib/realtime-invitado"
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

type PedidoAviso = { clienteId: string | null; negocioId: string | null; clienteNombre: string; metodoEntrega: string }

/**
 * T7-F19-C4: única publicación realtime de un mensaje confirmado, para todos los productores (texto y adjunto de la
 * cuenta, del dueño, del invitado, de la Terminal y del personal PyR). Dos eventos separados, cada uno una sola vez:
 * `chat.message.created` para las cuentas (el servicio nunca lo entrega a invitados) y, sólo si el pedido tiene un
 * permiso invitado vigente, `chat.message.created.comprador` para ese invitado. Best-effort: nunca lanza.
 */
export async function publicarMensajeChat(mensaje: MensajeChatProyectado): Promise<void> {
  await publishRealtimeEvent({
    version: 1,
    type: "chat.message.created",
    eventId: mensaje.id,
    resourceId: mensaje.pedidoId,
    occurredAt: mensaje.fecha,
    payload: mensaje,
  })
  await publicarMensajeComprador(mensaje)
}

/**
 * T7-F19-C3-D: evento realtime de un mensaje ya confirmado de la Terminal o del personal PyR (texto o adjunto), con la
 * proyección permitida y el mismo contrato que la cuenta (eventId = id del mensaje: el servicio deduplica). Se llama
 * una sola vez, después del commit y sólo para un mensaje nuevo. Best-effort: nunca lanza ni cambia la respuesta.
 */
export async function publicarMensajeConfirmado(mensajeId: string): Promise<void> {
  try {
    const mensaje = await mensajeProyectado(mensajeId)
    if (mensaje) await publicarMensajeChat(mensaje)
  } catch (error) {
    console.error("[Realtime] Falló la publicación de un mensaje confirmado:", safeErrorForLog(error))
  }
}

/**
 * Aviso al negocio (y fan-out PyR fuera de mesa) de un mensaje del comprador. `sourceClienteId`: la cuenta emisora;
 * null para el invitado (T7-F19-C3-C: el aviso no se asocia a ninguna cuenta y su cuerpo usa el alias del snapshot).
 */
async function avisarNegocioMensajeComprador(pedido: PedidoAviso, mensaje: MensajeChatProyectado, preview: string, sourceClienteId: string | null) {
  if (!pedido.negocioId) return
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
    sourceClienteId,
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
    }).catch((e) => console.error("[Push] Falló el aviso PyR de un mensaje:", safeErrorForLog(e)))
  }
}

/**
 * T7-F19-C3-C: evento realtime y avisos de un mensaje nuevo del comprador invitado (texto o adjunto). Mismo destino
 * que la cuenta (negocio y PyR) sin cuenta de origen. Best-effort: nunca cambia la respuesta confirmada.
 */
export async function avisarMensajeInvitado(p: { mensaje: MensajeChatProyectado; preview: string }) {
  await publicarMensajeChat(p.mensaje)
  try {
    const pedido = await db.pedido.findUnique({
      where: { id: p.mensaje.pedidoId },
      select: { clienteId: true, negocioId: true, clienteNombre: true, metodoEntrega: true },
    })
    if (pedido) await avisarNegocioMensajeComprador(pedido, p.mensaje, p.preview, null)
  } catch (e) {
    console.error("[Push] Falló el aviso de un mensaje invitado:", safeErrorForLog(e))
  }
}

/** Evento realtime y avisos push del adjunto nuevo enviado desde una cuenta (Cliente o dueño). */
export async function avisarAdjuntoCuenta(p: { mensaje: MensajeChatProyectado; userType: "cliente" | "negocio"; texto: string; tipo: "imagen" | "pdf" | null }) {
  const { mensaje, userType } = p
  await publicarMensajeChat(mensaje)
  try {
    const pedido = await db.pedido.findUnique({
      where: { id: mensaje.pedidoId },
      select: { clienteId: true, negocioId: true, negocioNombre: true, clienteNombre: true, metodoEntrega: true },
    })
    if (!pedido) return
    const preview = vistaPreviaAdjunto(p.texto, p.tipo)
    if (userType === "cliente" && pedido.negocioId) {
      await avisarNegocioMensajeComprador(pedido, mensaje, preview, pedido.clienteId)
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
