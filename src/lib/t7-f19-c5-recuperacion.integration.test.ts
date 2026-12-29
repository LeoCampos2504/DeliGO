/// <reference types="bun-types" />

// T7-F19-C5: recuperación de pedidos invitados con clave privada, sobre PostgreSQL efímero y con compras invitadas OFF
// en todo el archivo. Rutas reales (emisión, reserva, confirmación) y núcleo compartido. Cubre: la clave nunca se
// guarda; canje completo con la orden G3 revocar-acceso; otros pedidos de ambas sesiones intactos; sesión original
// revocada; respuestas perdidas en ambos pasos con y sin cookie; presupuestos (inválidas, reserva, emisión,
// confirmaciones inválidas) sin bloquear claves válidas ni reintentos idempotentes; reserva con tope; regeneración;
// nueva clave tras el canje; secreto ausente y rotación; cuenta abierta sin vinculación; concurrencia con dos
// conexiones (dos canjes, canje contra regeneración, revocación de la sesión mientras espera el bloqueo) y M83.
// Revisión independiente: H-C5-01 (secreto y rotación en la confirmación), H-C5-02 (cobro de los caminos inválidos
// detectados bajo bloqueo) y H-C5-04 (canje contra cancelación y contra mensaje del invitado anterior, ambos órdenes).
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
import { POST as cancelarRuta } from "@/app/api/invitado/pedidos/[id]/cancelar/route"
import { POST as chatTextoRuta } from "@/app/api/invitado/pedidos/[id]/chat/route"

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
function request(path: string, cookies: string[], init: { method?: string; body?: unknown; origin?: string | null; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ "Content-Type": "application/json", "x-forwarded-for": `10.5.${Math.floor(ip / 250)}.${ip++ % 250}`, ...init.headers })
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
const cancelar = (cookie: string, pedidoId: string) => cancelarRuta(request(`/api/invitado/pedidos/${pedidoId}/cancelar`, [cookie]), params(pedidoId))
const escribir = (cookie: string, pedidoId: string, texto: string) => chatTextoRuta(request(`/api/invitado/pedidos/${pedidoId}/chat`, [cookie],
  { body: { texto }, headers: { "Idempotency-Key": randomUUID() } }), params(pedidoId))
const usados = async (ambito: string) =>
  (await db.presupuestoCanjeInvitado.aggregate({ where: { ambito }, _sum: { usados: true } }))._sum.usados ?? 0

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

const dormir = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
type Tx = Parameters<Parameters<typeof otraConexion.$transaction>[0]>[0]
async function bloqueadas(tx: Tx): Promise<number> {
  const [{ n }] = await tx.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
  return n
}
async function esperarBloqueadas(tx: Tx, n: number) {
  for (let i = 0; i < 400; i++) {
    if ((await bloqueadas(tx)) >= n) return
    await dormir(25)
  }
  throw new Error("la operación no quedó esperando el bloqueo del pedido")
}
/**
 * Orden forzado sobre la fila del pedido: otra conexión la retiene; la primera operación queda en la cola, después la
 * segunda; al soltarla, PostgreSQL las atiende en ese orden (cola de bloqueo de la tupla). Opcionalmente, `mientras`
 * modifica datos con el bloqueo retenido (antes de que las operaciones lo obtengan).
 */
async function enOrden<A, B>(pedidoId: string, primera: () => Promise<A>, segunda?: () => Promise<B>, mientras?: (tx: Tx) => Promise<void>) {
  let a!: Promise<A>
  let b: Promise<B> | undefined
  await otraConexion.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${pedidoId} FOR UPDATE`
    const base = await bloqueadas(tx)
    a = primera()
    await esperarBloqueadas(tx, base + 1)
    if (segunda) {
      b = segunda()
      await esperarBloqueadas(tx, base + 2)
    }
    if (mientras) await mientras(tx)
  }, { timeout: 30_000 })
  return [await a, b ? await b : undefined] as const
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
  // Bien formadas pero inexistentes: se cambia el último carácter del cuerpo por otro DISTINTO y se recalcula el control.
  const { ALFABETO_CLAVE, caracterControlClave, LARGO_CUERPO_CLAVE } = await import("@/lib/recuperacion-invitado-formato")
  const verdadero = ajena[LARGO_CUERPO_CLAVE - 1]
  const otros = [...ALFABETO_CLAVE].filter((x) => x !== verdadero)
  expect(otros).toHaveLength(ALFABETO_CLAVE.length - 1)
  const falsa = (i: number) => { const c = ajena.slice(0, LARGO_CUERPO_CLAVE - 1) + otros[i % otros.length]; return c + caracterControlClave(c) }
  for (const i of otros.keys()) expect([falsa(i) === ajena, normalizarClaveRecuperacion(falsa(i))]).toEqual([false, falsa(i)])
  let rechazos404 = 0
  for (let i = 0; i < LIMITES_CANJE.invalidas_min.limite; i++) {
    const r = await reservar([], falsa(i))
    expect([404, 429]).toContain(r.status) // ninguna falsa se acepta nunca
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
  // H-C5-02: fuera de la ventana se clasifica como clave inválida (presupuesto global), no como reserva.
  expect([await usados("invalidas_min"), await usados("reserva")]).toEqual([1, 0])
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
  // H-C5-02: la perdedora cobra una confirmación inválida, se detecte antes o bajo el bloqueo; la ganadora, nada.
  expect(await usados("confirmacion_invalida")).toBe(1)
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

// --- H-C5-01: secreto y rotación en la confirmación -------------------------------------------------------------

const NUEVO = "test-only-recuperacion-secret-NUEVO-0123456789"
async function conSecretos<T>(vigente: string | null, anterior: string | null, fn: () => Promise<T>): Promise<T> {
  if (vigente === null) delete process.env.INVITADO_RECUPERACION_HMAC_KEY
  else process.env.INVITADO_RECUPERACION_HMAC_KEY = vigente
  if (anterior === null) delete process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR
  else process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR = anterior
  try {
    return await fn()
  } finally {
    process.env.INVITADO_RECUPERACION_HMAC_KEY = SECRETO
    delete process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR
  }
}

test("H-C5-01: sin secreto la confirmación de una reserva válida da 503 sin efectos; con el secreto vuelve a confirmar", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  const cerrada = await conSecretos(null, null, () => confirmar([cookie], reserva))
  expect(cerrada.status).toBe(503)
  expect(await cuerpo(cerrada)).toMatchObject({ code: "RECUPERACION_NO_DISPONIBLE" })
  expect(await ve(A, p)).toBe(true)
  expect(await db.claveRecuperacionInvitado.findFirst({ where: { pedidoId: p } })).toMatchObject({ estado: "ACTIVA" })
  expect(ordenesRevocacion()).toHaveLength(0)
  expect(await usados("confirmacion_invalida")).toBe(0)
  expect(await cuerpo(await confirmar([cookie], reserva))).toEqual({ estado: "autorizado", pedidoId: p })
})

test("H-C5-01: rotación con una reserva pendiente: confirma con el secreto anterior aceptado; retirado ANTERIOR, no confirma ni cobra", async () => {
  const A = await nuevaSesion()
  const p1 = await pedido(A)
  const p2 = await pedido(A)
  const c1 = await claveEmitida(A, p1)
  const c2 = await claveEmitida(A, p2)
  // Reserva tomada antes de rotar; la confirmación ocurre ya rotado (vigente NUEVO, anterior SECRETO).
  const r1 = await reservar([], c1)
  const k1 = cookieDe(r1)!
  const reserva1 = (await cuerpo(r1)).reserva
  const ok = await conSecretos(NUEVO, SECRETO, () => confirmar([k1], reserva1))
  expect(ok.status).toBe(200)
  // Reserva tomada durante la rotación con el secreto anterior; se retira ANTERIOR antes de confirmar.
  const r2 = await conSecretos(NUEVO, SECRETO, () => reservar([], c2))
  expect(r2.status).toBe(200)
  const k2 = cookieDe(r2)!
  const reserva2 = (await cuerpo(r2)).reserva
  envios = []
  const retirada = await conSecretos(NUEVO, null, () => confirmar([k2], reserva2))
  expect(retirada.status).toBe(404)
  expect(await ve(A, p2)).toBe(true)
  expect(await db.claveRecuperacionInvitado.findUnique({ where: { id: reserva2 } })).toMatchObject({ estado: "ACTIVA" })
  expect(ordenesRevocacion()).toHaveLength(0)
  expect(await usados("confirmacion_invalida")).toBe(0)
  // La clave ya no se puede verificar: el paso 1 la trata como inválida. El titular puede regenerarla.
  expect(await conSecretos(NUEVO, null, async () => (await reservar([], c2)).status)).toBe(404)
  expect(await conSecretos(NUEVO, null, async () => (await emitir(A.cookie, p2)).status)).toBe(201)
})

test("H-C5-01: una confirmación ya hecha sigue siendo idempotente con el secreto retirado y no concede nada nuevo", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  expect((await confirmar([cookie], reserva)).status).toBe(200)
  envios = []
  const repetida = await conSecretos(NUEVO, null, () => confirmar([cookie], reserva))
  expect(await cuerpo(repetida)).toEqual({ estado: "autorizado", pedidoId: p })
  expect(ordenesRevocacion()).toHaveLength(0)
  expect(await activos(p)).toBe(1)
  expect(await ve(A, p)).toBe(false)
  // Otra sesión con la misma reserva no obtiene nada (cobra como inválida).
  const X = await nuevaSesion()
  expect((await conSecretos(NUEVO, null, () => confirmar([X.cookie], reserva))).status).toBe(404)
  expect(await usados("confirmacion_invalida")).toBe(1)
})

// --- H-C5-02: presupuestos de los caminos inválidos ---------------------------------------------------------------

test("H-C5-02: una clave ACTIVA sin reserva propia es inválida y cobra; la reserva propia vencida pide repetir sin cobrar", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const { reserva } = await cuerpo(r1)
  sesionesCreadas.push((await db.reservaCanjeInvitado.findFirst({ where: { claveId: reserva } }))!.sesionId)
  const X = await nuevaSesion()
  const ajena = await confirmar([X.cookie], reserva)
  expect(ajena.status).toBe(404)
  expect(await cuerpo(ajena)).toEqual({ code: "CLAVE_NO_VERIFICABLE", error: expect.any(String) })
  expect(await usados("confirmacion_invalida")).toBe(1)
  expect(await ve(A, p)).toBe(true)
  // Reserva propia vencida (sin pasar el tope): REPETIR_RESERVA, sin cobro.
  const vencida = await confirmarCanjeInvitado(db, request("/x", [cookieDe(r1)!]), reserva, new Date(Date.now() + 11 * 60_000))
  expect(vencida).toEqual({ kind: "repetir_reserva" })
  expect(await usados("confirmacion_invalida")).toBe(1)
})

test("H-C5-02: caminos inválidos detectados recién bajo el bloqueo cobran después de la transacción (paso 1 y paso 2)", async () => {
  // Paso 1: la clave se revoca mientras la reserva espera el bloqueo del pedido.
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const [paso1] = await enOrden(p, () => reservar([], clave), undefined, async (tx) => {
    await tx.claveRecuperacionInvitado.updateMany({ where: { pedidoId: p, estado: "ACTIVA" }, data: { estado: "REVOCADA", revocadaEn: new Date(), motivoRevocacion: "regenerada" } })
  })
  expect(paso1.status).toBe(404)
  expect([await usados("reserva"), await usados("invalidas_min")]).toEqual([1, 1])

  // Paso 2: la reserva propia desaparece mientras la confirmación espera el bloqueo.
  const B = await nuevaSesion()
  const q = await pedido(B)
  const claveQ = await claveEmitida(B, q)
  const r1 = await reservar([], claveQ)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  sesionesCreadas.push((await db.reservaCanjeInvitado.findFirst({ where: { claveId: reserva } }))!.sesionId)
  const [paso2] = await enOrden(q, () => confirmar([cookie], reserva), undefined, async (tx) => {
    await tx.reservaCanjeInvitado.deleteMany({ where: { claveId: reserva } })
  })
  expect(paso2.status).toBe(404)
  expect(await usados("confirmacion_invalida")).toBe(1)
  expect(await ve(B, q)).toBe(true)
  expect(await db.claveRecuperacionInvitado.findUnique({ where: { id: reserva } })).toMatchObject({ estado: "ACTIVA" })

  // Pedido que sale de la ventana entre la reserva y la confirmación: inválida, con cobro.
  const C = await nuevaSesion()
  const w = await pedido(C)
  const claveW = await claveEmitida(C, w)
  const rw = await reservar([], claveW)
  const cookieW = cookieDe(rw)!
  const reservaW = (await cuerpo(rw)).reserva
  sesionesCreadas.push((await db.reservaCanjeInvitado.findFirst({ where: { claveId: reservaW } }))!.sesionId)
  await db.pedido.update({ where: { id: w }, data: { estado: "entregado", entregadoFecha: new Date(Date.now() - 31 * 86_400_000) } })
  expect((await confirmar([cookieW], reservaW)).status).toBe(404)
  expect(await usados("confirmacion_invalida")).toBe(2)
})

// --- H-C5-04: concurrencia con acciones del invitado anterior, ambos órdenes ------------------------------------------

test("H-C5-04: canje contra cancelación del invitado anterior: canje primero → la cancelación es 404 y el pedido sigue", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  const [conf, canc] = await enOrden(p, () => confirmar([cookie], reserva), () => cancelar(A.cookie, p))
  expect(conf.status).toBe(200)
  expect(canc!.status).toBe(404)
  expect(await db.pedido.findUnique({ where: { id: p }, select: { estado: true } })).toEqual({ estado: "recibido" })
  expect(await ve(A, p)).toBe(false)
  expect(await activos(p)).toBe(1)
})

test("H-C5-04: canje contra cancelación del invitado anterior: cancelación primero → cancela con su permiso y el canje recupera el pedido cancelado", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  const [canc, conf] = await enOrden(p, () => cancelar(A.cookie, p), () => confirmar([cookie], reserva))
  expect(canc.status).toBe(200)
  expect(conf!.status).toBe(200)
  expect(await db.pedido.findUnique({ where: { id: p }, select: { estado: true, canceladoPor: true } })).toEqual({ estado: "cancelado", canceladoPor: "cliente" })
  expect(await ve(A, p)).toBe(false)
  expect(await activos(p)).toBe(1)
  // La nueva sesión no puede cancelar otra vez (409 del núcleo compartido), sin efectos.
  const nueva = (await db.accesoPedidoInvitado.findFirst({ where: { pedidoId: p, revocadoEn: null } }))!.sesionId
  sesionesCreadas.push(nueva)
  expect((await cancelar(cookie, p)).status).toBe(409)
})

test("H-C5-04: canje contra mensaje del invitado anterior: canje primero → el mensaje es 404 y no se guarda", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  const [conf, msg] = await enOrden(p, () => confirmar([cookie], reserva), () => escribir(A.cookie, p, "MSG-ANTERIOR"))
  expect(conf.status).toBe(200)
  expect(msg!.status).toBe(404)
  expect(await db.chatMensaje.count({ where: { pedidoId: p } })).toBe(0)
  expect((await db.pedido.findUniqueOrThrow({ where: { id: p } })).chatRevision).toBe(0)
  expect(envios.filter((e) => e.path !== "/internal/realtime/revocar")).toHaveLength(0)
})

test("H-C5-04: canje contra mensaje del invitado anterior: mensaje primero → se guarda con su autoría y el canje lo deja visible para la sesión nueva", async () => {
  const A = await nuevaSesion()
  const p = await pedido(A)
  const clave = await claveEmitida(A, p)
  const r1 = await reservar([], clave)
  const cookie = cookieDe(r1)!
  const { reserva } = await cuerpo(r1)
  const [msg, conf] = await enOrden(p, () => escribir(A.cookie, p, "MSG-ANTERIOR"), () => confirmar([cookie], reserva))
  expect(msg.status).toBe(201)
  expect(conf!.status).toBe(200)
  const filas = await db.chatMensaje.findMany({ where: { pedidoId: p }, select: { autorTipo: true, autorRef: true, texto: true } })
  expect(filas).toEqual([{ autorTipo: "invitado", autorRef: A.id, texto: "MSG-ANTERIOR" }])
  expect(await ve(A, p)).toBe(false)
  const nueva = (await db.accesoPedidoInvitado.findFirst({ where: { pedidoId: p, revocadoEn: null } }))!.sesionId
  sesionesCreadas.push(nueva)
  // Un mensaje posterior del invitado anterior ya no entra.
  expect((await escribir(A.cookie, p, "MSG-TARDE")).status).toBe(404)
  expect(await db.chatMensaje.count({ where: { pedidoId: p } })).toBe(1)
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
