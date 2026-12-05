/// <reference types="bun-types" />
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { PrismaClient, type Prisma } from "@prisma/client"
import { NextRequest } from "next/server"
import { POST, POST_FOR_TESTS } from "@/app/api/pedidos/route"
import { GET as consultarCompra, POST as consultarRecibo } from "@/app/api/invitado/compra/route"
import { createSession, FAMILY_SESSION_COOKIE_NAMES, SESSION_COOKIE_NAME } from "@/lib/auth"
import { NEGOCIO_INVITADO_HEADER, RECHAZO_COMPRA_INVITADA_HEADER, SESION_INVITADO_HEADER } from "@/lib/compra-invitado-contrato"
import { db } from "@/lib/db"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { crearSesionInvitado, INVITADO_COOKIE } from "@/lib/sesion-invitado"

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) {
  throw new Error("F19-B requiere PostgreSQL efímero en loopback.")
}

const observador = new PrismaClient()
const prefijo = `test-f19b-${randomUUID()}`
const origen = "https://deligo.test"
const centro = { lat: -34.6037, lng: -58.3816 }
const negocios: string[] = []
const sesiones: string[] = []
const clientes: string[] = []
const configSelect = { coberturaModo: true, coberturaAdaptacionInicio: true, stockReservaModo: true, pedidosInvitadosHabilitados: true, tarifaServicio: true } as const
let configOriginal: Prisma.ConfigPlataformaGetPayload<{ select: typeof configSelect }> | null = null

async function config(data: Pick<Prisma.ConfigPlataformaUpdateInput, keyof typeof configSelect>) {
  await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data })
}

beforeAll(async () => {
  configOriginal = await db.configPlataforma.findUnique({ where: { clave: PLATFORM_CONFIG_KEY }, select: configSelect })
  if (!configOriginal) await db.configPlataforma.create({ data: { clave: PLATFORM_CONFIG_KEY } })
})

beforeEach(async () => {
  await config({ coberturaModo: "OFF", coberturaAdaptacionInicio: new Date(Date.now() - 86_400_000),
    stockReservaModo: "ON", pedidosInvitadosHabilitados: true, tarifaServicio: 250 })
})

afterAll(async () => {
  const negocioId = { in: negocios }
  await db.evaluacionCobertura.deleteMany({ where: { negocioId } })
  await db.notificacion.deleteMany({ where: { negocioId } })
  await db.reservaStock.deleteMany({ where: { negocioId } })
  await db.movimientoInventario.deleteMany({ where: { negocioId } })
  await db.pedido.deleteMany({ where: { negocioId } })
  await db.negocio.deleteMany({ where: { id: negocioId } })
  await db.sesionInvitado.deleteMany({ where: { id: { in: sesiones } } })
  await db.sesion.deleteMany({ where: { userId: { in: clientes } } })
  await db.cliente.deleteMany({ where: { id: { in: clientes } } })
  if (configOriginal) await config(configOriginal)
  else await db.configPlataforma.deleteMany({ where: { clave: PLATFORM_CONFIG_KEY } })
  await observador.$disconnect()
  await db.$disconnect()
})

async function negocio({ stock, ...extra }: Partial<Prisma.NegocioUncheckedCreateInput> & { stock?: number } = {}) {
  const slug = `${prefijo}-${negocios.length}`
  const local = await db.negocio.create({ data: {
    nombre: slug, slug, usuario: slug, email: `${slug}@example.test`, password: "fixture",
    aprobado: true, suspendido: false, rubro: stock === undefined ? "restaurante" : "negocio",
    horarioMode: "simple", abiertoManual: true, ofreceRetiro: true, ofreceDelivery: true,
    deliveryMode: "simple", precioDelivery: 100, ...centro, ubicacionCalibradaEn: new Date(), ...extra,
  } })
  negocios.push(local.id)
  const producto = await db.producto.create({ data: {
    nombre: "Producto F19-B", negocioId: local.id, precio: 1000,
    descuentoActivo: true, tipoDescuento: "porcentaje", valorDescuento: 10,
    controlStock: stock !== undefined, stockCantidad: stock ?? 0,
  } })
  return { negocioId: local.id, productoId: producto.id }
}

async function invitado() {
  const sesion = await crearSesionInvitado(db, new Date())
  sesiones.push(sesion.id)
  return { id: sesion.id, cookie: `${INVITADO_COOKIE}=${sesion.token}` }
}

async function cliente(bloqueado = false) {
  const email = `${prefijo}-${clientes.length}@example.test`
  const cuenta = await db.cliente.create({ data: { email, nombre: "Cliente registrado", telefono: "123", bloqueado } })
  clientes.push(cuenta.id)
  return { id: cuenta.id, token: await createSession(cuenta.id, "cliente") }
}

function gps(punto = centro, antiguedad = 0, accuracy = 30) {
  const enviadaEn = Date.now()
  return { ...punto, accuracy, capturadaEn: enviadaEn - antiguedad, enviadaEn }
}

function req(data: Awaited<ReturnType<typeof negocio>>, options: {
  sesion?: Awaited<ReturnType<typeof invitado>>; sujeto?: string; cookie?: string; key?: string | null; origin?: string;
  body?: Record<string, unknown>;
} = {}) {
  const headers = new Headers({
    Origin: options.origin ?? origen, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json",
    "X-Forwarded-For": prefijo + randomUUID(),
  })
  if (options.key !== null) headers.set("Idempotency-Key", options.key ?? randomUUID())
  const cookies = [options.sesion?.cookie, options.cookie].filter(Boolean).join("; ")
  if (cookies) headers.set("Cookie", cookies)
  const sujeto = options.sujeto ?? options.sesion?.id
  if (sujeto) headers.set(SESION_INVITADO_HEADER, sujeto)
  const body = {
    negocioId: data.negocioId, metodoEntrega: "retiro", metodoPago: "efectivo",
    items: [{ productoId: data.productoId, cantidad: 1, precio: 1 }], aliasInvitado: "Alias QA",
    precioDelivery: 0, total: 1, ubicacionActual: options.sesion ? gps() : undefined, ...options.body,
  }
  return new NextRequest(`${origen}/api/pedidos`, { method: "POST", headers, body: JSON.stringify(body) })
}

function verRecibo(negocioId: string, sesion: Awaited<ReturnType<typeof invitado>>, key: string, sujeto = sesion.id) {
  return consultarCompra(new NextRequest(`${origen}/api/invitado/compra`, { headers: {
    Cookie: sesion.cookie, "Sec-Fetch-Site": "same-origin", "Idempotency-Key": key,
    [SESION_INVITADO_HEADER]: sujeto, [NEGOCIO_INVITADO_HEADER]: negocioId,
  } }))
}

function verReciboConOrigin(negocioId: string, sujeto: string, key: string, cookies: string, origin: string | null = origen) {
  const headers = new Headers({ Cookie: cookies, "Idempotency-Key": key,
    [SESION_INVITADO_HEADER]: sujeto, [NEGOCIO_INVITADO_HEADER]: negocioId })
  if (origin) headers.set("Origin", origin)
  return consultarRecibo(new NextRequest(`${origen}/api/invitado/compra`, { method: "POST", headers }))
}

async function efectos(negocioId: string) {
  return Promise.all([
    db.pedido.count({ where: { negocioId } }),
    db.reservaStock.count({ where: { negocioId } }),
    db.pedidoInvitado.count({ where: { pedido: { negocioId } } }),
    db.accesoPedidoInvitado.count({ where: { invitado: { pedido: { negocioId } } } }),
    db.movimientoInventario.count({ where: { negocioId } }),
    db.notificacion.count({ where: { negocioId } }),
    db.movimientoFinanciero.count({ where: { negocioId } }),
  ])
}

test("retiro usa precio, promoción y tarifa del servidor, con alias sin cuenta, contacto ni destino", async () => {
  const data = await negocio()
  const sesion = await invitado()
  const res = await POST(req(data, { sesion, body: { direccion: "No corresponde", lat: 0, lng: 0, telefono: "123", email: "ignorar@example.test" } }))
  expect(res.status).toBe(201)
  expect(res.headers.get("Cache-Control")).toBe("private, no-store")
  const pedido = await db.pedido.findFirstOrThrow({ where: { negocioId: data.negocioId },
    include: { items: true, pedidoInvitado: { include: { accesos: true } } } })
  expect(pedido).toMatchObject({ clienteId: null, clienteNombre: "Alias QA", clienteTelefono: "",
    direccion: null, lat: null, lng: null, totalProductos: 900, tarifaServicio: 250, total: 1150 })
  expect(pedido.items[0].precio).toBe(900)
  expect(pedido.pedidoInvitado?.sesionOrigenId).toBe(sesion.id)
  expect(pedido.pedidoInvitado?.accesos.map(a => a.sesionId)).toEqual([sesion.id])
  expect(await res.json()).toEqual({ codigo: pedido.id.slice(-6), metodoEntrega: "retiro", total: 1150 })
})

test("delivery por zona iguala cotización, total e ítems de una sesión registrada", async () => {
  const puntos = [
    { lat: centro.lat - 0.01, lng: centro.lng - 0.01 }, { lat: centro.lat + 0.01, lng: centro.lng - 0.01 },
    { lat: centro.lat + 0.01, lng: centro.lng + 0.01 }, { lat: centro.lat - 0.01, lng: centro.lng + 0.01 },
  ]
  const data = await negocio({ deliveryMode: "expert", zonaDeliveryActiva: true, zonasDelivery: JSON.stringify([{ nombre: "Centro", precio: 375, puntos }]) })
  const sesion = await invitado()
  const cuenta = await cliente()
  const body = { metodoEntrega: "domicilio", direccion: "Calle de prueba 10", referencia: "Puerta A", precioDelivery: 375, ...centro }
  const res = await POST(req(data, { sesion, body }))
  const registrado = await POST(req(data, { cookie: `${SESSION_COOKIE_NAME}=${cuenta.token}`, body }))
  expect([res.status, registrado.status]).toEqual([201, 201])
  const rows = await db.pedido.findMany({ where: { negocioId: data.negocioId }, include: { items: true, pedidoInvitado: true } })
  expect(rows).toHaveLength(2)
  for (const pedido of rows) {
    expect(pedido).toMatchObject({ precioDelivery: 375, tarifaServicio: 250, total: 1525, direccion: body.direccion, ...centro })
    expect(pedido.items.map(({ precio, cantidad }) => ({ precio, cantidad }))).toEqual([{ precio: 900, cantidad: 1 }])
  }
  expect(rows.find(p => p.clienteId === cuenta.id)?.pedidoInvitado).toBeNull()
  const destinoFuera = { ...centro, lat: centro.lat - 1 }
  const fuera = await POST(req(data, { sesion, body: { ...body, ...destinoFuera, ubicacionActual: gps(destinoFuera) } }))
  expect(fuera.status).toBe(400)
  expect((await efectos(data.negocioId))[0]).toBe(2)
})

test("OBSERVE permite GPS válido fuera de cobertura y ENFORCE lo rechaza; la cuenta conserva su política de GPS denegado", async () => {
  const data = await negocio()
  const sesion = await invitado()
  const cuenta = await cliente()
  const cuentaCookie = `${SESSION_COOKIE_NAME}=${cuenta.token}`
  const fuera = { ubicacionActual: gps({ ...centro, lat: centro.lat - 1 }) }
  const denegado = { ubicacionActual: null, ubicacionActualError: "denegado" }
  await config({ coberturaModo: "OBSERVE" })
  expect((await POST(req(data, { sesion, body: fuera }))).status).toBe(201)
  const metrica = await db.evaluacionCobertura.findFirst({ where: { negocioId: data.negocioId } })
  expect(metrica?.resultado).toBe("habria_rechazado")
  expect((await POST(req(data, { sesion, body: denegado }))).status).toBe(422)
  expect((await POST(req(data, { cookie: cuentaCookie, body: denegado }))).status).toBe(201)
  await config({ coberturaModo: "ENFORCE" })
  const antes = await efectos(data.negocioId)
  expect((await POST(req(data, { sesion, body: fuera }))).status).toBe(403)
  expect((await POST(req(data, { sesion, body: denegado }))).status).toBe(422)
  expect((await POST(req(data, { cookie: cuentaCookie, body: denegado }))).status).toBe(403)
  expect(await efectos(data.negocioId)).toEqual(antes)
  expect((await POST(req(data, { sesion }))).status).toBe(201)
})

test("GPS obligatorio en OFF para retiro y delivery; rechazos preservan pedido, stock, permisos y finanzas", async () => {
  const data = await negocio({ stock: 4 })
  const sesion = await invitado()
  for (const metodoEntrega of ["retiro", "domicilio"]) {
    const body = { metodoEntrega, ...centro, referencia: "Portón azul", precioDelivery: 100 }
    const invalidas = [
      { ubicacionActual: undefined }, { ubicacionActual: null, ubicacionActualError: "denegado" },
      { ubicacionActual: null, ubicacionActualError: "no_disponible" }, { ubicacionActual: null, ubicacionActualError: "timeout" },
      { ubicacionActual: { ...gps(), lat: null } }, { ubicacionActual: gps(centro, 120_001) },
      { ubicacionActual: gps(centro, 0, 200.1) },
    ]
    for (const lectura of invalidas) {
      const res = await POST(req(data, { sesion, body: { ...body, ...lectura } }))
      expect(res.status).toBe(422)
      expect(await res.json()).toMatchObject({ code: "COMPRA_INVITADA_GPS_REQUERIDO" })
    }
  }
  const base = { metodoEntrega: "domicilio", ...centro, referencia: "Portón azul", precioDelivery: 100 }
  const distinto = await POST(req(data, { sesion, body: { ...base, lat: centro.lat - 1 } }))
  expect(distinto.status).toBe(422)
  expect(await distinto.json()).toMatchObject({ code: "COMPRA_INVITADA_DESTINO_INVALIDO" })
  const precioDesactualizado = await POST(req(data, { sesion, body: { ...base, precioDelivery: 50 } }))
  expect(precioDesactualizado.status).toBe(422)
  expect(await precioDesactualizado.json()).toMatchObject({ code: "COMPRA_INVITADA_COTIZACION_CAMBIO" })
  expect((await POST(req(data, { sesion, body: { ...base, referencia: " " } }))).status).toBe(400)
  expect(await efectos(data.negocioId)).toEqual([0, 0, 0, 0, 0, 0, 0])
  const fallback = await POST(req(data, { sesion, body: { ...base, ubicacionActual: gps(centro, 0, 200) } }))
  expect(fallback.status).toBe(201)
  expect(await db.pedido.findFirstOrThrow({ where: { negocioId: data.negocioId } })).toMatchObject({
    direccion: "Portón azul", ...centro, precioDelivery: 100,
  })
})

test("recibo y replay sobreviven a respuesta perdida, OFF, negocio suspendido y cambio de catálogo", async () => {
  const data = await negocio({ stock: 1 })
  const sesion = await invitado()
  const ajeno = await invitado()
  const key = randomUUID()
  const mismoEnvio = { metodoEntrega: "domicilio", ...centro, referencia: "Puerta A", precioDelivery: 100 }
  const primera = await POST(req(data, { sesion, key, body: mismoEnvio }))
  expect(primera.status).toBe(201)
  const antes = await efectos(data.negocioId)
  expect(antes.slice(0, 4)).toEqual([1, 1, 1, 1])
  await config({ pedidosInvitadosHabilitados: false, coberturaModo: "ENFORCE" })
  await db.negocio.update({ where: { id: data.negocioId }, data: { suspendido: true } })
  await db.producto.update({ where: { id: data.productoId }, data: { precio: 9999 } })
  const replay = await POST(req(data, { sesion, key, body: { ...mismoEnvio, ubicacionActual: null, ubicacionActualError: "denegado" } }))
  const recibo = await verRecibo(data.negocioId, sesion, key)
  expect([replay.status, recibo.status]).toEqual([200, 200])
  expect(await replay.json()).toEqual(await recibo.json())
  expect((await POST(req(data, { sesion, key, body: { ...mismoEnvio, ubicacionActual: gps({ ...centro, lat: centro.lat - 1 }, 120_001) } }))).status).toBe(200)
  expect((await POST(req(data, { sesion: ajeno, key, body: mismoEnvio }))).status).toBe(409)
  expect((await POST(req(data, { sesion, key, body: { ...mismoEnvio, aliasInvitado: "Otro" } }))).status).toBe(409)
  expect((await verRecibo(data.negocioId, ajeno, key, sesion.id)).status).toBe(404)
  expect((await verRecibo(data.negocioId, ajeno, key)).status).toBe(404)
  expect(await efectos(data.negocioId)).toEqual(antes)
})

test("Safari sin Fetch Metadata y cambio de cuenta conservan sólo el acceso invitado autorizado", async () => {
  const data = await negocio()
  const sesion = await invitado()
  const ajeno = await invitado()
  const key = randomUUID()
  const compra = await POST(req(data, { sesion, key }))
  expect(compra.status).toBe(201)
  const recibo = await compra.json()
  const antes = await efectos(data.negocioId)

  const cuenta = await cliente()
  const cookieCuenta = `${SESSION_COOKIE_NAME}=${cuenta.token}`
  const cookies = `${sesion.cookie}; ${cookieCuenta}`
  expect(await (await verReciboConOrigin(data.negocioId, sesion.id, key, cookies)).json()).toEqual(recibo)
  expect(await (await verReciboConOrigin(data.negocioId, sesion.id, key, `${sesion.cookie}; ${SESSION_COOKIE_NAME}=vencida`)).json()).toEqual(recibo)
  expect((await verReciboConOrigin(data.negocioId, sesion.id, key, cookies, "https://otro.test")).status).toBe(403)
  expect((await verReciboConOrigin(data.negocioId, sesion.id, key, cookies, null)).status).toBe(403)

  const ausente = await verReciboConOrigin(data.negocioId, sesion.id, randomUUID(), cookies)
  const sinInvitado = await verReciboConOrigin(data.negocioId, sesion.id, key, cookieCuenta)
  const otraSesion = await verReciboConOrigin(data.negocioId, ajeno.id, key, `${ajeno.cookie}; ${cookieCuenta}`)
  expect([ausente.status, sinInvitado.status, otraSesion.status]).toEqual([404, 404, 404])
  const cuerpoAusente = await ausente.json()
  expect(cuerpoAusente).toEqual({ code: "RECIBO_INVITADO_NO_DISPONIBLE" })
  expect(await sinInvitado.json()).toEqual(cuerpoAusente)
  expect(await otraSesion.json()).toEqual(cuerpoAusente)

  const conCuenta = await POST(req(data, { sesion, key, cookie: cookieCuenta }))
  expect(conCuenta.status).toBe(409)
  expect(conCuenta.headers.get(RECHAZO_COMPRA_INVITADA_HEADER)).toBe("1")
  expect(await efectos(data.negocioId)).toEqual(antes)
  expect(await db.pedido.findFirstOrThrow({ where: { negocioId: data.negocioId, idempotencyKey: key }, select: { clienteId: true } })).toEqual({ clienteId: null })
  expect((await POST(req(data, { cookie: cookieCuenta, key: randomUUID() }))).status).toBe(201)
})

test("OFF y guardas de sesión, Origin, cuenta y modo mesa fallan sin efectos", async () => {
  const data = await negocio({ salonActivo: true, ubicacionCalibradaEn: null })
  await db.mesa.create({ data: { numero: 1, negocioId: data.negocioId } })
  const sesion = await invitado()
  const bloqueada = await cliente(true)
  const key = randomUUID()
  const lista = [
    { options: { sesion, key: null }, status: 400 },
    { options: { sujeto: sesion.id, key, cookie: "deligo_device=" + "a".repeat(43) }, status: 401 },
    { options: { cookie: sesion.cookie, key }, status: 401 },
    { options: { sesion, origin: "https://ajeno.test", key }, status: 403 },
    { options: { sesion, key, cookie: `${FAMILY_SESSION_COOKIE_NAMES.cliente}=${bloqueada.token}` }, status: 409 },
    { options: { sesion, key, cookie: `${SESSION_COOKIE_NAME}=vencida` }, status: 409 },
    { options: { sesion, key, body: { metodoEntrega: "mesa", mesaNumero: 1 } }, status: 400 },
  ]
  for (const { options, status } of lista) expect((await POST(req(data, options))).status).toBe(status)
  await config({ pedidosInvitadosHabilitados: false })
  const off = await POST(req(data, { sesion, key }))
  expect(off.status).toBe(403)
  expect(off.headers.get(RECHAZO_COMPRA_INVITADA_HEADER)).toBe("1")
  expect(await off.json()).toMatchObject({ code: "COMPRAS_INVITADO_DESHABILITADAS" })
  expect(await efectos(data.negocioId)).toEqual([0, 0, 0, 0, 0, 0, 0])
  const mesa = await POST(req(data, { cookie: sesion.cookie, key, body: { metodoEntrega: "mesa", mesaNumero: 1 } }))
  expect(mesa.status).toBe(201)
  expect(await mesa.json()).toMatchObject({ metodoEntrega: "mesa", tarifaServicio: 0 })
  expect((await efectos(data.negocioId)).slice(0, 4)).toEqual([1, 0, 0, 0])
})

test("rollback tras vincular conserva la clave, el stock y todas las tablas de efectos", async () => {
  const data = await negocio({ stock: 1 })
  const sesion = await invitado()
  const key = randomUUID()
  const fallo = await POST_FOR_TESTS(req(data, { sesion, key }), {
    afterPedidoInvitadoVinculado: async () => { throw new Error("Fallo sintético F19-B") },
  })
  expect(fallo.status).toBe(500)
  expect(await efectos(data.negocioId)).toEqual([0, 0, 0, 0, 0, 0, 0])
  expect((await POST(req(data, { sesion, key }))).status).toBe(201)
  const sinStock = await POST(req(data, { sesion }))
  expect(sinStock.status).toBe(409)
  expect(await sinStock.json()).toMatchObject({ code: "STOCK_INSUFFICIENT" })
  expect((await efectos(data.negocioId)).slice(0, 4)).toEqual([1, 1, 1, 1])
})

test("el interruptor y la credencial se revalidan si cambian después de la primera lectura", async () => {
  const data = await negocio({ stock: 2 })
  const sesion = await invitado()
  const off = await POST_FOR_TESTS(req(data, { sesion }), {
    beforeNegocioFetch: async () => { await config({ pedidosInvitadosHabilitados: false }) },
  })
  expect(off.status).toBe(403)
  expect(await off.json()).toMatchObject({ code: "COMPRAS_INVITADO_DESHABILITADAS" })
  await config({ pedidosInvitadosHabilitados: true })
  const revocada = await POST_FOR_TESTS(req(data, { sesion }), {
    beforeNegocioFetch: async () => { await db.sesionInvitado.update({ where: { id: sesion.id }, data: { revocadaEn: new Date() } }) },
  })
  expect(revocada.status).toBe(401)
  expect(await efectos(data.negocioId)).toEqual([0, 0, 0, 0, 0, 0, 0])
})

test("dos solicitudes con la misma clave esperan un lock PostgreSQL y crean una sola compra", async () => {
  const data = await negocio({ stock: 1 })
  const sesion = await invitado()
  const key = randomUUID()
  const listo = Promise.withResolvers<void>()
  const liberar = Promise.withResolvers<void>()
  const a = POST_FOR_TESTS(req(data, { sesion, key }), { afterPedidoInvitadoVinculado: async () => {
    listo.resolve()
    await liberar.promise
  } })
  const primero = await Promise.race([listo.promise.then(() => null), a])
  if (primero) throw new Error(`No se alcanzó el lock PostgreSQL, HTTP ${primero.status}.`)
  const b = POST(req(data, { sesion, key }))
  let espera = false
  try {
    const limite = Date.now() + 2_000
    do {
      const [row] = await observador.$queryRaw<Array<{ esperando: boolean }>>`
        SELECT EXISTS(SELECT FROM pg_stat_activity
          WHERE wait_event_type='Lock' AND query LIKE '%sesiones_invitado%FOR UPDATE%') AS esperando
      `
      espera = row.esperando
      if (!espera) await Bun.sleep(10)
    } while (!espera && Date.now() < limite)
  } finally { liberar.resolve() }
  const respuestas = await Promise.all([a, b])
  expect(espera).toBe(true)
  expect(respuestas.map(r => r.status)).toEqual([201, 200])
  expect(await respuestas[0].json()).toEqual(await respuestas[1].json())
  expect((await efectos(data.negocioId)).slice(0, 4)).toEqual([1, 1, 1, 1])
}, 15_000)
