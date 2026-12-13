import { NextRequest, NextResponse } from "next/server"
import { OPERATIONAL_SESSION_COOKIE_NAME } from "@/lib/auth"
import { db } from "@/lib/db"
import { noStore, resolveOperativoAreaForSlug } from "@/lib/operativo-mozo"
import { obtenerAdjuntoParaDescarga } from "@/lib/adjuntos-chat/descarga"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS_NO_MESA } from "@/lib/order-transitions"

// ============================================
// T7-F19-C3-A0 — PyR personal: adjunto por id proyectado (SOLO LECTURA, proxy autorizado)
// ============================================
// Misma identidad, mismo alcance de pedido y mismo 404 genérico que el alias `…/[messageId]/adjunto` de esta familia.
// El id es el `adjunto.id` de la proyección de mensajes (id de adjuntos_chat o `h_<mensajeId>`). Nunca redirige ni
// devuelve una URL de almacenamiento; el resolvedor común (src/lib/adjuntos-chat/descarga.ts) no autoriza: sólo
// comprueba pertenencia, visibilidad e integridad dentro del pedido que esta ruta ya autorizó.

function notFound() {
  return noStore(NextResponse.json({ ok: false, error: "Adjunto no disponible" }, { status: 404 }))
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; adjuntoId: string }> }
) {
  try {
    const { id: pedidoId, adjuntoId } = await params
    const slug = req.nextUrl.searchParams.get("slug")?.trim()
    if (!slug) return notFound()

    // 401/403 se devuelven como 404 genérico en este endpoint de adjunto: abrir un
    // adjunto no debe filtrar, ni siquiera por status code, si el problema fue de sesión,
    // área o del pedido puntual — todos son "no disponible" desde este endpoint. El GET de
    // listado (que sí distingue 401/403) es el que gobierna la navegación de la pantalla.
    const auth = await resolveOperativoAreaForSlug(req, slug, "pyr")
    if (!auth.ok) return notFound()

    const negocioId = auth.negocio.id

    const pedido = await db.pedido.findFirst({
      where: {
        id: pedidoId,
        negocioId,
        metodoEntrega: { not: "mesa" },
        estado: { in: [...ESTADOS_ACTIVOS_NO_MESA] },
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
    console.error("[OperativoPyR] Error loading adjunto:", safeErrorForLog(error))
    return notFound()
  }
}
