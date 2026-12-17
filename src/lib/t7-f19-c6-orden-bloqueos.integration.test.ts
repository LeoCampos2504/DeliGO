/// <reference types="bun-types" />

// T7-F19-C6 etapa 2 (F-C3-17, H-C6-06): orden global de bloqueos sobre PostgreSQL efímero, con las rutas y funciones
// reales (sin mocks de Prisma). Orden adoptado: pedidos (id ascendente) → fila Cliente → mensajes → adjuntos.
// - Medición con pg_locks mientras la operación espera una fila retenida por otra conexión: el borrado de cuenta
//   todavía no tiene la fila Cliente cuando espera un pedido; los tres marcados de leídos todavía no tocaron
//   chat_mensajes cuando esperan el pedido; la autoridad de cuenta ya tiene el pedido cuando espera la fila Cliente.
// - Borrado de cuenta contra el alta de un pedido de la misma cuenta, en los dos órdenes: el alta confirma mientras el
//   borrado espera la fila Cliente (el borrado lo ve y lo sanea, o se detiene si está activo), y el borrado tiene la
//   fila Cliente mientras el alta espera (el alta falla por la FK y no queda ningún pedido con datos de la cuenta).
// - Limpieza de mensajes de cuentas eliminadas contra el marcado de leídos: las dos esperan el pedido sin tocar mensajes.
// - Borrado con varios pedidos contra lecturas y marcados de leídos del chat de la cuenta (cliente y dueño) en
//   paralelo: ningún interbloqueo (40P01) ni error, todo saneado.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { createHash, randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { createOperationalSession, createSession, OPERATIONAL_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/lib/auth"
import { TERMINAL_SESSION_COOKIE_NAME } from "@/lib/operaciones-terminal-auth"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "@/lib/chat-attachment-deletion"
import { ANONYMIZED_REVIEW_CLIENT_NAME, ClientHasActiveOrdersError, deleteClientAccount } from "@/lib/client-account-deletion"
import { finalizarMensajesDeCuentasEliminadas } from "@/lib/adjuntos-chat/limpieza"
import { GET as leerCuenta, POST as escribirCuenta } from "@/app/api/chat/mensajes/[pedidoId]/route"
import { GET as leerTerminal } from "@/app/api/operaciones/pyr/mensajes/[pedidoId]/route"
import { GET as leerPersonal } from "@/app/api/operativo/pyr/pedidos/[id]/mensajes/route"

setDefaultTimeout(120_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C6 etapa 2 requiere una base efímera PostgreSQL en loopback.")
}

const origen = "https://deligo.test"
const prefijo = `test-f19c6e2-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const slug = `${prefijo}-slug`
const PII = { clienteTelefono: "11 5555 0000", direccion: "Calle Falsa 123", referencia: "timbre 2", notas: "sin cebolla" }

let cookieDueno: string
let cookieTerminal: string
let cookiePersonal: string

// --- fixtures ----------------------------------------------------------------------------------------------------
async function cliente(codigo: string): Promise<{ id: string; cookie: string }> {
  const id = `${prefijo}-${codigo}`
  await db.cliente.create({ data: { id, nombre: `${prefijo} ${codigo}`, email: `${id}@example.test`, telefono: "" } })
  return { id, cookie: `${SESSION_COOKIE_NAME}=${await createSession(id, "cliente")}` }
}

async function pedido(id: string, clienteId: string | null, estado: string): Promise<string> {
  await db.pedido.create({
    data: {
      id, negocioId, negocioSlug: slug, negocioNombre: `${prefijo} negocio`, clienteId, clienteNombre: `${prefijo} nombre real`,
      total: 100, totalProductos: 100, metodoEntrega: "retiro", estado, ...PII,
      ...(estado === "entregado" ? { entregadoFecha: new Date() } : {}),
    },
  })
  return id
}

async function noLeidos(pedidoId: string, clienteId: string | null) {
  await db.chatMensaje.create({ data: { pedidoId, remitente: "cliente", texto: "del cliente", clienteId, leido: false } })
  await db.chatMensaje.create({ data: { pedidoId, remitente: "vendedor", texto: "del negocio", leido: false } })
}

// --- solicitudes a las rutas reales ------------------------------------------------------------------------------
function solicitud(ruta: string, cookie: string, init: { method?: string; body?: unknown } = {}) {
  const headers = new Headers({ Origin: origen, Cookie: cookie })
  if (init.body !== undefined) headers.set("Content-Type", "application/json")
  return new NextRequest(origen + ruta, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) })
}
const getCuenta = (id: string, cookie: string) => leerCuenta(solicitud(`/api/chat/mensajes/${id}`, cookie), { params: Promise.resolve({ pedidoId: id }) })
const postCuenta = (id: string, cookie: string, texto: string) =>
  escribirCuenta(solicitud(`/api/chat/mensajes/${id}`, cookie, { method: "POST", body: { texto } }), { params: Promise.resolve({ pedidoId: id }) })
const getTerminal = (id: string) => leerTerminal(solicitud(`/api/operaciones/pyr/mensajes/${id}`, cookieTerminal), { params: Promise.resolve({ pedidoId: id }) })
const getPersonal = (id: string) =>
  leerPersonal(solicitud(`/api/operativo/pyr/pedidos/${id}/mensajes?slug=${slug}`, cookiePersonal), { params: Promise.resolve({ id }) })

// --- bloqueos ----------------------------------------------------------------------------------------------------
const pausa = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Ejecuta `sentencia` en una transacción propia y la mantiene abierta hasta llamar a la función devuelta. */
async function retener(sentencia: Prisma.Sql): Promise<() => Promise<void>> {
  let tomado!: () => void
  const listo = new Promise<void>((resolve) => { tomado = resolve })
  let soltar!: () => void
  const barrera = new Promise<void>((resolve) => { soltar = resolve })
  const tx = db.$transaction(async (t) => {
    await t.$queryRaw(sentencia)
    tomado()
    await barrera
  }, { maxWait: 10_000, timeout: 60_000 })
  await listo
  return async () => { soltar(); await tx }
}

/** Backends de esta base que esperan un bloqueo; espera hasta que haya al menos `n`. */
async function esperando(n = 1): Promise<number[]> {
  for (let i = 0; i < 400; i++) {
    const filas = await db.$queryRaw<Array<{ pid: number }>>`
      SELECT pid FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid() ORDER BY pid`
    if (filas.length >= n) return filas.map((f) => Number(f.pid))
    await pausa(25)
  }
  throw new Error(`no hubo ${n} backend(s) esperando un bloqueo`)
}

/** Tablas sobre las que el backend tiene un bloqueo de fila (FOR UPDATE/SHARE) o de escritura concedido. */
async function tablasConBloqueoDeFila(pid: number): Promise<string[]> {
  const filas = await db.$queryRaw<Array<{ relname: string }>>`
    SELECT DISTINCT c.relname FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
    WHERE l.pid = ${pid} AND l.locktype = 'relation' AND l.granted AND l.mode IN ('RowShareLock', 'RowExclusiveLock')
      AND c.relkind = 'r'
    ORDER BY c.relname`
  return filas.map((f) => f.relname)
}

const pedidoSaneado = async (id: string) =>
  db.pedido.findUniqueOrThrow({ where: { id }, select: { clienteId: true, clienteNombre: true, clienteTelefono: true, direccion: true, referencia: true, notas: true } })

function esperarSaneado(p: Awaited<ReturnType<typeof pedidoSaneado>>) {
  expect(p).toEqual({ clienteId: null, clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME, clienteTelefono: "", direccion: null, referencia: null, notas: null })
}

beforeAll(async () => {
  await db.negocio.create({
    data: { id: negocioId, nombre: negocioId, slug, usuario: negocioId, email: `${negocioId}@example.test`, password: "fixture", aprobado: true, suspendido: false, empleadosActivos: true },
  })
  cookieDueno = `${SESSION_COOKIE_NAME}=${await createSession(negocioId, "negocio")}`
  const terminal = await db.terminalOperativa.create({
    data: {
      negocioId, nombre: "principal", estado: "activo", perfil: "personalizado",
      areas: JSON.stringify(["pyr"]), scopes: JSON.stringify(["pyr.ver", "pyr.mensajes.ver", "pyr.mensajes.responder"]),
    },
  })
  const crudo = randomUUID()
  await db.sesionTerminalOperativa.create({
    data: { terminalSalonId: terminal.id, tokenHash: createHash("sha256").update(crudo).digest("hex"), expiresAt: new Date(Date.now() + 3_600_000) },
  })
  cookieTerminal = `${TERMINAL_SESSION_COOKIE_NAME}=${crudo}`
  const cuenta = await db.cuentaOperativa.create({ data: { nombre: `${prefijo}-P1`, email: `${prefijo}-p1@example.test` } })
  await db.empleado.create({ data: { nombre: `${prefijo}-P1`, codigo: "P1", negocioId, cuentaOperativaId: cuenta.id, areaOperativa: "pyr" } })
  cookiePersonal = `${OPERATIONAL_SESSION_COOKIE_NAME}=${await createOperationalSession(cuenta.id)}`
})

afterAll(async () => {
  // Base efímera: los datos ficticios se borran con el mejor esfuerzo.
  await db.sesion.deleteMany({ where: { userId: { startsWith: prefijo } } }).catch(() => undefined)
  await db.$disconnect()
})

// --- medición del orden con pg_locks -----------------------------------------------------------------------------
test("borrado de cuenta: bloquea los pedidos en orden ascendente y recién después la fila Cliente (pg_locks)", async () => {
  const c = await cliente("orden")
  const p1 = await pedido(`${prefijo}-orden-1`, c.id, "entregado")
  const p2 = await pedido(`${prefijo}-orden-2`, c.id, "entregado")
  await noLeidos(p1, c.id)
  await noLeidos(p2, c.id)

  // Otra conexión retiene el pedido de id mayor: el borrado toma el menor y queda esperando el mayor.
  const soltar = await retener(Prisma.sql`SELECT id FROM "pedidos" WHERE id = ${p2} FOR UPDATE`)
  const borrado = deleteClientAccount(c.id)
  const [pid] = await esperando(1)
  const tablas = await tablasConBloqueoDeFila(pid)
  expect(tablas).toContain("pedidos")
  expect(tablas).not.toContain("clientes")
  expect(tablas).not.toContain("chat_mensajes")
  await soltar()
  await borrado

  expect(await db.cliente.findUnique({ where: { id: c.id } })).toBeNull()
  esperarSaneado(await pedidoSaneado(p1))
  esperarSaneado(await pedidoSaneado(p2))
  const delCliente = await db.chatMensaje.findMany({ where: { pedidoId: { in: [p1, p2] }, remitente: "cliente" }, select: { texto: true, clienteId: true } })
  expect(delCliente).toEqual([
    { texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT, clienteId: null },
    { texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT, clienteId: null },
  ])
})

test("los tres marcados de leídos bloquean el pedido antes de tocar chat_mensajes (pg_locks) y suben chatRevision una vez", async () => {
  const c = await cliente("leidos")
  const lecturas: Array<[string, (id: string) => Promise<Response>]> = [
    ["dueño (cuenta)", (id) => getCuenta(id, cookieDueno)],
    ["cliente (cuenta)", (id) => getCuenta(id, c.cookie)],
    ["Terminal PyR", (id) => getTerminal(id)],
    ["personal PyR", (id) => getPersonal(id)],
  ]
  for (const [nombre, leer] of lecturas) {
    const id = await pedido(`${prefijo}-leidos-${randomUUID()}`, c.id, "preparando")
    await noLeidos(id, c.id)
    const rev0 = (await db.pedido.findUniqueOrThrow({ where: { id }, select: { chatRevision: true } })).chatRevision
    const soltar = await retener(Prisma.sql`SELECT id FROM "pedidos" WHERE id = ${id} FOR UPDATE`)
    const respuesta = leer(id)
    const [pid] = await esperando(1)
    expect([nombre, await tablasConBloqueoDeFila(pid)]).toEqual([nombre, ["pedidos"]])
    await soltar()
    expect([nombre, (await respuesta).status]).toEqual([nombre, 200])
    const rev1 = (await db.pedido.findUniqueOrThrow({ where: { id }, select: { chatRevision: true } })).chatRevision
    expect([nombre, rev1]).toEqual([nombre, rev0 + 1])
  }
})

test("sin mensajes por marcar no se bloquea el pedido ni sube chatRevision", async () => {
  const c = await cliente("sinpendientes")
  const id = await pedido(`${prefijo}-sinpendientes`, c.id, "preparando")
  await db.chatMensaje.create({ data: { pedidoId: id, remitente: "cliente", texto: "ya leído", clienteId: c.id, leido: true } })
  const rev0 = (await db.pedido.findUniqueOrThrow({ where: { id }, select: { chatRevision: true } })).chatRevision
  // Con el pedido retenido por otra conexión, la lectura responde igual: no lo necesita.
  const soltar = await retener(Prisma.sql`SELECT id FROM "pedidos" WHERE id = ${id} FOR UPDATE`)
  const r = await getCuenta(id, cookieDueno)
  await soltar()
  expect(r.status).toBe(200)
  expect((await db.pedido.findUniqueOrThrow({ where: { id }, select: { chatRevision: true } })).chatRevision).toBe(rev0)
})

test("autoridad de cuenta del chat: ya tiene el pedido cuando espera la fila Cliente (mismo orden que el borrado)", async () => {
  const c = await cliente("autoridad")
  const id = await pedido(`${prefijo}-autoridad`, c.id, "preparando")
  const soltar = await retener(Prisma.sql`SELECT id FROM "clientes" WHERE id = ${c.id} FOR UPDATE`)
  const envio = postCuenta(id, c.cookie, "hola")
  const [pid] = await esperando(1)
  const tablas = await tablasConBloqueoDeFila(pid)
  expect(tablas).toContain("pedidos")
  expect(tablas).not.toContain("chat_mensajes")
  await soltar()
  expect((await envio).status).toBe(200)
})

test("limpieza de mensajes de cuentas eliminadas contra el marcado de leídos del dueño: ambas esperan el pedido sin tocar mensajes y terminan", async () => {
  // Residuo de una cuenta eliminada: mensaje del cliente sin clienteId, con texto y sin retención.
  const id = await pedido(`${prefijo}-limpieza`, null, "entregado")
  const residuo = await db.chatMensaje.create({ data: { pedidoId: id, remitente: "cliente", texto: "residuo", clienteId: null, leido: false } })
  const soltar = await retener(Prisma.sql`SELECT id FROM "pedidos" WHERE id = ${id} FOR UPDATE`)
  const limpieza = finalizarMensajesDeCuentasEliminadas()
  const [pidLimpieza] = await esperando(1)
  expect(await tablasConBloqueoDeFila(pidLimpieza)).not.toContain("chat_mensajes")
  const lectura = getCuenta(id, cookieDueno)
  const pids = await esperando(2)
  const pidLectura = pids.find((p) => p !== pidLimpieza)!
  expect(await tablasConBloqueoDeFila(pidLectura)).toEqual(["pedidos"])
  await soltar()
  const [resultado, respuesta] = await Promise.all([limpieza, lectura])
  expect(resultado.mensajes).toBeGreaterThanOrEqual(1)
  expect(respuesta.status).toBe(200)
  const fila = await db.chatMensaje.findUniqueOrThrow({ where: { id: residuo.id }, select: { texto: true, leido: true } })
  expect(fila).toEqual({ texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT, leido: true })
})

// --- borrado de cuenta contra el alta de un pedido, en los dos órdenes --------------------------------------------
async function altaRetenida(id: string, clienteId: string, estado: string) {
  let creado!: () => void
  const listo = new Promise<void>((resolve) => { creado = resolve })
  let confirmar!: () => void
  const barrera = new Promise<void>((resolve) => { confirmar = resolve })
  const tx = db.$transaction(async (t) => {
    await t.pedido.create({
      data: {
        id, negocioId, negocioSlug: slug, negocioNombre: `${prefijo} negocio`, clienteId, clienteNombre: `${prefijo} nombre real`,
        total: 100, totalProductos: 100, metodoEntrega: "retiro", estado, ...PII,
      },
    })
    creado()
    await barrera
  }, { maxWait: 10_000, timeout: 60_000 })
  await listo
  return { confirmar: async () => { confirmar(); await tx } }
}

test("el alta confirma mientras el borrado espera la fila Cliente: el borrado ve el pedido nuevo y lo sanea", async () => {
  const c = await cliente("alta-antes-terminal")
  const viejo = await pedido(`${prefijo}-alta-antes-terminal-1`, c.id, "entregado")
  const alta = await altaRetenida(`${prefijo}-alta-antes-terminal-2`, c.id, "entregado")
  const borrado = deleteClientAccount(c.id)
  const [pid] = await esperando(1)
  // El borrado ya tiene su pedido y espera la fila Cliente (el alta tiene FOR KEY SHARE sobre ella por la FK).
  expect(await tablasConBloqueoDeFila(pid)).toEqual(["clientes", "pedidos"])
  await alta.confirmar()
  await borrado

  expect(await db.cliente.findUnique({ where: { id: c.id } })).toBeNull()
  esperarSaneado(await pedidoSaneado(viejo))
  esperarSaneado(await pedidoSaneado(`${prefijo}-alta-antes-terminal-2`))
})

test("el alta de un pedido activo confirma mientras el borrado espera: el borrado se detiene sin escribir nada", async () => {
  const c = await cliente("alta-antes-activo")
  const viejo = await pedido(`${prefijo}-alta-antes-activo-1`, c.id, "entregado")
  const nuevo = `${prefijo}-alta-antes-activo-2`
  const alta = await altaRetenida(nuevo, c.id, "recibido")
  const borrado = deleteClientAccount(c.id).then(() => null, (e: unknown) => e)
  await esperando(1)
  await alta.confirmar()
  expect(await borrado).toBeInstanceOf(ClientHasActiveOrdersError)

  expect(await db.cliente.findUnique({ where: { id: c.id } })).not.toBeNull()
  for (const id of [viejo, nuevo]) {
    const p = await pedidoSaneado(id)
    expect([id, p.clienteId, p.clienteTelefono, p.direccion]).toEqual([id, c.id, PII.clienteTelefono, PII.direccion])
  }
})

test("el borrado tiene la fila Cliente mientras el alta espera: el alta falla por la FK y no queda ningún pedido de la cuenta", async () => {
  const c = await cliente("alta-despues")
  const viejo = await pedido(`${prefijo}-alta-despues-1`, c.id, "entregado")
  await noLeidos(viejo, c.id)
  const notificacion = await db.notificacion.create({ data: { userId: c.id, userType: "cliente", tipo: "general", titulo: "t", cuerpo: "c" } })
  // Una notificación propia retenida por otra conexión detiene el borrado más adelante, con los pedidos, la fila
  // Cliente y los mensajes ya tomados.
  const soltar = await retener(Prisma.sql`SELECT id FROM "notificaciones" WHERE id = ${notificacion.id} FOR UPDATE`)
  const borrado = deleteClientAccount(c.id)
  const [pidBorrado] = await esperando(1)
  expect(await tablasConBloqueoDeFila(pidBorrado)).toEqual(expect.arrayContaining(["clientes", "pedidos", "chat_mensajes"]))

  const nuevo = `${prefijo}-alta-despues-2`
  const alta = db.pedido.create({
    data: {
      id: nuevo, negocioId, negocioSlug: slug, negocioNombre: `${prefijo} negocio`, clienteId: c.id, clienteNombre: `${prefijo} nombre real`,
      total: 100, totalProductos: 100, metodoEntrega: "retiro", estado: "recibido", ...PII,
    },
  }).then(() => null, (e: unknown) => e)
  // El chat de la cuenta (dueño) sobre el pedido viejo también espera: el borrado tiene el pedido.
  const lecturaDueno = getCuenta(viejo, cookieDueno)
  await esperando(3)
  await soltar()
  await borrado

  const error = await alta
  expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
  expect((error as Prisma.PrismaClientKnownRequestError).code).toBe("P2003")
  expect(await db.pedido.findUnique({ where: { id: nuevo } })).toBeNull()
  expect(await db.cliente.findUnique({ where: { id: c.id } })).toBeNull()
  esperarSaneado(await pedidoSaneado(viejo))
  expect((await lecturaDueno).status).toBe(200)
})

// --- varios pedidos y el chat de la cuenta en paralelo -----------------------------------------------------------
test("borrado con tres pedidos contra lecturas y marcados de leídos de cliente y dueño en paralelo: sin interbloqueos ni errores", async () => {
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const c = await cliente(`paralelo-${vuelta}`)
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const id = await pedido(`${prefijo}-paralelo-${vuelta}-${i}`, c.id, "entregado")
      await noLeidos(id, c.id)
      ids.push(id)
    }
    const lecturas = ids.flatMap((id) => [getCuenta(id, cookieDueno), getCuenta(id, c.cookie), getCuenta(id, cookieDueno)])
    const borrado = deleteClientAccount(c.id).then(() => null, (e: unknown) => e)
    const estados = (await Promise.all(lecturas)).map((r) => r.status)
    expect(await borrado).toBeNull()
    // Dueño: siempre 200. Cliente: 200 si leyó antes del borrado; 401/403/404 si su cuenta ya no existía.
    for (let i = 0; i < estados.length; i++) {
      if (i % 3 === 1) expect([200, 401, 403, 404]).toContain(estados[i])
      else expect(estados[i]).toBe(200)
    }
    expect(await db.cliente.findUnique({ where: { id: c.id } })).toBeNull()
    for (const id of ids) esperarSaneado(await pedidoSaneado(id))
    const restos = await db.chatMensaje.count({ where: { pedidoId: { in: ids }, remitente: "cliente", NOT: { texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT } } })
    expect(restos).toBe(0)
  }
})
