/// <reference types="bun-types" />

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, hashSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { DEVICE_COOKIE_NAME } from "@/lib/device-identity"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { INVITADO_COOKIE, resolverAccesoPedidoInvitado, resolverSesionInvitado } from "@/lib/sesion-invitado"
import { createSuperadminSession, SUPERADMIN_SESSION_COOKIE_NAME } from "@/lib/superadmin-auth"
import { DELETE as cerrarSesion, POST as iniciarSesion } from "@/app/api/invitado/sesion/route"
import { GET as verConfig, PATCH as cambiarConfig } from "@/app/api/superadmin/pedidos-invitados/route"

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-A requiere una base efímera PostgreSQL en loopback.")
}

const origen = "https://deligo.test"
const prefijo = `test-f19-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const clienteId = `${prefijo}-cliente`
const adminId = `${prefijo}-admin`
const sesionesInvitado: string[] = []
let flagOriginal: boolean | null = null
let adminCookie: string
let clienteCookie: string

function request(path: string, method: string, options: { cookie?: string; origin?: string | null; site?: string; body?: object } = {}) {
  const headers = new Headers()
  if (options.origin !== null) headers.set("Origin", options.origin ?? origen)
  if (options.cookie) headers.set("Cookie", options.cookie)
  if (options.site) headers.set("Sec-Fetch-Site", options.site)
  if (options.body) headers.set("Content-Type", "application/json")
  return new NextRequest(origen + path, { method, headers, body: options.body ? JSON.stringify(options.body) : undefined })
}

function reqSesion(method: string, cookie?: string) {
  return request("/api/invitado/sesion", method, { cookie })
}

function reqConfig(method: string, cookie?: string, body?: object) {
  return request("/api/superadmin/pedidos-invitados", method, { cookie, body })
}

async function flag(habilitados: boolean) {
  await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: habilitados } })
}

async function emitir(options: Parameters<typeof request>[2] = {}) {
  const response = await iniciarSesion(request("/api/invitado/sesion", "POST", options))
  expect(response.status).toBe(204)
  const issued = response.cookies.get(INVITADO_COOKIE)!
  const cookie = `${issued.name}=${issued.value}`
  const stored = await db.sesionInvitado.findUniqueOrThrow({ where: { tokenHash: hashSessionToken(issued.value) } })
  sesionesInvitado.push(stored.id)
  return { response, issued, cookie, id: stored.id }
}

async function crearPedido(suffix: string, extra: { metodoEntrega?: string; clienteId?: string; estado?: string; entregadoFecha?: Date } = {}) {
  return db.pedido.create({
    data: { id: `${prefijo}-${suffix}`, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture F19",
      clienteNombre: "Alias de prueba", total: 100, totalProductos: 100, ...extra },
  })
}

async function conceder(pedidoId: string, sesionId: string) {
  await db.pedidoInvitado.create({ data: { pedidoId, sesionOrigenId: sesionId, accesos: { create: { sesionId } } } })
}

function acceso(cookie: string, pedidoId: string, ahora?: Date) {
  return resolverAccesoPedidoInvitado(db, reqSesion("GET", cookie), pedidoId, ahora)
}

beforeAll(async () => {
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY }, update: { pedidosInvitadosHabilitados: false } })
  await db.negocio.create({ data: { id: negocioId, slug: prefijo, nombre: prefijo, usuario: prefijo,
    email: `${prefijo}@example.test`, password: "fixture" } })
  await db.cliente.create({ data: { id: clienteId, nombre: prefijo, email: `${prefijo}-cliente@example.test` } })
  await db.superAdmin.create({ data: { id: adminId, googleSub: prefijo } })
  adminCookie = `${SUPERADMIN_SESSION_COOKIE_NAME}=${await createSuperadminSession(adminId)}`
  clienteCookie = `${SESSION_COOKIE_NAME}=${await createSession(clienteId, "cliente")}`
})

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { userId: adminId, userType: "superadmin" } })
  await db.pedido.deleteMany({ where: { negocioId } })
  await db.sesionInvitado.deleteMany({ where: { id: { in: sesionesInvitado } } })
  await db.sesion.deleteMany({ where: { userId: { in: [adminId, clienteId] } } })
  await db.superAdmin.deleteMany({ where: { id: adminId } })
  await db.cliente.deleteMany({ where: { id: clienteId } })
  await db.negocio.deleteMany({ where: { id: negocioId } })
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await flag(flagOriginal)
  await db.$disconnect()
})

beforeEach(() => flag(true))

test("el esquema deja OFF las compras de invitado y el arranque deshabilitado no crea sesión", async () => {
  await flag(false)
  const cfg = await db.configPlataforma.create({ data: { clave: prefijo } })
  try { expect(cfg.pedidosInvitadosHabilitados).toBe(false) } finally { await db.configPlataforma.delete({ where: { id: cfg.id } }) }
  const antes = await db.sesionInvitado.count()
  const response = await iniciarSesion(reqSesion("POST", clienteCookie))
  expect(response.status).toBe(403)
  expect(response.headers.get("Set-Cookie")).toBeNull()
  expect(await db.sesionInvitado.count()).toBe(antes)
})

test("emite credenciales independientes, ignora tokens de fijación y conserva la cookie de dispositivo separada", async () => {
  const propuesta = "a".repeat(43)
  const device = "b".repeat(43)
  const a = await emitir({ cookie: `${INVITADO_COOKIE}=${propuesta}; ${DEVICE_COOKIE_NAME}=${device}`, body: { token: propuesta } })
  const b = await emitir()
  expect(a.issued.value).not.toBe(propuesta)
  expect(b.issued.value).not.toBe(a.issued.value)
  expect(a.issued).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 365 * 86_400 })
  expect(a.issued.domain).toBeUndefined()
  expect(a.response.cookies.get(DEVICE_COOKIE_NAME)).toBeUndefined()
  const emitidaDispositivo = b.response.cookies.get(DEVICE_COOKIE_NAME)
  expect(emitidaDispositivo?.value).toHaveLength(43)
  expect(emitidaDispositivo?.value).not.toBe(b.issued.value)
  expect(a.response.headers.get("Cache-Control")).toBe("private, no-store")
  expect(await db.sesionInvitado.findUnique({ where: { tokenHash: hashSessionToken(propuesta) } })).toBeNull()
  expect(await resolverSesionInvitado(db, reqSesion("GET", a.cookie))).toEqual({ id: a.id })
  expect(await resolverSesionInvitado(db, reqSesion("GET", `${a.cookie}z`))).toBeNull()
  expect((await iniciarSesion(reqSesion("POST", a.cookie))).headers.get("Set-Cookie")).toBeNull()
})

test("CSRF de emisión y revocación se rechaza antes de cualquier cambio", async () => {
  const a = await emitir()
  const count = await db.sesionInvitado.count()
  for (const origin of [null, "https://otro.test", "null"]) {
    expect((await iniciarSesion(request("/api/invitado/sesion", "POST", { origin }))).status).toBe(403)
    expect((await cerrarSesion(request("/api/invitado/sesion", "DELETE", { cookie: a.cookie, origin }))).status).toBe(403)
  }
  expect((await cerrarSesion(request("/api/invitado/sesion", "DELETE", { cookie: a.cookie, site: "cross-site" }))).status).toBe(403)
  expect(await db.sesionInvitado.count()).toBe(count)
  expect(await resolverSesionInvitado(db, reqSesion("GET", a.cookie))).toEqual({ id: a.id })
})

test("un permiso explícito sólo abre el pedido propio, sin inferir acceso desde cliente nulo, dispositivo ni mesa", async () => {
  const a = await emitir()
  const b = await emitir()
  const propio = await crearPedido("propio")
  const ajeno = await crearPedido("ajeno")
  const historicoSinCuenta = await crearPedido("anonimizado")
  const mesa = await crearPedido("mesa", { metodoEntrega: "mesa" })
  const registrado = await crearPedido("registrado", { clienteId })
  await conceder(propio.id, a.id)
  await conceder(ajeno.id, b.id)
  // Defensa en profundidad ante asociaciones inconsistentes.
  await conceder(mesa.id, a.id)
  await conceder(registrado.id, a.id)
  expect(await acceso(a.cookie, propio.id)).toEqual({ pedidoId: propio.id, sesionId: a.id })
  for (const pedido of [ajeno, historicoSinCuenta, mesa, registrado]) expect(await acceso(a.cookie, pedido.id)).toBeNull()
  expect(await acceso(clienteCookie, propio.id)).toBeNull()
  expect(await acceso(`deligo_mesa_occupancy=${a.issued.value}; ${DEVICE_COOKIE_NAME}=${a.issued.value}`, propio.id)).toBeNull()
  expect(await acceso(b.cookie, propio.id)).toBeNull()
  await db.accesoPedidoInvitado.update({ where: { pedidoId_sesionId: { pedidoId: propio.id, sesionId: a.id } }, data: { revocadoEn: new Date() } })
  expect(await acceso(a.cookie, propio.id)).toBeNull()
})

test("expira la sesión vacía y el acceso finalizado, y la revocación invalida el token", async () => {
  const a = await emitir()
  const activo = await crearPedido("activo")
  const ahora = new Date()
  await db.sesionInvitado.update({ where: { id: a.id }, data: { expiraSinPedidosEn: ahora } })
  expect(await resolverSesionInvitado(db, reqSesion("GET", a.cookie), ahora)).toBeNull()
  await conceder(activo.id, a.id)
  expect(await resolverSesionInvitado(db, reqSesion("GET", a.cookie), ahora)).toEqual({ id: a.id })
  const finalizadoEn = new Date(ahora.getTime() - 30 * 86_400_000)
  await db.pedido.update({ where: { id: activo.id }, data: { estado: "entregado", entregadoFecha: finalizadoEn } })
  expect(await acceso(a.cookie, activo.id, new Date(ahora.getTime() - 1))).not.toBeNull()
  expect(await acceso(a.cookie, activo.id, ahora)).toBeNull()
  await db.pedido.update({ where: { id: activo.id }, data: { estado: "cancelado", canceladoFecha: ahora } })
  expect(await acceso(a.cookie, activo.id, ahora)).not.toBeNull()
  const response = await cerrarSesion(reqSesion("DELETE", a.cookie))
  expect(response.status).toBe(204)
  expect(response.cookies.get(INVITADO_COOKIE)?.maxAge).toBe(0)
  expect(await acceso(a.cookie, activo.id)).toBeNull()
  expect(await resolverSesionInvitado(db, reqSesion("GET", a.cookie))).toBeNull()
})

test("la base admite un solo acceso activo y eliminar una sesión no borra el pedido", async () => {
  const a = await emitir()
  const b = await emitir()
  const pedido = await crearPedido("permiso-unico")
  await conceder(pedido.id, a.id)
  const segundoPermiso = db.accesoPedidoInvitado.create({ data: { pedidoId: pedido.id, sesionId: b.id } })
  await expect(Promise.resolve(segundoPermiso)).rejects.toMatchObject({ code: "P2002" })
  await db.sesionInvitado.delete({ where: { id: a.id } })
  expect(await acceso(a.cookie, pedido.id)).toBeNull()
  expect(await db.pedidoInvitado.findUnique({ where: { pedidoId: pedido.id }, select: { sesionOrigenId: true } })).toEqual({ sesionOrigenId: a.id })
  expect(await db.pedido.count({ where: { id: pedido.id } })).toBe(1)
})

test("el cierre de compras es exclusivo de SuperAdmin, auditable y preserva permisos existentes", async () => {
  const a = await emitir()
  const activo = await crearPedido("flag")
  await conceder(activo.id, a.id)
  const cambio = { desde: true, hasta: false }
  expect((await cambiarConfig(reqConfig("PATCH", clienteCookie, cambio))).status).toBe(401)
  expect((await cambiarConfig(request("/api/superadmin/pedidos-invitados", "PATCH", { cookie: adminCookie, origin: null, body: cambio }))).status).toBe(403)
  const result = await Promise.all([cambiarConfig(reqConfig("PATCH", adminCookie, cambio)), cambiarConfig(reqConfig("PATCH", adminCookie, cambio))])
  expect(result.map((row) => row.status).sort()).toEqual([200, 409])
  expect(await (await verConfig(reqConfig("GET", adminCookie))).json()).toEqual({ habilitados: false })
  const audit = await db.auditLog.findMany({ where: { userId: adminId, accion: "platform.pedidos_invitados_habilitacion_cambiada" } })
  expect(audit).toHaveLength(1)
  expect(JSON.parse(audit[0].detalle)).toEqual(cambio)
  expect(audit[0].ip).toBe("")
  expect((await iniciarSesion(reqSesion("POST"))).status).toBe(403)
  expect((await iniciarSesion(reqSesion("POST", a.cookie))).status).toBe(204)
  expect(await acceso(a.cookie, activo.id)).toEqual({ pedidoId: activo.id, sesionId: a.id })
})
