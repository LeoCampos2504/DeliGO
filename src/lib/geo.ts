// ============================================
// DeliGO — Primitivas geográficas compartidas (T7-F18-A)
// ============================================
// Única fuente de verdad de la geometría de DeliGO: punto en polígono
// (zonas de delivery y, desde T7-F18-B, cobertura comercial), distancia
// haversine (geocerca de mesa) y validación de coordenadas y polígonos.
//
// Sin política comercial: este módulo no sabe de precios, modos de delivery,
// radios de mesa ni coberturas. Funciones puras, sin dependencias externas,
// sin base de datos, sin red. Antes de T7-F18-A existían tres copias
// idénticas de `pointInPolygon` (delivery-coverage, delivery-zonas y
// pedidos); las tres pasan a usar ésta, con el mismo resultado.

export interface GeoPoint {
  lat: number
  lng: number
}

// Rango geográfico válido. `Number.isFinite` no convierte: un string, null o
// undefined nunca es una coordenada válida.
export function isFiniteCoordinate(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false
  if (lat < -90 || lat > 90) return false
  if (lng < -180 || lng > 180) return false
  return true
}

/**
 * Punto en polígono por ray-casting en el plano lat/lng — algoritmo
 * histórico de DeliGO, sin cambios (compatibilidad con todas las zonas
 * guardadas). El rayo parte del punto en sentido de latitud creciente.
 *
 * Comportamiento en el borde (determinista, sin tolerancia):
 * - un lado cuenta si sus extremos quedan a distinto lado de la longitud del
 *   punto con la regla semiabierta `lng_vértice > lng_punto` (un vértice con
 *   la misma longitud que el punto se considera "debajo");
 * - el cruce cuenta sólo si la latitud del punto es ESTRICTAMENTE menor que
 *   la del lado en esa longitud.
 * Consecuencia: un punto exactamente sobre el borde o sobre un vértice puede
 * resultar dentro o fuera según la orientación del lado (en un rectángulo
 * alineado, los bordes de latitud mínima y longitud mínima quedan dentro y
 * los de latitud máxima y longitud máxima, fuera). Es el comportamiento que
 * ya tenían las tres copias; queda fijado por pruebas.
 *
 * No valida la entrada: el llamador decide qué hacer con polígonos de menos
 * de 3 vértices o coordenadas malformadas (ver `validarPoligono`).
 */
export function pointInPolygon(lat: number, lng: number, polygon: GeoPoint[]): boolean {
  let inside = false
  const n = polygon.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].lat
    const yi = polygon[i].lng
    const xj = polygon[j].lat
    const yj = polygon[j].lng
    const intersect = yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

// Distancia entre dos puntos sobre la superficie terrestre (metros), esfera
// de 6 371 000 m. Movida sin cambios desde `mesa-geofence.ts` (que la
// re-exporta con el mismo nombre).
export function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const EARTH_RADIUS_METERS = 6371000
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180

  const dLat = toRadians(lat2 - lat1)
  const dLng = toRadians(lng2 - lng1)

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))

  return EARTH_RADIUS_METERS * c
}

// ============================================
// Validación de polígonos (T7-F18-A, F-T7-20)
// ============================================

export type MotivoPoligonoInvalido =
  | "no_es_lista"
  | "vertices_insuficientes"
  | "demasiados_vertices"
  | "coordenada_invalida"
  | "degenerado"
  | "autointersectado"

export type ResultadoPoligono = { ok: true } | { ok: false; motivo: MotivoPoligonoInvalido }

// Área mínima (m²) para no considerar degenerado un polígono: descarta
// polígonos colineales o reducidos a un punto, no zonas reales.
const AREA_MINIMA_M2 = 1

function esPuntoValido(value: unknown): value is GeoPoint {
  if (typeof value !== "object" || value === null) return false
  const { lat, lng } = value as Record<string, unknown>
  return typeof lat === "number" && typeof lng === "number" && isFiniteCoordinate(lat, lng)
}

// Proyección local equirectangular en metros alrededor del primer vértice —
// error despreciable a la escala de una ciudad o de decenas de kilómetros.
function proyectar(puntos: GeoPoint[]): Array<[number, number]> {
  const R = 6371000
  const lat0 = puntos[0].lat
  const lng0 = puntos[0].lng
  const k = Math.cos((lat0 * Math.PI) / 180)
  return puntos.map((p) => [((p.lng - lng0) * Math.PI * R * k) / 180, ((p.lat - lat0) * Math.PI * R) / 180])
}

function orientacion(a: [number, number], b: [number, number], c: [number, number]): number {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  return v > 0 ? 1 : v < 0 ? -1 : 0
}

function enSegmento(a: [number, number], b: [number, number], p: [number, number]): boolean {
  return (
    Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
  )
}

// ¿Se tocan o cruzan los segmentos ab y cd (incluye toque y superposición)?
function segmentosSeTocan(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const o1 = orientacion(a, b, c)
  const o2 = orientacion(a, b, d)
  const o3 = orientacion(c, d, a)
  const o4 = orientacion(c, d, b)
  if (o1 !== o2 && o3 !== o4) return true
  if (o1 === 0 && enSegmento(a, b, c)) return true
  if (o2 === 0 && enSegmento(a, b, d)) return true
  if (o3 === 0 && enSegmento(c, d, a)) return true
  if (o4 === 0 && enSegmento(c, d, b)) return true
  return false
}

/**
 * Valida la geometría de un polígono `{lat,lng}[]`:
 * - lista de 3..maxVertices puntos con lat/lng numéricos, finitos y en rango;
 * - se toleran vértices consecutivos repetidos y un último vértice igual al
 *   primero (no cambian la figura: suelen salir de un doble clic o de cerrar
 *   el polígono a mano); el resto de la validación usa la figura sin ellos;
 * - al menos 3 vértices distintos y no todos sobre una misma recta
 *   (degenerado);
 * - polígono simple: ningún par de lados no consecutivos se toca y ningún par
 *   de lados consecutivos se superpone (sin "ida y vuelta");
 * - área de al menos 1 m² (degenerado si es menor).
 * No modifica los puntos: valida lo que se guardará tal cual.
 */
export function validarPoligono(puntos: unknown, opciones: { maxVertices: number }): ResultadoPoligono {
  if (!Array.isArray(puntos)) return { ok: false, motivo: "no_es_lista" }
  if (puntos.length > opciones.maxVertices) return { ok: false, motivo: "demasiados_vertices" }
  if (puntos.length < 3) return { ok: false, motivo: "vertices_insuficientes" }
  if (!puntos.every(esPuntoValido)) return { ok: false, motivo: "coordenada_invalida" }

  const anillo: GeoPoint[] = []
  for (const p of puntos as GeoPoint[]) {
    const ultimo = anillo[anillo.length - 1]
    if (!ultimo || ultimo.lat !== p.lat || ultimo.lng !== p.lng) anillo.push(p)
  }
  while (anillo.length > 1 && anillo[0].lat === anillo[anillo.length - 1].lat && anillo[0].lng === anillo[anillo.length - 1].lng) {
    anillo.pop()
  }
  if (anillo.length < 3) return { ok: false, motivo: "degenerado" }

  const xy = proyectar(anillo)
  const n = xy.length
  // Todos los vértices sobre una misma recta: no forma un área.
  if (xy.every((p) => orientacion(xy[0], xy[1], p) === 0)) return { ok: false, motivo: "degenerado" }

  for (let i = 0; i < n; i++) {
    const a = xy[i]
    const b = xy[(i + 1) % n]
    for (let j = i + 1; j < n; j++) {
      const c = xy[j]
      const d = xy[(j + 1) % n]
      const consecutivos = j === i + 1 || (i === 0 && j === n - 1)
      if (consecutivos) {
        // Comparten un vértice; sólo es inválido si además se superponen.
        const comun = j === i + 1 ? b : a
        const otroI = j === i + 1 ? a : b
        const otroJ = j === i + 1 ? d : c
        if (orientacion(comun, otroI, otroJ) === 0 && (enSegmento(comun, otroI, otroJ) || enSegmento(comun, otroJ, otroI))) {
          return { ok: false, motivo: "autointersectado" }
        }
        continue
      }
      if (segmentosSeTocan(a, b, c, d)) return { ok: false, motivo: "autointersectado" }
    }
  }

  // Polígono simple: su área (fórmula del área de Gauss) debe ser apreciable.
  let doble = 0
  for (let i = 0; i < n; i++) {
    const [x1, y1] = xy[i]
    const [x2, y2] = xy[(i + 1) % n]
    doble += x1 * y2 - x2 * y1
  }
  if (Math.abs(doble) / 2 < AREA_MINIMA_M2) return { ok: false, motivo: "degenerado" }
  return { ok: true }
}

// ============================================
// Primitivas de cobertura comercial (T7-F18-B/C/D)
// ============================================
// Siguen sin política: no conocen radios, límites ni modos. La política
// (10 km, 20 km, 32 vértices, borde incluido con 1 m de tolerancia) vive en
// `cobertura-comercial.ts`.

const RADIO_TIERRA_METROS = 6371000
const aRadianes = (grados: number) => (grados * Math.PI) / 180
const aGrados = (radianes: number) => (radianes * 180) / Math.PI

// Punto de destino sobre la esfera (misma esfera que `haversineDistanceMeters`)
// partiendo de `origen`, recorriendo `distanciaMetros` con rumbo inicial
// `rumboGrados` (0 = norte, 90 = este).
export function puntoDestino(origen: GeoPoint, distanciaMetros: number, rumboGrados: number): GeoPoint {
  const d = distanciaMetros / RADIO_TIERRA_METROS
  const rumbo = aRadianes(rumboGrados)
  const lat1 = aRadianes(origen.lat)
  const lng1 = aRadianes(origen.lng)
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(rumbo))
  const lng2 = lng1 + Math.atan2(Math.sin(rumbo) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2))
  return { lat: aGrados(lat2), lng: aGrados(lng2) }
}

/**
 * Polígono regular de `vertices` lados INSCRIPTO en el círculo geodésico de
 * `radioMetros` alrededor de `centro`: cada vértice está exactamente sobre el
 * círculo, así que ningún punto del polígono supera el radio. Vértices en
 * orden de rumbo creciente, sin repetir el primero al final.
 */
export function generarPoligonoCircular(centro: GeoPoint, radioMetros: number, vertices: number): GeoPoint[] {
  const puntos: GeoPoint[] = []
  for (let i = 0; i < vertices; i++) {
    puntos.push(puntoDestino(centro, radioMetros, (360 * i) / vertices))
  }
  return puntos
}

// Redondea cada vértice a 6 decimales (≈ 0,11 m) y descarta vértices
// consecutivos repetidos y el cierre repetido que el redondeo pudiera dejar.
// Es la forma exacta en que se guarda y se valida un polígono de cobertura.
export function normalizarPoligono(puntos: GeoPoint[]): GeoPoint[] {
  const redondear = (v: number) => Math.round(v * 1e6) / 1e6
  const anillo: GeoPoint[] = []
  for (const p of puntos) {
    const q = { lat: redondear(p.lat), lng: redondear(p.lng) }
    const ultimo = anillo[anillo.length - 1]
    if (!ultimo || ultimo.lat !== q.lat || ultimo.lng !== q.lng) anillo.push(q)
  }
  while (
    anillo.length > 1 &&
    anillo[0].lat === anillo[anillo.length - 1].lat &&
    anillo[0].lng === anillo[anillo.length - 1].lng
  ) {
    anillo.pop()
  }
  return anillo
}

// Distancia (m) del punto al borde del polígono: mínima distancia a sus lados,
// en una proyección local equirectangular CENTRADA EN EL PUNTO (error
// despreciable a escala de decenas de kilómetros). No dice si está dentro o
// fuera: eso lo decide `pointInPolygon`.
export function distanciaAlBordeMetros(punto: GeoPoint, poligono: GeoPoint[]): number {
  const n = poligono.length
  if (n === 0) return Infinity
  const k = Math.cos(aRadianes(punto.lat))
  const xy = poligono.map((p) => [
    aRadianes(p.lng - punto.lng) * RADIO_TIERRA_METROS * k,
    aRadianes(p.lat - punto.lat) * RADIO_TIERRA_METROS,
  ])
  let minimo = Infinity
  for (let i = 0; i < n; i++) {
    const [ax, ay] = xy[i]
    const [bx, by] = xy[(i + 1) % n]
    const dx = bx - ax
    const dy = by - ay
    const largo2 = dx * dx + dy * dy
    // Proyección del origen (el punto) sobre el segmento ab, acotada a [0,1].
    const t = largo2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / largo2))
    const px = ax + t * dx
    const py = ay + t * dy
    minimo = Math.min(minimo, Math.hypot(px, py))
  }
  return minimo
}

// Mayor distancia haversine (m) entre `centro` y un vértice del polígono. Como
// la distancia al centro es convexa a esta escala, el punto del polígono más
// alejado del centro es siempre un vértice.
export function distanciaMaximaAVertice(centro: GeoPoint, poligono: GeoPoint[]): number {
  let maximo = 0
  for (const p of poligono) {
    maximo = Math.max(maximo, haversineDistanceMeters(centro.lat, centro.lng, p.lat, p.lng))
  }
  return maximo
}
