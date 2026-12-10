import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { filtroPedidosComprador, idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { invitadoJson } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"

// T7-F19-C2 (D-C2-6): el seguimiento geográfico del repartidor es exclusivo de cuentas registradas
// autorizadas. La ruta conserva la autorización de C1 (mismo 404 uniforme) y, para un pedido
// invitado autorizado, responde SIEMPRE `{ trackable: false }`. Sólo selecciona `id`: nunca lee
// coordenadas, hora de posición ni revisión del repartidor, ni el destino ni el negocio, así que no
// puede filtrarlos. La respuesta no distingue repartidor asignado, posición reciente ni seguimiento
// activo del local. El tracking de cuenta (`/api/pedidos/[id]/tracking`) no cambia. Sólo lectura.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    const filtro = await filtroPedidosComprador(req, "invitado")
    if (!filtro) return noDisponible()
    const fila = await db.pedido.findFirst({ where: { AND: [{ id }, filtro] }, select: { id: true } })
    return fila ? invitadoJson({ trackable: false }) : noDisponible()
  } catch (error) {
    console.error("Error al obtener el seguimiento de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo obtener el seguimiento." }, 500)
  }
}
