import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { resolveDeliveryQuote } from "@/lib/delivery-coverage"
import { isFiniteCoordinate } from "@/lib/geo"

// GET /api/negocio/delivery-zonas?slug=xxx&lat=xxx&lng=xxx
// Public endpoint - checks if a point is within any delivery zone of a negocio
//
// T7-F18-A (F-T7-19): vista previa del checkout calculada con la autoridad
// comercial única (`resolveDeliveryQuote`), la misma que aplica
// `POST /api/pedidos` al crear y cobrar el pedido. Antes esta ruta tenía
// reglas propias: ignoraba `zonaDeliveryActiva`, trataba "experto sin zonas"
// como "sin delivery" y devolvía el precio de zona sin el predeterminado ni el
// redondeo — podía mostrar "sin delivery" u otro precio donde el servidor
// aceptaba el pedido. El formato de la respuesta no cambia.
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const slug = searchParams.get("slug")
    const lat = parseFloat(searchParams.get("lat") ?? "")
    const lng = parseFloat(searchParams.get("lng") ?? "")

    if (!slug || !isFiniteCoordinate(lat, lng)) {
      return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 })
    }

    const negocio = await db.negocio.findUnique({
      where: { slug },
      select: {
        id: true,
        ofreceDelivery: true,
        deliveryMode: true,
        precioDelivery: true,
        precioDeliveryDefault: true,
        zonaDeliveryActiva: true,
        zonasDelivery: true,
      },
    })

    if (!negocio) {
      return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 })
    }

    const quote = resolveDeliveryQuote(negocio, lat, lng)

    if (!quote.delivery) {
      return NextResponse.json(
        quote.reason === "no_delivery"
          ? { delivery: false, reason: "no_delivery" }
          : { delivery: false, reason: "outside_zones", mode: "expert" }
      )
    }

    if (quote.mode === "simple") {
      return NextResponse.json({
        delivery: true,
        precioDelivery: quote.precioDelivery,
        mode: "simple",
        zonaNombre: null,
      })
    }

    return NextResponse.json({
      delivery: true,
      precioDelivery: quote.precioDelivery,
      mode: "expert",
      zonaNombre: quote.zonaNombre ?? null,
      ...(quote.zonaId !== undefined ? { zonaId: quote.zonaId } : {}),
    })
  } catch (error) {
    console.error("Error checking delivery zone:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error al verificar zona" }, { status: 500 })
  }
}
