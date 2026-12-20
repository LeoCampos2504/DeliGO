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
import { createSession, findSesionByToken, hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth"
import { loginThrottleKey } from "@/lib/auth-login-throttle"
import {
  AutenticacionGoogleNoReciente,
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
  return { token, sesionId: sesion!.id }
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

async function limpiar() {
  if (!clientes.length) return
  await db.sesion.deleteMany({ where: { userId: { in: clientes } } })
  await db.loginThrottle.deleteMany({
    where: { throttleKey: { in: clientes.map((_, i) => loginThrottleKey("cliente", `${prefijo}-${i + 1}@example.test`)) } },
  })
  await db.cliente.deleteMany({ where: { id: { in: clientes } } })
}

beforeAll(async () => {
  reautenticar = (await import("@/app/api/cliente/reautenticar/route")).POST as (r: NextRequest) => Promise<Response>
  login = (await import("@/app/api/auth/login/route")).POST as (r: NextRequest) => Promise<Response>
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
    await registrarAutenticacionConGoogle(db, { sesionId: s.sesionId, clienteId: c.id, authTimeSegundos: authTime })
    const [fila] = await evidencias(s.sesionId)
    expect(fila!.metodo).toBe("google")
    expect(Math.abs(fila!.autenticadaEn.getTime() / 1000 - authTime)).toBeLessThan(1)
    expect(await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })).toBe(true)
  })

  test("E5.2 auth_time viejo (700 s), futuro (120 s) o inválido: rechazado sin fila", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    for (const authTimeSegundos of [ahora() - 700, ahora() + 120, 0, -5, 1.5]) {
      await expect(registrarAutenticacionConGoogle(db, { sesionId: s.sesionId, clienteId: c.id, authTimeSegundos }))
        .rejects.toBeInstanceOf(AutenticacionGoogleNoReciente)
    }
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E5.3 Google con sesión o cuenta cruzada: no registra", async () => {
    const a = await cuenta({ conPassword: false })
    const b = await cuenta({ conPassword: false })
    const s = await sesionDe(a.id)
    await expect(registrarAutenticacionConGoogle(db, { sesionId: s.sesionId, clienteId: b.id, authTimeSegundos: ahora() }))
      .rejects.toBeInstanceOf(SesionSinEvidenciaPosible)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })
})

describe("E6 · POST /api/cliente/reautenticar", () => {
  test("E6.1 contraseña correcta: 200, evidencia de ESA sesión, sin cookies nuevas y la invitada intacta", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { password: PASSWORD }, invitado: "token-invitado" }))
    expect(res.status).toBe(200)
    expect(setCookies(res)).toEqual([])
    expect(await tieneAutenticacionReciente(db, { sesionId: s.sesionId, clienteId: c.id })).toBe(true)
    // No crea ni rota sesiones.
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(1)
  })

  test("E6.2 contraseña incorrecta: 401 sin evidencia y suma un fallo al límite por cuenta del login", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { password: "otra" } }))
    expect(res.status).toBe(401)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
    const fila = await db.loginThrottle.findUnique({ where: { throttleKey: loginThrottleKey("cliente", c.email) } })
    expect(fila?.count).toBe(1)
  })

  test("E6.3 otro origen o sin Origin: 403; sin sesión: 401; sesión de otro actor: 401", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    for (const r of [
      req("/api/cliente/reautenticar", { token: s.token, body: { password: PASSWORD }, origin: "https://evil.example" }),
      req("/api/cliente/reautenticar", { token: s.token, body: { password: PASSWORD }, origin: null }),
      req("/api/cliente/reautenticar", { token: s.token, body: { password: PASSWORD }, fetchSite: "cross-site" }),
    ]) expect((await reautenticar(r)).status).toBe(403)
    expect((await reautenticar(req("/api/cliente/reautenticar", { body: { password: PASSWORD } }))).status).toBe(401)
    const negocio = await sesionDe(c.id, "negocio")
    expect((await reautenticar(req("/api/cliente/reautenticar", { token: negocio.token, body: { password: PASSWORD } }))).status).toBe(401)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E6.4 cuenta sólo Google: 409 SIN_CONTRASENA y sin evidencia", async () => {
    const c = await cuenta({ conPassword: false })
    const s = await sesionDe(c.id)
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { password: PASSWORD } }))
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe("SIN_CONTRASENA")
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E6.5 fuerza bruta: con el cupo por cuenta agotado, ni la contraseña correcta da evidencia (429)", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    for (let i = 0; i < 10; i++) {
      const r = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { password: `mala-${i}` } }))
      expect([401, 429]).toContain(r.status)
    }
    const res = await reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { password: PASSWORD } }))
    expect(res.status).toBe(429)
    expect(await evidencias(s.sesionId)).toHaveLength(0)
  })

  test("E6.6 reautenticaciones concurrentes de la misma sesión: todas válidas, ninguna crea sesiones", async () => {
    const c = await cuenta()
    const s = await sesionDe(c.id)
    const respuestas = await Promise.all(
      [0, 1, 2].map(() => reautenticar(req("/api/cliente/reautenticar", { token: s.token, body: { password: PASSWORD } }))),
    )
    expect(respuestas.map((r) => r.status)).toEqual([200, 200, 200])
    expect((await evidencias(s.sesionId)).length).toBe(3)
    expect(await db.sesion.count({ where: { userId: c.id } })).toBe(1)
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
