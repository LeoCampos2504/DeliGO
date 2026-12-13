import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOperacionesScope } from "@/lib/operaciones-terminal-access"
import { obtenerAdjuntoDeMensajeParaDescarga } from "@/lib/adjuntos-chat/descarga"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS } from "@/lib/order-transitions"

// ============================================
// DeliGO Operaciones - Terminal PyR: adjunto de un mensaje (SOLO LECTURA, proxy autorizado)
// ============================================
// Identidad: EXCLUSIVAMENTE sesion de Terminal Operativa
// (requireOperacionesScope(req, "pyr.mensajes.ver")) - mismo modelo de seguridad exacto
// que GET /api/operaciones/pyr/mensajes/[pedidoId]. Nunca usa cookie/sesion/scopes del
// panel personal PyR (resolveOperativoAreaForSlug queda fuera de este archivo). El
// negocio SIEMPRE sale de auth.context.negocio.id; nunca del pedidoId, messageId, query
// param o body. Mismo alcance de pedido que el listado de mensajes de Terminal:
// negocio autorizado, no-mesa, estado dentro de ESTADOS_ACTIVOS. El mensaje debe
// pertenecer a ESE pedido y ser de la conversacion cliente<->vendedor (nunca
// "repartidor"). Cualquier eslabon que falle responde un error generico seguro, sin
// revelar cual eslabon fallo.
//
// Este endpoint NUNCA redirige ni devuelve la URL cruda de Cloudinary/almacenamiento
// local: revalida la URL almacenada con validateChatImageUrl/validateChatPdfUrl
// (src/lib/resource-url.ts) y delega la lectura/fetch + Content-Type/Content-Disposition
// al helper compartido sin autorizacion src/lib/chat-adjunto-stream.ts (mismo usado por
// el proxy personal PyR, para no duplicar esa logica sensible dos veces). No mezcla
// cookies, scopes ni endpoints entre personal y Terminal.

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const

function notFound() {
  return NextResponse.json(
    { ok: false, error: "Adjunto no disponible" },
    { status: 404, headers: NO_STORE_HEADERS }
  )
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string; messageId: string }> }
) {
  try {
    // 401 sin sesión válida de terminal · 403 sin scope `pyr.mensajes.ver`.
    const auth = await requireOperacionesScope(req, "pyr.mensajes.ver")
    if (!auth.ok) return notFound()
    const negocioId = auth.context.negocio.id

    const { pedidoId, messageId } = await params

    const pedido = await db.pedido.findFirst({
      where: {
        id: pedidoId,
        negocioId,
        metodoEntrega: { not: "mesa" },
        estado: { in: [...ESTADOS_ACTIVOS] },
      },
      select: { id: true },
    })
    if (!pedido) return notFound()

    // T7-F19-C3-A0 (§3.8): alias conservado. Resuelve el adjunto proyectado del mensaje (privado o heredado) con el
    // resolvedor común: pertenencia al pedido, conversación cliente↔vendedor, sin enmascarar, integridad verificada;
    // heredados siempre como attachment. Cualquier falla sigue siendo el 404 genérico de este endpoint.
    const resultado = await obtenerAdjuntoDeMensajeParaDescarga({
      pedidoId,
      mensajeId: messageId,
      remitentesPermitidos: ["cliente", "vendedor"],
    })
    if (!resultado.ok) return notFound()
    const resource = resultado.adjunto

    return new NextResponse(new Uint8Array(resource.bytes), { status: 200, headers: resource.headers })
  } catch (error) {
    console.error("[OperacionesPyR] Error loading adjunto:", safeErrorForLog(error))
    return notFound()
  }
}
