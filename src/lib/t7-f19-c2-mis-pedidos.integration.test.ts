/// <reference types="bun-types" />

// T7-F19-C2: resumen, novedades y revisión condicionada del invitado, sobre PostgreSQL efímero.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth"
import { ambitoInvitado, claveNovedadInvitado, idsConNovedadInvitado, LIMITE_CLAVES_NOVEDAD } from "@/lib/novedades-invitado"
import { filtroPedidosComprador } from "@/lib/acceso-comprador-pedido"
import { leerListadoInvitado } from "@/lib/pedidos-invitado-listado"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { crearSesionInvitado, INVITADO_COOKIE, marcarEstadoRevisadoInvitado, sesionDeCredencialInvitado } from "@/lib/sesion-invitado"
import { GET as resumenRuta } from "@/app/api/invitado/pedidos/resumen/route"
import { GET as listarInvitado } from "@/app/api/invitado/pedidos/route"
import { GET as detalleInvitado } from "@/app/api/invitado/pedidos/[id]/route"
import { GET as trackingInvitado } from "@/app/api/invitado/pedidos/[id]/tracking/route"
import { POST as revisadoRuta } from "@/app/api/invitado/pedidos/[id]/revisado/route"

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-C2 requiere una base efímera PostgreSQL en loopback.")
}

const origen = "https://deligo.test"
const prefijo = `test-f19c2-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const clienteId = `${prefijo}-cliente`
const sesiones: string[] = []
let flagOriginal: boolean | null = null
let cuenta: string

type Invitado = { id: string; cookie: string }
let A: Invitado
let B: Invitado
let muchos: Invitado
const p: Record<string, string> = {}

function request(path: string, cookies: string[] = [], init: { method?: string; body?: unknown; origin?: string | null } = {}) {
  const headers = new Headers()
  if (init.origin !== null) headers.set("Origin", init.origin ?? origen)
  if (init.body !== undefined) headers.set("Content-Type", "application/json")
  if (cookies.length) headers.set("Cookie", cookies.join("; "))
  return new NextRequest(origen + path, {
    method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const json = async (response: Response) => JSON.parse(await response.text())
const resumen = async (cookies: string[]) => {
  const response = await resumenRuta(request("/api/invitado/pedidos/resumen", cookies))
  expect(response.headers.get("Cache-Control")).toBe("private, no-store")
  expect(response.headers.get("Set-Cookie")).toBeNull()
  return json(response)
}
const revisar = (id: string, estado: unknown, cookies: string[], origin?: string | null) =>
  revisadoRuta(request(`/api/invitado/pedidos/${id}/revisado`, cookies, { method: "POST", body: { estado }, origin }), params(id))
const estadoRevisado = async (pedidoId: string, sesionId: string) =>
  (await db.accesoPedidoInvitado.findUniqueOrThrow({ where: { pedidoId_sesionId: { pedidoId, sesionId } } })).estadoRevisado

async function nuevaSesion(): Promise<Invitado> {
  const { id, token } = await crearSesionInvitado(db, new Date())
  sesiones.push(id)
  return { id, cookie: `${INVITADO_COOKIE}=${token}` }
}

async function pedido(clave: string, estado: string, sesion?: Invitado, extra: Record<string, unknown> = {}) {
  const id = `${prefijo}-${clave}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C2", clienteNombre: "Alias",
    total: 100, totalProductos: 100, metodoEntrega: "domicilio", direccion: "Calle 1", estado, ...extra } })
  if (sesion) {
    await db.pedidoInvitado.create({ data: { pedidoId: id, sesionOrigenId: sesion.id, accesos: { create: { sesionId: sesion.id } } } })
  }
  p[clave] = id
  return id
}

async function flag(habilitados: boolean) {
  await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { pedidosInvitadosHabilitados: habilitados } })
}

const espera = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeAll(async () => {
  const original = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: { pedidosInvitadosHabilitados: true } })
  flagOriginal = original?.pedidosInvitadosHabilitados ?? null
  await db.configPlataforma.upsert({ where: { clave: PLATFORM_CONFIG_KEY },
    create: { clave: PLATFORM_CONFIG_KEY }, update: { pedidosInvitadosHabilitados: false } })
  await db.negocio.create({ data: { id: negocioId, slug: prefijo, nombre: prefijo, usuario: prefijo,
    email: `${prefijo}@example.test`, password: "fixture", lat: -34.7, lng: -58.7, aprobado: true, seguimientoDeliveryActivo: true } })
  await db.cliente.create({ data: { id: clienteId, nombre: clienteId, email: `${clienteId}@example.test` } })
  cuenta = `${SESSION_COOKIE_NAME}=${await createSession(clienteId, "cliente")}`
  A = await nuevaSesion()
  B = await nuevaSesion()
  muchos = await nuevaSesion()
  await pedido("a-recibido", "recibido", A)
  await pedido("a-preparando", "preparando", A)
  await pedido("a-camino", "en_camino", A, { seguimientoDeliveryHabilitado: true, repartidorLat: -34.62, repartidorLng: -58.42,
    repartidorLastUpdate: new Date(), locationRevision: 3, lat: -34.61, lng: -58.41 })
  await pedido("a-entregado", "entregado", A, { entregadoFecha: new Date(Date.now() - 60_000) })
  await pedido("b-preparando", "preparando", B)
  await pedido("cuenta", "preparando", undefined, { clienteId })
  // Más que una página del listado (20) y más que el límite de claves: los contadores no dependen de páginas.
  const ids = Array.from({ length: LIMITE_CLAVES_NOVEDAD + 50 }, (_, i) => `${prefijo}-m-${String(i).padStart(3, "0")}`)
  await db.pedido.createMany({ data: ids.map((id, i) => ({ id, negocioId, negocioSlug: prefijo, negocioNombre: "Fixture C2",
    clienteNombre: "Alias", total: 1, totalProductos: 1, estado: i % 10 ? "preparando" : "recibido", fecha: new Date(Date.now() - i * 1000) })) })
  await db.pedidoInvitado.createMany({ data: ids.map((pedidoId) => ({ pedidoId, sesionOrigenId: muchos.id })) })
  await db.accesoPedidoInvitado.createMany({ data: ids.map((pedidoId) => ({ pedidoId, sesionId: muchos.id })) })
})

afterAll(async () => {
  await db.pedido.deleteMany({ where: { negocioId } })
  await db.sesionInvitado.deleteMany({ where: { id: { in: sesiones } } })
  await db.sesion.deleteMany({ where: { userId: clienteId } })
  await db.cliente.deleteMany({ where: { id: clienteId } })
  await db.negocio.deleteMany({ where: { id: negocioId } })
  if (flagOriginal === null) await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  else await flag(flagOriginal)
  await db.$disconnect()
})

beforeEach(async () => {
  await flag(false)
})

test("sin cookie invitada el resumen es vacío; la cuenta sola no habilita nada", async () => {
  const vacio = { ambito: null, hayPedidos: false, activos: 0, novedadesTotal: 0, novedades: [], novedadesCompletas: true, chatNoLeidos: 0 }
  expect(await resumen([])).toEqual(vacio)
  expect(await resumen([cuenta])).toEqual(vacio)
  expect(await resumen([`${INVITADO_COOKIE}=${"x".repeat(43)}`])).toEqual(vacio)
})

test("resumen con compras OFF: contadores de todos los pedidos autorizados, ámbito por sesión y coexistencia con la cuenta", async () => {
  const a = await resumen([A.cookie])
  expect(a).toMatchObject({ hayPedidos: true, activos: 3, novedadesTotal: 3, novedadesCompletas: true })
  expect(a.ambito).toMatch(/^[A-Za-z0-9_-]{16}$/)
  expect(a.novedades).toHaveLength(3)
  expect(await resumen([cuenta, A.cookie])).toEqual(a)
  const b = await resumen([B.cookie])
  expect(b.ambito).not.toBe(a.ambito)
  expect(b).toMatchObject({ activos: 1, novedadesTotal: 1 })
  for (const clave of b.novedades) expect(a.novedades).not.toContain(clave)
  const m = await resumen([muchos.cookie])
  // Uno de cada diez sigue en "recibido" (no es novedad); el resto avanzó. Más novedades que el límite de claves.
  const total = LIMITE_CLAVES_NOVEDAD + 50
  expect(m).toMatchObject({ hayPedidos: true, activos: total, novedadesTotal: total - total / 10, novedadesCompletas: false })
  expect(m.novedades).toHaveLength(LIMITE_CLAVES_NOVEDAD)
})

test("claves opacas: estables, cambian con la transición, distintas por sesión y sin el id del pedido", async () => {
  const antes = (await resumen([A.cookie])).novedades
  expect((await resumen([A.cookie])).novedades).toEqual(antes)
  expect(antes).toContain(claveNovedadInvitado(A.id, p["a-preparando"], "preparando"))
  for (const clave of antes) {
    expect(clave).toMatch(/^[A-Za-z0-9_-]{22}$/)
    for (const id of Object.values(p)) expect(clave).not.toContain(id.slice(-6))
  }
  expect(claveNovedadInvitado(B.id, p["a-preparando"], "preparando")).not.toBe(claveNovedadInvitado(A.id, p["a-preparando"], "preparando"))
  expect(claveNovedadInvitado(A.id, p["a-preparando"], "en_camino")).not.toBe(claveNovedadInvitado(A.id, p["a-preparando"], "preparando"))
})

test("listado y detalle informan cambioSinRevisar y ámbito; el detalle invitado no expone seguimiento", async () => {
  const lista = await json(await listarInvitado(request("/api/invitado/pedidos", [A.cookie])))
  const marca = Object.fromEntries([...lista.activos, ...lista.recientes].map((x: { id: string; cambioSinRevisar: boolean }) => [x.id, x.cambioSinRevisar]))
  expect(marca).toEqual({ [p["a-recibido"]]: false, [p["a-preparando"]]: true, [p["a-camino"]]: true, [p["a-entregado"]]: true })
  expect(lista.ambito).toBe((await resumen([A.cookie])).ambito)
  const texto = await (await detalleInvitado(request("/d", [A.cookie]), params(p["a-camino"]))).text()
  expect(JSON.parse(texto)).toMatchObject({ estado: "en_camino", cambioSinRevisar: true, ubicacionLocal: null })
  for (const prohibido of ["seguimiento", "repartidor", "-34.62", "-58.42", "-34.61", "-58.41"]) expect(texto).not.toContain(prohibido)
  expect(await (await trackingInvitado(request("/t", [A.cookie]), params(p["a-camino"]))).text()).toBe('{"trackable":false}')
  const sinCookie = await json(await listarInvitado(request("/api/invitado/pedidos", [])))
  expect(sinCookie.ambito).toBeNull()
})

test("revisión: origen, estado inválido, 404 antes que 409, marca idempotente y nueva novedad tras otra transición", async () => {
  const id = await pedido("r-ciclo", "preparando", A)
  expect((await revisar(id, "preparando", [A.cookie], null)).status).toBe(403)
  expect((await revisar(id, "preparando", [A.cookie], "https://otro.test")).status).toBe(403)
  expect((await revisar(id, "inventado", [A.cookie])).status).toBe(400)
  expect((await revisar(id, 3, [A.cookie])).status).toBe(400)
  // Sin acceso: mismo 404 aunque el estado enviado sea incorrecto (no revela el estado del pedido).
  for (const [cookies, estado] of [[[B.cookie], "preparando"], [[B.cookie], "recibido"], [[cuenta], "preparando"], [[], "recibido"]] as const) {
    const response = await revisar(id, estado, [...cookies])
    expect(response.status).toBe(404)
    expect(await json(response)).toEqual({ code: "PEDIDO_NO_DISPONIBLE" })
  }
  expect((await revisar(p["cuenta"], "preparando", [A.cookie, cuenta])).status).toBe(404)
  // Con acceso y estado obsoleto: 409, sin escribir.
  const conflicto = await revisar(id, "recibido", [A.cookie])
  expect(conflicto.status).toBe(409)
  expect(await json(conflicto)).toEqual({ code: "ESTADO_DESACTUALIZADO" })
  expect(await estadoRevisado(id, A.id)).toBeNull()

  const clave = claveNovedadInvitado(A.id, id, "preparando")
  expect((await resumen([A.cookie])).novedades).toContain(clave)
  const marcado = await revisar(id, "preparando", [A.cookie])
  expect(marcado.status).toBe(204)
  expect(marcado.headers.get("Cache-Control")).toBe("private, no-store")
  expect(await estadoRevisado(id, A.id)).toBe("preparando")
  expect((await resumen([A.cookie])).novedades).not.toContain(clave)
  expect((await revisar(id, "preparando", [A.cookie])).status).toBe(204)

  await db.pedido.update({ where: { id }, data: { estado: "en_camino" } })
  const nueva = claveNovedadInvitado(A.id, id, "en_camino")
  expect((await resumen([A.cookie])).novedades).toContain(nueva)
  // Una solicitud tardía con el estado anterior no hace retroceder la revisión.
  expect((await revisar(id, "preparando", [A.cookie])).status).toBe(409)
  expect(await estadoRevisado(id, A.id)).toBe("preparando")
  expect((await revisar(id, "en_camino", [A.cookie])).status).toBe(204)
  expect((await resumen([A.cookie])).novedades).not.toContain(nueva)
  // Funciona con compras ON igual que OFF.
  await flag(true)
  expect((await revisar(id, "en_camino", [A.cookie])).status).toBe(204)
})

test("revisión con transición concurrente: espera el bloqueo y no marca el estado que avanzó", async () => {
  const id = await pedido("r-transicion", "preparando", A)
  let terminada = false
  let marca: Promise<string> | null = null
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "pedidos" WHERE id = ${id} FOR UPDATE`
    marca = marcarEstadoRevisadoInvitado(db, request("/r", [A.cookie]), id, "preparando").then((r) => { terminada = true; return r })
    await espera(400)
    // Sin el FOR SHARE la marca habría leído "preparando" (todavía confirmado) y terminado "revisado".
    expect(terminada).toBe(false)
    await tx.pedido.update({ where: { id }, data: { estado: "en_camino" } })
  }, { timeout: 10_000 })
  expect(await marca!).toBe("desactualizado")
  expect(await estadoRevisado(id, A.id)).toBeNull()
  expect((await resumen([A.cookie])).novedades).toContain(claveNovedadInvitado(A.id, id, "en_camino"))
})

test("revisión con revocación concurrente de la sesión: espera y responde sin acceso, sin escribir", async () => {
  const C = await nuevaSesion()
  const id = await pedido("r-revocacion", "preparando", C)
  let terminada = false
  let marca: Promise<string> | null = null
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "sesiones_invitado" WHERE id = ${C.id} FOR UPDATE`
    marca = marcarEstadoRevisadoInvitado(db, request("/r", [C.cookie]), id, "preparando").then((r) => { terminada = true; return r })
    await espera(400)
    expect(terminada).toBe(false)
    await tx.sesionInvitado.update({ where: { id: C.id }, data: { revocadaEn: new Date() } })
  }, { timeout: 10_000 })
  expect(await marca!).toBe("no_disponible")
  expect(await estadoRevisado(id, C.id)).toBeNull()
  expect((await revisar(id, "preparando", [C.cookie])).status).toBe(404)
})

test("listado: ámbito, pedidos y marcas en una instantánea; una revocación concurrente no los etiqueta con null", async () => {
  const D = await nuevaSesion()
  const id = await pedido("l-revocacion", "preparando", D)
  const req = request("/api/invitado/pedidos", [D.cookie])
  const filtro = (await filtroPedidosComprador(req, "invitado"))!
  const opciones = (revocar: "trasAmbito" | "entreConsultas") => ({
    marcarNovedades: (tx: Parameters<typeof idsConNovedadInvitado>[0], ids: string[]) => idsConNovedadInvitado(tx, req, filtro, ids),
    leerAmbito: async (tx: Parameters<typeof sesionDeCredencialInvitado>[0]) => {
      const sesion = await sesionDeCredencialInvitado(tx, req)
      return sesion ? ambitoInvitado(sesion.id) : null
    },
    // Otra conexión revoca la sesión y lo confirma en medio de la lectura.
    [revocar]: async () => {
      await db.sesionInvitado.update({ where: { id: D.id }, data: { revocadaEn: new Date() } })
      expect((await db.sesionInvitado.findUniqueOrThrow({ where: { id: D.id } })).revocadaEn).not.toBeNull()
    },
  })
  for (const momento of ["trasAmbito", "entreConsultas"] as const) {
    await db.sesionInvitado.update({ where: { id: D.id }, data: { revocadaEn: null } })
    const respuesta = await leerListadoInvitado(db, filtro, { seccion: "inicio" }, opciones(momento))
    if (!("activos" in respuesta)) throw new Error("se esperaba la primera página")
    // La instantánea es la de antes de la revocación: pedidos, marcas y ámbito de la misma sesión.
    expect(respuesta.ambito).toBe(ambitoInvitado(D.id))
    expect(respuesta.activos.map((x) => [x.id, x.cambioSinRevisar])).toEqual([[id, true]])
  }
  // Revocación confirmada antes de la lectura: vacío con ámbito null, también en una página siguiente.
  expect(await json(await listarInvitado(req))).toEqual({ activos: [], siguienteActivos: null, recientes: [], siguienteRecientes: null, ambito: null })
  const sinSesion = await leerListadoInvitado(db, filtro, { seccion: "activos", cursor: { seccion: "activos", fecha: new Date(), id: "z" } },
    { leerAmbito: opciones("trasAmbito").leerAmbito })
  expect(sinSesion).toEqual({ activos: [], siguienteActivos: null, ambito: null })
})

test("la revisión sólo escribe estadoRevisado del permiso propio; las lecturas no escriben", async () => {
  const id = await pedido("r-escrituras", "preparando", A)
  const foto = async () => JSON.stringify(await Promise.all([
    db.pedido.findMany({ where: { negocioId }, orderBy: { id: "asc" } }),
    db.sesionInvitado.findMany({ where: { id: { in: sesiones } }, orderBy: { id: "asc" } }),
    db.accesoPedidoInvitado.findMany({ where: { sesionId: { in: sesiones } }, orderBy: [{ pedidoId: "asc" }, { sesionId: "asc" }],
      select: { pedidoId: true, sesionId: true, concedidoEn: true, revocadoEn: true } }),
    db.negocio.findUniqueOrThrow({ where: { id: negocioId } }),
    db.auditLog.count(), db.movimientoInventario.count(), db.reservaStock.count(), db.pedidoEvento.count(), db.sesion.count(),
  ]))
  const antes = await foto()
  for (const cookies of [[A.cookie], [B.cookie], [cuenta, A.cookie], []]) {
    await resumen(cookies)
    await listarInvitado(request("/api/invitado/pedidos", cookies))
    await detalleInvitado(request("/d", cookies), params(id))
    await trackingInvitado(request("/t", cookies), params(id))
  }
  const sinRevisar = JSON.stringify(await db.accesoPedidoInvitado.findMany({ where: { sesionId: { in: sesiones } }, orderBy: [{ pedidoId: "asc" }, { sesionId: "asc" }] }))
  expect((await revisar(id, "preparando", [A.cookie])).status).toBe(204)
  expect(await foto()).toBe(antes)
  const despues = await db.accesoPedidoInvitado.findMany({ where: { sesionId: { in: sesiones } }, orderBy: [{ pedidoId: "asc" }, { sesionId: "asc" }] })
  const cambiadas = despues.filter((fila, i) => JSON.stringify(fila) !== JSON.stringify(JSON.parse(sinRevisar)[i]))
  expect(cambiadas.map((fila) => [fila.pedidoId, fila.sesionId, fila.estadoRevisado])).toEqual([[id, A.id, "preparando"]])
})
