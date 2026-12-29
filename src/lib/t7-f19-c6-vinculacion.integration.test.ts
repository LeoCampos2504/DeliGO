/// <reference types="bun-types" />

// T7-F19-C6 etapa 6: vinculación efectiva de un pedido invitado a una cuenta, sobre PostgreSQL efímero con M84, con la ruta
// real POST /api/cliente/pedidos/vincular-invitado y las rutas invitadas y de cuenta reales.
//   R · rechazos sin efectos: origen, sesión de cuenta, cuerpo, 404 uniforme y autenticación reciente.
//   B · rama B: efectos exactos medidos sobre TODAS las tablas de la base (huella por tabla), hermano intacto, asociación
//       sólo de los mensajes de la sesión vinculante, auditoría sin datos personales y orden G3.
//   A · rama A: reintento idempotente del titular.
//   N · notificación posterior al commit que falla, y avisos de estado a la cuenta.
//   C · concurrencia en ambos órdenes (§7) y vencimientos durante la espera de un bloqueo.
//   D · borrado de la cuenta con un pedido vinculado (borradoConClienteId), con y sin retención.
//   E · cuenta esperada (H-C6-13): la que confirmó el usuario debe ser la de la sesión; si no, 409 sin efectos.
//   Z · ningún interbloqueo en todo el archivo (pg_stat_database).
import { afterAll, beforeAll, beforeEach, expect, mock, setDefaultTimeout, test } from "bun:test"
import { createHash, randomUUID } from "crypto"
import sharp from "sharp"
import { Prisma, PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, hashSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { crearSesionInvitado, INVITADO_COOKIE, sesionDestinatariaPedidoInvitado } from "@/lib/sesion-invitado"
import { ClientHasActiveOrdersError, deleteClientAccount } from "@/lib/client-account-deletion"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "@/lib/chat-attachment-deletion"
import { esConflictoReintentable, vincularPedidoInvitado } from "@/lib/pedidos-invitado-vinculacion"
import { seudonimoInvitado } from "@/lib/realtime-invitado"
import { crearRetencion } from "@/lib/adjuntos-chat/retencion"
import { usarAlmacenAdjuntosParaPruebas, type AlmacenAdjuntos } from "@/lib/adjuntos-chat/almacen"
import { poolProcesador } from "@/lib/adjuntos-chat/procesador/pool"
import { POST as vincularRuta } from "@/app/api/cliente/pedidos/vincular-invitado/route"
import { GET as detalleRuta } from "@/app/api/invitado/pedidos/[id]/route"
import { POST as cancelarRuta } from "@/app/api/invitado/pedidos/[id]/cancelar/route"
import { POST as confirmarRuta } from "@/app/api/invitado/pedidos/[id]/confirmar/route"
import { GET as chatLeerRuta, POST as chatEscribirRuta } from "@/app/api/invitado/pedidos/[id]/chat/route"
import { POST as subirAdjuntoRuta } from "@/app/api/invitado/pedidos/[id]/chat/adjunto/route"
import { GET as estadoClaveRuta, POST as emitirRuta } from "@/app/api/invitado/pedidos/[id]/clave/route"
import { POST as reservarRuta } from "@/app/api/invitado/recuperar/route"
import { POST as confirmarCanjeRuta } from "@/app/api/invitado/recuperar/confirmar/route"
import { POST as salaRuta } from "@/app/api/invitado/realtime/sala/route"
import { DELETE as cerrarSesionInvitadaRuta } from "@/app/api/invitado/sesion/route"
import { GET as chatCuentaRuta } from "@/app/api/chat/mensajes/[pedidoId]/route"
import { PATCH as estadoNegocioRuta } from "@/app/api/negocio/pedidos/[id]/estado/route"

setDefaultTimeout(120_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C6 etapa 6 requiere una base efímera PostgreSQL en loopback.")
}

process.env.INVITADO_RECUPERACION_HMAC_KEY = "test-only-recuperacion-secret-0123456789abcdef"
delete process.env.INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR
process.env.REALTIME_INTERNAL_SERVICE_URL = "http://chat.test"
process.env.REALTIME_INTERNAL_PUBLISH_SECRET = "test-only-internal-publish-secret-01234567890123456789"
process.env.REALTIME_SOCKET_TOKEN_SECRET = "test-only-realtime-secret-01234567890123456789"

const origen = "https://deligo.test"
const prefijo = `test-f19c6e6-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const otraConexion = new PrismaClient()
let cookieNegocio = ""
let flagOriginal: boolean | null = null
let interbloqueosAlInicio = 0
let jpeg: Buffer

// Servicio de chat simulado: registra los envíos; `respuestaChat` permite hacerlo fallar.
type Envio = { path: string; body: Record<string, unknown> }
let envios: Envio[] = []
let respuestaChat: () => Response | Promise<Response> = () => new Response("{}", { status: 200 })
const fetchOriginal = globalThis.fetch
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(url))
  if (u.host !== "chat.test") throw new Error("solicitud de red inesperada: " + u.host)
  envios.push({ path: u.pathname, body: JSON.parse(String(init?.body)) as Record<string, unknown> })
  return respuestaChat()
}) as typeof fetch
const ordenesG3 = () => envios.filter((e) => e.path === "/internal/realtime/revocar").map((e) => e.body)

const objetos = new Map<string, Uint8Array>()
const almacen: AlmacenAdjuntos = {
  async put({ storageKey, bytes }) { if (!objetos.has(storageKey)) objetos.set(storageKey, bytes) },
  async get({ storageKey, sha256 }) {
    const b = objetos.get(storageKey)
    if (!b) throw new Error("404")
    if (sha256 && createHash("sha256").update(b).digest("hex") !== sha256) throw new Error("integridad")
    return b
  },
  async exists({ storageKey }) { return objetos.has(storageKey) },
  async delete({ storageKey }) { objetos.delete(storageKey) },
  async list() { return { items: [...objetos.keys()].map((storageKey) => ({ storageKey, createdAt: null })), cursor: null } },
}
mock.module("@/lib/private-evidence-storage-runtime", () => ({
  PrivateEvidenceStorageNotConfiguredError: class extends Error {},
  getPrivateEvidenceStorage: () => almacen,
}))

type Invitado = { id: string; cookie: string }
type Cuenta = { id: string; cookie: string; sesionId: string }
type Tx = Parameters<Parameters<typeof otraConexion.$transaction>[0]>[0]

let ip = 0
function request(path: string, cookies: string[], init: { method?: string; body?: unknown; crudo?: string; origin?: string | null; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ "Content-Type": "application/json", "x-forwarded-for": `10.7.${Math.floor(ip / 250)}.${ip++ % 250}`, ...init.headers })
  if (init.origin !== null) headers.set("Origin", init.origin ?? origen)
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  const body = init.crudo ?? (init.body === undefined ? undefined : JSON.stringify(init.body))
  return new NextRequest(origen + path, { method: init.method ?? "POST", headers, body })
}
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const json = async (r: Response) => JSON.parse(await r.text()) as Record<string, unknown>

/** `esperada`: la cuenta que confirmó el usuario; por defecto, la de la sesión (el caso normal). */
const vincular = (c: Cuenta | null, s: Invitado | null, pedidoId: unknown, init: Parameters<typeof request>[2] = {}, esperada: unknown = c?.id ?? "sin-cuenta") =>
  vincularRuta(request("/api/cliente/pedidos/vincular-invitado", [c?.cookie, s?.cookie].filter((x): x is string => !!x),
    { body: { pedidoId, clienteEsperadoId: esperada }, ...init }))
/** El navegador muestra `mostrada`, pero la cookie ya es la de `c` (cambió en otra pestaña). */
const vincularMostrando = (mostrada: Cuenta, c: Cuenta, s: Invitado | null, pedidoId: string) => vincular(c, s, pedidoId, {}, mostrada.id)
const inv = {
  detalle: (s: Invitado, p: string) => detalleRuta(request(`/api/invitado/pedidos/${p}`, [s.cookie], { method: "GET" }), params(p)),
  cancelar: (s: Invitado, p: string) => cancelarRuta(request(`/api/invitado/pedidos/${p}/cancelar`, [s.cookie]), params(p)),
  confirmar: (s: Invitado, p: string) => confirmarRuta(request(`/api/invitado/pedidos/${p}/confirmar`, [s.cookie]), params(p)),
  leer: (s: Invitado, p: string) => chatLeerRuta(request(`/api/invitado/pedidos/${p}/chat`, [s.cookie], { method: "GET" }), params(p)),
  escribir: (s: Invitado, p: string, texto = "hola") => chatEscribirRuta(request(`/api/invitado/pedidos/${p}/chat`, [s.cookie],
    { body: { texto }, headers: { "Idempotency-Key": randomUUID() } }), params(p)),
  subir: (s: Invitado, p: string) => {
    const form = new FormData()
    form.append("file", new File([jpeg as Uint8Array<ArrayBuffer>], "comprobante.jpg"))
    form.append("texto", "Comprobante")
    return subirAdjuntoRuta(new NextRequest(`${origen}/api/invitado/pedidos/${p}/chat/adjunto`, { method: "POST", body: form,
      headers: { Origin: origen, Cookie: s.cookie, "Idempotency-Key": randomUUID() } }), params(p))
  },
  estadoClave: (s: Invitado, p: string) => estadoClaveRuta(request(`/api/invitado/pedidos/${p}/clave`, [s.cookie], { method: "GET" }), params(p)),
  emitir: (s: Invitado, p: string) => emitirRuta(request(`/api/invitado/pedidos/${p}/clave`, [s.cookie]), params(p)),
  reservar: (cookies: string[], clave: string) => reservarRuta(request("/api/invitado/recuperar", cookies, { body: { clave } })),
  canjear: (cookies: string[], reserva: unknown) => confirmarCanjeRuta(request("/api/invitado/recuperar/confirmar", cookies, { body: { reserva } })),
  sala: (s: Invitado, p: string) => salaRuta(request("/api/invitado/realtime/sala", [s.cookie], { body: { pedidoId: p } })),
  cerrar: (s: Invitado) => cerrarSesionInvitadaRuta(request("/api/invitado/sesion", [s.cookie], { method: "DELETE" })),
}
const chatCuenta = (cookie: string, p: string) =>
  chatCuentaRuta(request(`/api/chat/mensajes/${p}`, [cookie], { method: "GET" }), { params: Promise.resolve({ pedidoId: p }) })
const estadoNegocio = (p: string, estado: string) =>
  estadoNegocioRuta(request(`/api/negocio/pedidos/${p}/estado`, [cookieNegocio], { method: "PATCH", body: { estado } }), params(p))

async function nuevaSesion(): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date())
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}

async function pedido(sesion: Invitado | null, extra: Record<string, unknown> = {}) {
  const id = `${prefijo}-${randomUUID()}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C6-6", clienteNombre: "Alias C6-6",
    clienteTelefono: "1155550000", notas: "sin sal", total: 110, totalProductos: 100, metodoEntrega: "retiro", estado: "recibido", ...extra } })
  if (sesion) await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: sesion.id, accesos: { create: { sesionId: sesion.id } } } })
  return id
}

/** Cuenta con sesión vigente. `evidencia`: antigüedad en segundos de su autenticación (null: ninguna). */
async function cuenta(evidencia: number | null = 0, metodo: "password" | "google" = "password"): Promise<Cuenta> {
  const id = `${prefijo}-cliente-${randomUUID()}`
  await db.cliente.create({ data: { id, nombre: id, email: `${id}@example.test` } })
  return { id, ...(await sesionDe(id, evidencia, metodo)) }
}
async function sesionDe(clienteId: string, evidencia: number | null = 0, metodo: "password" | "google" = "password") {
  const token = await createSession(clienteId, "cliente")
  const { id: sesionId } = await db.sesion.findFirstOrThrow({ where: { token: hashSessionToken(token) }, select: { id: true } })
  if (evidencia !== null) await autenticar(sesionId, clienteId, evidencia, metodo)
  return { cookie: `${SESSION_COOKIE_NAME}=${token}`, sesionId }
}
const conCuenta = async (c: Promise<Cuenta>, op: (c: Cuenta) => Promise<Response>) => { const x = await c; return () => op(x) }
const autenticar = (sesionId: string, clienteId: string, haceSegundos: number, metodo = "password") => db.$executeRaw`
  INSERT INTO "autenticaciones_recientes" ("id", "sesionId", "clienteId", "metodo", "autenticadaEn", "registradaEn")
  SELECT ${randomUUID()}, ${sesionId}, ${clienteId}, ${metodo}, t.en, t.en
  FROM (SELECT (clock_timestamp() AT TIME ZONE 'UTC') - make_interval(secs => ${haceSegundos}::double precision) AS en) t`

async function claveEmitida(s: Invitado, p: string): Promise<string> {
  const r = await inv.emitir(s, p)
  expect(r.status).toBe(201)
  return (await json(r)).clave as string
}
async function reservaDe(clave: string): Promise<{ cookie: string; reserva: unknown }> {
  const r = await inv.reservar([], clave)
  expect(r.status).toBe(200)
  const cookie = r.headers.get("set-cookie")!.match(new RegExp(`${INVITADO_COOKIE}=([A-Za-z0-9_-]{43})`))![0]
  return { cookie, reserva: (await json(r)).reserva }
}

async function noDisponible(r: Response) {
  expect(r.status).toBe(404)
  expect(r.headers.get("Cache-Control")).toBe("private, no-store")
  expect(await json(r)).toEqual({ code: "PEDIDO_NO_DISPONIBLE" })
}
async function rechazo401(r: Response, code: string) {
  expect(r.status).toBe(401)
  expect((await json(r)).code).toBe(code)
}
async function vinculadoOk(r: Response, p: string) {
  expect(r.status).toBe(200)
  expect(r.headers.get("Cache-Control")).toBe("private, no-store")
  expect(r.headers.get("set-cookie")).toBeNull() // ninguna cookie cambia
  expect(await json(r)).toEqual({ estado: "vinculado", pedidoId: p })
}
const fila = (p: string) => db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p }, select: { vinculadoEn: true, vinculadoClienteId: true } })
const titular = async (p: string) => (await db.pedido.findUniqueOrThrow({ where: { id: p }, select: { clienteId: true } })).clienteId
async function sinVincular(p: string) {
  expect(await fila(p)).toEqual({ vinculadoEn: null, vinculadoClienteId: null })
  expect(await db.auditLog.count({ where: { recursoId: p, accion: "pedido.invitado_vinculado" } })).toBe(0)
}

/** Huella del contenido completo de cada tabla de la base: detecta CUALQUIER fila agregada, borrada o modificada. */
async function huellas(): Promise<Map<string, string>> {
  const tablas = await db.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`
  const consulta = tablas.map(({ t }) =>
    `SELECT '${t}' AS t, count(*)::text || ':' || coalesce(sum(hashtextextended(x::text, 0)), 0)::text AS h FROM "${t}" x`).join(" UNION ALL ")
  return new Map((await db.$queryRawUnsafe<Array<{ t: string; h: string }>>(consulta)).map((f) => [f.t, f.h]))
}
const cambiadas = (a: Map<string, string>, b: Map<string, string>) => [...a.keys()].filter((t) => a.get(t) !== b.get(t)).sort()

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
  throw new Error("la operación no quedó esperando el bloqueo")
}
/** Retiene una fila desde otra conexión; las operaciones entran en cola en el orden dado; `mientras` corre antes de soltarla. */
async function retenida(retener: (tx: Tx) => Promise<unknown>, operaciones: Array<() => Promise<unknown>>, mientras?: () => Promise<void>) {
  const enCurso: Promise<unknown>[] = []
  await otraConexion.$transaction(async (tx) => {
    await retener(tx)
    const base = await bloqueadas()
    for (const [i, op] of operaciones.entries()) {
      enCurso.push(op())
      await esperarBloqueadas(base + i + 1)
    }
    if (mientras) await mientras()
  }, { timeout: 60_000 })
  return Promise.all(enCurso)
}
const enOrden = (p: string, operaciones: Array<() => Promise<unknown>>, mientras?: () => Promise<void>) =>
  retenida((tx) => tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${p} FOR UPDATE`, operaciones, mientras)
const conAccesoRetenido = (p: string, operaciones: Array<() => Promise<unknown>>, mientras?: () => Promise<void>) =>
  retenida((tx) => tx.$queryRaw`SELECT 1 FROM "accesos_pedido_invitado" WHERE "pedidoId" = ${p} FOR UPDATE`, operaciones, mientras)

async function interbloqueos(): Promise<number> {
  await dormir(1_100)
  await db.$queryRaw`SELECT 1 AS ok FROM pg_stat_force_next_flush()`
  return Number((await db.$queryRaw<Array<{ n: bigint }>>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`)[0].n)
}

beforeAll(async () => {
  usarAlmacenAdjuntosParaPruebas(almacen)
  jpeg = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#3a6" } }).jpeg().toBuffer()
  // Compras invitadas APAGADAS en todo el archivo: vincular no depende del interruptor.
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY, pedidosInvitadosHabilitados: false }, update: { pedidosInvitadosHabilitados: false } })
  await db.negocio.create({ data: { id: negocioId, slug: negocioId, nombre: negocioId, usuario: negocioId, email: `${negocioId}@example.test`,
    password: "fixture", lat: -34.7, lng: -58.7, aprobado: true, suspendido: false } })
  cookieNegocio = `${SESSION_COOKIE_NAME}=${await createSession(negocioId, "negocio")}`
  interbloqueosAlInicio = await interbloqueos()
})

beforeEach(async () => {
  envios = []
  respuestaChat = () => new Response("{}", { status: 200 })
  await db.presupuestoCanjeInvitado.deleteMany({})
})

afterAll(async () => {
  globalThis.fetch = fetchOriginal
  usarAlmacenAdjuntosParaPruebas(null)
  await poolProcesador().apagar()
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: flagOriginal } })
  await otraConexion.$disconnect()
})

// --- R · rechazos sin efectos -----------------------------------------------------------------------------------------

test("R1 · 403 de otro origen; 401 sin sesión, vencida o de otro actor; 400 del cuerpo: nada cambia en la base", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const c = await cuenta()
  const vencida = await cuenta()
  await db.sesion.update({ where: { id: vencida.sesionId }, data: { expiresAt: new Date(Date.now() - 1_000) } })
  const antes = await huellas()

  expect((await vincular(c, s, p, { origin: "https://otro.example" })).status).toBe(403)
  expect((await vincular(c, s, p, { origin: null })).status).toBe(403)
  await rechazo401(await vincular(null, s, p), "SESION_REQUERIDA")
  await rechazo401(await vincular({ ...c, cookie: cookieNegocio }, s, p), "SESION_REQUERIDA")
  for (const crudo of ["", "{", "[]", "null", "\"x\"", "{}", JSON.stringify({ pedidoId: 7, clienteEsperadoId: c.id }),
    // Cuenta esperada ausente (contrato anterior), inválida, con otro nombre o con claves de más.
    JSON.stringify({ pedidoId: p }), JSON.stringify({ clienteEsperadoId: c.id }), JSON.stringify({ pedidoId: p, clienteId: c.id }),
    ...[null, 7, "", " ", "../x", "x".repeat(129), [c.id], { id: c.id }].map((clienteEsperadoId) => JSON.stringify({ pedidoId: p, clienteEsperadoId })),
    JSON.stringify({ pedidoId: p, clienteEsperadoId: c.id, clienteId: c.id })]) {
    const r = await vincular(c, s, p, { crudo })
    expect([crudo, r.status]).toEqual([crudo, 400])
  }
  expect(cambiadas(antes, await huellas())).toEqual([])
  await rechazo401(await vincular(vencida, s, p), "SESION_REQUERIDA") // la lectura de una sesión vencida puede purgarla
  await sinVincular(p)
  expect(ordenesG3()).toEqual([])
})

test("R2 · 404 uniforme sin efectos: malformado, inexistente, de cuenta, de mesa, sin permiso, sin cookie, revocado y fuera de la ventana", async () => {
  const s = await nuevaSesion()
  const ajena = await nuevaSesion()
  const c = await cuenta()
  const otra = await cuenta()
  const sinEvidencia = await cuenta(null)
  const deCuenta = await pedido(null, { clienteId: otra.id })
  const deMesa = await pedido(null, { metodoEntrega: "mesa" })
  const mesaInvitada = await pedido(s, { metodoEntrega: "mesa" })
  const p = await pedido(s)
  const revocado = await pedido(s)
  await db.accesoPedidoInvitado.updateMany({ where: { pedidoId: revocado }, data: { revocadoEn: new Date() } })
  const vencido = await pedido(s, { estado: "cancelado", canceladoFecha: new Date(Date.now() - 30 * 86_400_000 - 1_000) })
  const cerrada = await nuevaSesion()
  const deCerrada = await pedido(cerrada)
  await db.sesionInvitado.update({ where: { id: cerrada.id }, data: { revocadaEn: new Date() } })
  const antes = await huellas()

  for (const id of ["con espacios", "../x", "", "x".repeat(129), "no-existe", deCuenta, deMesa, mesaInvitada, revocado, vencido]) {
    await noDisponible(await vincular(c, s, id))
  }
  await noDisponible(await vincular(c, ajena, p))
  await noDisponible(await vincular(c, null, p))
  await noDisponible(await vincular(c, { id: "", cookie: `${INVITADO_COOKIE}=corta` }, p))
  await noDisponible(await vincular(c, cerrada, deCerrada))
  // Sin permiso, el 404 no depende de tener autenticación reciente (no revela que el pedido existe).
  await noDisponible(await vincular(sinEvidencia, ajena, p))
  expect(cambiadas(antes, await huellas())).toEqual([])
  expect(ordenesG3()).toEqual([])
})

test("R3 · autenticación reciente: ninguna, de 10:01, de otra sesión o de otra cuenta → 401 sin efectos; 9:55 y Google la admiten", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const sin = await cuenta(null)
  const vieja = await cuenta(601)
  const conOtraSesion = await cuenta(null)
  await sesionDe(conOtraSesion.id, 0) // la evidencia es de OTRA sesión de la misma cuenta
  for (const c of [sin, vieja, conOtraSesion]) await rechazo401(await vincular(c, s, p), "REAUTENTICACION_REQUERIDA")
  await sinVincular(p)
  expect(ordenesG3()).toEqual([])
  expect((await inv.detalle(s, p)).status).toBe(200) // el acceso invitado sigue

  await vinculadoOk(await vincular(await cuenta(595), s, p), p)
  const otro = await pedido(s)
  await vinculadoOk(await vincular(await cuenta(0, "google"), s, otro), otro)
  const audit = await db.auditLog.findFirstOrThrow({ where: { recursoId: otro, accion: "pedido.invitado_vinculado" } })
  expect(JSON.parse(audit.detalle)).toMatchObject({ metodoAutenticacion: "google" })
})

// --- B · efectos exactos ----------------------------------------------------------------------------------------------

test("B1 · sólo cambian las tablas previstas y sólo las columnas previstas; el hermano conserva acceso, clave, chat y sala", async () => {
  const s = await nuevaSesion()
  const anterior = await nuevaSesion()
  const p = await pedido(s, { deudaAcumulada: true, total: 1234.5 })
  const hermano = await pedido(s)
  expect((await inv.escribir(s, p, "mensaje propio")).status).toBe(201)
  expect((await inv.subir(s, p)).status).toBe(201)
  // Un mensaje de otra sesión invitada del mismo pedido (dispositivo anterior a un canje) y uno del negocio.
  const ajeno = await db.chatMensaje.create({ data: { pedidoId: p, remitente: "cliente", texto: "del otro dispositivo", autorInvitado: true,
    autorTipo: "invitado", autorRef: anterior.id } })
  const vendedor = await db.chatMensaje.create({ data: { pedidoId: p, remitente: "vendedor", texto: "del negocio" } })
  const clave = await claveEmitida(s, p)
  await reservaDe(clave)
  await claveEmitida(s, hermano)
  const c = await cuenta()

  const foto = async () => ({
    pedido: await db.pedido.findUniqueOrThrow({ where: { id: p } }),
    mensajes: await db.chatMensaje.findMany({ where: { pedidoId: p }, orderBy: { id: "asc" } }),
    invitado: await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p } }),
    hermano: [await db.pedido.findUniqueOrThrow({ where: { id: hermano } }), await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: hermano } }),
      await db.accesoPedidoInvitado.findMany({ where: { pedidoId: hermano } }), await db.claveRecuperacionInvitado.findMany({ where: { pedidoId: hermano } })],
    sesion: await db.sesionInvitado.findUniqueOrThrow({ where: { id: s.id } }),
  })
  const a = await foto()
  const antes = await huellas()
  envios = []
  await vinculadoOk(await vincular(c, s, p), p)
  // Ninguna otra tabla cambia: stock, reservas de stock, caja, tarifas, movimientos, pagos, negocio, notificaciones, etc.
  expect(cambiadas(antes, await huellas())).toEqual([
    "accesos_pedido_invitado", "audit_logs", "chat_mensajes", "claves_recuperacion_invitado", "pedidos", "pedidos_invitado", "registro_decisiones",
    "reservas_canje_invitado",
  ])
  // T7-F19-C7 (M85): la única fila nueva del registro es la decisión de vincular, con ids y sin la sesión invitada.
  const decisiones = await db.registroDecision.findMany({ where: { sujetoId: p } })
  expect(decisiones.map((d) => [d.tipo, d.datos, d.secuencia])).toEqual([["vinculacion", {
    clienteId: c.id, vinculadoEn: (await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p } })).vinculadoEn!.toISOString(),
    mensajes: (await db.chatMensaje.findMany({ where: { pedidoId: p, borradoConClienteId: c.id }, orderBy: { id: "asc" } })).map((m) => m.id),
  }, null]])
  const b = await foto()

  expect(b.pedido).toEqual({ ...a.pedido, clienteId: c.id })
  expect(b.invitado).toEqual({ ...a.invitado, vinculadoClienteId: c.id, vinculadoEn: expect.any(Date) as unknown as Date })
  expect(Math.abs(b.invitado.vinculadoEn!.getTime() - Date.now())).toBeLessThan(60_000)
  expect(b.hermano).toEqual(a.hermano)
  expect(b.sesion).toEqual(a.sesion)
  // Mensajes: sólo la asociación, y sólo en los dos de la sesión vinculante. Autoría, texto y revisión intactos.
  expect(b.mensajes).toEqual(a.mensajes.map((m) => (m.autorRef === s.id ? { ...m, borradoConClienteId: c.id } : m)))
  expect(b.mensajes.filter((m) => m.borradoConClienteId !== null)).toHaveLength(2)
  expect(b.mensajes.every((m) => m.clienteId === null)).toBe(true)
  for (const id of [ajeno.id, vendedor.id]) expect(b.mensajes.find((m) => m.id === id)?.borradoConClienteId).toBeNull()

  const accesos = await db.accesoPedidoInvitado.findMany({ where: { pedidoId: p } })
  expect(accesos.map((x) => [x.motivoRevocacion, x.revocadoEn !== null])).toEqual([["vinculacion", true]])
  const claves = await db.claveRecuperacionInvitado.findMany({ where: { pedidoId: p } })
  expect(claves.map((x) => [x.estado, x.motivoRevocacion])).toEqual([["REVOCADA", "vinculacion"]])
  expect(await db.reservaCanjeInvitado.count({ where: { clave: { pedidoId: p } } })).toBe(0)

  const audits = await db.auditLog.findMany({ where: { recursoId: p, accion: "pedido.invitado_vinculado" } })
  expect(audits).toHaveLength(1)
  expect([audits[0].userId, audits[0].userType, audits[0].recurso, audits[0].ip]).toEqual([c.id, "cliente", "pedido", ""])
  expect(JSON.parse(audits[0].detalle)).toEqual({ sesionInvitadaId: s.id, mensajesAsociados: 2, claveRevocada: true, estadoPedido: "recibido", metodoAutenticacion: "password" })
  for (const dato of ["Alias C6-6", "1155550000", "@example.test", clave, s.cookie.split("=")[1]]) expect(audits[0].detalle).not.toContain(dato)

  // G3: una sola orden, sólo de ese pedido y sin el id de la sesión.
  expect(ordenesG3()).toEqual([expect.objectContaining({ kind: "revocacion-invitado", accion: "revocar-acceso", sub: seudonimoInvitado(s.id), pedidoId: p })])
  expect(JSON.stringify(ordenesG3())).not.toContain(s.id)

  // El pedido deja de existir como invitado; el hermano sigue completo.
  await noDisponible(await inv.detalle(s, p))
  await noDisponible(await inv.leer(s, p))
  await noDisponible(await inv.sala(s, p))
  await noDisponible(await inv.escribir(s, p))
  expect((await inv.reservar([], clave)).status).toBe(404)
  expect(await sesionDestinatariaPedidoInvitado(db, p)).toBeNull()
  expect((await inv.detalle(s, hermano)).status).toBe(200)
  expect((await inv.escribir(s, hermano)).status).toBe(201)
  expect((await inv.sala(s, hermano)).status).toBe(200)
  expect(await json(await inv.estadoClave(s, hermano))).toMatchObject({ emitida: true })

  // La cuenta lo lee por su propia ruta, con los mensajes anteriores visibles y la marca de autoría invitada.
  const r = await chatCuenta(c.cookie, p)
  expect(r.status).toBe(200)
  const cuerpo = await r.text()
  expect(cuerpo).toContain("mensaje propio")
  for (const interno of [s.id, anterior.id, "borradoConClienteId", "autorRef"]) expect(cuerpo).not.toContain(interno)
})

test("B2 · pedidos cerrados dentro de la ventana (cancelado y entregado) se vinculan sin tocar su estado ni sus fechas", async () => {
  const s = await nuevaSesion()
  const c = await cuenta()
  const cierre = new Date(Date.now() - 29 * 86_400_000)
  for (const extra of [{ estado: "cancelado", canceladoFecha: cierre }, { estado: "entregado", entregadoFecha: cierre, clienteConfirmaRecibido: true }]) {
    const p = await pedido(s, extra)
    const antes = await db.pedido.findUniqueOrThrow({ where: { id: p } })
    await vinculadoOk(await vincular(c, s, p), p)
    expect(await db.pedido.findUniqueOrThrow({ where: { id: p } })).toEqual({ ...antes, clienteId: c.id })
  }
})

// --- A · rama A ------------------------------------------------------------------------------------------------------

test("A1 · reintento del titular: 200 sin efectos, aun sin cookie invitada ni autenticación reciente; otra cuenta, 404", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const c = await cuenta()
  await vinculadoOk(await vincular(c, s, p), p)
  await db.autenticacionReciente.deleteMany({ where: { clienteId: c.id } })
  const intrusa = await cuenta()
  const otraSesion = { id: c.id, ...(await sesionDe(c.id, null)) }
  const antes = await huellas()
  envios = []
  await vinculadoOk(await vincular(c, s, p), p)
  await vinculadoOk(await vincular(c, null, p), p)
  await vinculadoOk(await vincular(otraSesion, null, p), p)
  await noDisponible(await vincular(intrusa, s, p))
  await noDisponible(await vincular(intrusa, null, p))
  await rechazo401(await vincular(null, s, p), "SESION_REQUERIDA")
  expect(cambiadas(antes, await huellas())).toEqual([])
  expect(ordenesG3()).toEqual([]) // la rama A no repite la orden
})

// --- N · después del commit -------------------------------------------------------------------------------------------

test("N1 · si la notificación al chat falla (red, 500 o sin configurar), la vinculación queda firme y responde 200", async () => {
  const s = await nuevaSesion()
  const c = await cuenta()
  const fallas: Array<() => Response> = [
    () => { throw new Error("ECONNREFUSED") },
    () => new Response("error", { status: 500 }),
  ]
  for (const falla of fallas) {
    const p = await pedido(s)
    respuestaChat = falla
    envios = []
    await vinculadoOk(await vincular(c, s, p), p)
    expect(ordenesG3().length).toBeGreaterThan(1) // reintentó
    expect(new Set(ordenesG3().map((o) => o.ordenId)).size).toBe(1) // la misma orden: idempotente en el servicio
    expect(await titular(p)).toBe(c.id)
    // Sin la orden, la expulsión no depende de ella: ya no hay destinatario, sala ni lectura.
    expect(await sesionDestinatariaPedidoInvitado(db, p)).toBeNull()
    await noDisponible(await inv.sala(s, p))
    await noDisponible(await inv.leer(s, p))
  }
  const url = process.env.REALTIME_INTERNAL_SERVICE_URL
  delete process.env.REALTIME_INTERNAL_SERVICE_URL
  try {
    const p = await pedido(s)
    await vinculadoOk(await vincular(c, s, p), p)
    expect(await titular(p)).toBe(c.id)
  } finally { process.env.REALTIME_INTERNAL_SERVICE_URL = url }
})

test("N2 · la orden sale sólo después del commit y nunca si la transacción no vinculó", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const c = await cuenta()
  let vistoAlEnviar: string | null | undefined
  respuestaChat = async () => {
    vistoAlEnviar = (await otraConexion.pedido.findUniqueOrThrow({ where: { id: p }, select: { clienteId: true } })).clienteId
    return new Response("{}", { status: 200 })
  }
  await vinculadoOk(await vincular(c, s, p), p)
  expect(vistoAlEnviar).toBe(c.id) // otra conexión ya ve la vinculación confirmada
})

test("N3 · los cambios de estado posteriores avisan a la cuenta", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const c = await cuenta()
  await vinculadoOk(await vincular(c, s, p), p)
  expect((await estadoNegocio(p, "aceptado")).status).toBe(200)
  const avisos = await db.notificacion.findMany({ where: { pedidoId: p, userType: "cliente" }, select: { userId: true, tipo: true } })
  expect(avisos).toEqual([{ userId: c.id, tipo: "order_update" }])
})

test("N4 · un reintento acotado ante interbloqueo o serialización; el segundo fallo y cualquier otro error se propagan", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const c = await cuenta()
  const conflicto = new Prisma.PrismaClientKnownRequestError("x", { code: "P2010", clientVersion: "x", meta: { code: "40P01" } })
  const req = request("/x", [c.cookie, s.cookie])
  const con = (errores: unknown[]) => {
    let llamadas = 0
    const falso = { $transaction: (...args: unknown[]) => {
      const e = errores[llamadas++]
      return e ? Promise.reject(e) : (db.$transaction as unknown as (...a: unknown[]) => unknown)(...args)
    } } as unknown as PrismaClient
    return { r: vincularPedidoInvitado(falso, req, { pedidoId: p, clienteEsperadoId: c.id, clienteId: c.id, sesionId: c.sesionId }), llamadas: () => llamadas }
  }
  const otro = con([new Error("otro")])
  await expect(otro.r).rejects.toThrow("otro")
  expect(otro.llamadas()).toBe(1)
  const dos = con([conflicto, conflicto])
  await expect(dos.r).rejects.toBe(conflicto)
  expect(dos.llamadas()).toBe(2)
  await sinVincular(p)
  const uno = con([conflicto])
  expect(await uno.r).toEqual({ kind: "vinculado", sesionRevocada: s.id })
  for (const [code, meta, esperado] of [["P2034", {}, true], ["P2010", { code: "40001" }, true], ["P2010", { code: "P0001" }, false], ["P2002", {}, false]] as const) {
    expect(esConflictoReintentable(new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "x", meta }))).toBe(esperado)
  }
})

// --- E · cuenta esperada (H-C6-13) ------------------------------------------------------------------------------------

async function cuentaCambiada(r: Response, ajenos: string[]) {
  expect(r.status).toBe(409)
  expect(r.headers.get("Cache-Control")).toBe("private, no-store")
  expect(r.headers.get("set-cookie")).toBeNull()
  const cuerpo = await json(r)
  expect(Object.keys(cuerpo).sort()).toEqual(["code", "error"])
  expect(cuerpo.code).toBe("CUENTA_CAMBIADA")
  for (const dato of ajenos) expect(JSON.stringify(cuerpo)).not.toContain(dato)
}

test("E1 · confirmó con A y la sesión ya es de B, las dos con autenticación reciente: 409 sin tocar ninguna tabla; cada una sigue pudiendo confirmar", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s, { total: 1234.5, tarifaServicio: 10 })
  await claveEmitida(s, p)
  const [a, b] = [await cuenta(), await cuenta()]
  const ids = [a.id, b.id, p]
  const antes = await huellas()
  envios = []
  await cuentaCambiada(await vincularMostrando(a, b, s, p), ids)
  await cuentaCambiada(await vincularMostrando(b, a, s, p), ids)
  // Ninguna tabla cambia: tampoco stock, caja, tarifas, movimientos, pagos, importes, estados, accesos, claves o auditoría.
  expect(cambiadas(antes, await huellas())).toEqual([])
  await sinVincular(p)
  expect(envios).toEqual([])
  expect((await inv.detalle(s, p)).status).toBe(200) // sigue siendo un pedido invitado

  // Con una confirmación nueva, que nombra a la cuenta abierta, sí.
  await vinculadoOk(await vincularMostrando(b, b, s, p), p)
  expect(await titular(p)).toBe(b.id)
})

test("E2 · la discrepancia se rechaza igual en las dos ramas y para cualquier pedido: no revela si existe ni de quién es", async () => {
  const s = await nuevaSesion()
  const [a, b] = [await cuenta(), await cuenta()]
  const deA = await pedido(s)
  await vinculadoOk(await vincular(a, s, deA), deA)
  const deB = await pedido(null, { clienteId: b.id })
  const libre = await pedido(s)
  const antes = await huellas()
  envios = []
  for (const p of [deA, deB, libre, "no-existe"]) await cuentaCambiada(await vincularMostrando(a, b, s, p), [a.id, b.id, deB])
  expect(cambiadas(antes, await huellas())).toEqual([])

  // Reintento del verdadero titular: idempotente. Con su sesión pero nombrando a otra cuenta, no.
  await vinculadoOk(await vincular(a, null, deA), deA)
  await cuentaCambiada(await vincularMostrando(b, a, null, deA), [a.id, b.id])
  expect(cambiadas(antes, await huellas())).toEqual([])
  expect(envios).toEqual([])
})

test("E3 · la cuenta esperada no da permisos: sin sesión, con otro actor, sin acceso invitado o sin autenticación reciente, el resultado no cambia", async () => {
  const s = await nuevaSesion()
  const ajena = await nuevaSesion()
  const p = await pedido(s)
  const a = await cuenta()
  const sinEvidencia = await cuenta(null)
  const vinculadoAOtra = await pedido(s)
  await vinculadoOk(await vincular(a, s, vinculadoAOtra), vinculadoAOtra)
  const antes = await huellas()
  await rechazo401(await vincular(null, s, p, {}, a.id), "SESION_REQUERIDA")
  await rechazo401(await vincular({ id: negocioId, sesionId: "", cookie: cookieNegocio }, s, p), "SESION_REQUERIDA")
  await noDisponible(await vincular(a, ajena, p))
  await rechazo401(await vincular(sinEvidencia, s, p), "REAUTENTICACION_REQUERIDA")
  await noDisponible(await vincular(sinEvidencia, s, vinculadoAOtra))
  expect(cambiadas(antes, await huellas())).toEqual([])
})

test("E4 · la cuenta cambia con la solicitud ya enviada: decide la sesión con la que salió, nunca la nueva", async () => {
  const s = await nuevaSesion()
  const [a, b] = [await cuenta(), await cuenta()]
  // A cierra sesión y entra B mientras la solicitud de A espera el pedido: 401; no se vincula a ninguna de las dos.
  const p1 = await pedido(s)
  const [r1] = await enOrden(p1, [() => vincular(a, s, p1)], async () => {
    await db.sesion.delete({ where: { id: a.sesionId } })
    // La discrepancia responde sin esperar el bloqueo del pedido (que sigue retenido).
    await cuentaCambiada(await vincularMostrando(a, b, s, p1), [a.id, b.id, p1])
  }) as Response[]
  await rechazo401(r1, "SESION_REQUERIDA")
  await sinVincular(p1)
  // B entra sin que se cierre la sesión de A: la solicitud de A termina para A y la que nombra a A con la sesión de B, no.
  const a2 = await cuenta()
  const p2 = await pedido(s)
  const [r2] = await enOrden(p2, [() => vincular(a2, s, p2)], async () => {
    await cuentaCambiada(await vincularMostrando(a2, b, s, p2), [a2.id, b.id, p2])
  }) as Response[]
  await vinculadoOk(r2, p2)
  expect(await titular(p2)).toBe(a2.id)
  // Sesión de B revocada: 401, no 409 (sin sesión no hay cuenta que comparar).
  await db.sesion.delete({ where: { id: b.sesionId } })
  await rechazo401(await vincularMostrando(a2, b, s, p2), "SESION_REQUERIDA")
})

test("E5 · solicitudes simultáneas de las dos cuentas con la misma confirmación: sólo cuenta la que coincide, un solo efecto", async () => {
  const s = await nuevaSesion()
  const [a, b] = [await cuenta(), await cuenta()]
  const p = await pedido(s)
  const r = await Promise.all([vincularMostrando(a, b, s, p), vincular(a, s, p), vincularMostrando(a, b, s, p), vincular(a, s, p)])
  expect(r.map((x) => x.status)).toEqual([409, 200, 409, 200])
  expect(await titular(p)).toBe(a.id)
  expect(await db.auditLog.count({ where: { recursoId: p, accion: "pedido.invitado_vinculado" } })).toBe(1)
  expect(ordenesG3()).toHaveLength(1)
})

// --- C · concurrencia ------------------------------------------------------------------------------------------------

test("C1 · solicitudes simultáneas: la misma cuenta, todas 200 con un solo efecto; dos cuentas, gana la primera y la otra 404", async () => {
  const s = await nuevaSesion()
  const c = await cuenta()
  const p = await pedido(s)
  const r = await enOrden(p, Array.from({ length: 4 }, () => () => vincular(c, s, p))) as Response[]
  for (const x of r) await vinculadoOk(x, p)
  expect(await db.auditLog.count({ where: { recursoId: p, accion: "pedido.invitado_vinculado" } })).toBe(1)
  expect(ordenesG3()).toHaveLength(1)

  const otra = await cuenta()
  for (const [x, y] of [[c, otra], [otra, c]]) {
    const q = await pedido(s)
    const [r1, r2] = await enOrden(q, [() => vincular(x, s, q), () => vincular(y, s, q)]) as Response[]
    await vinculadoOk(r1, q)
    await noDisponible(r2)
    expect(await titular(q)).toBe(x.id)
  }
})

test("C2 · contra el canje de una clave desde otro navegador, en ambos órdenes", async () => {
  const s = await nuevaSesion()
  const c = await cuenta()
  const p1 = await pedido(s)
  const canje1 = await reservaDe(await claveEmitida(s, p1))
  const [v1, k1] = await enOrden(p1, [() => vincular(c, s, p1), () => inv.canjear([canje1.cookie], canje1.reserva)]) as Response[]
  await vinculadoOk(v1, p1)
  expect(k1.status).toBe(404)
  expect(await db.reservaCanjeInvitado.count({ where: { clave: { pedidoId: p1 } } })).toBe(0)

  const p2 = await pedido(s)
  const canje2 = await reservaDe(await claveEmitida(s, p2))
  const [k2, v2] = await enOrden(p2, [() => inv.canjear([canje2.cookie], canje2.reserva), () => vincular(c, s, p2)]) as Response[]
  expect(k2.status).toBe(200)
  await noDisponible(v2) // el acceso vinculante quedó revocado por el canje
  await sinVincular(p2)
})

test("C3 · contra la cancelación y la confirmación de recepción del invitado, en ambos órdenes: la tarifa se acumula una sola vez", async () => {
  const s = await nuevaSesion()
  const c = await cuenta()
  const deuda = async () => Number((await db.negocio.findUniqueOrThrow({ where: { id: negocioId } })).deudaTarifa)
  const p1 = await pedido(s)
  const [v1, x1] = await enOrden(p1, [() => vincular(c, s, p1), () => inv.cancelar(s, p1)]) as Response[]
  await vinculadoOk(v1, p1)
  await noDisponible(x1)
  expect((await db.pedido.findUniqueOrThrow({ where: { id: p1 } })).estado).toBe("recibido")

  const p2 = await pedido(s)
  const [x2, v2] = await enOrden(p2, [() => inv.cancelar(s, p2), () => vincular(c, s, p2)]) as Response[]
  expect(x2.status).toBe(200)
  await vinculadoOk(v2, p2)
  expect(await db.pedido.findUniqueOrThrow({ where: { id: p2 }, select: { estado: true, clienteId: true } })).toEqual({ estado: "cancelado", clienteId: c.id })

  const enCamino = { estado: "en_camino", metodoEntrega: "domicilio", tarifaServicio: 10 }
  const base = await deuda()
  const p3 = await pedido(s, enCamino)
  const [v3, x3] = await enOrden(p3, [() => vincular(c, s, p3), () => inv.confirmar(s, p3)]) as Response[]
  await vinculadoOk(v3, p3)
  await noDisponible(x3)
  expect(await deuda()).toBe(base)

  const p4 = await pedido(s, enCamino)
  const [x4, v4] = await enOrden(p4, [() => inv.confirmar(s, p4), () => vincular(c, s, p4)]) as Response[]
  expect(x4.status).toBe(200)
  await vinculadoOk(v4, p4)
  expect(await deuda()).toBe(base + 10)
  expect(await db.pedido.findUniqueOrThrow({ where: { id: p4 }, select: { clienteConfirmaRecibido: true, deudaAcumulada: true } }))
    .toEqual({ clienteConfirmaRecibido: true, deudaAcumulada: true })
})

test("C4 · contra un mensaje del invitado y contra la emisión de una clave, en ambos órdenes", async () => {
  const s = await nuevaSesion()
  const c = await cuenta()
  const p1 = await pedido(s)
  const [v1, m1] = await enOrden(p1, [() => vincular(c, s, p1), () => inv.escribir(s, p1)]) as Response[]
  await vinculadoOk(v1, p1)
  await noDisponible(m1)
  expect(await db.chatMensaje.count({ where: { pedidoId: p1 } })).toBe(0)

  const p2 = await pedido(s)
  const [m2, v2] = await enOrden(p2, [() => inv.escribir(s, p2), () => vincular(c, s, p2)]) as Response[]
  expect(m2.status).toBe(201)
  await vinculadoOk(v2, p2)
  expect(await db.chatMensaje.findMany({ where: { pedidoId: p2 }, select: { borradoConClienteId: true, autorRef: true, clienteId: true } }))
    .toEqual([{ borradoConClienteId: c.id, autorRef: s.id, clienteId: null }])

  const p3 = await pedido(s)
  const [v3, e3] = await enOrden(p3, [() => vincular(c, s, p3), () => inv.emitir(s, p3)]) as Response[]
  await vinculadoOk(v3, p3)
  await noDisponible(e3)
  expect(await db.claveRecuperacionInvitado.count({ where: { pedidoId: p3 } })).toBe(0)

  const p4 = await pedido(s)
  const [e4, v4] = await enOrden(p4, [() => inv.emitir(s, p4), () => vincular(c, s, p4)]) as Response[]
  expect(e4.status).toBe(201)
  await vinculadoOk(v4, p4)
  expect(await db.claveRecuperacionInvitado.findMany({ where: { pedidoId: p4 }, select: { estado: true, motivoRevocacion: true } }))
    .toEqual([{ estado: "REVOCADA", motivoRevocacion: "vinculacion" }])
})

test("C5 · contra el cambio de estado del negocio y el marcado de leídos del dueño, en ambos órdenes: las dos se aplican", async () => {
  const s = await nuevaSesion()
  const c = await cuenta()
  for (const vincularPrimero of [true, false]) {
    const p = await pedido(s)
    await inv.escribir(s, p)
    const ops = [() => vincular(c, s, p), () => estadoNegocio(p, "aceptado")]
    const r = await enOrden(p, vincularPrimero ? ops : [...ops].reverse()) as Response[]
    expect(r.map((x) => x.status)).toEqual([200, 200])
    expect(await db.pedido.findUniqueOrThrow({ where: { id: p }, select: { estado: true, clienteId: true } })).toEqual({ estado: "aceptado", clienteId: c.id })

    const q = await pedido(s)
    await inv.escribir(s, q)
    const lecturas = [() => vincular(c, s, q), () => chatCuenta(cookieNegocio, q)]
    const l = await enOrden(q, vincularPrimero ? lecturas : [...lecturas].reverse()) as Response[]
    expect(l.map((x) => x.status)).toEqual([200, 200])
    expect(await db.chatMensaje.findMany({ where: { pedidoId: q }, select: { leido: true, borradoConClienteId: true } })).toEqual([{ leido: true, borradoConClienteId: c.id }])
  }
})

test("C6 · contra el cierre de la sesión invitada y de la sesión de cuenta, en ambos órdenes", async () => {
  const c = await cuenta()
  const s1 = await nuevaSesion()
  const p1 = await pedido(s1)
  const [r1] = await enOrden(p1, [() => vincular(c, s1, p1)], async () => { expect((await inv.cerrar(s1)).status).toBe(204) }) as Response[]
  await noDisponible(r1)
  await sinVincular(p1)
  const s2 = await nuevaSesion()
  const p2 = await pedido(s2)
  await vinculadoOk(await vincular(c, s2, p2), p2)
  expect((await inv.cerrar(s2)).status).toBe(204)
  expect(await titular(p2)).toBe(c.id)

  const s3 = await nuevaSesion()
  const p3 = await pedido(s3)
  const saliente = await cuenta()
  const [r3] = await enOrden(p3, [() => vincular(saliente, s3, p3)], async () => { await db.sesion.delete({ where: { id: saliente.sesionId } }) }) as Response[]
  await rechazo401(r3, "SESION_REQUERIDA")
  await sinVincular(p3)
  // Con la vinculación en curso (ya tiene la sesión de cuenta), el cierre espera y no la deshace.
  const p4 = await pedido(s3)
  const otra = await cuenta()
  const [r4] = await conAccesoRetenido(p4, [() => vincular(otra, s3, p4), async () => { await db.sesion.deleteMany({ where: { id: otra.sesionId } }) }]) as [Response, unknown]
  await vinculadoOk(r4, p4)
  expect(await titular(p4)).toBe(otra.id)
  expect(await db.sesion.count({ where: { id: otra.sesionId } })).toBe(0)
})

test("C7 · vencimientos durante la espera de un bloqueo: evidencia, sesión de cuenta y ventana de 30 días; ninguno vincula", async () => {
  const s = await nuevaSesion()
  const hastaVencer = async () => { await dormir(3_500) }
  // Evidencia (9:57 al empezar) y ventana: vencen esperando el último bloqueo, la fila de acceso.
  const p1 = await pedido(s)
  const [r1] = await conAccesoRetenido(p1, [await conCuenta(cuenta(597), (c) => vincular(c, s, p1))], hastaVencer) as Response[]
  await rechazo401(r1, "REAUTENTICACION_REQUERIDA")
  const c = await cuenta()
  const p3 = await pedido(s, { estado: "cancelado", canceladoFecha: new Date(Date.now() - 30 * 86_400_000 + 3_000) })
  const [r3] = await conAccesoRetenido(p3, [() => vincular(c, s, p3)], hastaVencer) as Response[]
  await noDisponible(r3)
  // La sesión de cuenta vence esperando el pedido (se evalúa después de ese bloqueo).
  const p2 = await pedido(s)
  const corta = await cuenta()
  await db.sesion.update({ where: { id: corta.sesionId }, data: { expiresAt: new Date(Date.now() + 3_000) } })
  const [r2] = await enOrden(p2, [() => vincular(corta, s, p2)], hastaVencer) as Response[]
  await rechazo401(r2, "SESION_REQUERIDA")
  for (const p of [p1, p2, p3]) await sinVincular(p)
  expect(ordenesG3()).toEqual([])
})

test("C8 · la evidencia se evalúa al final: una registrada durante la espera alcanza", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  const c = await cuenta(null)
  const [r] = await conAccesoRetenido(p, [() => vincular(c, s, p)], async () => { await autenticar(c.sesionId, c.id, 0) }) as Response[]
  await vinculadoOk(r, p)
})

// --- D · borrado de la cuenta -----------------------------------------------------------------------------------------

test("D1 · borrado con un pedido vinculado terminal: datos saneados, sólo los mensajes asociados enmascarados y nunca vuelve a ser invitado", async () => {
  const s = await nuevaSesion()
  const anterior = await nuevaSesion()
  const p = await pedido(s)
  const hermano = await pedido(s)
  await inv.escribir(s, p, "dato personal del vinculante")
  expect((await inv.subir(s, p)).status).toBe(201)
  const ajeno = await db.chatMensaje.create({ data: { pedidoId: p, remitente: "cliente", texto: "del otro dispositivo", autorInvitado: true,
    autorTipo: "invitado", autorRef: anterior.id } })
  const vendedor = await db.chatMensaje.create({ data: { pedidoId: p, remitente: "vendedor", texto: "del negocio" } })
  const clave = await claveEmitida(s, p)
  const c = await cuenta()
  await vinculadoOk(await vincular(c, s, p), p)
  const { vinculadoEn } = await fila(p)

  await expect(deleteClientAccount(c.id)).rejects.toBeInstanceOf(ClientHasActiveOrdersError) // abierto: no se puede borrar
  expect(await titular(p)).toBe(c.id)
  expect(await db.chatMensaje.count({ where: { pedidoId: p, enmascaradoEn: { not: null } } })).toBe(0)

  await db.pedido.update({ where: { id: p }, data: { estado: "cancelado", canceladoFecha: new Date() } })
  const revision = (await db.pedido.findUniqueOrThrow({ where: { id: p } })).chatRevision
  await deleteClientAccount(c.id)

  expect(await db.cliente.count({ where: { id: c.id } })).toBe(0)
  expect(await db.pedido.findUniqueOrThrow({ where: { id: p }, select: { clienteId: true, clienteTelefono: true, notas: true, estado: true, chatRevision: true } }))
    .toEqual({ clienteId: null, clienteTelefono: "", notas: null, estado: "cancelado", chatRevision: revision + 1 })
  expect(await fila(p)).toEqual({ vinculadoEn, vinculadoClienteId: null })
  const mensajes = await db.chatMensaje.findMany({ where: { pedidoId: p } })
  const propios = mensajes.filter((m) => m.autorRef === s.id)
  expect(propios).toHaveLength(2)
  for (const m of propios) expect([m.texto, m.enmascaradoEn !== null, m.borradoConClienteId, m.autorTipo]).toEqual([DELETED_CLIENT_CHAT_MESSAGE_TEXT, true, null, "invitado"])
  for (const [id, texto] of [[ajeno.id, "del otro dispositivo"], [vendedor.id, "del negocio"]]) {
    const m = mensajes.find((x) => x.id === id)!
    expect([m.texto, m.enmascaradoEn, m.borradoConClienteId]).toEqual([texto, null, null])
  }
  expect((await db.adjuntoChat.findMany({ where: { pedidoId: p }, select: { estado: true } })).every((a) => ["eliminando", "eliminado"].includes(a.estado))).toBe(true)

  // Irreversible: ni por la cookie original, ni por la clave, ni vinculándolo otra vez.
  await noDisponible(await inv.detalle(s, p))
  await noDisponible(await inv.leer(s, p))
  expect((await inv.reservar([], clave)).status).toBe(404)
  await noDisponible(await vincular(await cuenta(), s, p))
  await rechazo401(await vincular(c, s, p), "SESION_REQUERIDA")
  expect((await inv.detalle(s, hermano)).status).toBe(200)
})

test("D2 · con una retención vigente: los mensajes asociados se enmascaran pero conservan texto y adjunto para el reclamo", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  await inv.escribir(s, p, "evidencia del reclamo")
  expect((await inv.subir(s, p)).status).toBe(201)
  const c = await cuenta()
  await vinculadoOk(await vincular(c, s, p), p)
  await db.pedido.update({ where: { id: p }, data: { estado: "cancelado", canceladoFecha: new Date() } })
  expect((await crearRetencion({ pedidoId: p, motivo: "reclamo", alcance: "pedido", dias: 30, adminId: `${prefijo}-admin` })).ok).toBe(true)
  await deleteClientAccount(c.id)
  const mensajes = await db.chatMensaje.findMany({ where: { pedidoId: p }, select: { texto: true, enmascaradoEn: true, borradoConClienteId: true } })
  expect(mensajes).toHaveLength(2)
  expect(mensajes.map((m) => m.texto)).toContain("evidencia del reclamo")
  expect(mensajes.every((m) => m.enmascaradoEn !== null && m.borradoConClienteId === null)).toBe(true)
  expect(await db.adjuntoChat.findMany({ where: { pedidoId: p }, select: { estado: true } })).toEqual([{ estado: "vinculado" }])
  const vista = await (await chatCuenta(cookieNegocio, p)).text()
  expect(vista).not.toContain("evidencia del reclamo") // el negocio ve el texto neutro
})

test("D3 · borrado contra vinculación, en ambos órdenes", async () => {
  const s = await nuevaSesion()
  // Vinculación primero (ya tiene la cuenta FOR SHARE y espera el acceso): el borrado espera, ve el pedido nuevo y decide.
  for (const terminal of [false, true]) {
    const p = await pedido(s, terminal ? { estado: "cancelado", canceladoFecha: new Date() } : {})
    await db.chatMensaje.create({ data: { pedidoId: p, remitente: "cliente", texto: "asociado", autorInvitado: true, autorTipo: "invitado", autorRef: s.id } })
    const c = await cuenta()
    const [v, borrado] = await conAccesoRetenido(p, [() => vincular(c, s, p),
      () => deleteClientAccount(c.id).then(() => "borrada", (e: unknown) => e)]) as [Response, unknown]
    await vinculadoOk(v, p)
    const [m] = await db.chatMensaje.findMany({ where: { pedidoId: p } })
    if (terminal) {
      expect(borrado).toBe("borrada")
      expect([m.texto, m.enmascaradoEn !== null, m.borradoConClienteId]).toEqual([DELETED_CLIENT_CHAT_MESSAGE_TEXT, true, null])
      expect(await fila(p)).toEqual({ vinculadoEn: expect.any(Date) as unknown as Date, vinculadoClienteId: null })
    } else {
      expect(borrado).toBeInstanceOf(ClientHasActiveOrdersError)
      expect([m.texto, m.enmascaradoEn, m.borradoConClienteId]).toEqual(["asociado", null, c.id])
    }
    await noDisponible(await inv.detalle(s, p))
  }
  // Borrado primero: la vinculación que esperaba encuentra la cuenta inexistente y no deja efectos.
  const p = await pedido(s)
  const c = await cuenta()
  const [r] = await enOrden(p, [() => vincular(c, s, p)], async () => { await deleteClientAccount(c.id) }) as Response[]
  await rechazo401(r, "SESION_REQUERIDA")
  await sinVincular(p)
  expect((await inv.detalle(s, p)).status).toBe(200) // sigue siendo del invitado
})

test("D4 · piso de rollback: un borrado que no conoce borradoConClienteId falla cerrado y no pierde la asociación", async () => {
  const s = await nuevaSesion()
  const p = await pedido(s)
  await inv.escribir(s, p, "asociado")
  const c = await cuenta()
  await vinculadoOk(await vincular(c, s, p), p)
  await db.pedido.update({ where: { id: p }, data: { estado: "cancelado", canceladoFecha: new Date() } })
  // Lo que haría la versión anterior: titularidad a NULL, mensajes sólo por clienteId y borrado de la fila.
  const anterior = db.$transaction(async (tx) => {
    await tx.pedido.updateMany({ where: { clienteId: c.id }, data: { clienteId: null } })
    await tx.chatMensaje.updateMany({ where: { clienteId: c.id, remitente: "cliente" }, data: { enmascaradoEn: new Date() } })
    await tx.cliente.delete({ where: { id: c.id } })
  })
  await expect(anterior).rejects.toThrow("DELIGO_C6_ASOCIACION_SIN_ENMASCARAR")
  expect(await titular(p)).toBe(c.id)
  await deleteClientAccount(c.id)
  expect(await db.chatMensaje.count({ where: { pedidoId: p, enmascaradoEn: null } })).toBe(0)
})

test("Z · ningún interbloqueo en todo el archivo", async () => {
  expect(await interbloqueos()).toBe(interbloqueosAlInicio)
})
