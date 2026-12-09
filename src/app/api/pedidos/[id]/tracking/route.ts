import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getUserFromToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { respuestaTrackingComprador, TRACKING_NEGOCIO_SELECT } from "@/lib/tracking-comprador"

// GET /api/pedidos/[id]/tracking - Client gets live tracking data for their order
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params

    // 1. Authenticate cliente from cookie
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
    if (!token) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 })
    }

    const user = await getUserFromToken(token)
    if (!user || user.type !== "cliente") {
      return NextResponse.json({ error: "Acceso denegado" }, { status: 403 })
    }

    // 2. Find the pedido by id
    const pedido = await db.pedido.findUnique({
      where: { id },
    })

    if (!pedido) {
      return NextResponse.json(
        { error: "Pedido no encontrado" },
        { status: 404 }
      )
    }

    // 3. Verify the pedido belongs to this cliente
    if (pedido.clienteId !== user.id) {
      return NextResponse.json(
        { error: "Pedido no encontrado" },
        { status: 404 }
      )
    }

    // 4–6. Estado en_camino, coordenadas del repartidor y regla única de tracking.
    // T7-F19-C1: transformación compartida con la ruta invitada (mismo orden de decisión, mismas
    // consultas y mismo contrato); la autorización de cuenta de arriba no cambia.
    const response = await respuestaTrackingComprador(pedido, () =>
      db.negocio.findUnique({ where: { id: pedido.negocioId }, select: TRACKING_NEGOCIO_SELECT })
    )
    return NextResponse.json(response)
  } catch (error) {
    console.error("Error fetching tracking data:", safeErrorForLog(error))
    return NextResponse.json(
      { error: "Error al obtener datos de seguimiento" },
      { status: 500 }
    )
  }
}
