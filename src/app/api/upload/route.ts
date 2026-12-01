import { NextRequest, NextResponse } from "next/server"
import { validateSession } from "@/lib/auth"
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import {
  AlmacenamientoNoDisponibleError,
  firmaValida,
  guardarArchivo,
  MENSAJE_ALMACENAMIENTO_NO_DISPONIBLE,
  segmentoSeguro,
  TIPOS_ARCHIVO,
  TIPOS_IMAGEN,
  type CategoriaSubida,
  type TipoSubida,
} from "@/lib/subida-imagen"

// T7-F4: tipos, firma y guardado viven en src/lib/subida-imagen.ts (compartido con la subida del catálogo del
// empleado). Esta ruta conserva su propia autoridad: quién puede subir y a qué carpeta.

const MAX_BUSINESS_IMAGE_SIZE = 5 * 1024 * 1024  // 5MB
const MAX_CHAT_IMAGE_SIZE = 10 * 1024 * 1024     // 10MB
const MAX_FILE_SIZE = 5 * 1024 * 1024     // 5MB

const CATEGORIES = new Set<CategoriaSubida>(["productos", "agregados", "ingredientes", "logos", "banners", "fondos", "chat"])
const BUSINESS_IMAGE_CATEGORIES = new Set<CategoriaSubida>(["productos", "agregados", "ingredientes", "logos", "banners", "fondos"])

function parseUploadCategory(value: FormDataEntryValue | null): CategoriaSubida | null {
  return typeof value === "string" && CATEGORIES.has(value as CategoriaSubida) ? (value as CategoriaSubida) : null
}

function parseUploadType(value: FormDataEntryValue | null): TipoSubida | null {
  return value === "image" || value === "file" ? value : null
}

async function resolveUploadScope(
  session: { userId: string; userType: string },
  category: CategoriaSubida,
  requestedSlug: string | null,
  type: TipoSubida
): Promise<{ ok: true; category: CategoriaSubida; slug: string; type: TipoSubida } | { ok: false; status: number; error: string }> {
  if (category === "chat") {
    if (!requestedSlug) return { ok: false, status: 400, error: "Pedido requerido" }

    const pedido = await db.pedido.findUnique({
      where: { id: requestedSlug },
      select: { clienteId: true, negocioId: true, metodoEntrega: true },
    })
    if (!pedido || pedido.metodoEntrega === "mesa") {
      return { ok: false, status: 403, error: "Sin acceso a este chat" }
    }

    if (session.userType === "cliente" && pedido.clienteId !== session.userId) {
      return { ok: false, status: 403, error: "Sin acceso a este chat" }
    }
    if (session.userType === "negocio" && pedido.negocioId !== session.userId) {
      return { ok: false, status: 403, error: "Sin acceso a este chat" }
    }
    if (!["cliente", "negocio"].includes(session.userType)) {
      return { ok: false, status: 403, error: "Sin acceso a este chat" }
    }

    return { ok: true, category, slug: segmentoSeguro(requestedSlug), type }
  }

  if (!BUSINESS_IMAGE_CATEGORIES.has(category)) {
    return { ok: false, status: 400, error: "Categoria invalida" }
  }
  if (session.userType !== "negocio") {
    return { ok: false, status: 403, error: "No autorizado para esta categoria" }
  }
  if (type !== "image") {
    return { ok: false, status: 400, error: "Tipo de upload invalido" }
  }

  const negocio = await db.negocio.findUnique({
    where: { id: session.userId },
    select: { slug: true },
  })
  if (!negocio) return { ok: false, status: 404, error: "Negocio no encontrado" }

  return { ok: true, category, slug: segmentoSeguro(negocio.slug), type }
}

// ============================================
// POST /api/upload — Upload a file (image or PDF)
// ============================================
export async function POST(req: NextRequest) {
  try {
    // Authenticate
    const token = req.cookies.get("deligo_session")?.value
    if (!token) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 })
    }

    const session = await validateSession(token)
    if (!session) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 401 })
    }

    // Rate limit
    const ip = getClientIp(req)
    const rl = checkRateLimit("upload", `${ip}:${session.userId}`)
    if (!rl.allowed) {
      return rateLimitResponse(rl, "Estás subiendo archivos muy rápido. Esperá un momento.")
    }

    // Parse form data
    const formData = await req.formData()
    const file = formData.get("file") as File | null
    const category = parseUploadCategory(formData.get("category"))
    const rawSlug = formData.get("slug")
    const requestedSlug = typeof rawSlug === "string" ? rawSlug.trim() : null
    const type = parseUploadType(formData.get("type"))

    if (!file) {
      return NextResponse.json({ error: "No se selecciono ningun archivo" }, { status: 400 })
    }
    if (file.size <= 0) {
      return NextResponse.json({ error: "Archivo invalido" }, { status: 400 })
    }
    if (!category) {
      return NextResponse.json({ error: "Categoria invalida" }, { status: 400 })
    }
    if (!type) {
      return NextResponse.json({ error: "Tipo de upload invalido" }, { status: 400 })
    }

    const scope = await resolveUploadScope(session, category, requestedSlug, type)
    if (!scope.ok) {
      return NextResponse.json({ error: scope.error }, { status: scope.status })
    }

    const allowedTypes = scope.type === "file" ? TIPOS_ARCHIVO : TIPOS_IMAGEN
    if (!allowedTypes.has(file.type)) {
      const allowedList = scope.type === "file" ? "PDF" : "PNG, JPG, WEBP"
      return NextResponse.json(
        { error: `Tipo de archivo no permitido. Permitidos: ${allowedList}` },
        { status: 400 }
      )
    }

    const maxSize = scope.type === "file"
      ? MAX_FILE_SIZE
      : scope.category === "chat"
        ? MAX_CHAT_IMAGE_SIZE
        : MAX_BUSINESS_IMAGE_SIZE
    if (file.size > maxSize) {
      const maxMB = Math.round(maxSize / (1024 * 1024))
      return NextResponse.json(
        { error: `El archivo es muy grande. Maximo ${maxMB}MB.` },
        { status: 413 }
      )
    }

    if (!(await firmaValida(file, scope.type))) {
      return NextResponse.json(
        { error: "Contenido de archivo invalido" },
        { status: 400 }
      )
    }

    // Cloudinary; respaldo local sólo en desarrollo (T7-F4: en Railway una falla es un error, nunca un éxito local).
    const result = await guardarArchivo(file, { categoria: scope.category, slug: scope.slug, tipo: scope.type })

    return NextResponse.json({
      url: result.url,
      publicId: result.publicId,
    })
  } catch (error) {
    if (error instanceof AlmacenamientoNoDisponibleError) {
      return NextResponse.json({ error: MENSAJE_ALMACENAMIENTO_NO_DISPONIBLE }, { status: 503 })
    }
    console.error("[Upload] Error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error al subir archivo" }, { status: 500 })
  }
}
