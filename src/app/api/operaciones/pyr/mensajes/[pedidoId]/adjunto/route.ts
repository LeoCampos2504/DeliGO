import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOperacionesScope } from "@/lib/operaciones-terminal-access"
import { checkRateLimit } from "@/lib/rate-limit"
import { notificarAdjuntoPyr } from "@/lib/pyr-adjunto"
import { sha256Hex, TERMINAL_SESSION_COOKIE_NAME } from "@/lib/operaciones-terminal-auth"
import { autoridadTerminal } from "@/lib/adjuntos-chat/actores"
import { respuestaFalloSubida } from "@/lib/adjuntos-chat/respuesta"
import { subirAdjuntoChat } from "@/lib/adjuntos-chat/subida"
import { publicarMensajeConfirmado } from "@/lib/adjuntos-chat/avisos"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS } from "@/lib/order-transitions"

// ============================================
// Bugfix-4 [16]: adjuntar PDF/imagen al chat de un pedido PyR desde
// DeliGO Operaciones (Terminal). Antes el POST de texto
// (`.../mensajes/[pedidoId]/route.ts`) solo aceptaba `{ texto }` — no había
// forma de mandar un comprobante desde una terminal operativa.
//
// Autoridad: EXCLUSIVAMENTE la Terminal Operativa (requireOperacionesScope "pyr.mensajes.responder").
// T7-F19-C3-A1 (§12.4 condición 6): el adjunto es privado. Admisión acotada, proceso en el hijo, almacén privado y
// vinculación atómica en src/lib/adjuntos-chat/subida.ts; la autoridad de la Terminal (sesión, terminal activa con
// el scope, negocio aprobado y pedido PyR activo) se revalida dentro de cada transacción. Nunca se crea una URL
// pública. El aviso al cliente sigue en src/lib/pyr-adjunto.ts.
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

    const tokenCrudo = req.cookies.get(TERMINAL_SESSION_COOKIE_NAME)?.value
    if (!tokenCrudo) return error(401, "No autenticado")
    const autoridad = autoridadTerminal({ tokenHash: sha256Hex(tokenCrudo), terminalId: ctx.terminal.id, negocioId })
    const r = await subirAdjuntoChat(req, { pedidoId, autoridad })
    if (!r.ok) {
      if (r.codigo !== "SIN_ACCESO") return respuestaFalloSubida(r)
      // La revalidación transaccional rechazó la subida (ningún mensaje): Terminal revocada → su respuesta de acceso;
      // si la Terminal sigue vigente, el pedido dejó de estar disponible (409).
      const reauth = await requireOperacionesScope(req, "pyr.mensajes.responder")
      return reauth.ok ? conflict() : reauth.response
    }

    if (r.nuevo) {
      // T7-F19-C3-D: evento realtime después del commit (proyección permitida, contrato de la cuenta; best-effort).
      await publicarMensajeConfirmado(r.mensajeId)
      const pedido = await db.pedido.findUnique({ where: { id: pedidoId }, select: { clienteId: true, negocioNombre: true } })
      if (pedido) {
        await notificarAdjuntoPyr({
          creado: { mensajeId: r.mensajeId, clienteId: pedido.clienteId, negocioNombre: pedido.negocioNombre },
          pedidoId, negocioId, texto: r.texto, isPdf: r.tipo === "pdf", etiqueta: "OperacionesPyR",
        })
      }
    }

    return NextResponse.json({ ok: true, mensaje: { id: r.mensajeId } }, { headers: NO_STORE_HEADERS })
  } catch {
    console.error("[OperacionesPyR] Falló el envío de adjunto")
    return error(500, "Error del servidor")
  }
}
