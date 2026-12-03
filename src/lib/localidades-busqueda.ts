// ============================================
// DeliGO — Búsqueda de localidades (T7-F18-B/C/D, selector «Explorando en»)
// ============================================
// Pura: sin red ni almacenamiento. El dataset reducido (`public/data/
// localidades-ar.json`, generado por scripts/localidades/actualizar-localidades.ts
// desde el archivo oficial del Servicio Georef, CC BY 4.0) se descarga una
// sola vez desde el propio sitio; nunca se consulta Georef en tiempo de
// ejecución. La localidad elegida sólo orienta la exploración: nunca autoriza
// un pedido ni reemplaza el GPS del checkout.

export const LOCALIDADES_DATASET_URL = "/data/localidades-ar.json"
export const LOCALIDADES_ATRIBUCION = "Localidades: Servicio Georef – argentina.gob.ar/georef (CC BY 4.0)"
export const LOCALIDADES_RESULTADOS_MAX = 20
export const LOCALIDADES_CONSULTA_MIN = 2

export interface DatasetLocalidades {
  v: 1
  provincias: string[]
  departamentos: Array<[string, number]>
  localidades: Array<[string, string, number, number, number]>
}

export interface Localidad {
  id: string
  nombre: string
  departamento: string
  provincia: string
  lat: number
  lng: number
  etiqueta: string
}

export function normalizarTexto(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, " ")
    .trim()
}

// Valida la forma del dataset descargado (defensa ante un archivo corrupto o
// cacheado de otra versión): ante cualquier inconsistencia devuelve null y la
// UI ofrece reintentar, nunca resultados parciales engañosos.
export function validarDatasetLocalidades(raw: unknown): DatasetLocalidades | null {
  if (typeof raw !== "object" || raw === null) return null
  const d = raw as Record<string, unknown>
  if (d.v !== 1 || !Array.isArray(d.provincias) || !Array.isArray(d.departamentos) || !Array.isArray(d.localidades)) return null
  const provincias = d.provincias as unknown[]
  if (!provincias.every((p) => typeof p === "string" && p.length > 0)) return null
  const departamentos = d.departamentos as unknown[]
  for (const dep of departamentos) {
    if (!Array.isArray(dep) || typeof dep[0] !== "string" || !Number.isInteger(dep[1]) || dep[1] < 0 || dep[1] >= provincias.length) return null
  }
  for (const loc of d.localidades as unknown[]) {
    if (
      !Array.isArray(loc) ||
      typeof loc[0] !== "string" ||
      typeof loc[1] !== "string" ||
      !Number.isInteger(loc[2]) ||
      loc[2] < 0 ||
      loc[2] >= departamentos.length ||
      typeof loc[3] !== "number" ||
      typeof loc[4] !== "number" ||
      !Number.isFinite(loc[3]) ||
      !Number.isFinite(loc[4]) ||
      loc[3] < -90 ||
      loc[3] > 90 ||
      loc[4] < -180 ||
      loc[4] > 180
    ) {
      return null
    }
  }
  return raw as DatasetLocalidades
}

interface Entrada {
  localidad: Localidad
  nombreNorm: string
  palabrasNombre: string[]
  palabrasTodas: string[]
}

export interface IndiceLocalidades {
  buscar(consulta: string, limite?: number): Localidad[]
  porId(id: string): Localidad | null
  cantidad: number
}

export function crearIndiceLocalidades(dataset: DatasetLocalidades): IndiceLocalidades {
  const entradas: Entrada[] = []
  const porId = new Map<string, Localidad>()
  for (const [id, nombre, depIdx, lat, lng] of dataset.localidades) {
    const [departamento, provIdx] = dataset.departamentos[depIdx]
    const provincia = dataset.provincias[provIdx]
    const localidad: Localidad = {
      id,
      nombre,
      departamento,
      provincia,
      lat,
      lng,
      etiqueta: `${nombre}, ${departamento}, ${provincia}`,
    }
    const nombreNorm = normalizarTexto(nombre)
    entradas.push({
      localidad,
      nombreNorm,
      palabrasNombre: nombreNorm.split(" "),
      palabrasTodas: normalizarTexto(`${nombre} ${departamento} ${provincia}`).split(" "),
    })
    porId.set(id, localidad)
  }

  function buscar(consulta: string, limite = LOCALIDADES_RESULTADOS_MAX): Localidad[] {
    const q = normalizarTexto(consulta)
    if (q.length < LOCALIDADES_CONSULTA_MIN) return []
    const tokens = q.split(" ")
    const max = Math.max(1, Math.min(limite, LOCALIDADES_RESULTADOS_MAX))
    const candidatos: Array<{ rango: number; entrada: Entrada }> = []
    for (const entrada of entradas) {
      // Todas las palabras de la consulta deben empezar alguna palabra de
      // «localidad departamento provincia» (o aparecer dentro del nombre).
      const coincide = tokens.every(
        (t) => entrada.palabrasTodas.some((p) => p.startsWith(t)) || entrada.nombreNorm.includes(t)
      )
      if (!coincide) continue
      let rango = 4
      if (entrada.nombreNorm === q) rango = 0
      else if (entrada.nombreNorm.startsWith(q)) rango = 1
      else if (entrada.palabrasNombre.some((p) => p.startsWith(tokens[0]))) rango = 2
      else if (entrada.nombreNorm.includes(tokens[0])) rango = 3
      candidatos.push({ rango, entrada })
    }
    candidatos.sort(
      (a, b) =>
        a.rango - b.rango ||
        a.entrada.nombreNorm.length - b.entrada.nombreNorm.length ||
        a.entrada.localidad.etiqueta.localeCompare(b.entrada.localidad.etiqueta, "es")
    )
    return candidatos.slice(0, max).map((c) => c.entrada.localidad)
  }

  return { buscar, porId: (id) => porId.get(id) ?? null, cantidad: entradas.length }
}
