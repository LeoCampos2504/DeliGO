import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOperacionesScope } from "@/lib/operaciones-terminal-access"
import { obtenerAdjuntoParaDescarga } from "@/lib/adjuntos-chat/descarga"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS } from "@/lib/order-transitions"

// ============================================
// T7-F19-C3-A0 — Terminal PyR: adjunto por id proyectado (SOLO LECTURA, proxy autorizado)
// ============================================
// Misma identidad, mismo alcance de pedido y mismo 404 genérico que el alias `…/[messageId]/adjunto` de esta familia.
// El id es el `adjunto.id` de la proyección de mensajes (id de adjuntos_chat o `h_<mensajeId>`). Nunca redirige ni
// devuelve una URL de almacenamiento; el resolvedor común (src/lib/adjuntos-chat/descarga.ts) no autoriza: sólo
// comprueba pertenencia, visibilidad e integridad dentro del pedido que esta ruta ya autorizó.

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const

function notFound() {
  return NextResponse.json(
    { ok: false, error: "Adjunto no disponible" },
    { status: 404, headers: NO_STORE_HEADERS }
  )
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string; adjuntoId: string }> }
) {
  try {
    // 401 sin sesión válida de terminal · 403 sin scope `pyr.mensajes.ver`.
    const auth = await requireOperacionesScope(req, "pyr.mensajes.ver")
    if (!auth.ok) return notFound()
    const negocioId = auth.context.negocio.id

    const { pedidoId, adjuntoId } = await params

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

    // T7-F19-C3-A0 (§3.8): descarga por id proyectado (`adjunto.id`, privado o `h_<mensajeId>` heredado) con el
    // resolvedor común: pertenencia al pedido, conversación cliente↔vendedor, sin enmascarar, integridad verificada;
    // heredados siempre como attachment. Cualquier falla sigue siendo el 404 genérico de este endpoint.
    const resultado = await obtenerAdjuntoParaDescarga({
      pedidoId,
      adjuntoId,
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
