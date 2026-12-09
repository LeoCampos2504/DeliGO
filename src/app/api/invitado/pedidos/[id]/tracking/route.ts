import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { filtroPedidosComprador, idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { invitadoJson } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { respuestaTrackingComprador, TRACKING_NEGOCIO_SELECT, TRACKING_PEDIDO_SELECT } from "@/lib/tracking-comprador"

// T7-F19-C1: tracking del invitado. Autorización, pedido y negocio salen de UNA consulta; la
// elegibilidad es la misma regla que la cuenta. Sólo lectura.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    const filtro = await filtroPedidosComprador(req, "invitado")
    if (!filtro) return noDisponible()
    const fila = await db.pedido.findFirst({
      where: { AND: [{ id }, filtro] },
      select: { ...TRACKING_PEDIDO_SELECT, negocio: { select: TRACKING_NEGOCIO_SELECT } },
    })
    if (!fila) return noDisponible()
    const { negocio, ...pedido } = fila
    return invitadoJson(await respuestaTrackingComprador(pedido, async () => negocio))
  } catch (error) {
    console.error("Error al obtener el seguimiento de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo obtener el seguimiento." }, 500)
  }
}
