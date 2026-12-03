// T7-F18-A (F-T7-19, F-T7-25) — GET /api/negocio/delivery-zonas (cotización
// pública del checkout). Ruta REAL con la base simulada: la respuesta debe
// coincidir con la autoridad comercial única (`resolveDeliveryQuote`, la que
// usa POST /api/pedidos al cobrar), respetar la visibilidad pública del
// negocio, validar slug y coordenadas y devolver sólo lo necesario para
// cotizar. La autoridad efectiva del proxy (acceso sin sesión de negocio sólo
// para este GET exacto) se prueba en src/proxy.test.ts.
import { describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"

const zonaCentro = { id: "z1", nombre: "Centro", precio: 500.555, color: "#f00", puntos: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }, { lat: 1, lng: 0 }] }
const visible = { aprobado: true, suspendido: false }

const NEGOCIOS: Record<string, Record<string, unknown>> = {
  "sin-delivery": { ...visible, ofreceDelivery: false, deliveryMode: "", precioDelivery: 0, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: "[]" },
  simple: { ...visible, ofreceDelivery: true, deliveryMode: "simple", precioDelivery: 350, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: "[]" },
  "experto-inactivo": { ...visible, ofreceDelivery: true, deliveryMode: "expert", precioDelivery: 350, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: JSON.stringify([zonaCentro]) },
  "experto-sin-zonas": { ...visible, ofreceDelivery: true, deliveryMode: "expert", precioDelivery: 0, precioDeliveryDefault: 275.255, zonaDeliveryActiva: true, zonasDelivery: "[]" },
  experto: { ...visible, ofreceDelivery: true, deliveryMode: "expert", precioDelivery: 0, precioDeliveryDefault: 600, zonaDeliveryActiva: true, zonasDelivery: JSON.stringify([zonaCentro]) },
  "no-aprobado": { aprobado: false, suspendido: false, ofreceDelivery: true, deliveryMode: "simple", precioDelivery: 350, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: "[]" },
  suspendido: { aprobado: true, suspendido: true, ofreceDelivery: true, deliveryMode: "simple", precioDelivery: 350, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: "[]" },
}

let selectRecibido: Record<string, unknown> | null = null
let consultas = 0
let escrituras = 0
mock.module("@/lib/db", () => ({
  db: {
    negocio: {
      findUnique: async (args: { where: { slug: string }; select: Record<string, unknown> }) => {
        consultas++
        selectRecibido = args.select
        const n = NEGOCIOS[args.where.slug]
        return n ? { id: `id-${args.where.slug}`, ...n } : null
      },
      update: async () => {
        escrituras++
      },
    },
    pedido: {
      create: async () => {
        escrituras++
      },
    },
  },
}))

const { GET } = await import("./route")
const { resolveDeliveryQuote } = await import("@/lib/delivery-coverage")

async function consultarUrl(query: string) {
  const res = await GET(new NextRequest(`http://localhost/api/negocio/delivery-zonas?${query}`))
  return { status: res.status, body: await res.json(), cache: res.headers.get("cache-control") }
}
const consultar = (slug: string, lat: string | number, lng: string | number) => consultarUrl(`slug=${encodeURIComponent(slug)}&lat=${lat}&lng=${lng}`)

describe("T7-F18-A — cotización pública = autoridad comercial", () => {
  test("lee zonaDeliveryActiva y la visibilidad pública (aprobado/suspendido)", async () => {
    await consultar("simple", 0, 0)
    expect(selectRecibido?.zonaDeliveryActiva).toBe(true)
    expect(selectRecibido?.aprobado).toBe(true)
    expect(selectRecibido?.suspendido).toBe(true)
  })

  test("sin delivery", async () => {
    expect((await consultar("sin-delivery", 0, 0)).body).toEqual({ delivery: false, reason: "no_delivery" })
  })

  test("modo simple: precio plano", async () => {
    expect((await consultar("simple", 50, 50)).body).toEqual({ delivery: true, precioDelivery: 350, mode: "simple", zonaNombre: null })
  })

  test("experto con zonas inactivas: precio plano", async () => {
    expect((await consultar("experto-inactivo", 50, 50)).body).toEqual({ delivery: true, precioDelivery: 350, mode: "simple", zonaNombre: null })
  })

  test("experto activo sin zonas: precio predeterminado redondeado", async () => {
    expect((await consultar("experto-sin-zonas", 0, 0)).body).toEqual({ delivery: true, precioDelivery: 275.26, mode: "expert", zonaNombre: null })
  })

  test("experto dentro de zona: precio de zona redondeado y nombre (sin id ni geometría)", async () => {
    expect((await consultar("experto", 0.5, 0.5)).body).toEqual({ delivery: true, precioDelivery: 500.56, mode: "expert", zonaNombre: "Centro" })
  })

  test("experto fuera de zona: mismo formato que usa el carrito para pasar a retiro", async () => {
    expect((await consultar("experto", 50, 50)).body).toEqual({ delivery: false, reason: "outside_zones", mode: "expert" })
  })

  test("cada respuesta coincide con resolveDeliveryQuote (lo que se cobra)", async () => {
    for (const slug of ["sin-delivery", "simple", "experto-inactivo", "experto-sin-zonas", "experto"]) {
      for (const [lat, lng] of [[0.5, 0.5], [50, 50], [0, 0.5], [1, 0.5]]) {
        const { body } = await consultar(slug, lat, lng)
        const quote = resolveDeliveryQuote(NEGOCIOS[slug] as never, lat, lng)
        expect(body.delivery).toBe(quote.delivery)
        if (quote.delivery) expect(body.precioDelivery).toBe(quote.precioDelivery)
      }
    }
  })
})

describe("T7-F18-A (F-T7-25) — seguridad de la consulta pública", () => {
  test("sólo lectura: nunca escribe ni crea pedidos", async () => {
    escrituras = 0
    await consultar("experto", 0.5, 0.5)
    await consultar("simple", 0, 0)
    expect(escrituras).toBe(0)
  })

  test("devuelve sólo campos de cotización: nada de zonas, ids, configuración ni datos del negocio", async () => {
    const permitidas = new Set(["delivery", "precioDelivery", "mode", "zonaNombre", "reason"])
    for (const slug of ["sin-delivery", "simple", "experto-inactivo", "experto-sin-zonas", "experto"]) {
      for (const [lat, lng] of [[0.5, 0.5], [50, 50]]) {
        const { body, cache } = await consultar(slug, lat, lng)
        expect(Object.keys(body).every((k) => permitidas.has(k))).toBe(true)
        expect(cache).toBe("private, no-store")
      }
    }
  })

  test("negocio no aprobado o suspendido → 404 (misma visibilidad que el catálogo público)", async () => {
    expect((await consultar("no-aprobado", 0, 0)).status).toBe(404)
    expect((await consultar("suspendido", 0, 0)).status).toBe(404)
    expect((await consultar("no-existe", 0, 0)).status).toBe(404)
  })

  test("coordenadas inválidas → 400 sin consultar la base", async () => {
    consultas = 0
    for (const [lat, lng] of [["abc", "0"], ["0", "Infinity"], ["95", "0"], ["0", "181"], ["12abc", "0"], ["", "0"], ["0x10", "0"], ["NaN", "0"]]) {
      const r = await consultar("simple", lat, lng)
      expect(r.status).toBe(400)
      expect(r.cache).toBe("private, no-store")
    }
    expect((await consultarUrl("slug=simple&lng=0")).status).toBe(400)
    expect(consultas).toBe(0)
  })

  test("slug inválido → 400 sin consultar la base", async () => {
    consultas = 0
    for (const slug of ["../config", "a b", "x".repeat(161), ""]) {
      expect((await consultar(slug, 0, 0)).status).toBe(400)
    }
    expect((await consultarUrl("lat=0&lng=0")).status).toBe(400)
    expect(consultas).toBe(0)
  })

  test("coordenadas válidas en notación de JS (exponente) se aceptan", async () => {
    expect((await consultar("simple", "1e-7", "-58.4")).status).toBe(200)
  })
})
