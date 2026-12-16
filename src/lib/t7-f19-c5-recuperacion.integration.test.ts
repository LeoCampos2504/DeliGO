/// <reference types="bun-types" />

// T7-F19-C5: recuperación de pedidos invitados con clave privada, sobre PostgreSQL efímero y con compras invitadas OFF
// en todo el archivo. Rutas reales (emisión, reserva, confirmación) y núcleo compartido. Cubre: la clave nunca se
// guarda; canje completo con la orden G3 revocar-acceso; otros pedidos de ambas sesiones intactos; sesión original
// revocada; respuestas perdidas en ambos pasos con y sin cookie; presupuestos (inválidas, reserva, emisión,
// confirmaciones inválidas) sin bloquear claves válidas ni reintentos idempotentes; reserva con tope; regeneración;
// nueva clave tras el canje; secreto ausente y rotación; cuenta abierta sin vinculación; concurrencia con dos
// conexiones (dos canjes, canje contra regeneración, revocación de la sesión mientras espera el bloqueo) y M83.
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import { PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { crearSesionInvitado, INVITADO_COOKIE, resolverAccesoPedidoInvitado, sesionDestinatariaPedidoInvitado } from "@/lib/sesion-invitado"
import { seudonimoInvitado } from "@/lib/realtime-invitado"
import { normalizarClaveRecuperacion } from "@/lib/recuperacion-invitado-formato"
import { confirmarCanjeInvitado, LIMITES_CANJE, reservarCanjeInvitado, RESERVA_TOPE_MS } from "@/lib/recuperacion-invitado"
import { GET as estadoClaveRuta, POST as emitirRuta } from "@/app/api/invitado/pedidos/[id]/clave/route"
import { POST as reservarRuta } from "@/app/api/invitado/recuperar/route"
import { POST as confirmarRuta } from "@/app/api/invitado/recuperar/confirmar/route"
import { DELETE as cerrarSesionRuta } from "@/app/api/invitado/sesion/route"

setDefaultTimeout(120_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C5 requiere una base efímera PostgreSQL en loopback.")
}

const SECRETO = "test-only-recuperacion-secret-0123456789abcdef"
process.env.INVITADO_RECUPERACION_HMAC_KEY = SECRETO
delete process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR
process.env.REALTIME_INTERNAL_SERVICE_URL = "http://chat.test"
process.env.REALTIME_INTERNAL_PUBLISH_SECRET = "test-only-internal-publish-secret-01234567890123456789"
process.env.REALTIME_SOCKET_TOKEN_SECRET = "test-only-realtime-secret-01234567890123456789"

const origen = "https://deligo.test"
const prefijo = `test-f19c5-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const clienteId = `${prefijo}-cliente`
let flagOriginal: boolean | null = null
let cuentaCliente: string
const otraConexion = new PrismaClient()

type Invitado = { id: string; cookie: string }
const sesionesCreadas: string[] = []

// --- captura del servicio de chat (orden G3) -------------------------------------------------------------------
type Envio = { path: string; body: Record<string, unknown> }
let envios: Envio[] = []
const fetchOriginal = globalThis.fetch
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(url))
  if (u.host !== "chat.test") throw new Error("solicitud de red inesperada: " + u.host)
  envios.push({ path: u.pathname, body: JSON.parse(String(init?.body)) })
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } })
}) as typeof fetch

let ip = 0
function request(path: string, cookies: string[], init: { method?: string; body?: unknown; origin?: string | null } = {}) {
  const headers = new Headers({ "Content-Type": "application/json", "x-forwarded-for": `10.5.${Math.floor(ip / 250)}.${ip++ % 250}` })
  if (init.origin !== null) headers.set("Origin", init.origin ?? origen)
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  const body = init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body)
  return new NextRequest(origen + path, { method: init.method ?? "POST", headers, body })
}
const cuerpo = async (r: Response) => JSON.parse(await r.text())
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const emitir = (cookie: string, pedidoId: string) => emitirRuta(request(`/api/invitado/pedidos/${pedidoId}/clave`, [cookie]), params(pedidoId))
const estadoClave = (cookie: string, pedidoId: string) =>
  estadoClaveRuta(request(`/api/invitado/pedidos/${pedidoId}/clave`, [cookie], { method: "GET" }), params(pedidoId))
const reservar = (cookies: string[], clave: unknown, origin?: string | null) => reservarRuta(request("/api/invitado/recuperar", cookies, { body: { clave }, origin }))
const confirmar = (cookies: string[], reserva: unknown) => confirmarRuta(request("/api/invitado/recuperar/confirmar", cookies, { body: { reserva } }))

function cookieDe(r: Response): string | null {
  const set = r.headers.get("set-cookie")
  const m = set?.match(new RegExp(`${INVITADO_COOKIE}=([A-Za-z0-9_-]{43})`))
  return m ? `${INVITADO_COOKIE}=${m[1]}` : null
}

async function nuevaSesion(): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date())
  sesionesCreadas.push(id)
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}

async function pedido(sesion: Invitado, extra: Record<string, unknown> = {}) {
  const id = `${prefijo}-${randomUUID()}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C5", clienteNombre: "Alias C5",
    total: 110, totalProductos: 100, metodoEntrega: "retiro", estado: "recibido", ...extra } })
  await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: sesion.id, accesos: { create: { sesionId: sesion.id } } } })
  return id
}

const ve = async (s: Invitado, pedidoId: string) =>
  (await resolverAccesoPedidoInvitado(db, request("/x", [s.cookie]), pedidoId))?.sesionId === s.id

async function claveEmitida(s: Invitado, pedidoId: string): Promise<string> {
  const r = await emitir(s.cookie, pedidoId)
  expect(r.status).toBe(201)
  expect(r.headers.get("Cache-Control")).toBe("private, no-store")
  const { clave } = await cuerpo(r)
  expect(clave).toMatch(/^DG1-/)
  return clave
}

/** Canje completo desde un navegador sin cookie: devuelve la sesión nueva. */
async function canjear(clave: string, cookies: string[] = []): Promise<Invitado> {
  const r1 = await reservar(cookies, clave)
  expect(r1.status).toBe(200)
  const b1 = await cuerpo(r1)
  expect(b1.estado).toBe("reservado")
  const cookie = cookieDe(r1) ?? cookies.find((c) => c.startsWith(INVITADO_COOKIE))!
  const r2 = await confirmar([...cookies.filter((c) => !c.startsWith(INVITADO_COOKIE)), cookie], b1.reserva)
  expect(r2.status).toBe(200)
  const b2 = await cuerpo(r2)
  expect(b2.estado).toBe("autorizado")
  const sesion = await db.sesionInvitado.findFirst({ where: { accesos: { some: { pedidoId: b2.pedidoId, revocadoEn: null } } }, select: { id: true } })
  sesionesCreadas.push(sesion!.id)
  return { id: sesion!.id, cookie }
}

async function rechaza(operacion: () => PromiseLike<unknown>) {
  let aceptada = true
  try { await operacion() } catch { aceptada = false }
  expect(aceptada).toBe(false)
}

const activos = (pedidoId: string) => db.accesoPedidoInvitado.count({ where: { pedidoId, revocadoEn: null } })
const ordenesRevocacion = () => envios.filter((e) => e.path === "/internal/realtime/revocar").map((e) => e.body)

beforeAll(async () => {
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY, pedidosInvitadosHabilitados: false }, update: { pedidosInvitadosHabilitados: false } })
  await db.negocio.create({ data: { id: negocioId, slug: negocioId, nombre: "Negocio C5", usuario: negocioId, email: `${negocioId}@example.test`,
    password: "fixture", lat: -34.7, lng: -58.7, aprobado: true, suspendido: false } })
  await db.cliente.create({ data: { id: clienteId, nombre: clienteId, email: `${clienteId}@example.test` } })
  cuentaCliente = `${SESSION_COOKIE_NAME}=${await createSession(clienteId, "cliente")}`
})

beforeEach(async () => {
  envios = []
  // Presupuestos globales: cada prueba parte de cero (base efímera, sólo este archivo los usa).
  await db.presupuestoCanjeInvitado.deleteMany({})
})

afterAll(async () => {
  globalThis.fetch = fetchOriginal
  // Base efímera: los datos ficticios se borran con el mejor esfuerzo.
  await db.negocio.deleteMany({ where: { id: negocioId } }).catch(() => undefined)
  await db.sesionInvitado.deleteMany({ where: { id: { in: sesionesCreadas } } }).catch(() => undefined)
  await db.presupuestoCanjeInvitado.deleteMany({}).catch(() => undefined)
  await db.sesion.deleteMany({ where: { userId: clienteId } }).catch(() => undefined)
  await db.cliente.deleteMany({ where: { id: clienteId } }).catch(() => undefined)
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: flagOriginal } })
  await otraConexion.$disconnect()
  await db.$disconnect()
})

test("emisión: sólo con permiso vigente, la clave sale una vez y la base guarda sólo el derivado", async () => {
  const A = await nuevaSesion()
  const otro = await nuevaSesion()
  const p = await pedido(A)
  expect((await emitir(otro.cookie, p)).status).toBe(404)
  expect((await emitirRuta(request(`/api/invitado/pedidos/${p}/clave`, [A.cookie], { origin: "https://otro.test" }), params(p))).status).toBe(403)
  expect(await cuerpo(await estadoClave(A.cookie, p))).toEqual({ emitida: false, emitidaEn: null })

  const clave = await claveEmitida(A, p)
  const normalizada = normalizarClaveRecuperacion(clave)!
  const filas = await db.claveRecuperacionInvitado.findMany({ where: { pedidoId: p } })
  expect(filas).toHaveLength(1)
  expect(filas[0]).toMatchObject({ estado: "ACTIVA", emitidaPorSesionId: A.id })
  expect(JSON.stringify(filas)).not.toContain(normalizada)
  expect(JSON.stringify(filas)).not.toContain(SECRETO)
  const estado = await cuerpo(await estadoClave(A.cookie, p))
  expect(estado.emitida).toBe(true)
  expect(JSON.stringify(estado)).not.toContain(normalizada)
  expect((await estadoClave(otro.cookie, p)).status).toBe(404)
})

test("canje completo con compras OFF: la sesión nueva gana sólo ese pedido; los demás de ambas sesiones quedan intactos y sale revocar-acceso", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const otroDeA = await pedido(A)
  const C = await nuevaSesion()
  const deC = await pedido(C)
  const clave = await claveEmitida(A, p)

  const r1 = await reservar([C.cookie], clave)
  expect(r1.status).toBe(200)
  expect(cookieDe(r1)).toBeNull() // reutiliza la sesión vigente de la cookie: sin Set-Cookie
  const b1 = await cuerpo(r1)
  expect(b1).toEqual({ estado: "reservado", reserva: expect.any(String), codigo: p.slice(-6), negocioNombre: "Negocio C5" })
  expect(await ve(A, p)).toBe(true) // el paso 1 no consume ni revoca nada

  const r2 = await confirmar([C.cookie], b1.reserva)
  expect(await cuerpo(r2)).toEqual({ estado: "autorizado", pedidoId: p })
  expect(await ve(C, p)).toBe(true)
  expect(await ve(A, p)).toBe(false)
  expect(await ve(A, otroDeA)).toBe(true)
  expect(await ve(C, deC)).toBe(true)
  expect(await activos(p)).toBe(1)
  // G2 de C4: el evento en vivo del comprador ya tiene como destinataria sólo a la sesión nueva.
  expect(await sesionDestinatariaPedidoInvitado(db, p)).toBe(C.id)
  expect(await db.accesoPedidoInvitado.findUnique({ where: { pedidoId_sesionId: { pedidoId: p, sesionId: A.id } } }))
    .toMatchObject({ revocadoEn: expect.any(Date), motivoRevocacion: "canje" })
  expect(await db.claveRecuperacionInvitado.findFirst({ where: { pedidoId: p } })).toMatchObject({ estado: "CONSUMIDA", consumidaPorSesionId: C.id })
  expect(await db.reservaCanjeInvitado.count({ where: { claveId: b1.reserva } })).toBe(0)
  expect(await db.sesionInvitado.findUnique({ where: { id: A.id }, select: { revocadaEn: true } })).toEqual({ revocadaEn: null })
  const ordenes = ordenesRevocacion()
  expect(ordenes).toHaveLength(1)
  expect(ordenes[0]).toMatchObject({ kind: "revocacion-invitado", accion: "revocar-acceso", sub: seudonimoInvitado(A.id), pedidoId: p })
  expect(JSON.stringify(ordenes[0])).not.toContain(A.id)
  // La clave es de un solo uso.
  expect((await reservar([], clave)).status).toBe(404)
})

test("navegador sin sesión: el paso 1 crea una sesión de 24 h con Set-Cookie; con una cuenta abierta no vincula (D-C5-2)", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([cuentaCliente], clave)
  const cookie = cookieDe(r1)
  expect(cookie).not.toBeNull()
  const nueva = await db.sesionInvitado.findFirst({ where: { reservasCanje: { some: {} }, id: { notIn: sesionesCreadas } }, orderBy: { creadaEn: "desc" } })
  sesionesCreadas.push(nueva!.id)
  const horas = (nueva!.expiraSinPedidosEn.getTime() - nueva!.creadaEn.getTime()) / 3_600_000
  expect(horas).toBe(24)
  const r2 = await confirmar([cuentaCliente, cookie!], (await cuerpo(r1)).reserva)
  expect(r2.status).toBe(200)
  expect(await db.pedido.findUnique({ where: { id: p }, select: { clienteId: true } })).toEqual({ clienteId: null })
})

test("precisión 3: la clave recupera el pedido aunque la sesión original esté cerrada", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const cierre = await cerrarSesionRuta(request("/api/invitado/sesion", [A.cookie], { method: "DELETE" }))
  expect(cierre.status).toBe(204)
  const B = await canjear(clave)
  expect(await ve(B, p)).toBe(true)
  expect(await activos(p)).toBe(1)
})

test("respuestas perdidas en el paso 1: sin cookie aplicada se repite con otra sesión; con cookie aplicada se renueva la misma reserva", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  // Primera respuesta perdida antes de aplicar la cookie: el navegador repite sin cookie.
  const perdida = await reservar([], clave)
  expect(perdida.status).toBe(200)
  const sinCookie = await confirmar([], (await cuerpo(perdida)).reserva)
  expect(await cuerpo(sinCookie)).toEqual({ code: "REPETIR_RESERVA" })
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const reserva1 = (await cuerpo(r1)).reserva
  expect(await db.reservaCanjeInvitado.count({ where: { claveId: reserva1 } })).toBe(2)
  // Respuesta perdida con la cookie ya aplicada: repetir el paso 1 renueva la reserva de la misma sesión.
  const r1b = await reservar([cookie], clave)
  expect(cookieDe(r1b)).toBeNull()
  expect((await cuerpo(r1b)).reserva).toBe(reserva1)
  expect(await db.reservaCanjeInvitado.count({ where: { claveId: reserva1 } })).toBe(2)
  const r2 = await confirmar([cookie], reserva1)
  expect(r2.status).toBe(200)
  // La sesión huérfana del primer intento queda sin pedidos y purgable a las 24 h.
  expect(await db.reservaCanjeInvitado.count({ where: { claveId: reserva1 } })).toBe(0)
  const huerfana = await db.sesionInvitado.findFirst({ where: { accesos: { none: {} }, expiraSinPedidosEn: { lte: new Date(Date.now() + 86_400_000) }, id: { notIn: sesionesCreadas } } })
  expect(huerfana).not.toBeNull()
})

test("respuestas perdidas en el paso 2: repetir la confirmación o el paso 1 con la misma cookie es idempotente y no cobra", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  expect((await confirmar([cookie], reserva)).status).toBe(200)
  envios = []
  for (let i = 0; i < LIMITES_CANJE.confirmacion_invalida.limite + 2; i++) {
    expect(await cuerpo(await confirmar([cookie], reserva))).toEqual({ estado: "autorizado", pedidoId: p })
  }
  expect(await cuerpo(await reservar([cookie], clave))).toEqual({ estado: "ya_autorizado", pedidoId: p })
  expect(ordenesRevocacion()).toHaveLength(0)
  expect(await db.presupuestoCanjeInvitado.count({ where: { ambito: { in: ["confirmacion_invalida", "invalidas_min"] } } })).toBe(0)
  expect(await activos(p)).toBe(1)
})

test("claves inválidas: 404 uniforme, cobran el presupuesto global y al agotarse dan 429 sin bloquear una clave válida", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const X = await nuevaSesion()
  const ajena = normalizarClaveRecuperacion(await claveEmitida(X, await pedido(X)))!
  // Mal formada: 404 sin consultar ni cobrar.
  const mal = await reservar([], "DG1-AAAA")
  expect(await cuerpo(mal)).toEqual({ code: "CLAVE_NO_VERIFICABLE", error: expect.any(String) })
  expect(await db.presupuestoCanjeInvitado.count({ where: { ambito: { startsWith: "invalidas" } } })).toBe(0)
  // Bien formadas pero inexistentes (se altera el cuerpo y se recalcula el control).
  const { caracterControlClave } = await import("@/lib/recuperacion-invitado-formato")
  const falsa = (i: number) => { const c = ajena.slice(0, 25) + "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[i % 32]; return c + caracterControlClave(c) }
  let rechazos404 = 0
  for (let i = 0; i < LIMITES_CANJE.invalidas_min.limite; i++) {
    const n = falsa(i)
    if (n.slice(0, 26) === ajena.slice(0, 26)) continue
    const r = await reservar([], n)
    if (r.status === 404) rechazos404++
  }
  expect(rechazos404).toBeGreaterThan(0)
  for (let i = 0; i < 3; i++) await reservar([], falsa(i + 7))
  const r429 = await reservar([], falsa(3))
  expect(r429.status).toBe(429)
  expect(r429.headers.get("Retry-After")).toBe("60")
  // La clave válida no consume ni depende del presupuesto de inválidas.
  const r = await reservar([], clave)
  expect(r.status).toBe(200)
  expect((await cuerpo(r)).estado).toBe("reservado")
})

test("presupuesto de reserva por clave (10/h, también las renovaciones) y de emisión por pedido (10/día)", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  for (let i = 1; i < LIMITES_CANJE.reserva.limite; i++) expect((await reservar([cookie], clave)).status).toBe(200)
  expect((await reservar([cookie], clave)).status).toBe(429)
  // Emisión: la primera ya consumió 1.
  for (let i = 1; i < LIMITES_CANJE.emision.limite; i++) expect((await emitir(A.cookie, p)).status).toBe(201)
  expect((await emitir(A.cookie, p)).status).toBe(429)
  expect(await db.claveRecuperacionInvitado.count({ where: { pedidoId: p, estado: "ACTIVA" } })).toBe(1)
})

test("precisión 2: confirmaciones inválidas cobran por sesión y al agotarse dan 429; una reserva legítima sigue confirmando", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  for (let i = 0; i < LIMITES_CANJE.confirmacion_invalida.limite; i++) {
    expect((await confirmar([cookie], `inexistente-${i}`)).status).toBe(404)
  }
  expect((await confirmar([cookie], "inexistente-x")).status).toBe(429)
  expect((await confirmar([cookie], { no: "texto" })).status).toBe(429)
  expect(await cuerpo(await confirmar([cookie], reserva))).toEqual({ estado: "autorizado", pedidoId: p })
})

test("regeneración: la clave anterior queda revocada (regenerada) con sus reservas; tras el canje la sesión nueva emite otra y la anterior no", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const vieja = await claveEmitida(A, p)
  const r1 = await reservar([], vieja)
  const reservaVieja = (await cuerpo(r1)).reserva
  const nueva = await claveEmitida(A, p)
  expect(await db.claveRecuperacionInvitado.findUnique({ where: { id: reservaVieja } })).toMatchObject({ estado: "REVOCADA", motivoRevocacion: "regenerada" })
  expect(await db.reservaCanjeInvitado.count({ where: { claveId: reservaVieja } })).toBe(0)
  expect((await confirmar([cookieDe(r1)!], reservaVieja)).status).toBe(404)
  expect((await reservar([], vieja)).status).toBe(404)

  const B = await canjear(nueva)
  expect((await emitir(A.cookie, p)).status).toBe(404)
  expect(await cuerpo(await estadoClave(B.cookie, p))).toEqual({ emitida: false, emitidaEn: null })
  const otra = await claveEmitida(B, p)
  // El pedido puede volver al primer navegador con la clave nueva (su permiso revocado se reactiva).
  const r = await reservar([A.cookie], otra)
  const r2 = await confirmar([A.cookie], (await cuerpo(r)).reserva)
  expect(r2.status).toBe(200)
  expect(await ve(A, p)).toBe(true)
  expect(await ve(B, p)).toBe(false)
  expect(await activos(p)).toBe(1)
})

test("reserva con vencimiento y tope: vencida pide repetir el paso 1; las renovaciones nunca pasan del tope", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const t0 = new Date()
  const r1 = await reservarCanjeInvitado(db, request("/x", []), clave, t0)
  expect(r1.kind).toBe("reservado")
  if (r1.kind !== "reservado") return
  const cookie = `${INVITADO_COOKIE}=${r1.tokenNuevo}`
  sesionesCreadas.push((await db.reservaCanjeInvitado.findFirst({ where: { claveId: r1.reserva } }))!.sesionId)
  expect(await confirmarCanjeInvitado(db, request("/x", [cookie]), r1.reserva, new Date(t0.getTime() + 11 * 60_000))).toEqual({ kind: "repetir_reserva" })
  for (const minutos of [8, 16, 24, 29]) {
    await db.presupuestoCanjeInvitado.deleteMany({})
    const r = await reservarCanjeInvitado(db, request("/x", [cookie]), clave, new Date(t0.getTime() + minutos * 60_000))
    expect(r.kind).toBe("reservado")
  }
  const fila = await db.reservaCanjeInvitado.findFirst({ where: { claveId: r1.reserva } })
  expect(fila!.topeEn.getTime()).toBe(t0.getTime() + RESERVA_TOPE_MS)
  expect(fila!.venceEn.getTime()).toBe(fila!.topeEn.getTime())
  // Pasado el tope se recrea (creadaEn y tope nuevos).
  await db.presupuestoCanjeInvitado.deleteMany({})
  const tarde = new Date(t0.getTime() + 31 * 60_000)
  await reservarCanjeInvitado(db, request("/x", [cookie]), clave, tarde)
  const recreada = await db.reservaCanjeInvitado.findFirst({ where: { claveId: r1.reserva } })
  expect(recreada!.creadaEn.getTime()).toBe(tarde.getTime())
  expect(await confirmarCanjeInvitado(db, request("/x", [cookie]), r1.reserva, new Date(tarde.getTime() + 60_000))).toMatchObject({ kind: "autorizado" })
})

test("secreto ausente: 503 cerrado en emisión y reserva; rotación: una clave emitida con el secreto anterior sigue sirviendo", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  delete process.env.INVITADO_RECUPERACION_HMAC_KEY
  try {
    expect((await emitir(A.cookie, p)).status).toBe(503)
    expect((await reservar([], "DG1-0000")).status).toBe(503)
  } finally {
    process.env.INVITADO_RECUPERACION_HMAC_KEY = SECRETO
  }
  const clave = await claveEmitida(A, p)
  process.env.INVITADO_RECUPERACION_HMAC_KEY = "test-only-recuperacion-secret-NUEVO-0123456789"
  process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR = SECRETO
  try {
    const B = await canjear(clave)
    expect(await ve(B, p)).toBe(true)
  } finally {
    process.env.INVITADO_RECUPERACION_HMAC_KEY = SECRETO
    delete process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR
  }
})

test("fuera de la ventana o pedido de mesa: la clave no recupera nada", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  await db.pedido.update({ where: { id: p }, data: { estado: "entregado", entregadoFecha: new Date(Date.now() - 31 * 86_400_000) } })
  expect((await reservar([], clave)).status).toBe(404)
  expect((await emitir(A.cookie, p)).status).toBe(404)
})

test("concurrencia: dos navegadores confirman la misma clave a la vez; gana uno y queda un solo permiso activo", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const rB = await reservar([], clave)
  const rC = await reservar([], clave)
  const [cB, cC] = [cookieDe(rB)!, cookieDe(rC)!]
  const reserva = (await cuerpo(rB)).reserva
  const [x, y] = await Promise.all([confirmar([cB], reserva), confirmar([cC], reserva)])
  expect([x.status, y.status].sort()).toEqual([200, 404])
  expect(await activos(p)).toBe(1)
  expect(await ve(A, p)).toBe(false)
  expect(ordenesRevocacion()).toHaveLength(1)
})

test("concurrencia: canje contra regeneración de la clave; el resultado es uno u otro, nunca ambos", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const [conf, regen] = await Promise.all([confirmar([cookie], (await cuerpo(r1)).reserva), emitir(A.cookie, p)])
  if (conf.status === 200) {
    expect(regen.status).toBe(404)
    expect(await db.claveRecuperacionInvitado.count({ where: { pedidoId: p, estado: "ACTIVA" } })).toBe(0)
  } else {
    expect(conf.status).toBe(404)
    expect(regen.status).toBe(201)
    expect(await ve(A, p)).toBe(true)
  }
  expect(await activos(p)).toBe(1)
  expect(await db.claveRecuperacionInvitado.count({ where: { pedidoId: p, estado: "ACTIVA" } })).toBeLessThanOrEqual(1)
})

test("precisión 5: si la sesión se cierra mientras la confirmación espera el bloqueo del pedido, no concede nada", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  const sesionNueva = (await db.reservaCanjeInvitado.findFirst({ where: { claveId: reserva } }))!.sesionId
  sesionesCreadas.push(sesionNueva)
  let confirmacion: Promise<Response> | null = null
  await otraConexion.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${p} FOR UPDATE`
    confirmacion = confirmar([cookie], reserva)
    await new Promise((r) => setTimeout(r, 400))
    await tx.sesionInvitado.update({ where: { id: sesionNueva }, data: { revocadaEn: new Date() } })
  }, { timeout: 20_000 })
  const r = await confirmacion!
  expect(r.status).toBe(404)
  expect(await ve(A, p)).toBe(true)
  expect(await db.claveRecuperacionInvitado.findFirst({ where: { pedidoId: p } })).toMatchObject({ estado: "ACTIVA" })
})

test("M83: CHECK de estado, motivo y un solo ACTIVA por pedido; motivo de acceso sólo con revocación", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  await claveEmitida(A, p)
  const base = { pedidoId: p, versionSecreto: "0".repeat(16), emitidaPorSesionId: A.id }
  await rechaza(() => db.claveRecuperacionInvitado.create({ data: { ...base, digest: "a".repeat(64) } }))
  await rechaza(() => db.claveRecuperacionInvitado.create({ data: { ...base, digest: "b".repeat(64), estado: "CONSUMIDA" } }))
  await rechaza(() => db.claveRecuperacionInvitado.create({ data: { ...base, digest: "c".repeat(64), estado: "REVOCADA", revocadaEn: new Date(), motivoRevocacion: "otro" } }))
  await rechaza(() => db.claveRecuperacionInvitado.create({ data: { ...base, digest: "NO-HEX".padEnd(64, "x"), estado: "REVOCADA", revocadaEn: new Date(), motivoRevocacion: "regenerada" } }))
  await rechaza(() => db.accesoPedidoInvitado.update({ where: { pedidoId_sesionId: { pedidoId: p, sesionId: A.id } }, data: { motivoRevocacion: "canje" } }))
  await rechaza(() => db.presupuestoCanjeInvitado.create({ data: { ambito: "otro", clave: "x", ventanaInicio: new Date(), usados: 1, limite: 1 } }))
})
