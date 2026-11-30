import { NextRequest, NextResponse } from "next/server"
import { requireOperacionesArea } from "@/lib/operaciones-terminal-access"
import { finalizarIdentificacionSesion, identificarResponsable } from "@/lib/caja-terminal-identificacion"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { safeErrorForLog } from "@/lib/log-safe-error"

// ============================================
// T7-F2 — identificación del responsable en la terminal de Caja
// ============================================
// POST { empleadoId, pin }: el servidor verifica el PIN personal (límites por empleado, en todas
// las terminales, y por terminal) y deja la identificación activa atada a ESTA sesión de
// terminal. Cambiar de responsable es identificar a otra persona con SU PIN: la identificación
// anterior termina, sin tocar turnos, montos, carritos ni operaciones pendientes.
// DELETE: «Salir»; termina la identificación activa de esta sesión de terminal.
// Nunca crea una sesión personal ni lee la cookie del dueño o la personal.

const NO_STORE = { "Cache-Control": "private, no-store" } as const

export async function POST(req: NextRequest) {
  try {
    const auth = await requireOperacionesArea(req, "caja")
    if (!auth.ok) return auth.response
    const rl = checkRateLimit("cajaTerminalPin", createRateLimitKey(getClientIp(req), auth.context.terminal.id))
    if (!rl.allowed) return rateLimitResponse(rl, "Demasiados intentos. Intentá de nuevo más tarde.")
    const body = (await req.json().catch(() => null)) as { empleadoId?: unknown; pin?: unknown } | null
    const result = await identificarResponsable(auth.context, body?.empleadoId, body?.pin)
    if (!result.ok) {
      return NextResponse.json({ ok: false, code: result.code, error: result.error }, { status: result.status, headers: NO_STORE })
    }
    return NextResponse.json({ ok: true, identificacionId: result.identificacionId }, { headers: NO_STORE })
  } catch (error) {
    console.error("[CajaTerminal] identificar:", safeErrorForLog(error))
    return NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500, headers: NO_STORE })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireOperacionesArea(req, "caja")
    if (!auth.ok) return auth.response
    await finalizarIdentificacionSesion(auth.context, "salida")
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (error) {
    console.error("[CajaTerminal] salir:", safeErrorForLog(error))
    return NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500, headers: NO_STORE })
  }
}
