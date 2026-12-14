// T7-F19-C3-A1: frontera padre/hijo. El servidor (todo src/app y su grafo de importaciones de valor) nunca alcanza
// sharp, @img/*, @cantoo/pdf-lib ni los módulos del hijo que los cargan. Regresión del 500 de TESTING (2026-12-14):
// pool.ts y subida.ts importaban detectarTipo/sha256Hex desde procesar.ts, que importa imagen.ts (sharp) y pdf.ts.
// También fija el detector de la comprobación del artefacto (scripts/qa/servidor-standalone-sin-procesador.ts).
import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { nombreProhibido, referenciasProhibidas } from "../../../../scripts/qa/servidor-standalone-sin-procesador"

const RAIZ = resolve(import.meta.dir, "..", "..", "..", "..")
const SRC = join(RAIZ, "src")
const PROCESADOR = join(SRC, "lib", "adjuntos-chat", "procesador")
const MODULOS_HIJO = ["imagen.ts", "pdf.ts", "precontrol.ts", "procesar.ts", "hijo.ts"].map((n) => join(PROCESADOR, n))
const PAQUETE_PROHIBIDO = /^(?:sharp|@img\/|@cantoo\/pdf-lib)(?:$|\/)/

// Importaciones de valor: `import type` y `export type` no llegan al JavaScript; `import { type A, b }` cuenta (conservador).
const ESTATICAS = /(?:^|\n)[ \t]*(?:import|export)\s+(type\s+)?[\w*{}\s,$]*?\s*from\s*["']([^"']+)["']/g
const EFECTO = /(?:^|\n)[ \t]*import\s+["']([^"']+)["']/g
const DINAMICAS = /import\(\s*((?:\/\*[\s\S]*?\*\/\s*)*)["']([^"']+)["']\s*\)/g

function especificadores(codigo: string): string[] {
  const r: string[] = []
  for (const m of codigo.matchAll(ESTATICAS)) if (!m[1]) r.push(m[2])
  for (const m of codigo.matchAll(EFECTO)) r.push(m[1])
  for (const m of codigo.matchAll(DINAMICAS)) if (!/turbopackIgnore:\s*true/.test(m[1])) r.push(m[2])
  return r
}

function resolverArchivo(base: string): string | null {
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(c) && statSync(c).isFile()) return c
  }
  return null
}

/** Recorre el grafo desde las entradas; devuelve los archivos y paquetes prohibidos alcanzados, con el camino. */
function alcanzaProhibidos(entradas: string[], modulosProhibidos: string[] = MODULOS_HIJO): string[] {
  const visto = new Map<string, string | null>()
  const pila = entradas.map((e) => ({ archivo: e, desde: null as string | null }))
  const hallazgos: string[] = []
  const camino = (a: string | null): string => {
    const partes: string[] = []
    for (let x = a; x; x = visto.get(x) ?? null) partes.unshift(relative(RAIZ, x))
    return partes.join(" -> ")
  }
  while (pila.length) {
    const { archivo, desde } = pila.pop()!
    if (visto.has(archivo)) continue
    visto.set(archivo, desde)
    if (modulosProhibidos.includes(archivo)) { hallazgos.push(camino(archivo)); continue }
    for (const e of especificadores(readFileSync(archivo, "utf8"))) {
      if (e.startsWith("@/") || e.startsWith(".")) {
        const r = resolverArchivo(e.startsWith("@/") ? join(SRC, e.slice(2)) : resolve(dirname(archivo), e))
        if (r) pila.push({ archivo: r, desde: archivo })
      } else if (PAQUETE_PROHIBIDO.test(e)) {
        hallazgos.push(`${camino(archivo)} -> ${e}`)
      }
    }
  }
  return hallazgos
}

function entradasServidor(dir = join(SRC, "app"), acc: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) entradasServidor(p, acc)
    else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n)) acc.push(p)
  }
  return acc
}

describe("frontera padre/hijo del procesador de adjuntos", () => {
  test("ninguna entrada de src/app alcanza sharp, @cantoo/pdf-lib ni los módulos del hijo", () => {
    const entradas = [...entradasServidor(), ...["middleware.ts", "instrumentation.ts"].map((n) => join(SRC, n)).filter(existsSync)]
    expect(entradas.length).toBeGreaterThan(50)
    expect(alcanzaProhibidos(entradas)).toEqual([])
  })

  test("las rutas de subida y el pool usan ./tipo y siguen siendo alcanzables (el recorrido no es vacío)", () => {
    const subida = readFileSync(join(SRC, "lib", "adjuntos-chat", "subida.ts"), "utf8")
    const pool = readFileSync(join(PROCESADOR, "pool.ts"), "utf8")
    expect(especificadores(subida)).toContain("./procesador/tipo")
    expect(especificadores(pool)).toContain("./tipo")
    expect(especificadores(subida)).not.toContain("./procesador/procesar")
    expect(especificadores(pool)).not.toContain("./procesar")
    expect(readFileSync(join(PROCESADOR, "tipo.ts"), "utf8")).not.toMatch(/from\s+["'](?:sharp|@cantoo|\.\/(?:imagen|pdf|precontrol|procesar))/)
  })

  test("control positivo: el recorrido detecta la importación anterior al arreglo y los paquetes del hijo", () => {
    const dir = mkdtempSync(join(tmpdir(), "frontera-c3-"))
    try {
      const viejo = join(dir, "ruta-anterior.ts")
      writeFileSync(viejo, 'import { detectarTipo, sha256Hex, type ResultadoProcesado } from "@/lib/adjuntos-chat/procesador/procesar"\n')
      expect(alcanzaProhibidos([viejo]).join("\n")).toContain("procesar.ts")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    const desdeHijo = alcanzaProhibidos([join(PROCESADOR, "hijo.ts")], []).join("\n")
    expect(desdeHijo).toContain("-> sharp")
    expect(desdeHijo).toContain("-> @cantoo/pdf-lib")
    expect(especificadores('import type { X } from "./procesar"')).toEqual([])
    expect(especificadores('const f = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ "bun:ffi")')).toEqual([])
    expect(especificadores('import sharp from "sharp"')).toEqual(["sharp"])
  })

  test("detector del artefacto: externo de Turbopack con hash (el del incidente), empaquetado y alias", () => {
    expect(referenciasProhibidas('return e.y("sharp-20c6a5da84e2135f")')).toEqual(['"sharp-20c6a5da84e2135f"'])
    expect(referenciasProhibidas('r("sharp")')).toEqual(['"sharp"'])
    expect(referenciasProhibidas('"[project]/node_modules/@cantoo/pdf-lib/es/index.js [app-route] (ecmascript)"').length).toBeGreaterThan(0)
    expect(referenciasProhibidas('"[project]/node_modules/.bun/sharp@0.35.6/node_modules/sharp/lib/index.js"').length).toBeGreaterThan(0)
    expect(referenciasProhibidas('x("@img/sharp-linux-x64/sharp.node")').length).toBeGreaterThan(0)
    expect(referenciasProhibidas('const a = "sharpen"; e.y("@prisma/client-1234567890abcdef"); "ADJUNTO_LIMITE_PEDIDO"')).toEqual([])
    expect(nombreProhibido("sharp-20c6a5da84e2135f")).toBe(true)
    expect(nombreProhibido("@img/sharp-libvips-linux-x64")).toBe(true)
    expect(nombreProhibido("@prisma/client-1234567890abcdef")).toBe(false)
    expect(nombreProhibido("sharpness")).toBe(false)
  })
})
