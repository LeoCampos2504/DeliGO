/// <reference types="bun-types" />
// ============================================
// T7-F2 — Terminal de Caja: PIN personal, identificación del responsable y Caja compartida (PostgreSQL efímero)
// ============================================
// Rutas reales, sin mocks: el dueño configura, el empleado obtiene su PIN desde su cuenta, la terminal identifica
// al responsable con nombre + PIN y opera por las MISMAS rutas /api/operativo/caja/[slug]/** que el celular.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomBytes, randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createOperationalSession, createSession, hashPassword, OPERATIONAL_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/lib/auth"
import { generateOpaqueToken, getTerminalSessionExpiry, sha256Hex, TERMINAL_SESSION_COOKIE_NAME } from "@/lib/operaciones-terminal-auth"
import { asegurarCajaPredeterminada, crearCajaFisica } from "@/lib/caja-turnos-service"
import { claveIntentosEmpleado, claveIntentosTerminal, PIN_FALLOS_EMPLEADO, PIN_FALLOS_TERMINAL } from "@/lib/caja-pin"

setDefaultTimeout(300_000)

const testDatabaseUrl = process.env.DELIGO_TEST_DATABASE_URL
if (!testDatabaseUrl || process.env.DATABASE_URL !== testDatabaseUrl) {
  throw new Error("Este test de integración requiere DELIGO_TEST_DATABASE_URL y DATABASE_URL apuntando a la misma base de prueba.")
}
const ephemeralTest = process.env.DELIGO_EPHEMERAL_TEST_DB === "1" ? test : test.skip

// Clave de cifrado SÓLO de esta prueba (aleatoria en cada corrida; nunca un secreto real).
const CLAVE_PREVIA = process.env.CAJA_PIN_ENCRYPTION_KEY
beforeAll(() => {
  process.env.CAJA_PIN_ENCRYPTION_KEY = randomBytes(32).toString("base64")
})
afterAll(async () => {
  if (CLAVE_PREVIA === undefined) delete process.env.CAJA_PIN_ENCRYPTION_KEY
  else process.env.CAJA_PIN_ENCRYPTION_KEY = CLAVE_PREVIA
  await db.$disconnect()
})

const pinRoute = await import("@/app/api/operativo/pin-caja/route")
const reverificarRoute = await import("@/app/api/operativo/pin-caja/reverificar/route")
const pinDuenoRoute = await import("@/app/api/negocio/empleados/pin-caja/route")
const contextoRoute = await import("@/app/api/operaciones/caja/contexto/route")
const identRoute = await import("@/app/api/operaciones/caja/identificacion/route")
const confirmRoute = await import("@/app/api/operaciones/caja/identificacion/confirmacion/route")
const ventasRoute = await import("@/app/api/operativo/caja/[slug]/ventas/route")
const turnoRoute = await import("@/app/api/operativo/caja/[slug]/turno/route")
const egresosRoute = await import("@/app/api/operativo/caja/[slug]/egresos/route")
const terminalesRoute = await import("@/app/api/negocio/terminales-operativas/route")
const revocarRoute = await import("@/app/api/negocio/terminales-operativas/[id]/revocar/route")
const unirseRoute = await import("@/app/api/operativo/mozos/unirse/route")
const { generateMozoInvitationCode, getMozoInvitationExpiresAt, hashMozoInvitationCode } = await import("@/lib/mozo-invitations")

type Res = { status: number; body: Record<string, any>; raw: string }
const json = async (res: Response): Promise<Res> => {
  const raw = await res.text()
  let body: Record<string, any> = {}
  try { body = JSON.parse(raw) } catch { /* vacío */ }
  return { status: res.status, body, raw }
}
const req = (method: string, url: string, headers: Record<string, string>, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

const PRIVADO = /esperado|diferencia|saldo|balance|pinHash|pinCifrado|"pin"/i

async function escenario(opts: { salonActivo?: boolean; rubro?: string } = {}) {
  const s = randomUUID().slice(0, 10)
  const negocio = await db.negocio.create({
    data: { slug: `t7f2-${s}`, nombre: `T7F2 ${s}`, usuario: `t7f2-${s}`, email: `t7f2-${s}@example.test`, password: "fixture", rubro: opts.rubro ?? "negocio", aprobado: true, suspendido: false, empleadosActivos: true, salonActivo: opts.salonActivo ?? false, cajaTurnosModo: "OPCIONAL" },
  })
  const owner = { cookie: `${SESSION_COOKIE_NAME}=${await createSession(negocio.id, "negocio")}` }
  const empleado = async (nombre: string, area = "caja", conPassword = false) => {
    const cuenta = await db.cuentaOperativa.create({
      data: { nombre, email: `${nombre.toLowerCase().replace(/\W+/g, "")}-${randomUUID().slice(0, 8)}@example.test`, activo: true, eliminado: false, ...(conPassword ? { password: await hashPassword("Clave-Segura-123") } : {}) },
    })
    const e = await db.empleado.create({ data: { nombre, codigo: `F2${randomUUID().slice(0, 6)}`.toUpperCase(), negocioId: negocio.id, cuentaOperativaId: cuenta.id, areaOperativa: area, activo: true, eliminado: false } })
    const token = await createOperationalSession(cuenta.id)
    return { empleado: e, cuenta, cookie: `${OPERATIONAL_SESSION_COOKIE_NAME}=${token}`, token }
  }
  const terminal = async (nombre = "Caja principal") => {
    const raw = generateOpaqueToken()
    const t = await db.terminalOperativa.create({ data: { negocioId: negocio.id, nombre, estado: "activo", perfil: "caja_completo", areas: JSON.stringify(["caja"]), scopes: JSON.stringify(["caja.ver"]) } })
    const ses = await db.sesionTerminalOperativa.create({ data: { terminalSalonId: t.id, tokenHash: sha256Hex(raw), expiresAt: getTerminalSessionExpiry() } })
    return { terminal: t, sesionId: ses.id, cookie: `${TERMINAL_SESSION_COOKIE_NAME}=${raw}` }
  }
  const cajaA = await asegurarCajaPredeterminada(db, negocio.id)
  const cajaB = await crearCajaFisica(db, negocio.id, { nombre: "Caja B" })
  if (!cajaB.ok) throw new Error("fixture: caja B")
  const producto = await db.producto.create({ data: { nombre: "Alfajor", precio: 1000, negocioId: negocio.id, controlStock: false } })
  const slugCtx = { params: Promise.resolve({ slug: negocio.slug }) }
  return { negocio, owner, empleado, terminal, cajaA, cajaB: cajaB.value, producto, slugCtx }
}

type Esc = Awaited<ReturnType<typeof escenario>>
type Term = Awaited<ReturnType<Esc["terminal"]>>

/** PIN desde la cuenta del empleado (sesión recién creada = identidad reciente). */
async function obtenerPin(cookie: string, empleadoId: string, accion: "generar" | "mostrar" = "generar") {
  return json(await pinRoute.POST(req("POST", "/api/operativo/pin-caja", { cookie }, { accion, empleadoId })))
}
const identificar = async (t: Term, empleadoId: string, pin: string) =>
  json(await identRoute.POST(req("POST", "/api/operaciones/caja/identificacion", { cookie: t.cookie }, { empleadoId, pin })))
const contexto = async (t: Term) => json(await contextoRoute.GET(req("GET", "/api/operaciones/caja/contexto", { cookie: t.cookie })))
const confirmar = async (t: Term, identificacionId: string, ctx: string, pin: string) =>
  json(await confirmRoute.POST(req("POST", "/api/operaciones/caja/identificacion/confirmacion", { cookie: t.cookie }, { identificacionId, contexto: ctx, pin })))
const terminalHeaders = (t: Term, identificacionId: string | null, extra: Record<string, string> = {}) => ({
  cookie: t.cookie,
  "x-deligo-contexto": "terminal",
  ...(identificacionId ? { "x-deligo-identificacion": identificacionId } : {}),
  ...extra,
})
const pinIncorrecto = (pin: string) => (pin === "135792" ? "246813" : "135792")

describe("T7-F2 — PIN personal de Caja (titular y dueño)", () => {
  ephemeralTest("se genera en el servidor, sólo su titular lo ve, se guarda como hash + cifrado (nunca en claro) y regenerar invalida el anterior", async () => {
    const e = await escenario()
    const a = await e.empleado("Ana Caja")
    const b = await e.empleado("Beto Caja")
    const g = await obtenerPin(a.cookie, a.empleado.id)
    expect(g.status).toBe(200)
    expect(g.body.pin).toMatch(/^\d{6}$/)
    const fila = await db.pinCajaEmpleado.findFirstOrThrow({ where: { empleadoId: a.empleado.id, revocadoEn: null } })
    expect(fila.cuentaOperativaId).toBe(a.cuenta.id)
    expect(fila.pinHash).not.toContain(g.body.pin)
    expect(fila.pinCifrado).not.toContain(g.body.pin)
    expect((await obtenerPin(a.cookie, a.empleado.id, "mostrar")).body.pin).toBe(g.body.pin)
    // Otra cuenta no puede ver ni generar el PIN ajeno.
    expect((await obtenerPin(b.cookie, a.empleado.id, "mostrar")).status).toBe(404)
    expect((await obtenerPin(b.cookie, a.empleado.id, "generar")).status).toBe(404)
    // Regenerar: el anterior queda revocado SIN hash ni cifrado.
    const g2 = await obtenerPin(a.cookie, a.empleado.id)
    expect(g2.body.pin).toMatch(/^\d{6}$/)
    const anterior = await db.pinCajaEmpleado.findUniqueOrThrow({ where: { id: fila.id } })
    expect([anterior.motivoRevocacion, anterior.pinHash, anterior.pinCifrado]).toEqual(["regenerado", null, null])
    expect(await db.pinCajaEmpleado.count({ where: { empleadoId: a.empleado.id, revocadoEn: null } })).toBe(1)
    // La auditoría nunca contiene el PIN.
    const audits = await db.auditLog.findMany({ where: { recursoId: a.empleado.id, accion: { startsWith: "empleado.pin_caja" } } })
    expect(audits.length).toBe(2)
    for (const x of audits) expect(x.detalle).not.toContain(g.body.pin)
  })

  ephemeralTest("ver o regenerar exige identidad reciente; la reverificación con contraseña rota la sesión y respeta el límite del login", async () => {
    const e = await escenario()
    const a = await e.empleado("Clara Caja", "caja", true)
    await db.sesion.updateMany({ where: { userId: a.cuenta.id }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } })
    const viejo = await obtenerPin(a.cookie, a.empleado.id)
    expect([viejo.status, viejo.body.code]).toEqual([403, "REVERIFICACION_REQUERIDA"])
    const mal = await json(await reverificarRoute.POST(req("POST", "/api/operativo/pin-caja/reverificar", { cookie: a.cookie }, { password: "incorrecta" })))
    expect(mal.status).toBe(401)
    const ok = await reverificarRoute.POST(req("POST", "/api/operativo/pin-caja/reverificar", { cookie: a.cookie }, { password: "Clave-Segura-123" }))
    expect(ok.status).toBe(200)
    const nuevoToken = ok.headers.get("set-cookie")?.match(new RegExp(`${OPERATIONAL_SESSION_COOKIE_NAME}=([^;]+)`))?.[1]
    expect(nuevoToken).toBeTruthy()
    expect(nuevoToken).not.toBe(a.token)
    // La sesión anterior dejó de existir; la nueva permite generar.
    expect((await obtenerPin(a.cookie, a.empleado.id)).status).toBe(401)
    expect((await obtenerPin(`${OPERATIONAL_SESSION_COOKIE_NAME}=${nuevoToken}`, a.empleado.id)).status).toBe(200)
  })

  ephemeralTest("sin clave de cifrado configurada, generar falla cerrado (503) y no escribe nada", async () => {
    const e = await escenario()
    const a = await e.empleado("Dora Caja")
    const clave = process.env.CAJA_PIN_ENCRYPTION_KEY
    delete process.env.CAJA_PIN_ENCRYPTION_KEY
    try {
      expect((await obtenerPin(a.cookie, a.empleado.id)).status).toBe(503)
    } finally {
      process.env.CAJA_PIN_ENCRYPTION_KEY = clave
    }
    expect(await db.pinCajaEmpleado.count({ where: { empleadoId: a.empleado.id } })).toBe(0)
  })

  ephemeralTest("un empleado sin área Caja no obtiene PIN; el dueño ve el estado (sin PIN) y puede revocarlo", async () => {
    const e = await escenario({ salonActivo: true })
    const a = await e.empleado("Eva Caja")
    const m = await e.empleado("Mario Mozo", "mozo")
    expect((await obtenerPin(m.cookie, m.empleado.id)).status).toBe(404)
    const g = await obtenerPin(a.cookie, a.empleado.id)
    const estado = await json(await pinDuenoRoute.GET(req("GET", "/api/negocio/empleados/pin-caja", { cookie: e.owner.cookie })))
    expect(estado.status).toBe(200)
    expect(estado.raw).not.toContain(g.body.pin)
    expect(estado.raw).not.toMatch(/pinHash|pinCifrado/)
    expect(estado.body.empleados.find((x: any) => x.empleadoId === a.empleado.id)).toMatchObject({ configurado: true, areaCaja: true })
    expect(estado.body.empleados.find((x: any) => x.empleadoId === m.empleado.id)).toBeUndefined()
    // El dueño no tiene forma de generar ni ver: la ruta del titular exige la sesión personal.
    expect((await json(await pinRoute.POST(req("POST", "/api/operativo/pin-caja", { cookie: e.owner.cookie }, { accion: "mostrar", empleadoId: a.empleado.id })))).status).toBe(401)
    const rev = await json(await pinDuenoRoute.DELETE(req("DELETE", "/api/negocio/empleados/pin-caja", { cookie: e.owner.cookie }, { empleadoId: a.empleado.id })))
    expect([rev.status, rev.body.revocado]).toEqual([200, true])
    expect(await db.pinCajaEmpleado.count({ where: { empleadoId: a.empleado.id, revocadoEn: null } })).toBe(0)
    expect((await obtenerPin(a.cookie, a.empleado.id, "mostrar")).status).toBe(404)
  })
})

describe("T7-F2 — identificación en la terminal", () => {
  ephemeralTest("nombre + PIN: el nombre solo no alcanza, el PIN de otro tampoco; sólo aparecen empleados de Caja con PIN", async () => {
    const e = await escenario({ salonActivo: true })
    const a = await e.empleado("Ana Terminal")
    const b = await e.empleado("Beto Terminal")
    const m = await e.empleado("Mozo Terminal", "mozo")
    const sinPin = await e.empleado("Sin Pin")
    const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
    const pb = (await obtenerPin(b.cookie, b.empleado.id)).body.pin as string
    const t = await e.terminal()
    const ctx = await contexto(t)
    expect(ctx.status).toBe(200)
    expect(ctx.body.responsable).toBeNull()
    expect(ctx.body.empleados.map((x: any) => x.id).sort()).toEqual([a.empleado.id, b.empleado.id].sort())
    expect(ctx.raw).not.toMatch(/pinHash|pinCifrado|permisos|areaOperativa|esperado/)
    expect(ctx.raw).not.toContain(pa)
    expect((await identificar(t, a.empleado.id, "")).status).toBe(401)
    expect((await identificar(t, a.empleado.id, pb === pa ? pinIncorrecto(pa) : pb)).status).toBe(401)
    expect((await identificar(t, m.empleado.id, pa)).status).toBe(401)
    expect((await identificar(t, sinPin.empleado.id, pa)).status).toBe(401)
    const ok = await identificar(t, a.empleado.id, pa)
    expect(ok.status).toBe(200)
    const ctx2 = await contexto(t)
    expect(ctx2.body.responsable).toMatchObject({ identificacionId: ok.body.identificacionId, empleadoId: a.empleado.id })
    const fila = await db.identificacionCajaTerminal.findUniqueOrThrow({ where: { id: ok.body.identificacionId } })
    expect([fila.terminalOperativaId, fila.sesionTerminalId, fila.empleadoId, fila.finalizadaEn]).toEqual([t.terminal.id, t.sesionId, a.empleado.id, null])
  })

  ephemeralTest("límite de intentos por empleado en TODAS las terminales (cambiar de PC no lo reinicia)", async () => {
    const e = await escenario()
    const a = await e.empleado("Ana Limite")
    const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
    const t1 = await e.terminal("PC 1")
    const t2 = await e.terminal("PC 2")
    const estados: number[] = []
    for (let i = 0; i < PIN_FALLOS_EMPLEADO; i++) estados.push((await identificar(t1, a.empleado.id, pinIncorrecto(pa))).status)
    expect(estados.slice(0, -1).every((s) => s === 401)).toBe(true)
    expect(estados.at(-1)).toBe(429)
    // Bloqueado también en otra PC, aun con el PIN correcto.
    expect((await identificar(t2, a.empleado.id, pa)).status).toBe(429)
    expect(await db.auditLog.count({ where: { userId: a.empleado.id, accion: "caja_terminal.pin_bloqueado" } })).toBeGreaterThanOrEqual(1)
    await db.loginThrottle.deleteMany({ where: { throttleKey: { in: [claveIntentosEmpleado(a.empleado.id), claveIntentosTerminal(t1.terminal.id), claveIntentosTerminal(t2.terminal.id)] } } })
    expect((await identificar(t2, a.empleado.id, pa)).status).toBe(200)
  })

  ephemeralTest("la terminal sin área Caja, de un rubro no genérico o revocada no identifica", async () => {
    const e = await escenario()
    const a = await e.empleado("Ana Rubro")
    const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
    const t = await e.terminal()
    await db.negocio.update({ where: { id: e.negocio.id }, data: { rubro: "restaurante" } })
    expect((await identificar(t, a.empleado.id, pa)).status).toBe(403)
    expect((await contexto(t)).status).toBe(403)
    await db.negocio.update({ where: { id: e.negocio.id }, data: { rubro: "negocio" } })
    await db.terminalOperativa.update({ where: { id: t.terminal.id }, data: { areas: JSON.stringify(["pyr"]), scopes: JSON.stringify(["pyr.ver"]) } })
    expect((await identificar(t, a.empleado.id, pa)).status).toBe(403)
  })
})

async function preparado() {
  const e = await escenario()
  const a = await e.empleado("Ana Vende")
  const b = await e.empleado("Beto Vende")
  const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
  const pb = (await obtenerPin(b.cookie, b.empleado.id)).body.pin as string
  const t = await e.terminal()
  const idA = (await identificar(t, a.empleado.id, pa)).body.identificacionId as string
  const venta = async (headers: Record<string, string>, key = randomUUID()) =>
    json(await ventasRoute.POST(req("POST", `/api/operativo/caja/${e.negocio.slug}/ventas`, { ...headers, "idempotency-key": key }, { metodoPago: "EFECTIVO", items: [{ productoId: e.producto.id, cantidad: 1 }] }), e.slugCtx))
  const turno = async (headers: Record<string, string>, body: unknown) =>
    json(await turnoRoute.POST(req("POST", `/api/operativo/caja/${e.negocio.slug}/turno`, { ...headers, "idempotency-key": randomUUID() }, body), e.slugCtx))
  const egreso = async (headers: Record<string, string>, key = randomUUID()) =>
    json(await egresosRoute.POST(req("POST", `/api/operativo/caja/${e.negocio.slug}/egresos`, { ...headers, "idempotency-key": key }, { naturaleza: "GASTO", categoria: "INSUMOS", importe: "100", motivo: "Bolsas" }), e.slugCtx))
  return { e, a, b, pa, pb, t, idA, venta, turno, egreso }
}

describe("T7-F2 — autoridad única de Caja: contexto personal y de terminal", () => {
  ephemeralTest("venta desde la terminal: actor EMPLEADO verificado, auditoría con la terminal, idempotente; sin la identificación vigente no hay venta", async () => {
    const p = await preparado()
    const sinId = await p.venta(terminalHeaders(p.t, null))
    expect([sinId.status, sinId.body.estado]).toEqual([401, "responsable_cambiado"])
    const otraId = await p.venta(terminalHeaders(p.t, "id-de-otra-pestana"))
    expect(otraId.status).toBe(401)
    const abierto = await p.turno(terminalHeaders(p.t, p.idA), { cajaFisicaId: p.e.cajaA.id, fondoInicial: "1000" })
    expect(abierto.status).toBe(201)
    const key = randomUUID()
    const v = await p.venta(terminalHeaders(p.t, p.idA), key)
    expect(v.status).toBe(201)
    const replay = await p.venta(terminalHeaders(p.t, p.idA), key)
    expect([replay.status, replay.body.id]).toEqual([200, v.body.id])
    const venta = await db.venta.findUniqueOrThrow({ where: { id: v.body.id } })
    expect([venta.actorTipo, venta.empleadoId]).toEqual(["EMPLEADO", p.a.empleado.id])
    expect(await db.venta.count({ where: { negocioId: p.e.negocio.id } })).toBe(1)
    const audit = await db.auditLog.findFirstOrThrow({ where: { accion: "venta.creada", recursoId: v.body.id } })
    expect(JSON.parse(audit.detalle).origen).toEqual({ tipo: "terminal", terminalOperativaId: p.t.terminal.id, identificacionId: p.idA })
    const turnoAudit = await db.auditLog.findFirstOrThrow({ where: { accion: "turno_caja.abierto", recursoId: abierto.body.turno.id } })
    expect(JSON.parse(turnoAudit.detalle).origen.terminalOperativaId).toBe(p.t.terminal.id)
  })

  ephemeralTest("la Caja personal no cambia: sin el encabezado usa SÓLO la sesión personal (sin origen en la auditoría) y con el encabezado nunca cae a la personal", async () => {
    const p = await preparado()
    const personal = await p.turno({ cookie: p.b.cookie }, { cajaFisicaId: p.e.cajaB.id, fondoInicial: "500" })
    expect(personal.status).toBe(201)
    const v = await p.venta({ cookie: `${p.b.cookie}; ${p.t.cookie}` })
    expect(v.status).toBe(201)
    expect((await db.venta.findUniqueOrThrow({ where: { id: v.body.id } })).empleadoId).toBe(p.b.empleado.id)
    const audit = await db.auditLog.findFirstOrThrow({ where: { accion: "venta.creada", recursoId: v.body.id } })
    expect(JSON.parse(audit.detalle).origen).toBeUndefined()
    // Encabezado de terminal con SÓLO la cookie personal: 401, nunca la sesión personal.
    const sinTerminal = await p.venta({ cookie: p.b.cookie, "x-deligo-contexto": "terminal", "x-deligo-identificacion": p.idA })
    expect([sinTerminal.status, sinTerminal.body.estado]).toEqual([401, "terminal_no_valida"])
    // Un fallo de terminal nunca borra la cookie personal.
    const res = await ventasRoute.POST(req("POST", `/api/operativo/caja/${p.e.negocio.slug}/ventas`, { cookie: p.b.cookie, "x-deligo-contexto": "terminal", "idempotency-key": randomUUID() }, {}), p.e.slugCtx)
    expect(res.headers.get("set-cookie") ?? "").not.toContain(OPERATIONAL_SESSION_COOKIE_NAME)
  })

  ephemeralTest("operaciones sensibles: confirmación con PIN del mismo responsable, terminal y contexto; no se reutiliza entre responsables", async () => {
    const p = await preparado()
    expect((await p.turno(terminalHeaders(p.t, p.idA), { cajaFisicaId: p.e.cajaA.id, fondoInicial: "1000" })).status).toBe(201)
    const key = randomUUID()
    const sinConfirmar = await p.egreso(terminalHeaders(p.t, p.idA), key)
    expect([sinConfirmar.status, sinConfirmar.body.code, sinConfirmar.body.contexto]).toEqual([403, "CONFIRMACION_PIN_REQUERIDA", "egreso"])
    expect(await db.egresoCaja.count({ where: { negocioId: p.e.negocio.id } })).toBe(0)
    // La confirmación de OTRO contexto no sirve.
    expect((await confirmar(p.t, p.idA, "cierre_turno", p.pa)).status).toBe(200)
    expect((await p.egreso(terminalHeaders(p.t, p.idA), key)).status).toBe(403)
    // PIN incorrecto no confirma.
    expect((await confirmar(p.t, p.idA, "egreso", pinIncorrecto(p.pa))).status).toBe(401)
    expect((await confirmar(p.t, p.idA, "egreso", p.pa)).status).toBe(200)
    const hecho = await p.egreso(terminalHeaders(p.t, p.idA), key)
    expect(hecho.status).toBe(201)
    const replay = await p.egreso(terminalHeaders(p.t, p.idA), key)
    expect(replay.status).toBe(200)
    expect(await db.egresoCaja.count({ where: { negocioId: p.e.negocio.id } })).toBe(1)
    // Cambio de responsable: B con SU PIN; la confirmación de A no se hereda.
    const idB = (await identificar(p.t, p.b.empleado.id, p.pb)).body.identificacionId as string
    expect((await db.identificacionCajaTerminal.findUniqueOrThrow({ where: { id: p.idA } })).motivoFin).toBe("cambio_responsable")
    expect((await p.egreso(terminalHeaders(p.t, idB))).status).toBe(403)
    // La confirmación de la identificación anterior ya no se puede usar ni crear.
    expect((await confirmar(p.t, p.idA, "egreso", p.pa)).status).toBe(401)
  })

  ephemeralTest("turnos: cambiar de responsable no transfiere ni cierra nada; el cierre ciego pide PIN y termina la identificación", async () => {
    const p = await preparado()
    const abierto = await p.turno(terminalHeaders(p.t, p.idA), { cajaFisicaId: p.e.cajaA.id, fondoInicial: "1000" })
    const turnoId = abierto.body.turno.id as string
    const idB = (await identificar(p.t, p.b.empleado.id, p.pb)).body.identificacionId as string
    const t = await db.turnoCaja.findUniqueOrThrow({ where: { id: turnoId } })
    expect([t.estado, t.responsableTipo, t.empleadoId]).toEqual(["ABIERTO", "EMPLEADO", p.a.empleado.id])
    // B no puede abrir en la caja ocupada por A ni cerrar el turno de A.
    expect((await p.turno(terminalHeaders(p.t, idB), { cajaFisicaId: p.e.cajaA.id, fondoInicial: "0" })).status).toBeGreaterThanOrEqual(400)
    expect(await confirmar(p.t, idB, "cierre_turno", p.pb).then((r) => r.status)).toBe(200)
    expect((await p.turno(terminalHeaders(p.t, idB), { action: "close", turnoCajaId: turnoId, efectivoContado: "1000" })).status).toBeGreaterThanOrEqual(400)
    expect((await db.turnoCaja.findUniqueOrThrow({ where: { id: turnoId } })).estado).toBe("ABIERTO")
    // A vuelve, confirma y cierra a ciegas su propio turno; la identificación termina.
    const idA2 = (await identificar(p.t, p.a.empleado.id, p.pa)).body.identificacionId as string
    expect((await p.turno(terminalHeaders(p.t, idA2), { action: "close", turnoCajaId: turnoId, efectivoContado: "1000" })).body.code).toBe("CONFIRMACION_PIN_REQUERIDA")
    expect((await confirmar(p.t, idA2, "cierre_turno", p.pa)).status).toBe(200)
    const cerrado = await p.turno(terminalHeaders(p.t, idA2), { action: "close", turnoCajaId: turnoId, efectivoContado: "1000" })
    expect(cerrado.status).toBe(200)
    expect(cerrado.raw).not.toMatch(PRIVADO)
    expect((await db.identificacionCajaTerminal.findUniqueOrThrow({ where: { id: idA2 } })).motivoFin).toBe("cierre_turno")
    expect((await contexto(p.t)).body.responsable).toBeNull()
  })

  ephemeralTest("revocación efectiva en el servidor: PIN revocado o regenerado, cambio de área y terminal revocada cortan la siguiente operación", async () => {
    const p = await preparado()
    expect((await p.venta(terminalHeaders(p.t, p.idA))).status).toBe(201)
    // Regenerar el PIN invalida la identificación hecha con el anterior.
    const nuevo = (await obtenerPin(p.a.cookie, p.a.empleado.id)).body.pin as string
    const r1 = await p.venta(terminalHeaders(p.t, p.idA))
    expect([r1.status, r1.body.estado]).toEqual([401, "identificacion_requerida"])
    expect((await db.identificacionCajaTerminal.findUniqueOrThrow({ where: { id: p.idA } })).motivoFin).toBe("pin_invalidado")
    // Cambio de área.
    const id2 = (await identificar(p.t, p.a.empleado.id, nuevo)).body.identificacionId as string
    await db.empleado.update({ where: { id: p.a.empleado.id }, data: { areaOperativa: "mozo" } })
    expect((await p.venta(terminalHeaders(p.t, id2))).status).toBe(401)
    expect((await db.identificacionCajaTerminal.findUniqueOrThrow({ where: { id: id2 } })).motivoFin).toBe("empleado_no_habilitado")
    // Revocación del PIN por el dueño.
    const idB = (await identificar(p.t, p.b.empleado.id, p.pb)).body.identificacionId as string
    await pinDuenoRoute.DELETE(req("DELETE", "/api/negocio/empleados/pin-caja", { cookie: p.e.owner.cookie }, { empleadoId: p.b.empleado.id }))
    expect((await p.venta(terminalHeaders(p.t, idB))).status).toBe(401)
    // Terminal revocada por el dueño.
    const pb2 = (await obtenerPin(p.b.cookie, p.b.empleado.id)).body.pin as string
    const idB2 = (await identificar(p.t, p.b.empleado.id, pb2)).body.identificacionId as string
    const rev = await revocarRoute.POST(req("POST", `/api/negocio/terminales-operativas/${p.t.terminal.id}/revocar`, { cookie: p.e.owner.cookie }), { params: Promise.resolve({ id: p.t.terminal.id }) })
    expect(rev.status).toBe(200)
    const r = await p.venta(terminalHeaders(p.t, idB2))
    expect([r.status, r.body.estado]).toEqual([401, "terminal_no_valida"])
    expect((await db.identificacionCajaTerminal.findUniqueOrThrow({ where: { id: idB2 } })).motivoFin).toBe("terminal_revocada")
    // La Caja personal del mismo empleado sigue funcionando.
    await p.turno({ cookie: p.b.cookie }, { cajaFisicaId: p.e.cajaB.id, fondoInicial: "0" })
    expect((await p.venta({ cookie: p.b.cookie })).status).toBe(201)
  })

  ephemeralTest("aislamiento: la terminal de un negocio no opera en otro, y un empleado identificado en otra PC deja la primera", async () => {
    const p = await preparado()
    const otro = await escenario()
    const r = await json(await ventasRoute.POST(req("POST", `/api/operativo/caja/${otro.negocio.slug}/ventas`, { ...terminalHeaders(p.t, p.idA), "idempotency-key": randomUUID() }, { metodoPago: "EFECTIVO", items: [{ productoId: otro.producto.id, cantidad: 1 }] }), otro.slugCtx))
    expect(r.status).toBe(403)
    expect(await db.venta.count({ where: { negocioId: otro.negocio.id } })).toBe(0)
    const t2 = await p.e.terminal("PC 2")
    expect((await identificar(t2, p.a.empleado.id, p.pa)).status).toBe(200)
    expect((await db.identificacionCajaTerminal.findUniqueOrThrow({ where: { id: p.idA } })).motivoFin).toBe("otra_terminal")
    expect((await p.venta(terminalHeaders(p.t, p.idA))).status).toBe(401)
  })
})

describe("T7-F2 — dueño: terminales de Caja e incorporación sin Salón", () => {
  ephemeralTest("crear una terminal Caja: negocio genérico sin Salón OK; rubro no genérico rechazado; el listado muestra el responsable", async () => {
    const e = await escenario({ salonActivo: false })
    const crear = await json(await terminalesRoute.POST(req("POST", "/api/negocio/terminales-operativas", { cookie: e.owner.cookie }, { nombre: "Caja principal", perfil: "caja_completo" })))
    expect(crear.status).toBe(201)
    expect(crear.body.terminal).toMatchObject({ perfil: "caja_completo", areas: ["caja"], scopes: ["caja.ver"] })
    const resto = await escenario({ rubro: "restaurante", salonActivo: true })
    expect((await json(await terminalesRoute.POST(req("POST", "/api/negocio/terminales-operativas", { cookie: resto.owner.cookie }, { nombre: "Caja", perfil: "caja_completo" })))).status).toBe(409)
    const a = await e.empleado("Ana Lista")
    const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
    const t = await e.terminal()
    await identificar(t, a.empleado.id, pa)
    const lista = await json(await terminalesRoute.GET(req("GET", "/api/negocio/terminales-operativas", { cookie: e.owner.cookie })))
    expect(lista.body.terminales.find((x: any) => x.id === t.terminal.id).responsableCaja.nombre).toBe("Ana Lista")
    expect(lista.raw).not.toContain(pa)
  })

  ephemeralTest("un cajero se vincula en un negocio genérico sin Salón y obtiene su PIN; un mozo sigue rechazado", async () => {
    const e = await escenario({ salonActivo: false })
    const puesto = async (area: string) => {
      const emp = await db.empleado.create({ data: { nombre: "Pendiente", codigo: `IV${randomUUID().slice(0, 6)}`.toUpperCase(), negocioId: e.negocio.id, areaOperativa: area, activo: true, eliminado: false } })
      const code = generateMozoInvitationCode()
      await db.codigoIncorporacionMozo.create({ data: { negocioId: e.negocio.id, empleadoObjetivoId: emp.id, rol: "mozo", codeHash: hashMozoInvitationCode(code), codePrefix: "TEST", expiresAt: getMozoInvitationExpiresAt() } })
      const cuenta = await db.cuentaOperativa.create({ data: { nombre: `Nuevo ${area}`, email: `nuevo-${area}-${randomUUID().slice(0, 8)}@example.test`, activo: true, eliminado: false } })
      const cookie = `${OPERATIONAL_SESSION_COOKIE_NAME}=${await createOperationalSession(cuenta.id)}`
      return { emp, code, cookie }
    }
    const caja = await puesto("caja")
    expect((await json(await unirseRoute.POST(req("POST", "/api/operativo/mozos/unirse", { cookie: caja.cookie }, { codigo: caja.code })))).status).toBe(200)
    expect((await obtenerPin(caja.cookie, caja.emp.id)).body.pin).toMatch(/^\d{6}$/)
    const mozo = await puesto("mozo")
    expect((await json(await unirseRoute.POST(req("POST", "/api/operativo/mozos/unirse", { cookie: mozo.cookie }, { codigo: mozo.code })))).status).toBe(409)
  })
})

describe("T7-F2 — autoridad ATÓMICA de intentos de PIN (concurrencia real sobre PostgreSQL)", () => {
  const fila = (clave: string) => db.loginThrottle.findUnique({ where: { throttleKey: clave } })

  ephemeralTest("20 PIN incorrectos SIMULTÁNEOS de un empleado desde dos PCs: exactamente 5 se verifican; los demás se rechazan sin verificar", async () => {
    const e = await escenario()
    const a = await e.empleado("Ana Concurrente")
    const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
    const t1 = await e.terminal("PC 1")
    const t2 = await e.terminal("PC 2")
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => identificar(i % 2 ? t1 : t2, a.empleado.id, pinIncorrecto(pa))))
    const estados = res.map((r) => r.status)
    expect(estados.filter((s) => s === 401)).toHaveLength(PIN_FALLOS_EMPLEADO - 1)
    expect(estados.filter((s) => s === 429)).toHaveLength(20 - (PIN_FALLOS_EMPLEADO - 1))
    expect((await fila(claveIntentosEmpleado(a.empleado.id)))?.count).toBe(PIN_FALLOS_EMPLEADO)
    const porTerminal = ((await fila(claveIntentosTerminal(t1.terminal.id)))?.count ?? 0) + ((await fila(claveIntentosTerminal(t2.terminal.id)))?.count ?? 0)
    expect(porTerminal).toBe(PIN_FALLOS_EMPLEADO) // la segunda dimensión revierte con la primera
    // Ni con el PIN correcto, en ninguna PC, hasta que venza la ventana.
    expect((await identificar(t1, a.empleado.id, pa)).status).toBe(429)
    expect((await identificar(t2, a.empleado.id, pa)).status).toBe(429)
    expect(await db.identificacionCajaTerminal.count({ where: { empleadoId: a.empleado.id } })).toBe(0)
  })

  ephemeralTest("límite por TERMINAL bajo concurrencia: 6 empleados × 4 intentos simultáneos en una PC → sólo 20 verificaciones", async () => {
    const e = await escenario()
    const t = await e.terminal()
    const emps = await Promise.all(Array.from({ length: 6 }, (_, i) => e.empleado(`Cajero ${i}`)))
    const pins = await Promise.all(emps.map(async (x) => (await obtenerPin(x.cookie, x.empleado.id)).body.pin as string))
    const res = await Promise.all(emps.flatMap((x, i) => Array.from({ length: 4 }, () => identificar(t, x.empleado.id, pinIncorrecto(pins[i])))))
    expect((await fila(claveIntentosTerminal(t.terminal.id)))?.count).toBe(PIN_FALLOS_TERMINAL)
    const porEmpleado = await Promise.all(emps.map(async (x) => (await fila(claveIntentosEmpleado(x.empleado.id)))?.count ?? 0))
    expect(porEmpleado.reduce((s, n) => s + n, 0)).toBe(PIN_FALLOS_TERMINAL)
    expect(res.filter((r) => r.status === 429).length).toBe(24 - PIN_FALLOS_TERMINAL + 1) // 4 sin verificar + el que agotó el límite
  })

  ephemeralTest("confirmaciones simultáneas con PIN incorrecto: mismo límite atómico; un PIN correcto libera su reserva", async () => {
    const e = await escenario()
    const a = await e.empleado("Ana Confirma")
    const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
    const t = await e.terminal()
    const id = (await identificar(t, a.empleado.id, pa)).body.identificacionId as string
    expect((await fila(claveIntentosEmpleado(a.empleado.id)))?.count).toBe(0) // la identificación correcta liberó su reserva
    expect((await confirmar(t, id, "egreso", pa)).status).toBe(200)
    expect((await fila(claveIntentosEmpleado(a.empleado.id)))?.count).toBe(0)
    const res = await Promise.all(Array.from({ length: 10 }, () => confirmar(t, id, "egreso", pinIncorrecto(pa))))
    expect(res.filter((r) => r.status === 401)).toHaveLength(PIN_FALLOS_EMPLEADO - 1)
    expect((await fila(claveIntentosEmpleado(a.empleado.id)))?.count).toBe(PIN_FALLOS_EMPLEADO)
    expect((await confirmar(t, id, "egreso", pa)).status).toBe(429)
  })

  ephemeralTest("sin la clave del servidor la verificación falla cerrado (503) y no consume intentos", async () => {
    const e = await escenario()
    const a = await e.empleado("Ana Sin Clave")
    const pa = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
    const t = await e.terminal()
    const clave = process.env.CAJA_PIN_ENCRYPTION_KEY
    delete process.env.CAJA_PIN_ENCRYPTION_KEY
    try {
      const r = await identificar(t, a.empleado.id, pa)
      expect([r.status, r.body.code]).toEqual([503, "PIN_NO_DISPONIBLE"])
    } finally {
      process.env.CAJA_PIN_ENCRYPTION_KEY = clave
    }
    expect(await fila(claveIntentosEmpleado(a.empleado.id))).toBeNull()
    // Con otra clave (rotada o perdida) el PIN guardado deja de verificar: hay que regenerarlo.
    process.env.CAJA_PIN_ENCRYPTION_KEY = randomBytes(32).toString("base64")
    try {
      expect((await identificar(t, a.empleado.id, pa)).status).toBe(401)
      expect((await obtenerPin(a.cookie, a.empleado.id, "mostrar")).status).toBe(503)
      const nuevo = (await obtenerPin(a.cookie, a.empleado.id)).body.pin as string
      expect((await identificar(t, a.empleado.id, nuevo)).status).toBe(200)
    } finally {
      process.env.CAJA_PIN_ENCRYPTION_KEY = clave
    }
  })
})

describe("T7-F2 — aislamiento entre responsables (dos empleados, ambas sesiones en el navegador, operaciones en curso)", () => {
  ephemeralTest("cambio de responsable DURANTE ventas en curso: cada venta es de quien la originó o se rechaza; nunca de B; pestañas viejas rechazadas", async () => {
    const p = await preparado()
    // El navegador de la PC tiene la cookie de terminal Y la sesión personal de B.
    const ambas = `${p.b.cookie}; ${p.t.cookie}`
    let idA = p.idA
    const creadas: string[] = []
    for (let ronda = 0; ronda < 6; ronda++) {
      const [venta, cambio] = await Promise.all([
        p.venta({ ...terminalHeaders(p.t, idA), cookie: ambas }),
        identificar(p.t, p.b.empleado.id, p.pb),
      ])
      expect(cambio.status).toBe(200)
      if (venta.status === 201) creadas.push(venta.body.id)
      else expect([venta.status, venta.body.estado]).toEqual([401, "responsable_cambiado"])
      // Petición demorada / pestaña vieja de A después del cambio: rechazada, sin venta.
      const tarde = await p.venta({ ...terminalHeaders(p.t, idA), cookie: ambas })
      expect([tarde.status, tarde.body.estado]).toEqual([401, "responsable_cambiado"])
      idA = (await identificar(p.t, p.a.empleado.id, p.pa)).body.identificacionId as string
    }
    const ventas = await db.venta.findMany({ where: { negocioId: p.e.negocio.id }, select: { id: true, empleadoId: true } })
    expect(ventas.map((v) => v.id).sort()).toEqual([...creadas].sort())
    expect(ventas.every((v) => v.empleadoId === p.a.empleado.id)).toBe(true)
    // Con el encabezado de terminal, la sesión personal de B presente nunca se usa.
    const sinId = await p.venta({ cookie: ambas, "x-deligo-contexto": "terminal" })
    expect([sinId.status, sinId.body.estado]).toEqual([401, "responsable_cambiado"])
    expect(await db.venta.count({ where: { negocioId: p.e.negocio.id, empleadoId: p.b.empleado.id } })).toBe(0)
    // La Caja personal de B (sin el encabezado) sigue siendo independiente y suya.
    const personal = await p.venta({ cookie: ambas })
    expect(personal.status).toBe(201)
    expect((await db.venta.findUniqueOrThrow({ where: { id: personal.body.id } })).empleadoId).toBe(p.b.empleado.id)
    const audit = await db.auditLog.findFirstOrThrow({ where: { accion: "venta.creada", recursoId: personal.body.id } })
    expect(JSON.parse(audit.detalle).origen).toBeUndefined()
  })

  ephemeralTest("confirmación pendiente de A al cambiar a B: no se usa para B ni se completa como A", async () => {
    const p = await preparado()
    expect((await p.turno(terminalHeaders(p.t, p.idA), { cajaFisicaId: p.e.cajaA.id, fondoInicial: "1000" })).status).toBe(201)
    const key = randomUUID()
    expect((await p.egreso(terminalHeaders(p.t, p.idA), key)).body.code).toBe("CONFIRMACION_PIN_REQUERIDA")
    // Mientras A tiene el diálogo abierto, B se identifica.
    const idB = (await identificar(p.t, p.b.empleado.id, p.pb)).body.identificacionId as string
    // A confirma tarde: su identificación ya terminó.
    expect((await confirmar(p.t, p.idA, "egreso", p.pa)).status).toBe(401)
    // El reintento de A (misma clave) no pasa; tampoco con la identificación de B sin confirmación de B.
    expect((await p.egreso(terminalHeaders(p.t, p.idA), key)).status).toBe(401)
    expect((await p.egreso(terminalHeaders(p.t, idB), key)).body.code).toBe("CONFIRMACION_PIN_REQUERIDA")
    expect(await db.egresoCaja.count({ where: { negocioId: p.e.negocio.id } })).toBe(0)
  })

  ephemeralTest("revocación de la terminal durante una operación en curso: o se registró ANTES como de A, o no se registra", async () => {
    const p = await preparado()
    const [venta, rev] = await Promise.all([
      p.venta(terminalHeaders(p.t, p.idA)),
      revocarRoute.POST(req("POST", `/api/negocio/terminales-operativas/${p.t.terminal.id}/revocar`, { cookie: p.e.owner.cookie }), { params: Promise.resolve({ id: p.t.terminal.id }) }),
    ])
    expect(rev.status).toBe(200)
    const ventas = await db.venta.findMany({ where: { negocioId: p.e.negocio.id } })
    if (venta.status === 201) expect(ventas.map((v) => [v.id, v.empleadoId])).toEqual([[venta.body.id, p.a.empleado.id]])
    else expect([venta.status, ventas.length]).toEqual([401, 0])
    expect((await p.venta(terminalHeaders(p.t, p.idA))).status).toBe(401)
  })
})
