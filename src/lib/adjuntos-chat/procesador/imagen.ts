// T7-F19-C3-A1: imágenes recodificadas sin metadatos (diseño §3.3, §13.1 y §13.8). Sólo en el proceso hijo.
import sharp from "sharp"
import { LIMITES_PROCESADOR, RechazoProcesador } from "./limites"

const L = LIMITES_PROCESADOR
let configurado = false

/** Lista positiva de cargadores: sólo JPEG, PNG y WebP; el resto falla antes de decodificarse. */
export function configurarSharp(): void {
  if (configurado) return
  sharp.cache(false)
  sharp.concurrency(1)
  sharp.block({ operation: ["VipsForeignLoad"] })
  sharp.unblock({ operation: ["VipsForeignLoadJpeg", "VipsForeignLoadPng", "VipsForeignLoadWebp"] })
  configurado = true
}

export type ResultadoImagen = {
  tipo: "imagen"
  mimeType: "image/jpeg" | "image/webp"
  ancho: number
  alto: number
  bytes: Uint8Array
}

export async function procesarImagen(entrada: Uint8Array): Promise<ResultadoImagen> {
  configurarSharp()
  if (entrada.length > L.imagenBytes) throw new RechazoProcesador("tamano", "formato_no_permitido")
  const opciones = { limitInputPixels: L.pixeles, failOn: "error" as const, sequentialRead: true, animated: false }
  const meta = await sharp(entrada, opciones).metadata().catch(() => null)
  if (!meta) throw new RechazoProcesador("imagen_no_admitida", "formato_no_permitido")
  if (!["jpeg", "png", "webp"].includes(meta.format ?? "")) throw new RechazoProcesador("formato", "formato_no_permitido")
  if (meta.pages && meta.pages > 1) throw new RechazoProcesador("paginas", "formato_no_permitido")
  if (!meta.width || !meta.height || meta.width > L.lado || meta.height > L.lado || meta.width * meta.height > L.pixeles) {
    throw new RechazoProcesador("dimensiones", "formato_no_permitido")
  }
  const alfa = !!meta.hasAlpha
  // Sin withMetadata(): se eliminan EXIF, GPS, XMP, IPTC y el perfil ICC.
  let tubo = sharp(entrada, opciones)
    .rotate()
    .resize({ width: L.ladoSalida, height: L.ladoSalida, fit: "inside", withoutEnlargement: true })
  tubo = alfa ? tubo.webp({ quality: L.calidad }) : tubo.jpeg({ quality: L.calidad })
  const salida = await tubo.toBuffer({ resolveWithObject: true }).catch(() => null)
  if (!salida) throw new RechazoProcesador("imagen_no_admitida")
  // Prueba de neutralización: el resultado no tiene metadatos (defensa ante cambios de versión).
  const verificada = await sharp(salida.data).metadata()
  if (verificada.exif || verificada.xmp || verificada.iptc || verificada.icc) throw new RechazoProcesador("metadatos_en_salida")
  return {
    tipo: "imagen",
    mimeType: alfa ? "image/webp" : "image/jpeg",
    ancho: salida.info.width,
    alto: salida.info.height,
    bytes: new Uint8Array(salida.data.buffer, salida.data.byteOffset, salida.data.length),
  }
}
