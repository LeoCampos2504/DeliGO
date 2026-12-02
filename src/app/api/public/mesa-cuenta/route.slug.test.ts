// T7-F5 (F-T7-15) — GET /api/public/mesa-cuenta con el validador compartido de slug.
// Ruta REAL (validación, rate limiter en memoria, resolución server-side del negocio/mesa, respuesta);
// la base y la resolución de la credencial están simuladas. La autorización sigue siendo SÓLO la cookie
// de ocupación: slug y mesa sólo resuelven el negocio/mesa reales.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"

type NegocioRow = { id: string; nombre: string; aprobado: boolean; suspendido: boolean; salonActivo: boolean; rubro: string }

const NEGOCIOS: Record<string, NegocioRow> = {
  "paola-vinal": { id: "neg-comun", nombre: "Paola Viñal", aprobado: true, suspendido: false, salonActivo: true, rubro: "negocio" },
  test_t44_r1d_negocio_b_4135ea7a: { id: "neg-resto", nombre: "Resto B", aprobado: true, suspendido: false, salonActivo: true, rubro: "restaurante" },
}
const LARGO = `negocio-con-nombre-muy-largo-${"x".repeat(60)}` // 89 caracteres, como el observado en TESTING
NEGOCIOS[LARGO] = { id: "neg-largo", nombre: "Largo", aprobado: true, suspendido: false, salonActivo: true, rubro: "restaurante" }

// Credenciales válidas: token → (negocio, mesa) de SU ocupación activa.
const CREDENCIALES: Record<string, { negocioId: string; mesaId: string }> = {
  "tok-comun": { negocioId: "neg-comun", mesaId: "neg-comun-mesa-2" },
  "tok-resto": { negocioId: "neg-resto", mesaId: "neg-resto-mesa-2" },
  "tok-largo": { negocioId: "neg-largo", mesaId: "neg-largo-mesa-2" },
}

let negocioWheres: Array<Record<string, unknown>>
let resolverLlamadas: Array<{ negocioId: string; mesaId: string; token: string | null }>

mock.module("@/lib/db", () => ({
  db: {
    negocio: {
      findUnique: async (args: { where: { slug: string } }) => {
        negocioWheres.push(args.where)
        return NEGOCIOS[args.where.slug] ?? null
      },
    },
    mesa: {
      findFirst: async (args: { where: { negocioId: string; numero: number; activa: boolean } }) =>
        args.where.numero === 2 ? { id: `${args.where.negocioId}-mesa-2` } : null,
    },
  },
}))

mock.module("@/lib/mesa-cliente-cuenta", () => ({
  resolveMesaClienteCuenta: async (params: { negocioId: string; mesaId: string; token: string | null }) => {
    resolverLlamadas.push(params)
    const cred = params.token ? CREDENCIALES[params.token] : undefined
    if (!cred || cred.negocioId !== params.negocioId || cred.mesaId !== params.mesaId) return { status: "sin_sesion" }
    return {
      status: "activa",
      cuenta: { pedidos: [], totalGeneral: 1200, pedidosIncluidosCount: 1, pedidosExcluidosCount: 0, pedidosPendientesCount: 0, puedeCerrar: true },
    }
  },
}))

const { GET } = await import("./route")

let ipN = 0
function req(query: string, token?: string) {
  ipN += 1
  return new NextRequest(`http://localhost/api/public/mesa-cuenta?${query}`, {
    headers: {
      "x-forwarded-for": `10.20.${Math.floor(ipN / 250)}.${ipN % 250}`,
      ...(token ? { cookie: `deligo_mesa_occupancy=${token}` } : {}),
    },
  })
}
const q = (slug: string, mesa: string | number = 2) => `slug=${encodeURIComponent(slug)}&mesa=${mesa}`

beforeEach(() => {
  negocioWheres = []
  resolverLlamadas = []
})

describe("T7-F5 F-T7-15 — mesa-cuenta acepta los slugs legítimos", () => {
  test("1. slug normal + credencial propia → activa", async () => {
    const res = await GET(req(q("paola-vinal"), "tok-comun"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe("activa")
    expect(body.totalGeneral).toBe(1200)
    expect(res.headers.get("cache-control")).toBe("private, no-store")
  })

  test("2. slug con guiones bajos (INC-2) + credencial propia → activa, nunca 400", async () => {
    const res = await GET(req(q("test_t44_r1d_negocio_b_4135ea7a"), "tok-resto"))
    expect(res.status).toBe(200)
    expect((await res.json()).status).toBe("activa")
    expect(negocioWheres).toEqual([{ slug: "test_t44_r1d_negocio_b_4135ea7a" }])
  })

  test("3. slug de 89 caracteres + credencial propia → activa", async () => {
    const res = await GET(req(q(LARGO), "tok-largo"))
    expect(res.status).toBe(200)
    expect((await res.json()).status).toBe("activa")
  })

  test("sin normalización: el slug con mayúsculas se busca EXACTO (nunca resuelve otro negocio)", async () => {
    const res = await GET(req(q("Paola-Vinal"), "tok-comun"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, status: "sin_sesion" })
    expect(negocioWheres).toEqual([{ slug: "Paola-Vinal" }])
  })
})

describe("T7-F5 F-T7-15 — rechazos ANTES del rate limiter y de la base", () => {
  test("4. caracteres o longitudes inválidos → 400 sin consultar la base ni resolver credenciales", async () => {
    for (const slug of ["", "a".repeat(161), "slug con espacio", "slug/../otro", "slug.otro", "café", "slug%00"]) {
      const res = await GET(req(q(slug), "tok-comun"))
      expect(res.status).toBe(400)
    }
    expect(negocioWheres).toEqual([])
    expect(resolverLlamadas).toEqual([])
  })

  test("4b. 160 caracteres es el límite: pasa la validación (negocio inexistente → sin_sesion genérico)", async () => {
    const res = await GET(req(q("z".repeat(160))))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, status: "sin_sesion" })
  })

  test("4c. mesa inválida sigue siendo 400", async () => {
    for (const mesa of ["0", "-1", "abc", "2.5", "100001"]) {
      expect((await GET(req(q("paola-vinal", mesa)))).status).toBe(400)
    }
  })

  test("se mantiene el límite grueso por IP de mesa-cuenta (antes del fino por slug/mesa)", async () => {
    const ip = "10.99.99.99"
    let ultimo = 0
    for (let i = 0; i < 601; i++) {
      const slug = `variante-${i}` // cada variación sería una clave fina distinta
      const r = await GET(
        new NextRequest(`http://localhost/api/public/mesa-cuenta?${q(slug)}`, { headers: { "x-forwarded-for": ip } })
      )
      ultimo = r.status
    }
    expect(ultimo).toBe(429)
  })
})

describe("T7-F5 — autorización sólo por la credencial de ocupación", () => {
  test("5. credencial de otro negocio o de otra mesa → sin_sesion, sin datos de cuenta", async () => {
    for (const [slug, mesa, token] of [
      ["paola-vinal", 2, "tok-resto"], // credencial del restaurante en el negocio común
      ["test_t44_r1d_negocio_b_4135ea7a", 2, "tok-comun"], // y al revés
      ["paola-vinal", 3, "tok-comun"], // mesa inexistente del mismo negocio
    ] as const) {
      const res = await GET(req(q(slug, mesa), token))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true, status: "sin_sesion" })
    }
  })

  test("slug + mesa correctos SIN cookie nunca alcanzan para ver la cuenta", async () => {
    const res = await GET(req(q("test_t44_r1d_negocio_b_4135ea7a")))
    expect(await res.json()).toEqual({ ok: true, status: "sin_sesion" })
    expect(resolverLlamadas.at(-1)).toEqual({ negocioId: "neg-resto", mesaId: "neg-resto-mesa-2", token: null })
  })

  test("13. restaurante y negocio común: mismo comportamiento (la ruta no depende del rubro)", async () => {
    const comun = await (await GET(req(q("paola-vinal"), "tok-comun"))).json()
    const resto = await (await GET(req(q("test_t44_r1d_negocio_b_4135ea7a"), "tok-resto"))).json()
    expect(Object.keys(comun).sort()).toEqual(Object.keys(resto).sort())
    expect(comun.status).toBe("activa")
    expect(resto.status).toBe("activa")
    const comunSin = await (await GET(req(q("paola-vinal")))).json()
    const restoSin = await (await GET(req(q("test_t44_r1d_negocio_b_4135ea7a")))).json()
    expect(comunSin).toEqual(restoSin)
  })
})
