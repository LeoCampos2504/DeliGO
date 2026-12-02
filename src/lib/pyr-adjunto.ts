// ============================================
// Adjuntos del chat de un pedido PyR enviados por el negocio (imagen o PDF)
// ============================================
// Lógica COMPARTIDA, sin autorización, entre los dos puntos de entrada del personal del negocio:
//   - Terminal Operativa: POST /api/operaciones/pyr/mensajes/[pedidoId]/adjunto (requireOperacionesScope);
//   - cuenta operativa personal PyR (F-T7-01 paridad): POST /api/operativo/pyr/pedidos/[id]/mensajes/adjunto
//     (resolveOperativoAreaForSlug(..., "pyr")).
// Cada ruta decide QUIÉN puede enviar y en qué negocio (autoridades separadas, nunca mezcladas); acá sólo vive QUÉ se
// acepta y CÓMO se guarda: tipos (PNG/JPG/WEBP/PDF) y firma real del archivo, 10 MB imagen / 5 MB PDF, guardado
// persistente compartido (src/lib/subida-imagen.ts: Cloudinary; en Railway/producción nunca el disco local), URL
// revalidada para el pedido, y creación del mensaje con el MISMO lock transaccional del pedido (activo, no-mesa,
// del negocio) y el bump de chatRevision en la misma transacción. La URL de almacenamiento nunca se devuelve.
//
// Trazabilidad: ChatMensaje no tiene columna de autor más allá de `remitente` ("vendedor", igual que el texto de la
// Terminal y del personal y el chat del dueño): el mensaje no registra qué terminal ni qué empleado lo envió (sin
// cambios: agregarlo requeriría una migración).

import { db } from "@/lib/db"
import { createNotification, chatMessageNotification } from "@/lib/push"
import { validateChatImageUrl, validateChatPdfUrl } from "@/lib/resource-url"
import { AlmacenamientoNoDisponibleError, firmaValida, guardarArchivo, TIPOS_ARCHIVO, TIPOS_IMAGEN } from "@/lib/subida-imagen"

export const PYR_ADJUNTO_MAX_IMAGEN = 10 * 1024 * 1024 // 10MB, igual que /api/upload
export const PYR_ADJUNTO_MAX_PDF = 5 * 1024 * 1024 // 5MB, igual que /api/upload
const MAX_TEXTO_LEN = 2000

const PHONE_PATTERN =
  /(?:(?:\+?54|0)?(?:11|[2-9]\d{2,4})[\s\-]?\d{4,}[\s\-]?\d{0,4})|(?:whatsapp\.com|wa\.me|\/send\?phone)/gi

function sanitizeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;")
}

export type AdjuntoPyrLeido =
  | { ok: true; file: File; isPdf: boolean; texto: string }
  | { ok: false; status: 400 | 413; error: string }

/** Archivo y texto opcional del formulario: tipo permitido, tamaño máximo y contenido real del archivo. */
export async function leerAdjuntoPyr(formData: FormData | null): Promise<AdjuntoPyrLeido> {
  if (!formData) return { ok: false, status: 400, error: "Solicitud inválida" }
  const file = formData.get("file")
  if (!(file instanceof File) || file.size <= 0) return { ok: false, status: 400, error: "Archivo requerido" }

  const rawTexto = formData.get("texto")
  let texto = ""
  if (typeof rawTexto === "string" && rawTexto.trim()) {
    if (rawTexto.length > MAX_TEXTO_LEN) return { ok: false, status: 400, error: "El mensaje es demasiado largo" }
    texto = sanitizeHtml(rawTexto.trim()).replace(PHONE_PATTERN, "[***]")
  }

  const isImage = TIPOS_IMAGEN.has(file.type)
  const isPdf = TIPOS_ARCHIVO.has(file.type)
  if (!isImage && !isPdf) {
    return { ok: false, status: 400, error: "Tipo de archivo no permitido. Solo imágenes (PNG, JPG, WEBP) o PDF." }
  }
  const maxSize = isPdf ? PYR_ADJUNTO_MAX_PDF : PYR_ADJUNTO_MAX_IMAGEN
  if (file.size > maxSize) {
    return { ok: false, status: 413, error: `El archivo es muy grande. Máximo ${Math.round(maxSize / (1024 * 1024))}MB.` }
  }
  if (!(await firmaValida(file, isPdf ? "file" : "image"))) return { ok: false, status: 400, error: "Contenido de archivo inválido" }
  return { ok: true, file, isPdf, texto }
}

/** Guardado persistente en `chat/<pedidoId>` + revalidación de la URL para el pedido. */
export async function guardarAdjuntoPyr(
  file: File,
  pedidoId: string,
  isPdf: boolean
): Promise<{ ok: true; url: string } | { ok: false; motivo: "almacenamiento" | "subida" | "url" }> {
  let url: string
  try {
    url = (await guardarArchivo(file, { categoria: "chat", slug: pedidoId, tipo: isPdf ? "file" : "image" })).url
  } catch (error) {
    return { ok: false, motivo: error instanceof AlmacenamientoNoDisponibleError ? "almacenamiento" : "subida" }
  }
  // Revalidación defensiva de la URL recién generada (misma regla que el chat cliente↔negocio antes de persistir).
  const validated = isPdf ? validateChatPdfUrl(url, pedidoId) : validateChatImageUrl(url, pedidoId)
  return validated.ok ? { ok: true, url: validated.value } : { ok: false, motivo: "url" }
}

export type MensajeAdjuntoCreado = { mensajeId: string; clienteId: string | null; negocioNombre: string }

/**
 * Crea el mensaje SÓLO si el pedido sigue siendo de este negocio, no-mesa y activo en este instante (SELECT … FOR
 * UPDATE), con el bump de chatRevision en la MISMA transacción. null = el pedido dejó de estar disponible.
 */
export async function crearMensajeAdjuntoPyr(p: { pedidoId: string; negocioId: string; texto: string; isPdf: boolean; url: string }): Promise<MensajeAdjuntoCreado | null> {
  const { pedidoId, negocioId, texto, isPdf, url } = p
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ clienteId: string | null; negocioNombre: string }>>`
      SELECT "clienteId", "negocioNombre"
      FROM "pedidos"
      WHERE "id" = ${pedidoId}
        AND "negocioId" = ${negocioId}
        AND "metodoEntrega" <> 'mesa'
        AND "estado" IN ('recibido', 'preparando', 'en_camino', 'listo_para_retirar')
      FOR UPDATE
    `
    if (locked.length === 0) return null

    const mensaje = await tx.chatMensaje.create({
      data: {
        pedidoId,
        remitente: "vendedor",
        texto,
        imagenUrl: isPdf ? null : url,
        archivoUrl: isPdf ? url : null,
        archivoNombre: isPdf ? "Comprobante" : null,
        archivoTipo: isPdf ? "application/pdf" : null,
        leido: false,
        fecha: new Date(),
        clienteId: null,
      },
      select: { id: true },
    })
    // P2-T04 Stage 3B (R-MUT-06): si el create falla, el bump nunca corre; si el bump fallara, se revierte todo.
    await tx.pedido.update({ where: { id: pedidoId }, data: { chatRevision: { increment: 1 } } })
    return { mensajeId: mensaje.id, clienteId: locked[0].clienteId, negocioNombre: locked[0].negocioNombre }
  })
}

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
