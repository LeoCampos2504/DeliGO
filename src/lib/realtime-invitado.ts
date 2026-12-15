// T7-F19-C4: tiempo real del comprador invitado (diseño C4 rev. 2).
// - Identidad en el servicio de chat: un seudónimo opaco derivado de la sesión invitada (HMAC con la clave de los
//   tokens). Nunca el id de sesión en eventos ni en «escribiendo…»; el id viaja sólo dentro del token propio (`sid`)
//   para la comprobación de sesión del servicio.
// - `aut`: instante (ms) tomado ANTES de consultar el permiso. Una orden de revocación posterior a esa consulta deja
//   una marca que rechaza cualquier token o capacidad con `aut` anterior (más el margen de reloj), aunque se haya
//   firmado después.
// - Evento del comprador (G2): el destinatario es el seudónimo del único permiso invitado vigente del pedido, con el
//   predicado completo; se recalcula antes de cada intento de publicación.
// - Órdenes G3 (revocar-sesion, revocar-acceso) después del commit, con `revocadaEn` tomado después del commit.
import { createHmac, randomUUID } from "crypto"
import type { MensajeChatProyectado } from "@/lib/adjuntos-chat/proyeccion"
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { ROOM_CAPABILITY_TTL_SECONDS, signClaims, SOCKET_TOKEN_TTL_SECONDS } from "@/lib/realtime-auth"
import { enviarInternoFirmado, publishRealtimeEventPorIntento, type RealtimePublishResult } from "@/lib/realtime-publish"
import { sesionDestinatariaPedidoInvitado } from "@/lib/sesion-invitado"

export const INTERNAL_REVOKE_PATH = "/internal/realtime/revocar"
export const SCOPES_INVITADO = ["chat:read", "chat:typing"] as const
export const TIPO_EVENTO_COMPRADOR = "chat.message.created.comprador" as const

function claveTokens(): string {
  const secret = process.env.REALTIME_SOCKET_TOKEN_SECRET?.trim()
  if (!secret || secret.length < 32) throw new Error("REALTIME_SOCKET_TOKEN_SECRET is missing or too short")
  return secret
}

/** Seudónimo estable y opaco de una sesión invitada (no reversible sin la clave). */
export function seudonimoInvitado(sesionId: string): string {
  const mac = createHmac("sha256", claveTokens()).update("realtime-invitado:" + sesionId, "utf8").digest("base64url")
  return "inv_" + mac.slice(0, 32)
}

export async function emitirTokenInvitado(p: { sesionId: string; aut: number }): Promise<string> {
  return signClaims(
    { kind: "socket-actor", sub: seudonimoInvitado(p.sesionId), userType: "invitado", scopes: [], sid: p.sesionId, aut: p.aut, jti: randomUUID() },
    SOCKET_TOKEN_TTL_SECONDS
  )
}

export async function emitirCapacidadInvitado(p: { sesionId: string; pedidoId: string; aut: number }): Promise<string> {
  return signClaims(
    {
      kind: "room-capability",
      sub: seudonimoInvitado(p.sesionId),
      userType: "invitado",
      scopes: [...SCOPES_INVITADO],
      sid: p.sesionId,
      aut: p.aut,
      jti: randomUUID(),
      pedidoId: p.pedidoId,
      room: `pedido:${p.pedidoId}`,
    },
    ROOM_CAPABILITY_TTL_SECONDS
  )
}

/** Seudónimo del destinatario invitado vigente del pedido, o null (pedido de cuenta, sin permiso, revocado, vencido). */
export async function destinatarioInvitadoVigente(pedidoId: string): Promise<string | null> {
  const sesionId = await sesionDestinatariaPedidoInvitado(db, pedidoId)
  return sesionId ? seudonimoInvitado(sesionId) : null
}

type Opciones = Parameters<typeof publishRealtimeEventPorIntento>[3]

/**
 * Evento del comprador para un mensaje ya confirmado. Sin destinatario vigente no se publica nada. En cada reintento
 * el destinatario se vuelve a calcular. Nunca lanza: devuelve null si no había destinatario.
 */
export async function publicarMensajeComprador(
  mensaje: MensajeChatProyectado,
  opciones: Opciones & { destinatario?: (pedidoId: string) => Promise<string | null> } = {}
): Promise<RealtimePublishResult | null> {
  const calcular = opciones.destinatario ?? destinatarioInvitadoVigente
  try {
    const inicial = await calcular(mensaje.pedidoId)
    if (!inicial) return null
    return await publishRealtimeEventPorIntento(
      TIPO_EVENTO_COMPRADOR,
      mensaje.id,
      async (intento) => ({
        version: 1,
        type: TIPO_EVENTO_COMPRADOR,
        eventId: mensaje.id,
        resourceId: mensaje.pedidoId,
        occurredAt: mensaje.fecha,
        destinatario: intento === 0 ? inicial : await calcular(mensaje.pedidoId),
        payload: mensaje,
      }),
      opciones
    )
  } catch (error) {
    console.error("[Realtime] Falló el evento del comprador invitado:", safeErrorForLog(error))
    return null
  }
}

export type OrdenRevocacionInvitado =
  | { accion: "revocar-sesion"; sesionId: string }
  | { accion: "revocar-acceso"; sesionId: string; pedidoId: string }

/**
 * Orden G3 al servicio de chat, después del commit de la revocación. `revocar-sesion`: cierre de sesión (todas las
 * pestañas y pedidos de esa sesión). `revocar-acceso`: sólo ese pedido (C5 recuperación y C6 vinculación; la sesión
 * conserva sus otros pedidos). Idempotente (ordenId) y best-effort: nunca lanza; si no llega, el token y la sala vencen
 * a los 120 s y el evento del comprador ya no tiene a esa sesión como destinataria.
 */
export async function enviarOrdenRevocacionInvitado(
  orden: OrdenRevocacionInvitado,
  opciones: Parameters<typeof enviarInternoFirmado>[4] & { revocadaEn?: number } = {}
): Promise<RealtimePublishResult | null> {
  try {
    const ordenId = randomUUID()
    const cuerpo = {
      kind: "revocacion-invitado",
      ordenId,
      accion: orden.accion,
      sub: seudonimoInvitado(orden.sesionId),
      ...(orden.accion === "revocar-acceso" ? { pedidoId: orden.pedidoId } : {}),
      revocadaEn: opciones.revocadaEn ?? Date.now(),
    }
    const r = await enviarInternoFirmado(INTERNAL_REVOKE_PATH, "revocacion-invitado:" + orden.accion, ordenId, JSON.stringify(cuerpo), opciones)
    if (r.status === "failed") console.warn("[Realtime] La orden de revocación invitada no llegó; queda el vencimiento de 120 s.")
    return r
  } catch (error) {
    console.error("[Realtime] Falló la orden de revocación invitada:", safeErrorForLog(error))
    return null
  }
}
