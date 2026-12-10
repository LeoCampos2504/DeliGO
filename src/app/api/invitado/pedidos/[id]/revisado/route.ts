import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { INVITADO_NO_STORE, invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { ESTADOS_PEDIDO } from "@/lib/order-transitions"
import { marcarEstadoRevisadoInvitado } from "@/lib/sesion-invitado"

// T7-F19-C2 (D-C2-3): el cliente informa el estado que MOSTRÓ en el detalle ya renderizado. Se marca
// sólo si el permiso sigue vigente y ese estado sigue siendo el vigente del pedido (transacción con
// bloqueos en `marcarEstadoRevisadoInvitado`). 204 marcado · 404 uniforme sin acceso · 409 el pedido ya
// está en otro estado. Mismo origen obligatorio. Funciona con compras OFF.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
  try {
    const { id } = await params
    const cuerpo = await req.json().catch(() => null) as { estado?: unknown } | null
    const estado = cuerpo?.estado
    if (typeof estado !== "string" || !ESTADOS_PEDIDO.includes(estado)) return invitadoJson({ code: "ESTADO_INVALIDO" }, 400)
    if (!idPedidoConsultable(id)) return noDisponible()
    const resultado = await marcarEstadoRevisadoInvitado(db, req, id, estado)
    if (resultado === "revisado") return new NextResponse(null, { status: 204, headers: INVITADO_NO_STORE })
    if (resultado === "desactualizado") return invitadoJson({ code: "ESTADO_DESACTUALIZADO" }, 409)
    return noDisponible()
  } catch (error) {
    console.error("Error al marcar un pedido de invitado como revisado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo actualizar el pedido." }, 500)
  }
}
