// ============================================
// DeliGO — Cobertura de delivery por ubicación (T20-DK2)
// ============================================
// Única fuente de verdad para "¿esta ubicación cae dentro de la zona de
// delivery de este negocio?" — extraída sin cambiar comportamiento desde
// `POST /api/negocios/delivery-precios` (el endpoint que ya usaba el home
// de Cliente para calcular precios/disponibilidad en lote). Reutilizada
// también por la política de visibilidad en discovery (T20-DK2) para no
// duplicar el algoritmo de polígonos.
//
// T7-F18-A (F-T7-19): `resolveDeliveryQuote` es la ÚNICA autoridad comercial
// de delivery por ubicación. La usan, con el mismo resultado: la creación real
// del pedido (`POST /api/pedidos`, que cobra), la vista previa del checkout
// (`GET /api/negocio/delivery-zonas`) y el cálculo en lote del home
// (`resolveDeliveryCoverage`, mismo formato de salida de siempre). Su
// semántica es exactamente la que ya aplicaba el servidor al crear pedidos;
// antes la vista previa usaba reglas propias y podía mostrar otro precio o
// "sin delivery" donde el servidor aceptaba el pedido. La geometría vive en
// `geo.ts`.

import { isFiniteCoordinate, pointInPolygon as pointInPolygonCompartido } from "@/lib/geo"

// T20-DK2B: única fuente de verdad del límite de `negocioIds` por request de
// `POST /api/negocios/delivery-precios` — usada tanto por el endpoint (para
// rechazar explícitamente un exceso) como por `useSoloDeliveryCoverage`
// (para dividir el conjunto de candidatos en lotes de este tamaño). Cambiar
// este número no requiere tocar ningún otro archivo.
export const DELIVERY_PRECIOS_MAX_IDS = 50

export interface ZonaDelivery {
  id?: string
  nombre?: string
  precio?: number
  puntos: { lat: number; lng: number }[]
  color?: string
}

export interface NegocioConCoberturaDelivery {
  ofreceDelivery: boolean
  deliveryMode: string
  precioDelivery: number
  precioDeliveryDefault: number
  zonaDeliveryActiva: boolean
  zonasDelivery: unknown // JSON string o array ya parseado
}

export interface DeliveryCoverageResult {
  precioDelivery: number
  zonaNombre?: string
  mode: string
  delivery?: boolean
  reason?: string
}

function safeParseZonas(value: unknown): ZonaDelivery[] {
  if (!value) return []
  const parsed = typeof value === "string" ? tryParseJSON(value) : value
  return Array.isArray(parsed) ? (parsed as ZonaDelivery[]) : []
}

function tryParseJSON(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return []
  }
}

// Point-in-polygon (ray-casting): re-exportado desde `geo.ts` (mismo
// algoritmo que usaba delivery-precios; sin cambios de resultado).
export const pointInPolygon = pointInPolygonCompartido

// Mismo redondeo que aplica `POST /api/pedidos` a todo importe cobrado.
function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

export type DeliveryQuote =
  | {
      delivery: true
      precioDelivery: number
      mode: "simple" | "expert"
      zonaNombre?: string
      zonaId?: string
    }
  | {
      delivery: false
      precioDelivery: number
      mode: "none" | "expert"
      reason: "no_delivery" | "outside_zones"
    }

export type OrigenDelivery = "sin_delivery" | "simple" | "zona" | "fuera_de_zonas" | "predeterminado_sin_zonas"

/**
 * Autoridad comercial única de delivery por ubicación de entrega — reglas
 * exactas de `POST /api/pedidos` (las que efectivamente se cobran):
 * 1. sin `ofreceDelivery` → no hay delivery;
 * 2. modo experto sólo si `zonaDeliveryActiva` Y `deliveryMode === "expert"`;
 *    cualquier otro caso (vacío, "simple", experto con zonas inactivas) →
 *    precio plano `precioDelivery`;
 * 3. experto: la PRIMERA zona (en el orden guardado) con ≥3 puntos que
 *    contiene el destino fija el precio (`precio` de la zona, o el
 *    predeterminado si la zona no tiene precio); si hay zonas guardadas y
 *    ninguna lo contiene → fuera de zona; si no hay ninguna zona guardada →
 *    precio predeterminado (sin bloquear);
 * 4. todo importe se redondea a centavos como al cobrar.
 * Datos malformados (JSON inválido o que no es lista) cuentan como "sin
 * zonas"; entradas que no son objetos se ignoran pero siguen contando como
 * zonas guardadas (igual que el conteo histórico del servidor).
 */
function resolverQuoteConOrigen(
  negocio: NegocioConCoberturaDelivery,
  lat: number,
  lng: number
): { quote: DeliveryQuote; origen: OrigenDelivery } {
  if (!negocio.ofreceDelivery) {
    return { quote: { delivery: false, precioDelivery: 0, mode: "none", reason: "no_delivery" }, origen: "sin_delivery" }
  }

  if (!(negocio.zonaDeliveryActiva && negocio.deliveryMode === "expert")) {
    return { quote: { delivery: true, precioDelivery: roundMoney(negocio.precioDelivery ?? 0), mode: "simple" }, origen: "simple" }
  }

  const zonas = safeParseZonas(negocio.zonasDelivery)
  const precioPredeterminado = negocio.precioDeliveryDefault ?? negocio.precioDelivery ?? 0
  let encontrada: ZonaDelivery | null = null
  for (const zona of zonas) {
    if (
      typeof zona === "object" &&
      zona !== null &&
      Array.isArray(zona.puntos) &&
      zona.puntos.length >= 3 &&
      pointInPolygon(lat, lng, zona.puntos)
    ) {
      encontrada = zona
      break
    }
  }

  if (!encontrada && zonas.length > 0) {
    return {
      quote: { delivery: false, precioDelivery: roundMoney(precioPredeterminado), mode: "expert", reason: "outside_zones" },
      origen: "fuera_de_zonas",
    }
  }

  return {
    quote: {
      delivery: true,
      precioDelivery: roundMoney(encontrada?.precio ?? precioPredeterminado),
      mode: "expert",
      ...(encontrada?.nombre !== undefined ? { zonaNombre: encontrada.nombre } : {}),
      ...(encontrada?.id !== undefined ? { zonaId: encontrada.id } : {}),
    },
    // Sin zona encontrada sólo se llega acá si no hay ninguna zona guardada.
    origen: encontrada ? "zona" : "predeterminado_sin_zonas",
  }
}

export function resolveDeliveryQuote(negocio: NegocioConCoberturaDelivery, lat: number, lng: number): DeliveryQuote {
  return resolverQuoteConOrigen(negocio, lat, lng).quote
}

/**
 * T7-F18-B/C/D: la MISMA resolución que `resolveDeliveryQuote` (mismo código,
 * mismo resultado `quote`), más el discriminador interno `origen` que usa la
 * cobertura comercial para decidir si el destino se valida por zonas o por la
 * cobertura. Nunca se expone en respuestas públicas.
 * - `sin_delivery`: el negocio no ofrece delivery (`no_delivery`);
 * - `simple`: precio plano (sin modo experto activo);
 * - `zona`: modo experto con zonas guardadas y una zona contiene el destino;
 * - `fuera_de_zonas`: modo experto con zonas guardadas y ninguna contiene el
 *   destino (`outside_zones`) — sigue siendo "con zonas activas";
 * - `predeterminado_sin_zonas`: modo experto activo sin ninguna zona guardada.
 * "Zonas activas" ⇔ `zona` o `fuera_de_zonas` (ver `tieneZonasActivas`).
 */
export function resolveDeliveryQuoteConOrigen(
  negocio: NegocioConCoberturaDelivery,
  lat: number,
  lng: number
): { quote: DeliveryQuote; origen: OrigenDelivery } {
  return resolverQuoteConOrigen(negocio, lat, lng)
}

export function tieneZonasActivas(origen: OrigenDelivery): boolean {
  return origen === "zona" || origen === "fuera_de_zonas"
}

// Formato histórico de `delivery-precios` (lo consumen el home y la política
// de visibilidad de discovery), calculado con la autoridad única. Única
// diferencia deliberada respecto del bucle anterior (F-T7-19): una zona sin
// `precio` muestra el precio predeterminado — el que el servidor cobra — en
// lugar de 0; y los importes se redondean a centavos como al cobrar.
export function resolveDeliveryCoverage(
  negocio: NegocioConCoberturaDelivery,
  lat: number,
  lng: number
): DeliveryCoverageResult {
  const quote = resolveDeliveryQuote(negocio, lat, lng)
  if (!quote.delivery) {
    return { precioDelivery: quote.precioDelivery, mode: quote.mode, delivery: false, reason: quote.reason }
  }
  if (quote.mode === "simple") {
    return { precioDelivery: quote.precioDelivery, mode: "simple" }
  }
  return { precioDelivery: quote.precioDelivery, zonaNombre: quote.zonaNombre, mode: "expert" }
}

// Rango válido compartido: `isFiniteCoordinate` de `geo.ts` (única fuente de
// verdad), reutilizada por el parseo desde string y desde number.

// T20-DK2: parseo estricto de lat/lng recibidos como query params — nunca
// lanza, nunca produce un error Prisma/raw. Coordenadas ausentes o
// inválidas se tratan como "ubicación desconocida" (nunca se asume fuera de
// zona por una entrada malformada). Ningún endpoint GET de discovery llama
// esto hoy (T20-DK2A eliminó lat/lng de sus query strings) — se mantiene
// para cualquier consumidor que reciba coordenadas como string.
export function parseDiscoveryCoordinates(params: {
  lat: string | null
  lng: string | null
}): { lat: number; lng: number } | null {
  if (params.lat === null || params.lng === null) return null
  if (params.lat.trim() === "" || params.lng.trim() === "") return null
  const lat = Number(params.lat)
  const lng = Number(params.lng)
  if (!isFiniteCoordinate(lat, lng)) return null
  return { lat, lng }
}

// T20-DK2A: misma validación que `parseDiscoveryCoordinates`, para el caso
// en que la ubicación ya llega como number (props de React, body de un
// POST) — usada por `useSoloDeliveryCoverage` antes de armar el batch a
// `POST /api/negocios/delivery-precios`, para nunca disparar ese request
// con coordenadas no finitas o fuera de rango.
export function isValidCoordinatePair(lat: number | undefined, lng: number | undefined): boolean {
  if (lat === undefined || lng === undefined) return false
  return isFiniteCoordinate(lat, lng)
}
