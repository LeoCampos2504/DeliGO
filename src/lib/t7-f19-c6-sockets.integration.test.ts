/// <reference types="bun-types" />

// T7-F19-C6 etapa 6: expulsión REAL de los sockets del comprador invitado al vincular su pedido. Punta a punta y sin
// simulaciones: servicio de chat verdadero (mini-services/chat-service, proceso Node propio), clientes socket.io
// conectados con el token y la sala que emiten las rutas reales, comprobación de sesión contra la ruta interna real y
// orden G3 firmada por la ruta real de vinculación. Requiere las dependencias del servicio de chat instaladas.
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

async function conectar(s: Invitado): Promise<Socket> {
  const { token } = await datos(await tokenRuta(request("/api/invitado/realtime/token", [s.cookie])))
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
async function cuenta(): Promise<string> {
  const id = `${prefijo}-cliente-${randomUUID()}`
  await db.cliente.create({ data: { id, nombre: id, email: `${id}@example.test` } })
  const sessionToken = await createSession(id, "cliente")
  expect(await db.sesion.count({ where: { token: hashSessionToken(sessionToken) } })).toBe(1)
  await registrarAutenticacionConPassword(db, { sessionToken, clienteId: id })
  return `${SESSION_COOKIE_NAME}=${sessionToken}`
}
const vincular = (cookieCuenta: string, s: Invitado, pedidoId: string) =>
  vincularRuta(request("/api/cliente/pedidos/vincular-invitado", [cookieCuenta, s.cookie], { pedidoId }))

beforeAll(async () => {
  // Comprobación de sesión del servicio: la ruta interna real, servida en loopback.
  monolito = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => sesionInterna(new NextRequest(req.url, { method: req.method, headers: req.headers, body: await req.text() })) })
  const puerto = await puertoLibre()
  urlChat = `http://127.0.0.1:${puerto}`
  process.env.REALTIME_INTERNAL_SERVICE_URL = urlChat
  chat = spawn("node", ["index.js"], { cwd: servicio, stdio: ["ignore", "pipe", "pipe"], env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "test", PORT: String(puerto), REALTIME_ALLOWED_ORIGINS: origen,
    REALTIME_SOCKET_TOKEN_SECRET: process.env.REALTIME_SOCKET_TOKEN_SECRET, REALTIME_INTERNAL_PUBLISH_SECRET: process.env.REALTIME_INTERNAL_PUBLISH_SECRET,
    REALTIME_SESSION_CHECK_SECRET: process.env.REALTIME_SESSION_CHECK_SECRET, DELIGO_MONOLITH_INTERNAL_URL: `http://127.0.0.1:${monolito.port}`,
  } as unknown as NodeJS.ProcessEnv })
  chat.stdout!.on("data", (d) => { salida += String(d) })
  chat.stderr!.on("data", (d) => { salida += String(d) })
  await hasta(() => salida.includes("listening on port"), "arranque del servicio de chat")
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
  // Límite conocido (C4 §8): sin la orden, el socket ya unido sigue en la sala hasta que vence su permiso (120 s como
  // máximo), pero ya no recibe mensajes del comprador (G2 sin destinatario) ni consigue otra sala.
  expect(revocados).toEqual([])
  expect((await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p } })).vinculadoEn).not.toBeNull()
  expect((await salaRuta(request("/api/invitado/realtime/sala", [s.cookie], { pedidoId: p }))).status).toBe(404)
})
