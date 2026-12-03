// ============================================
// DeliGO — Actualización del dataset de localidades (T7-F18-B/C/D, §4)
// ============================================
// Genera `public/data/localidades-ar.json` (dataset reducido que usa el
// selector «Explorando en») y `public/data/localidades-ar.meta.json`
// (procedencia, licencia, atribución e integridad) a partir del archivo
// OFICIAL del Servicio de Normalización de Datos Geográficos de Argentina
// (Georef), publicado en el catálogo datos.gob.ar con licencia CC BY 4.0.
//
// La aplicación NUNCA consulta Georef en tiempo de ejecución: este script se
// corre a mano, con el archivo ya descargado, y el resultado se versiona.
//
// Uso (desde la raíz del repositorio):
//   1) Descargar el archivo oficial en un directorio vacío propio, p. ej.:
//        curl -sS -o <dir>/localidades.json https://infra.datos.gob.ar/georef/localidades.json
//   2) bun scripts/localidades/actualizar-localidades.ts <dir>/localidades.json [--version-fuente AAAA-MM-DD]
//
// Validaciones (cualquier falla aborta sin escribir nada):
// - estructura { cantidad, total, localidades[] } con cantidad = total = largo;
// - ids únicos; nombre, departamento y provincia presentes;
// - centroides finitos dentro del territorio continental e insular argentino
//   (lat −56..−21, lng −74..−53);
// - 24 provincias.
// Deduplicación: el archivo oficial repite algunas localidades como «Entidad»
// además de su «Localidad simple» o «Componente de localidad compuesta» (mismo
// nombre, departamento y provincia; centroides a ≤ ~2,3 km). Se conserva la
// que NO es «Entidad» (y, si hubiera más de una, la de id menor), para que el
// selector no muestre dos opciones indistinguibles.

import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const FUENTE_URL = "https://infra.datos.gob.ar/georef/localidades.json"
const CATALOGO_URL =
  "https://datos.gob.ar/dataset/servicio-de-normalizacion-de-direcciones-y-unidades-territoriales-de-argentina1"
const LICENCIA = "CC BY 4.0"
const LICENCIA_URL = "https://creativecommons.org/licenses/by/4.0/"
const ATRIBUCION = "Localidades: Servicio Georef – argentina.gob.ar/georef (datos.gob.ar, CC BY 4.0). Datos reducidos por DeliGO."
const PROVINCIAS_ESPERADAS = 24
const DECIMALES = 5 // ~1 m: suficiente para orientar la exploración

interface LocalidadGeoref {
  id: string
  nombre: string
  categoria: string
  provincia: { id: string; nombre: string }
  departamento: { id: string | null; nombre: string | null } | null
  centroide: { lat: number; lon: number }
}

function fallar(mensaje: string): never {
  console.error(`ERROR: ${mensaje}`)
  process.exit(1)
}

function redondear(valor: number): number {
  const f = 10 ** DECIMALES
  return Math.round(valor * f) / f
}

const args = process.argv.slice(2)
const entrada = args[0]
if (!entrada) fallar("Falta la ruta del archivo localidades.json descargado.")
const iVersion = args.indexOf("--version-fuente")
const versionFuente = iVersion >= 0 ? args[iVersion + 1] : null

const crudo = readFileSync(entrada)
const sha256Fuente = createHash("sha256").update(crudo).digest("hex")
const datos = JSON.parse(crudo.toString("utf8")) as { cantidad?: unknown; total?: unknown; localidades?: unknown }
if (!Array.isArray(datos.localidades)) fallar("Estructura inesperada: falta `localidades`.")
const localidades = datos.localidades as LocalidadGeoref[]
if (datos.cantidad !== localidades.length || datos.total !== localidades.length) {
  fallar(`Cantidades inconsistentes: cantidad=${String(datos.cantidad)} total=${String(datos.total)} largo=${localidades.length}`)
}

const ids = new Set<string>()
for (const l of localidades) {
  if (typeof l.id !== "string" || ids.has(l.id)) fallar(`id ausente o duplicado: ${String(l.id)}`)
  ids.add(l.id)
  if (typeof l.nombre !== "string" || !l.nombre.trim()) fallar(`Localidad ${l.id} sin nombre`)
  if (!l.provincia?.nombre || !l.provincia.id) fallar(`Localidad ${l.id} sin provincia`)
  if (!l.departamento?.nombre) fallar(`Localidad ${l.id} sin departamento`)
  const { lat, lon } = l.centroide ?? {}
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    fallar(`Localidad ${l.id} con centroide inválido`)
  }
  if (lat < -56 || lat > -21 || lon < -74 || lon > -53) fallar(`Localidad ${l.id} fuera del territorio esperado`)
}

const provincias = [...new Set(localidades.map((l) => l.provincia.nombre))].sort((a, b) => a.localeCompare(b, "es"))
if (provincias.length !== PROVINCIAS_ESPERADAS) fallar(`Se esperaban ${PROVINCIAS_ESPERADAS} provincias y hay ${provincias.length}`)

// Deduplicación por (nombre normalizado, departamento, provincia).
const grupos = new Map<string, LocalidadGeoref[]>()
for (const l of localidades) {
  const clave = `${l.nombre.trim().toLowerCase()}|${l.departamento?.nombre}|${l.provincia.nombre}`
  const grupo = grupos.get(clave)
  if (grupo) grupo.push(l)
  else grupos.set(clave, [l])
}
const elegidas: LocalidadGeoref[] = []
let descartadas = 0
for (const grupo of grupos.values()) {
  const ordenadas = [...grupo].sort((a, b) => {
    const ea = a.categoria === "Entidad" ? 1 : 0
    const eb = b.categoria === "Entidad" ? 1 : 0
    return ea - eb || a.id.localeCompare(b.id)
  })
  elegidas.push(ordenadas[0])
  descartadas += ordenadas.length - 1
}

// Formato compacto: tablas de provincias y departamentos + filas
// [id, nombre, índiceDepartamento, lat, lng]. Orden estable por provincia,
// departamento y nombre.
const departamentosClave = new Map<string, number>()
const departamentos: Array<[string, number]> = []
elegidas.sort(
  (a, b) =>
    a.provincia.nombre.localeCompare(b.provincia.nombre, "es") ||
    (a.departamento?.nombre ?? "").localeCompare(b.departamento?.nombre ?? "", "es") ||
    a.nombre.localeCompare(b.nombre, "es") ||
    a.id.localeCompare(b.id)
)
const filas: Array<[string, string, number, number, number]> = []
for (const l of elegidas) {
  const provinciaIdx = provincias.indexOf(l.provincia.nombre)
  const claveDepto = `${provinciaIdx}|${l.departamento?.nombre}`
  let deptoIdx = departamentosClave.get(claveDepto)
  if (deptoIdx === undefined) {
    deptoIdx = departamentos.length
    departamentos.push([l.departamento?.nombre ?? "", provinciaIdx])
    departamentosClave.set(claveDepto, deptoIdx)
  }
  filas.push([l.id, l.nombre.trim(), deptoIdx, redondear(l.centroide.lat), redondear(l.centroide.lon)])
}

const salida = JSON.stringify({ v: 1, provincias, departamentos, localidades: filas })
const sha256Salida = createHash("sha256").update(salida).digest("hex")
const raiz = process.cwd()
const destino = path.join(raiz, "public", "data", "localidades-ar.json")
const destinoMeta = path.join(raiz, "public", "data", "localidades-ar.meta.json")

const meta = {
  fuente: "Servicio de Normalización de Datos Geográficos de Argentina (Georef) — Localidades (JSON)",
  organismo: "Jefatura de Gabinete de Ministros (datos.gob.ar)",
  url: FUENTE_URL,
  catalogo: CATALOGO_URL,
  versionFuente,
  licencia: LICENCIA,
  licenciaUrl: LICENCIA_URL,
  atribucion: ATRIBUCION,
  sha256Fuente,
  bytesFuente: crudo.length,
  cantidadFuente: localidades.length,
  cantidadPublicada: filas.length,
  duplicadosDescartados: descartadas,
  provincias: provincias.length,
  departamentos: departamentos.length,
  decimales: DECIMALES,
  formato: "{ v, provincias: string[], departamentos: [nombre, índiceProvincia][], localidades: [id, nombre, índiceDepartamento, lat, lng][] }",
  sha256Publicado: sha256Salida,
  bytesPublicado: Buffer.byteLength(salida),
  generado: new Date().toISOString().slice(0, 10),
}

writeFileSync(destino, salida)
writeFileSync(destinoMeta, `${JSON.stringify(meta, null, 2)}\n`)
console.log(
  JSON.stringify({ cantidadFuente: meta.cantidadFuente, cantidadPublicada: meta.cantidadPublicada, descartadas, bytes: meta.bytesPublicado })
)
