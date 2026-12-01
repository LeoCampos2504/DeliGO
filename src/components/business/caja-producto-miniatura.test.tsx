// ============================================
// T7-F3 — Product images in Caja (happy-dom)
// ============================================
// Unit: the Cloudinary delivery thumbnail helper and the fallback chain
// (thumbnail → original → placeholder). Integration: the real CajaTab /
// VenderView (shared by the owner Caja, the employee's personal Caja and the
// terminal) shows the thumbnail in the grid, the variant picker and the cart,
// and selection / cart / checkout behave exactly as without images, including
// when the image fails to load.
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterAll(() => {
  GlobalRegistrator.unregister()
})

mock.module("sonner", () => ({ toast: { success: mock(() => {}), error: mock(() => {}) } }))
mock.module("@/components/business/barcode-scanner", () => ({ BarcodeScanner: () => null }))

const React = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { act } = React
const { CajaTab } = await import("./caja-tab")
const { ProductoMiniatura, urlMiniaturaCaja, CAJA_MINIATURA_TRANSFORMACION } = await import("./caja-producto-miniatura")

const T = CAJA_MINIATURA_TRANSFORMACION
const REMERA = "https://res.cloudinary.com/demo/image/upload/v1712345678/productos/tienda/remera-vertical.jpg"
const PIZZA = "https://res.cloudinary.com/demo/image/upload/v1712345678/productos/resto/pizza-horizontal.png"

describe("T7-F3 — urlMiniaturaCaja", () => {
  test("Cloudinary image upload URL → one derived thumbnail size, original path kept", () => {
    expect(urlMiniaturaCaja(REMERA)).toBe(`https://res.cloudinary.com/demo/image/upload/${T}/v1712345678/productos/tienda/remera-vertical.jpg`)
    expect(urlMiniaturaCaja(PIZZA)).toBe(`https://res.cloudinary.com/demo/image/upload/${T}/v1712345678/productos/resto/pizza-horizontal.png`)
  })

  test("idempotent, and an existing transformation is chained, not replaced", () => {
    const once = urlMiniaturaCaja(REMERA)!
    expect(urlMiniaturaCaja(once)).toBe(once)
    expect(urlMiniaturaCaja("https://res.cloudinary.com/demo/image/upload/w_800/x.jpg")).toBe(
      `https://res.cloudinary.com/demo/image/upload/${T}/w_800/x.jpg`
    )
  })

  test("anything else is returned untouched (local uploads, raw files, other hosts, query strings); empty → null", () => {
    expect(urlMiniaturaCaja("/uploads/productos/a.jpg")).toBe("/uploads/productos/a.jpg")
    expect(urlMiniaturaCaja("https://res.cloudinary.com/demo/raw/upload/a.pdf")).toBe("https://res.cloudinary.com/demo/raw/upload/a.pdf")
    expect(urlMiniaturaCaja("https://example.com/image/upload/a.jpg")).toBe("https://example.com/image/upload/a.jpg")
    expect(urlMiniaturaCaja(`${REMERA}?x=1`)).toBe(`${REMERA}?x=1`)
    expect(urlMiniaturaCaja(null)).toBeNull()
    expect(urlMiniaturaCaja("   ")).toBeNull()
  })
})

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}

function failImage(img: HTMLImageElement) {
  return act(async () => {
    img.dispatchEvent(new Event("error"))
  })
}

describe("T7-F3 — ProductoMiniatura", () => {
  afterEach(() => {
    document.body.innerHTML = ""
  })

  async function render(src: string | null) {
    const container = document.createElement("div")
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => root.render(<ProductoMiniatura src={src} alt="Remera" className="h-10 w-10" />))
    return { container, root }
  }

  test("fixed box, whole image (object-contain), lazy and async, never intercepts taps", async () => {
    const { container, root } = await render(REMERA)
    const box = container.querySelector('[data-testid="caja-miniatura"]') as HTMLElement
    expect(box.className).toContain("h-10 w-10")
    expect(box.className).toContain("overflow-hidden")
    const img = box.querySelector("img")!
    expect(img.getAttribute("src")).toBe(urlMiniaturaCaja(REMERA))
    expect(img.getAttribute("loading")).toBe("lazy")
    expect(img.getAttribute("decoding")).toBe("async")
    expect(img.className).toContain("object-contain")
    expect(img.className).not.toContain("object-cover")
    expect(img.className).toContain("pointer-events-none")
    await act(async () => root.unmount())
  })

  test("thumbnail fails → original once → placeholder", async () => {
    const { container, root } = await render(PIZZA)
    await failImage(container.querySelector("img")!)
    expect(container.querySelector("img")!.getAttribute("src")).toBe(PIZZA)
    await failImage(container.querySelector("img")!)
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("svg")).not.toBeNull()
    await act(async () => root.unmount())
  })

  test("no image → discreet placeholder, no request", async () => {
    const { container, root } = await render(null)
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("svg")).not.toBeNull()
    await act(async () => root.unmount())
  })
})

// ---------- Real VenderView ----------

function producto(id: string, nombre: string, precio: number, imagenUrl: string | null, extra: Record<string, unknown> = {}) {
  return {
    id, nombre, precio, categoria: "General", imagenUrl, eliminado: false,
    controlStock: false, stockCantidad: 0, stockMinimo: 0, variantes: [], marca: null, sku: null, codigoBarras: null,
    ...extra,
  }
}
function variante(id: string, nombre: string, precio: number) {
  return { id, nombre, precio, activo: true, controlStock: false, stockCantidad: 0, sku: null, codigoBarras: null }
}

let catalogGets = 0
let otherGets: string[] = []
let ventaPosts: Array<{ items: Array<{ productoId: string; varianteId?: string; cantidad: number }> }> = []
const originalFetch = globalThis.fetch

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

describe("T7-F3 — VenderView shows images without changing selection, cart or checkout", () => {
  beforeEach(() => {
    catalogGets = 0
    otherGets = []
    ventaPosts = []
    const catalog = [
      producto("p-remera", "Remera", 0, REMERA, { variantes: [variante("v-s", "Talle S", 9000), variante("v-m", "Talle M", 9500)] }),
      producto("p-pizza", "Pizza", 7000, PIZZA),
      producto("p-sin", "Yerba", 3000, null),
    ]
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === "/api/negocio/productos") {
        catalogGets++
        return jsonResponse(catalog)
      }
      if (url === "/api/negocio/categorias") return jsonResponse({ categorias: [] })
      if (url === "/api/negocio/caja/cajas") return jsonResponse({ modoTurnos: "OPCIONAL", cajas: [] })
      if (url === "/api/negocio/caja/ventas" && init?.method === "POST") {
        ventaPosts.push(JSON.parse(String(init.body)))
        return jsonResponse({ id: "venta-1", total: 0, metodoPago: "EFECTIVO", cantidadItems: 0, items: [], createdAt: new Date().toISOString() }, 201)
      }
      if (url === "/api/negocio/caja/ventas") return jsonResponse({ ventasHoy: [], resumenHoy: {} })
      otherGets.push(url)
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    document.body.innerHTML = ""
  })

  async function renderCaja() {
    const container = document.createElement("div")
    document.body.appendChild(container)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const root = createRoot(container)
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <CajaTab negocio={{ id: "neg-1" }} />
        </QueryClientProvider>
      )
    })
    await flush(60)
    return { root }
  }

  function tile(nombre: string): HTMLButtonElement {
    const b = [...document.querySelectorAll("button")].find((x) => x.querySelector("p")?.textContent === nombre)
    if (!b) throw new Error(`tile not found: ${nombre}`)
    return b as HTMLButtonElement
  }
  function buttonByText(text: string): HTMLButtonElement {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim().startsWith(text))
    if (!b) throw new Error(`button not found: ${text}`)
    return b as HTMLButtonElement
  }
  async function click(el: HTMLElement) {
    await act(async () => {
      el.click()
    })
    await flush()
  }

  test("grid: thumbnail per product (vertical and horizontal in the same square box), placeholder without image", async () => {
    const { root } = await renderCaja()
    for (const [nombre, url] of [["Remera", REMERA], ["Pizza", PIZZA]] as const) {
      const img = tile(nombre).querySelector("img")!
      expect(img.getAttribute("src")).toBe(urlMiniaturaCaja(url))
      expect(img.getAttribute("alt")).toBe(nombre)
      expect(img.closest('[data-testid="caja-miniatura"]')!.className).toContain("aspect-square")
    }
    expect(tile("Yerba").querySelector("img")).toBeNull()
    expect(tile("Yerba").querySelector('[data-testid="caja-miniatura"] svg')).not.toBeNull()
    expect(catalogGets).toBe(1)
    // No request per product or per image (the T7-F1 withdrawal context read is pre-existing and unrelated).
    expect(otherGets.filter((u) => u !== "/api/negocio/caja/retiros-personales/contexto")).toEqual([])
    await act(async () => root.unmount())
  })

  test("variant without its own image: picker shows the product image; the chosen variant lands in the cart with a thumbnail", async () => {
    const { root } = await renderCaja()
    await click(tile("Remera"))
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain("Elegí una variante — Remera")
    expect(dialog.querySelector('[data-testid="caja-miniatura"] img')!.getAttribute("src")).toBe(urlMiniaturaCaja(REMERA))
    await click([...dialog.querySelectorAll("button")].find((b) => b.textContent?.includes("Talle M")) as HTMLButtonElement)
    const row = [...document.querySelectorAll("p.truncate")].find((p) => p.textContent === "Remera — Talle M")!.closest("div.flex")!
    expect(row.querySelector('[data-testid="caja-miniatura"] img')!.getAttribute("src")).toBe(urlMiniaturaCaja(REMERA))
    await act(async () => root.unmount())
  })

  test("an image that fails to load never blocks the sale: same cart, same checkout payload", async () => {
    const { root } = await renderCaja()
    const pizza = tile("Pizza")
    await failImage(pizza.querySelector("img")!)
    await failImage(pizza.querySelector("img")!)
    expect(pizza.querySelector("img")).toBeNull()
    await click(pizza)
    await click(tile("Yerba"))
    const pizzaRow = [...document.querySelectorAll("p.truncate")].find((p) => p.textContent === "Pizza")!.closest("div.flex")!
    await click(pizzaRow.querySelectorAll("button")[1] as HTMLButtonElement) // existing + control
    await click(buttonByText("Cobrar"))
    await click(buttonByText("Confirmar venta"))
    expect(ventaPosts).toHaveLength(1)
    expect(ventaPosts[0].items).toEqual([
      { productoId: "p-pizza", cantidad: 2 },
      { productoId: "p-sin", cantidad: 1 },
    ])
    await act(async () => root.unmount())
  })
})
