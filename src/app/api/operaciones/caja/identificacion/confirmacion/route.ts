import { NextRequest, NextResponse } from "next/server"
import { requireOperacionesArea } from "@/lib/operaciones-terminal-access"
import { confirmarOperacionSensible } from "@/lib/caja-terminal-identificacion"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { safeErrorForLog } from "@/lib/log-safe-error"

// ============================================
// T7-F2 — POST /api/operaciones/caja/identificacion/confirmacion
// ============================================
// { identificacionId, contexto, pin }: el MISMO responsable identificado en ESTA sesión de
// terminal confirma con su PIN UNA operación sensible (cierre de turno, egreso, retiro personal,
// devolución o cambio, anticipo en efectivo, pago a proveedor) durante 2 minutos. Mismos límites
// de intentos que la identificación. No otorga permisos: cada ruta sigue exigiendo los suyos.

const NO_STORE = { "Cache-Control": "private, no-store" } as const

export async function POST(req: NextRequest) {
  try {
    const auth = await requireOperacionesArea(req, "caja")
    if (!auth.ok) return auth.response
    const rl = checkRateLimit("cajaTerminalPin", createRateLimitKey(getClientIp(req), auth.context.terminal.id))
    if (!rl.allowed) return rateLimitResponse(rl, "Demasiados intentos. Intentá de nuevo más tarde.")
    const body = (await req.json().catch(() => null)) as { identificacionId?: unknown; contexto?: unknown; pin?: unknown } | null
    const identificacionId = typeof body?.identificacionId === "string" ? body.identificacionId : ""
    const result = await confirmarOperacionSensible(auth.context, identificacionId, body?.contexto, body?.pin)
    if (!result.ok) {
      return NextResponse.json({ ok: false, code: result.code, error: result.error }, { status: result.status, headers: NO_STORE })
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (error) {
    console.error("[CajaTerminal] confirmar:", safeErrorForLog(error))
    return NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500, headers: NO_STORE })
  }
}
