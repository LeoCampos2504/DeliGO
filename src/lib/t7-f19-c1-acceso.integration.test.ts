/// <reference types="bun-types" />

// T7-F19-C1: autoridad común de acceso y lectura del lado comprador, sobre PostgreSQL efímero.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth"
import { filtroPedidosComprador } from "@/lib/acceso-comprador-pedido"
import { codificarCursorListado, decodificarCursorListado, PAGINA_PEDIDOS_INVITADO } from "@/lib/pedido-comprador-proyeccion"
import { leerListadoInvitado } from "@/lib/pedidos-invitado-listado"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { crearSesionInvitado, INVITADO_COOKIE, resolverAccesoPedidoInvitado, VENTANA_ACCESO_INVITADO_MS } from "@/lib/sesion-invitado"
import { GET as listarInvitado } from "@/app/api/invitado/pedidos/route"
import { GET as detalleInvitado } from "@/app/api/invitado/pedidos/[id]/route"
import { GET as trackingInvitado } from "@/app/api/invitado/pedidos/[id]/tracking/route"
import { GET as trackingCuenta } from "@/app/api/pedidos/[id]/tracking/route"
import { GET as listarCuenta } from "@/app/api/cliente/pedidos/route"

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C1 requiere una base efímera PostgreSQL en loopback.")
}

const origen = "https://deligo.test"
const prefijo = `test-f19c1-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const duenoId = `${prefijo}-dueno`
const ajenoId = `${prefijo}-ajeno`
const eliminadoId = `${prefijo}-eliminado`
const TELEFONO = "1155550000"
const NOTA = "nota-interna-del-pedido"
const HORA = 60 * 60 * 1000
const sesiones: string[] = []
let flagOriginal: boolean | null = null

type Invitado = { id: string; cookie: string }
let A: Invitado
let B: Invitado
let revocada: Invitado
let muchos: Invitado
let cuentaDueno: string
let cuentaAjena: string
const p: Record<string, string> = {}

function request(path: string, cookies: string[] = []) {
  const headers = new Headers({ Origin: origen })
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  return new NextRequest(origen + path, { method: "GET", headers })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const lista = (cookies: string[], query = "") => listarInvitado(request(`/api/invitado/pedidos${query}`, cookies))
const ACTIVOS_MUCHOS = 101
const detalle = (id: string, cookies: string[]) => detalleInvitado(request(`/api/invitado/pedidos/${id}`, cookies), params(id))
const tracking = (id: string, cookies: string[]) => trackingInvitado(request(`/api/invitado/pedidos/${id}/tracking`, cookies), params(id))

async function nuevaSesion(): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date())
  sesiones.push(id)
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}

async function pedido(clave: string, extra: Record<string, unknown> = {}, invitado?: { sesion: Invitado; revocado?: boolean }) {
  const id = `${prefijo}-${clave}`
  await db.pedido.create({
    data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C1", clienteNombre: `Alias ${clave}`,
      clienteTelefono: TELEFONO, notas: NOTA, total: 150, totalProductos: 120, precioDelivery: 20, tarifaServicio: 10,
      metodoEntrega: "domicilio", direccion: "Calle Falsa 123", lat: -34.61, lng: -58.41, ...extra,
      items: { create: [{ nombre: "Producto C1", precio: 60, cantidad: 2,
        agregados: JSON.stringify([{ id: "agregado-interno-c1", nombre: "Extra", precio: 5, tipo: "extra" }]) }] } },
  })
  if (invitado) {
    await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: invitado.sesion.id,
      accesos: { create: { sesionId: invitado.sesion.id, revocadoEn: invitado.revocado ? new Date() : null } } } })
  }
  p[clave] = id
  return id
}

async function flag(habilitados: boolean) {
  await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: habilitados } })
}

async function json(response: Response) {
  return JSON.parse(await response.text())
}

function sinCache(response: Response) {
  expect(response.headers.get("Cache-Control")).toBe("private, no-store")
  expect(response.headers.get("Set-Cookie")).toBeNull()
}

async function idsDeLista(cookies: string[]) {
  const response = await lista(cookies)
  sinCache(response)
  expect(response.status).toBe(200)
  const body = await json(response)
  return { activos: body.activos.map((x: { id: string }) => x.id), recientes: body.recientes.map((x: { id: string }) => x.id), body }
}

beforeAll(async () => {
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY }, update: { pedidosInvitadosHabilitados: true } })
  await db.negocio.create({ data: { id: negocioId, slug: prefijo, nombre: prefijo, usuario: prefijo,
    email: `${prefijo}@example.test`, password: "fixture", lat: -34.7, lng: -58.7, logoUrl: null, aprobado: true,
    seguimientoDeliveryActivo: true } })
  for (const id of [duenoId, ajenoId, eliminadoId]) {
    await db.cliente.create({ data: { id, nombre: id, email: `${id}@example.test` } })
  }
  cuentaDueno = `${SESSION_COOKIE_NAME}=${await createSession(duenoId, "cliente")}`
  cuentaAjena = `${SESSION_COOKIE_NAME}=${await createSession(ajenoId, "cliente")}`

  A = await nuevaSesion()
  B = await nuevaSesion()
  revocada = await nuevaSesion()
  muchos = await nuevaSesion()
  const ahora = Date.now()

  await pedido("a-activo", { metodoEntrega: "retiro", estado: "recibido", direccion: null, lat: null, lng: null }, { sesion: A })
  await pedido("a-listo", { metodoEntrega: "retiro", estado: "listo_para_retirar", direccion: null, lat: null, lng: null,
    negocioLat: -34.55, negocioLng: -58.55 }, { sesion: A })
  await pedido("a-camino", { estado: "en_camino", seguimientoDeliveryHabilitado: true, repartidorLat: -34.62, repartidorLng: -58.42,
    repartidorLastUpdate: new Date(ahora - 1000), locationRevision: 7 }, { sesion: A })
  await pedido("a-camino-sin-seg", { estado: "en_camino", seguimientoDeliveryHabilitado: false, repartidorLat: -34.62,
    repartidorLng: -58.42 }, { sesion: A })
  await pedido("a-entregado", { estado: "entregado", entregadoFecha: new Date(ahora - 29 * 24 * HORA) }, { sesion: A })
  await pedido("a-cancelado", { estado: "cancelado", canceladoFecha: new Date(ahora - HORA), canceladoPor: "vendedor",
    canceladoMotivo: "Sin stock" }, { sesion: A })
  await pedido("a-vencido", { estado: "entregado", entregadoFecha: new Date(ahora - VENTANA_ACCESO_INVITADO_MS - HORA) }, { sesion: A })
  await pedido("a-terminal-sin-fecha", { estado: "cancelado", canceladoFecha: null }, { sesion: A })
  await pedido("a-terminal-futuro", { estado: "entregado", entregadoFecha: new Date(ahora + 24 * HORA) }, { sesion: A })
  await pedido("a-permiso-revocado", { estado: "preparando" }, { sesion: A, revocado: true })
  await pedido("a-mesa", { metodoEntrega: "mesa", estado: "recibido", direccion: null, lat: null, lng: null }, { sesion: A })
  // Vinculado de verdad (C6/M84): la base ya no admite una fila invitada en un pedido con cuenta salvo por la
  // vinculación, que revoca el acceso invitado en la misma transacción (READ COMMITTED, orden de §2.4.4).
  const vinculado = await pedido("a-vinculado-cuenta", { estado: "preparando" }, { sesion: A })
  await db.$transaction(async (t) => {
    await t.$executeRaw`UPDATE "pedidos" SET "clienteId" = ${duenoId} WHERE "id" = ${vinculado} AND "clienteId" IS NULL`
    await t.$executeRaw`UPDATE "pedidos_invitado" SET "vinculadoClienteId" = ${duenoId}, "vinculadoEn" = clock_timestamp() WHERE "pedidoId" = ${vinculado}`
    await t.$executeRaw`UPDATE "accesos_pedido_invitado" SET "revocadoEn" = now(), "motivoRevocacion" = 'vinculacion'
      WHERE "pedidoId" = ${vinculado} AND "revocadoEn" IS NULL`
  }, { isolationLevel: "ReadCommitted" })
  await pedido("b-activo", { estado: "preparando" }, { sesion: B })
  await pedido("revocada-activo", { estado: "preparando" }, { sesion: revocada })
  await pedido("cuenta", { metodoEntrega: "retiro", estado: "recibido", clienteId: duenoId, direccion: null, lat: null, lng: null })
  await pedido("cuenta-camino", { estado: "en_camino", clienteId: duenoId, seguimientoDeliveryHabilitado: true,
    repartidorLat: -34.62, repartidorLng: -58.42 })
  await pedido("eliminada", { estado: "preparando", clienteId: eliminadoId })
  await pedido("interno", { metodoEntrega: "retiro", estado: "recibido", clienteNombre: "Venta interna" })
  await db.cliente.delete({ where: { id: eliminadoId } })
  await db.sesionInvitado.update({ where: { id: revocada.id }, data: { revocadaEn: new Date() } })

  // Paginación: PAGINA+1 cerrados y más de 100 activos de una misma sesión, con fechas repetidas
  // de a 7 para que el id tenga que desempatar.
  for (let i = 0; i < PAGINA_PEDIDOS_INVITADO + 1; i++) {
    await pedido(`m-cerrado-${String(i).padStart(2, "0")}`, { estado: "entregado", fecha: new Date(ahora - i * 60_000),
      entregadoFecha: new Date(ahora - HORA) }, { sesion: muchos })
  }
  const activos = Array.from({ length: ACTIVOS_MUCHOS }, (_, i) => `${prefijo}-m-activo-${String(i).padStart(3, "0")}`)
  await db.pedido.createMany({ data: activos.map((id, i) => ({ id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C1",
    clienteNombre: "Alias", total: 10, totalProductos: 10, estado: "recibido", fecha: new Date(ahora - Math.floor(i / 7) * 1000) })) })
  await db.pedidoInvitado.createMany({ data: activos.map((pedidoId) => ({ pedidoId, sesionOrigenId: muchos.id })) })
  await db.accesoPedidoInvitado.createMany({ data: activos.map((pedidoId) => ({ pedidoId, sesionId: muchos.id })) })
})

afterAll(async () => {
  await db.pedido.deleteMany({ where: { negocioId } })
  await db.sesionInvitado.deleteMany({ where: { id: { in: sesiones } } })
  await db.sesion.deleteMany({ where: { userId: { in: [duenoId, ajenoId, eliminadoId] } } })
  await db.cliente.deleteMany({ where: { id: { in: [duenoId, ajenoId, eliminadoId] } } })
  await db.negocio.deleteMany({ where: { id: negocioId } })
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await flag(flagOriginal)
  await db.$disconnect()
})

beforeEach(async () => {
  await flag(true)
})

test("el invitado A ve sólo sus pedidos legibles y B nunca ve los de A", async () => {
  const a = await idsDeLista([A.cookie])
  expect(a.activos.sort()).toEqual([p["a-activo"], p["a-listo"], p["a-camino"], p["a-camino-sin-seg"]].sort())
  expect(a.recientes.sort()).toEqual([p["a-entregado"], p["a-cancelado"]].sort())
  expect(a.body.siguienteActivos).toBeNull()
  expect(a.body.siguienteRecientes).toBeNull()
  const b = await idsDeLista([B.cookie])
  expect(b.activos).toEqual([p["b-activo"]])
  expect(b.recientes).toEqual([])
  for (const id of [p["a-activo"], p["a-entregado"]]) {
    expect((await detalle(id, [B.cookie])).status).toBe(404)
    expect((await tracking(id, [B.cookie])).status).toBe(404)
  }
})

test("con ambas cookies cada familia ve lo suyo: la cuenta no oculta pedidos invitados no vinculados", async () => {
  const ambas = [cuentaDueno, A.cookie]
  const invitado = await idsDeLista(ambas)
  expect(invitado.activos).toContain(p["a-activo"])
  expect(invitado.activos).not.toContain(p["cuenta"])
  expect(invitado.activos).not.toContain(p["a-vinculado-cuenta"])
  expect((await detalle(p["a-activo"], ambas)).status).toBe(200)
  expect((await detalle(p["cuenta"], ambas)).status).toBe(404)

  const cuenta = await listarCuenta(request("/api/cliente/pedidos", ambas))
  expect(cuenta.status).toBe(200)
  expect(cuenta.headers.get("Cache-Control")).toContain("no-store")
  const ids = (await json(cuenta)).pedidos.map((x: { id: string }) => x.id)
  expect(ids).toContain(p["cuenta"])
  expect(ids).toContain(p["a-vinculado-cuenta"])
  expect(ids).not.toContain(p["a-activo"])
})

test("la cuenta no accede por la ruta invitada y el permiso invitado no sirve en la ruta de cuenta", async () => {
  expect(await idsDeLista([cuentaDueno])).toMatchObject({ activos: [], recientes: [] })
  expect((await detalle(p["cuenta"], [cuentaDueno])).status).toBe(404)
  expect((await tracking(p["cuenta-camino"], [cuentaDueno])).status).toBe(404)
  expect((await filtroPedidosComprador(request("/x", [A.cookie]), "cuenta"))).toBeNull()
  expect(await filtroPedidosComprador(request("/x", [cuentaDueno]), "cuenta")).toEqual({ clienteId: duenoId })

  // Ruta histórica de cuenta: códigos y forma conservados.
  expect((await trackingCuenta(request("/t", []), params(p["cuenta-camino"]))).status).toBe(401)
  expect((await trackingCuenta(request("/t", [A.cookie]), params(p["a-camino"]))).status).toBe(401)
  expect((await trackingCuenta(request("/t", [cuentaAjena]), params(p["cuenta-camino"]))).status).toBe(404)
  expect((await trackingCuenta(request("/t", [cuentaDueno]), params(p["a-camino"]))).status).toBe(404)
  expect((await trackingCuenta(request("/t", [cuentaDueno]), params(`${prefijo}-inexistente`))).status).toBe(404)
  const propio = await trackingCuenta(request("/t", [cuentaDueno]), params(p["cuenta-camino"]))
  expect(propio.status).toBe(200)
  expect(await json(propio)).toMatchObject({ trackable: true, estado: "en_camino", repartidorLat: -34.62, version: 0 })
  const retiro = await trackingCuenta(request("/t", [cuentaDueno]), params(p["cuenta"]))
  expect(await json(retiro)).toEqual({ trackable: false })
  const listaCuenta = await listarCuenta(request("/api/cliente/pedidos", [cuentaAjena]))
  expect(listaCuenta.status).toBe(200)
  // T7-F19-C2 (correcciones): la respuesta informa además la identidad autenticada y si está limitada.
  expect(await json(listaCuenta)).toEqual({ ok: true, clienteId: ajenoId, pedidos: [], truncado: false })
  expect((await listarCuenta(request("/api/cliente/pedidos", [A.cookie]))).status).toBe(401)
})

test("respuesta uniforme para todo pedido no legible, con o sin cookie", async () => {
  const casos: Array<[string, string[]]> = [
    [p["b-activo"], [A.cookie]], [`${prefijo}-inexistente`, [A.cookie]], [p["a-vencido"], [A.cookie]],
    [p["a-terminal-sin-fecha"], [A.cookie]], [p["a-terminal-futuro"], [A.cookie]], [p["a-permiso-revocado"], [A.cookie]],
    [p["revocada-activo"], [revocada.cookie]], [p["a-mesa"], [A.cookie]], [p["cuenta"], [A.cookie]],
    [p["a-vinculado-cuenta"], [A.cookie]], [p["eliminada"], [A.cookie]], [p["interno"], [A.cookie]],
    ["../../etc", [A.cookie]], ["x".repeat(300), [A.cookie]], [p["a-activo"], []], [p["a-activo"], [`${INVITADO_COOKIE}=malformada`]],
  ]
  const firmas = new Set<string>()
  for (const [id, cookies] of casos) {
    for (const response of [await detalle(id, cookies), await tracking(id, cookies)]) {
      sinCache(response)
      firmas.add(JSON.stringify([response.status, await response.text(), [...response.headers.entries()].sort()]))
    }
  }
  expect(firmas.size).toBe(1)
  expect([...firmas][0]).toContain("PEDIDO_NO_DISPONIBLE")
  expect([...firmas][0]).toContain("404")
})

test("sesión revocada, permiso revocado, cuenta eliminada, mesa e internos no aparecen en el listado", async () => {
  expect(await idsDeLista([revocada.cookie])).toMatchObject({ activos: [], recientes: [] })
  const a = await idsDeLista([A.cookie])
  for (const clave of ["a-permiso-revocado", "a-mesa", "a-vinculado-cuenta", "a-vencido", "a-terminal-sin-fecha",
    "a-terminal-futuro", "eliminada", "interno", "cuenta"]) {
    expect([...a.activos, ...a.recientes]).not.toContain(p[clave])
  }
  const eliminada = await db.pedido.findUniqueOrThrow({ where: { id: p["eliminada"] }, select: { clienteId: true, pedidoInvitado: true } })
  expect(eliminada).toEqual({ clienteId: null, pedidoInvitado: null })
})

test("límite exacto de 30 días y fechas terminales inválidas con el mismo predicado de las rutas", async () => {
  const ahora = new Date("2026-12-09T12:00:00.000Z")
  const borde = new Date(ahora.getTime() - VENTANA_ACCESO_INVITADO_MS)
  const casos: Array<[string, Record<string, unknown>, boolean]> = [
    ["borde-exacto", { estado: "entregado", entregadoFecha: borde }, false],
    ["borde-mas-1ms", { estado: "entregado", entregadoFecha: new Date(borde.getTime() + 1) }, true],
    ["borde-cancelado", { estado: "cancelado", canceladoFecha: borde }, false],
    ["cierre-ahora", { estado: "cancelado", canceladoFecha: ahora }, true],
    ["cierre-futuro", { estado: "entregado", entregadoFecha: new Date(ahora.getTime() + 1) }, false],
    ["entregado-sin-fecha", { estado: "entregado", entregadoFecha: null }, false],
    ["fecha-cruzada", { estado: "entregado", entregadoFecha: null, canceladoFecha: new Date(ahora.getTime() - HORA) }, false],
  ]
  const sesion = await nuevaSesion()
  for (const [clave, extra] of casos) await pedido(`limite-${clave}`, extra, { sesion })
  const filtro = await filtroPedidosComprador(request("/x", [sesion.cookie]), "invitado", ahora)
  const visibles = (await db.pedido.findMany({ where: filtro!, select: { id: true } })).map((x) => x.id)
  for (const [clave, , esperado] of casos) expect([clave, visibles.includes(p[`limite-${clave}`])]).toEqual([clave, esperado])
})

test("compras de invitado OFF no cortan la lectura de pedidos existentes", async () => {
  await flag(false)
  expect((await idsDeLista([A.cookie])).activos).toContain(p["a-activo"])
  expect((await detalle(p["a-activo"], [A.cookie])).status).toBe(200)
  expect((await tracking(p["a-camino"], [A.cookie])).status).toBe(200)
})

// T7-F19-C2 (D-C2-6): el seguimiento geográfico del repartidor es exclusivo de cuentas registradas.
// La ruta invitada conserva la autorización de C1 (los 404 de las demás pruebas no cambian) y, para un
// pedido invitado autorizado, responde siempre el mismo cuerpo, aun con un pedido elegible con
// coordenadas reales del repartidor. El tracking de cuenta conserva coordenadas (prueba de la cuenta).
test("D-C2-6: tracking invitado constante, sin datos del repartidor, del destino ni del seguimiento del local", async () => {
  const casos = ["a-camino", "a-camino-sin-seg", "a-activo", "a-listo", "a-entregado", "a-cancelado"]
  const comprobar = async () => {
    for (const clave of casos) {
      const response = await tracking(p[clave], [A.cookie])
      sinCache(response)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('{"trackable":false}')
    }
  }
  await comprobar()
  await db.negocio.update({ where: { id: negocioId }, data: { seguimientoDeliveryActivo: false } })
  try {
    await comprobar()
  } finally {
    await db.negocio.update({ where: { id: negocioId }, data: { seguimientoDeliveryActivo: true } })
  }
  // El pedido sintético sigue siendo elegible y con posición: la cuenta equivalente sí la recibe.
  const fila = await db.pedido.findUniqueOrThrow({ where: { id: p["a-camino"] }, select: { repartidorLat: true, seguimientoDeliveryHabilitado: true } })
  expect(fila).toEqual({ repartidorLat: -34.62, seguimientoDeliveryHabilitado: true })
  expect(await json(await trackingCuenta(request("/t", [cuentaDueno]), params(p["cuenta-camino"])))).toMatchObject({ trackable: true })
})

test("proyección con lista explícita de campos: sin teléfono, notas, ids internos ni coordenadas del destino", async () => {
  const response = await detalle(p["a-camino"], [A.cookie])
  sinCache(response)
  const texto = await response.text()
  const body = JSON.parse(texto)
  expect(Object.keys(body).sort()).toEqual(["accesoHasta", "activo", "alias", "canceladoFecha", "canceladoMotivo", "canceladoPor",
    "clienteConfirmaRecibido", "codigo", "colorPrincipal", "direccion", "entregadoFecha", "estado", "fecha", "id", "items", "logoUrl",
    "metodoEntrega", "metodoPago", "negocioNombre", "negocioSlug", "precioDelivery", "referencia",
    "tarifaServicio", "toleranciaCancelacion", "total", "totalProductos", "ubicacionLocal", "ambito", "cambioSinRevisar",
    "chatNoLeidos"].sort())
  expect(body).toMatchObject({ id: p["a-camino"], codigo: p["a-camino"].slice(-6), alias: "Alias a-camino", total: 150,
    totalProductos: 120, precioDelivery: 20, tarifaServicio: 10, direccion: "Calle Falsa 123",
    ubicacionLocal: null, accesoHasta: null, cambioSinRevisar: true })
  expect(body.ambito).toMatch(/^[A-Za-z0-9_-]{16}$/)
  expect(body.items).toHaveLength(1)
  for (const prohibido of [TELEFONO, NOTA, negocioId, "-34.61", "-58.41", "-34.62", "repartidor", "clienteId", "idempotency"]) {
    expect(texto).not.toContain(prohibido)
  }
  const listo = await json(await detalle(p["a-listo"], [A.cookie]))
  // Ubicación vigente y pública del negocio (no el snapshot del pedido), sólo mientras es público.
  expect(listo).toMatchObject({ ubicacionLocal: { lat: -34.7, lng: -58.7 }, direccion: null, referencia: null })
  await db.negocio.update({ where: { id: negocioId }, data: { suspendido: true } })
  try {
    expect((await json(await detalle(p["a-listo"], [A.cookie]))).ubicacionLocal).toBeNull()
  } finally {
    await db.negocio.update({ where: { id: negocioId }, data: { suspendido: false } })
  }
  expect(body.items[0]).toEqual({ nombre: "Producto C1", varianteNombre: null, precio: 60, cantidad: 2,
    agregados: [{ nombre: "Extra", precio: 5 }], secciones: {}, ingredientesQuitados: [], talle: "", color: "" })
  expect(texto).not.toContain("agregado-interno-c1")
  const cancelado = await json(await detalle(p["a-cancelado"], [A.cookie]))
  expect(cancelado.canceladoMotivo).toBe("Sin stock")
  expect(typeof cancelado.accesoHasta).toBe("string")
  const listado = await lista([A.cookie])
  const textoLista = await listado.text()
  for (const prohibido of [TELEFONO, NOTA, negocioId, "Calle Falsa", "-34.61"]) expect(textoLista).not.toContain(prohibido)
})

async function recorrer(cookies: string[], seccion: "activos" | "recientes") {
  const ids: string[] = []
  const claves: Array<[string, string]> = []
  let cursor: string | null = null
  let paginas = 0
  do {
    const response = await lista(cookies, cursor === null ? "" : `?${seccion}=${cursor}`)
    sinCache(response)
    expect(response.status).toBe(200)
    const body = await json(response)
    const otra = seccion === "activos" ? "recientes" : "activos"
    if (cursor !== null) expect(body[otra]).toBeUndefined()
    const pagina = body[seccion] as Array<{ id: string; fecha: string }>
    expect(pagina.length).toBeLessThanOrEqual(PAGINA_PEDIDOS_INVITADO)
    for (const x of pagina) { ids.push(x.id); claves.push([x.fecha, x.id]) }
    cursor = body[seccion === "activos" ? "siguienteActivos" : "siguienteRecientes"]
    paginas++
  } while (cursor !== null && paginas < 50)
  return { ids, claves, paginas }
}

test("más de 100 activos: paginación acotada, orden estable con desempate y navegación completa", async () => {
  const activos = await recorrer([muchos.cookie], "activos")
  expect(activos.paginas).toBe(Math.ceil(ACTIVOS_MUCHOS / PAGINA_PEDIDOS_INVITADO))
  expect(new Set(activos.ids).size).toBe(ACTIVOS_MUCHOS)
  const esperados = await db.pedido.findMany({ where: { pedidoInvitado: { sesionOrigenId: muchos.id }, estado: "recibido" }, select: { id: true } })
  expect(activos.ids.slice().sort()).toEqual(esperados.map((x) => x.id).sort())
  for (let i = 1; i < activos.claves.length; i++) {
    const [fa, ia] = activos.claves[i - 1]
    const [fb, ib] = activos.claves[i]
    expect(fa > fb || (fa === fb && ia > ib)).toBe(true)
  }
  const recientes = await recorrer([muchos.cookie], "recientes")
  expect(recientes.ids).toHaveLength(PAGINA_PEDIDOS_INVITADO + 1)
  expect(new Set(recientes.ids).size).toBe(PAGINA_PEDIDOS_INVITADO + 1)
  expect(recientes.ids.every((id) => id.startsWith(`${prefijo}-m-cerrado-`))).toBe(true)
})

test("los cursores no autorizan: otro invitado sólo pagina lo propio y los cursores mezclados se rechazan", async () => {
  const primera = await json(await lista([muchos.cookie]))
  const cursorActivos = primera.siguienteActivos as string
  const cursorRecientes = primera.siguienteRecientes as string
  expect(decodificarCursorListado(cursorActivos)?.seccion).toBe("activos")
  expect(decodificarCursorListado(cursorRecientes)?.seccion).toBe("recientes")

  for (const cookies of [[A.cookie], [B.cookie], [cuentaDueno, B.cookie]]) {
    const ajenos = await json(await lista(cookies, `?activos=${cursorActivos}`))
    for (const x of ajenos.activos) expect(x.id.startsWith(`${prefijo}-m-`)).toBe(false)
    const ajenosRecientes = await json(await lista(cookies, `?recientes=${cursorRecientes}`))
    for (const x of ajenosRecientes.recientes) expect(x.id.startsWith(`${prefijo}-m-`)).toBe(false)
  }
  // Un cursor posicionado después de todo lo de B no revela nada ni falla de forma distinguible.
  const lejano = codificarCursorListado("activos", { fecha: new Date(0), id: `${prefijo}-inexistente` })
  expect(await json(await lista([B.cookie], `?activos=${lejano}`))).toEqual({ activos: [], siguienteActivos: null,
    ambito: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/) })
  expect(await json(await lista([], `?activos=${cursorActivos}`))).toEqual({ activos: [], siguienteActivos: null, ambito: null })
  expect(await json(await lista([], `?recientes=${cursorRecientes}`))).toEqual({ recientes: [], siguienteRecientes: null, ambito: null })

  for (const query of [`?activos=${cursorRecientes}`, `?recientes=${cursorActivos}`, `?activos=${cursorActivos}&recientes=${cursorRecientes}`,
    `?activos=${cursorActivos}&activos=${cursorActivos}`, "?activos=", "?recientes=no-es-un-cursor!"]) {
    const invalido = await lista([muchos.cookie], query)
    sinCache(invalido)
    expect(invalido.status).toBe(400)
    expect(await json(invalido)).toEqual({ code: "CURSOR_INVALIDO" })
  }
  const sinCookie = await lista([])
  sinCache(sinCookie)
  expect(await json(sinCookie)).toEqual({ activos: [], siguienteActivos: null, recientes: [], siguienteRecientes: null, ambito: null })
})

test("la primera página lee activos y recientes sobre una sola instantánea aunque el estado cambie en medio", async () => {
  const sesion = await nuevaSesion()
  const id = await pedido("coherencia", { estado: "en_camino" }, { sesion })
  const filtro = (await filtroPedidosComprador(request("/x", [sesion.cookie]), "invitado"))!
  let confirmado = ""
  const respuesta = await leerListadoInvitado(db, filtro, { seccion: "inicio" }, { entreConsultas: async () => {
    // Otra conexión confirma el cierre del pedido entre la consulta de activos y la de recientes.
    // Cierre anterior al `ahora` del filtro: con READ COMMITTED la segunda consulta lo vería en recientes.
    await db.pedido.update({ where: { id }, data: { estado: "entregado", entregadoFecha: new Date(Date.now() - 60_000) } })
    confirmado = (await db.pedido.findUniqueOrThrow({ where: { id }, select: { estado: true } })).estado
  } })
  expect(confirmado).toBe("entregado")
  if (!("recientes" in respuesta) || !("activos" in respuesta)) throw new Error("se esperaban ambas secciones")
  const todos = [...respuesta.activos, ...respuesta.recientes].map((x) => x.id)
  expect(todos.filter((x) => x === id)).toHaveLength(1)
  expect(respuesta.activos.map((x) => x.id)).toEqual([id])
  expect(respuesta.recientes).toEqual([])
  // Entre respuestas sí se ve el cambio legítimo: la siguiente lectura lo muestra cerrado.
  const despues = await json(await lista([sesion.cookie]))
  expect(despues.activos).toEqual([])
  expect(despues.recientes.map((x: { id: string }) => x.id)).toEqual([id])
})

test("el listado, el detalle y el tracking aplican el mismo predicado que resolverAccesoPedidoInvitado", async () => {
  for (const cookie of [A.cookie, B.cookie, revocada.cookie]) {
    const visibles = new Set([...(await idsDeLista([cookie])).activos, ...(await idsDeLista([cookie])).recientes])
    for (const id of Object.values(p).filter((x) => !x.includes("-limite-") && !x.includes("-m-") && !x.includes("-coherencia"))) {
      const permiso = (await resolverAccesoPedidoInvitado(db, request("/x", [cookie]), id)) !== null
      expect([id, (await detalle(id, [cookie])).status === 200]).toEqual([id, permiso])
      expect([id, (await tracking(id, [cookie])).status === 200]).toEqual([id, permiso])
      expect([id, visibles.has(id)]).toEqual([id, permiso])
    }
  }
})

test("las lecturas no escriben pedidos, sesiones, permisos, stock, finanzas ni auditoría", async () => {
  const foto = async () => JSON.stringify(await Promise.all([
    db.pedido.findMany({ where: { negocioId }, orderBy: { id: "asc" } }),
    db.pedidoItem.findMany({ where: { pedido: { negocioId } }, orderBy: { id: "asc" } }),
    db.pedidoInvitado.findMany({ where: { pedido: { negocioId } }, orderBy: { pedidoId: "asc" } }),
    db.accesoPedidoInvitado.findMany({ where: { sesionId: { in: sesiones } }, orderBy: [{ pedidoId: "asc" }, { sesionId: "asc" }] }),
    db.sesionInvitado.findMany({ where: { id: { in: sesiones } }, orderBy: { id: "asc" } }),
    db.sesion.findMany({ where: { userId: { in: [duenoId, ajenoId] } }, orderBy: { id: "asc" } }),
    db.negocio.findUniqueOrThrow({ where: { id: negocioId } }),
    db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY } }),
    db.presupuestoSesionInvitado.findMany(),
    db.auditLog.count(), db.movimientoInventario.count(), db.reservaStock.count(), db.pedidoEvento.count(),
    db.chatMensaje.count(), db.sesionInvitado.count(), db.pedido.count(),
  ]))
  const antes = await foto()
  for (const cookies of [[A.cookie], [B.cookie], [cuentaDueno, A.cookie], [revocada.cookie], [cuentaDueno], []]) {
    await lista(cookies)
    await lista(cookies, `?activos=${codificarCursorListado("activos", { fecha: new Date(), id: "z" })}`)
    for (const id of [p["a-activo"], p["a-camino"], p["b-activo"], p["cuenta"], p["a-permiso-revocado"]]) {
      for (const response of [await detalle(id, cookies), await tracking(id, cookies)]) sinCache(response)
    }
  }
  expect(await foto()).toBe(antes)
})
