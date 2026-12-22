// T7-F19-C6 etapa 4 (diseño C6 §3.3, G1-A): vuelta de Google. APAGADA (404) salvo GOOGLE_REAUTH_AUTH_TIME_HABILITADA=1.
// Valida la solicitud firmada (state, sesión y cliente), canjea el código con PKCE, valida el id_token con las claves
// de Google y registra la evidencia `google` con `auth_time`. No lee userinfo, no crea ni rota la sesión y no toca
// otras cookies (la invitada queda intacta). Nunca usa iat, la creación de la sesión ni el consentimiento.
import { NextResponse, type NextRequest } from "next/server"
import { createRemoteJWKSet } from "jose"
import { db } from "@/lib/db"
import { SESSION_COOKIE_NAME } from "@/lib/auth"
import { checkRateLimit, getClientIp } from "@/lib/rate-limit"
import {
  AutenticacionGoogleNoReciente,
  IdentidadGoogleNoCoincide,
  registrarAutenticacionConGoogle,
  resolverSesionCliente,
  SesionSinEvidenciaPosible,
} from "@/lib/autenticacion-reciente"
import {
  GOOGLE_REAUTH_COOKIE,
  leerSolicitudReautenticacion,
  reautenticacionGoogleHabilitada,
  urlCallbackReautenticacion,
  validarIdTokenReautenticacion,
} from "@/lib/google-reautenticacion"
import { safeErrorForLog } from "@/lib/log-safe-error"

const CLAVES_GOOGLE = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"))

function volver(req: NextRequest, resultado: string) {
  const res = NextResponse.redirect(new URL(`/cliente?reautenticacion=${resultado}`, req.nextUrl.origin))
  res.headers.set("Cache-Control", "private, no-store")
  res.cookies.set(GOOGLE_REAUTH_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/cliente/reautenticar/google", maxAge: 0 })
  return res
}

export async function GET(req: NextRequest) {
  if (!reautenticacionGoogleHabilitada()) return NextResponse.json({ error: "No encontrado" }, { status: 404 })
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) return volver(req, "no_disponible")

  const sesion = await resolverSesionCliente(req.cookies.get(SESSION_COOKIE_NAME)?.value)
  if (!sesion) return volver(req, "sesion")
  if (!checkRateLimit("reautenticar", `${getClientIp(req)}:${sesion.clienteId}`).allowed) return volver(req, "limite")

  const params = req.nextUrl.searchParams
  const solicitud = await leerSolicitudReautenticacion(req.cookies.get(GOOGLE_REAUTH_COOKIE)?.value, {
    state: params.get("state"),
    sesionId: sesion.sesionId,
    clienteId: sesion.clienteId,
  })
  const code = params.get("code")
  if (!solicitud || !code) return volver(req, "solicitud")

  const cliente = await db.cliente.findUnique({ where: { id: sesion.clienteId }, select: { googleId: true } })
  if (!cliente?.googleId) return volver(req, "sin_google")

  let idToken: unknown
  try {
    const respuesta = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: urlCallbackReautenticacion(req),
        grant_type: "authorization_code",
        code_verifier: solicitud.codeVerifier,
      }),
    })
    if (!respuesta.ok) return volver(req, "canje")
    idToken = ((await respuesta.json()) as { id_token?: unknown }).id_token
  } catch (error) {
    console.error("[Reautenticar Google] Canje falló:", safeErrorForLog(error))
    return volver(req, "canje")
  }
  if (typeof idToken !== "string") return volver(req, "canje")

  const validacion = await validarIdTokenReautenticacion(idToken, {
    clientId,
    nonce: solicitud.nonce,
    googleId: cliente.googleId,
    claves: CLAVES_GOOGLE,
  })
  if (!validacion.ok) {
    const viejo = validacion.motivo === "AUTH_TIME_VIEJO"
    return volver(req, validacion.motivo === "AUTH_TIME_AUSENTE" ? "auth_time_ausente" : viejo ? "auth_time_viejo" : "token")
  }

  // Una sola transacción (la abre registrarAutenticacionConGoogle): cliente e identidad Google, sesión, ventana de
  // auth_time con la hora posterior a los bloqueos, inserción y purga.
  try {
    await registrarAutenticacionConGoogle(db, {
      sesionId: sesion.sesionId,
      clienteId: sesion.clienteId,
      googleId: cliente.googleId,
      authTimeSegundos: validacion.authTimeSegundos,
    })
  } catch (error) {
    if (error instanceof AutenticacionGoogleNoReciente) return volver(req, "auth_time_viejo")
    if (error instanceof IdentidadGoogleNoCoincide) return volver(req, "sin_google")
    if (error instanceof SesionSinEvidenciaPosible) return volver(req, "sesion")
    console.error("[Reautenticar Google] Evidencia falló:", safeErrorForLog(error))
    return volver(req, "error")
  }
  return volver(req, "ok")
}
