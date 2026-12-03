// T7-F18-A (F-T7-19) — GET /api/negocio/delivery-zonas (vista previa del
// checkout). Ruta REAL con la base simulada: la respuesta debe coincidir con
// la autoridad comercial única (`resolveDeliveryQuote`, la que usa
// POST /api/pedidos al cobrar) y conservar el formato que leen cart-panel y
// la página del negocio.
import { describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"

const zonaCentro = { id: "z1", nombre: "Centro", precio: 500.555, puntos: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }, { lat: 1, lng: 0 }] }

const NEGOCIOS: Record<string, Record<string, unknown>> = {
  "sin-delivery": { ofreceDelivery: false, deliveryMode: "", precioDelivery: 0, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: "[]" },
  simple: { ofreceDelivery: true, deliveryMode: "simple", precioDelivery: 350, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: "[]" },
  "experto-inactivo": { ofreceDelivery: true, deliveryMode: "expert", precioDelivery: 350, precioDeliveryDefault: 0, zonaDeliveryActiva: false, zonasDelivery: JSON.stringify([zonaCentro]) },
  "experto-sin-zonas": { ofreceDelivery: true, deliveryMode: "expert", precioDelivery: 0, precioDeliveryDefault: 275.255, zonaDeliveryActiva: true, zonasDelivery: "[]" },
  experto: { ofreceDelivery: true, deliveryMode: "expert", precioDelivery: 0, precioDeliveryDefault: 600, zonaDeliveryActiva: true, zonasDelivery: JSON.stringify([zonaCentro]) },
}

let selectRecibido: Record<string, unknown> | null = null
mock.module("@/lib/db", () => ({
  db: {
    negocio: {
      findUnique: async (args: { where: { slug: string }; select: Record<string, unknown> }) => {
        selectRecibido = args.select
        const n = NEGOCIOS[args.where.slug]
        return n ? { id: `id-${args.where.slug}`, ...n } : null
      },
    },
  },
}))

const { GET } = await import("./route")
const { resolveDeliveryQuote } = await import("@/lib/delivery-coverage")

async function consultar(slug: string, lat: string | number, lng: string | number) {
  const res = await GET(new NextRequest(`http://localhost/api/negocio/delivery-zonas?slug=${slug}&lat=${lat}&lng=${lng}`))
  return { status: res.status, body: await res.json() }
}

describe("T7-F18-A — vista previa del checkout = autoridad comercial", () => {
  test("lee zonaDeliveryActiva (antes la ignoraba)", async () => {
    await consultar("simple", 0, 0)
    expect(selectRecibido?.zonaDeliveryActiva).toBe(true)
  })

  test("sin delivery", async () => {
    expect(await consultar("sin-delivery", 0, 0)).toEqual({ status: 200, body: { delivery: false, reason: "no_delivery" } })
  })

  test("modo simple: precio plano, mismo formato", async () => {
    expect(await consultar("simple", 50, 50)).toEqual({ status: 200, body: { delivery: true, precioDelivery: 350, mode: "simple", zonaNombre: null } })
  })

  test("experto con zonas inactivas: precio plano (antes podía decir fuera de zona)", async () => {
    expect((await consultar("experto-inactivo", 50, 50)).body).toEqual({ delivery: true, precioDelivery: 350, mode: "simple", zonaNombre: null })
  })

  test("experto activo sin zonas: precio predeterminado redondeado (antes 'sin delivery')", async () => {
    expect((await consultar("experto-sin-zonas", 0, 0)).body).toEqual({ delivery: true, precioDelivery: 275.26, mode: "expert", zonaNombre: null })
  })

  test("experto dentro de zona: precio de zona redondeado, nombre e id", async () => {
    expect((await consultar("experto", 0.5, 0.5)).body).toEqual({ delivery: true, precioDelivery: 500.56, mode: "expert", zonaNombre: "Centro", zonaId: "z1" })
  })

  test("experto fuera de zona: mismo formato que antes (lo usa el carrito para pasar a retiro)", async () => {
    expect((await consultar("experto", 50, 50)).body).toEqual({ delivery: false, reason: "outside_zones", mode: "expert" })
  })

  test("cada respuesta coincide con resolveDeliveryQuote (lo que se cobra)", async () => {
    for (const slug of Object.keys(NEGOCIOS)) {
      for (const [lat, lng] of [[0.5, 0.5], [50, 50], [0, 0.5], [1, 0.5]]) {
        const { body } = await consultar(slug, lat, lng)
        const quote = resolveDeliveryQuote(NEGOCIOS[slug] as never, lat, lng)
        expect(body.delivery).toBe(quote.delivery)
        if (quote.delivery) expect(body.precioDelivery).toBe(quote.precioDelivery)
      }
    }
  })

  test("parámetros inválidos → 400; negocio inexistente → 404", async () => {
    expect((await consultar("simple", "abc", 0)).status).toBe(400)
    expect((await consultar("simple", 0, "Infinity")).status).toBe(400)
    expect((await consultar("simple", 95, 0)).status).toBe(400)
    expect((await consultar("no-existe", 0, 0)).status).toBe(404)
  })
})
