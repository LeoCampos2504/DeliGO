// ============================================
// T7-F19-C3-A0 — Descarga de adjuntos de chat (privados y heredados), sin autorización propia (§3.8)
// ============================================
// Cada ruta de descarga resuelve PRIMERO su actor y el pedido con la autoridad de su familia (cuenta Cliente y dueño,
// Terminal PyR, personal PyR); este módulo sólo comprueba que el adjunto pertenece a ESE pedido, que está vinculado
// a un mensaje visible para esa conversación y que no está enmascarado, y lo obtiene con integridad verificada.
// Nunca devuelve ni redirige a una URL de almacenamiento.
//   - Privado (id de adjuntos_chat): almacén privado con URL firmada de 60 s, redirección única a host fijo, tope
//     igual a los bytes registrados y SHA-256 verificado. Imagen recodificada → inline; PDF → attachment.
//   - Heredado (`h_<mensajeId>`, URL pública vieja): validador de URL existente, sin redirecciones, siempre
//     attachment (nunca fue neutralizado).

import { db } from "@/lib/db"
import {
  cabecerasDescargaAdjunto,
  resolveAdjuntoBytes,
  sanitizeDownloadName,
  type AdjuntoBytes,
} from "@/lib/chat-adjunto-stream"
import { getPrivateEvidenceStorage } from "@/lib/private-evidence-storage-runtime"
import { validateChatImageUrl, validateChatPdfUrl } from "@/lib/resource-url"
import { mensajeEnmascarado, PREFIJO_ADJUNTO_HEREDADO, proyectarAdjunto } from "./proyeccion"

export type ResultadoDescargaAdjunto =
  | { ok: true; adjunto: AdjuntoBytes }
  // El adjunto no existe para ese pedido y esa conversación (o no está vinculado, o el mensaje está enmascarado).
  | { ok: false; motivo: "no_encontrado" }
  // Existe, pero no se pudo obtener con integridad (almacén sin configurar, proveedor caído, SHA distinto).
  | { ok: false; motivo: "no_disponible" }

type AlmacenLectura = { get: (input: { storageKey: string; maxBytes?: number; sha256?: string }) => Promise<Uint8Array> }

export interface DependenciasDescarga {
  lector?: Pick<typeof db, "chatMensaje" | "adjuntoChat">
  almacen?: () => AlmacenLectura
  heredado?: typeof resolveAdjuntoBytes
}

const MIME_PERMITIDOS: Record<string, { tipo: "imagen" | "pdf"; extension: string }> = {
  "image/jpeg": { tipo: "imagen", extension: "jpg" },
  "image/png": { tipo: "imagen", extension: "png" },
  "image/webp": { tipo: "imagen", extension: "webp" },
  "application/pdf": { tipo: "pdf", extension: "pdf" },
}

const MENSAJE_VISIBILIDAD_SELECT = {
  id: true,
  pedidoId: true,
  remitente: true,
  texto: true,
  fecha: true,
  leido: true,
  clienteId: true,
  imagenUrl: true,
  archivoUrl: true,
  archivoNombre: true,
  archivoTipo: true,
  // T7-F19-C3-C (M82): sin estas columnas un mensaje invitado se trataría como de una cuenta eliminada.
  autorInvitado: true,
  enmascaradoEn: true,
} as const

const NO_ENCONTRADO = { ok: false, motivo: "no_encontrado" } as const
const NO_DISPONIBLE = { ok: false, motivo: "no_disponible" } as const

function remitenteVisible(remitente: string, permitidos?: readonly string[]) {
  return !permitidos || permitidos.includes(remitente)
}

/**
 * Obtiene un adjunto por su id proyectado (`adjunto.id`) dentro de un pedido YA autorizado por la ruta.
 * `remitentesPermitidos` restringe la conversación (PyR: sólo cliente↔vendedor).
 */
export async function obtenerAdjuntoParaDescarga(
  input: { pedidoId: string; adjuntoId: string; remitentesPermitidos?: readonly string[] },
  deps: DependenciasDescarga = {},
): Promise<ResultadoDescargaAdjunto> {
  const lector = deps.lector ?? db
  const { pedidoId, adjuntoId, remitentesPermitidos } = input
  if (typeof adjuntoId !== "string" || adjuntoId.length === 0 || adjuntoId.length > 160) return NO_ENCONTRADO

  if (adjuntoId.startsWith(PREFIJO_ADJUNTO_HEREDADO)) {
    const mensajeId = adjuntoId.slice(PREFIJO_ADJUNTO_HEREDADO.length)
    if (!mensajeId) return NO_ENCONTRADO
    const mensaje = await lector.chatMensaje.findFirst({
      where: { id: mensajeId, pedidoId },
      select: { ...MENSAJE_VISIBILIDAD_SELECT, adjunto: { select: { id: true } } },
    })
    if (!mensaje || !remitenteVisible(mensaje.remitente, remitentesPermitidos)) return NO_ENCONTRADO
    return descargarHeredado(mensaje, pedidoId, deps)
  }

  const adjunto = await lector.adjuntoChat.findFirst({
    where: { id: adjuntoId, pedidoId },
    select: {
      id: true,
      estado: true,
      origen: true,
      tipo: true,
      mimeType: true,
      bytes: true,
      sha256: true,
      storageKey: true,
      nombrePresentacion: true,
      mensaje: { select: MENSAJE_VISIBILIDAD_SELECT },
    },
  })
  if (!adjunto || adjunto.estado !== "vinculado" || !adjunto.mensaje) return NO_ENCONTRADO
  if (adjunto.mensaje.pedidoId !== pedidoId) return NO_ENCONTRADO
  if (!remitenteVisible(adjunto.mensaje.remitente, remitentesPermitidos)) return NO_ENCONTRADO
  if (mensajeEnmascarado(adjunto.mensaje)) return NO_ENCONTRADO

  const formato = adjunto.mimeType ? MIME_PERMITIDOS[adjunto.mimeType] : undefined
  if (!formato || formato.tipo !== adjunto.tipo || !adjunto.storageKey || !adjunto.sha256 || !adjunto.bytes) {
    return NO_ENCONTRADO
  }

  let bytes: Uint8Array
  try {
    const almacen = (deps.almacen ?? getPrivateEvidenceStorage)()
    bytes = await almacen.get({ storageKey: adjunto.storageKey, maxBytes: adjunto.bytes, sha256: adjunto.sha256 })
  } catch {
    return NO_DISPONIBLE
  }
  if (bytes.byteLength !== adjunto.bytes) return NO_DISPONIBLE

  // Sólo una imagen recodificada por la autoridad (origen subida) se muestra inline; un heredado migrado a privado
  // es evidencia sin neutralizar y se descarga como attachment.
  const inline = formato.tipo === "imagen" && adjunto.origen === "subida"
  const nombreBase = adjunto.nombrePresentacion || (formato.tipo === "pdf" ? "comprobante" : "imagen")
  return {
    ok: true,
    adjunto: {
      bytes,
      headers: cabecerasDescargaAdjunto({
        contentType: adjunto.mimeType!,
        disposition: inline ? "inline" : "attachment",
        filename: sanitizeDownloadName(nombreBase, formato.extension),
      }),
    },
  }
}

/** Alias por mensaje (rutas PyR `…/[messageId]/adjunto`): resuelve el adjunto proyectado del mensaje. */
export async function obtenerAdjuntoDeMensajeParaDescarga(
  input: { pedidoId: string; mensajeId: string; remitentesPermitidos?: readonly string[] },
  deps: DependenciasDescarga = {},
): Promise<ResultadoDescargaAdjunto> {
  const lector = deps.lector ?? db
  const mensaje = await lector.chatMensaje.findFirst({
    where: { id: input.mensajeId, pedidoId: input.pedidoId },
    select: {
      ...MENSAJE_VISIBILIDAD_SELECT,
      adjunto: {
        select: { id: true, estado: true, tipo: true, nombrePresentacion: true, bytes: true, ancho: true, alto: true },
      },
    },
  })
  if (!mensaje || !remitenteVisible(mensaje.remitente, input.remitentesPermitidos)) return NO_ENCONTRADO
  const proyectado = proyectarAdjunto(mensaje)
  if (!proyectado || !proyectado.disponible) return NO_ENCONTRADO
  return obtenerAdjuntoParaDescarga(
    { pedidoId: input.pedidoId, adjuntoId: proyectado.id, remitentesPermitidos: input.remitentesPermitidos },
    deps,
  )
}

async function descargarHeredado(
  mensaje: {
    id: string
    remitente: string
    clienteId: string | null
    texto: string
    imagenUrl: string | null
    archivoUrl: string | null
    archivoNombre: string | null
    archivoTipo: string | null
    autorInvitado: boolean
    enmascaradoEn: Date | null
    pedidoId: string
    fecha: Date
    leido: boolean
    adjunto: { id: string } | null
  },
  pedidoId: string,
  deps: DependenciasDescarga,
): Promise<ResultadoDescargaAdjunto> {
  // Un mensaje enmascarado o ya migrado a privado no expone su URL vieja por el id heredado.
  if (mensajeEnmascarado(mensaje) || mensaje.adjunto) return NO_ENCONTRADO

  let url: string
  let kind: "imagen" | "pdf"
  if (mensaje.imagenUrl) {
    const valid = validateChatImageUrl(mensaje.imagenUrl, pedidoId)
    if (!valid.ok) return NO_ENCONTRADO
    url = valid.value
    kind = "imagen"
  } else if (mensaje.archivoUrl && mensaje.archivoTipo === "application/pdf") {
    const valid = validateChatPdfUrl(mensaje.archivoUrl, pedidoId)
    if (!valid.ok) return NO_ENCONTRADO
    url = valid.value
    kind = "pdf"
  } else {
    return NO_ENCONTRADO
  }

  const recurso = await (deps.heredado ?? resolveAdjuntoBytes)({
    url,
    kind,
    nombreDescarga: kind === "pdf" ? mensaje.archivoNombre || "comprobante" : "imagen",
  })
  if (!recurso) return NO_DISPONIBLE
  return { ok: true, adjunto: recurso }
}
