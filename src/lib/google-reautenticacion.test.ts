// T7-F19-C6 etapa 4 (diseño C6 §3.3, G1-A): validación del id_token de la reautenticación con Google, con claves y
// tokens SIMULADOS (nunca Google real). La vía queda apagada hasta verificar la marca y comprobar `auth_time` en el
// flujo real (MC6-0); estas pruebas fijan las reglas, no certifican la vía.
import { beforeAll, describe, expect, test } from "bun:test"
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from "jose"
import { NextRequest } from "next/server"
import {
  crearSolicitudReautenticacion,
  leerSolicitudReautenticacion,
  reautenticacionGoogleHabilitada,
  urlAutorizacionGoogle,
  validarIdTokenReautenticacion,
} from "@/lib/google-reautenticacion"

const CLIENT_ID = "cliente-prueba.apps.googleusercontent.com"
const GOOGLE_ID = "108000000000000000001"
const NONCE = "nonce-de-prueba-1234567890"
const AHORA = 1_800_000_000

let privada: KeyLike
let publica: KeyLike
let otraPrivada: KeyLike

beforeAll(async () => {
  process.env.GOOGLE_OAUTH_PENDING_SECRET = "secreto-de-prueba-de-al-menos-32-caracteres!!"
  ;({ privateKey: privada, publicKey: publica } = await generateKeyPair("RS256"))
  ;({ privateKey: otraPrivada } = await generateKeyPair("RS256"))
  await exportJWK(publica)
})

async function idToken(cambios: Record<string, unknown> = {}, { clave = privada, alg = "RS256" }: { clave?: KeyLike | Uint8Array; alg?: string } = {}) {
  const base: Record<string, unknown> = {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    azp: CLIENT_ID,
    sub: GOOGLE_ID,
    email_verified: true,
    nonce: NONCE,
    iat: AHORA - 5,
    exp: AHORA + 3600,
    auth_time: AHORA - 30,
  }
  const claims = { ...base, ...cambios }
  for (const [k, v] of Object.entries(claims)) if (v === undefined) delete claims[k]
  return new SignJWT(claims).setProtectedHeader({ alg, kid: "k1" }).sign(clave)
}

const validar = (token: string, extra: Partial<Parameters<typeof validarIdTokenReautenticacion>[1]> = {}) =>
  validarIdTokenReautenticacion(token, { clientId: CLIENT_ID, nonce: NONCE, googleId: GOOGLE_ID, claves: publica, ahoraSegundos: AHORA, ...extra })

describe("G1 · id_token", () => {
  test("G1.1 válido: devuelve auth_time", async () => {
    expect(await validar(await idToken())).toEqual({ ok: true, authTimeSegundos: AHORA - 30 })
  })

  test("G1.2 sin auth_time se rechaza aunque iat sea reciente (iat nunca lo reemplaza)", async () => {
    expect(await validar(await idToken({ auth_time: undefined, iat: AHORA }))).toEqual({ ok: false, motivo: "AUTH_TIME_AUSENTE" })
  })

  test("G1.3 auth_time de 601 s: viejo; 600 s: vale", async () => {
    expect(await validar(await idToken({ auth_time: AHORA - 601 }))).toEqual({ ok: false, motivo: "AUTH_TIME_VIEJO" })
    expect((await validar(await idToken({ auth_time: AHORA - 600 }))).ok).toBe(true)
  })

  test("G1.4 auth_time más de 60 s en el futuro, no numérico o fraccionario: rechazado", async () => {
    expect(await validar(await idToken({ auth_time: AHORA + 61 }))).toEqual({ ok: false, motivo: "AUTH_TIME_FUTURO" })
    expect(await validar(await idToken({ auth_time: String(AHORA) }))).toEqual({ ok: false, motivo: "AUTH_TIME_AUSENTE" })
    expect(await validar(await idToken({ auth_time: AHORA - 1.5 }))).toEqual({ ok: false, motivo: "AUTH_TIME_AUSENTE" })
  })

  test("G1.5 nonce, sub, email_verified y azp distintos: rechazados", async () => {
    expect(await validar(await idToken({ nonce: "otro" }))).toEqual({ ok: false, motivo: "NONCE" })
    expect(await validar(await idToken({ nonce: undefined }))).toEqual({ ok: false, motivo: "NONCE" })
    expect(await validar(await idToken({ sub: "otra-cuenta" }))).toEqual({ ok: false, motivo: "SUB" })
    expect(await validar(await idToken({ email_verified: false }))).toEqual({ ok: false, motivo: "EMAIL_NO_VERIFICADO" })
    expect(await validar(await idToken({ email_verified: "true" }))).toEqual({ ok: false, motivo: "EMAIL_NO_VERIFICADO" })
    expect(await validar(await idToken({ azp: "otro-cliente" }))).toEqual({ ok: false, motivo: "AZP" })
  })

  test("G1.6 iat futuro: rechazado", async () => {
    expect(await validar(await idToken({ iat: AHORA + 120 }))).toEqual({ ok: false, motivo: "IAT" })
  })

  test("G1.8 (H3) exp obligatorio: sin exp, vencido, no numérico, nulo o no finito: rechazado", async () => {
    for (const exp of [undefined, AHORA - 61, String(AHORA + 3600), null, true, [AHORA + 3600]]) {
      expect((await validar(await idToken({ exp }))).ok).toBe(false)
    }
    // sin exp: lo rechaza la verificación del JWT antes que cualquier otra regla
    expect(await validar(await idToken({ exp: undefined }))).toEqual({ ok: false, motivo: "TOKEN_INVALIDO" })
    // el borde: dentro de la tolerancia de reloj (60 s) todavía vale; pasada, no
    expect((await validar(await idToken({ exp: AHORA - 30 }))).ok).toBe(true)
    expect((await validar(await idToken({ exp: AHORA - 61 }))).ok).toBe(false)
  })

  test("G1.9 (H3) los demás claims obligatorios ausentes o inválidos: rechazados", async () => {
    const casos: Array<Record<string, unknown>> = [
      { iss: undefined }, { iss: "accounts.google.com.evil" }, { iss: 1 },
      { aud: undefined }, { aud: ["otro-cliente"] }, { aud: 1 },
      { sub: undefined }, { sub: 123 }, { sub: "" },
      { iat: undefined }, { iat: String(AHORA) }, { iat: null },
      { nonce: undefined }, { nonce: 1 }, { nonce: "" },
      { email_verified: undefined }, { email_verified: 1 },
      { azp: 1 }, { azp: "" },
      { auth_time: undefined }, { auth_time: null }, { auth_time: 0 }, { auth_time: -5 },
    ]
    for (const cambio of casos) {
      const r = await validar(await idToken(cambio))
      if (r.ok) throw new Error("aceptó un token con " + JSON.stringify(cambio))
    }
    // ninguna de las fechas de la sesión o del consentimiento reemplaza a auth_time: sin auth_time, nunca vale
    expect(await validar(await idToken({ auth_time: undefined, iat: AHORA - 1 }))).toEqual({ ok: false, motivo: "AUTH_TIME_AUSENTE" })
  })

  test("G1.7 firma, emisor, audiencia, vencimiento y algoritmo: TOKEN_INVALIDO", async () => {
    const invalido = { ok: false, motivo: "TOKEN_INVALIDO" } as const
    expect(await validar(await idToken({}, { clave: otraPrivada }))).toEqual(invalido)
    expect(await validar(await idToken({ iss: "https://evil.example" }))).toEqual(invalido)
    expect(await validar(await idToken({ aud: "otro-cliente" }))).toEqual(invalido)
    expect(await validar(await idToken({ exp: AHORA - 120 }))).toEqual(invalido)
    expect(await validar(await idToken({}, { clave: new TextEncoder().encode("x".repeat(32)), alg: "HS256" }))).toEqual(invalido)
    expect(await validar("no-es-un-jwt")).toEqual(invalido)
  })
})

describe("G2 · solicitud firmada (state, nonce, PKCE)", () => {
  const sesion = { sesionId: "ses-1", clienteId: "cli-1" }

  test("G2.1 misma sesión, cliente y state: devuelve nonce y verificador", async () => {
    const s = await crearSolicitudReautenticacion(sesion, AHORA)
    expect(await leerSolicitudReautenticacion(s.cookie, { ...sesion, state: s.state }, AHORA + 10))
      .toEqual({ nonce: s.nonce, codeVerifier: s.codeVerifier })
  })

  test("G2.2 otra sesión, otro cliente, otro state, sin state o vencida: null", async () => {
    const s = await crearSolicitudReautenticacion(sesion, AHORA)
    expect(await leerSolicitudReautenticacion(s.cookie, { ...sesion, sesionId: "ses-2", state: s.state }, AHORA)).toBeNull()
    expect(await leerSolicitudReautenticacion(s.cookie, { ...sesion, clienteId: "cli-2", state: s.state }, AHORA)).toBeNull()
    expect(await leerSolicitudReautenticacion(s.cookie, { ...sesion, state: "otro" }, AHORA)).toBeNull()
    expect(await leerSolicitudReautenticacion(s.cookie, { ...sesion, state: null }, AHORA)).toBeNull()
    expect(await leerSolicitudReautenticacion(s.cookie, { ...sesion, state: s.state }, AHORA + 601)).toBeNull()
    expect(await leerSolicitudReautenticacion(undefined, { ...sesion, state: s.state }, AHORA)).toBeNull()
  })

  test("G2.3 la URL pide auth_time esencial, PKCE S256, nonce, sólo openid email y select_account", async () => {
    const s = await crearSolicitudReautenticacion(sesion, AHORA)
    const url = new URL(urlAutorizacionGoogle({
      clientId: CLIENT_ID, redirectUri: "https://x.test/cb", state: s.state, nonce: s.nonce, codeChallenge: s.codeChallenge, loginHint: "a@b.test",
    }))
    expect(url.searchParams.get("scope")).toBe("openid email")
    expect(url.searchParams.get("prompt")).toBe("select_account")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.searchParams.get("nonce")).toBe(s.nonce)
    expect(JSON.parse(url.searchParams.get("claims")!)).toEqual({ id_token: { auth_time: { essential: true } } })
  })
})

describe("G3 · apagada por defecto", () => {
  test("G3.1 sin GOOGLE_REAUTH_AUTH_TIME_HABILITADA=1 las dos rutas responden 404", async () => {
    delete process.env.GOOGLE_REAUTH_AUTH_TIME_HABILITADA
    expect(reautenticacionGoogleHabilitada()).toBe(false)
    const inicio = (await import("@/app/api/cliente/reautenticar/google/route")).GET
    const vuelta = (await import("@/app/api/cliente/reautenticar/google/callback/route")).GET
    expect((await inicio(new NextRequest("http://localhost/api/cliente/reautenticar/google"))).status).toBe(404)
    expect((await vuelta(new NextRequest("http://localhost/api/cliente/reautenticar/google/callback?code=x&state=y"))).status).toBe(404)
  })
})
