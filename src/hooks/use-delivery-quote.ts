"use client"

// T7-F18-A (F-T7-25) — cotización de delivery para la dirección vigente.
// Envoltorio React del controlador puro de `src/lib/delivery-quote-client.ts`
// (estados, cancelación y descarte de respuestas de direcciones anteriores).
import { useCallback, useEffect, useRef, useState } from "react"
import {
  cotizacionVigente,
  crearControladorCotizacion,
  type ControladorCotizacion,
  type DestinoCotizacion,
  type EstadoCotizacionDelivery,
} from "@/lib/delivery-quote-client"
import { isFiniteCoordinate } from "@/lib/geo"

export function destinoCotizacion(
  slug: string | null | undefined,
  lat: number | null | undefined,
  lng: number | null | undefined,
  habilitada: boolean
): DestinoCotizacion | null {
  if (!habilitada || !slug || typeof lat !== "number" || typeof lng !== "number") return null
  if (!isFiniteCoordinate(lat, lng)) return null
  return { slug, lat, lng }
}

/**
 * `onResultado` se llama cuando llega una respuesta final para la dirección
 * vigente (fuera del render y del cuerpo de los efectos), para reacciones como
 * el cambio automático a retiro.
 */
export function useDeliveryQuote(
  destino: DestinoCotizacion | null,
  onResultado?: (estado: EstadoCotizacionDelivery) => void
): { estado: EstadoCotizacionDelivery; reintentar: () => void } {
  const [estadoGuardado, setEstadoGuardado] = useState<EstadoCotizacionDelivery>({ estado: "inactiva" })
  const onResultadoRef = useRef(onResultado)
  useEffect(() => {
    onResultadoRef.current = onResultado
  }, [onResultado])

  // El controlador se crea al montar (y se cancela al desmontar). Este efecto
  // va ANTES que el de la consulta: en el montaje los efectos corren en orden.
  const controladorRef = useRef<ControladorCotizacion | null>(null)
  useEffect(() => {
    const controlador = crearControladorCotizacion(
      (url, init) => fetch(url, init),
      (nuevo) => {
        setEstadoGuardado(nuevo)
        if (nuevo.estado !== "consultando" && nuevo.estado !== "inactiva") onResultadoRef.current?.(nuevo)
      }
    )
    controladorRef.current = controlador
    return () => {
      controlador.cancelar()
      controladorRef.current = null
    }
  }, [])

  const slug = destino?.slug
  const lat = destino?.lat
  const lng = destino?.lng
  useEffect(() => {
    controladorRef.current?.consultar(slug !== undefined && lat !== undefined && lng !== undefined ? { slug, lat, lng } : null)
  }, [slug, lat, lng])

  const reintentar = useCallback(() => controladorRef.current?.reintentar(), [])

  return { estado: cotizacionVigente(estadoGuardado, destino), reintentar }
}
