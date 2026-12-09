import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { filtroPedidosComprador, idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { invitadoJson } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { DETALLE_PEDIDO_INVITADO_SELECT, proyectarDetalleInvitado } from "@/lib/pedido-comprador-proyeccion"

// T7-F19-C1: detalle de un pedido del invitado actual. El permiso y los datos se leen en la misma
// consulta; cualquier pedido no legible recibe la misma respuesta. Sólo lectura.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    const filtro = await filtroPedidosComprador(req, "invitado")
    if (!filtro) return noDisponible()
    const fila = await db.pedido.findFirst({ where: { AND: [{ id }, filtro] }, select: DETALLE_PEDIDO_INVITADO_SELECT })
    return fila ? invitadoJson(proyectarDetalleInvitado(fila)) : noDisponible()
  } catch (error) {
    console.error("Error al obtener un pedido de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo obtener el pedido." }, 500)
  }
}
