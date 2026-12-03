/// <reference types="bun-types" />

// ============================================
// T7-F18-B/C/D — cobertura comercial contra PostgreSQL real (base efímera)
// ============================================
// Ejercita la ruta REAL `POST /api/pedidos` (POST_FOR_TESTS) y los servicios
// transaccionales reales (calibración, cambio de modo) — nunca simula Prisma.
// Las pruebas de concurrencia NO dependen de tiempos adivinados: pausan una
// transacción de pedido con el hook `afterCoberturaEvaluada` (mientras sostiene
// sus bloqueos FOR SHARE) y observan en `pg_stat_activity` que el escritor
// concurrente está REALMENTE esperando un lock, o que otro pedido NO espera.
// Sólo corre contra la base efímera declarada (DELIGO_EPHEMERAL_TEST_DB=1).

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import { NextRequest } from "next/server"
import { PrismaClient } from "@prisma/client"
import { db } from "@/lib/db"
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth"
import { puntoDestino, type GeoPoint } from "@/lib/geo"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import {
  ACCION_MODO_COBERTURA,
  calibrarUbicacionNegocio,
  cambiarModoCobertura,
  CoberturaServicioError,
  estadoCoberturaDueno,
  resumenCobertura,
  versionCobertura,
} from "@/lib/cobertura-servicio"
import { ejecutarPlan, prepararPlan } from "../../scripts/qa/t7-f18-bcd-fechas-testing"

setDefaultTimeout(120_000)

const testDatabaseUrl = process.env.DELIGO_TEST_DATABASE_URL
if (!testDatabaseUrl || process.env.DATABASE_URL !== testDatabaseUrl) {
  throw new Error("Esta suite requiere DELIGO_TEST_DATABASE_URL y DATABASE_URL apuntando a la misma base de prueba.")
}
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1") {
  throw new Error("La suite T7-F18-B/C/D requiere DELIGO_EPHEMERAL_TEST_DB=1; no se omite la prueba.")
}

const { POST_FOR_TESTS: crearPedido } = await import("@/app/api/pedidos/route")

const prefix = "test-t7f18bcd-"
const ADMIN = `${prefix}superadmin`
const CENTRO: GeoPoint = { lat: -34.6037, lng: -58.3816 }
const DIA = 24 * 60 * 60 * 1000
const otroCliente = new PrismaClient()
const observador = new PrismaClient()

let configOriginal: { coberturaModo: string; coberturaAdaptacionInicio: Date | null } | null = null

async function setModo(modo: "OFF" | "OBSERVE" | "ENFORCE", inicio: Date | null = new Date(Date.now() - DIA)) {
  await db.configPlataforma.update({
    where: { clave: PLATFORM_CONFIG_KEY },
    data: { coberturaModo: modo, coberturaAdaptacionInicio: modo === "OFF" ? inicio : inicio ?? new Date() },
  })
}

async function negocio(suffix: string, extra: Record<string, unknown> = {}) {
  return db.negocio.create({
    data: {
      nombre: `${prefix}${suffix}`,
      slug: `${prefix}${suffix}`,
      usuario: `${prefix}${suffix}`,
      email: `${prefix}${suffix}@example.test`,
      password: "fixture",
      aprobado: true,
      suspendido: false,
      horarioMode: "simple",
      abiertoManual: true,
      ofreceRetiro: true,
      ofreceDelivery: true,
      deliveryMode: "simple",
      precioDelivery: 500,
      lat: CENTRO.lat,
      lng: CENTRO.lng,
      ubicacionCalibradaEn: new Date(),
      ...extra,
    },
  })
}

async function producto(negocioId: string) {
  return (await db.producto.create({ data: { nombre: `${prefix}producto`, precio: 100, negocioId } })).id
}

function lectura(p: GeoPoint, accuracy = 25) {
  const ahora = Date.now()
  return { lat: p.lat, lng: p.lng, accuracy, capturadaEn: ahora - 2000, enviadaEn: ahora }
}

async function pedir(
  negocioId: string,
  productoId: string,
  opciones: {
    metodo?: "retiro" | "domicilio" | "mesa"
    mesaNumero?: number
    gps?: ReturnType<typeof lectura> | null
    gpsError?: string
    destino?: GeoPoint
    key?: string
    cliente?: string
    hooks?: Parameters<typeof crearPedido>[1]
  } = {}
) {
  const metodo = opciones.metodo ?? "retiro"
  const clienteSuffix = opciones.cliente ?? randomUUID()
  const cliente =
    (await db.cliente.findFirst({ where: { email: `${prefix}${clienteSuffix}@example.test` } })) ??
    (await db.cliente.create({ data: { nombre: `${prefix}${clienteSuffix}`, email: `${prefix}${clienteSuffix}@example.test`, telefono: "" } }))
  const token = await createSession(cliente.id, "cliente")
  const destino = opciones.destino ?? CENTRO
  const body = {
    negocioId,
    items: [{ productoId, cantidad: 1, agregados: [], secciones: {}, ingredientesQuitados: [], talle: "", color: "" }],
    metodoEntrega: metodo,
    metodoPago: "efectivo",
    notas: null,
    direccion: metodo === "domicilio" ? "Calle Falsa 123" : null,
    referencia: null,
    lat: metodo === "domicilio" ? destino.lat : null,
    lng: metodo === "domicilio" ? destino.lng : null,
    mesaId: null,
    mesaNumero: opciones.mesaNumero ?? null,
    empleadoCodigo: null,
    fingerprint: null,
    mesaGeolocation: null,
    ...(opciones.gps ? { ubicacionActual: opciones.gps } : {}),
    ...(opciones.gpsError ? { ubicacionActualError: opciones.gpsError } : {}),
  }
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": randomUUID(),
    cookie: `${SESSION_COOKIE_NAME}=${token}`,
  }
  if (opciones.key) headers["Idempotency-Key"] = opciones.key
  const res = await crearPedido(new NextRequest("http://localhost/api/pedidos", { method: "POST", body: JSON.stringify(body), headers }), opciones.hooks ?? {})
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

async function esperarLockEnConsulta(fragmento: string, timeoutMs = 2500): Promise<boolean> {
  const inicio = Date.now()
  while (Date.now() - inicio < timeoutMs) {
    const filas = await observador.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE $1`,
      `%${fragmento}%`
    )
    if (Number(filas[0]?.n ?? 0) > 0) return true
    await new Promise((r) => setTimeout(r, 20))
  }
  return false
}

async function cleanup() {
  const negocios = await db.negocio.findMany({ where: { slug: { startsWith: prefix } }, select: { id: true } })
  const ids = negocios.map((n) => n.id)
  const clientes = await db.cliente.findMany({ where: { email: { startsWith: prefix } }, select: { id: true } })
  const clienteIds = clientes.map((c) => c.id)
  if (ids.length) {
    await db.legalAcceptance.deleteMany({ where: { userType: "negocio", userId: { in: ids } } })
    await db.evaluacionCobertura.deleteMany({ where: { negocioId: { in: ids } } })
    await db.notificacion.deleteMany({ where: { negocioId: { in: ids } } })
    await db.auditLog.deleteMany({ where: { recursoId: { in: ids } } })
    await db.reservaStock.deleteMany({ where: { negocioId: { in: ids } } })
    await db.pedido.deleteMany({ where: { negocioId: { in: ids } } })
    await db.producto.deleteMany({ where: { negocioId: { in: ids } } })
    await db.negocio.deleteMany({ where: { id: { in: ids } } })
  }
  if (clienteIds.length) {
    await db.sesion.deleteMany({ where: { userId: { in: clienteIds } } })
    await db.cliente.deleteMany({ where: { id: { in: clienteIds } } })
  }
  await db.auditLog.deleteMany({ where: { accion: ACCION_MODO_COBERTURA, userId: ADMIN } })
}

beforeAll(async () => {
  configOriginal = await db.configPlataforma.findUnique({
    where: { clave: PLATFORM_CONFIG_KEY },
    select: { coberturaModo: true, coberturaAdaptacionInicio: true },
  })
  expect(configOriginal).not.toBeNull()
  await cleanup()
})

afterAll(async () => {
  await cleanup()
  if (configOriginal) {
    await db.configPlataforma.update({
      where: { clave: PLATFORM_CONFIG_KEY },
      data: { coberturaModo: configOriginal.coberturaModo, coberturaAdaptacionInicio: configOriginal.coberturaAdaptacionInicio },
    })
  }
  await otroCliente.$disconnect()
  await observador.$disconnect()
})

const dentro = puntoDestino(CENTRO, 3000, 40)
const fuera = puntoDestino(CENTRO, 12000, 40)
const poligonoAlrededor = (centro: GeoPoint) => [45, 135, 225, 315].map((rumbo) => puntoDestino(centro, 1500, rumbo))

function altaP5(nombre: string, marcaEnBody = false) {
  const email = `${prefix}p5-${nombre}@example.test`
  return {
    email,
    registrar: async () => {
      const { POST } = await import("@/app/api/auth/register/route")
      return POST(new NextRequest("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": randomUUID() },
        body: JSON.stringify({
          tipo: "negocio", termsAccepted: "true", nombre_local: `${prefix}p5-${nombre}`,
          usuario: `p5_${randomUUID().replaceAll("-", "").slice(0, 20)}`,
          email, password: "AltaQa!2026", rubro: "negocio", coberturaAltaEnEnforce: marcaEnBody,
        }),
      }))
    },
  }
}

describe("P5 — alta transaccional y autoridad del modo", () => {
  test.each([["OFF", false], ["OBSERVE", false], ["ENFORCE", true]] as const)(
    "cohorte del registro en %s: %s",
    async (modo, marcada) => {
      await setModo(modo)
      const alta = altaP5(modo.toLowerCase(), !marcada)
      expect((await alta.registrar()).status).toBe(200)
      const n = await db.negocio.findUniqueOrThrow({ where: { email: alta.email } })
      expect(n.coberturaAltaEnEnforce).toBe(marcada)
      expect(n.ubicacionCalibradaEn).toBeNull()
      expect(await db.legalAcceptance.count({ where: { userId: n.id, userType: "negocio", source: "register" } })).toBe(1)
      await expect(Promise.resolve(db.negocio.update({
        where: { id: n.id }, data: { coberturaAltaEnEnforce: !marcada },
      }))).rejects.toThrow()
      expect((await db.negocio.findUniqueOrThrow({ where: { id: n.id } })).coberturaAltaEnEnforce).toBe(marcada)
    }
  )

  test.each([[true], [false]])("la cohorte respeta el orden de bloqueo, alta primero=%s", async (altaPrimero) => {
    await setModo("ENFORCE")
    const alta = altaP5(altaPrimero ? "alta-primero" : "transicion-primero")
    const lista = deferred()
    const liberar = deferred()
    let primerTrabajo: Promise<unknown> | undefined
    let registro: Promise<Response> | undefined
    let transicion: ReturnType<typeof cambiarModoCobertura> | undefined
    const pasarAObserve = () => cambiarModoCobertura(db, {
      superAdminId: ADMIN, desde: "ENFORCE", hasta: "OBSERVE", motivo: "Orden de bloqueos en alta P5",
    })
    try {
      primerTrabajo = otroCliente.$transaction(async (tx) => {
        if (altaPrimero) await tx.$executeRaw`LOCK TABLE "legal_acceptances" IN ACCESS EXCLUSIVE MODE`
        else await tx.$executeRaw`LOCK TABLE "audit_logs" IN ACCESS EXCLUSIVE MODE`
        lista.resolve()
        await liberar.promise
      }, { timeout: 20_000 })
      await Promise.race([lista.promise, primerTrabajo])
      if (altaPrimero) {
        registro = alta.registrar()
        expect(await esperarLockEnConsulta('INSERT INTO "public"."legal_acceptances"', 5000)).toBe(true)
        transicion = pasarAObserve()
        expect(await esperarLockEnConsulta("FOR UPDATE", 5000)).toBe(true)
      } else {
        transicion = pasarAObserve()
        expect(await esperarLockEnConsulta('INSERT INTO "public"."audit_logs"', 5000)).toBe(true)
        registro = alta.registrar()
        expect(await esperarLockEnConsulta("FOR SHARE", 5000)).toBe(true)
      }
    } finally {
      liberar.resolve()
      await Promise.allSettled([primerTrabajo, registro, transicion])
    }
    expect((await registro)?.status).toBe(200)
    expect((await transicion)?.modo).toBe("OBSERVE")
    const n = await db.negocio.findUniqueOrThrow({ where: { email: alta.email } })
    expect(n.coberturaAltaEnEnforce).toBe(altaPrimero)
    expect(await db.legalAcceptance.count({ where: { userId: n.id, userType: "negocio" } })).toBe(1)
  })

  test("si falla la aceptación legal revierte el alta", async () => {
    await setModo("ENFORCE")
    const alta = altaP5("legal-rollback")
    const antes = await db.legalAcceptance.count()
    await db.$executeRaw`ALTER TABLE "legal_acceptances" ADD CONSTRAINT qa_p5_bloquear_aceptacion CHECK (source <> 'register') NOT VALID`
    try {
      expect((await alta.registrar()).status).toBe(500)
      expect(await db.negocio.count({ where: { email: alta.email } })).toBe(0)
      expect(await db.legalAcceptance.count()).toBe(antes)
    } finally {
      await db.$executeRaw`ALTER TABLE "legal_acceptances" DROP CONSTRAINT qa_p5_bloquear_aceptacion`
    }
  })

  test("el alta falla cerrada si falta la configuración o el modo es inválido", async () => {
    await setModo("OFF", null)
    const antes = await db.legalAcceptance.count()
    await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { clave: "qa-p5-platform-oculta" } })
    try {
      const alta = altaP5("modo-ausente")
      expect((await alta.registrar()).status).toBe(503)
      expect(await db.negocio.count({ where: { email: alta.email } })).toBe(0)
    } finally {
      await db.configPlataforma.update({ where: { clave: "qa-p5-platform-oculta" }, data: { clave: PLATFORM_CONFIG_KEY } })
    }
    // El CHECK de producción impide este estado. Sólo se simula en la base efímera.
    await db.$executeRaw`ALTER TABLE "config_plataforma" DROP CONSTRAINT "config_plataforma_coberturaModo_check"`
    try {
      await db.configPlataforma.update({
        where: { clave: PLATFORM_CONFIG_KEY },
        data: { coberturaModo: "INVALIDO", coberturaAdaptacionInicio: new Date() },
      })
      const alta = altaP5("modo-invalido")
      expect((await alta.registrar()).status).toBe(503)
      expect(await db.negocio.count({ where: { email: alta.email } })).toBe(0)
      expect(await db.legalAcceptance.count()).toBe(antes)
    } finally {
      await setModo("OFF", null)
      await db.$executeRaw`ALTER TABLE "config_plataforma" ADD CONSTRAINT "config_plataforma_coberturaModo_check" CHECK ("coberturaModo" IN ('OFF', 'OBSERVE', 'ENFORCE'))`
    }
  })
})

describe("P5 — operación comercial de un alta pendiente de confirmar", () => {
  test("descubrimiento, lote, ficha, favoritos, destacados y promociones comparten la decisión", async () => {
    const { GET: listado } = await import("@/app/api/negocios/route")
    const { GET: ficha } = await import("@/app/api/negocios/[slug]/route")
    const { POST: lote } = await import("@/app/api/negocios/cobertura/route")
    const { GET: favoritos } = await import("@/app/api/cliente/favoritos/route")
    const { GET: promociones } = await import("@/app/api/cliente/promociones/route")
    const { GET: destacados } = await import("@/app/api/negocios/promocionados/route")
    const n = await negocio("p5-publico", { ubicacionCalibradaEn: null, coberturaAltaEnEnforce: true, promocionado: true })
    const anterior = await negocio("p5-publico-p1", { ubicacionCalibradaEn: null })
    expect(anterior.coberturaAltaEnEnforce).toBe(false)
    const p = await producto(n.id)
    await db.producto.update({ where: { id: p }, data: { descuentoActivo: true, valorDescuento: 10, stock: true } })
    const cliente = await db.cliente.create({ data: { nombre: "QA", email: `${prefix}p5-favorito@example.test`, telefono: "" } })
    await db.favorito.create({ data: { clienteId: cliente.id, negocioId: n.id } })
    const token = await createSession(cliente.id, "cliente")
    const plataforma = await db.configPlataforma.findUniqueOrThrow({ where: { clave: PLATFORM_CONFIG_KEY } })
    await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { promocionadosActivos: true } })
    const ahora = new Date()
    try {
      for (const modo of ["ENFORCE", "OBSERVE", "OFF", "ENFORCE"] as const) {
        await setModo(modo, ahora)
        const suspendida = modo === "ENFORCE"
        const rLista = await listado(new NextRequest(`http://localhost/api/negocios?search=${prefix}p5-publico`))
        expect(rLista.status).toBe(200)
        const lista = (await rLista.json()) as Array<{ id: string }>
        expect(lista.map((v) => v.id)).toContain(anterior.id)
        expect(lista.some((v) => v.id === n.id)).toBe(!suspendida)

        const rFicha = await ficha(new NextRequest(`http://localhost/api/negocios/${n.slug}`), { params: Promise.resolve({ slug: n.slug }) })
        expect(rFicha.status).toBe(200)
        const directa = await rFicha.json()
        expect(directa.cobertura).toEqual({
          requiereUbicacionParaPedir: modo !== "OFF", configurada: false, pedidosOnlineSuspendidos: suspendida,
        })

        const rFavoritos = await favoritos(new NextRequest("http://localhost/api/cliente/favoritos", {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
        }))
        expect(rFavoritos.status).toBe(200)
        const fav = await rFavoritos.json()
        expect(fav.favoritos).toContainEqual(expect.objectContaining({ id: n.id, pedidosOnlineSuspendidos: suspendida }))

        const rLote = await lote(new NextRequest("http://localhost/api/negocios/cobertura", {
          method: "POST", body: JSON.stringify({ ...CENTRO, negocioIds: [n.id, anterior.id] }),
        }))
        expect(rLote.status).toBe(200)
        const coberturaLote = await rLote.json()
        expect(coberturaLote).toEqual({ modo, estados: { [n.id]: "sin_adaptar", [anterior.id]: "sin_configurar" } })
        const rPromos = await promociones(new NextRequest("http://localhost/api/cliente/promociones"))
        const rDestacados = await destacados()
        expect(rPromos.status).toBe(200)
        expect(rDestacados.status).toBe(200)
        const promos = await rPromos.json()
        const destacadosBody = await rDestacados.json()
        expect(JSON.stringify(promos).includes(p)).toBe(!suspendida)
        expect(destacadosBody.negocios.some((v: { id: string }) => v.id === n.id)).toBe(!suspendida)
        expect(JSON.stringify([lista, directa, fav, coberturaLote, promos, destacadosBody])).not.toContain("coberturaAltaEnEnforce")
      }
    } finally {
      await db.configPlataforma.update({
        where: { clave: PLATFORM_CONFIG_KEY }, data: { promocionadosActivos: plataforma.promocionadosActivos },
      })
    }
  })

  test("rechaza retiro y delivery sin efectos; las pausas conservan cohorte, replay, P1 y cobertura automática", async () => {
    const n = await negocio("p5-orden", { coberturaAltaEnEnforce: true, ubicacionCalibradaEn: null })
    const p = await producto(n.id)
    const key = randomUUID()
    const comun = { gps: lectura(CENTRO), key, cliente: "p5-orden" }
    const inicio = new Date(Date.now() - DIA)
    await setModo("ENFORCE", inicio)
    for (const metodo of ["retiro", "domicilio"] as const) {
      const r = await pedir(n.id, p, { ...comun, metodo })
      expect(r.status).toBe(403)
      expect(r.body.code).toBe("COBERTURA_NEGOCIO_SIN_ADAPTAR")
    }
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(0)
    expect(await db.reservaStock.count({ where: { negocioId: n.id } })).toBe(0)
    expect(await db.movimientoInventario.count({ where: { negocioId: n.id } })).toBe(0)
    expect(await db.movimientoFinanciero.count({ where: { negocioId: n.id } })).toBe(0)

    await setModo("OBSERVE", inicio)
    const creado = await pedir(n.id, p, { ...comun, gps: null })
    expect(creado.status).toBe(201)
    expect(await db.evaluacionCobertura.findFirst({ where: { pedidoId: String(creado.body.id) } })).toMatchObject({
      modo: "OBSERVE", motivo: "negocio_sin_adaptar", resultado: "habria_rechazado",
    })
    await setModo("OFF", inicio)
    expect((await pedir(n.id, p, { metodo: "domicilio" })).status).toBe(201)
    const coberturaOff = await estadoCoberturaDueno(db, n.id)
    expect(coberturaOff.adaptacion).toMatchObject({ sinPlazo: true, vence: null })

    const durantePausa = await negocio("p5-pausa-p1", { ubicacionCalibradaEn: null })
    expect((await estadoCoberturaDueno(db, durantePausa.id)).adaptacion.vence)
      .toBe(new Date(durantePausa.createdAt.getTime() + 14 * DIA).toISOString())
    await setModo("ENFORCE", inicio)
    expect((await pedir(n.id, p, { ...comun, gps: null })).body.id).toBe(creado.body.id)
    const nuevo = await pedir(n.id, p, { gps: lectura(CENTRO) })
    expect(nuevo.body.code).toBe("COBERTURA_NEGOCIO_SIN_ADAPTAR")
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(2)
    expect((await estadoCoberturaDueno(db, durantePausa.id)).adaptacion.vence)
      .toBe(new Date(durantePausa.createdAt.getTime() + 14 * DIA).toISOString())

    await db.negocio.update({ where: { id: n.id }, data: { abiertoManual: false } })
    await calibrarUbicacionNegocio(db, { negocioId: n.id, ...CENTRO })
    const confirmado = await db.negocio.findUniqueOrThrow({ where: { id: n.id } })
    expect(confirmado).toMatchObject({ coberturaAltaEnEnforce: true, aprobado: true, abiertoManual: false, coberturaPoligono: null })
    const cobertura = await estadoCoberturaDueno(db, n.id)
    expect(cobertura).toMatchObject({ confirmada: true, tipo: "automatica", parametros: { radioMetros: 10000 } })
    expect(cobertura.poligono).toHaveLength(32)
    await db.negocio.update({ where: { id: n.id }, data: { abiertoManual: true } })
    expect((await pedir(n.id, p, { gps: lectura(CENTRO) })).status).toBe(201)
  })

  test("un negocio P5 sin confirmar conserva pedidos por mesa en ENFORCE", async () => {
    await setModo("ENFORCE")
    const n = await negocio("p5-mesa", { coberturaAltaEnEnforce: true, ubicacionCalibradaEn: null, rubro: "restaurante", salonActivo: true })
    const p = await producto(n.id)
    const mesa = await db.mesa.create({ data: { negocioId: n.id, numero: 9 } })
    expect(await pedir(n.id, p, { metodo: "mesa", mesaNumero: mesa.numero })).toMatchObject({ status: 201 })
    expect(await db.evaluacionCobertura.count({ where: { negocioId: n.id } })).toBe(0)
  })
})

describe("Compuerta de pedidos por modo", () => {
  test("OFF: retiro sin GPS → 201 histórico, sin evaluación registrada", async () => {
    await setModo("OFF", null)
    const n = await negocio("off")
    const r = await pedir(n.id, await producto(n.id))
    expect(r.status).toBe(201)
    expect(await db.evaluacionCobertura.count({ where: { negocioId: n.id } })).toBe(0)
  })

  test("OBSERVE: GPS denegado → 201 + intento habria_rechazado con pedido, sin coordenadas", async () => {
    await setModo("OBSERVE")
    const n = await negocio("observe")
    const r = await pedir(n.id, await producto(n.id), { gpsError: "denegado" })
    expect(r.status).toBe(201)
    const ev = await db.evaluacionCobertura.findMany({ where: { negocioId: n.id } })
    expect(ev).toHaveLength(1)
    expect(ev[0]).toMatchObject({ resultado: "habria_rechazado", motivo: "gps_denegado", lectura: "denegado", pedidoId: r.body.id, modo: "OBSERVE" })
    expect(Object.keys(ev[0]).some((k) => /lat|lng|direccion|cliente|ip/i.test(k))).toBe(false)
  })

  test("ENFORCE: rechazo sin pedido ni clave consumida; reintento con GPS válido crea; replay sin GPS devuelve el original", async () => {
    await setModo("ENFORCE")
    const n = await negocio("enforce")
    const p = await producto(n.id)
    const key = randomUUID()
    const rechazo = await pedir(n.id, p, { key, cliente: "enf" })
    expect(rechazo.status).toBe(403)
    expect(rechazo.body.code).toBe("COBERTURA_GPS_AUSENTE")
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(0)

    const creado = await pedir(n.id, p, { key, cliente: "enf", gps: lectura(dentro) })
    expect(creado.status).toBe(201)

    const replay = await pedir(n.id, p, { key, cliente: "enf" })
    expect(replay.status).toBe(200)
    expect(replay.body.id).toBe(creado.body.id)
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(1)
    const resultados = (await db.evaluacionCobertura.findMany({ where: { negocioId: n.id }, orderBy: { fecha: "asc" } })).map((e) => e.resultado)
    expect(resultados).toEqual(["rechazado", "permitido", "replay"])
  })

  test("ENFORCE: cliente fuera e impreciso → 403 con su código", async () => {
    await setModo("ENFORCE")
    const n = await negocio("fuera")
    const p = await producto(n.id)
    expect((await pedir(n.id, p, { gps: lectura(fuera) })).body.code).toBe("COBERTURA_CLIENTE_FUERA")
    expect((await pedir(n.id, p, { gps: lectura(dentro, 250) })).body.code).toBe("COBERTURA_GPS_IMPRECISO")
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(0)
  })

  test("ENFORCE: delivery simple exige destino en la cobertura; con zonas decide la zona", async () => {
    await setModo("ENFORCE")
    const simple = await negocio("simple")
    const p = await producto(simple.id)
    const rechazo = await pedir(simple.id, p, { metodo: "domicilio", gps: lectura(dentro), destino: fuera })
    expect(rechazo.status).toBe(403)
    expect(rechazo.body.code).toBe("COBERTURA_DESTINO_FUERA")
    expect((await pedir(simple.id, p, { metodo: "domicilio", gps: lectura(dentro), destino: dentro })).status).toBe(201)

    const zonaLejana = [fuera, puntoDestino(fuera, 2000, 90), puntoDestino(fuera, 2000, 0)].map((q) => ({ lat: q.lat, lng: q.lng }))
    const destinoZona = puntoDestino(fuera, 500, 45)
    const conZonas = await negocio("zonas", {
      deliveryMode: "expert",
      zonaDeliveryActiva: true,
      precioDeliveryDefault: 700,
      zonasDelivery: JSON.stringify([{ id: "z", nombre: "Lejos", precio: 900, puntos: zonaLejana }]),
    })
    const pz = await producto(conZonas.id)
    const creado = await pedir(conZonas.id, pz, { metodo: "domicilio", gps: lectura(dentro), destino: destinoZona })
    expect(creado.status).toBe(201)
    expect(creado.body.precioDelivery).toBe(900)
  })

  test("Adaptación P1: en plazo permitido; vencido rechaza sólo en ENFORCE", async () => {
    await setModo("ENFORCE", new Date(Date.now() - 30 * DIA))
    const vencido = await negocio("vencido", { ubicacionCalibradaEn: null, createdAt: new Date(Date.now() - 60 * DIA) })
    const p = await producto(vencido.id)
    expect((await pedir(vencido.id, p, { gps: lectura(dentro) })).body.code).toBe("COBERTURA_NEGOCIO_SIN_ADAPTAR")
    await setModo("OBSERVE", new Date(Date.now() - 30 * DIA))
    expect((await pedir(vencido.id, p, { gps: lectura(dentro) })).status).toBe(201)
    await setModo("ENFORCE", new Date(Date.now() - 30 * DIA))
    const nuevo = await negocio("nuevo", { ubicacionCalibradaEn: null })
    expect((await pedir(nuevo.id, await producto(nuevo.id))).status).toBe(201)
    const ev = await db.evaluacionCobertura.findFirst({ where: { negocioId: nuevo.id } })
    expect(ev?.motivo).toBe("en_plazo")
  })
})

describe("Concurrencia real (FOR SHARE / FOR UPDATE)", () => {
  test.each([[false], [true]])("retiro revalida bajo bloqueo con stock controlado=%s", async (controlStock) => {
    await setModo("ENFORCE")
    const configuracion = await db.configPlataforma.findUniqueOrThrow({ where: { clave: PLATFORM_CONFIG_KEY } })
    const n = await negocio(`retiro-carrera-${controlStock}`, { rubro: "negocio" })
    const p = await producto(n.id)
    const cliente = `retiro-carrera-${controlStock}`
    if (controlStock) {
      await db.producto.update({ where: { id: p }, data: { controlStock: true, stockCantidad: 4 } })
      await db.configPlataforma.update({ where: { clave: PLATFORM_CONFIG_KEY }, data: { stockReservaModo: "ON" } })
    }
    const key = randomUUID()
    const listo = deferred()
    const liberar = deferred()
    const escritor = otroCliente.$transaction(async (tx) => {
      await tx.negocio.update({ where: { id: n.id }, data: { ofreceRetiro: false } })
      listo.resolve()
      await liberar.promise
    }, { timeout: 15_000 })
    const pendiente = pedir(n.id, p, {
      key, cliente, gps: lectura(dentro),
      hooks: { beforeIdempotencyPrecheck: () => listo.promise },
    })
    try {
      try {
        expect(await esperarLockEnConsulta('FROM "negocios"')).toBe(true)
      } finally {
        liberar.resolve()
        await escritor
      }
      const rechazo = await pendiente
      expect(rechazo.status).toBe(409)
      expect(rechazo.body.code).toBe("CONFIGURACION_NEGOCIO_CAMBIO")
      expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(0)
      expect(await db.reservaStock.count({ where: { negocioId: n.id } })).toBe(0)
      expect(await db.movimientoInventario.count({ where: { negocioId: n.id } })).toBe(0)
      if (controlStock) expect((await db.producto.findUniqueOrThrow({ where: { id: p } })).stockCantidad).toBe(4)
      const historico = await pedir(n.id, p, { key, cliente, gps: lectura(dentro) })
      expect(historico).toEqual({ status: 400, body: { error: "El negocio no ofrece retiro" } })
      await otroCliente.negocio.update({ where: { id: n.id }, data: { ofreceRetiro: true } })
      expect((await pedir(n.id, p, { key, cliente, gps: lectura(dentro) })).status).toBe(201)
      expect(await db.reservaStock.count({ where: { negocioId: n.id } })).toBe(controlStock ? 1 : 0)
    } finally {
      if (controlStock) {
        await db.configPlataforma.update({
          where: { clave: PLATFORM_CONFIG_KEY }, data: { stockReservaModo: configuracion.stockReservaModo },
        })
      }
    }
  })

  test("OFF conserva la decisión histórica de retiro aunque un escritor cambie su disponibilidad", async () => {
    await setModo("OFF", null)
    const n = await negocio("retiro-off")
    const p = await producto(n.id)
    const pedido = await pedir(n.id, p, {
      hooks: {
        beforeIdempotencyPrecheck: async () => {
          await otroCliente.negocio.update({ where: { id: n.id }, data: { ofreceRetiro: false } })
        },
      },
    })
    expect(pedido.status).toBe(201)
    expect(await db.evaluacionCobertura.count({ where: { negocioId: n.id } })).toBe(0)
  })

  test("OFF → OBSERVE espera al pedido en curso; ningún pedido posterior queda con OFF", async () => {
    await setModo("OFF", null)
    await db.auditLog.deleteMany({ where: { accion: ACCION_MODO_COBERTURA } })
    const n = await negocio("modo-carrera")
    const p = await producto(n.id)
    const pausa = deferred()
    const enPausa = deferred()
    const pedidoA = pedir(n.id, p, {
      hooks: {
        afterCoberturaEvaluada: async () => {
          enPausa.resolve()
          await pausa.promise
        },
      },
    })
    await enPausa.promise
    const cambio = cambiarModoCobertura(otroCliente, { superAdminId: ADMIN, desde: "OFF", hasta: "OBSERVE", motivo: "Prueba de concurrencia real" })
    expect(await esperarLockEnConsulta("config_plataforma")).toBe(true)
    pausa.resolve()
    expect((await pedidoA).status).toBe(201)
    expect((await cambio).modo).toBe("OBSERVE")
    expect(await db.evaluacionCobertura.count({ where: { negocioId: n.id } })).toBe(0) // A decidió en OFF, antes del cambio

    const b = await pedir(n.id, p, { gpsError: "denegado" })
    expect(b.status).toBe(201)
    expect(await db.evaluacionCobertura.count({ where: { negocioId: n.id, resultado: "habria_rechazado" } })).toBe(1)
  })

  test("pedidos concurrentes del mismo negocio NO se serializan; la calibración espera al pedido en curso", async () => {
    await setModo("OBSERVE")
    const n = await negocio("compartido")
    const p = await producto(n.id)
    const pausa = deferred()
    const enPausa = deferred()
    const pedidoA = pedir(n.id, p, {
      gps: lectura(dentro),
      hooks: {
        afterCoberturaEvaluada: async () => {
          enPausa.resolve()
          await pausa.promise
        },
      },
    })
    await enPausa.promise
    // B completa mientras A sigue sosteniendo FOR SHARE sobre la misma fila.
    const b = await pedir(n.id, p, { gps: lectura(dentro) })
    expect(b.status).toBe(201)
    const calibracion = calibrarUbicacionNegocio(otroCliente, { negocioId: n.id, lat: dentro.lat, lng: dentro.lng })
    expect(await esperarLockEnConsulta("FOR UPDATE")).toBe(true)
    pausa.resolve()
    expect((await pedidoA).status).toBe(201)
    expect((await calibracion).tipo).toBe("cambio")
  })

  test("dos calibraciones simultáneas nunca superan el límite de 3 cambios", async () => {
    const n = await negocio("limite")
    await db.cambioUbicacionNegocio.createMany({
      data: [
        { negocioId: n.id, tipo: "cambio", distanciaMetros: 600 },
        { negocioId: n.id, tipo: "cambio", distanciaMetros: 600 },
      ],
    })
    const a = puntoDestino(CENTRO, 800, 0)
    const b = puntoDestino(CENTRO, 800, 180)
    const resultados = await Promise.allSettled([
      calibrarUbicacionNegocio(db, { negocioId: n.id, lat: a.lat, lng: a.lng }),
      calibrarUbicacionNegocio(otroCliente, { negocioId: n.id, lat: b.lat, lng: b.lng }),
    ])
    const ok = resultados.filter((r) => r.status === "fulfilled")
    const rechazados = resultados.filter((r) => r.status === "rejected") as PromiseRejectedResult[]
    expect(ok).toHaveLength(1)
    expect(rechazados).toHaveLength(1)
    expect(rechazados[0].reason).toBeInstanceOf(CoberturaServicioError)
    expect((rechazados[0].reason as CoberturaServicioError).code).toBe("UBICACION_LIMITE_CAMBIOS")
    expect(await db.cambioUbicacionNegocio.count({ where: { negocioId: n.id, tipo: "cambio" } })).toBe(3)
  })
})

describe("Calibración y cobertura atómicas", () => {
  test("dos sesiones con la misma versión detectan el conflicto incluso dentro del mismo milisegundo", async () => {
    const ahora = new Date()
    const n = await negocio("version-sesiones", { ubicacionCalibradaEn: ahora })
    const version = versionCobertura(n)
    const a = puntoDestino(CENTRO, 800, 0)
    const b = puntoDestino(CENTRO, 800, 180)
    const resultados = await Promise.allSettled([
      calibrarUbicacionNegocio(db, { negocioId: n.id, ...a, version, ahora: () => ahora }),
      calibrarUbicacionNegocio(otroCliente, { negocioId: n.id, ...b, version, ahora: () => ahora }),
    ])
    const aplicado = resultados.find((r) => r.status === "fulfilled")
    const rechazado = resultados.find((r) => r.status === "rejected")
    expect(aplicado?.value.tipo).toBe("cambio")
    expect(rechazado?.reason).toMatchObject({ code: "CONFIGURACION_DESACTUALIZADA", status: 409 })
    const vigente = await estadoCoberturaDueno(db, n.id)
    expect(vigente.version).not.toBe(version)
    expect(vigente.ubicacion?.lat).toBe(aplicado?.value.negocio.lat ?? NaN)
    expect(await db.cambioUbicacionNegocio.count({ where: { negocioId: n.id } })).toBe(1)
  })

  test("personalización inválida revierte todo y el polígono corregido se guarda con la nueva ubicación", async () => {
    const n = await negocio("reparacion", { coberturaPoligono: JSON.stringify(poligonoAlrededor(CENTRO)), coberturaActualizadaEn: new Date() })
    const version = versionCobertura(n)
    const nueva = puntoDestino(CENTRO, 3000, 90)
    await expect(calibrarUbicacionNegocio(db, {
      negocioId: n.id, ...nueva, version, cobertura: { accion: "personalizar", poligono: poligonoAlrededor(CENTRO) },
    })).rejects.toMatchObject({ code: "COBERTURA_INVALIDA" })
    const intacto = await estadoCoberturaDueno(db, n.id)
    expect(intacto.ubicacion).toEqual(CENTRO)
    expect(intacto.version).toBe(version)
    expect(await db.cambioUbicacionNegocio.count({ where: { negocioId: n.id } })).toBe(0)
    const r = await calibrarUbicacionNegocio(db, {
      negocioId: n.id, ...nueva, version, cobertura: { accion: "personalizar", poligono: poligonoAlrededor(nueva) },
    })
    expect(r.coberturaAccion).toBe("personalizada_nueva")
    const final = await estadoCoberturaDueno(db, n.id)
    expect(final.ubicacion?.lat ?? NaN).toBeCloseTo(nueva.lat, 9)
    expect(final.ubicacion?.lng ?? NaN).toBeCloseTo(nueva.lng, 9)
    expect(final.version).not.toBe(version)
    expect(final.invalida).toBe(false)
    expect(final.poligono).toHaveLength(4)
    expect(await db.cambioUbicacionNegocio.count({ where: { negocioId: n.id, coberturaAccion: "personalizada_nueva" } })).toBe(1)
  })

  test("personalizada inválida con la nueva ubicación → 409 sin escribir; restablecer en la misma solicitud → atómico", async () => {
    const cuadrado = [
      puntoDestino(CENTRO, 1500, 45),
      puntoDestino(CENTRO, 1500, 135),
      puntoDestino(CENTRO, 1500, 225),
      puntoDestino(CENTRO, 1500, 315),
    ].map((q) => ({ lat: Math.round(q.lat * 1e6) / 1e6, lng: Math.round(q.lng * 1e6) / 1e6 }))
    const n = await negocio("atomica", { coberturaPoligono: JSON.stringify(cuadrado), coberturaActualizadaEn: new Date() })
    const nueva = puntoDestino(CENTRO, 3000, 90)
    await expect(calibrarUbicacionNegocio(db, { negocioId: n.id, lat: nueva.lat, lng: nueva.lng })).rejects.toMatchObject({
      code: "COBERTURA_INVALIDA_CON_NUEVA_UBICACION",
    })
    const sinCambios = await db.negocio.findUniqueOrThrow({ where: { id: n.id } })
    expect(sinCambios.lat).toBe(CENTRO.lat)
    expect(sinCambios.coberturaPoligono).not.toBeNull()
    expect(await db.cambioUbicacionNegocio.count({ where: { negocioId: n.id } })).toBe(0)

    const r = await calibrarUbicacionNegocio(db, { negocioId: n.id, lat: nueva.lat, lng: nueva.lng, cobertura: { accion: "restablecer" } })
    expect(r).toMatchObject({ tipo: "cambio", coberturaAccion: "restablecida" })
    const final = await db.negocio.findUniqueOrThrow({ where: { id: n.id } })
    expect(final.coberturaPoligono).toBeNull()
    expect(final.lat).toBeCloseTo(nueva.lat, 9)
    const auditoria = await db.auditLog.findFirst({ where: { recursoId: n.id, accion: "negocio.ubicacion_cambiada" } })
    expect(auditoria?.detalle).not.toContain(String(nueva.lat).slice(0, 7))
  })

  test("re-confirmación sin cambio efectivo (< 1 m) no escribe nada", async () => {
    const n = await negocio("igual")
    const r = await calibrarUbicacionNegocio(db, { negocioId: n.id, lat: CENTRO.lat, lng: CENTRO.lng })
    expect(r.sinCambios).toBe(true)
    expect(await db.cambioUbicacionNegocio.count({ where: { negocioId: n.id } })).toBe(0)
  })
})

describe("Cambio de modo (P1/P3)", () => {
  test("carrito abierto en OFF: ENFORCE rechaza GPS ausente y permite el reintento manual con la misma clave", async () => {
    await setModo("OFF", null)
    const n = await negocio("carrito-off")
    const p = await producto(n.id)
    const key = randomUUID()
    const intento = await pedir(n.id, p, {
      key, cliente: "carrito-off",
      hooks: {
        beforeIdempotencyPrecheck: async () => {
          await setModo("OBSERVE", new Date(Date.now() - 8 * DIA))
          await setModo("ENFORCE", new Date(Date.now() - 8 * DIA))
        },
      },
    })
    expect(intento.status).toBe(403)
    expect(intento.body.code).toBe("COBERTURA_GPS_AUSENTE")
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(0)
    const reintento = await pedir(n.id, p, { key, cliente: "carrito-off", gps: lectura(dentro) })
    expect(reintento.status).toBe(201)
  })

  test("el inicio se fija una vez; alternar no lo reinicia; ENFORCE exige 7 días efectivos y precondiciones", async () => {
    await setModo("OFF", null)
    await db.auditLog.deleteMany({ where: { accion: ACCION_MODO_COBERTURA } })
    const t0 = Date.now() + DIA
    const reloj = (dias: number) => () => new Date(t0 + dias * DIA)
    const base = { superAdminId: ADMIN, motivo: "Activación de prueba controlada" }
    const r1 = await cambiarModoCobertura(db, { ...base, desde: "OFF", hasta: "OBSERVE", ahora: reloj(0) })
    expect(r1.adaptacionInicio?.getTime()).toBe(t0)
    await cambiarModoCobertura(db, { ...base, desde: "OBSERVE", hasta: "OFF", ahora: reloj(2) })
    const r3 = await cambiarModoCobertura(db, { ...base, desde: "OFF", hasta: "OBSERVE", ahora: reloj(3) })
    expect(r3.adaptacionInicio?.getTime()).toBe(t0)
    await expect(cambiarModoCobertura(db, { ...base, desde: "OBSERVE", hasta: "ENFORCE", confirmaPrecondiciones: true, ahora: reloj(7.9) })).rejects.toMatchObject({ code: "OBSERVE_INSUFICIENTE" })
    await expect(cambiarModoCobertura(db, { ...base, desde: "OBSERVE", hasta: "ENFORCE", ahora: reloj(9) })).rejects.toMatchObject({ code: "PRECONDICIONES_NO_CONFIRMADAS" })
    const enforce = await cambiarModoCobertura(db, { ...base, desde: "OBSERVE", hasta: "ENFORCE", confirmaPrecondiciones: true, ahora: reloj(9) })
    expect(enforce.modo).toBe("ENFORCE")
    await expect(cambiarModoCobertura(db, { ...base, desde: "OBSERVE", hasta: "OFF", ahora: reloj(9.5) })).rejects.toMatchObject({ code: "MODO_DESACTUALIZADO" })
    const vuelta = await cambiarModoCobertura(db, { ...base, desde: "ENFORCE", hasta: "OBSERVE", ahora: reloj(10) })
    expect(vuelta.adaptacionInicio?.getTime()).toBe(t0)
    await cambiarModoCobertura(db, { ...base, desde: "OBSERVE", hasta: "OFF", ahora: reloj(11) })
    await expect(cambiarModoCobertura(db, { ...base, desde: "OFF", hasta: "ENFORCE", confirmaPrecondiciones: true, ahora: reloj(12) })).rejects.toMatchObject({ code: "TRANSICION_NO_PERMITIDA" })
  })
})

describe("Idempotencia y métricas de intentos comerciales", () => {
  test("dos replays tras cambiar la cobertura y el modo no duplican el pedido ni entran en el porcentaje de OBSERVE", async () => {
    await setModo("OBSERVE")
    const antes = await resumenCobertura(db, { dias: 1 })
    const zona = JSON.stringify([{ id: "zona", nombre: "Centro", precio: 900, puntos: poligonoAlrededor(CENTRO) }])
    const n = await negocio("metricas-review", { deliveryMode: "expert", zonaDeliveryActiva: true, zonasDelivery: zona })
    const p = await producto(n.id)
    const key = randomUUID()
    const creado = await pedir(n.id, p, { key, cliente: "metricas-review" })
    expect(creado.status).toBe(201)
    await db.negocio.update({ where: { id: n.id }, data: { coberturaPoligono: JSON.stringify(poligonoAlrededor(CENTRO)) } })
    const replayObserve = await pedir(n.id, p, { key, cliente: "metricas-review", gps: lectura(dentro) })
    expect(replayObserve.status).toBe(200)
    expect(replayObserve.body.id).toBe(creado.body.id)

    await setModo("ENFORCE")
    const replayEnforce = await pedir(n.id, p, { key, cliente: "metricas-review" })
    expect(replayEnforce.status).toBe(200)
    expect(replayEnforce.body.id).toBe(creado.body.id)
    expect((await pedir(n.id, p, { gps: lectura(dentro) })).body.code).toBe("COBERTURA_CLIENTE_FUERA")
    expect((await pedir(n.id, p, { metodo: "domicilio", destino: fuera })).status).toBe(400)

    const despues = await resumenCobertura(db, { dias: 1 })
    expect(despues).toMatchObject({
      intentos: antes.intentos + 5,
      pedidosEfectivos: antes.pedidosEfectivos + 1,
      replays: antes.replays + 2,
      rechazosComerciales: antes.rechazosComerciales + 1,
      rechazosHistoricos: antes.rechazosHistoricos + 1,
      pedidosNuevosObserve: antes.pedidosNuevosObserve + 1,
      pedidosHabriaRechazadoObserve: antes.pedidosHabriaRechazadoObserve + 1,
      porcentajeHabriaRechazado: Math.round((antes.pedidosHabriaRechazadoObserve + 1) / (antes.pedidosNuevosObserve + 1) * 1000) / 10,
    })
    expect(despues.porMotivo).toContainEqual(expect.objectContaining({ resultado: "rechazado_historico", motivo: "destino_fuera_zona" }))
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(1)
  })

  test("los replays conservan los rechazos históricos de retiro y delivery deshabilitados", async () => {
    await setModo("ENFORCE")
    const n = await negocio("replay-disponibilidad")
    const p = await producto(n.id)
    const retiroKey = randomUUID()
    const deliveryKey = randomUUID()
    const cliente = "replay-disponibilidad"
    expect((await pedir(n.id, p, { key: retiroKey, cliente, gps: lectura(CENTRO) })).status).toBe(201)
    expect((await pedir(n.id, p, { key: deliveryKey, cliente, gps: lectura(CENTRO), metodo: "domicilio" })).status).toBe(201)
    await db.negocio.update({ where: { id: n.id }, data: { ofreceRetiro: false, ofreceDelivery: false } })
    expect(await pedir(n.id, p, { key: retiroKey, cliente })).toEqual({ status: 400, body: { error: "El negocio no ofrece retiro" } })
    expect(await pedir(n.id, p, { key: deliveryKey, cliente, metodo: "domicilio" })).toEqual({ status: 400, body: { error: "El negocio no ofrece delivery" } })
    expect(await db.pedido.count({ where: { negocioId: n.id } })).toBe(2)
    expect(await db.evaluacionCobertura.count({ where: { negocioId: n.id, resultado: "replay" } })).toBe(0)
  })

  test("la actividad histórica de un negocio que ya no existe sólo queda en totales agregados", async () => {
    const antes = await resumenCobertura(db, { dias: 1 })
    const eliminada = await db.evaluacionCobertura.create({
      data: {
        negocioId: randomUUID(), modo: "ENFORCE", metodo: "retiro", resultado: "rechazado",
        motivo: "cliente_fuera", lectura: "valida", negocioConfigurado: true,
      },
    })
    try {
      const despues = await resumenCobertura(db, { dias: 1 })
      expect(despues.intentos).toBe(antes.intentos + 1)
      expect(JSON.stringify(despues)).not.toContain(eliminada.negocioId)
    } finally {
      await db.evaluacionCobertura.delete({ where: { id: eliminada.id } })
    }
  })
})

describe("Simulación temporal de QA contra la base efímera", () => {
  test("plan de solo lectura, intervalo simulado, verificación de identidad y restauración exacta", async () => {
    await setModo("OFF", null)
    await db.auditLog.deleteMany({ where: { accion: ACCION_MODO_COBERTURA, userId: ADMIN } })
    const destino = new URL(testDatabaseUrl)
    const base = destino.pathname.slice(1)
    const puerto = Number(destino.port || "5432")
    const slug = `qa-t7-f18-${randomUUID()}`
    const n = await negocio("fechas-qa", { slug, ubicacionCalibradaEn: null })
    const cambio = { superAdminId: ADMIN, motivo: "Prueba local de simulación de fechas" }
    try {
      await cambiarModoCobertura(db, { ...cambio, desde: "OFF", hasta: "OBSERVE" })
      const original = await db.configPlataforma.findUniqueOrThrow({ where: { clave: PLATFORM_CONFIG_KEY } })
      const plan = await prepararPlan(db, base, puerto, slug)
      expect(plan.original.inicio).toBe(original.coberturaAdaptacionInicio?.toISOString() ?? "")
      expect((await db.negocio.findUniqueOrThrow({ where: { id: n.id } })).createdAt).toEqual(n.createdAt)
      expect(await db.auditLog.count({ where: { id: { in: plan.auditoriaIds } } })).toBe(0)
      await expect(ejecutarPlan(db, base, puerto, { ...plan, identidad: { ...plan.identidad, oid: "0" } }, "aplicar"))
        .rejects.toThrow("otra base PostgreSQL")
      await ejecutarPlan(db, base, puerto, plan, "aplicar")
      await expect(ejecutarPlan(db, base, puerto, plan, "aplicar")).rejects.toThrow("El estado actual difiere")
      expect((await resumenCobertura(db, { dias: 1 })).diasObserveEfectivos).toBeGreaterThanOrEqual(7)
      expect((await estadoCoberturaDueno(db, n.id)).adaptacion.vencida).toBe(true)
      await cambiarModoCobertura(db, { ...cambio, desde: "OBSERVE", hasta: "ENFORCE", confirmaPrecondiciones: true })
      await expect(ejecutarPlan(db, base, puerto, plan, "restaurar")).rejects.toThrow("Activá OBSERVE")
      await cambiarModoCobertura(db, { ...cambio, desde: "ENFORCE", hasta: "OBSERVE" })
      await ejecutarPlan(db, base, puerto, plan, "restaurar")
      expect((await db.configPlataforma.findUniqueOrThrow({ where: { clave: PLATFORM_CONFIG_KEY } })).coberturaAdaptacionInicio)
        .toEqual(original.coberturaAdaptacionInicio)
      expect((await db.negocio.findUniqueOrThrow({ where: { id: n.id } })).createdAt).toEqual(n.createdAt)
      expect(await db.auditLog.count({ where: { id: { in: plan.auditoriaIds } } })).toBe(0)
      expect(await db.auditLog.count({ where: { accion: ACCION_MODO_COBERTURA, userId: ADMIN } })).toBe(3)
      expect((await estadoCoberturaDueno(db, n.id)).adaptacion.vencida).toBe(false)
    } finally {
      await db.notificacion.deleteMany({ where: { negocioId: n.id } })
      await db.negocio.delete({ where: { id: n.id } })
    }
  })
})

describe("Control acumulado: la excepción concede UN cambio extra (§2.6)", () => {
  test("3 cambios → 429; excepción → exactamente 1 cambio más; el siguiente vuelve a 429", async () => {
    const n = await negocio("excepcion")
    let actual = CENTRO
    const mover = async () => {
      actual = puntoDestino(actual, 1500, 90)
      return calibrarUbicacionNegocio(db, { negocioId: n.id, lat: actual.lat, lng: actual.lng })
    }
    for (let i = 0; i < 3; i++) expect((await mover()).tipo).toBe("cambio")
    await expect(mover()).rejects.toMatchObject({ status: 429 })
    const { concederExcepcionUbicacion } = await import("@/lib/cobertura-servicio")
    await expect(concederExcepcionUbicacion(db, { negocioId: n.id, superAdminId: ADMIN, motivo: "corto" })).rejects.toMatchObject({ code: "MOTIVO_INVALIDO" })
    await concederExcepcionUbicacion(db, { negocioId: n.id, superAdminId: ADMIN, motivo: "Mudanza verificada por soporte" })
    expect((await mover()).tipo).toBe("cambio")
    await expect(mover()).rejects.toMatchObject({ status: 429 })
    // Los intentos rechazados no dejaron registros ni movieron el negocio.
    expect(await db.cambioUbicacionNegocio.count({ where: { negocioId: n.id, tipo: "cambio" } })).toBe(4)
  })
})

describe("Endpoints públicos de descubrimiento", () => {
  test("lote de exploración: validación, no-store, sólo negocios visibles, sin polígonos", async () => {
    const { GET: modoGet, POST: lote } = await import("@/app/api/negocios/cobertura/route")
    await setModo("OBSERVE")
    const confirmado = await negocio("explora-ok")
    const sinConfirmar = await negocio("explora-sin", { ubicacionCalibradaEn: null })
    const suspendido = await negocio("explora-susp", { suspendido: true })
    const llamar = (body: unknown) =>
      lote(new NextRequest("http://localhost/api/negocios/cobertura", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }))

    expect((await llamar({ lat: 200, lng: 0, negocioIds: [confirmado.id] })).status).toBe(400)
    expect((await llamar({ lat: CENTRO.lat, lng: CENTRO.lng, negocioIds: [] })).status).toBe(400)
    expect((await llamar({ lat: CENTRO.lat, lng: CENTRO.lng, negocioIds: Array.from({ length: 51 }, (_, i) => `x${i}`) })).status).toBe(400)

    const res = await llamar({ lat: dentro.lat, lng: dentro.lng, negocioIds: [confirmado.id, sinConfirmar.id, suspendido.id, "inexistente"] })
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toContain("no-store")
    const json = (await res.json()) as { modo: string; estados: Record<string, string> }
    expect(json.modo).toBe("OBSERVE")
    expect(json.estados).toEqual({ [confirmado.id]: "dentro", [sinConfirmar.id]: "sin_configurar" })
    expect(JSON.stringify(json)).not.toContain("poligono")

    const lejos = puntoDestino(CENTRO, 15000, 0)
    const fuera = (await (await llamar({ lat: lejos.lat, lng: lejos.lng, negocioIds: [confirmado.id] })).json()) as { estados: Record<string, string> }
    expect(fuera.estados[confirmado.id]).toBe("fuera")

    const modo = await modoGet()
    expect(((await modo.json()) as { modo: string }).modo).toBe("OBSERVE")
  })

  test("ENFORCE oculta del listado al negocio sin ubicación con plazo vencido; el acceso directo sigue con aviso (sólo booleanos)", async () => {
    const { GET: listado } = await import("@/app/api/negocios/route")
    const { GET: ficha } = await import("@/app/api/negocios/[slug]/route")
    const vencido = await negocio("enforce-vencido", { ubicacionCalibradaEn: null, createdAt: new Date(Date.now() - 60 * DIA) })
    const confirmado = await negocio("enforce-ok")
    await setModo("ENFORCE", new Date(Date.now() - 30 * DIA))
    const lista = (await (await listado(new NextRequest(`http://localhost/api/negocios?search=${prefix}enforce`))).json()) as Array<{ id: string }>
    const ids = lista.map((n) => n.id)
    expect(ids).toContain(confirmado.id)
    expect(ids).not.toContain(vencido.id)

    const res = await ficha(new NextRequest(`http://localhost/api/negocios/${vencido.slug}`), { params: Promise.resolve({ slug: vencido.slug }) })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { cobertura: Record<string, unknown> }
    expect(body.cobertura).toEqual({ requiereUbicacionParaPedir: true, configurada: false, pedidosOnlineSuspendidos: true })

    await setModo("OBSERVE", new Date(Date.now() - 30 * DIA))
    const listaObserve = (await (await listado(new NextRequest(`http://localhost/api/negocios?search=${prefix}enforce`))).json()) as Array<{ id: string }>
    expect(listaObserve.map((n) => n.id)).toContain(vencido.id)
  })
})
