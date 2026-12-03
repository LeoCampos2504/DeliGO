// ============================================
// DeliGO — Exploración por cobertura comercial (T7-F18-B/C/D, §11–§12)
// ============================================
// Pura (sin React): lotes de `POST /api/negocios/cobertura` y presentación de
// cada negocio en el descubrimiento según el modo. La exploración sólo
// orienta: nunca autoriza un pedido, nunca modifica direcciones y nunca se
// envía como ubicación del cliente al confirmar.
//
// Reglas (revisión independiente §2.4):
// - sin ubicación de exploración NO hay filtro ni etiqueta: nunca se trata a
//   un cliente sin exploración como "fuera" y nunca se vacía la pantalla;
// - un lote que falla deja a sus negocios en "desconocido" (visibles, sin
//   etiqueta), nunca en "fuera";
// - las respuestas viejas se descartan por clave (punto + ids): ver el hook;
// - la cobertura comercial es independiente de las zonas de delivery
//   (T20-DK2): este módulo nunca mira precios ni zonas.

import { chunkArray } from "@/lib/chunk-array"
import { COBERTURA_EXPLORACION_MAX_IDS, type EstadoExploracion, type ModoCobertura } from "@/lib/cobertura-comercial"

export interface UbicacionExploracion {
  lat: number
  lng: number
  etiqueta: string
  origen: "localidad" | "gps" | "direccion" | "mapa"
}

export interface ResultadoExploracion {
  modo: ModoCobertura | null
  estados: Record<string, EstadoExploracion>
}

// Privacidad: el punto de exploración viaja redondeado a 3 decimales (~100 m).
export function redondearPuntoExploracion(punto: { lat: number; lng: number }): { lat: number; lng: number } {
  return { lat: Math.round(punto.lat * 1000) / 1000, lng: Math.round(punto.lng * 1000) / 1000 }
}

export function ubicacionExploracionValida(valor: unknown): valor is UbicacionExploracion {
  if (typeof valor !== "object" || valor === null) return false
  const v = valor as Record<string, unknown>
  return (
    typeof v.lat === "number" &&
    typeof v.lng === "number" &&
    Number.isFinite(v.lat) &&
    Number.isFinite(v.lng) &&
    v.lat >= -90 &&
    v.lat <= 90 &&
    v.lng >= -180 &&
    v.lng <= 180 &&
    typeof v.etiqueta === "string" &&
    v.etiqueta.length > 0 &&
    v.etiqueta.length <= 200 &&
    (v.origen === "localidad" || v.origen === "gps" || v.origen === "direccion" || v.origen === "mapa")
  )
}

type FetchLote = (punto: { lat: number; lng: number }, ids: string[]) => Promise<ResultadoExploracion | null>

async function fetchLoteExploracion(punto: { lat: number; lng: number }, ids: string[]): Promise<ResultadoExploracion | null> {
  try {
    const res = await fetch("/api/negocios/cobertura", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: punto.lat, lng: punto.lng, negocioIds: ids }),
    })
    if (!res.ok) return null
    const json = (await res.json()) as { modo?: ModoCobertura; estados?: Record<string, EstadoExploracion> }
    return { modo: json.modo ?? null, estados: json.estados ?? {} }
  } catch {
    return null
  }
}

/** Lotes de 50 en paralelo; un lote fallido deja a sus negocios desconocidos. */
export async function fetchExploracionEnLotes(
  punto: { lat: number; lng: number },
  negocioIds: string[],
  fetchLote: FetchLote = fetchLoteExploracion
): Promise<ResultadoExploracion> {
  const ids = [...new Set(negocioIds)].sort()
  const redondeado = redondearPuntoExploracion(punto)
  const resultados = await Promise.all(chunkArray(ids, COBERTURA_EXPLORACION_MAX_IDS).map((lote) => fetchLote(redondeado, lote)))
  const estados: Record<string, EstadoExploracion> = {}
  let modo: ModoCobertura | null = null
  for (const r of resultados) {
    if (!r) continue
    modo = modo ?? r.modo
    Object.assign(estados, r.estados)
  }
  return { modo, estados }
}

export type PresentacionExploracion =
  | "normal" // dentro, desconocido, sin exploración u OFF
  | "fuera_etiquetado" // OBSERVE: «Fuera de tu zona», al final
  | "sin_confirmar_etiquetado" // OBSERVE: ubicación del negocio sin confirmar (informativo)
  | "oculto" // ENFORCE: fuera de la zona explorada o sin adaptar con plazo vencido

export function presentacionExploracion(params: {
  modo: ModoCobertura | null | undefined
  hayExploracion: boolean
  estado: EstadoExploracion | undefined
}): PresentacionExploracion {
  const { modo, hayExploracion, estado } = params
  if (!modo || modo === "OFF" || !hayExploracion || estado === undefined) return "normal"
  if (modo === "OBSERVE") {
    if (estado === "fuera") return "fuera_etiquetado"
    if (estado === "sin_adaptar") return "sin_confirmar_etiquetado"
    return "normal"
  }
  // ENFORCE
  if (estado === "fuera" || estado === "sin_adaptar") return "oculto"
  return "normal"
}

/**
 * Aplica la exploración a una lista ya filtrada por las reglas históricas
 * (deuda, T20-DK2, etc.): en ENFORCE quita los ocultos; en OBSERVE manda los
 * "fuera" al final conservando el orden relativo. Nunca devuelve una lista
 * vacía por falta de datos (sin exploración / desconocido = normal).
 */
export function aplicarExploracion<T extends { id: string }>(
  negocios: T[],
  params: { modo: ModoCobertura | null | undefined; hayExploracion: boolean; estados: Record<string, EstadoExploracion> }
): Array<T & { presentacionCobertura: PresentacionExploracion }> {
  const conPresentacion = negocios.map((n) => ({
    ...n,
    presentacionCobertura: presentacionExploracion({
      modo: params.modo,
      hayExploracion: params.hayExploracion,
      estado: params.estados[n.id],
    }),
  }))
  const visibles = conPresentacion.filter((n) => n.presentacionCobertura !== "oculto")
  const cerca = visibles.filter((n) => n.presentacionCobertura !== "fuera_etiquetado")
  const lejos = visibles.filter((n) => n.presentacionCobertura === "fuera_etiquetado")
  return [...cerca, ...lejos]
}
