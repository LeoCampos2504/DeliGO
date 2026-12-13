import { NextRequest, NextResponse } from "next/server"
import { validateSession } from "@/lib/auth"
import { verifyChatAccess } from "@/lib/chat-acceso-cuenta"
import { obtenerAdjuntoParaDescarga } from "@/lib/adjuntos-chat/descarga"
import { safeErrorForLog } from "@/lib/log-safe-error"

// ============================================
// T7-F19-C3-A0 — Descarga de un adjunto del chat cliente↔negocio (cuenta Cliente y dueño) (§3.8)
// ============================================
// Autoridad: la MISMA del GET de mensajes (sesión de la cookie + verifyChatAccess en cada solicitud: Cliente por
// clienteId, dueño por negocioId, nunca mesa). El adjunto debe ser de ESE pedido, estar vinculado a un mensaje no
// enmascarado y obtenerse con integridad verificada. Nunca responde ni redirige con una URL de almacenamiento.
// Respuestas: 401 sin sesión · 404 genérico para todo lo demás que no sea servible (sin acceso, inexistente, de otro
// pedido, no vinculado, enmascarado) · 503 si existe pero no se pudo obtener con integridad.

const NO_STORE = { "Cache-Control": "private, no-store" } as const

function noEncontrado() {
  return NextResponse.json({ error: "Adjunto no disponible" }, { status: 404, headers: NO_STORE })
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string; adjuntoId: string }> }
) {
  try {
    const { pedidoId, adjuntoId } = await params
    const token = req.cookies.get("deligo_session")?.value
    if (!token) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401, headers: NO_STORE })
    }
    const session = await validateSession(token)
    if (!session) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 401, headers: NO_STORE })
    }

    const { access } = await verifyChatAccess(session.userId, session.userType, pedidoId)
    if (!access) return noEncontrado()

    const resultado = await obtenerAdjuntoParaDescarga({ pedidoId, adjuntoId })
    if (!resultado.ok) {
      if (resultado.motivo === "no_disponible") {
        return NextResponse.json(
          { error: "El adjunto no está disponible en este momento", code: "ADJUNTO_NO_DISPONIBLE" },
          { status: 503, headers: NO_STORE }
        )
      }
      return noEncontrado()
    }

    return new NextResponse(new Uint8Array(resultado.adjunto.bytes), {
      status: 200,
      headers: resultado.adjunto.headers,
    })
  } catch (error) {
    console.error("[Chat Adjunto GET] Error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
  }
}
