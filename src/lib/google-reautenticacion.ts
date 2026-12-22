// T7-F19-C6 etapa 4 (diseño C6 §3.3, G1-A): reautenticación con Google basada en `auth_time` del `id_token`.
//
// ESTADO: preparada y probada con datos simulados, APAGADA. Las rutas responden 404 salvo que
// GOOGLE_REAUTH_AUTH_TIME_HABILITADA=1, y esa variable no se configura hasta que (1) la marca esté verificada en Google,
// (2) «Session age claims» esté activo y (3) una prueba real (MC6-0) confirme que `auth_time` llega en el flujo con
// código. La URI del callback tampoco está registrada en el cliente OAuth.
//
// Reglas de validación del `id_token` (todas obligatorias):
//   firma RS256 con las claves de Google; `iss` de Google; `aud` = client id; `azp` = client id si viene; `exp` futuro
//   (lo comprueba jose, con 60 s de tolerancia); `iat` numérico y no futuro (60 s); `nonce` igual al guardado (tiempo
//   constante); `sub` = googleId de la cuenta; `email_verified` = true; `auth_time` entero, no futuro (60 s) y de
//   hace 10 minutos o menos. NUNCA se usa `iat`, la creación de la sesión ni el consentimiento en lugar de `auth_time`.
import { createHash, randomBytes, timingSafeEqual } from "crypto"
import type { NextRequest } from "next/server"
import { jwtVerify, SignJWT, type JWTVerifyGetKey, type KeyLike } from "jose"
import { TOLERANCIA_RELOJ_SEGUNDOS, VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS } from "@/lib/autenticacion-reciente"

export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"]
export const GOOGLE_REAUTH_COOKIE = "deligo_google_reauth"
export const GOOGLE_REAUTH_TTL_SEGUNDOS = 600
const KIND = "google-reautenticacion"
const ISSUER = "deligo:google-reauth"

export function reautenticacionGoogleHabilitada(): boolean {
  return process.env.GOOGLE_REAUTH_AUTH_TIME_HABILITADA === "1"
}

export type MotivoRechazoIdToken =
  | "TOKEN_INVALIDO"
  | "EXP"
  | "AZP"
  | "IAT"
  | "NONCE"
  | "SUB"
  | "EMAIL_NO_VERIFICADO"
  | "AUTH_TIME_AUSENTE"
  | "AUTH_TIME_FUTURO"
  | "AUTH_TIME_VIEJO"

export type ResultadoIdToken = { ok: true; authTimeSegundos: number } | { ok: false; motivo: MotivoRechazoIdToken }

function igualesEnTiempoConstante(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest()
  const hb = createHash("sha256").update(b).digest()
  return timingSafeEqual(ha, hb) && a.length === b.length
}

export async function validarIdTokenReautenticacion(
  idToken: string,
  opciones: {
    clientId: string
    nonce: string
    googleId: string
    claves: JWTVerifyGetKey | KeyLike
    ahoraSegundos?: number
  },
): Promise<ResultadoIdToken> {
  const ahora = opciones.ahoraSegundos ?? Math.floor(Date.now() / 1000)
  let payload: Record<string, unknown>
  try {
    const verificado = await jwtVerify(idToken, opciones.claves as JWTVerifyGetKey, {
      algorithms: ["RS256"],
      issuer: GOOGLE_ISSUERS,
      audience: opciones.clientId,
      clockTolerance: TOLERANCIA_RELOJ_SEGUNDOS,
      currentDate: new Date(ahora * 1000),
      // H3: jose sólo valida exp si viene; un id_token de Google siempre lo trae, así que su ausencia se rechaza.
      requiredClaims: ["exp", "iat", "iss", "aud", "sub"],
    })
    payload = verificado.payload as Record<string, unknown>
  } catch {
    return { ok: false, motivo: "TOKEN_INVALIDO" }
  }
  // H3, defensa en profundidad (no depende del comportamiento de la biblioteca): exp numérico, finito y no vencido.
  const exp = payload.exp
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= ahora - TOLERANCIA_RELOJ_SEGUNDOS) {
    return { ok: false, motivo: "EXP" }
  }
  if (payload.azp !== undefined && payload.azp !== opciones.clientId) return { ok: false, motivo: "AZP" }
  if (typeof payload.iat !== "number" || payload.iat > ahora + TOLERANCIA_RELOJ_SEGUNDOS) return { ok: false, motivo: "IAT" }
  if (typeof payload.nonce !== "string" || !igualesEnTiempoConstante(payload.nonce, opciones.nonce)) {
    return { ok: false, motivo: "NONCE" }
  }
  if (typeof payload.sub !== "string" || payload.sub !== opciones.googleId) return { ok: false, motivo: "SUB" }
  if (payload.email_verified !== true) return { ok: false, motivo: "EMAIL_NO_VERIFICADO" }
  const authTime = payload.auth_time
  if (typeof authTime !== "number" || !Number.isSafeInteger(authTime) || authTime <= 0) {
    return { ok: false, motivo: "AUTH_TIME_AUSENTE" }
  }
  if (authTime > ahora + TOLERANCIA_RELOJ_SEGUNDOS) return { ok: false, motivo: "AUTH_TIME_FUTURO" }
  if (ahora - authTime > VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS) return { ok: false, motivo: "AUTH_TIME_VIEJO" }
  return { ok: true, authTimeSegundos: authTime }
}

// ---------------------------------------------------------------------------------------------------------
// Solicitud: state, nonce y PKCE en una cookie httpOnly firmada, atada a la sesión de cuenta y al cliente.
// ---------------------------------------------------------------------------------------------------------

function secreto(): Uint8Array {
  const valor = process.env.GOOGLE_OAUTH_PENDING_SECRET?.trim()
  if (!valor || valor.length < 32) throw new Error("GOOGLE_OAUTH_PENDING_SECRET is missing or too short")
  return new TextEncoder().encode(valor)
}

const aleatorio = () => randomBytes(32).toString("base64url")
const huellaSesion = (sesionId: string) => createHash("sha256").update(`reauth:${sesionId}`).digest("base64url")

export interface SolicitudReautenticacion {
  state: string
  nonce: string
  codeVerifier: string
  codeChallenge: string
  cookie: string
}

export async function crearSolicitudReautenticacion(
  { sesionId, clienteId }: { sesionId: string; clienteId: string },
  ahoraSegundos = Math.floor(Date.now() / 1000),
): Promise<SolicitudReautenticacion> {
  const state = aleatorio()
  const nonce = aleatorio()
  const codeVerifier = aleatorio()
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url")
  const cookie = await new SignJWT({ kind: KIND, sid: huellaSesion(sesionId), cid: clienteId, state, nonce, cv: codeVerifier })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(ISSUER)
    .setIssuedAt(ahoraSegundos)
    .setExpirationTime(ahoraSegundos + GOOGLE_REAUTH_TTL_SEGUNDOS)
    .sign(secreto())
  return { state, nonce, codeVerifier, codeChallenge, cookie }
}

/** Devuelve nonce y verificador sólo si la cookie es válida, vigente, del mismo state, sesión y cliente. */
export async function leerSolicitudReautenticacion(
  cookie: string | undefined,
  { state, sesionId, clienteId }: { state: string | null; sesionId: string; clienteId: string },
  ahoraSegundos = Math.floor(Date.now() / 1000),
): Promise<{ nonce: string; codeVerifier: string } | null> {
  if (!cookie || cookie.length > 4096 || !state) return null
  try {
    const { payload } = await jwtVerify(cookie, secreto(), {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: ISSUER,
      currentDate: new Date(ahoraSegundos * 1000),
    })
    if (payload.kind !== KIND) return null
    if (typeof payload.state !== "string" || !igualesEnTiempoConstante(payload.state, state)) return null
    if (payload.sid !== huellaSesion(sesionId) || payload.cid !== clienteId) return null
    if (typeof payload.nonce !== "string" || typeof payload.cv !== "string") return null
    return { nonce: payload.nonce, codeVerifier: payload.cv }
  } catch {
    return null
  }
}

/** URI de vuelta (todavía NO registrada en el cliente OAuth; se registra al habilitar G1-A). */
export function urlCallbackReautenticacion(req: NextRequest): string {
  const base = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || req.nextUrl.origin
  return `${base.replace(/\/$/, "")}/api/cliente/reautenticar/google/callback`
}

export function urlAutorizacionGoogle({
  clientId,
  redirectUri,
  state,
  nonce,
  codeChallenge,
  loginHint,
}: {
  clientId: string
  redirectUri: string
  state: string
  nonce: string
  codeChallenge: string
  loginHint: string
}): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth")
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", "openid email")
  url.searchParams.set("prompt", "select_account")
  url.searchParams.set("login_hint", loginHint)
  url.searchParams.set("state", state)
  url.searchParams.set("nonce", nonce)
  url.searchParams.set("code_challenge", codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("claims", JSON.stringify({ id_token: { auth_time: { essential: true } } }))
  return url.toString()
}
