// ============================================
// DeliGO — Cobertura comercial (T7-F18-B/C/D)
// ============================================
// Autoridad ÚNICA y pura de la cobertura comercial: desde dónde se puede pedir
// retiro o delivery a un negocio. Sin base de datos, sin red, sin reloj propio
// (el momento actual siempre llega como parámetro): la usan el servidor (la
// compuerta de `POST /api/pedidos`, la exploración por lotes, el dueño y
// SuperAdmin) y el cliente (sólo para mapear errores y textos), con el mismo
// resultado. La geometría vive en `geo.ts`; la autoridad de delivery (zonas y
// precio) sigue siendo `resolveDeliveryQuote`, que esta capa no reemplaza.
//
// Política fija aprobada (D2, D4, D12, P1, P2, P3; revisión independiente
// 2026-12-03, §2.1): los valores de abajo NO son configurables desde ninguna
// interfaz ni por negocio. Cambiarlos exige una nueva decisión del operador y
// una publicación.

import {
  distanciaAlBordeMetros,
  distanciaMaximaAVertice,
  generarPoligonoCircular,
  haversineDistanceMeters,
  isFiniteCoordinate,
  normalizarPoligono,
  pointInPolygon,
  validarPoligono,
  type GeoPoint,
} from "@/lib/geo"
import { tieneZonasActivas, type OrigenDelivery } from "@/lib/delivery-coverage"

// --- Política [APROBADA] ---------------------------------------------------
export const COBERTURA_RADIO_METROS = 10000 // D2: cobertura automática
export const COBERTURA_DISTANCIA_MAX_METROS = 20000 // D2: ningún vértice más lejos
export const COBERTURA_VERTICES_AUTOMATICOS = 32 // D12
export const COBERTURA_VERTICES_MAX = 100 // misma cota que las zonas de delivery
export const COBERTURA_PRECISION_MAX_METROS = 200 // D4: GPS, 200 m inclusive
export const COBERTURA_BORDE_TOLERANCIA_METROS = 1 // borde incluido (§8)
export const GPS_ANTIGUEDAD_MAX_MS = 120_000 // §7
export const ADAPTACION_DIAS = 14 // P1
export const CORRECCION_MAX_METROS = 500 // P2: total en la ventana
export const CAMBIOS_UBICACION_MAX = 3 // P2
export const VENTANA_CAMBIOS_DIAS = 30 // P2
export const ALERTA_DESPLAZAMIENTO_METROS = 2000 // P2
export const UBICACION_SIN_CAMBIO_METROS = 1 // re-confirmación sin cambio efectivo
export const OBSERVE_DIAS_MINIMOS_ENFORCE = 7 // P3
export const RETENCION_EVALUACIONES_DIAS = 180 // §16 (aproximada: ver purga)
export const MOTIVO_MIN = 10
export const MOTIVO_MAX = 500
// Prefiltro de exploración: ningún punto cubierto puede estar más lejos del
// centro que la distancia máxima + la tolerancia de borde; el margen de 50 m
// absorbe la diferencia entre haversine y la proyección local, así que el
// prefiltro nunca descarta un punto que la evaluación completa daría dentro.
export const COBERTURA_EXPLORACION_MAX_IDS = 50 // lote de exploración (igual que delivery-precios)
export const COBERTURA_PREFILTRO_METROS = COBERTURA_DISTANCIA_MAX_METROS + 50

const DIA_MS = 24 * 60 * 60 * 1000

// --- Modos -------------------------------------------------------------------
export const MODOS_COBERTURA = ["OFF", "OBSERVE", "ENFORCE"] as const
export type ModoCobertura = (typeof MODOS_COBERTURA)[number]

export function esModoCobertura(value: unknown): value is ModoCobertura {
  return typeof value === "string" && (MODOS_COBERTURA as readonly string[]).includes(value)
}

// Transiciones permitidas. OFF → ENFORCE no existe: siempre se pasa por OBSERVE.
const TRANSICIONES: Record<ModoCobertura, readonly ModoCobertura[]> = {
  OFF: ["OBSERVE"],
  OBSERVE: ["OFF", "ENFORCE"],
  ENFORCE: ["OBSERVE", "OFF"],
}

export function transicionPermitida(desde: ModoCobertura, hasta: ModoCobertura): boolean {
  return TRANSICIONES[desde].includes(hasta)
}

// --- Cobertura de un negocio -------------------------------------------------
export interface NegocioCoberturaInput {
  lat: number | null
  lng: number | null
  ubicacionCalibradaEn: Date | null
  coberturaPoligono: string | null
}

export type CoberturaResuelta =
  | { configurada: false }
  | {
      configurada: true
      tipo: "automatica" | "personalizada"
      centro: GeoPoint
      poligono: GeoPoint[]
      // Polígono personalizado guardado que ya no es legible o válido (no
      // debería ocurrir: toda escritura se valida). Se evalúa "fuera"
      // (fail-closed) y se registra; nunca se reemplaza en silencio.
      invalida?: true
    }

export function tieneUbicacionConfirmada(negocio: Pick<NegocioCoberturaInput, "lat" | "lng" | "ubicacionCalibradaEn">): boolean {
  return (
    negocio.ubicacionCalibradaEn != null &&
    typeof negocio.lat === "number" &&
    typeof negocio.lng === "number" &&
    isFiniteCoordinate(negocio.lat, negocio.lng)
  )
}

const cachePoligonosAutomaticos = new Map<string, GeoPoint[]>()
const CACHE_MAX = 1000

// Cobertura automática D2/D12: 32 vértices inscriptos en el círculo de 10 km,
// normalizados a 6 decimales (la misma forma que se guardaría).
export function poligonoAutomatico(centro: GeoPoint): GeoPoint[] {
  const clave = `${centro.lat},${centro.lng}`
  const enCache = cachePoligonosAutomaticos.get(clave)
  if (enCache) return enCache
  const poligono = normalizarPoligono(generarPoligonoCircular(centro, COBERTURA_RADIO_METROS, COBERTURA_VERTICES_AUTOMATICOS))
  if (cachePoligonosAutomaticos.size >= CACHE_MAX) cachePoligonosAutomaticos.clear()
  cachePoligonosAutomaticos.set(clave, poligono)
  return poligono
}

export function parsearPoligonoGuardado(valor: string): GeoPoint[] | null {
  try {
    const parsed: unknown = JSON.parse(valor)
    if (!Array.isArray(parsed)) return null
    const puntos: GeoPoint[] = []
    for (const p of parsed) {
      if (typeof p !== "object" || p === null) return null
      const { lat, lng } = p as Record<string, unknown>
      if (typeof lat !== "number" || typeof lng !== "number" || !isFiniteCoordinate(lat, lng)) return null
      puntos.push({ lat, lng })
    }
    return puntos
  } catch {
    return null
  }
}

export function resolverCobertura(negocio: NegocioCoberturaInput): CoberturaResuelta {
  if (!tieneUbicacionConfirmada(negocio)) return { configurada: false }
  const centro = { lat: negocio.lat as number, lng: negocio.lng as number }
  if (negocio.coberturaPoligono == null) {
    return { configurada: true, tipo: "automatica", centro, poligono: poligonoAutomatico(centro) }
  }
  const poligono = parsearPoligonoGuardado(negocio.coberturaPoligono)
  if (!poligono || !validarCoberturaPersonalizada(poligono, centro).ok) {
    return { configurada: true, tipo: "personalizada", centro, poligono: poligono ?? [], invalida: true }
  }
  return { configurada: true, tipo: "personalizada", centro, poligono }
}

/**
 * Regla de borde de la cobertura comercial: el límite ESTÁ INCLUIDO. Dentro si
 * el ray-casting lo da dentro o si el punto está a ≤ 1 m del borde (lado o
 * vértice). La tolerancia es fija y nunca depende de la precisión del GPS:
 * no amplía comercialmente la cobertura. (Las zonas de delivery conservan su
 * convención histórica semiabierta: usan `resolveDeliveryQuote`, no esto.)
 */
export function puntoEnCobertura(punto: GeoPoint, poligono: GeoPoint[]): boolean {
  if (poligono.length < 3) return false
  if (pointInPolygon(punto.lat, punto.lng, poligono)) return true
  return distanciaAlBordeMetros(punto, poligono) <= COBERTURA_BORDE_TOLERANCIA_METROS
}

export type EvaluacionPunto =
  | { estado: "sin_configurar" }
  | { estado: "dentro" }
  | { estado: "fuera"; distanciaBordeMetros: number }

export function evaluarPunto(cobertura: CoberturaResuelta, punto: GeoPoint): EvaluacionPunto {
  if (!cobertura.configurada) return { estado: "sin_configurar" }
  if (cobertura.invalida) return { estado: "fuera", distanciaBordeMetros: Infinity }
  const alCentro = haversineDistanceMeters(cobertura.centro.lat, cobertura.centro.lng, punto.lat, punto.lng)
  if (alCentro > COBERTURA_PREFILTRO_METROS) {
    return { estado: "fuera", distanciaBordeMetros: alCentro - COBERTURA_DISTANCIA_MAX_METROS }
  }
  if (puntoEnCobertura(punto, cobertura.poligono)) return { estado: "dentro" }
  return { estado: "fuera", distanciaBordeMetros: distanciaAlBordeMetros(punto, cobertura.poligono) }
}

// --- Validación de cobertura personalizada (D2, D13) -------------------------
export type MotivoCoberturaInvalida =
  | "no_es_lista"
  | "vertices_insuficientes"
  | "demasiados_vertices"
  | "coordenada_invalida"
  | "degenerado"
  | "autointersectado"
  | "vertice_fuera_de_limite"
  | "negocio_fuera"

export type ResultadoCoberturaPersonalizada =
  | { ok: true; poligono: GeoPoint[] }
  | { ok: false; motivo: MotivoCoberturaInvalida; indice?: number; distanciaMetros?: number }

const MENSAJES_COBERTURA_INVALIDA: Record<MotivoCoberturaInvalida, string> = {
  no_es_lista: "La cobertura debe ser una lista de puntos",
  vertices_insuficientes: "La cobertura necesita al menos 3 puntos",
  demasiados_vertices: `La cobertura admite como máximo ${COBERTURA_VERTICES_MAX} puntos`,
  coordenada_invalida: "La cobertura tiene coordenadas inválidas",
  degenerado: "La cobertura no forma un área",
  autointersectado: "Los bordes de la cobertura se cruzan entre sí",
  vertice_fuera_de_limite: `Un punto de la cobertura está a más de ${COBERTURA_DISTANCIA_MAX_METROS / 1000} km del negocio`,
  negocio_fuera: "El negocio tiene que quedar dentro de su cobertura, sin tocar el borde",
}

export function mensajeCoberturaInvalida(motivo: MotivoCoberturaInvalida): string {
  return MENSAJES_COBERTURA_INVALIDA[motivo]
}

/**
 * Valida (y normaliza a 6 decimales) un polígono personalizado contra la
 * ubicación confirmada del negocio. Devuelve EXACTAMENTE el polígono que se
 * guardaría. Reglas: anillo abierto (se descarta el cierre repetido), 3..100
 * vértices, cualquier orientación, simple, área ≥ 1 m², cada vértice a
 * ≤ 20 000 m (haversine, inclusivo) y el negocio en el interior ESTRICTO
 * (dentro por ray-casting y a ≥ 1 m del borde).
 */
export function validarCoberturaPersonalizada(puntos: unknown, centro: GeoPoint): ResultadoCoberturaPersonalizada {
  if (!Array.isArray(puntos)) return { ok: false, motivo: "no_es_lista" }
  if (puntos.length > COBERTURA_VERTICES_MAX + 1) return { ok: false, motivo: "demasiados_vertices" }
  for (const p of puntos) {
    if (typeof p !== "object" || p === null) return { ok: false, motivo: "coordenada_invalida" }
    const { lat, lng } = p as Record<string, unknown>
    if (typeof lat !== "number" || typeof lng !== "number" || !isFiniteCoordinate(lat, lng)) {
      return { ok: false, motivo: "coordenada_invalida" }
    }
  }
  const poligono = normalizarPoligono(puntos as GeoPoint[])
  const geometria = validarPoligono(poligono, { maxVertices: COBERTURA_VERTICES_MAX })
  if (!geometria.ok) return { ok: false, motivo: geometria.motivo }
  for (let i = 0; i < poligono.length; i++) {
    const d = haversineDistanceMeters(centro.lat, centro.lng, poligono[i].lat, poligono[i].lng)
    if (d > COBERTURA_DISTANCIA_MAX_METROS) {
      return { ok: false, motivo: "vertice_fuera_de_limite", indice: i, distanciaMetros: Math.ceil(d) }
    }
  }
  if (
    !pointInPolygon(centro.lat, centro.lng, poligono) ||
    distanciaAlBordeMetros(centro, poligono) < COBERTURA_BORDE_TOLERANCIA_METROS
  ) {
    return { ok: false, motivo: "negocio_fuera" }
  }
  return { ok: true, poligono }
}

export { distanciaMaximaAVertice }

// --- Lectura GPS al confirmar (§7, revisión §2.3) ----------------------------
export type LecturaGps =
  | "valida"
  | "denegado"
  | "timeout"
  | "no_disponible"
  | "no_soportado"
  | "ausente"
  | "invalida"
  | "vencida"
  | "imprecisa"

export type ErrorGpsCliente = "denegado" | "timeout" | "no_disponible" | "no_soportado"
const ERRORES_GPS_CLIENTE: readonly ErrorGpsCliente[] = ["denegado", "timeout", "no_disponible", "no_soportado"]

// Códigos del helper existente `getFreshClientLocation` → códigos comerciales.
export function mapearErrorGeolocalizacion(reason: "unsupported" | "denied" | "timeout" | "unavailable"): ErrorGpsCliente {
  switch (reason) {
    case "denied":
      return "denegado"
    case "timeout":
      return "timeout"
    case "unsupported":
      return "no_soportado"
    default:
      return "no_disponible"
  }
}

export type ResultadoLecturaGps =
  | { lectura: "valida"; punto: GeoPoint; precisionMetros: number }
  | { lectura: Exclude<LecturaGps, "valida">; precisionMetros?: number }

function esNumeroFinito(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

/**
 * Evalúa en el servidor la lectura enviada por el cliente. Nunca confía en una
 * validación del frontend. La antigüedad se mide con dos marcas del MISMO reloj
 * del dispositivo (`enviadaEn − capturadaEn`, 0..120 000 ms): no depende de que
 * ese reloj coincida con el del servidor, y la hora de envío nunca sustituye a
 * la de captura. Es una comprobación de coherencia, no antifraude: el GPS del
 * navegador puede manipularse.
 */
export function evaluarLecturaGps(ubicacionActual: unknown, ubicacionActualError: unknown, demoraServidorMs = 0): ResultadoLecturaGps {
  if (ubicacionActual === undefined || ubicacionActual === null) {
    if (typeof ubicacionActualError === "string" && (ERRORES_GPS_CLIENTE as readonly string[]).includes(ubicacionActualError)) {
      return { lectura: ubicacionActualError as ErrorGpsCliente }
    }
    return { lectura: "ausente" }
  }
  if (typeof ubicacionActual !== "object" || Array.isArray(ubicacionActual)) return { lectura: "invalida" }
  const { lat, lng, accuracy, capturadaEn, enviadaEn } = ubicacionActual as Record<string, unknown>
  if (!esNumeroFinito(lat) || !esNumeroFinito(lng) || !isFiniteCoordinate(lat, lng) || (lat === 0 && lng === 0)) {
    return { lectura: "invalida" }
  }
  if (!esNumeroFinito(accuracy) || accuracy <= 0) return { lectura: "invalida" }
  if (!esNumeroFinito(capturadaEn) || !esNumeroFinito(enviadaEn)) return { lectura: "invalida" }
  const antiguedad = enviadaEn - capturadaEn
  if (antiguedad < 0 || antiguedad + demoraServidorMs > GPS_ANTIGUEDAD_MAX_MS) return { lectura: "vencida" }
  if (accuracy > COBERTURA_PRECISION_MAX_METROS) return { lectura: "imprecisa", precisionMetros: accuracy }
  return { lectura: "valida", punto: { lat, lng }, precisionMetros: accuracy }
}

// --- Adaptación (P1) ---------------------------------------------------------
export interface EstadoAdaptacion {
  iniciada: boolean
  vence: Date | null
  vencida: boolean
  sinPlazo?: true
}

// Plazo de cada negocio: max(inicio global, alta del negocio) + 14 días. El
// inicio global se fija una sola vez, en la primera activación de OBSERVE.
export function estadoAdaptacion(params: {
  inicio: Date | null
  negocioCreadoEn: Date
  altaEnEnforce?: boolean
  ahora: Date
}): EstadoAdaptacion {
  if (params.altaEnEnforce) return { iniciada: false, vence: null, vencida: false, sinPlazo: true }
  if (!params.inicio) return { iniciada: false, vence: null, vencida: false }
  const base = Math.max(params.inicio.getTime(), params.negocioCreadoEn.getTime())
  const vence = new Date(base + ADAPTACION_DIAS * DIA_MS)
  return { iniciada: true, vence, vencida: params.ahora.getTime() >= vence.getTime() }
}

function requiereConfirmacionSinAdaptacion(adaptacion: EstadoAdaptacion): boolean {
  return adaptacion.sinPlazo === true || adaptacion.vencida
}

// --- Exploración (descubrimiento) -------------------------------------------
export type EstadoExploracion = "dentro" | "fuera" | "sin_configurar" | "sin_adaptar"

export function evaluarExploracion(params: {
  cobertura: CoberturaResuelta
  adaptacion: EstadoAdaptacion
  punto: GeoPoint
}): EstadoExploracion {
  if (!params.cobertura.configurada) return requiereConfirmacionSinAdaptacion(params.adaptacion) ? "sin_adaptar" : "sin_configurar"
  return evaluarPunto(params.cobertura, params.punto).estado === "dentro" ? "dentro" : "fuera"
}

// En ENFORCE una ubicación sin confirmar necesita un plazo vigente.
export function ocultoPorAdaptacion(params: { modo: ModoCobertura; confirmada: boolean; adaptacion: EstadoAdaptacion }): boolean {
  return params.modo === "ENFORCE" && !params.confirmada && requiereConfirmacionSinAdaptacion(params.adaptacion)
}

// Estado público mínimo de un negocio (ficha, listado, favoritos): sólo
// booleanos. Nunca expone el polígono, fechas de adaptación ni de calibración.
export interface EstadoPublicoCobertura {
  requiereUbicacionParaPedir: boolean
  configurada: boolean
  pedidosOnlineSuspendidos: boolean
}

export function estadoPublicoCobertura(params: {
  modo: ModoCobertura | null
  adaptacionInicio: Date | null
  negocio: Pick<NegocioCoberturaInput, "lat" | "lng" | "ubicacionCalibradaEn"> & {
    createdAt: Date
    coberturaAltaEnEnforce: boolean
  }
  ahora: Date
}): EstadoPublicoCobertura {
  const confirmada = tieneUbicacionConfirmada(params.negocio)
  const adaptacion = estadoAdaptacion({
    inicio: params.adaptacionInicio,
    negocioCreadoEn: params.negocio.createdAt,
    altaEnEnforce: params.negocio.coberturaAltaEnEnforce,
    ahora: params.ahora,
  })
  // Si falla la lectura pública del modo, conservamos el fallback histórico
  // de P1. Un alta sin plazo pendiente de confirmar requiere un modo conocido
  // para mostrarla como disponible.
  const modo = params.modo ?? (adaptacion.sinPlazo && !confirmada ? "ENFORCE" : "OFF")
  return {
    requiereUbicacionParaPedir: modo !== "OFF",
    configurada: confirmada,
    pedidosOnlineSuspendidos: ocultoPorAdaptacion({ modo, confirmada, adaptacion }),
  }
}

// --- Decisión de autorización de un pedido (§9 bis) --------------------------
export type MotivoCobertura =
  | "ok"
  | "en_plazo"
  | "negocio_sin_adaptar"
  | `gps_${Exclude<LecturaGps, "valida">}`
  | "cliente_fuera"
  | "destino_fuera_cobertura"
  | "cobertura_invalida"

export type ResultadoCobertura = "permitido" | "habria_rechazado" | "rechazado"

export interface DecisionCobertura {
  aplica: true
  modo: Exclude<ModoCobertura, "OFF">
  resultado: ResultadoCobertura
  motivo: MotivoCobertura
  lectura: LecturaGps
  precisionMetros: number | null
  distanciaBordeMetros: number | null
  negocioConfigurado: boolean
  cercaDelBorde: boolean
}

export function autorizarPedido(input: {
  modo: ModoCobertura
  metodo: "retiro" | "domicilio"
  cobertura: CoberturaResuelta
  adaptacion: EstadoAdaptacion
  lectura: ResultadoLecturaGps
  destino: GeoPoint | null
  origenDelivery: OrigenDelivery | null
}): DecisionCobertura | { aplica: false } {
  if (input.modo === "OFF") return { aplica: false }
  const modo = input.modo
  const precisionMetros = input.lectura.precisionMetros ?? null
  const base = {
    aplica: true as const,
    modo,
    lectura: input.lectura.lectura,
    precisionMetros,
    negocioConfigurado: input.cobertura.configurada,
  }
  const decidir = (motivo: MotivoCobertura, distanciaBordeMetros: number | null = null, cercaDelBorde = false): DecisionCobertura => {
    const permitido = motivo === "ok" || motivo === "en_plazo"
    return {
      ...base,
      motivo,
      distanciaBordeMetros,
      cercaDelBorde,
      resultado: permitido ? "permitido" : modo === "ENFORCE" ? "rechazado" : "habria_rechazado",
    }
  }

  if (!input.cobertura.configurada) {
    return decidir(requiereConfirmacionSinAdaptacion(input.adaptacion) ? "negocio_sin_adaptar" : "en_plazo")
  }
  if (input.cobertura.invalida) return decidir("cobertura_invalida")
  if (input.lectura.lectura !== "valida") return decidir(`gps_${input.lectura.lectura}`)

  const cliente = evaluarPunto(input.cobertura, input.lectura.punto)
  if (cliente.estado === "fuera") {
    const distancia = Number.isFinite(cliente.distanciaBordeMetros) ? cliente.distanciaBordeMetros : null
    return decidir("cliente_fuera", distancia, distancia !== null && distancia <= input.lectura.precisionMetros)
  }

  if (input.metodo === "domicilio" && input.destino && input.origenDelivery && !tieneZonasActivas(input.origenDelivery)) {
    // Delivery simple o experto sin zonas: el destino también debe estar en la
    // cobertura. Con zonas activas, el destino lo decide sólo
    // `resolveDeliveryQuote` (regla histórica, en todos los modos).
    if (evaluarPunto(input.cobertura, input.destino).estado !== "dentro") return decidir("destino_fuera_cobertura")
  }
  return decidir("ok")
}

// Códigos HTTP públicos de un rechazo en ENFORCE (el carrito se conserva).
export function codigoRechazoCobertura(motivo: MotivoCobertura): string {
  switch (motivo) {
    case "gps_denegado":
      return "COBERTURA_GPS_DENEGADO"
    case "gps_timeout":
      return "COBERTURA_GPS_TIMEOUT"
    case "gps_no_disponible":
      return "COBERTURA_GPS_NO_DISPONIBLE"
    case "gps_no_soportado":
      return "COBERTURA_GPS_NO_SOPORTADO"
    case "gps_ausente":
      return "COBERTURA_GPS_AUSENTE"
    case "gps_imprecisa":
      return "COBERTURA_GPS_IMPRECISO"
    case "gps_invalida":
      return "COBERTURA_GPS_INVALIDO"
    case "gps_vencida":
      return "COBERTURA_GPS_VENCIDO"
    case "cliente_fuera":
      return "COBERTURA_CLIENTE_FUERA"
    case "destino_fuera_cobertura":
      return "COBERTURA_DESTINO_FUERA"
    case "negocio_sin_adaptar":
    case "cobertura_invalida":
      return "COBERTURA_NEGOCIO_SIN_ADAPTAR"
    default:
      return "COBERTURA_RECHAZADA"
  }
}

export function mensajeRechazoCobertura(motivo: MotivoCobertura, precisionMetros: number | null): string {
  switch (motivo) {
    case "gps_denegado":
      return "Para pedir necesitamos tu ubicación actual. Permití el acceso a la ubicación para DeliGO y reintentá."
    case "gps_timeout":
    case "gps_no_disponible":
    case "gps_no_soportado":
    case "gps_ausente":
      return "No pudimos obtener tu ubicación. Activá la ubicación del dispositivo y reintentá."
    case "gps_imprecisa":
      return `Tu ubicación no es lo bastante precisa${
        precisionMetros ? ` (±${Math.round(precisionMetros)} m; máximo ${COBERTURA_PRECISION_MAX_METROS} m)` : ""
      }. Activá la ubicación precisa o reintentá cerca de una ventana o al aire libre.`
    case "gps_invalida":
    case "gps_vencida":
      return "La lectura de ubicación no es válida. Reintentá."
    case "cliente_fuera":
      return "Este negocio no toma pedidos desde tu ubicación actual."
    case "destino_fuera_cobertura":
      return "La dirección de entrega está fuera de la cobertura del negocio."
    default:
      return "Este negocio no está tomando pedidos online por el momento."
  }
}

// --- Cambios de ubicación del negocio (P2, §13, revisión §2.6) ---------------
export type TipoCambioUbicacion = "calibracion_inicial" | "correccion" | "cambio" | "excepcion_superadmin"

export interface RegistroCambioUbicacion {
  tipo: string
  distanciaMetros: number | null
}

export type AlertaUbicacion = "paso_2km" | "acumulado_2km" | "ultimo_cambio"

export type ClasificacionCambio =
  | { tipo: "sin_cambio" }
  | { tipo: "limite_alcanzado"; cambiosEnVentana: number; permitidos: number }
  | {
      tipo: "calibracion_inicial" | "correccion" | "cambio"
      distanciaMetros: number | null
      alertas: AlertaUbicacion[]
      cambiosEnVentana: number
      permitidos: number
    }

/**
 * Clasifica una recalibración contra los registros de la ventana móvil de 30
 * días (ya filtrados por el llamador). Medida acumulativa: RECORRIDO (suma de
 * pasos), que siempre es ≥ al desplazamiento neto, así que ninguna secuencia de
 * pasos chicos elude los límites ni las alertas y no hace falta guardar
 * coordenadas históricas. Cada paso se registra redondeado HACIA ARRIBA al
 * metro (un paso de 0,3 m cuenta 1 m): el redondeo nunca achica el acumulado.
 * Un paso < 1 m es una re-confirmación sin cambio efectivo: no se escribe nada
 * (ni coordenadas, ni registro), así que repetirla nunca consume cambios ni
 * deja derivar la ubicación.
 */
export function clasificarCambioUbicacion(params: {
  tieneUbicacionPrevia: boolean
  distanciaMetros: number
  registrosVentana: RegistroCambioUbicacion[]
}): ClasificacionCambio {
  const cambiosEnVentana = params.registrosVentana.filter((r) => r.tipo === "cambio").length
  const excepciones = params.registrosVentana.filter((r) => r.tipo === "excepcion_superadmin").length
  const permitidos = CAMBIOS_UBICACION_MAX + excepciones

  if (!params.tieneUbicacionPrevia) {
    return { tipo: "calibracion_inicial", distanciaMetros: null, alertas: [], cambiosEnVentana, permitidos }
  }
  if (!(params.distanciaMetros >= UBICACION_SIN_CAMBIO_METROS)) return { tipo: "sin_cambio" }

  const paso = Math.ceil(params.distanciaMetros)
  const correcciones = params.registrosVentana
    .filter((r) => r.tipo === "correccion")
    .reduce((s, r) => s + (r.distanciaMetros ?? 0), 0)
  const recorridoPrevio = params.registrosVentana
    .filter((r) => r.tipo === "correccion" || r.tipo === "cambio")
    .reduce((s, r) => s + (r.distanciaMetros ?? 0), 0)

  const esCorreccion = paso <= CORRECCION_MAX_METROS && correcciones + paso <= CORRECCION_MAX_METROS
  if (!esCorreccion && cambiosEnVentana >= permitidos) {
    return { tipo: "limite_alcanzado", cambiosEnVentana, permitidos }
  }

  const alertas: AlertaUbicacion[] = []
  if (paso >= ALERTA_DESPLAZAMIENTO_METROS) alertas.push("paso_2km")
  if (recorridoPrevio < ALERTA_DESPLAZAMIENTO_METROS && recorridoPrevio + paso >= ALERTA_DESPLAZAMIENTO_METROS) {
    alertas.push("acumulado_2km")
  }
  if (!esCorreccion && cambiosEnVentana + 1 === permitidos) alertas.push("ultimo_cambio")

  return {
    tipo: esCorreccion ? "correccion" : "cambio",
    distanciaMetros: paso,
    alertas,
    cambiosEnVentana: cambiosEnVentana + (esCorreccion ? 0 : 1),
    permitidos,
  }
}

export function inicioVentanaCambios(ahora: Date): Date {
  return new Date(ahora.getTime() - VENTANA_CAMBIOS_DIAS * DIA_MS)
}

// --- Días efectivos en OBSERVE (P3) -----------------------------------------
// A partir del historial de cambios de modo (orden cronológico), suma el tiempo
// pasado en OBSERVE hasta `ahora`.
export function diasEfectivosObserve(historial: Array<{ fecha: Date; hasta: ModoCobertura }>, ahora: Date): number {
  const ordenado = [...historial].sort((a, b) => a.fecha.getTime() - b.fecha.getTime())
  let total = 0
  for (let i = 0; i < ordenado.length; i++) {
    if (ordenado[i].hasta !== "OBSERVE") continue
    const desde = ordenado[i].fecha.getTime()
    const hasta = i + 1 < ordenado.length ? ordenado[i + 1].fecha.getTime() : ahora.getTime()
    total += Math.max(0, Math.min(hasta, ahora.getTime()) - desde)
  }
  return total / DIA_MS
}

export function motivoValido(motivo: unknown): motivo is string {
  return typeof motivo === "string" && motivo.trim().length >= MOTIVO_MIN && motivo.trim().length <= MOTIVO_MAX
}

// Redondeos de la métrica (nunca coordenadas).
export function redondearPrecision(precision: number | null): number | null {
  return precision == null || !Number.isFinite(precision) ? null : Math.round(precision / 10) * 10
}
export function redondearDistanciaBorde(distancia: number | null): number | null {
  return distancia == null || !Number.isFinite(distancia) ? null : Math.round(distancia / 50) * 50
}
