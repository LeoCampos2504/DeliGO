// ============================================================================================================
// T7-F19-C6 etapa 4 — evidencia de autenticación reciente sobre PostgreSQL real (diseño C6 §2.2, §3.1–§3.4)
// ============================================================================================================
// Cubre: registro y lectura atados a la sesión Y al cliente (sesiones y cuentas cruzadas, tipo de actor, sesión
// vencida), el límite de 10 minutos con la hora de la base, la desaparición con la sesión (logout, revocación,
// restablecimiento de contraseña y borrado), la purga de 24 h, el bloqueo FOR SHARE contra un logout concurrente, el
// `auth_time` de Google (viejo, futuro, nunca iat), la ruta POST /api/cliente/reautenticar (origen, sesión,
// contraseña, cuenta sólo Google, fuerza bruta compartida con el login, sin tocar cookies) y el login real con
// contraseña, que deja evidencia para la sesión que crea.
//
// Sólo contra la base efímera (mismas guardas que las demás integraciones).
// ============================================================================================================

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import { readFileSync } from "fs"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import type { Prisma } from "@prisma/client"
import { createSession, createSessionWithClient, evaluatePasswordHash, findSesionByToken, hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth"
import { hashPasswordResetToken } from "@/lib/password-reset"
import { loginThrottleKey } from "@/lib/auth-login-throttle"
import {
  AutenticacionGoogleNoReciente,
  confirmarContrasenaVigente,
  IdentidadGoogleNoCoincide,
  purgarAutenticacionesRecientes,
  registrarAutenticacionConGoogle,
  registrarAutenticacionConPassword,
  SesionSinEvidenciaPosible,
  tieneAutenticacionReciente,
} from "@/lib/autenticacion-reciente"
import { INVITADO_COOKIE } from "@/lib/sesion-invitado"

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
  !/^postgres(?:ql)?:\/\/[^@]*@(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(connection)) {
  throw new Error("Integración C6 etapa 4: requiere la base efímera local (DELIGO_EPHEMERAL_TEST_DB=1)")
}

setDefaultTimeout(60_000)

const PASSWORD = "Clave-de-prueba-1234"
const prefijo = `test-f19c6e4-${randomUUID().slice(0, 8)}`
const ORIGEN = "http://localhost"
const clientes: string[] = []
let contador = 0
let reautenticar: (req: NextRequest) => Promise<Response>
let login: (req: NextRequest) => Promise<Response>
let restablecer: (req: NextRequest) => Promise<Response>
let cambiarPassword: (req: NextRequest) => Promise<Response>
const NUEVA = "Clave-nueva-de-prueba-5678"
const OTRA = "Otra-clave-de-prueba-9012"
let hashOtra = ""

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function cuenta({ conPassword = true }: { conPassword?: boolean } = {}) {
  const n = ++contador
  const c = await db.cliente.create({
    data: {
      nombre: `${prefijo}-${n}`,
      email: `${prefijo}-${n}@example.test`,
      telefono: "",
      password: conPassword ? await hashPassword(PASSWORD) : null,
      googleId: conPassword ? null : `${prefijo}-google-${n}`,
      emailVerified: new Date(),
    },
  })
  clientes.push(c.id)
  return c
}

async function sesionDe(clienteId: string, userType: "cliente" | "negocio" = "cliente") {
  const token = await createSession(clienteId, userType)
  const sesion = await findSesionByToken(token)
  return { token, sesionId: sesion!.id, clienteId }
}

async function evidencias(sesionId: string) {
  return db.$queryRaw<Array<{ clienteId: string; metodo: string; autenticadaEn: Date }>>`
    SELECT "clienteId", "metodo", "autenticadaEn" FROM "autenticaciones_recientes" WHERE "sesionId" = ${sesionId}`
}

/** Inserta una evidencia `password` con una antigüedad dada (segundos), directo en SQL. */
async function evidenciaConEdad(sesionId: string, clienteId: string, segundos: number, registradaHaceHoras = 0) {
  await db.$executeRaw`
    INSERT INTO "autenticaciones_recientes" ("id", "sesionId", "clienteId", "metodo", "autenticadaEn", "registradaEn")
    VALUES (${randomUUID()}, ${sesionId}, ${clienteId}, 'password',
      (clock_timestamp() AT TIME ZONE 'UTC') - make_interval(secs => ${segundos}::int) - make_interval(hours => ${registradaHaceHoras}::int),
      (clock_timestamp() AT TIME ZONE 'UTC') - make_interval(hours => ${registradaHaceHoras}::int))`
}

function req(path: string, { token, body, origin = ORIGEN, fetchSite = "same-origin", ip = randomUUID(), invitado }:
  { token?: string; body?: unknown; origin?: string | null; fetchSite?: string | null; ip?: string; invitado?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": ip }
  if (origin) headers.origin = origin
  if (fetchSite) headers["sec-fetch-site"] = fetchSite
  const cookies = [token ? `${SESSION_COOKIE_NAME}=${token}` : null, invitado ? `${INVITADO_COOKIE}=${invitado}` : null].filter(Boolean)
  if (cookies.length) headers.cookie = cookies.join("; ")
  return new NextRequest(ORIGEN + path, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

function setCookies(res: Response): string[] {
  return (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? []
}

/**
 * Concurrencia determinista: transacción que hace su trabajo y se queda abierta (con sus bloqueos) hasta `soltar()`.
 */
function retenida(cuerpo: (t: Prisma.TransactionClient) => Promise<unknown>) {
  let soltar!: () => void
  const espera = new Promise<void>((r) => { soltar = r })
  let lista!: () => void
  const preparada = new Promise<void>((r) => { lista = r })
  const tx = db.$transaction(async (t) => { await cuerpo(t); lista(); await espera }, { timeout: 30_000 })
  return { preparada: Promise.race([preparada, tx]), soltar: () => soltar(), tx }
}

/** Espera hasta que otra conexión de esta base quede esperando un bloqueo, o hasta que la operación termine. */
async function bloqueadaOTerminada(p: Promise<unknown>, ms = 15_000, minimo = 1): Promise<"bloqueada" | "terminada"> {
  let terminada = false
  p.then(() => { terminada = true }, () => { terminada = true })
  const limite = Date.now() + ms
  while (Date.now() < limite) {
    if (terminada) return "terminada"
    const [fila] = await db.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`
    if (Number(fila!.n) >= minimo) return "bloqueada"
    await pausa(20)
  }
  throw new Error("la operación ni terminó ni quedó esperando un bloqueo")
}

async function evidenciasDeLaCuenta(clienteId: string) {
  const [fila] = await db.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*) AS n FROM "autenticaciones_recientes" WHERE "clienteId" = ${clienteId}`
  return Number(fila!.n)
}

function loginReq(email: string, password: string) {
  return new NextRequest(ORIGEN + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": randomUUID() },
    body: JSON.stringify({ tipo: "cliente", email, password }),
  })
}

/** Reset como el de /api/auth/reset-password (misma escritura: contraseña nueva y borrado de sesiones), retenido. */
const resetRetenido = (clienteId: string, hash: string) => retenida(async (t) => {
  await t.cliente.update({ where: { id: clienteId }, data: { password: hash } })
  await t.sesion.deleteMany({ where: { userId: clienteId, userType: "cliente" } })
})

/** Restablecimiento real por /api/auth/reset-password con un token emitido para la cuenta. */
async function restablecerPorRuta(clienteId: string, nueva: string) {
  const claro = randomUUID() + randomUUID()
  await db.passwordResetToken.create({
    data: { userId: clienteId, userType: "cliente", tokenHash: hashPasswordResetToken(claro), expiresAt: new Date(Date.now() + 3_600_000) },
  })
  return restablecer(new NextRequest(ORIGEN + "/api/auth/reset-password", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": randomUUID() },
    body: JSON.stringify({ token: claro, password: nueva, confirmPassword: nueva }),
  }))
}

async function contrasenaGuardadaEs(clienteId: string, password: string) {
  const c = await db.cliente.findUnique({ where: { id: clienteId }, select: { password: true } })
  return (await evaluatePasswordHash(password, c!.password!)).valid
}

async function limpiar() {
  if (!clientes.length) return
  await db.sesion.deleteMany({ where: { userId: { in: clientes } } })
  await db.loginThrottle.deleteMany({
    where: { throttleKey: { in: clientes.map((_, i) => loginThrottleKey("cliente", `${prefijo}-${i + 1}@example.test`)) } },
  })
  await db.passwordResetToken.deleteMany({ where: { userId: { in: clientes } } })
  await db.cliente.deleteMany({ where: { id: { in: clientes } } })
}

beforeAll(async () => {
  reautenticar = (await import("@/app/api/cliente/reautenticar/route")).POST as (r: NextRequest) => Promise<Response>
  login = (await import("@/app/api/auth/login/route")).POST as (r: NextRequest) => Promise<Response>
  restablecer = (await import("@/app/api/auth/reset-password/route")).POST as (r: NextRequest) => Promise<Response>
  cambiarPassword = (await import("@/app/api/cliente/password/route")).PUT as (r: NextRequest) => Promise<Response>
  hashOtra = await hashPassword(OTRA)
})

afterAll(async () => {
  await limpiar()
  const quedan = await db.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*) AS n FROM "autenticaciones_recientes" WHERE "clienteId" = ANY(${clientes})`
  expect(Number(quedan[0]!.n)).toBe(0)
  await db.$disconnect()
})

describe("E1 · registro atado a la sesión y al cliente", () => {
  test("E1.1 sesión vigente del mismo cliente: registra y cuenta como reciente", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await registrarAutenticacionConPassword(db, { sessionToken: s.token, clienteId: c.id })
    const filas = await evidencias(s.sesionId)
    expect(filas.map((f) => [f.clienteId, f.metodo])).toEqual([[c.id, "password"]])
    expect(await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })).toBe(true)
  })

  test("E1.2 cuenta cruzada: la sesión de A no registra evidencia a nombre de B", async () => {
    const a = await cuenta()
    const b = await cuenta()
    const s = await sesionDe(a.id)
    await expect(registrarAutenticacionConPassword(db, { sessionToken: s.token, clienteId: b.id })).rejects.toBeInstanceOf(SesionSinEvidenciaPosible)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E1.3 otro tipo de actor con el mismo id: no registra", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id, "negocio")
    await expect(registrarAutenticacionConPassword(db, { sessionToken: s.token, clienteId: c.id })).rejects.toBeInstanceOf(SesionSinEvidenciaPosible)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E1.4 sesión vencida: no registra, y una evidencia previa deja de contar", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await registrarAutenticacionConPassword(db, { sessionToken: s.token, clienteId: c.id })
    await db.sesion.update({ where: { id: s.sesionId }, data: { expiresAt: new Date(Date.now() - 1000) } })
    expect(await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })).toBe(false)
    await expect(registrarAutenticacionConPassword(db, { sessionToken: s.token, clienteId: c.id })).rejects.toBeInstanceOf(SesionSinEvidenciaPosible)
  })

  test("E1.5 una fila cruzada escrita directo en SQL nunca cuenta, ni para la sesión ni para la cuenta", async () => {
    const a = await cuenta()
    const b = await cuenta()
    const sa = await sesionDe(a.id)
    const sb = await sesionDe(b.id)
    await evidenciaConEdad(sa.sesionId, b.id, 0) // sesión de A, cliente B
    expect(await tieneAutenticacionReciente(db, { sesionId: sa.sesionId, clienteId: a.id })).toBe(false)
    expect(await tieneAutenticacionReciente(db, { sesionId: sa.sesionId, clienteId: b.id })).toBe(false)
    expect(await tieneAutenticacionReciente(db, { sesionId: sb.sesionId, clienteId: b.id })).toBe(false)
  })

  test("E1.6 la evidencia de una sesión no sirve para otra sesión de la misma cuenta", async () => {
    const c = await cuenta()
    const s1 = await sesionDe(c.id)
    const s2 = await sesionDe(c.id)
    await registrarAutenticacionConPassword(db, { sessionToken: s1.token, clienteId: c.id })
    expect(await tieneAutenticacionReciente(db, { sesionId: s2.sesionId, clienteId: c.id })).toBe(false)
  })
})

describe("E2 · ventana de 10 minutos con la hora de la base", () => {
  test("E2.1 599 s cuenta, 601 s no", async () => {
    const c = await cuenta()
    const dentro = await sesionDe(c.id)
    const fuera = await sesionDe(c.id)
    await evidenciaConEdad(dentro.sesionId, c.id, 599)
    await evidenciaConEdad(fuera.sesionId, c.id, 601)
    expect(await tieneAutenticacionReciente(db, { sesionId: dentro.sesionId, clienteId: c.id })).toBe(true)
    expect(await tieneAutenticacionReciente(db, { sesionId: fuera.sesionId, clienteId: c.id })).toBe(false)
  })

  test("E2.2 la evidencia no se renueva sola: leerla no cambia su instante", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await evidenciaConEdad(s.sesionId, c.id, 300)
    const antes = (await evidencias(s.sesionId))[0]!.autenticadaEn.getTime()
    await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })
    expect((await evidencias(s.sesionId))[0]!.autenticadaEn.getTime()).toBe(antes)
  })
})

describe("E3 · desaparece con la sesión", () => {
  test("E3.1 logout o revocación (borrado de la fila de la sesión) borra la evidencia", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await registrarAutenticacionConPassword(db, { sessionToken: s.token, clienteId: c.id })
    await db.sesion.delete({ where: { id: s.sesionId } })
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E3.2 restablecer la contraseña (borra todas las sesiones de la cuenta) borra todas sus evidencias", async () => {
    const c = await cuenta()
    const s1 = await sesionDe(c.id)
    const s2 = await sesionDe(c.id)
    await registrarAutenticacionConPassword(db, { sessionToken: s1.token, clienteId: c.id })
    await registrarAutenticacionConPassword(db, { sessionToken: s2.token, clienteId: c.id })
    await db.sesion.deleteMany({ where: { userId: c.id, userType: "cliente" } }) // lo mismo que reset-password
    const quedan = await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "autenticaciones_recientes" WHERE "clienteId" = ${c.id}`
    expect(Number(quedan[0]!.n)).toBe(0)
  })

  test("E3.3 FOR SHARE: un logout concurrente espera al commit de quien comprobó la evidencia", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await registrarAutenticacionConPassword(db, { sessionToken: s.token, clienteId: c.id })
    let borrada = false
    let soltar!: () => void
    const espera = new Promise<void>((r) => { soltar = r })
    const tx = db.$transaction(async (t) => {
      expect(await tieneAutenticacionReciente(t, { sesionId: s.sesionId, clienteId: c.id, bloquearSesion: true })).toBe(true)
      await espera
      expect(borrada).toBe(false)
    }, { timeout: 30_000 })
    await pausa(300)
    const logout = db.sesion.delete({ where: { id: s.sesionId } }).then(() => { borrada = true })
    await pausa(800)
    expect(borrada).toBe(false)
    soltar()
    await tx
    await logout
    expect(borrada).toBe(true)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })
})

describe("E4 · purga de 24 h", () => {
  test("E4.1 borra lo registrado hace más de 24 h y conserva lo reciente", async () => {
    const c = await cuenta()
    const vieja = await sesionDe(c.id)
    const nueva = await sesionDe(c.id)
    await evidenciaConEdad(vieja.sesionId, c.id, 0, 25)
    await evidenciaConEdad(nueva.sesionId, c.id, 0)
    expect(await purgarAutenticacionesRecientes(db)).toBeGreaterThanOrEqual(1)
    expect(await evidencias(vieja.sesionId)).toHaveLength(0)
    expect(await evidencias(nueva.sesionId)).toHaveLength(1)
  })
})

describe("E5 · Google: sólo auth_time, dentro de la ventana", () => {
  const ahora = () => Math.floor(Date.now() / 1000)

  test("E5.1 auth_time de hace 30 s registra con ese instante", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    const authTime = ahora() - 30
    await registrarAutenticacionConGoogle(db, { sesionId: s.sesionId, clienteId: c.id, googleId: c.googleId!, authTimeSegundos: authTime })
    const [fila] = await evidencias(s.sesionId)
    expect(fila!.metodo).toBe("google")
    expect(Math.abs(fila!.autenticadaEn.getTime() / 1000 - authTime)).toBeLessThan(1)
    expect(await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })).toBe(true)
  })

  test("E5.2 auth_time viejo (700 s), futuro (120 s) o inválido: rechazado sin fila", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    for (const authTimeSegundos of [ahora() - 700, ahora() + 120, 0, -5, 1.5]) {
      await expect(registrarAutenticacionConGoogle(db, { sesionId: s.sesionId, clienteId: c.id, googleId: c.googleId!, authTimeSegundos }))
        .rejects.toBeInstanceOf(AutenticacionGoogleNoReciente)
    }
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E5.3 Google con sesión o cuenta cruzada: no registra", async () => {
    const a = await cuenta({ conPassword: false })
    const b = await cuenta({ conPassword: false })
    const s = await sesionDe(a.id)
    await expect(registrarAutenticacionConGoogle(db, { sesionId: s.sesionId, clienteId: b.id, googleId: b.googleId!, authTimeSegundos: ahora() }))
      .rejects.toBeInstanceOf(SesionSinEvidenciaPosible)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })
})

describe("E6 · POST /api/cliente/reautenticar", () => {
  test("E6.1 contraseña correcta: 200, evidencia de ESA sesión, sin cookies nuevas y la invitada intacta", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD }, invitado: "token-invitado" }))
    expect(res.status).toBe(200)
    expect(setCookies(res)).toEqual([])
    expect(await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })).toBe(true)
    // No crea ni rota sesiones.
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(1)
  })

  test("E6.2 contraseña incorrecta: 401 sin evidencia y suma un fallo al límite por cuenta del login", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: "otra" } }))
    expect(res.status).toBe(401)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
    const fila = await db.loginThrottle.findUnique({ where: { throttleKey: loginThrottleKey("cliente", c.email) } })
    expect(fila?.count).toBe(1)
  })

  test("E6.3 otro origen o sin Origin: 403; sin sesión: 401; sesión de otro actor: 401", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    for (const r of [
      req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD }, origin: "https://evil.example" }),
      req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD }, origin: null }),
      req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD }, fetchSite: "cross-site" }),
    ]) expect((await reautenticar(r)).status).toBe(403)
    expect((await reautenticar(req("/api/cliente/reautenticar", { body: { clienteEsperadoId: c.id, password: PASSWORD } }))).status).toBe(401)
    const negocio = await sesionDe(c.id, "negocio")
    expect((await reautenticar(req("/api/cliente/reautenticar", { token: negocio.token, body: { clienteEsperadoId: negocio.clienteId, password: PASSWORD } }))).status).toBe(401)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E6.4 cuenta sólo Google: 409 SIN_CONTRASENA y sin evidencia", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD } }))
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe("SIN_CONTRASENA")
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E6.5 fuerza bruta: con el cupo por cuenta agotado, ni la contraseña correcta da evidencia (429)", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    for (let i = 0; i < 10; i++) {
      const r = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: `mala-${i}` } }))
      expect([401, 429]).toContain(r.status)
    }
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD } }))
    expect(res.status).toBe(429)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E6.6 reautenticaciones concurrentes de la misma sesión: todas válidas, ninguna crea sesiones", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const respuestas = await Promise.all(
      [0, 1, 2].map(() => reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD } }))),
    )
    expect(respuestas.map((r) => r.status)).toEqual([200, 200, 200])
    expect((await evidencias(s.sesionId)).length).toBe(3)
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(1)
  })
})

describe("E11 · (H-C6-13) la contraseña se verifica sólo contra la cuenta que mostraba el diálogo", () => {
  const RUTA = "/api/cliente/reautenticar"
  const fallos = async (c: { email: string }) =>
    (await db.loginThrottle.findUnique({ where: { throttleKey: loginThrottleKey("cliente", c.email) } }))?.count ?? 0
  async function cuentaCambiada(res: Response, ajenos: string[]) {
    expect(res.status).toBe(409)
    expect(setCookies(res)).toEqual([])
    const texto = await res.text()
    const cuerpo = JSON.parse(texto) as Record<string, unknown>
    expect(Object.keys(cuerpo).sort()).toEqual(["code", "error"])
    expect(cuerpo.code).toBe("CUENTA_CAMBIADA")
    for (const dato of ajenos) expect(texto).not.toContain(dato)
  }

  test("E11.1 mostraba A y la sesión ya es de B: 409, sin verificar la contraseña, sin consumir intentos de ninguna y sin evidencia", async () => {
    const [a, b] = [await cuenta(), await cuenta()]
    await db.cliente.update({ where: { id: b.id }, data: { password: hashOtra } }) // B tiene otra contraseña
    const sb = await sesionDe(b.id)
    const ip = randomUUID()
    // Más veces que el límite por IP y cuenta (10): tampoco se consume ese cupo de B.
    for (let i = 0; i < 12; i++) {
      await cuentaCambiada(await reautenticar(req(RUTA, { token: sb.token, ip, body: { clienteEsperadoId: a.id, password: PASSWORD } })), [a.id, b.id, a.email, b.email])
    }
    expect([await fallos(a), await fallos(b)]).toEqual([0, 0])
    expect([await evidenciasDeLaCuenta(a.id), await evidenciasDeLaCuenta(b.id)]).toEqual([0, 0])
    const propia = await reautenticar(req(RUTA, { token: sb.token, ip, body: { clienteEsperadoId: b.id, password: OTRA } }))
    expect(propia.status).toBe(200)
  })

  test("E11.2 las dos cuentas tienen la misma contraseña: tampoco registra evidencia para B ni borra sus fallos previos", async () => {
    const [a, b] = [await cuenta(), await cuenta()]
    const sb = await sesionDe(b.id)
    expect((await reautenticar(req(RUTA, { token: sb.token, body: { clienteEsperadoId: b.id, password: "mala" } }))).status).toBe(401)
    expect(await fallos(b)).toBe(1)
    await cuentaCambiada(await reautenticar(req(RUTA, { token: sb.token, body: { clienteEsperadoId: a.id, password: PASSWORD } })), [a.id, b.id])
    expect([await fallos(a), await fallos(b)]).toEqual([0, 1])
    expect([await evidenciasDeLaCuenta(a.id), await evidenciasDeLaCuenta(b.id)]).toEqual([0, 0])
  })

  test("E11.3 B sólo Google: 409 CUENTA_CAMBIADA, no SIN_CONTRASENA (no revela cómo entra la otra cuenta)", async () => {
    const [a, b] = [await cuenta(), await cuenta({ conPassword: false })]
    const sb = await sesionDe(b.id)
    await cuentaCambiada(await reautenticar(req(RUTA, { token: sb.token, body: { clienteEsperadoId: a.id, password: PASSWORD } })), [a.id, b.id])
  })

  test("E11.4 cuenta esperada ausente o inválida: 400 sin verificar la contraseña", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const cuerpos: unknown[] = [undefined, null, [], "x", { password: "mala" }, { clienteId: c.id, password: "mala" },
      ...[null, 7, "", "../x", "x".repeat(129), [c.id]].map((clienteEsperadoId) => ({ clienteEsperadoId, password: "mala" }))]
    for (const body of cuerpos) expect([JSON.stringify(body), (await reautenticar(req(RUTA, { token: s.token, body }))).status]).toEqual([JSON.stringify(body), 400])
    expect(await fallos(c)).toBe(0)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
  })

  test("E11.5 la cuenta cambia con la contraseña ya enviada: la evidencia queda, a lo sumo, en la sesión de A; nunca en la de B", async () => {
    // A cierra sesión y entra B durante la verificación: 401 y nada para nadie.
    const [a, b] = [await cuenta(), await cuenta()]
    const [sa, sb] = [await sesionDe(a.id), await sesionDe(b.id)]
    const cierre = retenida(async (t) => {
      await t.$queryRaw`SELECT "id" FROM "clientes" WHERE "id" = ${a.id} FOR UPDATE`
      await t.sesion.delete({ where: { id: sa.sesionId } })
    })
    await cierre.preparada
    const enCurso = reautenticar(req(RUTA, { token: sa.token, body: { clienteEsperadoId: a.id, password: PASSWORD } }))
    expect(await bloqueadaOTerminada(enCurso)).toBe("bloqueada")
    await cuentaCambiada(await reautenticar(req(RUTA, { token: sb.token, body: { clienteEsperadoId: a.id, password: PASSWORD } })), [a.id, b.id])
    cierre.soltar()
    await cierre.tx
    expect((await enCurso).status).toBe(401)
    expect([await evidenciasDeLaCuenta(a.id), await evidenciasDeLaCuenta(b.id)]).toEqual([0, 0])

    // La sesión de A sigue: la evidencia es sólo de esa sesión y no sirve para la de B.
    const sa2 = await sesionDe(a.id)
    const espera = retenida((t) => t.$queryRaw`SELECT "id" FROM "clientes" WHERE "id" = ${a.id} FOR UPDATE`)
    await espera.preparada
    const otra = reautenticar(req(RUTA, { token: sa2.token, body: { clienteEsperadoId: a.id, password: PASSWORD } }))
    expect(await bloqueadaOTerminada(otra)).toBe("bloqueada")
    espera.soltar()
    await espera.tx
    expect((await otra).status).toBe(200)
    expect(await tieneAutenticacionReciente(db, { sesionId: sa2.sesionId, clienteId: a.id })).toBe(true)
    expect(await tieneAutenticacionReciente(db, { sesionId: sb.sesionId, clienteId: b.id })).toBe(false)
    expect(await evidenciasDeLaCuenta(b.id)).toBe(0)
  })
})

describe("E7 · login real y caminos que NO dan evidencia", () => {
  test("E7.1 login con contraseña deja evidencia para la sesión que crea", async () => {
    const c = await cuenta()
    const res = await login(new NextRequest(ORIGEN + "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": randomUUID() },
      body: JSON.stringify({ tipo: "cliente", email: c.email, password: PASSWORD }),
    }))
    expect(res.status).toBe(200)
    const sesiones = await db.sesion.findMany({ where: { userId: c.id, userType: "cliente" }, select: { id: true } })
    expect(sesiones).toHaveLength(1)
    expect(await tieneAutenticacionReciente(db, { sesionId: sesiones[0]!.id, clienteId: c.id })).toBe(true)
  })

  test("E7.2 login con contraseña incorrecta: ni sesión ni evidencia", async () => {
    const c = await cuenta()
    const res = await login(new NextRequest(ORIGEN + "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": randomUUID() },
      body: JSON.stringify({ tipo: "cliente", email: c.email, password: "incorrecta" }),
    }))
    expect(res.status).toBe(401)
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(0)
  })

  test("E7.3 sólo el login, la reautenticación y la vuelta de Google registran evidencia (verificación de correo, " +
    "restablecimiento, login y consentimiento de Google no)", () => {
    const escriben = [
      "src/app/api/auth/login/route.ts",
      "src/app/api/cliente/reautenticar/route.ts",
      "src/app/api/cliente/reautenticar/google/callback/route.ts",
    ]
    const noEscriben = [
      "src/app/api/auth/verify-email/route.ts",
      "src/app/api/auth/reset-password/route.ts",
      "src/app/api/auth/forgot-password/route.ts",
      "src/app/api/auth/google/route.ts",
      "src/app/api/auth/google/callback/route.ts",
      "src/app/api/auth/google/consent/route.ts",
    ]
    for (const f of escriben) expect(readFileSync(f, "utf8")).toMatch(/registrarAutenticacionCon(Password|Google)\(/)
    for (const f of noEscriben) {
      let fuente = ""
      try { fuente = readFileSync(f, "utf8") } catch { continue }
      expect(fuente).not.toContain("autenticaciones_recientes")
      expect(fuente).not.toContain("autenticacion-reciente")
    }
  })
})

describe("E8 · (H1) la vigencia se evalúa después de obtener el bloqueo de la sesión", () => {
  test("E8.1 la evidencia vence mientras se espera el bloqueo: no cuenta", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await evidenciaConEdad(s.sesionId, c.id, 596)
    const t0 = Date.now()
    const otra = retenida((t) => t.$queryRaw`SELECT "id" FROM "sesiones" WHERE "id" = ${s.sesionId} FOR UPDATE`)
    await otra.preparada
    const chequeo = db.$transaction(
      (t) => tieneAutenticacionReciente(t, { sesionId: s.sesionId, clienteId: c.id, bloquearSesion: true }),
      { timeout: 30_000 },
    )
    expect(await bloqueadaOTerminada(chequeo)).toBe("bloqueada")
    await pausa(Math.max(0, 6_000 - (Date.now() - t0))) // de 596 s a más de 601 s mientras espera
    otra.soltar()
    await otra.tx
    expect(await chequeo).toBe(false)
  })

  test("E8.2 la sesión vence mientras se espera el bloqueo: no cuenta", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await evidenciaConEdad(s.sesionId, c.id, 0)
    await db.$executeRaw`
      UPDATE "sesiones" SET "expiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') + make_interval(secs => 3)
      WHERE "id" = ${s.sesionId}`
    const t0 = Date.now()
    const otra = retenida((t) => t.$queryRaw`SELECT "id" FROM "sesiones" WHERE "id" = ${s.sesionId} FOR UPDATE`)
    await otra.preparada
    const chequeo = db.$transaction(
      (t) => tieneAutenticacionReciente(t, { sesionId: s.sesionId, clienteId: c.id, bloquearSesion: true }),
      { timeout: 30_000 },
    )
    expect(await bloqueadaOTerminada(chequeo)).toBe("bloqueada")
    await pausa(Math.max(0, 5_000 - (Date.now() - t0)))
    otra.soltar()
    await otra.tx
    expect(await chequeo).toBe(false)
  })

  test("E8.3 control: una espera corta que no cruza ningún vencimiento sigue contando", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    await evidenciaConEdad(s.sesionId, c.id, 0)
    const otra = retenida((t) => t.$queryRaw`SELECT "id" FROM "sesiones" WHERE "id" = ${s.sesionId} FOR UPDATE`)
    await otra.preparada
    const chequeo = db.$transaction(
      (t) => tieneAutenticacionReciente(t, { sesionId: s.sesionId, clienteId: c.id, bloquearSesion: true }),
      { timeout: 30_000 },
    )
    expect(await bloqueadaOTerminada(chequeo)).toBe("bloqueada")
    otra.soltar()
    await otra.tx
    expect(await chequeo).toBe(true)
  })
})

describe("E9 · (H2) contraseñas que cambian durante el login o la reautenticación", () => {
  test("E9.1 restablecimiento confirmado mientras el login verificaba la contraseña anterior: 401, ni sesión ni evidencia", async () => {
    const c = await cuenta()
    const reset = resetRetenido(c.id, await hashPassword(NUEVA))
    await reset.preparada
    const respuesta = login(loginReq(c.email, PASSWORD))
    await bloqueadaOTerminada(respuesta)
    reset.soltar()
    await reset.tx
    expect((await respuesta).status).toBe(401)
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(0)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
  })

  test("E9.2 login confirmado antes: el restablecimiento (ruta real) espera la fila del cliente y después borra esa sesión y su evidencia", async () => {
    const c = await cuenta()
    const loginEnCurso = retenida(async (t) => {
      expect(await confirmarContrasenaVigente(t, { clienteId: c.id, password: PASSWORD, hashVerificado: c.password! })).toBe(true)
      const token = await createSessionWithClient(t, c.id, "cliente")
      await registrarAutenticacionConPassword(t, { sessionToken: token, clienteId: c.id })
    })
    await loginEnCurso.preparada
    const reset = restablecerPorRuta(c.id, NUEVA)
    expect(await bloqueadaOTerminada(reset)).toBe("bloqueada")
    loginEnCurso.soltar()
    await loginEnCurso.tx
    expect((await reset).status).toBe(200)
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(0)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
    expect(await contrasenaGuardadaEs(c.id, NUEVA)).toBe(true)
  })

  test("E9.3 restablecimiento confirmado mientras se reautenticaba con la contraseña anterior: 401 sin evidencia", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const reset = resetRetenido(c.id, await hashPassword(NUEVA))
    await reset.preparada
    const respuesta = reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD } }))
    await bloqueadaOTerminada(respuesta)
    reset.soltar()
    await reset.tx
    expect((await respuesta).status).toBe(401)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
  })

  test("E9.4 reautenticación confirmada antes: el restablecimiento (ruta real) espera y después borra la sesión y su evidencia", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const reaut = retenida(async (t) => {
      expect(await confirmarContrasenaVigente(t, { clienteId: c.id, password: PASSWORD, hashVerificado: c.password! })).toBe(true)
      await registrarAutenticacionConPassword(t, { sessionToken: s.token, clienteId: c.id })
    })
    await reaut.preparada
    const reset = restablecerPorRuta(c.id, NUEVA)
    expect(await bloqueadaOTerminada(reset)).toBe("bloqueada")
    reaut.soltar()
    await reaut.tx
    expect((await reset).status).toBe(200)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(0)
  })

  test("E9.5 un cambio normal verificado con la contraseña anterior no pisa un restablecimiento confirmado: 409", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const reset = resetRetenido(c.id, await hashPassword(NUEVA))
    await reset.preparada
    const respuesta = cambiarPassword(new NextRequest(ORIGEN + "/api/cliente/password", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-forwarded-for": randomUUID(), cookie: `${SESSION_COOKIE_NAME}=${s.token}` },
      body: JSON.stringify({ passwordActual: PASSWORD, passwordNueva: OTRA }),
    }))
    await bloqueadaOTerminada(respuesta)
    reset.soltar()
    await reset.tx
    expect((await respuesta).status).toBe(409)
    expect(await contrasenaGuardadaEs(c.id, NUEVA)).toBe(true)
  })

  test("E9.6 cambio normal confirmado mientras el login verificaba la contraseña anterior: 401 sin sesión", async () => {
    const c = await cuenta()
    const cambio = retenida((t) => t.cliente.update({ where: { id: c.id }, data: { password: hashOtra } }))
    await cambio.preparada
    const respuesta = login(loginReq(c.email, PASSWORD))
    await bloqueadaOTerminada(respuesta)
    cambio.soltar()
    await cambio.tx
    expect((await respuesta).status).toBe(401)
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(0)
  })

  test("E9.7 cambio normal confirmado mientras se reautenticaba con la contraseña anterior: 401 sin evidencia", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const cambio = retenida((t) => t.cliente.update({ where: { id: c.id }, data: { password: hashOtra } }))
    await cambio.preparada
    const respuesta = reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD } }))
    await bloqueadaOTerminada(respuesta)
    cambio.soltar()
    await cambio.tx
    expect((await respuesta).status).toBe(401)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
  })

  test("E9.8 cambio normal por la ruta: conserva las sesiones (como antes) e invalida todas las evidencias de la cuenta", async () => {
    const c = await cuenta()
    const s1 = await sesionDe(c.id)
    const s2 = await sesionDe(c.id)
    await registrarAutenticacionConPassword(db, { sessionToken: s1.token, clienteId: c.id })
    await registrarAutenticacionConPassword(db, { sessionToken: s2.token, clienteId: c.id })
    const res = await cambiarPassword(new NextRequest(ORIGEN + "/api/cliente/password", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-forwarded-for": randomUUID(), cookie: `${SESSION_COOKIE_NAME}=${s1.token}` },
      body: JSON.stringify({ passwordActual: PASSWORD, passwordNueva: OTRA }),
    }))
    expect(res.status).toBe(200)
    expect(await db.sesion.count({ where: { userId: c.id, userType: "cliente" } })).toBe(2)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
    const otraVez = await reautenticar(req("/api/cliente/reautenticar", { token: s1.token, body: { clienteEsperadoId: s1.clienteId, password: OTRA } }))
    expect(otraVez.status).toBe(200)
    expect(await tieneAutenticacionReciente(db, { sesionId: s1.sesionId, clienteId: c.id })).toBe(true)
  })

  test("E9.9 revocación confirmada mientras se reautenticaba: 401 sin evidencia (nunca un error 500)", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const logout = retenida((t) => t.sesion.delete({ where: { id: s.sesionId } }))
    await logout.preparada
    const respuesta = reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { clienteEsperadoId: s.clienteId, password: PASSWORD } }))
    await bloqueadaOTerminada(respuesta)
    logout.soltar()
    await logout.tx
    expect((await respuesta).status).toBe(401)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
  })

  test("E9.10 revocación posterior a la reautenticación: espera su commit y después borra la evidencia", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const reaut = retenida(async (t) => {
      expect(await confirmarContrasenaVigente(t, { clienteId: c.id, password: PASSWORD, hashVerificado: c.password! })).toBe(true)
      await registrarAutenticacionConPassword(t, { sessionToken: s.token, clienteId: c.id })
    })
    await reaut.preparada
    const logout = db.sesion.delete({ where: { id: s.sesionId } })
    expect(await bloqueadaOTerminada(logout)).toBe("bloqueada")
    reaut.soltar()
    await reaut.tx
    await logout
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E9.11 el rehash del factor de trabajo (otro hash, misma contraseña) no rechaza; una contraseña nueva sí", async () => {
    const c = await cuenta()
    await db.cliente.update({ where: { id: c.id }, data: { password: await hashPassword(PASSWORD) } })
    expect(await db.$transaction((t) => confirmarContrasenaVigente(t, { clienteId: c.id, password: PASSWORD, hashVerificado: c.password! }))).toBe(true)
    await db.cliente.update({ where: { id: c.id }, data: { password: hashOtra } })
    expect(await db.$transaction((t) => confirmarContrasenaVigente(t, { clienteId: c.id, password: PASSWORD, hashVerificado: c.password! }))).toBe(false)
    await db.cliente.update({ where: { id: c.id }, data: { password: null } })
    expect(await db.$transaction((t) => confirmarContrasenaVigente(t, { clienteId: c.id, password: PASSWORD, hashVerificado: c.password! }))).toBe(false)
  })
})

describe("E10 · Google: bloqueos antes de la ventana, en una transacción, con la identidad Google de la cuenta", () => {
  const ahora = () => Math.floor(Date.now() / 1000)
  const google = (c: { id: string; googleId: string | null }, sesionId: string, authTimeSegundos: number, googleId = c.googleId!) =>
    registrarAutenticacionConGoogle(db, { sesionId, clienteId: c.id, googleId, authTimeSegundos })

  test("E10.1 auth_time vence mientras se espera el bloqueo de la sesión: rechazado sin fila", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    const authTime = ahora() - 596
    const t0 = Date.now()
    const otra = retenida((t) => t.$queryRaw`SELECT "id" FROM "sesiones" WHERE "id" = ${s.sesionId} FOR UPDATE`)
    await otra.preparada
    const registro = google(c, s.sesionId, authTime)
    registro.catch(() => {})
    expect(await bloqueadaOTerminada(registro)).toBe("bloqueada")
    await pausa(Math.max(0, 6_000 - (Date.now() - t0)))
    otra.soltar()
    await otra.tx
    await expect(registro).rejects.toBeInstanceOf(AutenticacionGoogleNoReciente)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E10.2 revocación confirmada mientras se registraba: rechazado sin fila", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    const logout = retenida((t) => t.sesion.delete({ where: { id: s.sesionId } }))
    await logout.preparada
    const registro = google(c, s.sesionId, ahora() - 30)
    registro.catch(() => {})
    expect(await bloqueadaOTerminada(registro)).toBe("bloqueada")
    logout.soltar()
    await logout.tx
    await expect(registro).rejects.toBeInstanceOf(SesionSinEvidenciaPosible)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
  })

  test("E10.3 la identidad Google validada en el token debe seguir siendo la de la cuenta", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    await expect(google(c, s.sesionId, ahora() - 30, "otra-identidad-google")).rejects.toBeInstanceOf(IdentidadGoogleNoCoincide)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
    // desvinculación de Google confirmada mientras se registraba
    const desvincular = retenida((t) => t.cliente.update({ where: { id: c.id }, data: { googleId: null } }))
    await desvincular.preparada
    const registro = google(c, s.sesionId, ahora() - 30)
    registro.catch(() => {})
    await bloqueadaOTerminada(registro)
    desvincular.soltar()
    await desvincular.tx
    await expect(registro).rejects.toBeInstanceOf(IdentidadGoogleNoCoincide)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E10.4 el registro es una sola transacción: la sesión queda bloqueada hasta su commit", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    const otraSesion = await sesionDe(c.id)
    await evidenciaConEdad(otraSesion.sesionId, c.id, 0, 25) // vieja: la purga del registro la va a querer borrar
    const traba = retenida((t) => t.$queryRaw`
      SELECT "id" FROM "autenticaciones_recientes" WHERE "sesionId" = ${otraSesion.sesionId} FOR UPDATE`)
    await traba.preparada
    const registro = google(c, s.sesionId, ahora() - 30) // inserta y queda esperando en la purga
    expect(await bloqueadaOTerminada(registro)).toBe("bloqueada")
    const logout = db.sesion.delete({ where: { id: s.sesionId } })
    // con el registro en una transacción, el logout espera; sin ella, la sesión ya está libre y el logout termina
    expect(await bloqueadaOTerminada(logout, 15_000, 2)).toBe("bloqueada")
    traba.soltar()
    await traba.tx
    await registro
    await logout
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E10.5 restablecimiento de contraseña confirmado mientras se registraba: rechazado, la sesión ya no existe", async () => {
    const c = await cuenta()
    await db.cliente.update({ where: { id: c.id }, data: { googleId: `${prefijo}-g-${c.id}` } })
    const conGoogle = (await db.cliente.findUnique({ where: { id: c.id } }))!
    const s = await sesionDe(c.id)
    const reset = resetRetenido(c.id, await hashPassword(NUEVA))
    await reset.preparada
    const registro = google(conGoogle, s.sesionId, ahora() - 30)
    registro.catch(() => {})
    await bloqueadaOTerminada(registro)
    reset.soltar()
    await reset.tx
    await expect(registro).rejects.toBeInstanceOf(SesionSinEvidenciaPosible)
    expect(await evidenciasDeLaCuenta(c.id)).toBe(0)
  })

  test("E10.6 cambio normal de contraseña concurrente: la evidencia Google (no depende de la contraseña) se conserva", async () => {
    const c = await cuenta()
    await db.cliente.update({ where: { id: c.id }, data: { googleId: `${prefijo}-g-${c.id}` } })
    const conGoogle = (await db.cliente.findUnique({ where: { id: c.id } }))!
    const s = await sesionDe(c.id)
    const cambio = retenida(async (t) => {
      await t.cliente.update({ where: { id: c.id }, data: { password: hashOtra } })
      await t.autenticacionReciente.deleteMany({ where: { clienteId: c.id } })
    })
    await cambio.preparada
    const registro = google(conGoogle, s.sesionId, ahora() - 30)
    await bloqueadaOTerminada(registro)
    cambio.soltar()
    await cambio.tx
    await registro
    expect(await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })).toBe(true)
  })

  test("E10.7 la vuelta de Google pasa la identidad validada y no abre ni reutiliza otra transacción", () => {
    const vuelta = readFileSync("src/app/api/cliente/reautenticar/google/callback/route.ts", "utf8")
    expect(vuelta).toContain("googleId: cliente.googleId")
    expect(vuelta).toMatch(/registrarAutenticacionConGoogle\(db, \{/)
  })
})
