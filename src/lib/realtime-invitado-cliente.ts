// T7-F19-C4: transporte en vivo del comprador invitado en el navegador (diseño C4 rev. 2).
// - Gestor PROPIO (otra instancia de RealtimeManager, otro socket y otras suscripciones): nunca comparte conexión,
//   token ni salas con la cuenta del mismo navegador. Pide credenciales sólo a las rutas invitadas.
// - Un 404 de esas rutas (sin sesión o sin permiso) se trata como sesión inválida: el gestor se detiene; el chat sigue
//   por sondeo y la autoridad del servidor (404 del GET) cierra la hoja.
// - El gestor se identifica por la generación invitada: un cambio de identidad lo reinicia.
import { RealtimeManager } from "@/lib/realtime-manager"
import type { RealtimeScope } from "@/lib/realtime-policy"
import type { RealtimeActorTokenResult, RealtimeCapabilityResult } from "@/lib/realtime-types"

export const SCOPES_CHAT_INVITADO: RealtimeScope[] = ["chat:read", "chat:typing"]
/** Con la conexión activa, consulta del estado (y de chatRevision) cada 30 s; sin conexión, el sondeo de 10 s. */
export const SONDEO_ESTADO_CON_REALTIME_MS = 30_000

function errorConEstado(mensaje: string, status: number): Error & { status: number } {
  const error = new Error(mensaje) as Error & { status: number }
  // 404 uniforme del invitado: para el gestor equivale a sesión inválida (se detiene, no reintenta en bucle).
  error.status = status === 404 ? 401 : status
  return error
}

async function post(url: string, body: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body ?? {}),
    signal,
  })
  if (!response.ok) throw errorConEstado("Realtime invitado no disponible", response.status)
  return (await response.json()) as Record<string, unknown>
}

export async function pedirTokenInvitado(options: { signal?: AbortSignal } = {}): Promise<RealtimeActorTokenResult> {
  const data = await post("/api/invitado/realtime/token", {}, options.signal)
  if (typeof data.token !== "string" || !data.token) throw new Error("Respuesta realtime inválida")
  return { token: data.token, ...(typeof data.expiresIn === "number" && data.expiresIn > 0 ? { expiresIn: data.expiresIn } : {}) }
}

export async function pedirSalaInvitado(
  pedidoId: string, _scopes: RealtimeScope[], options: { signal?: AbortSignal } = {},
): Promise<RealtimeCapabilityResult> {
  const data = await post("/api/invitado/realtime/sala", { pedidoId }, options.signal)
  if (typeof data.token !== "string" || !data.token) throw new Error("Capability realtime inválida")
  const scopes = Array.isArray(data.scopes)
    ? (data.scopes.filter((s) => s === "chat:read" || s === "chat:typing") as RealtimeScope[])
    : SCOPES_CHAT_INVITADO
  return {
    token: data.token,
    scopes,
    ...(typeof data.expiresIn === "number" && data.expiresIn > 0 ? { expiresIn: data.expiresIn } : {}),
    ...(typeof data.room === "string" ? { room: data.room } : {}),
  }
}

let gestor: RealtimeManager | null = null
let generacionGestor: number | null = null

/** Gestor invitado de la generación vigente (lo crea o lo reinicia si cambió la identidad invitada). */
export function gestorRealtimeInvitado(generacion: number): RealtimeManager {
  if (!gestor) gestor = new RealtimeManager({ fetchActorToken: pedirTokenInvitado, authorizeRoom: pedirSalaInvitado })
  // También se reinicia si quedó detenido (p. ej., una sala rechazada con 404 en otro pedido de la misma sesión).
  if (generacionGestor !== generacion || gestor.getConnectionState() === "stopped") {
    generacionGestor = generacion
    gestor.setActor({ userId: `invitado:${generacion}`, userType: "invitado" })
  }
  return gestor
}

/** Detiene el gestor invitado (cierre de sesión invitada o cambio a cuenta). */
export function detenerRealtimeInvitado(): void {
  gestor?.setActor(null)
  generacionGestor = null
}
