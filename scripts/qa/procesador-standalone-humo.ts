// T7-F19-C3-A1: humo del procesador en la salida standalone (CI, después de la build). Ejecutar con cwd en
// .next/standalone: el pool debe resolver el hijo empaquetado (procesador-adjuntos/hijo.js), no la fuente.
// Sin datos reales: la imagen y el PDF se generan aquí.
import { join } from "node:path"
import sharp from "sharp"
import { PDFDocument } from "@cantoo/pdf-lib"
import { PoolProcesador, resolverRutaHijo } from "../../src/lib/adjuntos-chat/procesador/pool"

const ruta = resolverRutaHijo()
if (ruta !== join(process.cwd(), "procesador-adjuntos", "hijo.js")) {
  console.error(`[humo] el pool no resolvió el hijo empaquetado: ${ruta}`)
  process.exit(1)
}
const pool = new PoolProcesador()
const jpeg = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#2a6" } }).jpeg().toBuffer()
const doc = await PDFDocument.create()
doc.addPage([200, 200])
const pdf = await doc.save({ useObjectStreams: true })
const ri = await pool.procesar(jpeg)
const rp = await pool.procesar(pdf)
const rx = await pool.procesar(new TextEncoder().encode("<svg/>"))
await pool.apagar()
const resumen = {
  imagen: ri.ok ? { mime: ri.resultado.mimeType, ancho: ri.resultado.ancho, alto: ri.resultado.alto } : ri,
  pdf: rp.ok ? { paginas: rp.resultado.paginas } : rp,
  noAdmitido: rx.ok ? "ACEPTADO" : rx.motivo,
}
console.log(`[humo] ${JSON.stringify(resumen)}`)
if (!ri.ok || !rp.ok || rx.ok) process.exit(1)
