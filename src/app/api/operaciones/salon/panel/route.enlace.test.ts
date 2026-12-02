// T7-F5 — enlace y QR de mesa en el panel de Salón de la Terminal Operativa.
// Autorización REAL (requireOperacionesScope / hasTerminalScope: scope salon.ver y Salón activo, revalidados en cada
// solicitud); sólo la resolución de la sesión de terminal (cookie opaca) y la base están simuladas.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"

const TERMINAL_COOKIE = "deligo_operaciones_terminal"

type Ctx = {
  sessionId: string
  terminal: { id: string; nombre: string; estado: string; perfil: string; areas: string[]; scopes: string[] }
  negocio: { id: string; nombre: string; slug: string; colorPrincipal: string; salonActivo: boolean; rubro: string }
}

let ctx: Ctx
let sesionesValidas: Record<string, () => Ctx>
let ubicacion: { lat: number | null; lng: number | null; ubicacionCalibradaEn: Date | null } | null
let mesasRows: Array<{ id: string; numero: number; nombre: string; zona: string; capacidad: number; empleado: null }>
let mesaWhere: Record<string, unknown> | null
let negocioWhere: Record<string, unknown> | null
let escrituras: string[]

function contexto(over: Partial<Ctx["negocio"]> = {}, scopes = ["salon.ver", "salon.pedidos.ver"]): Ctx {
  return {
    sessionId: "ses-1",
    terminal: { id: "terminal-1", nombre: "Barra", estado: "activa", perfil: "pantalla", areas: ["salon"], scopes },
    negocio: { id: "negocio-1", nombre: "La Esquina", slug: "la-esquina", colorPrincipal: "#FB8C00", salonActivo: true, rubro: "gastronomia", ...over },
  }
}

mock.module("@/lib/operaciones-terminal-auth", () => ({
  // Sólo la cookie de terminal resuelve una sesión de terminal: ni la cuenta operativa ni la del dueño la sustituyen.
  resolveTerminalSession: async (req: NextRequest) => {
    const token = req.cookies.get(TERMINAL_COOKIE)?.value
    return token && sesionesValidas[token] ? sesionesValidas[token]() : null
  },
}))

mock.module("@/lib/db", () => {
  const prohibido = (nombre: string) => async () => {
    escrituras.push(nombre)
    throw new Error(`escritura no permitida: ${nombre}`)
  }
  return {
    db: {
      mesa: {
        findMany: async (args: { where: Record<string, unknown> }) => {
          mesaWhere = args.where
          return mesasRows
        },
        update: prohibido("mesa.update"),
        updateMany: prohibido("mesa.updateMany"),
      },
      pedido: { findMany: async () => [], update: prohibido("pedido.update") },
      empleado: { findMany: async () => [] },
      negocio: {
        findUnique: async (args: { where: Record<string, unknown> }) => {
          negocioWhere = args.where
          return ubicacion
        },
        update: prohibido("negocio.update"),
      },
      sesionOcupacionMesa: { create: prohibido("sesionOcupacionMesa.create"), update: prohibido("sesionOcupacionMesa.update") },
    },
  }
})

const { GET } = await import("./route")

function req(cookie?: string, url = "http://localhost/api/operaciones/salon/panel") {
  return new NextRequest(url, { headers: cookie ? { cookie } : {} })
}

beforeEach(() => {
  ctx = contexto()
  sesionesValidas = { "tok-terminal": () => ctx }
  ubicacion = { lat: -34.6, lng: -58.4, ubicacionCalibradaEn: new Date("2026-11-01T00:00:00Z") }
  mesasRows = [
    { id: "mesa-1", numero: 1, nombre: "Ventana", zona: "Salón", capacidad: 4, empleado: null },
    { id: "mesa-7", numero: 7, nombre: "", zona: "", capacidad: 2, empleado: null },
  ]
  mesaWhere = null
  negocioWhere = null
  escrituras = []
})

describe("T7-F5 — Terminal de Salón: enlace y QR de mesa", () => {
  test("terminal autorizada (salon.ver) y ubicación calibrada → enlace /n/{slug}?mesa={numero} por mesa", async () => {
    const res = await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.enlacesMesa).toEqual({ disponible: true })
    expect(body.mesas.map((m: { enlace: string }) => m.enlace)).toEqual(["/n/la-esquina?mesa=1", "/n/la-esquina?mesa=7"])
    expect(res.headers.get("cache-control")).toBe("private, no-store")
  })

  test("el negocio sale del contexto seguro: un slug/negocio en la URL no cambia nada", async () => {
    const res = await GET(req(`${TERMINAL_COOKIE}=tok-terminal`, "http://localhost/api/operaciones/salon/panel?slug=otro-negocio&negocioId=negocio-2"))
    const body = await res.json()
    expect(body.mesas[0].enlace).toBe("/n/la-esquina?mesa=1")
    expect(mesaWhere).toEqual({ negocioId: "negocio-1", activa: true })
    expect(negocioWhere).toEqual({ id: "negocio-1" })
  })

  test("mesas ajenas o inactivas nunca reciben enlace: sólo se listan las activas del negocio de la terminal", async () => {
    await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))
    expect(mesaWhere).toEqual({ negocioId: "negocio-1", activa: true })
  })

  test("otro negocio → su propio slug (sin cruces entre terminales)", async () => {
    sesionesValidas["tok-otra"] = () => contexto({ id: "negocio-2", slug: "otro-local" })
    const body = await (await GET(req(`${TERMINAL_COOKIE}=tok-otra`))).json()
    expect(body.mesas[0].enlace).toBe("/n/otro-local?mesa=1")
    expect(mesaWhere).toEqual({ negocioId: "negocio-2", activa: true })
  })

  test("ubicación sin calibrar (P0-B) → sin enlace en ninguna mesa y disponible=false", async () => {
    for (const u of [
      { lat: -34.6, lng: -58.4, ubicacionCalibradaEn: null },
      { lat: null, lng: null, ubicacionCalibradaEn: null },
      null,
    ]) {
      ubicacion = u
      const body = await (await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))).json()
      expect(body.enlacesMesa).toEqual({ disponible: false })
      expect(body.mesas.every((m: { enlace: unknown }) => m.enlace === null)).toBe(true)
    }
  })

  test("la respuesta no expone coordenadas, fecha de calibración, slug suelto, ids internos ni scopes", async () => {
    const res = await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))
    const texto = await res.text()
    expect(texto).not.toMatch(/"lat"|"lng"|ubicacionCalibradaEn|-34\.6|-58\.4/)
    expect(texto).not.toMatch(/"scopes"|salon\.ver|"slug"|negocio-1|terminal-1/)
  })

  test("sin sesión de terminal → 401 (y sin consultar mesas)", async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
    expect(mesaWhere).toBeNull()
  })

  test("cookie de cuenta operativa o de dueño no sustituyen a la sesión de terminal → 401", async () => {
    for (const cookie of [
      "deligo_operativo_session=tok-terminal",
      "deligo_session_negocio=tok-terminal",
      "deligo_operativo_session=a; deligo_session_negocio=b",
    ]) {
      const res = await GET(req(cookie))
      expect(res.status).toBe(401)
    }
    expect(mesaWhere).toBeNull()
  })

  test("terminal sin salon.ver (p. ej. sólo PyR) → 403 sin datos", async () => {
    ctx = contexto({}, ["pyr.ver", "pyr.pedidos.ver"])
    ctx.terminal.areas = ["pyr"]
    const res = await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))
    expect(res.status).toBe(403)
    expect(mesaWhere).toBeNull()
  })

  test("negocio con Salón desactivado → 403 aunque la terminal tenga salon.ver", async () => {
    ctx = contexto({ salonActivo: false })
    const res = await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))
    expect(res.status).toBe(403)
    expect(mesaWhere).toBeNull()
  })

  test("sin permisos de gestión de mesas el enlace igual está disponible (consulta con salon.ver), sin otorgar gestión", async () => {
    const body = await (await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))).json()
    expect(body.mesas[0].enlace).toBe("/n/la-esquina?mesa=1")
    expect(body.capacidades.puedeReasignarMesa).toBe(false)
    expect(body.capacidades.puedeLiberarMesa).toBe(false)
    expect(body.mozosAsignables).toEqual([])
  })

  test("sólo lectura: ninguna escritura en mesas, ocupaciones, pedidos ni negocio", async () => {
    await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))
    ubicacion = null
    await GET(req(`${TERMINAL_COOKIE}=tok-terminal`))
    expect(escrituras).toEqual([])
  })
})
