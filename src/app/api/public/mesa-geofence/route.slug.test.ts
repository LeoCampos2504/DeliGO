// T7-F5 (F-T7-15/F-T7-16) — POST /api/public/mesa-geofence con el validador compartido de slug.
// Ruta REAL (validación, rate limiters en memoria, emisión de cookie); la base, la evaluación de la
// geocerca y la ocupación están simuladas. La geocerca en sí no cambia: sólo se comprueba que con
// "inside" + credencial lista se emite la cookie, y que outside/inaccurate/falla de credencial no la emiten
// ni informan occupancyReady.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"

const NEGOCIOS: Record<string, { id: string; rubro: string }> = {
  "paola-vinal": { id: "neg-comun", rubro: "negocio" },
  test_t44_r1d_negocio_b_4135ea7a: { id: "neg-resto", rubro: "restaurante" },
}

let negocioWheres: Array<Record<string, unknown>>
let geofenceStatus: string
let ocupacionFalla: boolean
let ocupacionLlamadas: Array<{ negocioId: string; mesaId: string; existingToken: string | null }>

mock.module("@/lib/db", () => ({
  db: {
    negocio: {
      findUnique: async (args: { where: { slug: string } }) => {
        negocioWheres.push(args.where)
        const n = NEGOCIOS[args.where.slug]
        return n
          ? { id: n.id, aprobado: true, suspendido: false, salonActivo: true, lat: -34.6, lng: -58.4, ubicacionCalibradaEn: new Date() }
          : null
      },
    },
    mesa: {
      findFirst: async (args: { where: { negocioId: string; numero: number } }) =>
        args.where.numero === 2 ? { id: `${args.where.negocioId}-mesa-2` } : null,
    },
  },
}))

mock.module("@/lib/mesa-geofence", () => ({
  MESA_GEOFENCE_MODE: "enforce",
  evaluateMesaGeofence: () => ({ status: geofenceStatus }),
  logMesaGeofenceObservation: () => undefined,
}))

mock.module("@/lib/mesa-occupancy", () => ({
  MESA_OCCUPANCY_COOKIE_NAME: "deligo_mesa_occupancy",
  openOrReuseMesaOccupancy: async (params: { negocioId: string; mesaId: string; existingToken: string | null }) => {
    ocupacionLlamadas.push(params)
    if (ocupacionFalla) throw new Error("fallo simulado de ocupación")
    return { newToken: "tok-nuevo", occupancyCreated: true, credentialCreated: true, pointerRepaired: false }
  },
  setMesaOccupancyCookie: (response: Response & { cookies: { set: (n: string, v: string) => void } }, token: string) => {
    response.cookies.set("deligo_mesa_occupancy", token)
    return response
  },
  logMesaOccupancyEvent: () => undefined,
}))

const { POST } = await import("./route")

let ipN = 0
function req(body: unknown, ip?: string) {
  ipN += 1
  return new NextRequest("http://localhost/api/public/mesa-geofence", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip ?? `10.30.${Math.floor(ipN / 250)}.${ipN % 250}` },
    body: JSON.stringify(body),
  })
}
const UBICACION = { lat: -34.6, lng: -58.4, accuracy: 10 }

beforeEach(() => {
  negocioWheres = []
  ocupacionLlamadas = []
  geofenceStatus = "inside"
  ocupacionFalla = false
})

describe("T7-F5 F-T7-15 — mismo validador de slug que mesa-cuenta", () => {
  test("slug con guiones bajos: se resuelve EXACTO y con inside emite la credencial", async () => {
    const res = await POST(req({ slug: "test_t44_r1d_negocio_b_4135ea7a", mesaNumero: 2, mesaGeolocation: UBICACION }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, status: "inside", canContinue: true, occupancyReady: true })
    expect(res.headers.get("set-cookie") ?? "").toContain("deligo_mesa_occupancy=tok-nuevo")
    expect(negocioWheres).toEqual([{ slug: "test_t44_r1d_negocio_b_4135ea7a" }])
  })

  test("espacios exteriores se recortan; mayúsculas NO se normalizan", async () => {
    await POST(req({ slug: "  paola-vinal  ", mesaNumero: 2, mesaGeolocation: UBICACION }))
    await POST(req({ slug: "Paola-Vinal", mesaNumero: 2, mesaGeolocation: UBICACION }))
    expect(negocioWheres).toEqual([{ slug: "paola-vinal" }, { slug: "Paola-Vinal" }])
  })

  test("slug inválido (antes se aceptaba cualquier texto) → 400 sin rate limiter fino ni base", async () => {
    for (const slug of ["slug con espacio", "a".repeat(161), "slug/../otro", 42, null, ""]) {
      const res = await POST(req({ slug, mesaNumero: 2, mesaGeolocation: UBICACION }))
      expect(res.status).toBe(400)
    }
    expect(negocioWheres).toEqual([])
    expect(ocupacionLlamadas).toEqual([])
  })

  test("límite grueso por IP: acota cuántas claves slug/mesa distintas crea un mismo IP por ventana", async () => {
    const ip = "10.77.77.77"
    let ultimo = 0
    for (let i = 0; i < 201; i++) {
      ultimo = (await POST(req({ slug: `variante-${i}`, mesaNumero: 2 }, ip))).status
    }
    expect(ultimo).toBe(429)
  })
})

describe("T7-F5 F-T7-16 — sólo inside + credencial lista es éxito", () => {
  test("9a. outside / inaccurate / missing: sin cookie, occupancyReady false, nunca se abre ocupación", async () => {
    for (const status of ["outside", "inaccurate", "missing"]) {
      geofenceStatus = status
      const res = await POST(req({ slug: "paola-vinal", mesaNumero: 2, mesaGeolocation: UBICACION }))
      const body = await res.json()
      expect(body.status).toBe(status)
      expect(body.occupancyReady).toBe(false)
      expect(res.headers.get("set-cookie")).toBeNull()
    }
    expect(ocupacionLlamadas).toEqual([])
  })

  test("9b. inside pero la credencial no pudo emitirse ni reutilizarse → occupancyReady false y sin cookie", async () => {
    ocupacionFalla = true
    const res = await POST(req({ slug: "paola-vinal", mesaNumero: 2, mesaGeolocation: UBICACION }))
    expect(await res.json()).toEqual({ ok: true, status: "inside", canContinue: true, occupancyReady: false })
    expect(res.headers.get("set-cookie")).toBeNull()
  })

  test("13. restaurante y negocio común reciben exactamente la misma respuesta", async () => {
    const comun = await (await POST(req({ slug: "paola-vinal", mesaNumero: 2, mesaGeolocation: UBICACION }))).json()
    const resto = await (await POST(req({ slug: "test_t44_r1d_negocio_b_4135ea7a", mesaNumero: 2, mesaGeolocation: UBICACION }))).json()
    expect(comun).toEqual(resto)
  })
})
