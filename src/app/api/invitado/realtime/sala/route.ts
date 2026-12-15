import type { NextRequest } from "next/server"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp } from "@/lib/rate-limit"
import { ROOM_CAPABILITY_TTL_SECONDS } from "@/lib/realtime-auth"
import { emitirCapacidadInvitado, SCOPES_INVITADO } from "@/lib/realtime-invitado"
import { resolverAccesoPedidoInvitado } from "@/lib/sesion-invitado"

// ============================================
// T7-F19-C4 — capacidad de sala del comprador invitado (diseño C4 rev. 2, G1)
// ============================================
// Mismo predicado que el resto de las rutas invitadas (vínculo, permiso sin revocar, sesión vigente y ventana del
// pedido) y 404 uniforme para cualquier pedido no legible. Sólo chat:read y chat:typing: nunca tracking. `aut` se toma
// ANTES de la consulta del permiso.
const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)

export async function POST(req: NextRequest) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  try {
    const body = (await req.json().catch(() => null)) as { pedidoId?: unknown } | null
    const pedidoId = typeof body?.pedidoId === "string" ? body.pedidoId : ""
    if (!idPedidoConsultable(pedidoId)) return noDisponible()
    const aut = Date.now()
    const acceso = await resolverAccesoPedidoInvitado(db, req, pedidoId)
    if (!acceso) return noDisponible()
    const limite = checkRateLimit("invitadoRealtimeSala", createRateLimitKey(getClientIp(req), acceso.sesionId))
    if (!limite.allowed) {
      const res = invitadoJson({ error: "Demasiadas solicitudes. Esperá un momento.", code: "LIMITE_REALTIME" }, 429)
      res.headers.set("Retry-After", "60")
      return res
    }
    const token = await emitirCapacidadInvitado({ sesionId: acceso.sesionId, pedidoId, aut })
    return invitadoJson({ ok: true, token, room: `pedido:${pedidoId}`, scopes: [...SCOPES_INVITADO], expiresIn: ROOM_CAPABILITY_TTL_SECONDS })
  } catch (error) {
    console.error("[Realtime invitado sala] Error:", safeErrorForLog(error))
    return noDisponible()
  }
}
