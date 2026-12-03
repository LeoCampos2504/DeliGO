import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { resolveDeliveryQuote } from "@/lib/delivery-coverage"
import { isFiniteCoordinate } from "@/lib/geo"
import { parseSlugPublico } from "@/lib/slug-publico"

// GET /api/negocio/delivery-zonas?slug=xxx&lat=xxx&lng=xxx
// Cotización PÚBLICA de delivery del checkout (carrito y página del negocio).
//
// T7-F18-A (F-T7-19): calculada con la autoridad comercial única
// (`resolveDeliveryQuote`), la misma que aplica `POST /api/pedidos` al crear y
// cobrar el pedido.
//
// T7-F18-A (F-T7-25): `src/proxy.ts` la exceptúa de la sesión de negocio sólo
// para este GET exacto (antes respondía 401 a clientes e invitados). Por eso:
//   - sólo lee; nunca crea ni autoriza pedidos (el pedido vuelve a cotizar en
//     el servidor al confirmarse);
//   - respeta la visibilidad pública del catálogo: negocio no aprobado o
//     suspendido → 404, igual que GET /api/negocios/[slug];
//   - valida slug (formato público compartido) y coordenadas (números finitos
//     en rango, sin aceptar texto con basura al final);
//   - devuelve sólo lo necesario para cotizar: disponibilidad, precio, modo y
//     nombre de la zona; nunca la geometría, ids internos ni la configuración.
const SIN_CACHE = { "Cache-Control": "private, no-store" }

// Número decimal estricto (admite exponente, como `String(number)` de JS).
const NUMERO = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

function parseCoordenada(raw: string | null): number {
  if (raw === null) return NaN
  const texto = raw.trim()
  return NUMERO.test(texto) ? Number(texto) : NaN
}

function respuesta(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: SIN_CACHE })
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const slug = parseSlugPublico(searchParams.get("slug"))
    const lat = parseCoordenada(searchParams.get("lat"))
    const lng = parseCoordenada(searchParams.get("lng"))

    if (!slug || !isFiniteCoordinate(lat, lng)) {
      return respuesta({ error: "Parámetros inválidos" }, 400)
    }

    const negocio = await db.negocio.findUnique({
      where: { slug },
      select: {
        id: true,
        aprobado: true,
        suspendido: true,
        ofreceDelivery: true,
        deliveryMode: true,
        precioDelivery: true,
        precioDeliveryDefault: true,
        zonaDeliveryActiva: true,
        zonasDelivery: true,
      },
    })

    if (!negocio || !negocio.aprobado || negocio.suspendido) {
      return respuesta({ error: "Negocio no encontrado" }, 404)
    }

    const quote = resolveDeliveryQuote(negocio, lat, lng)

    if (!quote.delivery) {
      return respuesta(
        quote.reason === "no_delivery"
          ? { delivery: false, reason: "no_delivery" }
          : { delivery: false, reason: "outside_zones", mode: "expert" }
      )
    }

    return respuesta({
      delivery: true,
      precioDelivery: quote.precioDelivery,
      mode: quote.mode,
      zonaNombre: quote.mode === "expert" ? (quote.zonaNombre ?? null) : null,
    })
  } catch (error) {
    console.error("Error checking delivery zone:", safeErrorForLog(error))
    return respuesta({ error: "Error al verificar zona" }, 500)
  }
}
