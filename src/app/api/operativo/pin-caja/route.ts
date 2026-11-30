import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getOperationalAccountFromRequest } from "@/lib/auth"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { empleosConPinCaja, generarPinTitular, mostrarPinTitular, sesionOperativaReciente } from "@/lib/caja-pin-service"
import { cifradoPinDisponible } from "@/lib/caja-pin"

// ============================================
// T7-F2 — PIN personal de Caja del titular (sección privada de «Mi cuenta»)
// ============================================
// Sólo con la sesión operativa PERSONAL (cookie deligo_operativo_session): nunca la de terminal,
// la del dueño ni otra. Ver o (re)generar el PIN exige identidad verificada hace < 10 minutos
// (inicio de sesión o reverificación con contraseña o Google); si no, 403 REVERIFICACION_REQUERIDA.
// El PIN viaja sólo en la respuesta de «generar» / «mostrar» (no-store) y nunca se registra.

function noStore<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

export async function GET(req: NextRequest) {
  try {
    const account = await getOperationalAccountFromRequest(req)
    if (!account) return noStore(NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 }))
    const [empleos, reciente, cuenta] = await Promise.all([
      empleosConPinCaja(account.id),
      sesionOperativaReciente(req),
      db.cuentaOperativa.findUnique({ where: { id: account.id }, select: { password: true, googleId: true } }),
    ])
    return noStore(
      NextResponse.json({
        ok: true,
        disponible: cifradoPinDisponible(),
        identidadReciente: reciente,
        metodosReverificacion: { contrasena: Boolean(cuenta?.password), google: Boolean(cuenta?.googleId) },
        empleos: empleos
          .filter((e) => e.areaCaja)
          .map((e) => ({
            empleadoId: e.empleadoId,
            negocioNombre: e.negocioNombre,
            tienePin: Boolean(e.pinVigente),
            generadoEn: e.pinVigente?.generadoEn ?? null,
          })),
      })
    )
  } catch (error) {
    console.error("[PinCaja] GET:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error interno del servidor" }, { status: 500 }))
  }
}

export async function POST(req: NextRequest) {
  try {
    const account = await getOperationalAccountFromRequest(req)
    if (!account) return noStore(NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 }))

    const rl = checkRateLimit("cajaPinTitular", createRateLimitKey(getClientIp(req), account.id))
    if (!rl.allowed) return noStore(rateLimitResponse(rl, "Demasiados intentos. Intentá de nuevo más tarde."))

    const body = (await req.json().catch(() => null)) as { accion?: unknown; empleadoId?: unknown } | null
    const accion = body?.accion
    const empleadoId = typeof body?.empleadoId === "string" ? body.empleadoId : ""
    if ((accion !== "generar" && accion !== "mostrar") || !empleadoId) {
      return noStore(NextResponse.json({ ok: false, error: "Solicitud inválida" }, { status: 400 }))
    }

    if (!(await sesionOperativaReciente(req))) {
      return noStore(
        NextResponse.json(
          { ok: false, code: "REVERIFICACION_REQUERIDA", error: "Por seguridad, confirmá tu identidad para ver o generar tu PIN." },
          { status: 403 }
        )
      )
    }

    const result = accion === "generar" ? await generarPinTitular(account.id, empleadoId) : await mostrarPinTitular(account.id, empleadoId)
    if (!result.ok) return noStore(NextResponse.json({ ok: false, error: result.error }, { status: result.status }))
    return noStore(NextResponse.json({ ok: true, pin: result.pin, generadoEn: result.generadoEn }))
  } catch (error) {
    console.error("[PinCaja] POST:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error interno del servidor" }, { status: 500 }))
  }
}
