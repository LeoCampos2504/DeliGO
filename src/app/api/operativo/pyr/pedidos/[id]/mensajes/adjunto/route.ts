import { NextRequest, NextResponse } from "next/server"
import { OPERATIONAL_SESSION_COOKIE_NAME } from "@/lib/auth"
import { db } from "@/lib/db"
import { noStore, resolveOperativoAreaForSlug } from "@/lib/operativo-mozo"
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { notificarAdjuntoPyr } from "@/lib/pyr-adjunto"
import { autoridadPersonal } from "@/lib/adjuntos-chat/actores"
import { respuestaFalloSubida } from "@/lib/adjuntos-chat/respuesta"
import { subirAdjuntoChat } from "@/lib/adjuntos-chat/subida"
import { publicarMensajeConfirmado } from "@/lib/adjuntos-chat/avisos"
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
// T7-F19-C3-A1 (§12.4 condición 6): el adjunto es privado, con el mismo flujo que la Terminal y la cuenta
// (src/lib/adjuntos-chat/subida.ts). La autoridad personal (sesión operativa, cuenta activa, empleado activo del
// negocio con área efectiva PyR, negocio habilitado y pedido PyR activo) se REVALIDA dentro de cada transacción: si
// el empleado pierde el acceso durante la subida, no se crea ningún mensaje. Nunca se crea una URL pública.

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

    const token = req.cookies.get(OPERATIONAL_SESSION_COOKIE_NAME)?.value
    if (!token) return authDenied({ status: 401, state: "sin_sesion" })
    const autoridad = autoridadPersonal({ token, cuentaId: auth.cuenta.id, empleadoId: auth.empleado.id, negocioId })
    const r = await subirAdjuntoChat(req, { pedidoId, autoridad })
    if (!r.ok) {
      if (r.codigo !== "SIN_ACCESO") return noStore(respuestaFalloSubida(r))
      // La revalidación transaccional rechazó la subida (ningún mensaje). Se informa como antes: sesión perdida o área
      // retirada con su estado (401/403); si la autoridad personal sigue vigente, el pedido dejó de estar disponible.
      const reauth = await resolveOperativoAreaForSlug(req, slug, "pyr")
      return reauth.ok ? notFound() : authDenied(reauth)
    }

    if (r.nuevo) {
      // T7-F19-C3-D: evento realtime después del commit (proyección permitida, contrato de la cuenta; best-effort).
      await publicarMensajeConfirmado(r.mensajeId)
      const pedido = await db.pedido.findUnique({ where: { id: pedidoId }, select: { clienteId: true, negocioNombre: true } })
      if (pedido) {
        await notificarAdjuntoPyr({
          creado: { mensajeId: r.mensajeId, clienteId: pedido.clienteId, negocioNombre: pedido.negocioNombre },
          pedidoId, negocioId, texto: r.texto, isPdf: r.tipo === "pdf", etiqueta: "OperativoPyR",
        })
      }
    }

    return noStore(NextResponse.json({ ok: true, mensaje: { id: r.mensajeId } }))
  } catch (error) {
    console.error("[OperativoPyR] Error al enviar adjunto:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500 }))
  }
}
