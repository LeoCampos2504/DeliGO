import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { reservarCanjeInvitado } from "@/lib/recuperacion-invitado"
import { leerCuerpoRecuperacion, limiteIpRecuperacion, respuestasRecuperacion } from "@/lib/recuperacion-invitado-http"
import { setSesionInvitadoCookie } from "@/lib/sesion-invitado"

// T7-F19-C5, paso 1: reserva el canje con la clave, sin consumirla. Reutiliza la sesión invitada vigente de la cookie
// o crea una de 24 h (Set-Cookie sólo en ese caso). D-C5-2: también con una cuenta abierta, sin vincular nada.
// No lee el interruptor de compras invitadas ni su presupuesto.
export async function POST(req: NextRequest) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  if (!limiteIpRecuperacion(req)) return respuestasRecuperacion.limitada()
  try {
    const cuerpo = await leerCuerpoRecuperacion(req)
    const r = await reservarCanjeInvitado(db, req, cuerpo?.clave)
    if (r.kind === "sin_configurar") return respuestasRecuperacion.sinConfigurar()
    if (r.kind === "limitada") return respuestasRecuperacion.limitada()
    if (r.kind === "no_verificable") return respuestasRecuperacion.noVerificable()
    if (r.kind === "ya_autorizado") return invitadoJson({ estado: "ya_autorizado", pedidoId: r.pedidoId })
    const res = invitadoJson({ estado: "reservado", reserva: r.reserva, codigo: r.codigo, negocioNombre: r.negocioNombre })
    if (r.tokenNuevo) setSesionInvitadoCookie(res, r.tokenNuevo)
    return res
  } catch (error) {
    console.error("[Recuperación invitada] Error al reservar el canje:", safeErrorForLog(error))
    return respuestasRecuperacion.error()
  }
}
