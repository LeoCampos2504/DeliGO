// ============================================
// T1-01 / T7-F2 — Caja del cajero por secciones (happy-dom)
// ============================================
// Con la VenderView REAL de la página: un carrito con productos y su inicio de venta
// sobreviven a la apertura y al cierre del turno y a los cambios de pestaña. La sección de
// ventas es el MISMO nodo del DOM (nunca se vuelve a montar) y el inicio de venta se registra
// UNA sola vez. El estado del turno confirmado se ve en el encabezado.
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterAll(() => {
  GlobalRegistrator.unregister()
})

const replace = mock((_href: string) => {})
const routerMock = { replace, push: replace, refresh: () => {} }
const navMock = { homeHref: "/operaciones/mi-panel", loginHref: "/operaciones/ingresar", noSessionMode: "redirect" }
mock.module("sonner", () => ({ toast: { success: () => {}, error: () => {}, message: () => {} } }))
mock.module("@/components/business/barcode-scanner", () => ({ BarcodeScanner: () => null }))
mock.module("next/navigation", () => ({ useParams: () => ({ slug: "kiosco-1" }), useRouter: () => routerMock }))
mock.module("@/components/operativo/use-operativo-nav", () => ({ useOperativoNav: () => navMock }))

const React = await import("react")
mock.module("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement("a", { href, ...rest }, children),
}))
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { act } = React
const { default: CajeroCajaPage } = await import("./page")

const producto = { id: "p-agua", nombre: "Agua", precio: 900, categoria: "Bebidas", imagenUrl: null, eliminado: false, controlStock: false, stockCantidad: 0, stockMinimo: 0, variantes: [], marca: null, sku: null, codigoBarras: null }
const INICIO_KEY = "deligo:caja:inicio-venta:v1:operativo:emp-1:neg-1"
let turnoAbierto = false
let calls: string[] = []
const originalFetch = globalThis.fetch

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}
const caja = { id: "caja-1", nombre: "Caja principal", esPredeterminada: true }

beforeEach(() => {
  window.sessionStorage.clear()
  turnoAbierto = false
  calls = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    calls.push(`${method} ${url}`)
    if (url === "/api/operativo/caja/kiosco-1/productos") {
      return json({ ok: true, estado: "operativo", negocio: { id: "neg-1", nombre: "Kiosco Uno", slug: "kiosco-1", colorPrincipal: "#000", logoUrl: null }, empleado: { id: "emp-1", nombre: "Ana" }, productos: [producto] })
    }
    if (url === "/api/operativo/caja/kiosco-1/turno" && method === "GET") {
      return json({
        ok: true, modoTurnos: "OPCIONAL", aperturaHabilitada: true,
        cajas: [{ ...caja, ocupada: turnoAbierto, fondoTransferible: null }],
        turno: turnoAbierto ? { id: "turno-1", caja: { id: caja.id, nombre: caja.nombre }, abiertoEn: new Date().toISOString(), fondoInicial: 0 } : null,
        ultimoCierre: null,
      })
    }
    if (url === "/api/operativo/caja/kiosco-1/egresos" && method === "GET") return json({ ok: true, turnoAbierto, egresos: [] })
    if (url === "/api/operativo/caja/kiosco-1/ventas/inicio" && method === "POST") return json({ ok: true, inicio: { id: "inicio-1", expiraEn: new Date(Date.now() + 1_800_000).toISOString() } }, 201)
    if (url === "/api/operativo/caja/kiosco-1/ventas/inicio/inicio-1") return json({ ok: true, inicio: { vencido: false, usado: false, precios: [] } })
    if (url.startsWith("/api/operativo/caja/kiosco-1/etiquetas-precio")) return json({ pendientes: 0 })
    if (url.startsWith("/api/operativo/caja/kiosco-1/catalogo")) return json({ operadorId: "emp-1", permisos: { vigente: false, hasta: null } })
    return json({ ok: false }, 404)
  }) as typeof fetch
})
afterEach(() => {
  globalThis.fetch = originalFetch
  document.body.innerHTML = ""
})

async function flush(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}
async function renderPage() {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CajeroCajaPage />
      </QueryClientProvider>
    )
  })
  await flush(120)
  return root
}
async function click(el: HTMLElement) {
  await act(async () => {
    el.click()
  })
  await flush()
}
async function tapProduct(nombre: string) {
  const p = [...document.querySelectorAll("#caja-vender button p")].find((el) => el.textContent === nombre)
  if (!p) throw new Error(`product not found: ${nombre}`)
  await click(p.closest("button") as HTMLButtonElement)
}
const cantidadEnCarrito = () => [...document.querySelectorAll("#caja-vender span.tabular-nums")].map((el) => el.textContent)
async function refrescarTurno() {
  await click(document.querySelector('button[aria-label="Actualizar cajas"]') as HTMLButtonElement)
  await flush(120)
}

const panelVisible = () => [...document.querySelectorAll('[data-testid="caja-secciones"] > [role="tabpanel"]')].filter((el) => !(el as HTMLElement).hidden).map((el) => el.getAttribute("data-seccion"))
const pestana = (id: string) => document.querySelector(`[data-testid="pestana-${id}"]`) as HTMLButtonElement
const panelDe = (id: string) => document.getElementById(`caja-cajero-panel-${id}`) as HTMLElement

// T7-F2 (2026-11-30): la Caja personal pasó del orden apilado de T1-01 a pestañas (Vender · Turno · Ventas · Salidas · Más),
// como la Caja de Terminal. Se conservan las garantías de T1-01: la venta en curso nunca se vuelve a montar (mismo nodo,
// mismo carrito, mismo inicio de venta, un solo inicio registrado) al abrir/cerrar el turno ni al cambiar de pestaña, el
// estado del turno confirmado se ve siempre, y el detalle de apertura/cierre no ocupa la pantalla de venta.
describe("T7-F2 — Caja personal por secciones (garantías de T1-01 conservadas)", () => {
  test("sin turno: se abre en Vender con el aviso «Abrir turno»; el encabezado dice «Sin turno abierto»; la apertura está en Turno (montado)", async () => {
    const root = await renderPage()
    expect(pestana("vender").getAttribute("aria-selected")).toBe("true")
    expect(panelVisible()).toEqual(["vender"])
    expect(document.querySelector('[data-testid="indicador-sin-turno"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="indicador-turno"]')).toBeNull()
    expect(document.querySelector('[data-testid="aviso-sin-turno"]')?.textContent).toContain("No tenés un turno abierto")
    expect(panelDe("turno").hidden).toBe(true)
    expect(panelDe("turno").textContent).toContain("Iniciar turno")
    // «Abrir turno» lleva a la sección Turno (sin convertir el turno en obligatorio: la venta sigue disponible).
    await click([...document.querySelectorAll('[data-testid="aviso-sin-turno"] button')][0] as HTMLButtonElement)
    expect(panelVisible()).toEqual(["turno"])
    expect(pestana("turno").getAttribute("aria-selected")).toBe("true")
    expect(document.getElementById("caja-vender")).not.toBeNull()
    await act(async () => root.unmount())
  })

  test("el carrito y el inicio de venta sobreviven a la apertura y al cierre del turno y a los cambios de pestaña: la venta NUNCA se vuelve a montar", async () => {
    const root = await renderPage()
    const ventasAntes = document.getElementById("caja-vender")
    await tapProduct("Agua")
    await tapProduct("Agua")
    expect(cantidadEnCarrito()).toEqual(["2"])
    expect(calls.filter((c) => c === "POST /api/operativo/caja/kiosco-1/ventas/inicio")).toHaveLength(1)
    const inicioGuardado = window.sessionStorage.getItem(INICIO_KEY)
    expect(inicioGuardado).toContain("inicio-1")

    // Recorrer todas las secciones y volver: mismo nodo, mismo carrito.
    for (const id of ["turno", "ventas", "salidas", "mas", "vender"]) {
      await click(pestana(id))
      expect(panelVisible()).toEqual([id])
    }
    expect(document.getElementById("caja-vender")).toBe(ventasAntes)
    expect(cantidadEnCarrito()).toEqual(["2"])

    // El servidor confirma un turno abierto → indicador en el encabezado; el aviso desaparece; Vender sin el detalle del turno.
    turnoAbierto = true
    await refrescarTurno()
    expect(document.querySelector('[data-testid="indicador-turno"]')?.textContent).toContain("Turno abierto · Caja principal")
    expect(document.querySelector('[data-testid="aviso-sin-turno"]')).toBeNull()
    expect(panelVisible()).toEqual(["vender"])
    expect(panelDe("vender").textContent).not.toContain("Cerrar turno")
    expect(panelDe("turno").textContent).toContain("Cerrar turno")
    expect(document.getElementById("caja-vender")).toBe(ventasAntes)
    expect(cantidadEnCarrito()).toEqual(["2"])
    expect(window.sessionStorage.getItem(INICIO_KEY)).toBe(inicioGuardado)
    // El indicador lleva a Turno.
    await click((document.querySelector('[data-testid="indicador-turno"]') as HTMLElement).closest("button") as HTMLButtonElement)
    expect(panelVisible()).toEqual(["turno"])
    await click(pestana("vender"))

    // El turno se cierra (en otro dispositivo) → vuelve el aviso, con el mismo carrito.
    turnoAbierto = false
    await refrescarTurno()
    expect(document.querySelector('[data-testid="indicador-turno"]')).toBeNull()
    expect(document.querySelector('[data-testid="aviso-sin-turno"]')).not.toBeNull()
    expect(document.getElementById("caja-vender")).toBe(ventasAntes)
    expect(cantidadEnCarrito()).toEqual(["2"])
    expect(window.sessionStorage.getItem(INICIO_KEY)).toBe(inicioGuardado)
    // Ningún inicio nuevo ni relectura por la navegación.
    expect(calls.filter((c) => c === "POST /api/operativo/caja/kiosco-1/ventas/inicio")).toHaveLength(1)
    await act(async () => root.unmount())
  })

  test("accesible: pestañas con su panel, un solo panel visible, todas las secciones montadas y los accesos de «Más» presentes", async () => {
    turnoAbierto = true
    const root = await renderPage()
    const tabs = [...document.querySelectorAll('[role="tablist"] [role="tab"]')] as HTMLElement[]
    expect(tabs.map((t) => t.getAttribute("data-testid"))).toEqual(["pestana-vender", "pestana-turno", "pestana-ventas", "pestana-salidas", "pestana-mas"])
    for (const t of tabs) expect(document.getElementById(t.getAttribute("aria-controls")!)?.getAttribute("role")).toBe("tabpanel")
    expect(panelVisible()).toEqual(["vender"])
    // Todas montadas (aunque ocultas): turno, historial de ventas, salidas y herramientas.
    expect(document.getElementById("turno-caja-titulo")).not.toBeNull()
    expect(document.getElementById("salidas-caja-titulo")).not.toBeNull()
    expect(document.querySelector('nav[aria-label="Herramientas de Caja"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="acceso-recepciones"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="acceso-etiquetas"]')).not.toBeNull()
    // Historial de salidas plegado por defecto (sin cambios).
    expect((document.querySelector('[data-testid="historial-salidas-plegable"]') as HTMLDetailsElement).open).toBe(false)
    await act(async () => root.unmount())
  })
})

describe("T7-F4 — acceso a «Productos» con el permiso vencido", () => {
  const claveLocal = "deligo:catalogo-pendiente:/api/operativo/caja/kiosco-1/catalogo:emp-1"
  test("sin guardado pendiente propio: no hay acceso al catálogo", async () => {
    window.localStorage.removeItem(claveLocal)
    const root = await renderPage()
    expect(document.querySelector('[data-testid="acceso-catalogo"]')).toBeNull()
    await act(async () => root.unmount())
  })
  test("con un guardado propio sin confirmar: aparece el acceso para resolverlo (sólo para ese empleado)", async () => {
    window.localStorage.setItem(claveLocal, JSON.stringify({ clave: "k", contenido: "c", nombre: "Yerba" }))
    window.localStorage.setItem("deligo:catalogo-pendiente:/api/operativo/caja/kiosco-1/catalogo:emp-otro", JSON.stringify({ clave: "k2", contenido: "c2", nombre: "Ajeno" }))
    const root = await renderPage()
    expect(document.querySelector('[data-testid="acceso-catalogo"]')!.textContent).toContain("guardado sin confirmar")
    await act(async () => root.unmount())
    window.localStorage.clear()
  })
})