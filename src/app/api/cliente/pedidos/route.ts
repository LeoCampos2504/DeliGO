import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthenticatedCliente } from "@/lib/cliente-auth"
import { getClientReviewVisibility } from "@/lib/review-moderation-policy"
import { safeErrorForLog } from "@/lib/log-safe-error"

// Seguridad-6B: historial de pedidos del cliente — datos privados, nunca cacheables.
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const

// T7-F19-C2 (correcciones): tamaño máximo de cada lista. Se lee una fila más sólo para informar
// `truncado` (la lista devuelta sigue teniendo como máximo LIMITE_PEDIDOS_CLIENTE pedidos).
const LIMITE_PEDIDOS_CLIENTE = 20

// GET /api/cliente/pedidos - Get all orders for the authenticated client
export async function GET(req: NextRequest) {
  try {
    const cliente = await getAuthenticatedCliente(req)
    if (!cliente) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401, headers: NO_STORE_HEADERS })
    }

    const { searchParams } = new URL(req.url)
    const estado = searchParams.get("estado") // "activos" or "historial"

    // P2-T29B: "aceptado"/"esperando_repartidor" son alcanzables ahora para
    // domicilio/retiro — deben seguir contando como "activos" para el
    // cliente, o el pedido desaparecería de su lista mientras transiciona.
    const activeStatuses = ["recibido", "confirmado", "aceptado", "preparando", "esperando_repartidor", "en_camino", "listo_para_retirar"]

    const where: Record<string, unknown> = {
      clienteId: cliente.id,
    }

    if (estado === "activos") {
      where.estado = { in: activeStatuses }
    } else if (estado === "historial") {
      where.estado = { in: ["entregado", "cancelado"] }
    }

    const pedidos = await db.pedido.findMany({
      where,
      include: {
        items: true,
        // `estadoModeracion` se lee sólo para derivar `estadoVisibilidad`
        // server-side (19-H1) — nunca se devuelve tal cual al Cliente.
        resena: { select: { id: true, puntuacion: true, estadoModeracion: true } },
        negocio: {
          select: {
            logoUrl: true,
            colorPrincipal: true,
            lat: true,
            lng: true,
            seguimientoDeliveryActivo: true,
            toleranciaCancelacion: true,
          },
        },
      },
      orderBy: { fecha: "desc" },
      take: LIMITE_PEDIDOS_CLIENTE + 1,
    })
    const truncado = pedidos.length > LIMITE_PEDIDOS_CLIENTE

    // Flatten negocio data into each pedido for client consumption
    const pedidosFlat = pedidos.slice(0, LIMITE_PEDIDOS_CLIENTE).map((p) => {
      const { negocio, resena, ...rest } = p
      return {
        ...rest,
        // 19-H1: nunca se expone `estadoModeracion` (ni ningún otro dato del
        // expediente de moderación) al Cliente — sólo el estado neutral
        // derivado. Una reseña sin moderación en curso es "publicada".
        resena: resena ? { id: resena.id, puntuacion: resena.puntuacion, estadoVisibilidad: getClientReviewVisibility(resena.estadoModeracion) } : null,
        lat: rest.lat,
        lng: rest.lng,
        direccion: rest.direccion,
        negocioLat: rest.negocioLat ?? negocio?.lat ?? null,
        negocioLng: rest.negocioLng ?? negocio?.lng ?? null,
        logoUrl: negocio?.logoUrl ?? null,
        colorPrincipal: negocio?.colorPrincipal ?? null,
        seguimientoDeliveryActivo: negocio?.seguimientoDeliveryActivo ?? true,
        toleranciaCancelacion: negocio?.toleranciaCancelacion ?? 5,
      }
    })

    // T7-F19-C2 (correcciones), contrato aditivo: `clienteId` es la identidad que el servidor autenticó
    // con la cookie de ESTA petición. El cliente sólo guarda la respuesta si coincide con la identidad
    // de la clave de caché (src/hooks/use-pedidos-cuenta.ts); `truncado` indica que hay más pedidos que
    // los devueltos (la burbuja muestra «20+» en vez de un total exacto).
    return NextResponse.json({ ok: true, clienteId: cliente.id, pedidos: pedidosFlat, truncado }, { headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error("Cliente pedidos GET error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
