// T7-F19-C3-C: transporte del chat del comprador invitado en el navegador (diseño C3 §5.4).
// - Lectura bajo la clave `["invitado", generacion, "chat", pedidoId]`: un cambio de identidad invitada (ámbito)
//   descarta la generación entera, chat incluido.
// - `knownRevision`: la revisión de la última lectura completa aplicada; si el servidor responde `unchanged`, se
//   conserva la instantánea vigente (el sondeo de 10 s no relee mensajes ni marca nada).
// - Texto con Idempotency-Key estable por intento de envío: un reintento nunca duplica el mensaje.
// - Adjuntos por la misma subida privada que la cuenta (enviarAdjuntoPrivado), hacia la ruta invitada.
import type { QueryClient } from "@tanstack/react-query"
import type { MensajeChatProyectado } from "@/lib/adjuntos-chat/proyeccion"
import { enviarAdjuntoPrivado } from "@/lib/adjuntos-chat/cliente"
import { claveInvitado, ErrorConsultaInvitado } from "@/lib/pedidos-invitado-cliente"

export const SONDEO_CHAT_INVITADO_MS = 10_000
export const SONDEO_CHAT_INVITADO_MAX_MS = 60_000
export const CHAT_INVITADO_NO_DISPONIBLE = "Este pedido ya no está disponible"

export interface PedidoChatInvitadoCliente {
  id: string
  negocioNombre: string
  estado: string
  total: number
  metodoEntrega: string
  metodoPago: string
}

export interface ChatInvitadoCliente {
  historyRevision: number
  abierto: boolean
  mensajes: MensajeChatProyectado[]
  pedido: PedidoChatInvitadoCliente
}

type MensajeEnVivo = Omit<MensajeChatProyectado, "autorInvitado">

export const claveChatInvitado = (generacion: number, pedidoId: string) => claveInvitado(generacion, "chat", pedidoId)

const url = (pedidoId: string, resto = "") => `/api/invitado/pedidos/${encodeURIComponent(pedidoId)}/chat${resto}`

/** Intervalo del sondeo: 10 s; con fallos consecutivos se duplica hasta 60 s. */
export function intervaloSondeoChatInvitado(fallosConsecutivos: number): number {
  if (fallosConsecutivos <= 0) return SONDEO_CHAT_INVITADO_MS
  return Math.min(SONDEO_CHAT_INVITADO_MAX_MS, SONDEO_CHAT_INVITADO_MS * 2 ** fallosConsecutivos)
}

/**
 * Lee el chat. Con `previo` pide sólo si cambió: `unchanged` devuelve `previo` tal cual (misma referencia, sin
 * re-render), salvo que el pedido haya terminado sin cambiar la revisión: entonces `previo` con `abierto: false`
 * (el cierre es definitivo; nunca se reabre desde `unchanged`). Un 404 es `ErrorConsultaInvitado(404)`: el pedido
 * dejó de ser legible para esta identidad.
 */
export async function consultarChatInvitado(
  pedidoId: string, previo: ChatInvitadoCliente | undefined, signal?: AbortSignal,
): Promise<ChatInvitadoCliente> {
  const query = previo ? `?knownRevision=${previo.historyRevision}` : ""
  const response = await fetch(url(pedidoId, query), {
    signal, credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" },
  })
  if (!response.ok) {
    const cuerpo = await response.json().catch(() => null) as { code?: unknown } | null
    throw new ErrorConsultaInvitado(response.status, typeof cuerpo?.code === "string" ? cuerpo.code : null)
  }
  const crudo = await response.json() as Record<string, unknown>
  if (crudo.unchanged === true && previo) return crudo.abierto === false && previo.abierto ? { ...previo, abierto: false } : previo
  if (crudo.unchanged === true || !Array.isArray(crudo.mensajes) || !crudo.pedido || typeof crudo.historyRevision !== "number") {
    // `unchanged` sin instantánea propia (no debería ocurrir) o respuesta inesperada: lectura completa.
    if (previo) return consultarChatInvitado(pedidoId, undefined, signal)
    throw new ErrorConsultaInvitado(502, null)
  }
  return {
    historyRevision: crudo.historyRevision,
    abierto: crudo.abierto === true,
    mensajes: crudo.mensajes as MensajeChatProyectado[],
    pedido: crudo.pedido as PedidoChatInvitadoCliente,
  }
}

export type ResultadoEnvioInvitado =
  | { ok: true; mensaje: MensajeChatProyectado; telefonoFiltrado: boolean }
  | { ok: false; noDisponible: boolean; mensaje: string; reintentable: boolean }

export async function enviarTextoInvitado(pedidoId: string, texto: string, clave: string): Promise<ResultadoEnvioInvitado> {
  const generico = "No se pudo enviar el mensaje."
  try {
    const response = await fetch(url(pedidoId), {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "Idempotency-Key": clave },
      body: JSON.stringify({ texto }),
    })
    const cuerpo = await response.json().catch(() => null) as { mensaje?: unknown; error?: unknown; telefonoFiltrado?: unknown } | null
    if (response.ok && cuerpo?.mensaje) {
      return { ok: true, mensaje: cuerpo.mensaje as MensajeChatProyectado, telefonoFiltrado: cuerpo.telefonoFiltrado === true }
    }
    if (response.status === 404) return { ok: false, noDisponible: true, mensaje: CHAT_INVITADO_NO_DISPONIBLE, reintentable: false }
    return {
      ok: false,
      noDisponible: false,
      mensaje: typeof cuerpo?.error === "string" ? cuerpo.error : generico,
      reintentable: response.status >= 500 || response.status === 429,
    }
  } catch {
    return { ok: false, noDisponible: false, mensaje: generico, reintentable: true }
  }
}

export async function enviarAdjuntoInvitado(p: {
  pedidoId: string
  archivo: File
  texto?: string
  clave: string
  onProgress?: (pct: number) => void
}): Promise<ResultadoEnvioInvitado> {
  const r = await enviarAdjuntoPrivado({ url: url(p.pedidoId, "/adjunto"), archivo: p.archivo, texto: p.texto, clave: p.clave, onProgress: p.onProgress })
  if (r.ok && r.data?.mensaje) return { ok: true, mensaje: r.data.mensaje as MensajeChatProyectado, telefonoFiltrado: false }
  if (!r.ok && r.status === 404) return { ok: false, noDisponible: true, mensaje: CHAT_INVITADO_NO_DISPONIBLE, reintentable: false }
  return {
    ok: false,
    noDisponible: false,
    mensaje: r.ok ? "No se pudo enviar el archivo." : r.error,
    reintentable: !r.ok && (r.status === 0 || r.status >= 500),
  }
}

/** URL de descarga privada del adjunto para el invitado (nunca una URL de almacenamiento). */
export function adjuntoDescargaInvitadoHref(pedidoId: string, adjuntoId: string): string {
  return url(pedidoId, `/adjuntos/${encodeURIComponent(adjuntoId)}`)
}

/**
 * T7-F19-C4: incorpora un mensaje recibido en vivo (evento del comprador) sin duplicar y SIN tocar la revisión: la
 * cobertura sigue siendo la de la última lectura completa, que reconcilia el historial (versión del servidor).
 */
export function fusionarMensajeEnVivoInvitado(queryClient: QueryClient, generacion: number, pedidoId: string, mensaje: MensajeEnVivo) {
  queryClient.setQueryData<ChatInvitadoCliente>(claveChatInvitado(generacion, pedidoId), (actual) => {
    if (!actual || mensaje.pedidoId !== pedidoId || actual.mensajes.some((m) => m.id === mensaje.id)) return actual
    const mensajes = [...actual.mensajes, { ...mensaje, autorInvitado: mensaje.remitente === "cliente" } as MensajeChatProyectado]
    mensajes.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
    return { ...actual, mensajes }
  })
}

/**
 * T7-F19-C4: aplica una lectura completa conservando los mensajes que ya se veían y que la instantánea todavía no trae
 * (recibidos en vivo después de que el servidor la leyera). Los del servidor reemplazan siempre a los locales (texto
 * enmascarado o adjunto actualizado). Los mensajes no se borran en el servidor, así que conservarlos es seguro; la
 * revisión de la instantánea no los cubre y la próxima consulta los reconcilia.
 */
export function aplicarInstantaneaInvitado(previo: ChatInvitadoCliente | undefined, nuevo: ChatInvitadoCliente): ChatInvitadoCliente {
  if (!previo || previo === nuevo) return nuevo
  const ids = new Set(nuevo.mensajes.map((m) => m.id))
  const pendientes = previo.mensajes.filter((m) => !ids.has(m.id))
  if (pendientes.length === 0) return nuevo
  const mensajes = [...nuevo.mensajes, ...pendientes].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
  return { ...nuevo, mensajes }
}

/** Incorpora un mensaje propio recién confirmado sin esperar al sondeo (sin duplicar si ya estaba). */
export function incorporarMensajeInvitado(queryClient: QueryClient, generacion: number, pedidoId: string, mensaje: MensajeChatProyectado) {
  queryClient.setQueryData<ChatInvitadoCliente>(claveChatInvitado(generacion, pedidoId), (actual) => {
    if (!actual || actual.mensajes.some((m) => m.id === mensaje.id)) return actual
    // La revisión no se adelanta: el próximo sondeo relee la instantánea completa del servidor.
    return { ...actual, mensajes: [...actual.mensajes, mensaje], historyRevision: -1 }
  })
}
