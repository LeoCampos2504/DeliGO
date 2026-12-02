// ============================================
// Subida de archivos — procesamiento y almacenamiento compartidos
// ============================================
// Única implementación de: tipos permitidos, firma real del archivo, carpeta y guardado (Cloudinary). La usan
// POST /api/upload (dueño y chat), la subida de fotos del catálogo del empleado (T7-F4) y los adjuntos del chat de
// PyR desde Operaciones (F-T7-01), así no hay dos procesamientos ni dos políticas de almacenamiento distintas.
//
// T7-F4 (deuda técnica de T7-F3): el disco de Railway NO es persistente — una imagen guardada en public/uploads se
// pierde en el próximo despliegue. Por eso, en un despliegue (Railway o NODE_ENV=production) una falla de
// Cloudinary es un ERROR visible y nunca un «éxito» local; el respaldo local sólo existe en desarrollo.

import { writeFile, mkdir } from "fs/promises"
import { join } from "path"
import { existsSync } from "fs"
import { safeErrorForLog } from "@/lib/log-safe-error"

export type CategoriaSubida = "productos" | "agregados" | "ingredientes" | "logos" | "banners" | "fondos" | "chat"
export type TipoSubida = "image" | "file"

export const TIPOS_IMAGEN = new Set(["image/png", "image/jpeg", "image/webp"])
export const TIPOS_ARCHIVO = new Set(["application/pdf"])
export const MAX_IMAGEN_NEGOCIO = 5 * 1024 * 1024

/** Sólo letras, números, guion y guion bajo: la carpeta nunca sale de la que decide el servidor. */
export function segmentoSeguro(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 100)
}

async function cabecera(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, 16).arrayBuffer())
}
const esPng = (b: Uint8Array) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
const esJpeg = (b: Uint8Array) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
const esWebp = (b: Uint8Array) => b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
const esPdf = (b: Uint8Array) => b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d

/** El contenido real del archivo coincide con el tipo declarado (no se confía en la extensión ni en el MIME). */
export async function firmaValida(file: File, tipo: TipoSubida): Promise<boolean> {
  const b = await cabecera(file)
  if (tipo === "file") return esPdf(b)
  if (file.type === "image/png") return esPng(b)
  if (file.type === "image/jpeg") return esJpeg(b)
  if (file.type === "image/webp") return esWebp(b)
  return false
}

/** Validación común de una imagen del negocio: tipo, tamaño y firma. Devuelve el error a mostrar o null. */
export async function validarImagenNegocio(file: File): Promise<string | null> {
  if (file.size <= 0) return "Archivo inválido."
  if (!TIPOS_IMAGEN.has(file.type)) return "Tipo de archivo no permitido. Permitidos: PNG, JPG, WEBP."
  if (file.size > MAX_IMAGEN_NEGOCIO) return "El archivo es muy grande. Máximo 5MB."
  if (!(await firmaValida(file, "image"))) return "Contenido de archivo inválido."
  return null
}

/** El respaldo en disco local sólo en desarrollo: en Railway (o en producción) el disco no es persistente. */
export function almacenamientoLocalPermitido(env: Record<string, string | undefined> = process.env): boolean {
  if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_PROJECT_ID || env.RAILWAY_SERVICE_ID) return false
  return env.NODE_ENV !== "production"
}

export class AlmacenamientoNoDisponibleError extends Error {
  constructor() {
    super("almacenamiento no disponible")
  }
}
export const MENSAJE_ALMACENAMIENTO_NO_DISPONIBLE = "No se pudo guardar la imagen: el almacenamiento de imágenes no está disponible. Probá de nuevo en unos minutos."
/** F-T7-01: mismo aviso para cualquier adjunto (imagen o PDF). */
export const MENSAJE_ADJUNTO_NO_DISPONIBLE = "No se pudo guardar el archivo: el almacenamiento de archivos no está disponible. Probá de nuevo en unos minutos."

/**
 * F-T7-01: Cloudinary decide por la extensión del NOMBRE (`uploadImage`/`uploadFile`). Un archivo ya validado por tipo y
 * firma pero llamado sin extensión (p. ej. compartido desde otra app) devolvía null y, antes, terminaba en el disco local.
 * Si la extensión no corresponde al tipo validado, se sube con la extensión del tipo (el contenido no cambia).
 */
export async function conExtensionDelTipo(file: File, tipo: TipoSubida): Promise<File> {
  const actual = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : ""
  const esperada = extension(file, tipo)
  const valida = tipo === "file" ? actual === "pdf" : actual === esperada || (esperada === "jpg" && actual === "jpeg")
  if (valida) return file
  const base = file.name.replace(/\.[^.]*$/, "").trim() || "archivo"
  // Desde los bytes: algunos runtimes (Bun) conservan el nombre original si la parte es el File o un slice suyo.
  return new File([await file.arrayBuffer()], `${base}.${esperada}`, { type: file.type })
}

async function subirACloudinary(file: File, folder: string, tipo: TipoSubida): Promise<{ url: string; publicId: string } | null> {
  try {
    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) return null
    const { uploadImage, uploadFile } = await import("@/lib/cloudinary")
    const archivo = await conExtensionDelTipo(file, tipo)
    return tipo === "file" ? await uploadFile(archivo, folder) : await uploadImage(archivo, folder)
  } catch (error) {
    console.error("[Upload] Cloudinary upload failed:", safeErrorForLog(error))
    return null
  }
}

function extension(file: File, tipo: TipoSubida): string {
  if (tipo === "file") return "pdf"
  if (file.type === "image/png") return "png"
  if (file.type === "image/webp") return "webp"
  return "jpg"
}

async function guardarLocal(file: File, categoria: CategoriaSubida, slug: string, tipo: TipoSubida) {
  const buffer = Buffer.from(await file.arrayBuffer())
  const nombre = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${extension(file, tipo)}`
  const relativa = `uploads/${categoria}/${slug}`
  const absoluta = join(process.cwd(), "public", relativa)
  if (!existsSync(absoluta)) await mkdir(absoluta, { recursive: true })
  await writeFile(join(absoluta, nombre), buffer)
  return { url: `/${relativa}/${nombre}`, publicId: `${categoria}/${slug}/${nombre}` }
}

/**
 * Guarda el archivo en `categoria/slug` (Cloudinary). Si Cloudinary falla o no está configurado: en desarrollo usa el
 * disco local; en un despliegue lanza AlmacenamientoNoDisponibleError (nunca un éxito no persistente).
 */
export async function guardarArchivo(file: File, destino: { categoria: CategoriaSubida; slug: string; tipo: TipoSubida }) {
  const slug = segmentoSeguro(destino.slug)
  const nube = await subirACloudinary(file, `${destino.categoria}/${slug}`, destino.tipo)
  if (nube) return nube
  if (!almacenamientoLocalPermitido()) throw new AlmacenamientoNoDisponibleError()
  return guardarLocal(file, destino.categoria, slug, destino.tipo)
}
