import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOperacionesScope } from "@/lib/operaciones-terminal-access"
import { checkRateLimit } from "@/lib/rate-limit"
import { MENSAJE_ADJUNTO_NO_DISPONIBLE } from "@/lib/subida-imagen"
import { crearMensajeAdjuntoPyr, guardarAdjuntoPyr, leerAdjuntoPyr, notificarAdjuntoPyr } from "@/lib/pyr-adjunto"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS } from "@/lib/order-transitions"

// ============================================
// Bugfix-4 [16]: adjuntar PDF/imagen al chat de un pedido PyR desde
// DeliGO Operaciones (Terminal). Antes el POST de texto
// (`.../mensajes/[pedidoId]/route.ts`) solo aceptaba `{ texto }` — no había
// forma de mandar un comprobante desde una terminal operativa.
//
// Autoridad: EXCLUSIVAMENTE la Terminal Operativa (requireOperacionesScope "pyr.mensajes.responder").
// Validación, guardado persistente (F-T7-01: Cloudinary; en Railway/producción nunca el disco local), creación
// atómica del mensaje y aviso al cliente viven en src/lib/pyr-adjunto.ts, compartidos con la cuenta operativa
// personal PyR (que tiene su propia ruta y su propia autoridad).
// ============================================

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" }
const UNAVAILABLE_MESSAGE = "Este pedido ya no está disponible para mensajes. Volvé a Pedidos y reseñas."

function error(status: number, mensaje: string) {
  return NextResponse.json({ ok: false, error: mensaje }, { status, headers: NO_STORE_HEADERS })
}

function conflict() {
  return error(409, UNAVAILABLE_MESSAGE)
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string }> }
) {
  try {
    const auth = await requireOperacionesScope(req, "pyr.mensajes.responder")
    if (!auth.ok) return auth.response
    const ctx = auth.context
    const negocioId = ctx.negocio.id

    const { pedidoId } = await params

    // Chequeo temprano (sin lock) para no gastar una subida entera en un
    // pedido obviamente ajeno/inactivo. La verificación real y atómica
    // ocurre después de subir el archivo, justo antes de crear el mensaje.
    const pedidoPrevio = await db.pedido.findFirst({
      where: { id: pedidoId, negocioId, metodoEntrega: { not: "mesa" }, estado: { in: [...ESTADOS_ACTIVOS] } },
      select: { id: true },
    })
    if (!pedidoPrevio) return conflict()

    const rl = checkRateLimit("upload", `${ctx.terminal.id}:${pedidoId}`)
    if (!rl.allowed) return error(429, "Demasiados intentos. Esperá un momento antes de volver a intentar.")

    const leido = await leerAdjuntoPyr(await req.formData().catch(() => null))
    if (!leido.ok) return error(leido.status, leido.error)
    const { file, isPdf, texto } = leido

    // Subida persistente (F-T7-01). Si falla, no se crea ningún mensaje: el operador ve el error y puede reintentar.
    const guardado = await guardarAdjuntoPyr(file, pedidoId, isPdf)
    if (!guardado.ok) {
      if (guardado.motivo === "almacenamiento") return error(503, MENSAJE_ADJUNTO_NO_DISPONIBLE)
      return error(500, guardado.motivo === "url" ? "No se pudo procesar el archivo" : "No se pudo subir el archivo")
    }

    // Mismo lock transaccional que el POST de texto: crea el mensaje solo si el pedido sigue activo en este instante.
    const created = await crearMensajeAdjuntoPyr({ pedidoId, negocioId, texto, isPdf, url: guardado.url })
    if (!created) return conflict()

    await notificarAdjuntoPyr({ creado: created, pedidoId, negocioId, texto, isPdf, etiqueta: "OperacionesPyR" })

    return NextResponse.json({ ok: true, mensaje: { id: created.mensajeId } }, { headers: NO_STORE_HEADERS })
  } catch {
    console.error("[OperacionesPyR] Falló el envío de adjunto")
    return error(500, "Error del servidor")
  }
}
