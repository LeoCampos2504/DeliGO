/// <reference types="bun-types" />

// T7-F19-C6 etapa 6: expulsión REAL de los sockets del comprador invitado al vincular su pedido. Punta a punta y sin
// simulaciones: servicio de chat verdadero (mini-services/chat-service, proceso Node propio), clientes socket.io
// conectados con el token y la sala que emiten las rutas reales, comprobación de sesión contra la ruta interna real y
// orden G3 firmada por la ruta real de vinculación. Requiere las dependencias del servicio de chat instaladas.
//
// Con la orden G3 perdida (H-C6-11): el servicio consulta el permiso vigente al monolito antes de unir a un invitado y
// antes de cada «escribiendo…» que emite o recibe. Se distinguen dos clases de evento:
//   - autorizado ANTES del commit y en tránsito: su mensaje y su destinatario se resolvieron con el permiso vigente;
//   - nuevo, POSTERIOR al commit: no debe existir ninguna vía que lo entregue al invitado ni que lo emita en su nombre.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "crypto"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import path from "node:path"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, hashSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { registrarAutenticacionConPassword } from "@/lib/autenticacion-reciente"
import { mensajeProyectado, publicarMensajeConfirmado } from "@/lib/adjuntos-chat/avisos"
import { issueRoomCapability, issueSocketActorToken } from "@/lib/realtime-auth"
import { publicarMensajeComprador } from "@/lib/realtime-invitado"
import { crearSesionInvitado, INVITADO_COOKIE } from "@/lib/sesion-invitado"
import { POST as vincularRuta } from "@/app/api/cliente/pedidos/vincular-invitado/route"
import { POST as salaRuta } from "@/app/api/invitado/realtime/sala/route"
import { POST as tokenRuta } from "@/app/api/invitado/realtime/token/route"
import { POST as sesionInterna } from "@/app/api/internal/realtime/session/route"

setDefaultTimeout(60_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C6 etapa 6 (sockets) requiere una base efímera PostgreSQL en loopback.")
}

process.env.REALTIME_SOCKET_TOKEN_SECRET = "test-only-realtime-secret-01234567890123456789"
process.env.REALTIME_INTERNAL_PUBLISH_SECRET = "test-only-internal-publish-secret-01234567890123456789"
process.env.REALTIME_SESSION_CHECK_SECRET = "test-only-session-check-secret-0123456789ab"

type Socket = {
  id: string; connected: boolean
  on(evento: string, f: (dato: unknown) => void): void
  once(evento: string, f: (dato: unknown) => void): void
  emit(evento: string, ...args: unknown[]): void
  disconnect(): void
}
const servicio = path.resolve(import.meta.dir, "../../mini-services/chat-service")
const { io } = createRequire(path.join(servicio, "index.js"))("socket.io-client") as { io: (url: string, opciones: object) => Socket }

const origen = "https://deligo.test"
const prefijo = `test-f19c6sk-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
let chat: ChildProcess
let salida = ""
let urlChat = ""
let monolito: ReturnType<typeof Bun.serve>
const sockets: Socket[] = []

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function hasta(condicion: () => boolean, que: string) {
  for (let i = 0; i < 400; i++) {
    if (condicion()) return
    await dormir(25)
  }
  throw new Error("no ocurrió: " + que + "\n" + salida.slice(-800))
}
const puertoLibre = () => new Promise<number>((resolve, reject) => {
  const s = createServer()
  s.once("error", reject)
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)) })
})

type Invitado = { id: string; cookie: string }
function request(ruta: string, cookies: string[], body: unknown = {}) {
  return new NextRequest(origen + ruta, { method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", Origin: origen, Cookie: cookies.join("; "), "x-forwarded-for": "10.8.0.1" } })
}
async function datos(r: Response): Promise<Record<string, unknown>> {
  expect(r.status).toBe(200)
  return JSON.parse(await r.text()) as Record<string, unknown>
}
const capacidad = async (s: Invitado, pedidoId: string) =>
  (await datos(await salaRuta(request("/api/invitado/realtime/sala", [s.cookie], { pedidoId })))).token as string

const tokenDe = async (s: Invitado) => (await datos(await tokenRuta(request("/api/invitado/realtime/token", [s.cookie])))).token as string
const conectar = async (s: Invitado) => conectarCon(await tokenDe(s))
async function conectarCon(token: string): Promise<Socket> {
  const socket = io(urlChat, { transports: ["websocket"], auth: { token }, extraHeaders: { Origin: origen }, reconnection: false, timeout: 5_000, forceNew: true })
  sockets.push(socket)
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve())
    socket.once("connect_error", (e) => reject(e as Error))
  })
  return socket
}
const unir = (socket: Socket, cap: string) => new Promise<{ ok: boolean }>((resolve) =>
  socket.emit("join-order-room", cap, (r: { ok: boolean }) => resolve(r)))
function escuchar(socket: Socket, evento: string): unknown[] {
  const recibidos: unknown[] = []
  socket.on(evento, (dato) => recibidos.push(dato))
  return recibidos
}

async function nuevaSesion(): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date())
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}
async function pedido(s: Invitado) {
  const id = `${prefijo}-${randomUUID()}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C6 sockets", clienteNombre: "Alias",
    total: 110, totalProductos: 100, metodoEntrega: "retiro", estado: "recibido" } })
  await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: s.id, accesos: { create: { sesionId: s.id } } } })
  return id
}
async function cuenta(): Promise<{ id: string; cookie: string }> {
  const id = `${prefijo}-cliente-${randomUUID()}`
  await db.cliente.create({ data: { id, nombre: id, email: `${id}@example.test` } })
  const sessionToken = await createSession(id, "cliente")
  expect(await db.sesion.count({ where: { token: hashSessionToken(sessionToken) } })).toBe(1)
  await registrarAutenticacionConPassword(db, { sessionToken, clienteId: id })
  return { id, cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` }
}
const vincular = (c: { id: string; cookie: string }, s: Invitado, pedidoId: string) =>
  vincularRuta(request("/api/cliente/pedidos/vincular-invitado", [c.cookie, s.cookie], { pedidoId, clienteEsperadoId: c.id }))

/** Socket del negocio unido a la sala del pedido (sesión real de cuenta, token y capacidad de la autoridad de cuentas). */
async function negocioEnSala(pedidoId: string): Promise<Socket> {
  const sesion = await db.sesion.findUniqueOrThrow({ where: { token: hashSessionToken(await createSession(negocioId, "negocio")) } })
  const actor = { userId: negocioId, userType: "negocio" as const, sessionId: sesion.id }
  const socket = await conectarCon(await issueSocketActorToken(actor))
  expect((await unir(socket, await issueRoomCapability({ ...actor, pedidoId, scopes: ["chat:read", "chat:typing"] }))).ok).toBe(true)
  return socket
}
const mensajeNegocio = async (pedidoId: string, texto: string) =>
  (await db.chatMensaje.create({ data: { pedidoId, remitente: "vendedor", texto } })).id
/** Vincula con la orden G3 perdida: nadie escucha en la dirección del servicio mientras dura la llamada. */
async function vincularSinOrden(s: Invitado, pedidoId: string) {
  const cookieCuenta = await cuenta()
  process.env.REALTIME_INTERNAL_SERVICE_URL = `http://127.0.0.1:${await puertoLibre()}`
  try {
    expect((await vincular(cookieCuenta, s, pedidoId)).status).toBe(200)
  } finally { process.env.REALTIME_INTERNAL_SERVICE_URL = urlChat }
}
const escrituraDe = (socket: Socket) => ({ typing: escuchar(socket, "user-typing"), stop: escuchar(socket, "user-stop-typing") })
const PLAZO_NEGATIVO = 500 // lo que se espera para afirmar que algo NO llegó

async function iniciarChat(puerto: number) {
  salida = ""
  chat = spawn("node", ["index.js"], { cwd: servicio, stdio: ["ignore", "pipe", "pipe"], env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "test", PORT: String(puerto), REALTIME_ALLOWED_ORIGINS: origen,
    REALTIME_SOCKET_TOKEN_SECRET: process.env.REALTIME_SOCKET_TOKEN_SECRET, REALTIME_INTERNAL_PUBLISH_SECRET: process.env.REALTIME_INTERNAL_PUBLISH_SECRET,
    REALTIME_SESSION_CHECK_SECRET: process.env.REALTIME_SESSION_CHECK_SECRET, DELIGO_MONOLITH_INTERNAL_URL: `http://127.0.0.1:${monolito.port}`,
  } as unknown as NodeJS.ProcessEnv })
  chat.stdout!.on("data", (d) => { salida += String(d) })
  chat.stderr!.on("data", (d) => { salida += String(d) })
  await hasta(() => salida.includes("listening on port"), "arranque del servicio de chat")
}

beforeAll(async () => {
  // Comprobación de sesión del servicio: la ruta interna real, servida en loopback.
  monolito = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => sesionInterna(new NextRequest(req.url, { method: req.method, headers: req.headers, body: await req.text() })) })
  const puerto = await puertoLibre()
  urlChat = `http://127.0.0.1:${puerto}`
  process.env.REALTIME_INTERNAL_SERVICE_URL = urlChat
  await iniciarChat(puerto)
  await db.negocio.create({ data: { id: negocioId, slug: negocioId, nombre: negocioId, usuario: negocioId, email: `${negocioId}@example.test`,
    password: "fixture", lat: -34.7, lng: -58.7, aprobado: true, suspendido: false } })
})

afterAll(async () => {
  for (const s of sockets) s.disconnect()
  chat?.kill()
  await monolito?.stop(true)
  await db.$disconnect()
})

test("vincular expulsa del pedido a todas las pestañas conectadas de la sesión, sin desconectarlas ni sacarlas del otro pedido", async () => {
  const s = await nuevaSesion()
  const ajena = await nuevaSesion()
  const p = await pedido(s)
  const hermano = await pedido(s)
  const deAjena = await pedido(ajena)
  const pestana1 = await conectar(s)
  const pestana2 = await conectar(s)
  const otra = await conectar(ajena)
  const capAnterior = await capacidad(s, p)
  expect((await unir(pestana1, capAnterior)).ok).toBe(true)
  expect((await unir(pestana2, await capacidad(s, p))).ok).toBe(true)
  expect((await unir(pestana1, await capacidad(s, hermano))).ok).toBe(true)
  expect((await unir(otra, await capacidad(ajena, deAjena))).ok).toBe(true)
  const revocados = [pestana1, pestana2, otra].map((x) => escuchar(x, "acceso-revocado"))

  const r = await vincular(await cuenta(), s, p)
  expect(r.status).toBe(200)
  await hasta(() => revocados[0].length > 0 && revocados[1].length > 0, "aviso acceso-revocado en las dos pestañas")
  expect(revocados).toEqual([[{ pedidoId: p }], [{ pedidoId: p }], []])
  // El servicio informa los sockets efectivamente expulsados: los dos de esa sesión.
  expect(salida).toContain("internal_revoke result=applied accion=revocar-acceso sockets=2")
  expect([pestana1, pestana2, otra].map((x) => x.connected)).toEqual([true, true, true])

  // La capacidad emitida antes de vincular ya no sirve, y la ruta no emite otra para ese pedido.
  expect((await unir(pestana1, capAnterior)).ok).toBe(false)
  expect((await salaRuta(request("/api/invitado/realtime/sala", [s.cookie], { pedidoId: p }))).status).toBe(404)
  // El otro pedido de la misma sesión sigue autorizado con el mismo socket.
  expect((await unir(pestana1, await capacidad(s, hermano))).ok).toBe(true)
})

test("si el servicio de chat no responde, la vinculación queda firme y el invitado no puede volver a entrar", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const cookieCuenta = await cuenta()
  const pestana = await conectar(s)
  expect((await unir(pestana, await capacidad(s, p))).ok).toBe(true)
  const revocados = escuchar(pestana, "acceso-revocado")
  process.env.REALTIME_INTERNAL_SERVICE_URL = `http://127.0.0.1:${await puertoLibre()}` // nadie escucha
  try {
    expect((await vincular(cookieCuenta, s, p)).status).toBe(200)
  } finally { process.env.REALTIME_INTERNAL_SERVICE_URL = urlChat }
  await dormir(300)
  // Sin la orden no hay aviso inmediato: el servicio se entera en la primera consulta de permiso (pruebas siguientes).
  expect(revocados).toEqual([])
  expect((await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p } })).vinculadoEn).not.toBeNull()
  expect((await salaRuta(request("/api/invitado/realtime/sala", [s.cookie], { pedidoId: p }))).status).toBe(404)
})

test("orden perdida: una capacidad emitida antes de vincular no vuelve a unir, ni en el mismo socket ni en uno nuevo", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const hermano = await pedido(s)
  const pestana = await conectar(s)
  const usada = await capacidad(s, p)
  const sinUsar = await capacidad(s, p)
  const tokenAnterior = await tokenDe(s)
  expect((await unir(pestana, usada)).ok).toBe(true)
  await vincularSinOrden(s, p)
  expect((await unir(pestana, usada)).ok).toBe(false)
  expect((await unir(pestana, sinUsar)).ok).toBe(false)
  // La sesión invitada sigue viva (tiene otro pedido): conecta con su token anterior, pero no entra al vinculado.
  const nueva = await conectarCon(tokenAnterior)
  expect((await unir(nueva, sinUsar)).ok).toBe(false)
  expect((await unir(nueva, await capacidad(s, hermano))).ok).toBe(true)
})

test("orden perdida: «escribiendo…» y su cierre no cruzan más en ningún sentido y el otro pedido sigue igual", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const hermano = await pedido(s)
  const invitado = await conectar(s)
  for (const id of [p, hermano]) expect((await unir(invitado, await capacidad(s, id))).ok).toBe(true)
  const negocio = await negocioEnSala(p)
  const negocioHermano = await negocioEnSala(hermano)
  const alNegocio = escrituraDe(negocio)
  const alInvitado = escrituraDe(invitado)
  const revocado = escuchar(invitado, "acceso-revocado")

  // Control: antes de vincular los dos eventos cruzan en los dos sentidos y en orden.
  invitado.emit("typing", p); invitado.emit("stop-typing", p)
  negocio.emit("typing", p); negocio.emit("stop-typing", p)
  await hasta(() => alNegocio.stop.length === 1 && alInvitado.stop.length === 1, "escritura previa a vincular")
  expect([alNegocio.typing.length, alInvitado.typing.length]).toEqual([1, 1])

  await vincularSinOrden(s, p)
  negocio.emit("typing", p); negocio.emit("stop-typing", p)
  invitado.emit("typing", p); invitado.emit("stop-typing", p)
  await dormir(PLAZO_NEGATIVO)
  expect([alNegocio.typing.length, alNegocio.stop.length, alInvitado.typing.length, alInvitado.stop.length]).toEqual([1, 1, 1, 1])
  // La primera consulta denegada saca al socket de ESA sala y le avisa, como habría hecho la orden.
  expect(revocado).toEqual([{ pedidoId: p }])

  // El otro pedido invitado conserva todo.
  const enHermano = escrituraDe(negocioHermano)
  invitado.emit("typing", hermano); negocioHermano.emit("typing", hermano)
  await hasta(() => enHermano.typing.length === 1 && alInvitado.typing.length === 2, "escritura en el otro pedido")
})

test("orden perdida: los mensajes posteriores a vincular llegan al negocio y a la cuenta, nunca al invitado que sigue conectado", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const invitado = await conectar(s)
  expect((await unir(invitado, await capacidad(s, p))).ok).toBe(true)
  const negocio = await negocioEnSala(p)
  const alInvitado = escuchar(invitado, "new-message") as Array<{ id: string }>
  const alNegocio = escuchar(negocio, "new-message") as Array<{ id: string }>
  const antes = await mensajeNegocio(p, "antes")
  await publicarMensajeConfirmado(antes)
  await hasta(() => alInvitado.length === 1 && alNegocio.length === 1, "mensaje previo a vincular")

  await vincularSinOrden(s, p)
  const despues = await mensajeNegocio(p, "después")
  await publicarMensajeConfirmado(despues)
  // También una publicación tardía de un mensaje anterior: el destinatario se resuelve al publicar, no al escribir.
  expect(await publicarMensajeComprador((await mensajeProyectado(antes))!)).toBeNull()
  await hasta(() => alNegocio.length === 2, "mensaje posterior en el negocio")
  await dormir(PLAZO_NEGATIVO)
  expect(alInvitado.map((m) => m.id)).toEqual([antes])
  expect(alNegocio.map((m) => m.id)).toEqual([antes, despues])
})

test("evento en tránsito: autorizado antes del commit puede llegar si se perdió la orden; con la orden aplicada, no", async () => {
  for (const [ordenPerdida, entregados] of [[true, 1], [false, 0]] as const) {
    const s = await nuevaSesion()
    const p = await pedido(s)
    const invitado = await conectar(s)
    expect((await unir(invitado, await capacidad(s, p))).ok).toBe(true)
    const recibidos = escuchar(invitado, "new-message")
    const mensaje = (await mensajeProyectado(await mensajeNegocio(p, "en tránsito")))!
    const cookieCuenta = await cuenta()
    // El destinatario ya se resolvió (permiso vigente); la vinculación se confirma antes de que salga el POST.
    const r = await publicarMensajeComprador(mensaje, { fetchImpl: async (url, init) => {
      if (ordenPerdida) await vincularSinOrden(s, p)
      else expect((await vincular(cookieCuenta, s, p)).status).toBe(200)
      return fetch(url, { ...init, signal: undefined })
    } })
    expect(r?.status).toBe("success")
    await dormir(PLAZO_NEGATIVO)
    expect(recibidos.length).toBe(entregados)
  }
})

test("reintento de publicación: si se vinculó entre los dos intentos, el segundo sale sin destinatario invitado", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const invitado = await conectar(s)
  expect((await unir(invitado, await capacidad(s, p))).ok).toBe(true)
  const recibidos = escuchar(invitado, "new-message")
  const destinatarios: unknown[] = []
  const r = await publicarMensajeComprador((await mensajeProyectado(await mensajeNegocio(p, "reintento")))!, { fetchImpl: async (url, init) => {
    destinatarios.push(JSON.parse(String(init!.body)).destinatario)
    if (destinatarios.length > 1) return fetch(url, init)
    await vincularSinOrden(s, p)
    throw new Error("red caída en el primer intento")
  } })
  expect(r).toMatchObject({ status: "success", attempts: 2 })
  expect([typeof destinatarios[0], destinatarios[1]]).toEqual(["string", null])
  await dormir(PLAZO_NEGATIVO)
  expect(recibidos).toEqual([])
})

test("reinicio del servicio después de vincular: sin marcas en memoria, una capacidad anterior tampoco entra", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const hermano = await pedido(s)
  const anterior = await capacidad(s, p)
  const tokenAnterior = await tokenDe(s)
  expect((await vincular(await cuenta(), s, p)).status).toBe(200) // orden aplicada…
  const cerrado = new Promise((r) => chat.once("exit", r))
  chat.kill()
  await cerrado
  await iniciarChat(Number(new URL(urlChat).port)) // …y perdida con el reinicio
  const socket = await conectarCon(tokenAnterior)
  expect((await unir(socket, anterior)).ok).toBe(false)
  expect((await unir(socket, await capacidad(s, hermano))).ok).toBe(true)
})
