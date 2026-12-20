/// <reference types="bun-types" />

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, hashSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { DEVICE_COOKIE_NAME } from "@/lib/device-identity"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import {
  bloquearSesionInvitadoParaCompra, INVITADO_COOKIE, purgarSesionesInvitadoVacias, renovarSesionInvitado,
  resolverAccesoPedidoInvitado, resolverSesionInvitado,
} from "@/lib/sesion-invitado"
import { LIMITE_SESIONES_DIA, LIMITE_SESIONES_MINUTO, reservarEmisionInvitado } from "@/lib/sesion-invitado-presupuesto"
import { createSuperadminSession, SUPERADMIN_SESSION_COOKIE_NAME } from "@/lib/superadmin-auth"
import { DELETE as cerrarSesion, GET as verSesion, PATCH as renovar, POST as iniciarSesion } from "@/app/api/invitado/sesion/route"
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

const presupuestoVacio = { minuto: new Date(0), emitidasMinuto: 0, dia: new Date(0), emitidasDia: 0 }

function reiniciarPresupuesto() {
  return db.presupuestoSesionInvitado.update({ where: { id: 1 }, data: presupuestoVacio })
}

async function leerEmision(response: Awaited<ReturnType<typeof iniciarSesion>>) {
  const issued = response.cookies.get(INVITADO_COOKIE)!
  const cookie = `${issued.name}=${issued.value}`
  const stored = await db.sesionInvitado.findUniqueOrThrow({ where: { tokenHash: hashSessionToken(issued.value) } })
  sesionesInvitado.push(stored.id)
  return { response, issued, cookie, id: stored.id }
}

async function emitir(options: Parameters<typeof request>[2] = {}) {
  const response = await iniciarSesion(request("/api/invitado/sesion", "POST", options))
  expect(response.status).toBe(204)
  return leerEmision(response)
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
  await reiniciarPresupuesto()
  await db.$disconnect()
})

beforeEach(async () => {
  await flag(true)
  await reiniciarPresupuesto()
})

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
  const fijacion = await iniciarSesion(reqSesion("POST", `${INVITADO_COOKIE}=${propuesta}`))
  expect(fijacion.status).toBe(409)
  expect(fijacion.headers.get("Set-Cookie")).toBeNull()
  const a = await emitir({ cookie: `${DEVICE_COOKIE_NAME}=${device}`, body: { token: propuesta } })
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
  // T7-F19-C6 (M84): la base rechaza la fila invitada de un pedido que ya tiene cuenta (sólo la vinculación la admite).
  await expect(conceder(registrado.id, a.id)).rejects.toThrow("DELIGO_C6_ALTA_CON_CUENTA")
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

test("sin cookie dos emisiones concurrentes son independientes y la guarda de compra rechaza el sujeto sobrescrito", async () => {
  expect((await verSesion(reqSesion("GET"))).status).toBe(401)
  const [resA, resB] = await Promise.all([iniciarSesion(reqSesion("POST")), iniciarSesion(reqSesion("POST"))])
  expect([resA.status, resB.status]).toEqual([204, 204])
  const [a, b] = await Promise.all([leerEmision(resA), leerEmision(resB)])
  expect(a.id).not.toBe(b.id)
  expect(await (await verSesion(reqSesion("GET", b.cookie))).json()).toEqual({ sesionId: b.id })
  const guarda = (cookie: string, id: string) => db.$transaction(tx => bloquearSesionInvitadoParaCompra(tx, reqSesion("POST", cookie), id))
  expect(await guarda(b.cookie, a.id)).toBeNull()
  expect(await guarda(a.cookie, a.id)).toEqual({ id: a.id })
  expect(await guarda("", a.id)).toBeNull()
})

test("el presupuesto PostgreSQL limita concurrentemente, no cobra validaciones ni reservas revertidas, y agota el límite diario", async () => {
  const ahora = Date.now()
  const minuto = new Date((Math.floor(ahora / 60_000) + 1) * 60_000)
  const dia = new Date((Math.floor(ahora / 86_400_000) + 1) * 86_400_000)
  await db.presupuestoSesionInvitado.update({
    where: { id: 1 }, data: { minuto, dia, emitidasMinuto: LIMITE_SESIONES_MINUTO - 1, emitidasDia: 0 },
  })
  await expect(db.$transaction(async tx => {
    expect((await reservarEmisionInvitado(tx)).ok).toBe(true)
    throw new Error("abortada")
  })).rejects.toThrow("abortada")
  const totalAntes = await db.sesionInvitado.count()
  const responses = await Promise.all(Array.from({ length: 4 }, () => iniciarSesion(reqSesion("POST"))))
  expect(responses.map(r => r.status).sort()).toEqual([204, 429, 429, 429])
  const a = await leerEmision(responses.find(r => r.status === 204)!)
  for (const r of responses.filter(r => r.status === 429)) {
    expect(r.headers.get("Set-Cookie")).toBeNull()
    expect(Number(r.headers.get("Retry-After"))).toBeGreaterThan(0)
  }
  expect(await db.sesionInvitado.count()).toBe(totalAntes + 1)
  expect((await iniciarSesion(reqSesion("POST", a.cookie))).status).toBe(204)
  const presupuesto = await db.presupuestoSesionInvitado.update({
    where: { id: 1 }, data: { emitidasDia: LIMITE_SESIONES_DIA, emitidasMinuto: 0 },
  })
  expect(presupuesto.emitidasDia).toBe(LIMITE_SESIONES_DIA)
  expect((await iniciarSesion(reqSesion("POST"))).status).toBe(429)
  expect((await db.presupuestoSesionInvitado.findUniqueOrThrow({ where: { id: 1 } })).emitidasMinuto).toBe(0)
})

test("purga sólo sesiones vacías vencidas y respeta bloqueos concurrentes", async () => {
  const [vacia, conPedido, fresca, retenida] = await Promise.all([emitir(), emitir(), emitir(), emitir()])
  const pedido = await crearPedido("purga")
  await conceder(pedido.id, conPedido.id)
  const ahora = new Date()
  await db.sesionInvitado.updateMany({
    where: { id: { in: [vacia.id, conPedido.id, retenida.id] } }, data: { expiraSinPedidosEn: ahora },
  })
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "sesiones_invitado" WHERE id = ${retenida.id} FOR UPDATE`
    expect(await purgarSesionesInvitadoVacias(db, ahora)).toBe(1)
  })
  expect(await purgarSesionesInvitadoVacias(db, ahora)).toBe(1)
  expect(await purgarSesionesInvitadoVacias(db, ahora)).toBe(0)
  expect(await resolverSesionInvitado(db, reqSesion("GET", fresca.cookie))).toEqual({ id: fresca.id })
  expect(await acceso(conPedido.cookie, pedido.id)).toEqual({ pedidoId: pedido.id, sesionId: conPedido.id })
})

test("renueva con compras OFF y confirma el mismo sujeto, tolera respuesta perdida y bloquea tokens obsoletos", async () => {
  const a = await emitir()
  const pedido = await crearPedido("renueva")
  await conceder(pedido.id, a.id)
  const ahora = new Date()
  const antigua = new Date(ahora.getTime() - 360 * 86_400_000)
  await db.sesionInvitado.update({ where: { id: a.id }, data: { creadaEn: antigua, expiraSinPedidosEn: antigua } })
  await flag(false)

  const perdida = await renovarSesionInvitado(db, reqSesion("PATCH", a.cookie), new Date(ahora.getTime() - 61_000))
  expect(perdida.kind).toBe("emitida")
  expect(await acceso(a.cookie, pedido.id)).not.toBeNull()
  const responses = await Promise.all([renovar(reqSesion("PATCH", a.cookie)), renovar(reqSesion("PATCH", a.cookie))])
  expect(responses.map(r => r.status).sort()).toEqual([204, 409])
  const emitida = responses.find(r => r.status === 204)!.cookies.get(INVITADO_COOKIE)!
  const nueva = `${emitida.name}=${emitida.value}`
  expect(nueva).not.toBe(a.cookie)
  expect(await acceso(a.cookie, pedido.id)).not.toBeNull()
  expect(await acceso(nueva, pedido.id)).toEqual({ pedidoId: pedido.id, sesionId: a.id })
  if (perdida.kind === "emitida") expect(await acceso(`${INVITADO_COOKIE}=${perdida.token}`, pedido.id)).toBeNull()
  const guarda = () => db.$transaction(tx => bloquearSesionInvitadoParaCompra(tx, reqSesion("POST", nueva), a.id))
  expect(await guarda()).toBeNull()
  const confirmada = await renovar(reqSesion("PATCH", nueva))
  expect(confirmada.status).toBe(204)
  expect(confirmada.headers.get("Set-Cookie")).toBeNull()
  expect(await guarda()).toEqual({ id: a.id })
  expect(await acceso(a.cookie, pedido.id)).toBeNull()
  expect((await iniciarSesion(reqSesion("POST", a.cookie))).status).toBe(409)
  expect((await iniciarSesion(reqSesion("POST"))).status).toBe(403)
  expect((await cerrarSesion(reqSesion("DELETE", nueva))).status).toBe(204)
  expect((await renovar(reqSesion("PATCH", nueva))).status).toBe(401)
})

test("una sesión vacía vencida no se renueva ni puede reabrirse con su cookie", async () => {
  const a = await emitir()
  const fecha = new Date(Date.now() - 365 * 86_400_000)
  await db.sesionInvitado.update({ where: { id: a.id }, data: { creadaEn: fecha, expiraSinPedidosEn: fecha } })
  expect((await renovar(reqSesion("PATCH", a.cookie))).status).toBe(401)
  const stale = await iniciarSesion(reqSesion("POST", a.cookie))
  expect(stale.status).toBe(409)
  expect(stale.headers.get("Set-Cookie")).toBeNull()
})

test("tras el proxy el Origin configurado requiere Fetch Metadata de mismo origen", async () => {
  const original = process.env.ALLOWED_ORIGINS
  process.env.ALLOWED_ORIGINS = origen
  const interna = "http://servicio-interno.test/api/invitado/sesion"
  const viaProxy = (origin: string, site?: string) => {
    const headers = new Headers({ Origin: origin, "X-Forwarded-Host": "deligo.test", "X-Forwarded-Proto": "https" })
    if (site) headers.set("Sec-Fetch-Site", site)
    return iniciarSesion(new NextRequest(interna, { method: "POST", headers }))
  }
  try {
    for (const site of [undefined, "same-site", "cross-site"]) expect((await viaProxy(origen, site)).status).toBe(403)
    expect((await viaProxy("https://ajeno.test", "same-origin")).status).toBe(403)
    const apta = await viaProxy(origen, "same-origin")
    expect(apta.status).toBe(204)
    await leerEmision(apta)
  } finally {
    if (original === undefined) delete process.env.ALLOWED_ORIGINS
    else process.env.ALLOWED_ORIGINS = original
  }
})
