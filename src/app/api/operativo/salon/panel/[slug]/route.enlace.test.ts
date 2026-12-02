// T7-F5 — enlace y QR de mesa en el panel de Salón de la cuenta operativa personal.
// Autorización REAL (resolveOperativoAreaForSlug: sesión → cuenta activa → negocio del slug aprobado, no suspendido,
// con empleados y Salón activos → empleado vinculado activo → área efectiva «salon»); sólo la validación del token de
// sesión y la base están simuladas.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"

const OPERATIVO_COOKIE = "deligo_operativo_session"

type NegocioRow = {
  id: string
  nombre: string
  slug: string
  colorPrincipal: string
  logoUrl: string | null
  salonActivo: boolean
  empleadosActivos: boolean
  rubro: string
  aprobado: boolean
  suspendido: boolean
}

let sesiones: Record<string, string> // token → cuentaOperativaId
let cuentasActivas: Set<string>
let negocios: NegocioRow[]
let empleados: Array<{ id: string; cuentaOperativaId: string; negocioId: string; areaOperativa: string; rol: string; activo: boolean; eliminado: boolean }>
let ubicacion: { lat: number | null; lng: number | null; ubicacionCalibradaEn: Date | null } | null
let mesasRows: Array<{ id: string; numero: number; nombre: string; zona: string; capacidad: number; activa: boolean; ocupacionActualId: string | null; empleado: null }>
let mesaWhere: Record<string, unknown> | null
let negocioUbicacionWhere: Record<string, unknown> | null
let escrituras: string[]

mock.module("@/lib/auth", () => ({
  OPERATIONAL_SESSION_COOKIE_NAME: OPERATIVO_COOKIE,
  validateOperationalSession: async (token: string) => (sesiones[token] ? { cuentaOperativaId: sesiones[token] } : null),
  deleteOperationalSession: async () => {},
}))

mock.module("@/lib/db", () => {
  const prohibido = (nombre: string) => async () => {
    escrituras.push(nombre)
    throw new Error(`escritura no permitida: ${nombre}`)
  }
  return {
    db: {
      cuentaOperativa: {
        findFirst: async ({ where }: { where: { id: string } }) =>
          cuentasActivas.has(where.id) ? { id: where.id, nombre: "Cuenta" } : null,
      },
      negocio: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) =>
          negocios.find(
            (n) =>
              n.slug === where.slug &&
              n.aprobado === where.aprobado &&
              n.suspendido === where.suspendido &&
              n.empleadosActivos === where.empleadosActivos &&
              (where.salonActivo === undefined || n.salonActivo === where.salonActivo)
          ) ?? null,
        findUnique: async (args: { where: Record<string, unknown> }) => {
          negocioUbicacionWhere = args.where
          return ubicacion
        },
        update: prohibido("negocio.update"),
      },
      empleado: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => {
          const e = empleados.find(
            (x) => x.cuentaOperativaId === where.cuentaOperativaId && x.negocioId === where.negocioId && x.activo && !x.eliminado
          )
          return e ? { id: e.id, nombre: "Empleado", codigo: "E1", rol: e.rol, activo: e.activo, negocioId: e.negocioId, areaOperativa: e.areaOperativa } : null
        },
      },
      mesa: {
        findMany: async (args: { where: Record<string, unknown> }) => {
          mesaWhere = args.where
          return mesasRows
        },
        update: prohibido("mesa.update"),
      },
      pedido: { findMany: async () => [], update: prohibido("pedido.update") },
      sesionOcupacionMesa: { create: prohibido("sesionOcupacionMesa.create"), update: prohibido("sesionOcupacionMesa.update") },
    },
  }
})

const { GET } = await import("./route")

function negocio(over: Partial<NegocioRow>): NegocioRow {
  return {
    id: "negocio-1",
    nombre: "La Esquina",
    slug: "la-esquina",
    colorPrincipal: "#FB8C00",
    logoUrl: null,
    salonActivo: true,
    empleadosActivos: true,
    rubro: "gastronomia",
    aprobado: true,
    suspendido: false,
    ...over,
  }
}

async function get(slug: string, cookie?: string) {
  const res = await GET(new NextRequest(`http://localhost/api/operativo/salon/panel/${slug}`, { headers: cookie ? { cookie } : {} }), {
    params: Promise.resolve({ slug }),
  })
  return { res, body: await res.json() }
}

beforeEach(() => {
  sesiones = { "tok-salon": "cuenta-salon", "tok-pyr": "cuenta-pyr", "tok-mozo": "cuenta-mozo" }
  cuentasActivas = new Set(["cuenta-salon", "cuenta-pyr", "cuenta-mozo"])
  negocios = [negocio({}), negocio({ id: "negocio-2", slug: "otro-local", nombre: "Otro" })]
  empleados = [
    { id: "emp-salon", cuentaOperativaId: "cuenta-salon", negocioId: "negocio-1", areaOperativa: "salon", rol: "empleado", activo: true, eliminado: false },
    { id: "emp-pyr", cuentaOperativaId: "cuenta-pyr", negocioId: "negocio-1", areaOperativa: "pyr", rol: "empleado", activo: true, eliminado: false },
    { id: "emp-mozo", cuentaOperativaId: "cuenta-mozo", negocioId: "negocio-1", areaOperativa: "mozo", rol: "mozo", activo: true, eliminado: false },
  ]
  ubicacion = { lat: -34.6, lng: -58.4, ubicacionCalibradaEn: new Date("2026-11-01T00:00:00Z") }
  mesasRows = [
    { id: "mesa-1", numero: 1, nombre: "Ventana", zona: "Salón", capacidad: 4, activa: true, ocupacionActualId: null, empleado: null },
    { id: "mesa-3", numero: 3, nombre: "", zona: "", capacidad: 2, activa: true, ocupacionActualId: "ocu-1", empleado: null },
  ]
  mesaWhere = null
  negocioUbicacionWhere = null
  escrituras = []
})

describe("T7-F5 — cuenta personal de Salón: enlace y QR de mesa", () => {
  test("empleado de Salón autorizado y ubicación calibrada → enlace por mesa con el slug del negocio resuelto", async () => {
    const { res, body } = await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)
    expect(res.status).toBe(200)
    expect(body.enlacesMesa).toEqual({ disponible: true })
    expect(body.mesas.map((m: { enlace: string }) => m.enlace)).toEqual(["/n/la-esquina?mesa=1", "/n/la-esquina?mesa=3"])
    expect(mesaWhere).toEqual({ negocioId: "negocio-1", activa: true })
    expect(negocioUbicacionWhere).toEqual({ id: "negocio-1" })
    expect(res.headers.get("cache-control")).toBe("private, no-store")
  })

  test("empleado de otra área (PyR, Mozo) → 403 area_no_habilitada sin datos ni enlaces", async () => {
    for (const tok of ["tok-pyr", "tok-mozo"]) {
      const { res, body } = await get("la-esquina", `${OPERATIVO_COOKIE}=${tok}`)
      expect(res.status).toBe(403)
      expect(body.estado).toBe("area_no_habilitada")
      expect(body.mesas).toBeUndefined()
    }
    expect(mesaWhere).toBeNull()
  })

  test("negocio ajeno (slug de un negocio donde la cuenta no es empleada) → 403 sin datos", async () => {
    const { res, body } = await get("otro-local", `${OPERATIVO_COOKIE}=tok-salon`)
    expect(res.status).toBe(403)
    expect(body.estado).toBe("acceso_no_disponible")
    expect(mesaWhere).toBeNull()
  })

  test("negocio inexistente o con Salón desactivado → 403", async () => {
    expect((await get("no-existe", `${OPERATIVO_COOKIE}=tok-salon`)).res.status).toBe(403)
    negocios = [negocio({ salonActivo: false })]
    expect((await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)).res.status).toBe(403)
    expect(mesaWhere).toBeNull()
  })

  test("empleado desactivado o cuenta inactiva → sin acceso", async () => {
    empleados[0].activo = false
    expect((await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)).res.status).toBe(403)
    empleados[0].activo = true
    cuentasActivas.delete("cuenta-salon")
    expect((await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)).res.status).toBe(401)
    expect(mesaWhere).toBeNull()
  })

  test("mesas inactivas no reciben enlace: sólo se consultan las activas del negocio", async () => {
    await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)
    expect(mesaWhere).toEqual({ negocioId: "negocio-1", activa: true })
  })

  test("ubicación sin calibrar (P0-B) → sin enlace en ninguna mesa y disponible=false", async () => {
    for (const u of [{ lat: -34.6, lng: -58.4, ubicacionCalibradaEn: null }, { lat: null, lng: null, ubicacionCalibradaEn: null }, null]) {
      ubicacion = u
      const { body } = await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)
      expect(body.enlacesMesa).toEqual({ disponible: false })
      expect(body.mesas.every((m: { enlace: unknown }) => m.enlace === null)).toBe(true)
    }
  })

  test("sin sesión, sesión inválida o sólo cookies de Terminal/dueño → 401", async () => {
    for (const cookie of [
      undefined,
      `${OPERATIVO_COOKIE}=falsa`,
      "deligo_operaciones_terminal=tok-salon",
      "deligo_session_negocio=tok-salon",
      "deligo_operaciones_terminal=a; deligo_session_negocio=b",
    ]) {
      const { res } = await get("la-esquina", cookie)
      expect(res.status).toBe(401)
    }
    expect(mesaWhere).toBeNull()
  })

  test("la respuesta no expone coordenadas, fecha de calibración, scopes ni ids de empleado/cuenta", async () => {
    const { body } = await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)
    const texto = JSON.stringify(body)
    expect(texto).not.toMatch(/"lat"|"lng"|ubicacionCalibradaEn|-34\.6|-58\.4/)
    expect(texto).not.toMatch(/scopes|emp-salon|cuenta-salon/)
  })

  test("sólo lectura: ninguna escritura en mesas, ocupaciones, pedidos ni negocio", async () => {
    await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)
    ubicacion = null
    await get("la-esquina", `${OPERATIVO_COOKIE}=tok-salon`)
    expect(escrituras).toEqual([])
  })
})
