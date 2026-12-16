import type { NextRequest } from "next/server"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { emitirClaveRecuperacion, estadoClaveRecuperacion } from "@/lib/recuperacion-invitado"
import { limiteIpRecuperacion, respuestasRecuperacion } from "@/lib/recuperacion-invitado-http"

// T7-F19-C5 (D-C5-1): clave privada de recuperación del pedido, desde el detalle o el recibo de la compra.
// GET: sólo si hay una clave activa y cuándo se emitió. POST: emite una nueva (revoca la anterior) y la devuelve UNA
// vez, sin caché. Ambas exigen el permiso vigente de C1; sin él, el 404 uniforme. Funcionan con compras OFF.
const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req, { lectura: true })
  if (rechazo) return rechazo
  const { id } = await params
  if (!idPedidoConsultable(id)) return noDisponible()
  try {
    const estado = await estadoClaveRecuperacion(db, req, id)
    if (!estado) return noDisponible()
    return invitadoJson({ emitida: estado.emitida, emitidaEn: estado.emitidaEn?.toISOString() ?? null })
  } catch (error) {
    console.error("[Recuperación invitada] Error al consultar la clave:", safeErrorForLog(error))
    return respuestasRecuperacion.error()
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  const { id } = await params
  if (!idPedidoConsultable(id)) return noDisponible()
  if (!limiteIpRecuperacion(req)) return respuestasRecuperacion.limitada()
  try {
    const r = await emitirClaveRecuperacion(db, req, id)
    if (r.kind === "sin_configurar") return respuestasRecuperacion.sinConfigurar()
    if (r.kind === "limitada") return respuestasRecuperacion.limitada()
    if (r.kind === "no_disponible") return noDisponible()
    return invitadoJson({ clave: r.clave, emitidaEn: r.emitidaEn.toISOString() }, 201)
  } catch (error) {
    console.error("[Recuperación invitada] Error al emitir la clave:", safeErrorForLog(error))
    return respuestasRecuperacion.error()
  }
}
