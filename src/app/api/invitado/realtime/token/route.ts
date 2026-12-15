import type { NextRequest } from "next/server"
import { PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp } from "@/lib/rate-limit"
import { SOCKET_TOKEN_TTL_SECONDS } from "@/lib/realtime-auth"
import { emitirTokenInvitado } from "@/lib/realtime-invitado"
import { resolverSesionInvitado } from "@/lib/sesion-invitado"

// ============================================
// T7-F19-C4 — token de socket del comprador invitado (diseño C4 rev. 2, G1)
// ============================================
// Sólo la cookie invitada (nunca la de cuenta) y la sesión vigente. 404 uniforme sin sesión. `aut` se toma ANTES de
// consultar la sesión: una revocación posterior a esta consulta invalida el token aunque se firme después. No consulta
// el interruptor de compras invitadas: el chat de los pedidos existentes sigue con compras OFF.
const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)

export async function POST(req: NextRequest) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  try {
    const aut = Date.now()
    const sesion = await resolverSesionInvitado(db, req)
    if (!sesion) return noDisponible()
    const limite = checkRateLimit("invitadoRealtimeToken", createRateLimitKey(getClientIp(req), sesion.id))
    if (!limite.allowed) {
      const res = invitadoJson({ error: "Demasiadas solicitudes. Esperá un momento.", code: "LIMITE_REALTIME" }, 429)
      res.headers.set("Retry-After", "60")
      return res
    }
    const token = await emitirTokenInvitado({ sesionId: sesion.id, aut })
    return invitadoJson({ ok: true, token, expiresIn: SOCKET_TOKEN_TTL_SECONDS })
  } catch (error) {
    console.error("[Realtime invitado token] Error:", safeErrorForLog(error))
    return noDisponible()
  }
}
