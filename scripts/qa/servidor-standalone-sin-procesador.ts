// T7-F19-C3-A1: el servidor desplegable (salida standalone) no carga el procesamiento de adjuntos.
// Regresión del 500 en TESTING (2026-12-14, acec15e6): la ruta de subida importaba sharp a través de procesar.ts y
// Turbopack la dejó como módulo externo («Failed to load external module sharp-<hash>», libvips ausente en el padre).
// sharp, @img/* y @cantoo/pdf-lib sólo viven en el hijo (procesador-adjuntos/). Ejecutar desde la raíz, después de
// la build: bun --no-env-file scripts/qa/servidor-standalone-sin-procesador.ts [directorio standalone]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"

/** Referencias a los paquetes del procesador en código de servidor: externos de Turbopack (con o sin hash) y módulos empaquetados. */
const PROHIBIDAS = [
  /["'`](?:sharp|@img\/[\w.-]+|@cantoo\/pdf-lib)(?:-[0-9a-f]{8,})?(?:\/[^"'`]*)?["'`]/g,
  /node_modules[\\/]+(?:\.[\w.-]+[\\/]+[^"'`\s]*?[\\/]+node_modules[\\/]+)?(?:sharp|@img|@cantoo[\\/]+pdf-lib)[\\/]/g,
]
const NOMBRES_PROHIBIDOS = /^(?:sharp|@img|@cantoo)(?:$|[-@/])/

export function referenciasProhibidas(texto: string): string[] {
  const halladas = new Set<string>()
  for (const re of PROHIBIDAS) for (const m of texto.matchAll(re)) halladas.add(m[0])
  return [...halladas]
}

export function nombreProhibido(nombre: string): boolean {
  return NOMBRES_PROHIBIDOS.test(nombre)
}

function archivos(dir: string, filtro: (n: string) => boolean, acc: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    const s = statSync(p)
    if (s.isDirectory()) archivos(p, filtro, acc)
    else if (filtro(n)) acc.push(p)
  }
  return acc
}

function fallar(mensaje: string): never {
  console.error(`[servidor-sin-procesador] FALLA: ${mensaje}`)
  process.exit(1)
}

function main(): void {
  const standalone = resolve(process.argv[2] ?? join(".next", "standalone"))
  const servidor = join(standalone, ".next", "server")
  if (!existsSync(servidor)) fallar(`no existe ${servidor}`)
  const ruta = join(servidor, "app", "api", "chat", "mensajes", "[pedidoId]", "adjunto", "route.js")
  if (!existsSync(ruta)) fallar("falta la ruta compilada de subida del chat")

  const js = archivos(servidor, (n) => n.endsWith(".js"))
  const hallazgos: string[] = []
  let control = 0
  for (const f of js) {
    const t = readFileSync(f, "utf8")
    // Control positivo: el código de la subida está entre los archivos revisados (el texto sobrevive a la minificación).
    if (t.includes("ADJUNTO_LIMITE_PEDIDO")) control++
    for (const r of referenciasProhibidas(t)) hallazgos.push(`${relative(standalone, f)}: ${r}`)
  }
  if (control === 0) fallar("el código de la subida no aparece en los archivos revisados (revisión vacía)")

  // Alias de externos de Turbopack (.next/node_modules/<paquete>-<hash>) copiados a la salida.
  const alias = join(standalone, ".next", "node_modules")
  const nombres = existsSync(alias) ? readdirSync(alias).flatMap((n) => (n.startsWith("@") ? readdirSync(join(alias, n)).map((s) => `${n}/${s}`) : [n])) : []
  for (const n of nombres) if (nombreProhibido(n)) hallazgos.push(`.next/node_modules: ${n}`)

  if (hallazgos.length > 0) fallar(`el servidor referencia el procesamiento de adjuntos:\n  ${hallazgos.join("\n  ")}`)
  console.log(`[servidor-sin-procesador] PASS: ${js.length} archivos JS del servidor sin sharp/@img/@cantoo/pdf-lib; ` +
    `código de la subida presente en ${control}; alias externos revisados: ${nombres.length}`)
}

if (import.meta.main) main()
