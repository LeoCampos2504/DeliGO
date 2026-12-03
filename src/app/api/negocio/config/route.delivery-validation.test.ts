// T7-F18-A (F-T7-20) — PUT/PATCH /api/negocio/config validan la configuración
// de delivery ANTES de cualquier escritura. Ruta REAL con base, sesión y
// auditoría simuladas: un cambio inválido responde 400 y no escribe nada; un
// cambio válido o idéntico a lo guardado se guarda como siempre.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"

const cuadrado = [
  { lat: -34.6, lng: -58.4 },
  { lat: -34.6, lng: -58.3 },
  { lat: -34.5, lng: -58.3 },
  { lat: -34.5, lng: -58.4 },
]
const monio = [
  { lat: -34.6, lng: -58.4 },
  { lat: -34.5, lng: -58.3 },
  { lat: -34.5, lng: -58.4 },
  { lat: -34.6, lng: -58.3 },
]

let guardado: Record<string, unknown>
let escrituras: Array<{ op: string; args: unknown }>


mock.module("@/lib/audit", () => ({
  auditLog: async (args: unknown) => {
    escrituras.push({ op: "auditLog", args })
  },
}))

mock.module("@/lib/db", () => ({
  db: {
    negocio: {
      findUnique: async () => ({ id: "neg-1", ...guardado }),
      update: async (args: { data: Record<string, unknown> }) => {
        escrituras.push({ op: "negocio.update", args })
        return { id: "neg-1", ...guardado, ...args.data }
      },
    },
    repartidorNegocio: {
      deleteMany: async (args: unknown) => {
        escrituras.push({ op: "repartidorNegocio.deleteMany", args })
        return { count: 0 }
      },
    },
  },
}))

// Se conservan las demás exportaciones reales de auth (las importan módulos
// transitivos); sólo se simula la resolución de la sesión del negocio.
const authReal = { ...(await import("@/lib/auth")) }
mock.module("@/lib/auth", () => ({
  ...authReal,
  SESSION_COOKIE_NAME: "deligo_session",
  getUserFromToken: async (token: string) => (token === "ok" ? { id: "neg-1", type: "negocio" } : null),
}))

const { PATCH, PUT } = await import("./route")

function req(method: "PATCH" | "PUT", body: unknown) {
  return new NextRequest("http://localhost/api/negocio/config", {
    method,
    headers: { "content-type": "application/json", cookie: "deligo_session=ok" },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  escrituras = []
  guardado = {
    nombre: "Local",
    salonActivo: false,
    ofreceDelivery: true,
    ofreceRetiro: true,
    repartidorCodigo: "NF-ABC123",
    zonasDelivery: JSON.stringify([{ id: "vieja", nombre: "Vieja", precio: 100, puntos: monio }]),
    deliveryMode: "expert",
    precioDelivery: 0,
    precioDeliveryDefault: 0,
    zonaDeliveryActiva: true,
    categorias: "[]",
    agregadosCategorias: "[]",
    ingredientesCategorias: "[]",
    horarios: "{}",
    zonasSalon: "[]",
  }
})

for (const metodo of ["PATCH", "PUT"] as const) {
  const handler = metodo === "PATCH" ? PATCH : PUT
  describe(`T7-F18-A — ${metodo} /api/negocio/config`, () => {
    test("zona nueva autointersectada → 400 con el motivo y NINGUNA escritura (ni de otros campos)", async () => {
      const res = await handler(
        req(metodo, {
          whatsapp: "1122334455",
          deliveryMode: "expert",
          zonasDelivery: [{ id: "nueva", nombre: "Centro", precio: 500, puntos: monio }],
        })
      )
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('La zona "Centro" tiene lados que se cruzan entre sí')
      expect(escrituras).toEqual([])
    })

    test("precio negativo → 400 sin escrituras", async () => {
      const res = await handler(req(metodo, { deliveryMode: "simple", precioDelivery: -10 }))
      expect(res.status).toBe(400)
      expect(escrituras).toEqual([])
    })

    test("modo desconocido → 400 sin escrituras", async () => {
      const res = await handler(req(metodo, { deliveryMode: "turbo" }))
      expect(res.status).toBe(400)
      expect(escrituras).toEqual([])
    })

    test("configuración válida → se guarda exactamente lo enviado", async () => {
      const zonas = [{ id: "nueva", nombre: "Centro", precio: 500, color: "#f00", puntos: cuadrado }]
      const res = await handler(req(metodo, { deliveryMode: "expert", precioDelivery: 0, zonasDelivery: zonas, zonaDeliveryActiva: true }))
      expect(res.status).toBe(200)
      const update = escrituras.find((e) => e.op === "negocio.update")?.args as { data: Record<string, unknown> }
      expect(update.data.zonasDelivery).toBe(JSON.stringify(zonas))
      expect(update.data.deliveryMode).toBe("expert")
    })

    test("compatibilidad: reenviar la zona histórica imperfecta tal cual se acepta", async () => {
      const res = await handler(
        req(metodo, {
          deliveryMode: "expert",
          precioDelivery: 0,
          zonasDelivery: JSON.parse(guardado.zonasDelivery as string),
          zonaDeliveryActiva: true,
        })
      )
      expect(res.status).toBe(200)
      expect(escrituras.some((e) => e.op === "negocio.update")).toBe(true)
    })

    test("F-T7-24: multiplicar la zona histórica imperfecta → 400 y NINGUNA escritura (ni de otros campos)", async () => {
      const [vieja] = JSON.parse(guardado.zonasDelivery as string)
      const res = await handler(req(metodo, { whatsapp: "1122334455", deliveryMode: "expert", zonasDelivery: [vieja, vieja] }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('La zona "Vieja" tiene lados que se cruzan entre sí')
      expect(escrituras).toEqual([])
    })

    test("F-T7-24: repetir 60 veces una zona válida guardada → 400 por el máximo y NINGUNA escritura", async () => {
      const valida = { id: "ok", nombre: "Ok", precio: 100, puntos: cuadrado }
      guardado.zonasDelivery = JSON.stringify([valida])
      const res = await handler(req(metodo, { whatsapp: "1122334455", zonasDelivery: Array.from({ length: 60 }, () => valida) }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe("Se admiten como máximo 50 zonas de delivery")
      expect(escrituras).toEqual([])
    })

    test("un body sin campos de delivery no se ve afectado", async () => {
      const res = await handler(req(metodo, { whatsapp: "1122334455" }))
      expect(res.status).toBe(200)
    })
  })
}
