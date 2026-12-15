/// <reference types="bun-types" />

// T7-F19-C3-D: el texto de la cuenta (cliente y dueño), de la Terminal y del personal PyR escribe con el núcleo
// compartido de mensajes, sobre PostgreSQL efímero con M82 y las rutas reales (sin mocks de Prisma):
// - autoría privada (autorTipo/autorRef) por familia, chatRevision + 1, histórico intacto, respuestas sin autoría;
// - los seis estados activos canónicos de PyR (aceptado y esperando_repartidor incluidos, cambio intencional);
// - fuera de alcance (terminado, otro negocio, mesa) con los contratos de siempre (400 / 409 / 404) y sin mensaje;
// - revocación de la autoridad y finalización del pedido entre la comprobación previa y el bloqueo (dos conexiones
//   reales: la solicitud espera la fila del pedido y decide con lo que quedó confirmado);
// - envíos y marcados de leídos concurrentes sin bloqueos mutuos ni errores;
// - eliminación de cuenta y enmascarado sobre mensajes escritos por el núcleo, y el verificador de M82.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { createHash, randomUUID } from "crypto"
import { NextRequest } from "next/server"
import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { createOperationalSession, createSession, hashSessionToken, OPERATIONAL_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/lib/auth"
import { TERMINAL_SESSION_COOKIE_NAME } from "@/lib/operaciones-terminal-auth"
import { verificarM82 } from "@/lib/adjuntos-chat/verificador-m82"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "@/lib/chat-attachment-deletion"
import { deleteClientAccount } from "@/lib/client-account-deletion"
import { GET as leerCuenta, POST as escribirCuenta } from "@/app/api/chat/mensajes/[pedidoId]/route"
import { GET as leerTerminal, POST as escribirTerminal } from "@/app/api/operaciones/pyr/mensajes/[pedidoId]/route"
import { GET as leerPersonal, POST as escribirPersonal } from "@/app/api/operativo/pyr/pedidos/[id]/mensajes/route"

setDefaultTimeout(120_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C3-D requiere una base efímera PostgreSQL en loopback.")
}

const origen = "https://deligo.test"
const prefijo = `test-f19c3d-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const otroNegocioId = `${prefijo}-otro`
const slug = `${prefijo}-slug`
const clienteId = `${prefijo}-cliente`
const ESTADOS_PYR = ["recibido", "aceptado", "preparando", "esperando_repartidor", "en_camino", "listo_para_retirar"] as const
const CLAVES_PRIVADAS = ["autorTipo", "autorRef", "claveIdempotencia", "huellaIdempotencia", "clienteId"]

type Terminal = { id: string; cookie: string }
type Personal = { cuentaId: string; empleadoId: string; cookie: string }
let cookieCliente: string
let tokenCliente: string
let cookieDueno: string
let terminal: Terminal

let personal: Personal

// --- fixtures ----------------------------------------------------------------------------------------------------
async function crearTerminal(nombre: string): Promise<Terminal> {
  const fila = await db.terminalOperativa.create({
    data: {
      negocioId, nombre, estado: "activo", perfil: "personalizado",
      areas: JSON.stringify(["pyr"]), scopes: JSON.stringify(["pyr.ver", "pyr.mensajes.ver", "pyr.mensajes.responder"]),
    },
  })
  const crudo = randomUUID()
  await db.sesionTerminalOperativa.create({
    data: { terminalSalonId: fila.id, tokenHash: createHash("sha256").update(crudo).digest("hex"), expiresAt: new Date(Date.now() + 3_600_000) },
  })
  return { id: fila.id, cookie: `${TERMINAL_SESSION_COOKIE_NAME}=${crudo}` }
}

async function crearPersonal(codigo: string): Promise<Personal> {
  const cuenta = await db.cuentaOperativa.create({ data: { nombre: `${prefijo}-${codigo}`, email: `${prefijo}-${codigo}@example.test` } })
  const empleado = await db.empleado.create({ data: { nombre: `${prefijo}-${codigo}`, codigo, negocioId, cuentaOperativaId: cuenta.id, areaOperativa: "pyr" } })
  return { cuentaId: cuenta.id, empleadoId: empleado.id, cookie: `${OPERATIONAL_SESSION_COOKIE_NAME}=${await createOperationalSession(cuenta.id)}` }
}

async function pedido(estado: string, opciones: { cliente?: string | null; negocio?: string; metodoEntrega?: string } = {}): Promise<string> {
  const negocio = opciones.negocio ?? negocioId
  const fila = await db.pedido.create({
    data: {
      negocioId: negocio, negocioSlug: negocio === negocioId ? slug : `${prefijo}-otro-slug`, negocioNombre: `${prefijo} negocio`,
      clienteId: opciones.cliente === undefined ? clienteId : opciones.cliente, clienteNombre: `${prefijo} cliente`,
      total: 100, totalProductos: 100, metodoEntrega: opciones.metodoEntrega ?? "retiro", estado,
    },
  })
  return fila.id
}

// --- solicitudes a las rutas reales ------------------------------------------------------------------------------
function solicitud(ruta: string, cookie: string, init: { method?: string; body?: unknown } = {}) {
  const headers = new Headers({ Origin: origen, Cookie: cookie })
  if (init.body !== undefined) headers.set("Content-Type", "application/json")
  return new NextRequest(origen + ruta, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) })
}
const deCuenta = (id: string) => ({ params: Promise.resolve({ pedidoId: id }) })
const dePersonal = (id: string) => ({ params: Promise.resolve({ id }) })
const cuerpo = async (r: Response) => JSON.parse(await r.text())

const postCuenta = (id: string, cookie: string, texto: string) =>
  escribirCuenta(solicitud(`/api/chat/mensajes/${id}`, cookie, { method: "POST", body: { texto } }), deCuenta(id))
const getCuenta = (id: string, cookie: string) => leerCuenta(solicitud(`/api/chat/mensajes/${id}`, cookie), deCuenta(id))
const postTerminal = (id: string, t: Terminal, texto: string) =>
  escribirTerminal(solicitud(`/api/operaciones/pyr/mensajes/${id}`, t.cookie, { method: "POST", body: { texto } }), deCuenta(id))
const getTerminal = (id: string, t: Terminal) => leerTerminal(solicitud(`/api/operaciones/pyr/mensajes/${id}`, t.cookie), deCuenta(id))
const postPersonal = (id: string, p: Personal, mensaje: string) =>
  escribirPersonal(solicitud(`/api/operativo/pyr/pedidos/${id}/mensajes?slug=${slug}`, p.cookie, { method: "POST", body: { mensaje } }), dePersonal(id))
const getPersonal = (id: string, p: Personal) =>
  leerPersonal(solicitud(`/api/operativo/pyr/pedidos/${id}/mensajes?slug=${slug}`, p.cookie), dePersonal(id))

const revision = async (id: string) => (await db.pedido.findUniqueOrThrow({ where: { id }, select: { chatRevision: true } })).chatRevision
const mensajes = (id: string) =>
  db.chatMensaje.findMany({
    where: { pedidoId: id }, orderBy: [{ fecha: "asc" }, { id: "asc" }],
    select: { id: true, remitente: true, texto: true, clienteId: true, autorInvitado: true, autorTipo: true, autorRef: true, claveIdempotencia: true, leido: true, enmascaradoEn: true },
  })

function sinAutoria(lista: Array<Record<string, unknown>>) {
  for (const m of lista) for (const clave of CLAVES_PRIVADAS) expect([clave, Object.keys(m).includes(clave)]).toEqual([clave, false])
}

/**
 * Toma la fila del pedido FOR UPDATE en una conexión propia, lanza la solicitud, espera a que quede bloqueada en esa
 * fila (pg_stat_activity) y recién entonces aplica `mientras` y confirma: la solicitud decide con lo confirmado.
 */
async function conPedidoBloqueado(id: string, accion: () => Promise<Response>, mientras: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  let tomado!: () => void
  const bloqueoTomado = new Promise<void>((resolve) => { tomado = resolve })
  let soltar!: () => void
  const barrera = new Promise<void>((resolve) => { soltar = resolve })
  const bloqueo = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${id} FOR UPDATE`
    tomado()
    await barrera
    await mientras(tx)
  }, { maxWait: 10_000, timeout: 30_000 })
  await bloqueoTomado
  const respuesta = accion()
  let esperando = false
  for (let i = 0; i < 400 && !esperando; i++) {
    const [fila] = await db.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
    esperando = Number(fila.n) >= 1
    if (!esperando) await new Promise((resolve) => setTimeout(resolve, 25))
  }
  soltar()
  const [r] = await Promise.all([respuesta, bloqueo])
  expect(esperando).toBe(true)
  return r
}

beforeAll(async () => {
  for (const [id, s] of [[negocioId, slug], [otroNegocioId, `${prefijo}-otro-slug`]] as const) {
    await db.negocio.create({
      data: { id, nombre: id, slug: s, usuario: id, email: `${id}@example.test`, password: "fixture", aprobado: true, suspendido: false, empleadosActivos: true },
    })
  }
  await db.cliente.create({ data: { id: clienteId, nombre: `${prefijo} cliente`, email: `${prefijo}-cliente@example.test`, telefono: "" } })
  tokenCliente = await createSession(clienteId, "cliente")
  cookieCliente = `${SESSION_COOKIE_NAME}=${tokenCliente}`
  cookieDueno = `${SESSION_COOKIE_NAME}=${await createSession(negocioId, "negocio")}`
  terminal = await crearTerminal("principal")
  personal = await crearPersonal("P1")
})

afterAll(async () => {
  // Base efímera: los datos ficticios se borran con el mejor esfuerzo.
  await db.notificacion.deleteMany({ where: { OR: [{ userId: negocioId }, { userId: clienteId }] } }).catch(() => undefined)
  await db.sesion.deleteMany({ where: { userId: { in: [clienteId, negocioId] } } }).catch(() => undefined)
  await db.$disconnect()
})

test("cliente y dueño escriben con el núcleo: autoría privada, chatRevision + 1, histórico intacto, respuestas sin autoría", async () => {
  const id = await pedido("recibido")
  const historico = await db.chatMensaje.create({ data: { pedidoId: id, remitente: "cliente", texto: "previo", clienteId, leido: false } })
  const rev0 = await revision(id)

  const rCliente = await postCuenta(id, cookieCliente, "<b>hola</b> 11 4444 5555")
  expect(rCliente.status).toBe(200)
  const bCliente = await cuerpo(rCliente)
  expect(bCliente.telefonoFiltrado).toBe(true)
  expect(bCliente.mensaje.texto).toBe("&lt;b&gt;hola&lt;/b&gt; [***]")
  sinAutoria([bCliente.mensaje])
  expect(await revision(id)).toBe(rev0 + 1)

  const rDueno = await postCuenta(id, cookieDueno, "listo")
  expect(rDueno.status).toBe(200)
  sinAutoria([(await cuerpo(rDueno)).mensaje])
  expect(await revision(id)).toBe(rev0 + 2)

  const filas = await mensajes(id)
  expect(filas.map((m) => [m.texto, m.remitente, m.clienteId, m.autorTipo, m.autorRef, m.autorInvitado, m.claveIdempotencia])).toEqual([
    ["previo", "cliente", clienteId, null, null, false, null],
    ["&lt;b&gt;hola&lt;/b&gt; [***]", "cliente", clienteId, "cliente", clienteId, false, null],
    ["listo", "vendedor", null, "negocio", negocioId, false, null],
  ])
  expect(filas[0].id).toBe(historico.id)

  const lectura = await getCuenta(id, cookieDueno)
  expect(lectura.status).toBe(200)
  sinAutoria((await cuerpo(lectura)).mensajes)
})

test("Terminal y personal PyR escriben con su autoridad en los seis estados activos canónicos, sin exponer la autoría", async () => {
  for (const estado of ESTADOS_PYR) {
    const id = await pedido(estado)
    const rev0 = await revision(id)
    const rT = await postTerminal(id, terminal, `terminal ${estado}`)
    const rP = await postPersonal(id, personal, `personal ${estado}`)
    expect([estado, rT.status, rP.status]).toEqual([estado, 200, 200])
    const ids = [(await cuerpo(rT)).mensaje.id, (await cuerpo(rP)).mensaje.id]
    expect(await revision(id)).toBe(rev0 + 2)
    const filas = await mensajes(id)
    expect(filas.map((m) => [m.id, m.remitente, m.clienteId, m.autorTipo, m.autorRef])).toEqual([
      [ids[0], "vendedor", null, "pyr_terminal", terminal.id],
      [ids[1], "vendedor", null, "pyr_personal", personal.cuentaId],
    ])
    const lT = await getTerminal(id, terminal)
    const lP = await getPersonal(id, personal)
    expect([lT.status, lP.status]).toEqual([200, 200])
    sinAutoria((await cuerpo(lT)).mensajes)
    sinAutoria((await cuerpo(lP)).mensajes)
  }
})

test("fuera de alcance responde los contratos de siempre y no crea mensajes: terminado, otro negocio y mesa", async () => {
  const terminado = await pedido("entregado")
  expect((await postCuenta(terminado, cookieCliente, "tarde")).status).toBe(400)
  expect((await postTerminal(terminado, terminal, "tarde")).status).toBe(409)
  expect((await postPersonal(terminado, personal, "tarde")).status).toBe(404)

  const ajeno = await pedido("recibido", { negocio: otroNegocioId, cliente: null })
  expect((await postTerminal(ajeno, terminal, "ajeno")).status).toBe(409)
  expect((await postPersonal(ajeno, personal, "ajeno")).status).toBe(404)
  expect((await postCuenta(ajeno, cookieDueno, "ajeno")).status).toBe(403)

  const mesa = await pedido("recibido", { metodoEntrega: "mesa", cliente: null })
  expect((await postTerminal(mesa, terminal, "mesa")).status).toBe(409)
  expect((await postPersonal(mesa, personal, "mesa")).status).toBe(404)

  for (const id of [terminado, ajeno, mesa]) expect(await mensajes(id)).toEqual([])
})

test("revocación entre la comprobación previa y el bloqueo: ningún mensaje y la respuesta de acceso de cada familia", async () => {
  // Cuenta: la sesión del cliente se cierra mientras la solicitud espera el pedido → 403, sin mensaje.
  const tokenEfimero = await createSession(clienteId, "cliente")
  const p1 = await pedido("recibido")
  const r1 = await conPedidoBloqueado(p1, () => postCuenta(p1, `${SESSION_COOKIE_NAME}=${tokenEfimero}`, "sin sesión"),
    (tx) => tx.sesion.deleteMany({ where: { token: hashSessionToken(tokenEfimero) } }))
  expect(r1.status).toBe(403)

  // Terminal revocada → su 401, sin mensaje.
  const revocable = await crearTerminal("revocable")
  const p2 = await pedido("preparando")
  const r2 = await conPedidoBloqueado(p2, () => postTerminal(p2, revocable, "revocada"),
    (tx) => tx.terminalOperativa.update({ where: { id: revocable.id }, data: { revokedAt: new Date() } }))
  expect(r2.status).toBe(401)

  // Personal al que le retiran el área PyR → 403 con su estado, sin mensaje.
  const retirable = await crearPersonal("P2")
  const p3 = await pedido("aceptado")
  const r3 = await conPedidoBloqueado(p3, () => postPersonal(p3, retirable, "sin área"),
    (tx) => tx.empleado.update({ where: { id: retirable.empleadoId }, data: { areaOperativa: "salon" } }))
  expect(r3.status).toBe(403)

  for (const id of [p1, p2, p3]) expect(await mensajes(id)).toEqual([])
})

test("finalización entre la comprobación previa y el bloqueo: 400 / 409 / 404 y ningún mensaje", async () => {
  const casos: Array<[string, (id: string) => Promise<Response>]> = [
    ["cuenta", (id) => postCuenta(id, cookieCliente, "justo")],
    ["terminal", (id) => postTerminal(id, terminal, "justo")],
    ["personal", (id) => postPersonal(id, personal, "justo")],
  ]
  const esperado: Record<string, number> = { cuenta: 400, terminal: 409, personal: 404 }
  for (const [familia, enviar] of casos) {
    const id = await pedido("en_camino")
    const rev0 = await revision(id)
    const r = await conPedidoBloqueado(id, () => enviar(id), (tx) => tx.pedido.update({ where: { id }, data: { estado: "entregado" } }))
    expect([familia, r.status]).toEqual([familia, esperado[familia]])
    if (familia === "cuenta") expect(await cuerpo(r)).toEqual({ error: "No se puede chatear en un pedido finalizado" })
    expect(await mensajes(id)).toEqual([])
    expect(await revision(id)).toBe(rev0)
  }
})

test("envíos y marcados de leídos concurrentes (cuenta y Terminal) terminan sin bloqueos mutuos ni errores", async () => {
  const id = await pedido("preparando")
  for (let i = 0; i < 3; i++) await db.chatMensaje.create({ data: { pedidoId: id, remitente: "cliente", texto: `pendiente ${i}`, clienteId, leido: false } })
  const rev0 = await revision(id)
  const solicitudes: Array<Promise<Response>> = []
  for (let i = 0; i < 5; i++) {
    solicitudes.push(postCuenta(id, cookieCliente, `cliente ${i}`))
    solicitudes.push(getCuenta(id, cookieDueno))
  }
  for (let i = 0; i < 3; i++) {
    solicitudes.push(postTerminal(id, terminal, `terminal ${i}`))
    solicitudes.push(getTerminal(id, terminal))
  }
  const estados = (await Promise.all(solicitudes)).map((r) => r.status)
  expect(estados).toEqual(estados.map(() => 200))
  const filas = await mensajes(id)
  expect(filas).toHaveLength(3 + 5 + 3)
  expect(filas.filter((m) => m.autorTipo === "cliente")).toHaveLength(5)
  expect(filas.filter((m) => m.autorTipo === "pyr_terminal")).toHaveLength(3)
  // Cada envío sube la revisión una vez; los marcados suben a lo sumo una vez cada uno.
  const rev = await revision(id)
  expect(rev).toBeGreaterThanOrEqual(rev0 + 8)
  expect(rev).toBeLessThanOrEqual(rev0 + 8 + 8)
  expect((await getCuenta(id, cookieDueno)).status).toBe(200)
  expect((await mensajes(id)).filter((m) => m.remitente === "cliente").every((m) => m.leido)).toBe(true)
})

test("eliminación de cuenta sobre mensajes escritos por el núcleo: enmascarados, autoría inmutable, negocio ve el texto neutro", async () => {
  const otroCliente = `${prefijo}-borrable`
  await db.cliente.create({ data: { id: otroCliente, nombre: `${prefijo} borrable`, email: `${otroCliente}@example.test`, telefono: "" } })
  const cookie = `${SESSION_COOKIE_NAME}=${await createSession(otroCliente, "cliente")}`
  const id = await pedido("recibido", { cliente: otroCliente })
  const r = await postCuenta(id, cookie, "dato personal")
  expect(r.status).toBe(200)
  const mensajeId = (await cuerpo(r)).mensaje.id
  await db.pedido.update({ where: { id }, data: { estado: "entregado" } })

  await deleteClientAccount(otroCliente)

  const fila = await db.chatMensaje.findUniqueOrThrow({
    where: { id: mensajeId }, select: { clienteId: true, autorTipo: true, autorRef: true, enmascaradoEn: true, texto: true },
  })
  expect(fila.clienteId).toBeNull()
  expect(fila.enmascaradoEn).not.toBeNull()
  expect([fila.autorTipo, fila.autorRef]).toEqual(["cliente", otroCliente])
  const lectura = await cuerpo(await getCuenta(id, cookieDueno))
  expect(lectura.mensajes.find((m: { id: string }) => m.id === mensajeId).texto).toBe(DELETED_CLIENT_CHAT_MESSAGE_TEXT)
  sinAutoria(lectura.mensajes)
  await expect((async () => db.chatMensaje.update({ where: { id: mensajeId }, data: { autorRef: null, autorTipo: null } }))()).rejects.toThrow(/DELIGO_C3_AUTORIA_INMUTABLE/)
})

test("verificador de M82 sobre los datos creados por el archivo", async () => {
  const r = await verificarM82(db)
  expect(r.columnasFaltantes).toEqual([])
  expect(r.restriccionesFaltantesOSinValidar).toEqual([])
  expect(r.indicesFaltantes).toEqual([])
  expect(r.triggerActivo).toBe(true)
  expect(r.invariantes).toEqual(Object.fromEntries(Object.keys(r.invariantes).map((k) => [k, 0])))
  expect(r.ok).toBe(true)
})
