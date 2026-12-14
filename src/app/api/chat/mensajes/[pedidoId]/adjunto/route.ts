import { NextRequest, NextResponse } from "next/server"
import { validateSession } from "@/lib/auth"
import { verifyChatAccess } from "@/lib/chat-acceso-cuenta"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { autoridadCuenta } from "@/lib/adjuntos-chat/actores"
import { avisarAdjuntoCuenta, mensajeProyectado } from "@/lib/adjuntos-chat/avisos"
import { respuestaFalloSubida } from "@/lib/adjuntos-chat/respuesta"
import { subirAdjuntoChat } from "@/lib/adjuntos-chat/subida"

// ============================================
// T7-F19-C3-A1 — adjunto privado del chat de la cuenta (Cliente y dueño), diseño §3.1, §3.2 y §3.9
// ============================================
// Un multipart por adjunto (`file` y `texto` opcional) con el encabezado Idempotency-Key (UUID v4). Autorización
// barata acá (sesión y verifyChatAccess, la misma regla del chat); la autoridad real se revalida dentro de cada
// transacción de la subida. El archivo se procesa en el hijo, se guarda en el almacén privado y se vincula al
// mensaje de forma atómica. La respuesta lleva sólo la proyección permitida: nunca una URL.

const NO_STORE = { "Cache-Control": "private, no-store" }

export async function POST(req: NextRequest, { params }: { params: Promise<{ pedidoId: string }> }) {
  try {
    const { pedidoId } = await params
    const token = req.cookies.get("deligo_session")?.value
    if (!token) return NextResponse.json({ error: "No autenticado" }, { status: 401, headers: NO_STORE })
    const session = await validateSession(token)
    if (!session) return NextResponse.json({ error: "Sesión inválida" }, { status: 401, headers: NO_STORE })
    const { userId, userType } = session
    if (userType !== "cliente" && userType !== "negocio") {
      return NextResponse.json({ error: "Sin acceso a este chat" }, { status: 403, headers: NO_STORE })
    }
    const acceso = await verifyChatAccess(userId, userType, pedidoId)
    if (!acceso.access || !acceso.pedido) {
      return NextResponse.json({ error: acceso.reason || "Sin acceso a este chat" }, { status: 403, headers: NO_STORE })
    }
    if (acceso.pedido.estado === "entregado" || acceso.pedido.estado === "cancelado") {
      return NextResponse.json({ error: "No se puede chatear en un pedido finalizado" }, { status: 400, headers: NO_STORE })
    }

    const r = await subirAdjuntoChat(req, { pedidoId, autoridad: autoridadCuenta({ token, userId, userType }) })
    if (!r.ok) return respuestaFalloSubida(r)

    const mensaje = await mensajeProyectado(r.mensajeId)
    if (!mensaje) return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
    if (r.nuevo) await avisarAdjuntoCuenta({ mensaje, userType, texto: r.texto, tipo: r.tipo })
    return NextResponse.json({ ok: true, mensaje }, { status: r.nuevo ? 201 : 200, headers: NO_STORE })
  } catch (error) {
    console.error("[Chat Adjunto POST] Error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
  }
}
