/// <reference types="bun-types" />

// T7-F19-C4: tiempo real del comprador invitado sobre PostgreSQL efímero, compras invitadas OFF en todo el archivo.
// Rutas reales: token y sala invitados (404 uniforme: sin cookie, sólo cuenta, otro invitado, permiso revocado, sesión
// cerrada, pedido de cuenta, fuera de la ventana; 403 de otro origen; nunca tracking), destinatario G2 con el predicado
// completo, comprobación interna de sesión con la familia invitado, orden G3 al cerrar la sesión (después del commit y
// con `revocadaEn` posterior al `aut` de cualquier credencial ya emitida) y separación de publicaciones (texto del
// invitado y del dueño sobre un pedido invitado: evento de cuentas + evento del comprador; pedido de cuenta: sólo el de
// cuentas). El servicio de chat se sustituye por una captura de las solicitudes firmadas.
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import { decodeJwt } from "jose"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { calculateSignature } from "@/lib/internal-session-check-auth"
import { crearSesionInvitado, INVITADO_COOKIE } from "@/lib/sesion-invitado"
import { destinatarioInvitadoVigente, seudonimoInvitado } from "@/lib/realtime-invitado"
import { POST as tokenRuta } from "@/app/api/invitado/realtime/token/route"
import { POST as salaRuta } from "@/app/api/invitado/realtime/sala/route"
import { DELETE as cerrarSesionRuta } from "@/app/api/invitado/sesion/route"
import { POST as sesionInterna } from "@/app/api/internal/realtime/session/route"
import { POST as textoInvitado } from "@/app/api/invitado/pedidos/[id]/chat/route"
import { POST as textoCuenta } from "@/app/api/chat/mensajes/[pedidoId]/route"

setDefaultTimeout(120_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C4 requiere una base efímera PostgreSQL en loopback.")
}

process.env.REALTIME_SOCKET_TOKEN_SECRET = "test-only-realtime-secret-01234567890123456789"
process.env.REALTIME_INTERNAL_SERVICE_URL = "http://chat.test"
process.env.REALTIME_INTERNAL_PUBLISH_SECRET = "test-only-internal-publish-secret-01234567890123456789"
process.env.REALTIME_SESSION_CHECK_SECRET = "test-only-session-check-secret-0123456789ab"

const origen = "https://deligo.test"
const prefijo = `test-f19c4-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const clienteId = `${prefijo}-cliente`
let flagOriginal: boolean | null = null
let cuentaCliente: string
let cuentaNegocio: string

type Invitado = { id: string; cookie: string }
let A: Invitado
let B: Invitado

// --- captura del servicio de chat --------------------------------------------------------------------------------
type Envio = { path: string; body: Record<string, unknown>; en: number }
let envios: Envio[]
const fetchOriginal = globalThis.fetch
beforeEach(() => {
  envios = []
})
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(url))
  if (u.host !== "chat.test") throw new Error("solicitud de red inesperada: " + u.host)
  envios.push({ path: u.pathname, body: JSON.parse(String(init?.body)), en: Date.now() })
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } })
}) as typeof fetch

function request(path: string, cookies: string[], init: { method?: string; body?: string; headers?: Record<string, string>; origin?: string | null } = {}) {
  const headers = new Headers(init.headers)
  if (init.origin !== null) headers.set("Origin", init.origin ?? origen)
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  return new NextRequest(origen + path, { method: init.method ?? "POST", headers, body: init.body })
}
const cuerpo = async (r: Response) => JSON.parse(await r.text())
const token = (cookies: string[], origin?: string | null) => tokenRuta(request("/api/invitado/realtime/token", cookies, { origin, body: "{}" }))
const sala = (cookies: string[], pedidoId: string, origin?: string | null) =>
  salaRuta(request("/api/invitado/realtime/sala", cookies, { origin, body: JSON.stringify({ pedidoId }), headers: { "Content-Type": "application/json" } }))

async function noDisponible(r: Response) {
  expect(r.status).toBe(404)
  expect(r.headers.get("Cache-Control")).toBe("private, no-store")
  expect(await cuerpo(r)).toEqual({ code: "PEDIDO_NO_DISPONIBLE" })
}

async function nuevaSesion(): Promise<Invitado> {
  const { id, token: t } = await crearSesionInvitado(db, new Date())
  return { id, cookie: `${INVITADO_COOKIE}=${t}` }
}

async function pedido(opciones: { sesion?: Invitado; extra?: Record<string, unknown> } = {}) {
  const id = `${prefijo}-${randomUUID()}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C4", clienteNombre: "Alias C4",
    total: 110, totalProductos: 100, metodoEntrega: "retiro", estado: "recibido", ...opciones.extra } })
  if (opciones.sesion) {
    await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: opciones.sesion.id, accesos: { create: { sesionId: opciones.sesion.id } } } })
  }
  return id
}

async function sesionActiva(sid: string, familia?: string) {
  const raw = JSON.stringify(familia ? { sid, familia } : { sid })
  const ts = String(Date.now())
  const rid = randomUUID()
  const r = await sesionInterna(new NextRequest("http://localhost/api/internal/realtime/session", {
    method: "POST", body: raw,
    headers: { "content-type": "application/json", "x-deligo-timestamp": ts, "x-deligo-request-id": rid,
      "x-deligo-signature": calculateSignature(process.env.REALTIME_SESSION_CHECK_SECRET!, ts, rid, raw) },
  }))
  return (await cuerpo(r)).valid as boolean
}

beforeAll(async () => {
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY, pedidosInvitadosHabilitados: false }, update: { pedidosInvitadosHabilitados: false } })
  await db.negocio.create({ data: { id: negocioId, slug: negocioId, nombre: negocioId, usuario: negocioId, email: `${negocioId}@example.test`,
    password: "fixture", lat: -34.7, lng: -58.7, aprobado: true, suspendido: false } })
  await db.cliente.create({ data: { id: clienteId, nombre: clienteId, email: `${clienteId}@example.test` } })
  cuentaCliente = `${SESSION_COOKIE_NAME}=${await createSession(clienteId, "cliente")}`
  cuentaNegocio = `${SESSION_COOKIE_NAME}=${await createSession(negocioId, "negocio")}`
  A = await nuevaSesion()
  B = await nuevaSesion()
})

afterAll(async () => {
  globalThis.fetch = fetchOriginal
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: flagOriginal } })
  await db.notificacion.deleteMany({ where: { userId: { in: [negocioId, clienteId] } } }).catch(() => undefined)
  await db.sesion.deleteMany({ where: { userId: { in: [negocioId, clienteId] } } }).catch(() => undefined)
  await db.$disconnect()
})

test("token: sólo la cookie invitada vigente, con seudónimo, aut previo y familia invitado; 404 uniforme y 403 de otro origen", async () => {
  const antes = Date.now()
  const r = await token([A.cookie])
  expect(r.status).toBe(200)
  const { token: t, expiresIn } = await cuerpo(r)
  expect(expiresIn).toBe(120)
  const claims = decodeJwt(t)
  expect(claims).toMatchObject({ kind: "socket-actor", userType: "invitado", sub: seudonimoInvitado(A.id), sid: A.id, scopes: [] })
  expect(claims.aut as number).toBeGreaterThanOrEqual(antes)
  expect(claims.aut as number).toBeLessThanOrEqual(Date.now())
  expect(seudonimoInvitado(A.id)).not.toContain(A.id)

  await noDisponible(await token([]))
  await noDisponible(await token([cuentaCliente]))
  expect((await token([A.cookie], "https://otro.test")).status).toBe(403)
})

test("sala: sólo el pedido de esa sesión, en ventana y sin revocar; nunca tracking", async () => {
  const propio = await pedido({ sesion: A })
  const r = await sala([A.cookie], propio)
  expect(r.status).toBe(200)
  const datos = await cuerpo(r)
  expect(datos).toMatchObject({ ok: true, room: `pedido:${propio}`, scopes: ["chat:read", "chat:typing"], expiresIn: 120 })
  expect(decodeJwt(datos.token)).toMatchObject({ kind: "room-capability", userType: "invitado", sub: seudonimoInvitado(A.id), pedidoId: propio, scopes: ["chat:read", "chat:typing"] })

  await noDisponible(await sala([B.cookie], propio))
  await noDisponible(await sala([], propio))
  await noDisponible(await sala([cuentaCliente], propio))
  await noDisponible(await sala([A.cookie], await pedido({ extra: { clienteId } })))
  await noDisponible(await sala([A.cookie], await pedido({ sesion: A, extra: { estado: "entregado", entregadoFecha: new Date(Date.now() - 31 * 86_400_000) } })))
  await noDisponible(await sala([A.cookie], "id inválido"))
  const revocado = await pedido({ sesion: A })
  await db.accesoPedidoInvitado.updateMany({ where: { pedidoId: revocado }, data: { revocadoEn: new Date() } })
  await noDisponible(await sala([A.cookie], revocado))
  expect((await sala([A.cookie], propio, "https://otro.test")).status).toBe(403)
})

test("G2: el destinatario es el único permiso vigente, con el predicado completo", async () => {
  const s = await nuevaSesion()
  const id = await pedido({ sesion: s })
  expect(await destinatarioInvitadoVigente(id)).toBe(seudonimoInvitado(s.id))
  expect(await destinatarioInvitadoVigente(await pedido({ extra: { clienteId } }))).toBeNull()
  expect(await destinatarioInvitadoVigente(await pedido({ sesion: s, extra: { estado: "cancelado", canceladoFecha: new Date(Date.now() - 31 * 86_400_000) } }))).toBeNull()
  await db.accesoPedidoInvitado.updateMany({ where: { pedidoId: id }, data: { revocadoEn: new Date() } })
  expect(await destinatarioInvitadoVigente(id)).toBeNull()
  const otro = await pedido({ sesion: s })
  await db.sesionInvitado.update({ where: { id: s.id }, data: { revocadaEn: new Date() } })
  expect(await destinatarioInvitadoVigente(otro)).toBeNull()
})

test("cierre de sesión: la comprobación interna pasa a falso y se envía revocar-sesion después del commit, posterior al aut emitido", async () => {
  const s = await nuevaSesion()
  const id = await pedido({ sesion: s })
  expect(await sesionActiva(s.id, "invitado")).toBe(true)
  expect(await sesionActiva(s.id)).toBe(false) // sin familia (servicio anterior): no es una sesión de cuenta
  const aut = decodeJwt((await cuerpo(await sala([s.cookie], id))).token).aut as number

  envios = []
  const r = await cerrarSesionRuta(request("/api/invitado/sesion", [s.cookie], { method: "DELETE" }))
  expect(r.status).toBe(204)
  const fila = await db.sesionInvitado.findUniqueOrThrow({ where: { id: s.id }, select: { revocadaEn: true } })
  expect(fila.revocadaEn).not.toBeNull()
  expect(envios).toHaveLength(1)
  const orden = envios[0]
  expect(orden.path).toBe("/internal/realtime/revocar")
  expect(orden.body).toMatchObject({ kind: "revocacion-invitado", accion: "revocar-sesion", sub: seudonimoInvitado(s.id) })
  expect(JSON.stringify(orden.body)).not.toContain(s.id)
  expect(orden.body.revocadaEn as number).toBeGreaterThanOrEqual(fila.revocadaEn!.getTime())
  expect(orden.body.revocadaEn as number).toBeGreaterThan(aut)
  expect(await sesionActiva(s.id, "invitado")).toBe(false)
  await noDisponible(await token([s.cookie]))
  await noDisponible(await sala([s.cookie], id))

  // Un segundo cierre (ya revocada) no envía otra orden.
  envios = []
  expect((await cerrarSesionRuta(request("/api/invitado/sesion", [s.cookie], { method: "DELETE" }))).status).toBe(204)
  expect(envios).toHaveLength(0)
})

test("separación de publicaciones: pedido invitado = cuentas + comprador; pedido de cuenta = sólo cuentas", async () => {
  const id = await pedido({ sesion: A })
  const tipos = () => envios.filter((e) => e.path === "/internal/realtime/publish").map((e) => [e.body.type, e.body.destinatario ?? "-", e.body.eventId])

  const r1 = await textoInvitado(request(`/api/invitado/pedidos/${id}/chat`, [A.cookie], {
    body: JSON.stringify({ texto: "Hola desde invitado" }), headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
  }), { params: Promise.resolve({ id }) })
  expect(r1.status).toBe(201)
  const m1 = (await cuerpo(r1)).mensaje.id
  expect(tipos()).toEqual([["chat.message.created", "-", m1], ["chat.message.created.comprador", seudonimoInvitado(A.id), m1]])
  for (const e of envios) expect(Object.keys(e.body.payload as object).sort()).toEqual(["adjunto", "fecha", "id", "leido", "pedidoId", "remitente", "texto"])

  envios = []
  const r2 = await textoCuenta(request(`/api/chat/mensajes/${id}`, [cuentaNegocio], {
    body: JSON.stringify({ texto: "Respuesta del negocio" }), headers: { "Content-Type": "application/json" },
  }), { params: Promise.resolve({ pedidoId: id }) })
  expect(r2.status).toBe(200)
  const m2 = (await cuerpo(r2)).mensaje.id
  expect(tipos()).toEqual([["chat.message.created", "-", m2], ["chat.message.created.comprador", seudonimoInvitado(A.id), m2]])

  envios = []
  const deCuenta = await pedido({ extra: { clienteId } })
  const r3 = await textoCuenta(request(`/api/chat/mensajes/${deCuenta}`, [cuentaCliente], {
    body: JSON.stringify({ texto: "Mensaje de la cuenta" }), headers: { "Content-Type": "application/json" },
  }), { params: Promise.resolve({ pedidoId: deCuenta }) })
  expect(r3.status).toBe(200)
  expect(tipos().map((t) => t[0])).toEqual(["chat.message.created"])

  // Revocado el permiso, el mismo pedido invitado ya no genera evento del comprador (G2 sin destinatario).
  envios = []
  await db.accesoPedidoInvitado.updateMany({ where: { pedidoId: id }, data: { revocadoEn: new Date() } })
  const r4 = await textoCuenta(request(`/api/chat/mensajes/${id}`, [cuentaNegocio], {
    body: JSON.stringify({ texto: "Después de revocar" }), headers: { "Content-Type": "application/json" },
  }), { params: Promise.resolve({ pedidoId: id }) })
  expect(r4.status).toBe(200)
  expect(tipos().map((t) => t[0])).toEqual(["chat.message.created"])
})
