// ============================================
// T7-F19-C3-A0 — Proyecciones de mensajes de chat con campos permitidos (§3.7 del diseño C3)
// ============================================
// Ninguna respuesta HTTP ni evento realtime de chat se arma con `...mensaje`, `...fila` ni con el resultado de
// Prisma sin filtrar: cada audiencia CONSTRUYE su objeto campo por campo. Ninguna audiencia recibe imagenUrl,
// archivoUrl, storageKey, sha256, autorRef, claves de idempotencia ni ids de sesión, terminal o empleado.
// El adjunto se describe sólo con metadatos de presentación y un id opaco que resuelven las rutas de descarga de
// cada familia: el id de adjuntos_chat para los privados y `h_<mensajeId>` para los heredados (URL pública vieja).

import { sanitizeDeletedClientChatMessageForRead } from "@/lib/chat-attachment-deletion"
import { mensajeChatEnmascarado } from "./enmascarado"

export const PREFIJO_ADJUNTO_HEREDADO = "h_"

export type TipoAdjuntoProyectado = "imagen" | "pdf" | "archivo"

export interface AdjuntoProyectado {
  id: string
  tipo: TipoAdjuntoProyectado
  nombre: string
  bytes: number | null
  ancho: number | null
  alto: number | null
  disponible: boolean
}

/** Claves exactas del adjunto proyectado, en el orden en que se construye. */
export const CLAVES_ADJUNTO = ["id", "tipo", "nombre", "bytes", "ancho", "alto", "disponible"] as const

/** Campos de adjuntos_chat que la proyección necesita (nunca storageKey, sha256, huella, autorRef ni la clave). */
export const ADJUNTO_PROYECCION_SELECT = {
  id: true,
  estado: true,
  tipo: true,
  nombrePresentacion: true,
  bytes: true,
  ancho: true,
  alto: true,
} as const

/**
 * Lectura mínima de un mensaje para proyectarlo. Las URL heredadas se leen en el servidor sólo para saber si hay
 * un adjunto y de qué tipo: nunca salen de la proyección.
 */
export const MENSAJE_FUENTE_SELECT = {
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
  // T7-F19-C3-C (M82): autoría invitada y enmascarado explícito (regla única de §5.2).
  autorInvitado: true,
  enmascaradoEn: true,
  adjunto: { select: ADJUNTO_PROYECCION_SELECT },
} as const

export interface AdjuntoFuente {
  id: string
  estado: string
  tipo: string | null
  nombrePresentacion: string | null
  bytes: number | null
  ancho: number | null
  alto: number | null
}

export interface MensajeFuente {
  id: string
  pedidoId: string
  remitente: string
  texto: string | null
  fecha: Date | string
  leido: boolean
  clienteId: string | null
  imagenUrl: string | null
  archivoUrl: string | null
  archivoNombre: string | null
  archivoTipo: string | null
  autorInvitado?: boolean | null
  enmascaradoEn?: Date | string | null
  adjunto?: AdjuntoFuente | null
}

/**
 * Mensaje de una cuenta Cliente eliminada (19-B0.2D1): enmascarado para todas las audiencias y sin adjunto. La
 * autoridad única del enmascarado sigue siendo sanitizeDeletedClientChatMessageForRead.
 */
export function mensajeEnmascarado(
  m: Pick<MensajeFuente, "remitente" | "clienteId" | "autorInvitado" | "enmascaradoEn">,
): boolean {
  return mensajeChatEnmascarado(m)
}

function fechaIso(fecha: Date | string): string {
  return fecha instanceof Date ? fecha.toISOString() : new Date(fecha).toISOString()
}

function nombreHeredadoPdf(nombre: string | null): string {
  const limpio = (nombre ?? "").replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 120)
  return limpio || "Comprobante"
}

/** Adjunto de un mensaje, o null. Un mensaje enmascarado nunca expone su adjunto. */
export function proyectarAdjunto(m: MensajeFuente): AdjuntoProyectado | null {
  if (mensajeEnmascarado(m)) return null

  const privado = m.adjunto
  if (privado) {
    const tipo: TipoAdjuntoProyectado = privado.tipo === "pdf" ? "pdf" : privado.tipo === "imagen" ? "imagen" : "archivo"
    return {
      id: privado.id,
      tipo,
      nombre: privado.nombrePresentacion || (tipo === "pdf" ? "Comprobante" : "Imagen"),
      bytes: privado.bytes,
      ancho: privado.ancho,
      alto: privado.alto,
      // Sólo un adjunto vinculado se descarga; eliminando/eliminado quedan como «no disponible».
      disponible: privado.estado === "vinculado" && tipo !== "archivo",
    }
  }

  if (m.imagenUrl) {
    return {
      id: `${PREFIJO_ADJUNTO_HEREDADO}${m.id}`,
      tipo: "imagen",
      nombre: "Imagen",
      bytes: null,
      ancho: null,
      alto: null,
      disponible: true,
    }
  }
  if (m.archivoUrl) {
    const esPdf = m.archivoTipo === "application/pdf"
    return {
      id: `${PREFIJO_ADJUNTO_HEREDADO}${m.id}`,
      tipo: esPdf ? "pdf" : "archivo",
      nombre: nombreHeredadoPdf(m.archivoNombre),
      bytes: null,
      ancho: null,
      alto: null,
      // Ningún tipo heredado fuera de imagen/PDF se descarga.
      disponible: esPdf,
    }
  }
  return null
}

export type RemitenteChat = "cliente" | "vendedor" | "repartidor"

function remitenteChat(value: string): RemitenteChat {
  return value === "cliente" || value === "repartidor" ? value : "vendedor"
}

function textoVisible(m: MensajeFuente): string {
  return sanitizeDeletedClientChatMessageForRead(m).texto ?? ""
}

/** Mensaje del chat cliente↔negocio para la cuenta Cliente y el dueño (HTTP), y para el evento realtime. */
export interface MensajeChatProyectado {
  id: string
  pedidoId: string
  remitente: RemitenteChat
  texto: string
  fecha: string
  leido: boolean
  /** T7-F19-C3-C: el mensaje lo escribió un comprador invitado (autoría histórica). */
  autorInvitado: boolean
  adjunto: AdjuntoProyectado | null
}

export const CLAVES_MENSAJE_CHAT = ["id", "pedidoId", "remitente", "texto", "fecha", "leido", "autorInvitado", "adjunto"] as const

export function proyectarMensajeChat(m: MensajeFuente): MensajeChatProyectado {
  return {
    id: m.id,
    pedidoId: m.pedidoId,
    remitente: remitenteChat(m.remitente),
    texto: textoVisible(m),
    fecha: fechaIso(m.fecha),
    leido: m.leido === true,
    autorInvitado: m.autorInvitado === true,
    adjunto: proyectarAdjunto(m),
  }
}

/** Conversación de la Terminal PyR (contrato existente: texto vacío → null, remitente cliente|vendedor). */
export interface MensajePyrTerminalProyectado {
  id: string
  remitente: "cliente" | "vendedor"
  texto: string | null
  fecha: string
  autorInvitado: boolean
  adjunto: AdjuntoProyectado | null
}

export const CLAVES_MENSAJE_PYR_TERMINAL = ["id", "remitente", "texto", "fecha", "autorInvitado", "adjunto"] as const

export function proyectarMensajePyrTerminal(m: MensajeFuente): MensajePyrTerminalProyectado {
  const texto = textoVisible(m)
  return {
    id: m.id,
    remitente: m.remitente === "cliente" ? "cliente" : "vendedor",
    texto: texto ? texto : null,
    fecha: fechaIso(m.fecha),
    autorInvitado: m.autorInvitado === true,
    adjunto: proyectarAdjunto(m),
  }
}

/** Conversación del panel personal PyR (contrato existente: emisor cliente|negocio y contenido). */
export interface MensajePyrPersonalProyectado {
  id: string
  emisor: "cliente" | "negocio"
  contenido: string | null
  fecha: string
  autorInvitado: boolean
  adjunto: AdjuntoProyectado | null
}

export const CLAVES_MENSAJE_PYR_PERSONAL = ["id", "emisor", "contenido", "fecha", "autorInvitado", "adjunto"] as const

export function proyectarMensajePyrPersonal(m: MensajeFuente): MensajePyrPersonalProyectado {
  const texto = textoVisible(m)
  return {
    id: m.id,
    emisor: m.remitente === "cliente" ? "cliente" : "negocio",
    contenido: texto ? texto : null,
    fecha: fechaIso(m.fecha),
    autorInvitado: m.autorInvitado === true,
    adjunto: proyectarAdjunto(m),
  }
}

/** Vista previa de texto (lista de conversaciones y push): nunca una URL ni un nombre de archivo de almacenamiento. */
export function vistaPreviaMensaje(m: MensajeFuente | null | undefined): string | null {
  if (!m) return null
  const texto = textoVisible(m)
  if (texto) return texto
  const adjunto = proyectarAdjunto(m)
  if (!adjunto) return null
  if (adjunto.tipo === "imagen") return "📷 Imagen"
  return `📄 ${adjunto.nombre || "Archivo"}`
}
