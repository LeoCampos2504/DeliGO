import { readFile } from "fs/promises"
import { join } from "path"

// ============================================
// DeliGO - Streaming seguro de adjuntos de chat (sin autorizacion)
// ============================================
// Helper puro y pequeño, compartido entre el proxy personal PyR
// (src/app/api/operativo/pyr/pedidos/[id]/mensajes/[messageId]/adjunto/route.ts) y el
// proxy de Terminal Operativa PyR
// (src/app/api/operaciones/pyr/mensajes/[pedidoId]/[messageId]/adjunto/route.ts).
//
// Este modulo NO consulta la base de datos, NO valida sesiones, NO decide scopes ni
// areas, y NO acepta pedidoId/messageId crudos como autorizacion. Cada endpoint hace su
// propia autorizacion completa (personal: resolveOperativoAreaForSlug; Terminal:
// requireOperacionesScope) y su propia revalidacion de la URL almacenada con
// validateChatImageUrl/validateChatPdfUrl (src/lib/resource-url.ts) ANTES de llamar a
// este helper. Este helper solo recibe un recurso YA VALIDADO y devuelve bytes +
// headers seguros - nunca la URL cruda de storage.

export type AdjuntoKind = "imagen" | "pdf"

export interface AdjuntoRecurso {
  /** URL ya validada por validateChatImageUrl/validateChatPdfUrl. */
  url: string
  kind: AdjuntoKind
  /** Nombre de presentacion sugerido (nunca una ruta ni una URL). */
  nombreDescarga: string
}

export type CabecerasDescargaAdjunto = {
  "Content-Type": string
  "Content-Disposition": string
  "X-Content-Type-Options": string
  "Cache-Control": string
  "Cross-Origin-Resource-Policy": string
  "Content-Security-Policy": string
}

export interface AdjuntoBytes {
  bytes: Uint8Array
  headers: CabecerasDescargaAdjunto
}

// T7-F19-C3-A0 (§3.8, §3.10): un adjunto heredado (URL pública vieja) nunca fue neutralizado, así que se entrega
// SIEMPRE como `attachment` (también las imágenes; un <img> igual lo muestra). Tope de bytes y de tiempo en la
// obtención; nunca sigue redirecciones.
export const ADJUNTO_HEREDADO_MAX_BYTES = 10 * 1024 * 1024 + 512 * 1024
export const ADJUNTO_HEREDADO_TIMEOUT_MS = 10_000

/** Cabeceras exactas de toda descarga de adjunto de chat (privado o heredado). */
export function cabecerasDescargaAdjunto(input: {
  contentType: string
  disposition: "inline" | "attachment"
  filename: string
}): CabecerasDescargaAdjunto {
  return {
    "Content-Type": input.contentType,
    "Content-Disposition": `${input.disposition}; filename="${input.filename}"`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  }
}

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  pdf: "application/pdf",
}

function extensionOf(pathname: string): string {
  const filename = pathname.split("/").filter(Boolean).pop() || ""
  return filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : ""
}

export function sanitizeDownloadName(name: string, extension: string): string {
  const base = name.replace(/[^a-zA-Z0-9 _.-]/g, "").trim().slice(0, 80) || "comprobante"
  return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`
}

// Lectura local: solo se invoca con una URL que ya pasó por
// validateLocalChatUploadUrl (dentro de validateChatImageUrl/validateChatPdfUrl),
// por lo que ya está acotada a uploads/chat/<pedidoId>/ con extensión permitida.
async function readLocalBytes(url: string): Promise<Buffer | null> {
  try {
    const absolutePath = join(process.cwd(), "public", url)
    const bytes = await readFile(absolutePath)
    return bytes.byteLength > ADJUNTO_HEREDADO_MAX_BYTES ? null : bytes
  } catch {
    return null
  }
}

// Fetch remoto (Cloudinary): nunca sigue redirecciones — un intermediario o una
// respuesta de redirección se descarta como si el adjunto no existiera. Tope de tiempo y de bytes.
async function fetchRemoteBytes(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(ADJUNTO_HEREDADO_TIMEOUT_MS) })
    if (res.status !== 200) return null
    const declared = res.headers.get("content-length")
    if (declared !== null && /^\d+$/.test(declared) && Number(declared) > ADJUNTO_HEREDADO_MAX_BYTES) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    if (!res.body) return Buffer.alloc(0)
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > ADJUNTO_HEREDADO_MAX_BYTES) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
  } catch {
    return null
  }
}

/**
 * Resuelve los bytes y headers seguros de un adjunto ya validado. Devuelve `null` si
 * la extensión no está permitida o si la lectura/fetch falla — en ambos casos, el
 * endpoint llamante debe responder un error genérico (nunca revelar el motivo exacto).
 */
export async function resolveAdjuntoBytes(recurso: AdjuntoRecurso): Promise<AdjuntoBytes | null> {
  const extension = recurso.kind === "pdf"
    ? "pdf"
    : extensionOf(recurso.url.startsWith("/") ? recurso.url : new URL(recurso.url).pathname)
  const contentType = CONTENT_TYPE_BY_EXTENSION[extension]
  if (!contentType) return null

  const bytes = recurso.url.startsWith("/")
    ? await readLocalBytes(recurso.url)
    : await fetchRemoteBytes(recurso.url)
  if (!bytes) return null

  const filename = sanitizeDownloadName(recurso.nombreDescarga, extension)

  return {
    bytes: new Uint8Array(bytes),
    headers: cabecerasDescargaAdjunto({ contentType, disposition: "attachment", filename }),
  }
}
