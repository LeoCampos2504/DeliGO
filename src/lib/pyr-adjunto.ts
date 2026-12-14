// ============================================
// Adjuntos del chat de un pedido PyR enviados por el negocio (imagen o PDF)
// ============================================
// Dos puntos de entrada del personal del negocio, cada uno con su autoridad (nunca mezcladas):
//   - Terminal Operativa: POST /api/operaciones/pyr/mensajes/[pedidoId]/adjunto (requireOperacionesScope);
//   - cuenta operativa personal PyR: POST /api/operativo/pyr/pedidos/[id]/mensajes/adjunto
//     (resolveOperativoAreaForSlug(..., "pyr")).
// T7-F19-C3-A1: la subida es privada y vive en src/lib/adjuntos-chat/subida.ts (admisión acotada, proceso en el hijo,
// almacén privado, vinculación atómica con chatRevision y revalidación transaccional). Ya no existe el guardado con
// URL pública ni el respaldo en el disco local. Acá queda sólo el aviso al cliente, sin autorización.
//
// Trazabilidad: ChatMensaje no tiene columna de autor más allá de `remitente` ("vendedor"); el adjunto registra
// autorTipo y autorRef (pyr_terminal o pyr_personal) en adjuntos_chat.

import { db } from "@/lib/db"
import { createNotification, chatMessageNotification } from "@/lib/push"

export type MensajeAdjuntoCreado = { mensajeId: string; clienteId: string | null; negocioNombre: string }

/** Aviso al cliente con el flujo de chat existente (best-effort: nunca cambia la respuesta ya confirmada). */
export async function notificarAdjuntoPyr(p: { creado: MensajeAdjuntoCreado; pedidoId: string; negocioId: string; texto: string; isPdf: boolean; etiqueta: string }) {
  const { creado, pedidoId, negocioId, texto, isPdf, etiqueta } = p
  if (!creado.clienteId) return
  try {
    const cliente = await db.cliente.findUnique({ where: { id: creado.clienteId }, select: { pushSubscription: true } })
    const preview = texto || (isPdf ? "📄 Comprobante" : "📷 Imagen")
    const payload = chatMessageNotification(pedidoId, creado.negocioNombre, preview)
    await createNotification({
      userId: creado.clienteId,
      userType: "cliente",
      tipo: "chat",
      titulo: payload.title,
      cuerpo: payload.body,
      pedidoId,
      negocioId,
      pushSubscription: cliente?.pushSubscription ?? null,
      pushPayload: payload,
      cleanupExpired: { model: "cliente", id: creado.clienteId },
    })
  } catch {
    console.error(`[${etiqueta}] Falló una notificación de adjunto`)
  }
}
