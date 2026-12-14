/// <reference types="bun-types" />

// T7-F19-C3-B: cancelar y confirmar la recepción como invitado, con los núcleos compartidos con la cuenta,
// sobre PostgreSQL efímero. Compras invitadas OFF en todo el archivo (D7): los pedidos existentes se gestionan
// igual. Incluye el entrelazado confirmación ↔ ubicación del repartidor (F-C3-01) con dos conexiones reales.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { crearSesionInvitado, INVITADO_COOKIE } from "@/lib/sesion-invitado"
import { POST as cancelarRuta } from "@/app/api/invitado/pedidos/[id]/cancelar/route"
import { POST as confirmarRuta } from "@/app/api/invitado/pedidos/[id]/confirmar/route"
import { PUT as accionCuenta } from "@/app/api/cliente/pedidos/[id]/route"

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C3-B requiere una base efímera PostgreSQL en loopback.")
}

const origen = "https://deligo.test"
const prefijo = `test-f19c3b-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const negocioSinCancelar = `${prefijo}-negocio-0`
const clienteId = `${prefijo}-cliente`
const sesiones: string[] = []
let flagOriginal: boolean | null = null
let cuenta: string

type Invitado = { id: string; cookie: string }
let A: Invitado
let B: Invitado

function request(path: string, cookies: string[] = [], init: { method?: string; body?: unknown; origin?: string | null } = {}) {
  const headers = new Headers()
  if (init.origin !== null) headers.set("Origin", init.origin ?? origen)
  if (init.body !== undefined) headers.set("Content-Type", "application/json")
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  return new NextRequest(origen + path, {
    method: init.method ?? "POST", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
}
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const cancelar = (id: string, cookies: string[], origin?: string | null) =>
  cancelarRuta(request(`/api/invitado/pedidos/${id}/cancelar`, cookies, { origin }), params(id))
const confirmar = (id: string, cookies: string[], origin?: string | null) =>
  confirmarRuta(request(`/api/invitado/pedidos/${id}/confirmar`, cookies, { origin }), params(id))
const cuentaAccion = (id: string, action: string) =>
  accionCuenta(request(`/api/cliente/pedidos/${id}`, [cuenta], { method: "PUT", body: { action } }), params(id))
const cuerpo = async (response: Response) => JSON.parse(await response.text())

async function nuevaSesion(): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date())
  sesiones.push(id)
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}

async function pedido(estado: string, opciones: { sesion?: Invitado; negocio?: string; extra?: Record<string, unknown> } = {}) {
  const id = `${prefijo}-${randomUUID()}`
  await db.pedido.create({ data: { id, negocioId: opciones.negocio ?? negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C3-B",
    clienteNombre: "Alias C3-B", total: 110, totalProductos: 100, tarifaServicio: 10, metodoEntrega: "domicilio",
    direccion: "Calle 1", estado, ...opciones.extra } })
  if (opciones.sesion) {
    await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: opciones.sesion.id, accesos: { create: { sesionId: opciones.sesion.id } } } })
  }
  return id
}

const deuda = async () => (await db.negocio.findUniqueOrThrow({ where: { id: negocioId }, select: { deudaTarifa: true } })).deudaTarifa
const estado = async (id: string) => db.pedido.findUniqueOrThrow({ where: { id },
  select: { estado: true, canceladoPor: true, clienteConfirmaRecibido: true, deudaAcumulada: true, repartidorLat: true } })

function sinCache(response: Response) {
  expect(response.headers.get("Cache-Control")).toBe("private, no-store")
}

async function noDisponible(response: Response) {
  expect(response.status).toBe(404)
  sinCache(response)
  expect(await cuerpo(response)).toEqual({ code: "PEDIDO_NO_DISPONIBLE" })
}

beforeAll(async () => {
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY, pedidosInvitadosHabilitados: false }, update: { pedidosInvitadosHabilitados: false } })
  for (const [id, toleranciaCancelacion] of [[negocioId, 5], [negocioSinCancelar, 0]] as const) {
    await db.negocio.create({ data: { id, slug: id, nombre: id, usuario: id, email: `${id}@example.test`, password: "fixture",
      lat: -34.7, lng: -58.7, aprobado: true, toleranciaCancelacion, deudaTarifa: 0, limiteDeuda: 10000 } })
  }
  await db.cliente.create({ data: { id: clienteId, nombre: clienteId, email: `${clienteId}@example.test` } })
  cuenta = `${SESSION_COOKIE_NAME}=${await createSession(clienteId, "cliente")}`
  A = await nuevaSesion()
  B = await nuevaSesion()
})

afterAll(async () => {
  await db.notificacion.deleteMany({ where: { userId: { in: [negocioId, negocioSinCancelar] } } })
  await db.pedido.deleteMany({ where: { negocioId: { in: [negocioId, negocioSinCancelar] } } })
  await db.sesionInvitado.deleteMany({ where: { id: { in: sesiones } } })
  await db.sesion.deleteMany({ where: { userId: clienteId } })
  await db.cliente.deleteMany({ where: { id: clienteId } })
  await db.negocio.deleteMany({ where: { id: { in: [negocioId, negocioSinCancelar] } } })
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: flagOriginal } })
  await db.$disconnect()
})

beforeEach(async () => {
  await db.negocio.update({ where: { id: negocioId }, data: { deudaTarifa: 0 } })
})

test("cancelar con compras OFF: cancela una vez, avisa al negocio sin cuenta de origen y la repetición es 409", async () => {
  const id = await pedido("recibido", { sesion: A })
  const respuesta = await cancelar(id, [A.cookie])
  expect(respuesta.status).toBe(200)
  sinCache(respuesta)
  expect(await cuerpo(respuesta)).toMatchObject({ ok: true, pedido: { id, estado: "cancelado" } })
  expect(await estado(id)).toMatchObject({ estado: "cancelado", canceladoPor: "cliente" })
  const avisos = await db.notificacion.findMany({ where: { userId: negocioId, pedidoId: id } })
  expect(avisos).toHaveLength(1)
  expect(avisos[0].sourceClienteId).toBeNull()
  expect(avisos[0].cuerpo).toContain("Alias C3-B")

  const repetida = await cancelar(id, [A.cookie])
  expect(repetida.status).toBe(409)
  expect(await cuerpo(repetida)).toEqual({ error: "Este pedido ya no se puede cancelar" })
  expect(await db.notificacion.count({ where: { userId: negocioId, pedidoId: id } })).toBe(1)
})

test("cancelar respeta la tolerancia del negocio evaluada en la transacción, con los mensajes de la cuenta", async () => {
  const viejo = await pedido("recibido", { sesion: A, extra: { fecha: new Date(Date.now() - 6 * 60_000) } })
  const fuera = await cancelar(viejo, [A.cookie])
  expect(fuera.status).toBe(409)
  expect(await cuerpo(fuera)).toEqual({ error: "El tiempo de cancelación de 5 min ya pasó" })

  const sinCancelacion = await pedido("recibido", { sesion: A, negocio: negocioSinCancelar })
  const cero = await cancelar(sinCancelacion, [A.cookie])
  expect(cero.status).toBe(409)
  expect(await cuerpo(cero)).toEqual({ error: "Este negocio no permite cancelaciones" })

  const tarde = await pedido("preparando", { sesion: A })
  const conflicto = await cancelar(tarde, [A.cookie])
  expect(conflicto.status).toBe(409)
  expect(await cuerpo(conflicto)).toEqual({ error: "Este pedido ya no se puede cancelar" })
  for (const id of [viejo, sinCancelacion, tarde]) expect((await estado(id)).estado).not.toBe("cancelado")
})

test("404 uniforme: otro invitado, sin cookie, sólo la cuenta, permiso revocado, sesión cerrada y pedido de cuenta", async () => {
  const id = await pedido("recibido", { sesion: A })
  await noDisponible(await cancelar(id, [B.cookie]))
  await noDisponible(await confirmar(id, [B.cookie]))
  await noDisponible(await cancelar(id, []))
  await noDisponible(await cancelar(id, [cuenta]))
  await noDisponible(await cancelar(`${id}/../x`, [A.cookie]))

  const revocado = await pedido("recibido", { sesion: A })
  await db.accesoPedidoInvitado.update({ where: { pedidoId_sesionId: { pedidoId: revocado, sesionId: A.id } }, data: { revocadoEn: new Date() } })
  await noDisponible(await cancelar(revocado, [A.cookie]))

  const cerrada = await nuevaSesion()
  const deCerrada = await pedido("en_camino", { sesion: cerrada })
  await db.sesionInvitado.update({ where: { id: cerrada.id }, data: { revocadaEn: new Date() } })
  await noDisponible(await confirmar(deCerrada, [cerrada.cookie]))

  const deCuenta = await pedido("recibido", { extra: { clienteId } })
  await noDisponible(await cancelar(deCuenta, [A.cookie, cuenta]))

  for (const x of [id, revocado]) expect((await estado(x)).estado).toBe("recibido")
  expect((await estado(deCerrada)).clienteConfirmaRecibido).toBe(false)
  expect((await estado(deCuenta)).estado).toBe("recibido")
})

test("fuera de la ventana de acceso (cerrado hace más de 30 días) → 404", async () => {
  const antiguo = await pedido("entregado", { sesion: A, extra: { entregadoFecha: new Date(Date.now() - 31 * 86_400_000) } })
  await noDisponible(await confirmar(antiguo, [A.cookie]))
})

test("otro origen → 403, sin efectos", async () => {
  const id = await pedido("recibido", { sesion: A })
  expect((await cancelar(id, [A.cookie], "https://evil.test")).status).toBe(403)
  expect((await cancelar(id, [A.cookie], null)).status).toBe(403)
  expect((await confirmar(id, [A.cookie], "https://evil.test")).status).toBe(403)
  expect((await estado(id)).estado).toBe("recibido")
})

test("confirmar: deuda una sola vez, repetición idempotente y estado no confirmable 409", async () => {
  const id = await pedido("en_camino", { sesion: A })
  const respuesta = await confirmar(id, [A.cookie])
  expect(respuesta.status).toBe(200)
  sinCache(respuesta)
  const datos = await cuerpo(respuesta)
  expect(datos).toMatchObject({ ok: true, pedido: { id, clienteConfirmaRecibido: true } })
  expect(JSON.stringify(datos)).not.toMatch(/tarifa|deuda|negocioId/i)
  expect(await deuda()).toBe(10)
  expect(await estado(id)).toMatchObject({ clienteConfirmaRecibido: true, deudaAcumulada: true })
  const aviso = await db.notificacion.findFirstOrThrow({ where: { userId: negocioId, pedidoId: id } })
  expect(aviso.sourceClienteId).toBeNull()

  const repetida = await confirmar(id, [A.cookie])
  expect(repetida.status).toBe(200)
  expect(await deuda()).toBe(10)
  expect(await db.notificacion.count({ where: { userId: negocioId, pedidoId: id } })).toBe(1)

  const temprano = await pedido("preparando", { sesion: A })
  const invalido = await confirmar(temprano, [A.cookie])
  expect(invalido.status).toBe(409)
  expect(await cuerpo(invalido)).toEqual({ error: "Este pedido no se puede confirmar todavía" })
  expect(await deuda()).toBe(10)
})

test("confirmaciones concurrentes del mismo pedido: una sola deuda", async () => {
  const id = await pedido("listo_para_retirar", { sesion: A, extra: { metodoEntrega: "retiro", direccion: null } })
  const respuestas = await Promise.all(Array.from({ length: 4 }, () => confirmar(id, [A.cookie])))
  expect(respuestas.map((r) => r.status)).toEqual([200, 200, 200, 200])
  expect(await deuda()).toBe(10)
})

test("sin cupo de deuda: 409 y rollback completo de la confirmación", async () => {
  await db.negocio.update({ where: { id: negocioId }, data: { deudaTarifa: 9995 } })
  const id = await pedido("en_camino", { sesion: A })
  const respuesta = await confirmar(id, [A.cookie])
  expect(respuesta.status).toBe(409)
  expect(await cuerpo(respuesta)).toEqual({ error: "No se pudo confirmar la recepción de este pedido en este momento." })
  expect(await estado(id)).toMatchObject({ clienteConfirmaRecibido: false, deudaAcumulada: false })
  expect(await deuda()).toBe(9995)
})

test("la cuenta conserva su contrato con el núcleo compartido", async () => {
  const propio = await pedido("aceptado", { extra: { clienteId } })
  const ok = await cuentaAccion(propio, "cancelar")
  expect(ok.status).toBe(200)
  expect(await cuerpo(ok)).toMatchObject({ ok: true, pedido: { id: propio, estado: "cancelado", canceladoPor: "cliente" } })
  const repetida = await cuentaAccion(propio, "cancelar")
  expect(repetida.status).toBe(400)
  expect(await cuerpo(repetida)).toEqual({ error: "Este pedido ya no se puede cancelar" })

  const viejo = await pedido("recibido", { extra: { clienteId, fecha: new Date(Date.now() - 6 * 60_000) } })
  const fuera = await cuentaAccion(viejo, "cancelar")
  expect(fuera.status).toBe(400)
  expect(await cuerpo(fuera)).toEqual({ error: "El tiempo de cancelación de 5 min ya pasó" })

  const enCamino = await pedido("en_camino", { extra: { clienteId } })
  expect((await cuentaAccion(enCamino, "confirmar")).status).toBe(200)
  expect((await cuentaAccion(enCamino, "confirmar")).status).toBe(200)
  expect(await deuda()).toBe(10)

  const deInvitado = await pedido("recibido", { sesion: A })
  expect((await cuentaAccion(deInvitado, "cancelar")).status).toBe(404)
  expect((await estado(deInvitado)).estado).toBe("recibido")
})

test("F-C3-01: confirmación entrelazada con la ubicación del repartidor (negocio → pedido) termina sin 500 y con deuda una vez", async () => {
  const id = await pedido("en_camino", { sesion: A })
  let liberar!: () => void
  const barrera = new Promise<void>((resolve) => { liberar = resolve })
  let tomado!: () => void
  const negocioTomado = new Promise<void>((resolve) => { tomado = resolve })

  // Misma secuencia de bloqueos que la ubicación del repartidor: negocio FOR SHARE y después la fila del pedido.
  const ubicacion = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "negocios" WHERE id = ${negocioId} FOR SHARE`
    tomado()
    await barrera
    await tx.$executeRaw`UPDATE "pedidos" SET "repartidorLat" = ${-34.6} WHERE id = ${id} AND estado = 'en_camino'`
  }, { maxWait: 10_000, timeout: 30_000 }).then(() => "aplicada" as const, (error: unknown) => {
    if (/40P01|deadlock|P2034/i.test(String((error as { code?: string })?.code ?? "") + String((error as Error)?.message ?? ""))) return "abortada" as const
    throw error
  })

  await negocioTomado
  const confirmacion = confirmar(id, [A.cookie])
  // La confirmación ya tiene el pedido y espera el negocio: recién entonces la ubicación pide el pedido.
  for (let i = 0; i < 200; i++) {
    const [fila] = await db.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
    if (Number(fila.n) >= 1) break
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  liberar()

  const [respuesta, resultadoUbicacion] = await Promise.all([confirmacion, ubicacion])
  expect(respuesta.status).toBe(200)
  expect(["aplicada", "abortada"]).toContain(resultadoUbicacion)
  const final = await estado(id)
  expect(final).toMatchObject({ clienteConfirmaRecibido: true, deudaAcumulada: true })
  // Atomicidad de la ubicación: o se aplicó entera o no dejó nada.
  expect(final.repartidorLat).toBe(resultadoUbicacion === "aplicada" ? -34.6 : null)
  expect(await deuda()).toBe(10)
})
