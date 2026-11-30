import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import {
  createOperationalSession,
  deleteOperationalSession,
  evaluatePasswordHash,
  getOperationalAccountFromRequest,
  OPERATIONAL_SESSION_COOKIE_NAME,
  SESSION_DURATION_HOURS,
} from "@/lib/auth"
import { auditLog } from "@/lib/audit"
import { checkLoginAccountThrottle, clearLoginFailures, LOGIN_THROTTLE_MESSAGE, loginThrottleKey, recordLoginFailure } from "@/lib/auth-login-throttle"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { safeErrorForLog } from "@/lib/log-safe-error"

// ============================================
// T7-F2 — Reverificación con CONTRASEÑA para ver o regenerar el PIN de Caja
// ============================================
// Exige la sesión operativa personal vigente y la contraseña de ESA misma cuenta. Usa el MISMO
// limitador persistente que el login por contraseña (misma clave por email), así que no sirve
// para eludirlo. Si es correcta, ROTA la sesión (nueva sesión, la anterior se borra): la sesión
// nueva queda «reciente» durante 10 minutos. Las cuentas sólo de Google reverifican con Google
// (/api/operativo/auth/google?mode=reverificar); nunca se les exige crear una contraseña.

function noStore<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

export async function POST(req: NextRequest) {
  try {
    const account = await getOperationalAccountFromRequest(req)
    if (!account) return noStore(NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 }))

    const ip = getClientIp(req)
    const rl = checkRateLimit("cajaPinTitular", createRateLimitKey(ip, account.id))
    if (!rl.allowed) return noStore(rateLimitResponse(rl, LOGIN_THROTTLE_MESSAGE))

    const body = (await req.json().catch(() => null)) as { password?: unknown } | null
    const password = typeof body?.password === "string" ? body.password : ""
    if (!password) return noStore(NextResponse.json({ ok: false, error: "Ingresá tu contraseña" }, { status: 400 }))

    const cuenta = await db.cuentaOperativa.findFirst({
      where: { id: account.id, activo: true, eliminado: false },
      select: { id: true, email: true, password: true },
    })
    if (!cuenta?.password) {
      return noStore(NextResponse.json({ ok: false, error: "Tu cuenta no usa contraseña: confirmá con Google." }, { status: 400 }))
    }

    const throttleKey = loginThrottleKey("cuenta_operativa", cuenta.email.trim().toLowerCase())
    const throttle = await checkLoginAccountThrottle(throttleKey)
    if (!throttle.allowed) return noStore(rateLimitResponse({ retryAfterMs: throttle.retryAfterMs }, LOGIN_THROTTLE_MESSAGE))

    const evaluation = await evaluatePasswordHash(password, cuenta.password)
    if (!evaluation.valid) {
      const fallo = await recordLoginFailure(throttleKey)
      if (fallo?.throttled) return noStore(rateLimitResponse({ retryAfterMs: fallo.retryAfterMs }, LOGIN_THROTTLE_MESSAGE))
      return noStore(NextResponse.json({ ok: false, error: "Contraseña incorrecta" }, { status: 401 }))
    }
    if (throttle.hadActiveFailures) await clearLoginFailures(throttleKey)

    const anterior = req.cookies.get(OPERATIONAL_SESSION_COOKIE_NAME)?.value
    const nuevo = await createOperationalSession(cuenta.id)
    if (anterior) await deleteOperationalSession(anterior)
    await auditLog({
      userId: cuenta.id,
      userType: "cuenta_operativa",
      accion: "operativo.identidad_reverificada",
      recurso: "cuenta_operativa",
      recursoId: cuenta.id,
      detalle: { metodo: "contrasena", motivo: "pin_caja" },
      ip,
    })

    const response = NextResponse.json({ ok: true })
    response.cookies.set(OPERATIONAL_SESSION_COOKIE_NAME, nuevo, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_DURATION_HOURS * 60 * 60,
    })
    return noStore(response)
  } catch (error) {
    console.error("[PinCaja] reverificar:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error interno del servidor" }, { status: 500 }))
  }
}
