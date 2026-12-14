// T7-F19-C3-A1: detección del tipo real por los bytes y hash del resultado, sin dependencias de procesamiento.
// Lo usa el servidor (padre) antes y después del hijo: este módulo NUNCA debe importar sharp, @cantoo/pdf-lib ni los
// módulos que los cargan (imagen, pdf, precontrol, procesar). Si el servidor los importa, su ruta carga la
// dependencia nativa al evaluarse y la subida falla con 500 (TESTING 2026-12-14, libvips ausente en el padre).
import { createHash } from "node:crypto"

export type TipoDetectado = "imagen" | "pdf" | null

export function detectarTipo(b: Uint8Array): TipoDetectado {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "pdf"
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "imagen"
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "imagen"
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "imagen"
  return null
}

export type ResultadoProcesado = {
  tipo: "imagen" | "pdf"
  mimeType: "image/jpeg" | "image/webp" | "application/pdf"
  ancho: number | null
  alto: number | null
  paginas: number | null
  sha256: string
  bytes: Uint8Array
}

export function sha256Hex(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex")
}
