// T7-F18-B/C/D — búsqueda de localidades y dataset versionado (Georef, CC BY 4.0).
// Puro: lee los archivos de `public/data` del repositorio, sin red.
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  crearIndiceLocalidades,
  normalizarTexto,
  validarDatasetLocalidades,
  LOCALIDADES_RESULTADOS_MAX,
  type DatasetLocalidades,
} from "./localidades-busqueda"

const raiz = path.resolve(import.meta.dir, "..", "..")
const crudo = readFileSync(path.join(raiz, "public", "data", "localidades-ar.json"), "utf8")
const meta = JSON.parse(readFileSync(path.join(raiz, "public", "data", "localidades-ar.meta.json"), "utf8")) as Record<string, unknown>
const dataset = validarDatasetLocalidades(JSON.parse(crudo)) as DatasetLocalidades
const indice = crearIndiceLocalidades(dataset)

describe("dataset de localidades versionado", () => {
  test("es válido y coincide con su metadata (integridad, procedencia, licencia)", () => {
    expect(dataset).not.toBeNull()
    expect(createHash("sha256").update(crudo).digest("hex")).toBe(meta.sha256Publicado as string)
    expect(Buffer.byteLength(crudo)).toBe(meta.bytesPublicado as number)
    expect(dataset.localidades.length).toBe(meta.cantidadPublicada as number)
    expect(dataset.provincias.length).toBe(24)
    expect(meta.licencia).toBe("CC BY 4.0")
    expect(meta.url).toBe("https://infra.datos.gob.ar/georef/localidades.json")
    expect(String(meta.atribucion)).toContain("Servicio Georef")
    expect(indice.cantidad).toBe(dataset.localidades.length)
  })

  test("ids únicos y coordenadas dentro del territorio argentino", () => {
    const ids = new Set(dataset.localidades.map((l) => l[0]))
    expect(ids.size).toBe(dataset.localidades.length)
    for (const [, , , lat, lng] of dataset.localidades) {
      expect(lat).toBeGreaterThanOrEqual(-56)
      expect(lat).toBeLessThanOrEqual(-21)
      expect(lng).toBeGreaterThanOrEqual(-74)
      expect(lng).toBeLessThanOrEqual(-53)
    }
  })

  test("sin dos opciones indistinguibles (nombre + departamento + provincia)", () => {
    const claves = new Set<string>()
    for (const [, nombre, dep] of dataset.localidades) {
      const clave = `${normalizarTexto(nombre)}|${dep}`
      expect(claves.has(clave)).toBe(false)
      claves.add(clave)
    }
  })
})

describe("validarDatasetLocalidades", () => {
  test("rechaza formas inválidas", () => {
    expect(validarDatasetLocalidades(null)).toBeNull()
    expect(validarDatasetLocalidades({ v: 2, provincias: [], departamentos: [], localidades: [] })).toBeNull()
    expect(validarDatasetLocalidades({ v: 1, provincias: ["A"], departamentos: [["D", 3]], localidades: [] })).toBeNull()
    expect(
      validarDatasetLocalidades({ v: 1, provincias: ["A"], departamentos: [["D", 0]], localidades: [["1", "X", 0, Number.NaN, 0]] })
    ).toBeNull()
    expect(
      validarDatasetLocalidades({ v: 1, provincias: ["A"], departamentos: [["D", 0]], localidades: [["1", "X", 1, -30, -60]] })
    ).toBeNull()
    expect(
      validarDatasetLocalidades({ v: 1, provincias: ["A"], departamentos: [["D", 0]], localidades: [["1", "X", 0, -30, -60]] })
    ).not.toBeNull()
  })
})

describe("búsqueda", () => {
  test("normaliza acentos, mayúsculas y signos", () => {
    expect(normalizarTexto("  Río   Cuarto ")).toBe("rio cuarto")
    expect(normalizarTexto("San Martín de los Andes")).toBe("san martin de los andes")
  })

  test("consulta corta no devuelve nada; nunca más de 20 resultados", () => {
    expect(indice.buscar("a")).toEqual([])
    expect(indice.buscar("san").length).toBe(LOCALIDADES_RESULTADOS_MAX)
    expect(indice.buscar("san", 500).length).toBe(LOCALIDADES_RESULTADOS_MAX)
  })

  test("coincidencia exacta primero, sin acentos, con etiqueta completa", () => {
    const r = indice.buscar("cordoba")
    expect(r.length).toBeGreaterThan(0)
    expect(normalizarTexto(r[0].nombre)).toBe("cordoba")
    expect(r[0].etiqueta).toBe(`${r[0].nombre}, ${r[0].departamento}, ${r[0].provincia}`)
  })

  test("prefijo y palabras de departamento/provincia acotan", () => {
    const r = indice.buscar("rosario santa fe")
    expect(r.length).toBeGreaterThan(0)
    expect(normalizarTexto(r[0].nombre)).toBe("rosario")
    expect(r[0].provincia).toBe("Santa Fe")
    const sub = indice.buscar("plata")
    expect(sub.some((l) => normalizarTexto(l.nombre) === "mar del plata")).toBe(true)
  })

  test("porId devuelve la misma localidad o null", () => {
    const [primera] = indice.buscar("mendoza")
    expect(indice.porId(primera.id)).toEqual(primera)
    expect(indice.porId("no-existe")).toBeNull()
  })
})
