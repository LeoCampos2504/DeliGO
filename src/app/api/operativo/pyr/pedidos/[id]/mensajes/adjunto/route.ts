import { NextRequest, NextResponse } from "next/server"
import { OPERATIONAL_SESSION_COOKIE_NAME } from "@/lib/auth"
import { db } from "@/lib/db"
import { noStore, resolveOperativoAreaForSlug } from "@/lib/operativo-mozo"
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { MENSAJE_ADJUNTO_NO_DISPONIBLE } from "@/lib/subida-imagen"
import { crearMensajeAdjuntoPyr, guardarAdjuntoPyr, leerAdjuntoPyr, notificarAdjuntoPyr } from "@/lib/pyr-adjunto"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS_NO_MESA } from "@/lib/order-transitions"

// ============================================
// DeliGO Operaciones — PyR personal: adjuntar imagen o PDF al chat de un pedido (paridad con la Terminal, F-T7-01)
// ============================================
// Identidad: EXCLUSIVAMENTE la cuenta operativa personal (deligo_operativo_session) vía
// resolveOperativoAreaForSlug(..., "pyr"): sesión válida → cuenta activa → negocio del slug (aprobado, no suspendido,
// con empleados activos) → empleado vinculado activo → área efectiva PyR. Nunca usa la cookie ni los scopes de la
// Terminal ni la sesión del dueño; el negocio sale SIEMPRE del contexto seguro (auth.negocio.id). Mismo alcance de
// pedido que GET/POST de texto: del negocio, no-mesa, activo; fuera de ese alcance → 404 genérico.
//
// La validación (tipos, firma real, 10 MB imagen / 5 MB PDF), el guardado persistente (sin disco local en Railway),
// la creación atómica con lock + chatRevision y el aviso al cliente son los de la Terminal (src/lib/pyr-adjunto.ts).
// La autorización se REVALIDA después de la subida y antes de persistir: si el empleado perdió el acceso durante la
// subida, no se crea ningún mensaje. La respuesta nunca incluye la URL de almacenamiento.

function badRequest(error = "Solicitud invalida") {
  return noStore(NextResponse.json({ ok: false, error }, { status: 400 }))
}

function notFound() {
  return noStore(NextResponse.json({ ok: false, error: "Pedido no disponible" }, { status: 404 }))
}

function authDenied(auth: { status: number; state: string; clearSession?: boolean }) {
  const response = NextResponse.json(
    { ok: false, estado: auth.state, error: auth.status === 401 ? "No autenticado" : "Acceso no disponible" },
    { status: auth.status }
  )
  if (auth.clearSession) response.cookies.delete(OPERATIONAL_SESSION_COOKIE_NAME)
  return noStore(response)
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: pedidoId } = await params
    const slug = req.nextUrl.searchParams.get("slug")?.trim()
    if (!slug) return badRequest("Slug requerido")

    // 401 sin sesión · 403 área no habilitada / acceso no disponible.
    const auth = await resolveOperativoAreaForSlug(req, slug, "pyr")
    if (!auth.ok) return authDenied(auth)
    const negocioId = auth.negocio.id

    // Chequeo temprano (sin lock) para no gastar una subida en un pedido ajeno, de mesa o finalizado.
    const pedidoPrevio = await db.pedido.findFirst({
      where: { id: pedidoId, negocioId, metodoEntrega: { not: "mesa" }, estado: { in: [...ESTADOS_ACTIVOS_NO_MESA] } },
      select: { id: true },
    })
    if (!pedidoPrevio) return notFound()

    // Mismo tipo de límite que la Terminal ("upload"), por cuenta personal + pedido.
    const rl = checkRateLimit("upload", `${auth.cuenta.id}:${pedidoId}`)
    if (!rl.allowed) return noStore(rateLimitResponse(rl, "Demasiados intentos. Esperá un momento antes de volver a intentar."))

    const leido = await leerAdjuntoPyr(await req.formData().catch(() => null))
    if (!leido.ok) return noStore(NextResponse.json({ ok: false, error: leido.error }, { status: leido.status }))
    const { file, isPdf, texto } = leido

    const guardado = await guardarAdjuntoPyr(file, pedidoId, isPdf)
    if (!guardado.ok) {
      if (guardado.motivo === "almacenamiento") {
        return noStore(NextResponse.json({ ok: false, error: MENSAJE_ADJUNTO_NO_DISPONIBLE }, { status: 503 }))
      }
      return noStore(NextResponse.json({ ok: false, error: guardado.motivo === "url" ? "No se pudo procesar el archivo" : "No se pudo subir el archivo" }, { status: 500 }))
    }

    // Revalidación de la autorización antes de persistir (la subida puede tardar): sesión, empleado, área y negocio.
    const reauth = await resolveOperativoAreaForSlug(req, slug, "pyr")
    if (!reauth.ok) return authDenied(reauth)
    if (reauth.negocio.id !== negocioId || reauth.empleado.id !== auth.empleado.id) return notFound()

    // Lock transaccional del pedido (de este negocio, no-mesa, activo) + chatRevision en la misma transacción.
    const created = await crearMensajeAdjuntoPyr({ pedidoId, negocioId, texto, isPdf, url: guardado.url })
    if (!created) return notFound()

    await notificarAdjuntoPyr({ creado: created, pedidoId, negocioId, texto, isPdf, etiqueta: "OperativoPyR" })

    return noStore(NextResponse.json({ ok: true, mensaje: { id: created.mensajeId } }))
  } catch (error) {
    console.error("[OperativoPyR] Error al enviar adjunto:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500 }))
  }
}
