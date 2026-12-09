import type { Prisma } from "@prisma/client"
import { isTrackingCoreEligible } from "@/lib/realtime-policy"

// T7-F19-C1: transformación de tracking compartida por la ruta de cuenta y la invitada. Cada ruta
// autoriza al comprador con su propia familia ANTES de llamarla; este módulo es puro (sin base,
// sin sesión) y conserva exactamente el contrato histórico de `GET /api/pedidos/[id]/tracking`.

export interface RespuestaTracking {
  trackable: boolean
  trackingDisabled?: boolean
  repartidorLat?: number
  repartidorLng?: number
  repartidorLastUpdate?: string
  version?: number
  destinoLat?: number | null
  destinoLng?: number | null
  destinoDireccion?: string | null
  negocioLat?: number | null
  negocioLng?: number | null
  negocioNombre?: string
  negocioLogoUrl?: string | null
  negocioColorPrincipal?: string | null
  estado?: string
}

export interface PedidoTrackingComprador {
  estado: string
  metodoEntrega: string
  seguimientoDeliveryHabilitado: boolean
  repartidorLat: number | null
  repartidorLng: number | null
  repartidorLastUpdate: Date | null
  locationRevision: number
  lat: number | null
  lng: number | null
  direccion: string | null
  negocioLat: number | null
  negocioLng: number | null
  negocioNombre: string | null
}

export interface NegocioTrackingComprador {
  lat: number | null
  lng: number | null
  logoUrl: string | null
  colorPrincipal: string | null
  seguimientoDeliveryActivo: boolean
}

export const TRACKING_PEDIDO_SELECT = {
  estado: true,
  metodoEntrega: true,
  seguimientoDeliveryHabilitado: true,
  repartidorLat: true,
  repartidorLng: true,
  repartidorLastUpdate: true,
  locationRevision: true,
  lat: true,
  lng: true,
  direccion: true,
  negocioLat: true,
  negocioLng: true,
  negocioNombre: true,
} satisfies Prisma.PedidoSelect

export const TRACKING_NEGOCIO_SELECT = {
  lat: true,
  lng: true,
  logoUrl: true,
  colorPrincipal: true,
  seguimientoDeliveryActivo: true,
} satisfies Prisma.NegocioSelect

/**
 * Respuesta de tracking para un comprador YA autorizado por su ruta. Mismo orden de decisión que la
 * ruta histórica de cuenta: estado `en_camino`, coordenadas del repartidor y luego la regla única
 * `isTrackingCoreEligible`. El negocio se carga sólo si hace falta (misma cantidad de consultas).
 */
export async function respuestaTrackingComprador(
  pedido: PedidoTrackingComprador,
  cargarNegocio: () => Promise<NegocioTrackingComprador | null>,
): Promise<RespuestaTracking> {
  if (pedido.estado !== "en_camino") return { trackable: false }
  if (pedido.repartidorLat === null || pedido.repartidorLng === null) return { trackable: false }

  const negocio = await cargarNegocio()
  const coreEligible = isTrackingCoreEligible(
    {
      estado: pedido.estado,
      metodoEntrega: pedido.metodoEntrega,
      seguimientoDeliveryHabilitado: pedido.seguimientoDeliveryHabilitado,
    },
    { seguimientoDeliveryActivo: negocio?.seguimientoDeliveryActivo === true },
  )
  if (!coreEligible) return { trackable: false, trackingDisabled: true }

  return {
    trackable: true,
    repartidorLat: pedido.repartidorLat,
    repartidorLng: pedido.repartidorLng,
    repartidorLastUpdate: pedido.repartidorLastUpdate ? pedido.repartidorLastUpdate.toISOString() : undefined,
    version: pedido.locationRevision,
    destinoLat: pedido.lat,
    destinoLng: pedido.lng,
    destinoDireccion: pedido.direccion ?? null,
    negocioLat: pedido.negocioLat ?? negocio?.lat ?? null,
    negocioLng: pedido.negocioLng ?? negocio?.lng ?? null,
    negocioNombre: pedido.negocioNombre ?? undefined,
    negocioLogoUrl: negocio?.logoUrl ?? null,
    negocioColorPrincipal: negocio?.colorPrincipal ?? null,
    estado: pedido.estado,
  }
}
