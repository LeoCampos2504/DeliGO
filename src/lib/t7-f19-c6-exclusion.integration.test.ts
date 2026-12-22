/// <reference types="bun-types" />

// T7-F19-C6 etapa 5 (diseño §4.1 y P6): exclusión permanente de los pedidos vinculados (`vinculadoEn IS NULL`) en todos
// los puntos de acceso invitado de C1 (detalle, listas, seguimiento, resumen, revisado, acciones de C3-B, chat de C3-C y
// adjuntos), C4 (token, sala, sesión del servicio y destinatario de G2) y C5 (emisión, estado, reserva y confirmación),
// con PostgreSQL efímero y rutas reales. Tres grupos:
//   X · defensa en profundidad: un pedido vinculado con un acceso o una clave residual (estado que M84 rechaza al commit,
//       forzado acá con los triggers desactivados) no responde por ninguna vía invitada; el pedido hermano sí.
//   V · vinculación válida (reglas de M84) y borrado de la cuenta: el pedido no reaparece, no recupera accesos, claves ni
//       reservas, y la concurrencia con acciones del invitado da un resultado u otro, en ambos órdenes.
//   P6 · el resolver de C1 revalida con la hora posterior al bloqueo: un cierre confirmado mientras la operación esperaba
//       no produce un 404 falso (residuo de F-C5-01).
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import { PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import {
  bloquearAccesoPedidoInvitado, crearSesionInvitado, INVITADO_COOKIE, resolverAccesoPedidoInvitado, resolverSesionInvitado,
  sesionDestinatariaPedidoInvitado, sesionInvitadoActivaPorId,
} from "@/lib/sesion-invitado"
import { GET as listaRuta } from "@/app/api/invitado/pedidos/route"
import { GET as detalleRuta } from "@/app/api/invitado/pedidos/[id]/route"
import { GET as seguimientoRuta } from "@/app/api/invitado/pedidos/[id]/tracking/route"
import { GET as resumenRuta } from "@/app/api/invitado/pedidos/resumen/route"
import { POST as revisadoRuta } from "@/app/api/invitado/pedidos/[id]/revisado/route"
import { POST as cancelarRuta } from "@/app/api/invitado/pedidos/[id]/cancelar/route"
import { POST as confirmarRecepcionRuta } from "@/app/api/invitado/pedidos/[id]/confirmar/route"
import { GET as chatLeerRuta, POST as chatEscribirRuta } from "@/app/api/invitado/pedidos/[id]/chat/route"
import { GET as estadoClaveRuta, POST as emitirRuta } from "@/app/api/invitado/pedidos/[id]/clave/route"
import { POST as reservarRuta } from "@/app/api/invitado/recuperar/route"
import { POST as confirmarCanjeRuta } from "@/app/api/invitado/recuperar/confirmar/route"
import { POST as salaRuta } from "@/app/api/invitado/realtime/sala/route"
import { POST as tokenRuta } from "@/app/api/invitado/realtime/token/route"

setDefaultTimeout(120_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C6 etapa 5 requiere una base efímera PostgreSQL en loopback.")
}

process.env.INVITADO_RECUPERACION_HMAC_KEY = "test-only-recuperacion-secret-0123456789abcdef"
delete process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR
process.env.REALTIME_INTERNAL_SERVICE_URL = "http://chat.test"
process.env.REALTIME_INTERNAL_PUBLISH_SECRET = "test-only-internal-publish-secret-01234567890123456789"
process.env.REALTIME_SOCKET_TOKEN_SECRET = "test-only-realtime-secret-01234567890123456789"

const origen = "https://deligo.test"
const prefijo = `test-f19c6e5-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const otraConexion = new PrismaClient()
const sesionesCreadas: string[] = []
const clientesCreados: string[] = []

const fetchOriginal = globalThis.fetch
globalThis.fetch = (async (url: RequestInfo | URL) => {
  const u = new URL(String(url))
  if (u.host !== "chat.test") throw new Error("solicitud de red inesperada: " + u.host)
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } })
}) as typeof fetch

type Invitado = { id: string; cookie: string }
type Tx = Parameters<Parameters<typeof otraConexion.$transaction>[0]>[0]
const sql = (t: Tx | typeof db, texto: string, ...valores: unknown[]) => t.$executeRawUnsafe(texto, ...valores)

let ip = 0
function request(path: string, cookies: string[], init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ "Content-Type": "application/json", Origin: origen,
    "x-forwarded-for": `10.6.${Math.floor(ip / 250)}.${ip++ % 250}`, ...init.headers })
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  const body = init.body === undefined ? undefined : JSON.stringify(init.body)
  return new NextRequest(origen + path, { method: init.method ?? "POST", headers, body })
}
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const texto = async (r: Response) => await r.text()

const rutas = {
  lista: (s: Invitado) => listaRuta(request("/api/invitado/pedidos", [s.cookie], { method: "GET" })),
  detalle: (s: Invitado, p: string) => detalleRuta(request(`/api/invitado/pedidos/${p}`, [s.cookie], { method: "GET" }), params(p)),
  seguimiento: (s: Invitado, p: string) => seguimientoRuta(request(`/api/invitado/pedidos/${p}/tracking`, [s.cookie], { method: "GET" }), params(p)),
  resumen: (s: Invitado) => resumenRuta(request("/api/invitado/pedidos/resumen", [s.cookie], { method: "GET" })),
  revisado: (s: Invitado, p: string, estado = "recibido") =>
    revisadoRuta(request(`/api/invitado/pedidos/${p}/revisado`, [s.cookie], { body: { estado } }), params(p)),
  cancelar: (s: Invitado, p: string) => cancelarRuta(request(`/api/invitado/pedidos/${p}/cancelar`, [s.cookie]), params(p)),
  confirmarRecepcion: (s: Invitado, p: string) => confirmarRecepcionRuta(request(`/api/invitado/pedidos/${p}/confirmar`, [s.cookie]), params(p)),
  chatLeer: (s: Invitado, p: string) => chatLeerRuta(request(`/api/invitado/pedidos/${p}/chat`, [s.cookie], { method: "GET" }), params(p)),
  chatEscribir: (s: Invitado, p: string, t = "hola") => chatEscribirRuta(request(`/api/invitado/pedidos/${p}/chat`, [s.cookie],
    { body: { texto: t }, headers: { "Idempotency-Key": randomUUID() } }), params(p)),
  estadoClave: (s: Invitado, p: string) => estadoClaveRuta(request(`/api/invitado/pedidos/${p}/clave`, [s.cookie], { method: "GET" }), params(p)),
  emitir: (s: Invitado, p: string) => emitirRuta(request(`/api/invitado/pedidos/${p}/clave`, [s.cookie]), params(p)),
  reservar: (cookies: string[], clave: string) => reservarRuta(request("/api/invitado/recuperar", cookies, { body: { clave } })),
  confirmarCanje: (cookies: string[], reserva: unknown) => confirmarCanjeRuta(request("/api/invitado/recuperar/confirmar", cookies, { body: { reserva } })),
  sala: (s: Invitado, p: string) => salaRuta(request("/api/invitado/realtime/sala", [s.cookie], { body: { pedidoId: p } })),
  token: (s: Invitado) => tokenRuta(request("/api/invitado/realtime/token", [s.cookie])),
}

async function nuevaSesion(expiraSinPedidosMs?: number): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date(), expiraSinPedidosMs)
  sesionesCreadas.push(id)
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}

async function pedido(sesion: Invitado, extra: Record<string, unknown> = {}) {
  const id = `${prefijo}-${randomUUID()}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C6-5", clienteNombre: "Alias C6-5",
    total: 110, totalProductos: 100, metodoEntrega: "retiro", estado: "recibido", ...extra } })
  await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: sesion.id, accesos: { create: { sesionId: sesion.id } } } })
  return id
}

async function cuenta(): Promise<string> {
  const id = `${prefijo}-cliente-${randomUUID()}`
  await db.cliente.create({ data: { id, nombre: id, email: `${id}@example.test` } })
  clientesCreados.push(id)
  return id
}

async function claveEmitida(s: Invitado, p: string): Promise<string> {
  const r = await rutas.emitir(s, p)
  expect(r.status).toBe(201)
  return (JSON.parse(await r.text()) as { clave: string }).clave
}

/** Vinculación válida con las reglas de M84 (bloqueos de §4 y efectos de §2.4.4), en READ COMMITTED. */
async function vincular(t: Tx | typeof db, pedidoId: string, clienteId: string) {
  await t.$queryRawUnsafe(`SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, pedidoId)
  await t.$queryRawUnsafe(`SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = $1 FOR NO KEY UPDATE`, pedidoId)
  await t.$queryRawUnsafe(`SELECT 1 FROM "clientes" WHERE "id" = $1 FOR SHARE`, clienteId)
  await sql(t, `UPDATE "pedidos" SET "clienteId" = $2 WHERE "id" = $1 AND "clienteId" IS NULL`, pedidoId, clienteId)
  await sql(t, `UPDATE "pedidos_invitado" SET "vinculadoClienteId" = $2, "vinculadoEn" = clock_timestamp() WHERE "pedidoId" = $1`, pedidoId, clienteId)
  await sql(t, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = now(), "motivoRevocacion" = 'vinculacion'
    WHERE "pedidoId" = $1 AND "revocadoEn" IS NULL`, pedidoId)
  await sql(t, `DELETE FROM "reservas_canje_invitado" WHERE "claveId" IN (SELECT "id" FROM "claves_recuperacion_invitado" WHERE "pedidoId" = $1)`, pedidoId)
  await sql(t, `UPDATE "claves_recuperacion_invitado" SET "estado" = 'REVOCADA', "revocadaEn" = now(), "motivoRevocacion" = 'vinculacion'
    WHERE "pedidoId" = $1 AND "estado" = 'ACTIVA'`, pedidoId)
}
const vincularSolo = (pedidoId: string, clienteId: string) => db.$transaction((t) => vincular(t, pedidoId, clienteId))

/** Borrado legítimo de la cuenta (§2.4.4): titularidad a NULL y fila borrada; `vinculadoEn` queda intacto. */
async function borrarCuenta(clienteId: string) {
  await db.$transaction(async (t) => {
    await sql(t, `UPDATE "pedidos" SET "clienteId" = NULL WHERE "clienteId" = $1`, clienteId)
    await sql(t, `DELETE FROM "clientes" WHERE "id" = $1`, clienteId)
  })
}

/**
 * Estado que M84 rechaza al commit (acceso vigente o clave ACTIVA en un pedido vinculado, cuenta ya borrada), forzado con
 * los triggers desactivados para comprobar que la exclusión de las rutas no depende de esa verificación.
 */
async function vinculadoConResiduos(pedidoId: string) {
  await db.$transaction(async (t) => {
    await sql(t, `SET LOCAL session_replication_role = replica`)
    await sql(t, `UPDATE "pedidos_invitado" SET "vinculadoEn" = clock_timestamp() WHERE "pedidoId" = $1`, pedidoId)
  })
}

async function rechazaAlCommit(fn: (t: Tx) => Promise<unknown>) {
  let error = ""
  try { await db.$transaction(async (t) => { await fn(t) }) } catch (e) { error = String((e as Error)?.message ?? e) }
  expect(error).toContain("DELIGO_C6_INCONSISTENTE")
}

const dormir = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function bloqueadas(): Promise<number> {
  const [{ n }] = await otraConexion.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
  return n
}
async function esperarBloqueadas(n: number) {
  for (let i = 0; i < 600; i++) {
    if ((await bloqueadas()) >= n) return
    await dormir(25)
  }
  throw new Error("la operación no quedó esperando el bloqueo del pedido")
}

/**
 * Orden forzado sobre la fila del pedido: otra conexión la retiene; las operaciones entran a la cola en el orden dado
 * (cola de bloqueo de la tupla) y, al soltarla, PostgreSQL las atiende en ese orden. `mientras` corre con la fila
 * retenida, antes de soltarla.
 */
async function enOrden(pedidoId: string, operaciones: Array<() => Promise<unknown>>, mientras?: (tx: Tx) => Promise<void>) {
  const enCurso: Promise<unknown>[] = []
  await otraConexion.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${pedidoId} FOR UPDATE`
    const base = await bloqueadas()
    for (const [i, op] of operaciones.entries()) {
      enCurso.push(op())
      await esperarBloqueadas(base + i + 1)
    }
    if (mientras) await mientras(tx)
  }, { timeout: 60_000 })
  return Promise.all(enCurso)
}

async function noDisponible(r: Response) {
  expect(r.status).toBe(404)
  expect(await texto(r)).toContain("PEDIDO_NO_DISPONIBLE")
}

const activosDe = (pedidoId: string) => db.accesoPedidoInvitado.count({ where: { pedidoId, revocadoEn: null } })
const mensajesDe = (pedidoId: string) => db.chatMensaje.count({ where: { pedidoId } })

beforeAll(async () => {
  await db.negocio.create({ data: { id: negocioId, slug: negocioId, nombre: "Negocio C6-5", usuario: negocioId, email: `${negocioId}@example.test`,
    password: "fixture", lat: -34.7, lng: -58.7, aprobado: true, suspendido: false } })
})

beforeEach(async () => {
  // Presupuestos globales de la recuperación: cada prueba parte de cero (base efímera).
  await db.presupuestoCanjeInvitado.deleteMany({})
})

afterAll(async () => {
  globalThis.fetch = fetchOriginal
  // Base efímera: limpieza con el mejor esfuerzo (la cascada desde pedidos se lleva la fila invitada y sus hijos).
  await db.pedido.deleteMany({ where: { negocioId } }).catch(() => undefined)
  await db.sesionInvitado.deleteMany({ where: { id: { in: sesionesCreadas } } }).catch(() => undefined)
  for (const id of clientesCreados) await db.cliente.deleteMany({ where: { id } }).catch(() => undefined)
  await db.negocio.deleteMany({ where: { id: negocioId } }).catch(() => undefined)
  await otraConexion.$disconnect()
})

// --- X · defensa en profundidad --------------------------------------------------------------------------------------

test("X1 · lecturas: detalle, seguimiento, lista, resumen, chat y estado de la clave excluyen el pedido vinculado; el hermano sigue", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const hermano = await pedido(s)
  await vinculadoConResiduos(vinculado)
  expect(await activosDe(vinculado)).toBe(1) // el residuo existe: la exclusión no depende de él

  await noDisponible(await rutas.detalle(s, vinculado))
  await noDisponible(await rutas.seguimiento(s, vinculado))
  await noDisponible(await rutas.chatLeer(s, vinculado))
  await noDisponible(await rutas.estadoClave(s, vinculado))
  const lista = await texto(await rutas.lista(s))
  expect(lista).not.toContain(vinculado)
  expect(lista).toContain(hermano)
  const resumen = JSON.parse(await texto(await rutas.resumen(s))) as { activos: number; hayPedidos: boolean }
  expect(resumen.activos).toBe(1)
  expect(resumen.hayPedidos).toBe(true)

  expect((await rutas.detalle(s, hermano)).status).toBe(200)
  expect((await rutas.seguimiento(s, hermano)).status).toBe(200)
  expect((await rutas.chatLeer(s, hermano)).status).toBe(200)
  expect((await rutas.estadoClave(s, hermano)).status).toBe(200)
})

test("X2 · acciones y escrituras: revisado, chat, emisión de clave, cancelar y confirmar dan 404 sin efectos; el hermano sigue", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const hermano = await pedido(s)
  await vinculadoConResiduos(vinculado)

  await noDisponible(await rutas.revisado(s, vinculado))
  await noDisponible(await rutas.chatEscribir(s, vinculado))
  await noDisponible(await rutas.emitir(s, vinculado))
  await noDisponible(await rutas.confirmarRecepcion(s, vinculado))
  await noDisponible(await rutas.cancelar(s, vinculado))
  expect(await mensajesDe(vinculado)).toBe(0)
  expect(await db.claveRecuperacionInvitado.count({ where: { pedidoId: vinculado } })).toBe(0)
  expect((await db.pedido.findUnique({ where: { id: vinculado }, select: { estado: true } }))?.estado).toBe("recibido")

  // Revalidación bajo bloqueo de acciones y adjuntos (C3-B, C3-C) y resolver de las descargas de adjuntos.
  const req = request("/x", [s.cookie])
  expect(await db.$transaction((tx) => bloquearAccesoPedidoInvitado(tx, req, vinculado))).toBe(false)
  expect(await resolverAccesoPedidoInvitado(db, req, vinculado)).toBeNull()
  expect(await db.$transaction((tx) => bloquearAccesoPedidoInvitado(tx, req, hermano))).toBe(true)

  expect((await rutas.revisado(s, hermano)).status).toBe(204)
  expect((await rutas.chatEscribir(s, hermano)).status).toBe(201)
  expect((await rutas.emitir(s, hermano)).status).toBe(201)
})

test("X3 · C4: sala y destinatario de G2 excluyen el pedido; una sesión que sólo vivía por él deja de ser válida para token y servicio", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const hermano = await pedido(s)
  const sola = await nuevaSesion(-60_000) // sin plazo propio: vive sólo por sus pedidos
  const soloVinculado = await pedido(sola)
  await vinculadoConResiduos(vinculado)
  await vinculadoConResiduos(soloVinculado)

  await noDisponible(await rutas.sala(s, vinculado))
  expect((await rutas.sala(s, hermano)).status).toBe(200)
  expect(await sesionDestinatariaPedidoInvitado(db, vinculado)).toBeNull()
  expect(await sesionDestinatariaPedidoInvitado(db, hermano)).toBe(s.id)

  expect((await rutas.token(s)).status).toBe(200)
  expect(await sesionInvitadoActivaPorId(db, s.id)).toBe(true)
  expect((await rutas.token(sola)).status).toBe(404)
  expect(await sesionInvitadoActivaPorId(db, sola.id)).toBe(false)
  expect(await resolverSesionInvitado(db, request("/x", [sola.cookie]))).toBeNull()
})

test("X4 · C5: una clave ACTIVA residual de un pedido vinculado no reserva ni concede un acceso nuevo", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const clave = await claveEmitida(s, vinculado)
  await vinculadoConResiduos(vinculado)

  const r = await rutas.reservar([], clave)
  expect(r.status).toBe(404)
  expect(r.headers.get("set-cookie") ?? "").not.toContain(INVITADO_COOKIE)
  expect(await db.reservaCanjeInvitado.count({ where: { clave: { pedidoId: vinculado } } })).toBe(0)
  expect(await db.accesoPedidoInvitado.count({ where: { pedidoId: vinculado } })).toBe(1)
})

// --- V · vinculación válida y borrado de la cuenta --------------------------------------------------------------------

test("V1 · vinculado y con la cuenta borrada: no reaparece como invitado; la base no deja reactivar accesos ni claves", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const hermano = await pedido(s)
  const clave = await claveEmitida(s, vinculado)
  const clienteId = await cuenta()
  await vincularSolo(vinculado, clienteId)
  await borrarCuenta(clienteId)
  const fila = await db.pedidoInvitado.findUnique({ where: { pedidoId: vinculado }, select: { vinculadoEn: true, vinculadoClienteId: true } })
  expect(fila?.vinculadoEn).not.toBeNull()
  expect(fila?.vinculadoClienteId).toBeNull()
  expect((await db.pedido.findUnique({ where: { id: vinculado }, select: { clienteId: true } }))?.clienteId).toBeNull()

  await noDisponible(await rutas.detalle(s, vinculado))
  await noDisponible(await rutas.chatEscribir(s, vinculado))
  await noDisponible(await rutas.emitir(s, vinculado))
  await noDisponible(await rutas.sala(s, vinculado))
  expect(await texto(await rutas.lista(s))).not.toContain(vinculado)
  expect((await rutas.reservar([], clave)).status).toBe(404)

  await rechazaAlCommit((t) => sql(t, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = NULL, "motivoRevocacion" = NULL WHERE "pedidoId" = $1`, vinculado))
  await rechazaAlCommit((t) => sql(t, `UPDATE "claves_recuperacion_invitado" SET "estado" = 'ACTIVA', "revocadaEn" = NULL, "motivoRevocacion" = NULL
    WHERE "pedidoId" = $1`, vinculado))
  const otra = await nuevaSesion()
  await rechazaAlCommit((t) => t.accesoPedidoInvitado.create({ data: { pedidoId: vinculado, sesionId: otra.id } }))
  expect(await activosDe(vinculado)).toBe(0)

  expect((await rutas.detalle(s, hermano)).status).toBe(200)
  expect((await rutas.chatEscribir(s, hermano)).status).toBe(201)
})

test("V2 · una reserva pendiente antes de la vinculación no se confirma después", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const clave = await claveEmitida(s, vinculado)
  const r1 = await rutas.reservar([], clave)
  expect(r1.status).toBe(200)
  const { reserva } = JSON.parse(await texto(r1)) as { reserva: string }
  const cookieB = r1.headers.get("set-cookie")!.match(new RegExp(`${INVITADO_COOKIE}=([A-Za-z0-9_-]{43})`))![0]
  await vincularSolo(vinculado, await cuenta())

  const r2 = await rutas.confirmarCanje([cookieB], reserva)
  expect(r2.status).not.toBe(200)
  expect(await activosDe(vinculado)).toBe(0)
  expect(await db.reservaCanjeInvitado.count({ where: { clave: { pedidoId: vinculado } } })).toBe(0)
})

test("V3 · concurrencia, vinculación primero: revisado, chat y emisión encolados detrás dan 404 sin efectos", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const hermano = await pedido(s)
  const clienteId = await cuenta()
  const [, revisado, chat, emision] = await enOrden(vinculado, [
    () => vincularSolo(vinculado, clienteId),
    () => rutas.revisado(s, vinculado),
    () => rutas.chatEscribir(s, vinculado),
    () => rutas.emitir(s, vinculado),
  ]) as [unknown, Response, Response, Response]
  await noDisponible(revisado)
  await noDisponible(chat)
  await noDisponible(emision)
  expect(await mensajesDe(vinculado)).toBe(0)
  expect(await db.claveRecuperacionInvitado.count({ where: { pedidoId: vinculado } })).toBe(0)
  await noDisponible(await rutas.sala(s, vinculado))
  expect((await rutas.sala(s, hermano)).status).toBe(200)
})

test("V4 · concurrencia, invitado primero: el mensaje y la clave quedan con su autoría; la vinculación revoca la clave y después todo es 404", async () => {
  const s = await nuevaSesion()
  const vinculado = await pedido(s)
  const clienteId = await cuenta()
  const [chat, emision] = await enOrden(vinculado, [
    () => rutas.chatEscribir(s, vinculado, "antes de vincular"),
    () => rutas.emitir(s, vinculado),
    () => vincularSolo(vinculado, clienteId),
  ]) as [Response, Response, unknown]
  expect(chat.status).toBe(201)
  expect(emision.status).toBe(201)
  const { clave } = JSON.parse(await texto(emision)) as { clave: string }
  const mensaje = await db.chatMensaje.findFirst({ where: { pedidoId: vinculado }, select: { autorTipo: true, autorRef: true } })
  expect(mensaje).toEqual({ autorTipo: "invitado", autorRef: s.id })
  expect((await db.claveRecuperacionInvitado.findFirst({ where: { pedidoId: vinculado }, select: { motivoRevocacion: true } }))?.motivoRevocacion)
    .toBe("vinculacion")

  await noDisponible(await rutas.chatLeer(s, vinculado))
  expect((await rutas.reservar([], clave)).status).toBe(404)
})

// --- P6 · revalidación con la hora posterior al bloqueo ---------------------------------------------------------------

/** Con la fila retenida, el negocio cancela el pedido con una hora posterior al inicio de la operación encolada. */
const cancelarMientras = (pedidoId: string) => async (tx: Tx) => {
  await dormir(40)
  await tx.pedido.update({ where: { id: pedidoId }, data: { estado: "cancelado", canceladoFecha: new Date() } })
}

test("P6.1 · revisado contra un cierre confirmado mientras esperaba: responde desactualizado, no 404", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const [r] = await enOrden(p, [() => rutas.revisado(s, p, "recibido")], cancelarMientras(p)) as [Response]
  expect(r.status).toBe(409)
  expect((await rutas.revisado(s, p, "cancelado")).status).toBe(204)
})

test("P6.2 · lectura del chat contra un cierre confirmado mientras esperaba: devuelve el chat cerrado, no 404", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const [r] = await enOrden(p, [() => rutas.chatLeer(s, p)], cancelarMientras(p)) as [Response]
  expect(r.status).toBe(200)
  expect((JSON.parse(await texto(r)) as { abierto: boolean }).abierto).toBe(false)
})

test("P6.3 · cancelación del invitado contra la del negocio confirmada mientras esperaba: no es 404 y el pedido queda cancelado una vez", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const [r] = await enOrden(p, [() => rutas.cancelar(s, p)], cancelarMientras(p)) as [Response]
  expect(r.status).not.toBe(404)
  expect((await db.pedido.findUnique({ where: { id: p }, select: { estado: true } }))?.estado).toBe("cancelado")
})
