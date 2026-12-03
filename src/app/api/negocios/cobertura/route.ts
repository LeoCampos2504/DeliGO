import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isFiniteCoordinate } from "@/lib/geo"
import {
  estadoAdaptacion,
  evaluarExploracion,
  resolverCobertura,
  COBERTURA_EXPLORACION_MAX_IDS,
  type EstadoExploracion,
} from "@/lib/cobertura-comercial"
import { leerConfigCobertura } from "@/lib/cobertura-servicio"
import { coberturaJson, respuestaErrorCobertura } from "@/lib/cobertura-http"

// ============================================
// POST /api/negocios/cobertura — T7-F18-B/C/D (exploración por lotes)
// Body: { lat, lng, negocioIds: string[] (1..50) }
// Respuesta: { modo, estados: { [negocioId]: "dentro" | "fuera" | "sin_configurar" | "sin_adaptar" } }
// ============================================
// Sólo orienta el descubrimiento: la autoridad de un pedido sigue siendo la
// compuerta transaccional de POST /api/pedidos. El punto es la LOCALIDAD (o la
// ubicación) que el cliente eligió para explorar; nunca se registra ni se
// guarda. Sin bloqueo de filas: lectura simple. Un negocio inexistente, no
// aprobado o suspendido no aparece en `estados` (el cliente lo trata como
// "desconocido", nunca como "fuera"). Límite explícito como delivery-precios:
// nunca se trunca en silencio.
// GET — sólo el modo vigente (para mostrar u ocultar el selector «Explorando
// en»). Sin datos de negocios ni de ubicación.
export async function GET() {
  try {
    const { modo } = await leerConfigCobertura(db)
    return coberturaJson({ modo })
  } catch (error) {
    return respuestaErrorCobertura(error, "Modo de cobertura")
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return coberturaJson({ error: "Cuerpo inválido" }, { status: 400 })
    }
    const { lat, lng, negocioIds } = (body ?? {}) as { lat?: unknown; lng?: unknown; negocioIds?: unknown }

    if (typeof lat !== "number" || typeof lng !== "number" || !isFiniteCoordinate(lat, lng)) {
      return coberturaJson({ error: "Se requiere una ubicación válida" }, { status: 400 })
    }
    if (
      !Array.isArray(negocioIds) ||
      negocioIds.length === 0 ||
      !negocioIds.every((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64)
    ) {
      return coberturaJson({ error: "Se requiere negocioIds" }, { status: 400 })
    }
    if (negocioIds.length > COBERTURA_EXPLORACION_MAX_IDS) {
      return coberturaJson(
        { error: `negocioIds no puede tener más de ${COBERTURA_EXPLORACION_MAX_IDS} elementos` },
        { status: 400 }
      )
    }

    const config = await leerConfigCobertura(db)
    const negocios = await db.negocio.findMany({
      where: { id: { in: [...new Set(negocioIds)] }, aprobado: true, suspendido: false },
      select: { id: true, lat: true, lng: true, ubicacionCalibradaEn: true, coberturaPoligono: true, createdAt: true, coberturaAltaEnEnforce: true },
    })

    const ahora = new Date()
    const punto = { lat, lng }
    const estados: Record<string, EstadoExploracion> = {}
    for (const negocio of negocios) {
      estados[negocio.id] = evaluarExploracion({
        cobertura: resolverCobertura(negocio),
        adaptacion: estadoAdaptacion({
          inicio: config.adaptacionInicio,
          negocioCreadoEn: negocio.createdAt,
          altaEnEnforce: negocio.coberturaAltaEnEnforce,
          ahora,
        }),
        punto,
      })
    }

    return coberturaJson({ modo: config.modo, estados })
  } catch (error) {
    return respuestaErrorCobertura(error, "Exploración por lotes")
  }
}
