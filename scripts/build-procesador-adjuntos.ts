// T7-F19-C3-A1: empaqueta el hijo del procesador de adjuntos para la salida standalone (diseño §13.10).
// - Bun.build con target bun: @cantoo/pdf-lib entra con la condición "import" (variante ES), la misma que importan
//   las pruebas del observador. Se comprueba en el resultado: módulos es/ presentes y ningún cjs/.
// - sharp queda externo (binario nativo) y se copia junto al hijo, con sus dependencias y los paquetes @img de la
//   plataforma de la build. Se exige la versión exacta 0.35.6: la copia anidada de Next (0.34.5) nunca se usa.
// Uso: bun scripts/build-procesador-adjuntos.ts [directorio de salida]  (por defecto .next/standalone/procesador-adjuntos)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"

const RAIZ = resolve(import.meta.dir, "..")
const SALIDA = resolve(process.argv[2] ?? join(RAIZ, ".next", "standalone", "procesador-adjuntos"))
const SHARP_EXACTO = "0.35.6"

function fallar(mensaje: string): never {
  console.error(`[procesador-adjuntos] ${mensaje}`)
  process.exit(1)
}

export function comprobarVarianteEs(codigo: string): void {
  if (!codigo.includes("@cantoo/pdf-lib/es/")) fallar("el empaquetado no contiene la variante ES de @cantoo/pdf-lib")
  if (codigo.includes("@cantoo/pdf-lib/cjs/")) fallar("el empaquetado contiene la variante CJS de @cantoo/pdf-lib")
}

async function main(): Promise<void> {
  rmSync(SALIDA, { recursive: true, force: true })
  mkdirSync(SALIDA, { recursive: true })
  const r = await Bun.build({
    entrypoints: [join(RAIZ, "src", "lib", "adjuntos-chat", "procesador", "hijo.ts")],
    target: "bun",
    external: ["sharp"],
    outdir: SALIDA,
    naming: "hijo.js",
    minify: false,
  })
  if (!r.success) {
    for (const l of r.logs) console.error(l)
    fallar("Bun.build falló")
  }
  comprobarVarianteEs(readFileSync(join(SALIDA, "hijo.js"), "utf8"))

  const nm = join(RAIZ, "node_modules")
  const versionSharp = JSON.parse(readFileSync(join(nm, "sharp", "package.json"), "utf8")).version
  if (versionSharp !== SHARP_EXACTO) fallar(`sharp ${versionSharp}; se exige ${SHARP_EXACTO}`)
  const destino = join(SALIDA, "node_modules")
  const paquetes = ["sharp", "detect-libc", "semver", ...readdirSync(join(nm, "@img")).map((p) => `@img/${p}`)]
  for (const p of paquetes) {
    if (!existsSync(join(nm, p))) fallar(`falta ${p}`)
    cpSync(join(nm, p), join(destino, p), { recursive: true, dereference: true })
  }
  console.log(`[procesador-adjuntos] hijo empaquetado (pdf-lib ES) y sharp ${versionSharp} copiado: ${paquetes.join(", ")}`)
}

if (import.meta.main) await main()
