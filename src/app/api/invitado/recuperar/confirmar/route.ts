import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { enviarOrdenRevocacionInvitado } from "@/lib/realtime-invitado"
import { confirmarCanjeInvitado } from "@/lib/recuperacion-invitado"
import { leerCuerpoRecuperacion, limiteIpRecuperacion, respuestasRecuperacion } from "@/lib/recuperacion-invitado-http"

// T7-F19-C5, paso 2: confirma el canje con la reserva y la cookie de la sesión que la tomó. Idempotente para esa
// sesión. Después del commit, la orden G3 `revocar-acceso` de C4 corta en vivo SÓLO ese pedido en la sesión anterior
// (sus demás pedidos siguen); si no llega, el token y la sala vencen a los 120 s.
export async function POST(req: NextRequest) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  if (!limiteIpRecuperacion(req)) return respuestasRecuperacion.limitada()
  try {
    const cuerpo = await leerCuerpoRecuperacion(req)
    const r = await confirmarCanjeInvitado(db, req, cuerpo?.reserva)
    if (r.kind === "sin_configurar") return respuestasRecuperacion.sinConfigurar()
    if (r.kind === "limitada") return respuestasRecuperacion.limitada()
    if (r.kind === "repetir_reserva") return respuestasRecuperacion.repetirReserva()
    if (r.kind === "no_verificable") return respuestasRecuperacion.noVerificable()
    if (r.sesionAnterior) await enviarOrdenRevocacionInvitado({ accion: "revocar-acceso", sesionId: r.sesionAnterior, pedidoId: r.pedidoId })
    return invitadoJson({ estado: "autorizado", pedidoId: r.pedidoId })
  } catch (error) {
    console.error("[Recuperación invitada] Error al confirmar el canje:", safeErrorForLog(error))
    return respuestasRecuperacion.error()
  }
}
