// T7-F19-C3-A1: punto único del procesamiento dentro del hijo. El tipo real se decide por los bytes; el MIME y la
// extensión declarados nunca deciden (§3.2). Todo error no tipificado es un rechazo cerrado.
// Sólo para el hijo (y sus pruebas): carga sharp y @cantoo/pdf-lib. El servidor usa ./tipo, nunca este módulo.
import { RechazoProcesador } from "./limites"
import { procesarImagen } from "./imagen"
import { procesarPdf } from "./pdf"
import { detectarTipo, sha256Hex, type ResultadoProcesado } from "./tipo"

export { detectarTipo, sha256Hex, type ResultadoProcesado, type TipoDetectado } from "./tipo"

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
