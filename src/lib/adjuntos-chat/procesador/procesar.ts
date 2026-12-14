// T7-F19-C3-A1: punto único del procesamiento dentro del hijo. El tipo real se decide por los bytes; el MIME y la
// extensión declarados nunca deciden (§3.2). Todo error no tipificado es un rechazo cerrado.
import { createHash } from "node:crypto"
import { RechazoProcesador } from "./limites"
import { procesarImagen } from "./imagen"
import { procesarPdf } from "./pdf"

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

export type RespuestaProcesador =
  | { ok: true; resultado: ResultadoProcesado }
  | { ok: false; motivo: RechazoProcesador["motivo"]; detalle: string }

export async function procesarEntrada(entrada: Uint8Array): Promise<RespuestaProcesador> {
  try {
    const tipo = detectarTipo(entrada)
    if (!tipo) throw new RechazoProcesador("formato", "formato_no_permitido")
    if (tipo === "imagen") {
      const r = await procesarImagen(entrada)
      return { ok: true, resultado: { tipo: "imagen", mimeType: r.mimeType, ancho: r.ancho, alto: r.alto, paginas: null, sha256: sha256Hex(r.bytes), bytes: r.bytes } }
    }
    const r = await procesarPdf(entrada)
    return { ok: true, resultado: { tipo: "pdf", mimeType: r.mimeType, ancho: null, alto: null, paginas: r.paginas, sha256: sha256Hex(r.bytes), bytes: r.bytes } }
  } catch (e) {
    if (e instanceof RechazoProcesador) return { ok: false, motivo: e.motivo, detalle: e.detalle }
    return { ok: false, motivo: "procesamiento_fallido", detalle: "error_interno" }
  }
}

export function sha256Hex(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex")
}
