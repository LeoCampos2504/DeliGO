/// <reference types="bun-types" />

// T7-F19-C3-C: chat del comprador invitado sobre PostgreSQL efímero con M82, compras invitadas OFF en todo el archivo
// (D7). Rutas reales: lectura (camino barato y completa con marca de leídos), texto con idempotencia y límites, subida
// y descarga privada de adjuntos (almacén en memoria, procesador real), 404 uniforme (otro invitado, sin cookie, sólo
// cuenta, permiso revocado, sesión cerrada, pedido de cuenta), otro origen, revocación bajo bloqueo, chat cerrado,
// avisos sin cuenta de origen, no leídos en resumen/detalle, regla de enmascarado y limpieza que no toca mensajes
// invitados, y el contrato de la cuenta (su chat no ve la cookie invitada).
import { afterAll, beforeAll, expect, mock, setDefaultTimeout, test } from "bun:test"
import { createHash, randomUUID } from "crypto"
import sharp from "sharp"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { crearSesionInvitado, INVITADO_COOKIE } from "@/lib/sesion-invitado"
import { usarAlmacenAdjuntosParaPruebas, type AlmacenAdjuntos } from "@/lib/adjuntos-chat/almacen"
import { poolProcesador } from "@/lib/adjuntos-chat/procesador/pool"
import { MENSAJE_FUENTE_SELECT, proyectarMensajeChat } from "@/lib/adjuntos-chat/proyeccion"
import { finalizarMensajesDeCuentasEliminadas } from "@/lib/adjuntos-chat/limpieza"
import { verificarM82 } from "@/lib/adjuntos-chat/verificador-m82"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "@/lib/chat-attachment-deletion"
import { GET as leerChat, POST as enviarTexto } from "@/app/api/invitado/pedidos/[id]/chat/route"
import { POST as subirAdjunto } from "@/app/api/invitado/pedidos/[id]/chat/adjunto/route"
import { GET as descargarAdjunto } from "@/app/api/invitado/pedidos/[id]/chat/adjuntos/[adjuntoId]/route"
import { GET as resumenRuta } from "@/app/api/invitado/pedidos/resumen/route"
import { GET as detalleRuta } from "@/app/api/invitado/pedidos/[id]/route"
import { GET as chatCuenta } from "@/app/api/chat/mensajes/[pedidoId]/route"

setDefaultTimeout(120_000)

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C3-C requiere una base efímera PostgreSQL en loopback.")
}

const origen = "https://deligo.test"
const prefijo = `test-f19c3c-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const clienteId = `${prefijo}-cliente`
const sesiones: string[] = []
let flagOriginal: boolean | null = null
let cuenta: string
let jpeg: Buffer

type Invitado = { id: string; cookie: string }
let A: Invitado
let B: Invitado

// --- almacén en memoria (sin red ni credenciales) ----------------------------------------------------------------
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
// La descarga certificada (A1) lee del almacén privado del runtime; en este archivo (proceso propio en el CI) se
// sustituye por el mismo almacén en memoria, sin tocar el núcleo de descarga.
mock.module("@/lib/private-evidence-storage-runtime", () => ({
  PrivateEvidenceStorageNotConfiguredError: class extends Error {},
  getPrivateEvidenceStorage: () => almacen,
}))

function request(path: string, cookies: string[], init: { method?: string; body?: BodyInit; headers?: Record<string, string>; origin?: string | null } = {}) {
  const headers = new Headers(init.headers)
  if (init.origin !== null) headers.set("Origin", init.origin ?? origen)
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  return new NextRequest(origen + path, { method: init.method ?? "GET", headers, body: init.body })
}
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const cuerpo = async (response: Response) => JSON.parse(await response.text())
const ruta = (id: string, resto = "") => `/api/invitado/pedidos/${id}/chat${resto}`

const leer = (id: string, cookies: string[], knownRevision?: number | string) =>
  leerChat(request(ruta(id, knownRevision === undefined ? "" : `?knownRevision=${knownRevision}`), cookies), params(id))
const texto = (id: string, cookies: string[], contenido: string, clave: string | null = randomUUID(), origin?: string | null) =>
  enviarTexto(request(ruta(id), cookies, {
    method: "POST", origin, body: JSON.stringify({ texto: contenido }),
    headers: { "Content-Type": "application/json", ...(clave ? { "Idempotency-Key": clave } : {}) },
  }), params(id))
function adjunto(id: string, cookies: string[], clave = randomUUID()) {
  const form = new FormData()
  form.append("file", new File([jpeg as Uint8Array<ArrayBuffer>], "comprobante.jpg"))
  form.append("texto", "Comprobante")
  return subirAdjunto(request(ruta(id, "/adjunto"), cookies, { method: "POST", body: form, headers: { "Idempotency-Key": clave } }), params(id))
}

async function nuevaSesion(): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date())
  sesiones.push(id)
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}

async function pedido(estado = "recibido", opciones: { sesion?: Invitado; extra?: Record<string, unknown> } = {}) {
  const id = `${prefijo}-${randomUUID()}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C3-C",
    clienteNombre: "Alias C3-C", total: 110, totalProductos: 100, metodoEntrega: "retiro", estado, ...opciones.extra } })
  if (opciones.sesion) {
    await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: opciones.sesion.id, accesos: { create: { sesionId: opciones.sesion.id } } } })
  }
  return id
}

async function noDisponible(response: Response) {
  expect(response.status).toBe(404)
  expect(response.headers.get("Cache-Control")).toBe("private, no-store")
  expect(await cuerpo(response)).toEqual({ code: "PEDIDO_NO_DISPONIBLE" })
}

beforeAll(async () => {
  usarAlmacenAdjuntosParaPruebas(almacen)
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY, pedidosInvitadosHabilitados: false }, update: { pedidosInvitadosHabilitados: false } })
  await db.negocio.create({ data: { id: negocioId, slug: negocioId, nombre: negocioId, usuario: negocioId, email: `${negocioId}@example.test`,
    password: "fixture", lat: -34.7, lng: -58.7, aprobado: true, suspendido: false } })
  await db.cliente.create({ data: { id: clienteId, nombre: clienteId, email: `${clienteId}@example.test` } })
  cuenta = `${SESSION_COOKIE_NAME}=${await createSession(clienteId, "cliente")}`
  A = await nuevaSesion()
  B = await nuevaSesion()
  jpeg = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#3a6" } }).jpeg().toBuffer()
})

afterAll(async () => {
  usarAlmacenAdjuntosParaPruebas(null)
  await poolProcesador().apagar()
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: flagOriginal } })
  // Base efímera: los pedidos con adjuntos quedan (los triggers de M80 protegen sus filas, como en subida.integration);
  // el resto de los datos ficticios se borra con el mejor esfuerzo.
  await db.notificacion.deleteMany({ where: { userId: negocioId } }).catch(() => undefined)
  await db.sesion.deleteMany({ where: { userId: clienteId } }).catch(() => undefined)
  await db.$disconnect()
})

test("texto con compras OFF: autoría invitada, visible para el negocio, aviso sin cuenta de origen e idempotencia", async () => {
  const id = await pedido("recibido", { sesion: A })
  const clave = randomUUID()
  const r = await texto(id, [A.cookie], "Hola, llego en 10 minutos", clave)
  expect(r.status).toBe(201)
  expect(r.headers.get("Cache-Control")).toBe("private, no-store")
  const { mensaje } = await cuerpo(r)
  expect(mensaje).toMatchObject({ pedidoId: id, remitente: "cliente", texto: "Hola, llego en 10 minutos", autorInvitado: true, adjunto: null })

  const fila = await db.chatMensaje.findUniqueOrThrow({ where: { id: mensaje.id } })
  expect([fila.clienteId, fila.autorInvitado, fila.autorTipo, fila.autorRef, fila.claveIdempotencia, fila.enmascaradoEn])
    .toEqual([null, true, "invitado", A.id, clave, null])
  expect((await db.pedido.findUniqueOrThrow({ where: { id } })).chatRevision).toBe(1)

  // El negocio lo ve con la proyección común (no enmascarado, sin datos de autoría interna).
  const comun = proyectarMensajeChat(await db.chatMensaje.findUniqueOrThrow({ where: { id: mensaje.id }, select: MENSAJE_FUENTE_SELECT }))
  expect(comun.texto).toBe("Hola, llego en 10 minutos")
  expect(JSON.stringify(comun)).not.toContain(A.id)

  const avisos = await db.notificacion.findMany({ where: { userId: negocioId, pedidoId: id } })
  expect(avisos).toHaveLength(1)
  expect(avisos[0].sourceClienteId).toBeNull()
  expect(avisos[0].titulo + avisos[0].cuerpo).toContain("Alias C3-C")

  // Reintento con la misma clave y el mismo texto: el mismo mensaje, sin otro aviso; otro texto: conflicto.
  const replay = await texto(id, [A.cookie], "Hola, llego en 10 minutos", clave)
  expect(replay.status).toBe(200)
  expect((await cuerpo(replay)).mensaje.id).toBe(mensaje.id)
  const conflicto = await texto(id, [A.cookie], "Otro texto", clave)
  expect(conflicto.status).toBe(409)
  expect(await cuerpo(conflicto)).toMatchObject({ code: "IDEMPOTENCIA_CONFLICTO" })
  expect(await db.chatMensaje.count({ where: { pedidoId: id } })).toBe(1)
  expect(await db.notificacion.count({ where: { userId: negocioId, pedidoId: id } })).toBe(1)

  // Sin clave, vacío, extenso y otro origen.
  expect((await texto(id, [A.cookie], "sin clave", null)).status).toBe(400)
  expect((await texto(id, [A.cookie], "   ")).status).toBe(400)
  expect((await texto(id, [A.cookie], "x".repeat(2001))).status).toBe(400)
  expect((await texto(id, [A.cookie], "otro origen", randomUUID(), "https://otro.example")).status).toBe(403)
  expect(await db.chatMensaje.count({ where: { pedidoId: id } })).toBe(1)
})

test("404 uniforme: otro invitado, sin cookie, sólo la cuenta, pedido de cuenta, permiso revocado y sesión cerrada", async () => {
  const id = await pedido("recibido", { sesion: A })
  const deCuenta = await pedido("recibido", { extra: { clienteId } })
  await noDisponible(await leer(id, [B.cookie]))
  await noDisponible(await leer(id, []))
  await noDisponible(await leer(id, [cuenta]))
  await noDisponible(await leer(deCuenta, [A.cookie, cuenta]))
  await noDisponible(await texto(id, [B.cookie], "hola"))
  await noDisponible(await texto(deCuenta, [A.cookie, cuenta], "hola"))
  await noDisponible(await adjunto(id, [B.cookie]))
  await noDisponible(await descargarAdjunto(request(ruta(id, "/adjuntos/x"), [B.cookie]), { params: Promise.resolve({ id, adjuntoId: "x" }) }))

  // La cuenta del mismo navegador no lee el pedido invitado (y su chat no ve la cookie invitada).
  const respuestaCuenta = await chatCuenta(request(`/api/chat/mensajes/${id}`, [cuenta, A.cookie]), { params: Promise.resolve({ pedidoId: id }) })
  expect(respuestaCuenta.status).toBe(403)

  await db.accesoPedidoInvitado.updateMany({ where: { pedidoId: id, sesionId: A.id }, data: { revocadoEn: new Date() } })
  await noDisponible(await leer(id, [A.cookie]))
  await noDisponible(await texto(id, [A.cookie], "hola"))

  const C = await nuevaSesion()
  const otro = await pedido("recibido", { sesion: C })
  expect((await leer(otro, [C.cookie])).status).toBe(200)
  await db.sesionInvitado.update({ where: { id: C.id }, data: { revocadaEn: new Date() } })
  await noDisponible(await leer(otro, [C.cookie]))
  await noDisponible(await texto(otro, [C.cookie], "hola"))
  expect(await db.chatMensaje.count({ where: { pedidoId: { in: [id, deCuenta, otro] } } })).toBe(0)
})

test("lectura: completa marca leídos del negocio y del repartidor; knownRevision vigente responde sin cambios", async () => {
  const id = await pedido("en_camino", { sesion: A, extra: { metodoEntrega: "domicilio", direccion: "Calle 1" } })
  await db.chatMensaje.createMany({ data: [
    { pedidoId: id, remitente: "vendedor", texto: "Ya sale", leido: false, fecha: new Date(Date.now() - 2000) },
    { pedidoId: id, remitente: "repartidor", texto: "En camino", leido: false, fecha: new Date(Date.now() - 1000) },
  ] })
  await db.pedido.update({ where: { id }, data: { chatRevision: 2 } })

  // Los no leídos llegan en las consultas que ya existen.
  expect((await cuerpo(await resumenRuta(request("/api/invitado/pedidos/resumen", [A.cookie])))).chatNoLeidos).toBeGreaterThanOrEqual(2)
  expect((await cuerpo(await detalleRuta(request(`/api/invitado/pedidos/${id}`, [A.cookie]), params(id)))).chatNoLeidos).toBe(2)

  const completa = await cuerpo(await leer(id, [A.cookie]))
  expect(completa).toMatchObject({ unchanged: false, abierto: true, historyRevision: 3 })
  expect(completa.mensajes.map((m: { texto: string; leido: boolean }) => [m.texto, m.leido])).toEqual([["Ya sale", true], ["En camino", true]])
  expect(await db.chatMensaje.count({ where: { pedidoId: id, leido: false } })).toBe(0)
  expect((await db.pedido.findUniqueOrThrow({ where: { id } })).chatRevision).toBe(3)
  expect((await cuerpo(await detalleRuta(request(`/api/invitado/pedidos/${id}`, [A.cookie]), params(id)))).chatNoLeidos).toBe(0)

  expect(await cuerpo(await leer(id, [A.cookie], 3))).toEqual({ unchanged: true, historyRevision: 3, abierto: true, mensajes: [] })
  // Sin nada para marcar, la lectura completa no sube la revisión; una revisión inválida es lectura completa.
  expect((await cuerpo(await leer(id, [A.cookie], "-1"))).historyRevision).toBe(3)
  // Otro origen no puede disparar la marca de leídos.
  expect((await leerChat(request(ruta(id), [A.cookie], { origin: "https://otro.example" }), params(id))).status).toBe(403)
})

test("un pedido que termina sin cambiar chatRevision cierra el chat también por el camino barato", async () => {
  const id = await pedido("en_camino", { sesion: A })
  const inicial = await cuerpo(await leer(id, [A.cookie]))
  expect(inicial).toMatchObject({ unchanged: false, abierto: true })
  const revision = inicial.historyRevision as number
  await db.pedido.update({ where: { id }, data: { estado: "entregado", entregadoFecha: new Date() } })
  expect((await db.pedido.findUniqueOrThrow({ where: { id } })).chatRevision).toBe(revision)
  expect(await cuerpo(await leer(id, [A.cookie], revision))).toEqual({ unchanged: true, historyRevision: revision, abierto: false, mensajes: [] })
  expect((await texto(id, [A.cookie], "¿Llegó?")).status).toBe(409)
})

test("chat cerrado: el pedido terminado se lee dentro de la ventana pero no admite mensajes", async () => {
  const id = await pedido("entregado", { sesion: A, extra: { entregadoFecha: new Date() } })
  const lectura = await cuerpo(await leer(id, [A.cookie]))
  expect(lectura).toMatchObject({ unchanged: false, abierto: false })
  const r = await texto(id, [A.cookie], "¿Sigue abierto?")
  expect(r.status).toBe(409)
  expect(await cuerpo(r)).toMatchObject({ code: "CHAT_CERRADO" })
  // Fuera de la ventana de 30 días: 404 uniforme, igual que sin acceso.
  const viejo = await pedido("entregado", { sesion: A, extra: { entregadoFecha: new Date(Date.now() - 31 * 24 * 3600_000) } })
  await noDisponible(await leer(viejo, [A.cookie]))
  await noDisponible(await texto(viejo, [A.cookie], "hola"))
})

test("límites del invitado: 10 mensajes por minuto en el pedido (429 con Retry-After)", async () => {
  const id = await pedido("recibido", { sesion: A })
  for (let i = 0; i < 10; i++) expect((await texto(id, [A.cookie], `mensaje ${i}`)).status).toBe(201)
  const excedido = await texto(id, [A.cookie], "uno más")
  expect(excedido.status).toBe(429)
  expect(excedido.headers.get("Retry-After")).toBe("60")
  expect(await db.chatMensaje.count({ where: { pedidoId: id } })).toBe(10)
  // Otro pedido de la misma sesión no hereda el límite por minuto.
  const otro = await pedido("recibido", { sesion: A })
  expect((await texto(otro, [A.cookie], "otro pedido")).status).toBe(201)
})

test("envíos concurrentes con la misma clave: un solo mensaje y un solo aviso", async () => {
  const id = await pedido("recibido", { sesion: A })
  const clave = randomUUID()
  const respuestas = await Promise.all([1, 2, 3, 4].map(() => texto(id, [A.cookie], "Pago hecho", clave)))
  expect(respuestas.map((r) => r.status).sort()).toEqual([200, 200, 200, 201])
  expect(await db.chatMensaje.count({ where: { pedidoId: id } })).toBe(1)
  expect(await db.notificacion.count({ where: { userId: negocioId, pedidoId: id } })).toBe(1)
})

test("revocación concurrente: la que espera al bloqueo del pedido ya no escribe", async () => {
  const id = await pedido("recibido", { sesion: A })
  let liberar!: () => void
  const bloqueado = new Promise<void>((r) => { liberar = r })
  const tomado = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "pedidos" WHERE "id" = ${id} FOR UPDATE`
    await tx.accesoPedidoInvitado.updateMany({ where: { pedidoId: id, sesionId: A.id }, data: { revocadoEn: new Date() } })
    await bloqueado
  })
  const envio = texto(id, [A.cookie], "después de revocar")
  // El envío pasó la verificación barata (permiso aún vigente fuera de la transacción) y espera el bloqueo.
  await new Promise((r) => setTimeout(r, 300))
  liberar()
  await tomado
  await noDisponible(await envio)
  expect(await db.chatMensaje.count({ where: { pedidoId: id } })).toBe(0)
})

test("adjunto privado del invitado: subida con autoría invitada, replay, descarga privada y 404 sin acceso", async () => {
  const id = await pedido("recibido", { sesion: A })
  const clave = randomUUID()
  const r = await adjunto(id, [A.cookie], clave)
  expect(r.status).toBe(201)
  const { mensaje } = await cuerpo(r)
  expect(mensaje).toMatchObject({ remitente: "cliente", texto: "Comprobante", autorInvitado: true, adjunto: { tipo: "imagen", disponible: true } })
  expect(JSON.stringify(mensaje)).not.toMatch(/chat-adjuntos|cloudinary|storageKey/)
  const fila = await db.chatMensaje.findUniqueOrThrow({ where: { id: mensaje.id } })
  expect([fila.clienteId, fila.autorInvitado, fila.autorTipo, fila.autorRef]).toEqual([null, true, "invitado", A.id])
  const subido = await db.adjuntoChat.findFirstOrThrow({ where: { pedidoId: id } })
  expect([subido.autorTipo, subido.autorRef, subido.estado]).toEqual(["invitado", A.id, "vinculado"])

  const replay = await adjunto(id, [A.cookie], clave)
  expect(replay.status).toBe(200)
  expect((await cuerpo(replay)).mensaje.id).toBe(mensaje.id)
  expect(await db.notificacion.count({ where: { userId: negocioId, pedidoId: id, sourceClienteId: null } })).toBe(1)

  const adjuntoId = mensaje.adjunto.id as string
  const descarga = await descargarAdjunto(request(ruta(id, `/adjuntos/${adjuntoId}`), [A.cookie]), { params: Promise.resolve({ id, adjuntoId }) })
  expect(descarga.status).toBe(200)
  expect(descarga.headers.get("Location")).toBeNull()
  expect(new Uint8Array(await descarga.arrayBuffer()).length).toBeGreaterThan(0)
  const ajena = await descargarAdjunto(request(ruta(id, `/adjuntos/${adjuntoId}`), [B.cookie]), { params: Promise.resolve({ id, adjuntoId }) })
  expect(ajena.status).toBe(404)
})

test("enmascarado y limpieza: el mensaje invitado sigue visible; el de una cuenta eliminada anterior a M82 se enmascara", async () => {
  const id = await pedido("recibido", { sesion: A })
  const invitado = (await cuerpo(await texto(id, [A.cookie], "Mensaje del invitado"))).mensaje.id as string
  // Fila como las de cuentas eliminadas antes de M82: comprador sin clienteId, sin autoría invitada y sin marca.
  const antiguo = await db.chatMensaje.create({ data: { pedidoId: id, remitente: "cliente", texto: "Texto de cuenta borrada", leido: true, fecha: new Date() } })

  const visibles = await cuerpo(await leer(id, [A.cookie]))
  const porId = Object.fromEntries(visibles.mensajes.map((m: { id: string; texto: string }) => [m.id, m.texto]))
  expect(porId[invitado]).toBe("Mensaje del invitado")
  expect(porId[antiguo.id]).toBe(DELETED_CLIENT_CHAT_MESSAGE_TEXT)

  await finalizarMensajesDeCuentasEliminadas()
  expect((await db.chatMensaje.findUniqueOrThrow({ where: { id: invitado } })).texto).toBe("Mensaje del invitado")
  expect((await db.chatMensaje.findUniqueOrThrow({ where: { id: antiguo.id } })).texto).toBe(DELETED_CLIENT_CHAT_MESSAGE_TEXT)

  // Marca explícita: también enmascara un mensaje con autoría invitada, y no se revierte.
  await db.chatMensaje.update({ where: { id: invitado }, data: { enmascaradoEn: new Date() } })
  const tras = await cuerpo(await leer(id, [A.cookie]))
  expect(tras.mensajes.find((m: { id: string }) => m.id === invitado).texto).toBe(DELETED_CLIENT_CHAT_MESSAGE_TEXT)
  await expect((async () => db.chatMensaje.update({ where: { id: invitado }, data: { enmascaradoEn: null } }))()).rejects.toThrow(/DELIGO_C3_ENMASCARADO_INMUTABLE/)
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
