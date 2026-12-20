// T7-F19-C6 etapa 4 (diseño C6 §3.3, G1-A): inicio de la reautenticación con Google. APAGADA (404) salvo
// GOOGLE_REAUTH_AUTH_TIME_HABILITADA=1; ver src/lib/google-reautenticacion.ts para las condiciones de habilitación.
import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { SESSION_COOKIE_NAME } from "@/lib/auth"
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { resolverSesionCliente } from "@/lib/autenticacion-reciente"
import {
  crearSolicitudReautenticacion,
  GOOGLE_REAUTH_COOKIE,
  GOOGLE_REAUTH_TTL_SEGUNDOS,
  reautenticacionGoogleHabilitada,
  urlAutorizacionGoogle,
  urlCallbackReautenticacion,
} from "@/lib/google-reautenticacion"

const NO_STORE = { "Cache-Control": "private, no-store" } as const

export async function GET(req: NextRequest) {
  if (!reautenticacionGoogleHabilitada()) return NextResponse.json({ error: "No encontrado" }, { status: 404, headers: NO_STORE })
  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) return NextResponse.json({ error: "No disponible" }, { status: 503, headers: NO_STORE })

  const sesion = await resolverSesionCliente(req.cookies.get(SESSION_COOKIE_NAME)?.value)
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401, headers: NO_STORE })
  const rl = checkRateLimit("reautenticar", `${getClientIp(req)}:${sesion.clienteId}`)
  if (!rl.allowed) return rateLimitResponse(rl)

  const cliente = await db.cliente.findUnique({ where: { id: sesion.clienteId }, select: { email: true, googleId: true } })
  if (!cliente?.googleId) {
    return NextResponse.json({ error: "Tu cuenta no usa Google", code: "SIN_GOOGLE" }, { status: 409, headers: NO_STORE })
  }

  const solicitud = await crearSolicitudReautenticacion({ sesionId: sesion.sesionId, clienteId: sesion.clienteId })
  const res = NextResponse.redirect(
    urlAutorizacionGoogle({
      clientId,
      redirectUri: urlCallbackReautenticacion(req),
      state: solicitud.state,
      nonce: solicitud.nonce,
      codeChallenge: solicitud.codeChallenge,
      loginHint: cliente.email,
    }),
  )
  res.headers.set("Cache-Control", "private, no-store")
  res.cookies.set(GOOGLE_REAUTH_COOKIE, solicitud.cookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/cliente/reautenticar/google",
    maxAge: GOOGLE_REAUTH_TTL_SEGUNDOS,
  })
  return res
}
