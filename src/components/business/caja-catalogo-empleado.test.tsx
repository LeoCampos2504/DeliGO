// ============================================
// T7-F4 — catálogo del empleado (happy-dom): foto, categorías, variantes nuevas y códigos de barras
// ============================================
// CatalogoEmpleado real (el mismo de la Caja personal y de la terminal) + ImageUpload, CategoriaSelector, BarcodeField
// y BarcodeScanner reales; sólo se simulan la red y la cámara.
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterAll(() => {
  GlobalRegistrator.unregister()
})

mock.module("next/link", () => {
  const R = require("react") as typeof import("react")
  return { default: ({ href, children, ...rest }: { href: string; children?: import("react").ReactNode }) => R.createElement("a", { href, ...rest }, children) }
})
let inView: Array<{ rawValue: string; format: string }> = []
mock.module("@/lib/barcode-detector-loader", () => ({
  ZXING_READER_WASM_URL: "/vendor/zxing-wasm/test/zxing_reader.wasm",
  loadBarcodeDetector: async () => ({ engine: "wasm", detector: { detect: async () => inView } }),
}))
Object.defineProperty(globalThis.navigator, "mediaDevices", {
  configurable: true,
  value: { getUserMedia: async () => { const track = { stop: () => {}, getCapabilities: () => ({}), applyConstraints: async () => {} }; return { getTracks: () => [track], getVideoTracks: () => [track] } } },
})
const videoProto = globalThis.HTMLVideoElement.prototype as unknown as Record<string, unknown>
Object.defineProperty(videoProto, "readyState", { configurable: true, get: () => 4 })
Object.defineProperty(videoProto, "videoWidth", { configurable: true, get: () => 1280 })
Object.defineProperty(videoProto, "videoHeight", { configurable: true, get: () => 720 })
videoProto.play = async () => {}
videoProto.pause = () => {}
Object.defineProperty(videoProto, "srcObject", { configurable: true, get: () => null, set: () => {} })
;(globalThis.HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ({ drawImage: () => {} })

const React = await import("react")
const { createRoot } = await import("react-dom/client")
const { act } = React
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { CatalogoEmpleado } = await import("./caja-catalogo-empleado")
const { hayAltaPendiente } = await import("@/lib/catalogo-pendientes")

const BASE = "/api/operativo/caja/tienda/catalogo"
const FOTO = "https://res.cloudinary.com/demo/image/upload/v1/productos/tienda/foto.png"
type Llamada = { url: string; method: string; body: unknown }
let llamadas: Llamada[] = []
let permisos = { vigente: true, hasta: new Date(Date.now() + 3600_000).toISOString(), crear: true, editar: true, proveedores: false, precios: true, costos: false, importar: false, stockInicial: false }
let respuestaAlta: () => Response = () => new Response(JSON.stringify({ ok: true, producto: { id: "p-nuevo" }, sinPrecio: false }), { status: 201 })
let estadoAlta: () => Response = () => new Response(JSON.stringify({ ok: true, estado: "NO_REGISTRADA" }), { status: 200 })
let operadorId = "emp-a"
let categoriasServidor: string[] = []
let subida: () => Promise<Response> = async () => new Response(JSON.stringify({ ok: true, url: FOTO }), { status: 200 })
const productos = () => [
  { id: "p-coca", nombre: "Coca-Cola", categoria: "Bebidas", codigoBarras: null, marca: null, unidadMedida: "unidad", imagenUrl: null, precio: 0, variantes: [{ id: "v-15", nombre: "1,5 L", precio: 1500, codigoBarras: "779", activo: true }] },
]
const originalFetch = globalThis.fetch

beforeEach(() => {
  window.localStorage.clear()
  llamadas = []
  inView = []
  categoriasServidor = []
  permisos = { ...permisos, vigente: true, crear: true, editar: true, precios: true, stockInicial: false }
  respuestaAlta = () => new Response(JSON.stringify({ ok: true, producto: { id: "p-nuevo" }, sinPrecio: false }), { status: 201 })
  estadoAlta = () => new Response(JSON.stringify({ ok: true, estado: "NO_REGISTRADA" }), { status: 200 })
  operadorId = "emp-a"
  subida = async () => new Response(JSON.stringify({ ok: true, url: FOTO }), { status: 200 })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].filter(([k]) => k !== "file")) : init?.body ? JSON.parse(String(init.body)) : null
    llamadas.push({ url, method, body })
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (url === BASE && method === "GET") return json({ ok: true, operadorId, permisos, productos: productos(), categorias: categoriasServidor })
    if (url === `${BASE}/imagen`) return subida()
    if (url.startsWith(`${BASE}/altas/`) && method === "GET") return estadoAlta()
    if (url === `${BASE}/productos` && method === "POST") return respuestaAlta()
    if (url.startsWith(`${BASE}/productos/`) && method === "PUT") return json({ ok: true, productoId: "p-coca" })
    if (url.includes("/proveedores")) return json({ ok: true, asociaciones: [], proveedores: [] })
    throw new Error(`unexpected fetch ${method} ${url}`)
  }) as typeof fetch
})
afterEach(() => {
  globalThis.fetch = originalFetch
  document.body.innerHTML = ""
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function wait(ms = 30) { await act(async () => { await sleep(ms) }) }
async function click(el: Element) { await act(async () => { (el as HTMLElement).click() }); await wait() }
async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function key(input: HTMLInputElement, k: string) { await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })) }); await wait() }
function boton(texto: string): HTMLButtonElement {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim().startsWith(texto))
  if (!b) throw new Error(`button not found: ${texto}`)
  return b as HTMLButtonElement
}
async function render() {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => root.render(<QueryClientProvider client={client}><CatalogoEmpleado slug="tienda" volverHref="/x" importarHref="/y" onSinSesion={() => {}} /></QueryClientProvider>))
  await wait(60)
  return { container, root }
}
async function elegirFoto(container: HTMLElement) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(100)], "foto.png", { type: "image/png" })] })
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
}
const posts = () => llamadas.filter((l) => l.method === "POST" && l.url === `${BASE}/productos`)
const puts = () => llamadas.filter((l) => l.method === "PUT")

describe("T7-F4 — categorías: crear una y elegirla en el producto siguiente sin escribirla", () => {
  test("Coca-Cola crea «Bebidas»; Sprite la elige de la lista; «bebidas» escrita a mano no duplica", async () => {
    const { container, root } = await render()
    await click(boton("Nuevo"))
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Coca-Cola")
    const cat = container.querySelector('[data-testid="categoria-selector"]') as HTMLInputElement
    await act(async () => { cat.focus(); cat.dispatchEvent(new FocusEvent("focus")) })
    await typeInto(cat, "Bebidas")
    await click(container.querySelector('[data-testid="categoria-crear"]')!)
    await click(boton("Crear y cargar otro"))
    expect(posts()[0].body).toMatchObject({ nombre: "Coca-Cola", categoria: "Bebidas" })
    // El servidor todavía no la devuelve: igual está disponible al instante para el siguiente producto.
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Sprite")
    const cat2 = container.querySelector('[data-testid="categoria-selector"]') as HTMLInputElement
    await act(async () => { cat2.dispatchEvent(new FocusEvent("focus")) })
    await typeInto(cat2, "beb")
    const opcion = [...container.querySelectorAll('[role="listbox"] button')].find((b) => b.textContent === "Bebidas")
    expect(opcion).toBeDefined()
    await typeInto(cat2, "  bebidas ")
    expect(container.querySelector('[data-testid="categoria-crear"]')).toBeNull() // equivalente: no ofrece crear otra
    await key(cat2, "Enter")
    await click(boton("Crear producto"))
    expect(posts()[1].body).toMatchObject({ nombre: "Sprite", categoria: "Bebidas" })
    await act(async () => root.unmount())
  })
})

describe("T7-F4 — stock inicial, «Crear y cargar otro» y reintentos", () => {
  test("con permiso: stock del producto simple; «Crear y cargar otro» limpia todo menos la categoría", async () => {
    permisos = { ...permisos, stockInicial: true }
    const { container, root } = await render()
    await click(boton("Nuevo"))
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Coca-Cola")
    const cat = container.querySelector('[data-testid="categoria-selector"]') as HTMLInputElement
    await act(async () => { cat.dispatchEvent(new FocusEvent("focus")) })
    await typeInto(cat, "Bebidas")
    await click(container.querySelector('[data-testid="categoria-crear"]')!)
    await typeInto(container.querySelector("#ce-cb") as HTMLInputElement, "7790001")
    await typeInto(container.querySelector("#ce-precio") as HTMLInputElement, "1500")
    await elegirFoto(container)
    await wait()
    await click(container.querySelector('[data-testid="stock-inicial-producto"] input[type="checkbox"]')!)
    await typeInto(container.querySelector("#ce-stock") as HTMLInputElement, "20")
    await typeInto(container.querySelector("#ce-stock-min") as HTMLInputElement, "5")
    await click(boton("Crear y cargar otro"))
    expect(posts()[0].body).toMatchObject({ nombre: "Coca-Cola", categoria: "Bebidas", codigoBarras: "7790001", precio: 1500, imagenUrl: FOTO, stockInicial: { cantidad: 20, stockMinimo: 5 } })
    // Formulario nuevo: sólo la categoría se conserva (y se puede cambiar).
    expect((container.querySelector("#ce-nombre") as HTMLInputElement).value).toBe("")
    expect((container.querySelector('[data-testid="categoria-selector"]') as HTMLInputElement).value).toBe("Bebidas")
    expect((container.querySelector("#ce-cb") as HTMLInputElement).value).toBe("")
    expect((container.querySelector("#ce-precio") as HTMLInputElement).value).toBe("")
    expect(container.querySelector('[data-testid="form-producto-empleado"] img')).toBeNull()
    expect((container.querySelector('[data-testid="stock-inicial-producto"] input[type="checkbox"]') as HTMLInputElement).checked).toBe(false)
    expect(container.querySelector('[data-testid="variante-nueva"]')).toBeNull()
    await act(async () => root.unmount())
  })

  test("resultado incierto: se conserva todo, el reintento usa la MISMA clave y cambiar el formulario no crea otra operación", async () => {
    let fallar = true
    respuestaAlta = () => (fallar ? new Response(JSON.stringify({ ok: false, error: "Error temporal" }), { status: 500 }) : new Response(JSON.stringify({ ok: true, producto: { id: "p-nuevo" }, repetido: true }), { status: 201 }))
    const { container, root } = await render()
    await click(boton("Nuevo"))
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Yerba")
    await click(boton("Crear producto"))
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("No se pudo confirmar")
    expect((container.querySelector("#ce-nombre") as HTMLInputElement).value).toBe("Yerba")
    await click(boton("Crear producto"))
    // El empleado cambia el formulario antes de reintentar: primero se confirma el envío anterior, sin clave nueva.
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Yerba mate")
    fallar = false
    await click(boton("Crear producto"))
    const enviados = posts().map((x) => x.body as Record<string, unknown>)
    expect(enviados).toHaveLength(3)
    expect(new Set(enviados.map((b) => b.idempotencyKey)).size).toBe(1)
    expect(enviados[2].nombre).toBe("Yerba") // se reenvió el contenido ORIGINAL, no el modificado
    expect(container.textContent).toContain("ya estaba registrado y no se duplicó")
    await act(async () => root.unmount())
  })

  test("rechazo definitivo (4xx): se conserva el formulario y un contenido distinto usa una clave nueva", async () => {
    let rechazar = true
    respuestaAlta = () => (rechazar ? new Response(JSON.stringify({ ok: false, error: "Nombre inválido" }), { status: 400 }) : new Response(JSON.stringify({ ok: true, producto: { id: "p-nuevo" } }), { status: 201 }))
    const { container, root } = await render()
    await click(boton("Nuevo"))
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "X")
    await click(boton("Crear producto"))
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("Nombre inválido")
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Yerba")
    rechazar = false
    await click(boton("Crear producto"))
    const claves = posts().map((x) => (x.body as Record<string, unknown>).idempotencyKey)
    expect(claves).toHaveLength(2)
    expect(claves[1]).not.toBe(claves[0])
    await act(async () => root.unmount())
  })

  test("un guardado incierto sobrevive a la recarga: se ofrece confirmarlo con la misma clave", async () => {
    respuestaAlta = () => new Response("", { status: 502 })
    const primera = await render()
    await click(boton("Nuevo"))
    await typeInto(primera.container.querySelector("#ce-nombre") as HTMLInputElement, "Arroz")
    await click(boton("Crear producto"))
    const clave = (posts()[0].body as Record<string, unknown>).idempotencyKey
    await act(async () => primera.root.unmount())
    document.body.innerHTML = ""
    respuestaAlta = () => new Response(JSON.stringify({ ok: true, producto: { id: "p-arroz" }, repetido: true }), { status: 201 })
    const { container, root } = await render() // «recarga» de la página
    expect(container.querySelector('[data-testid="alta-pendiente"]')!.textContent).toContain("Arroz")
    await click(boton("Confirmar ahora"))
    expect((posts()[1].body as Record<string, unknown>).idempotencyKey).toBe(clave)
    expect(container.querySelector('[data-testid="alta-pendiente"]')).toBeNull()
    await act(async () => root.unmount())
  })

  // Hallazgo B: alta guardada en la base, respuesta perdida y luego permiso vencido o sesión perdida.
  async function dejarPendiente(nombre: string) {
    respuestaAlta = () => { throw new TypeError("network") }
    const r = await render()
    await click(boton("Nuevo"))
    await typeInto(r.container.querySelector("#ce-nombre") as HTMLInputElement, nombre)
    await click(boton("Crear producto"))
    const clave = (posts()[0].body as Record<string, unknown>).idempotencyKey
    await act(async () => r.root.unmount())
    document.body.innerHTML = ""
    return clave
  }

  test("guardada + permiso vencido: la confirmación consulta el estado y la da por guardada sin reenviar", async () => {
    const clave = await dejarPendiente("Fideos")
    respuestaAlta = () => new Response(JSON.stringify({ ok: false, error: "Tu permiso para el catálogo no está vigente" }), { status: 403 })
    estadoAlta = () => new Response(JSON.stringify({ ok: true, estado: "REGISTRADA", productoId: "p-fideos", operacion: "ALTA_PRODUCTO" }), { status: 200 })
    const { container, root } = await render()
    await click(boton("Confirmar ahora"))
    expect(llamadas.some((l) => l.url === `${BASE}/altas/${clave}`)).toBe(true)
    expect(posts()).toHaveLength(1) // no se reenvió nada
    expect(container.querySelector('[data-testid="alta-pendiente"]')).toBeNull()
    expect(container.textContent).toContain("«Fideos» quedó guardado")
    await act(async () => root.unmount())
  })

  test("sin poder verificar (sesión perdida): el pendiente se conserva y se informa", async () => {
    await dejarPendiente("Harina")
    estadoAlta = () => new Response(JSON.stringify({ ok: false, error: "No autenticado" }), { status: 401 })
    const { container, root } = await render()
    await click(boton("Confirmar ahora"))
    expect(container.querySelector('[data-testid="alta-pendiente"]')).not.toBeNull()
    expect(container.textContent).toContain("Todavía no se sabe si «Harina» se guardó")
    expect(posts()).toHaveLength(1)
    await act(async () => root.unmount())
  })

  test("no consta guardada y ahora sin permiso para reenviarla: se conserva (nunca se afirma que no se guardó)", async () => {
    await dejarPendiente("Aceite")
    respuestaAlta = () => new Response(JSON.stringify({ ok: false, error: "Sin permiso" }), { status: 403 })
    const { container, root } = await render()
    await click(boton("Confirmar ahora"))
    expect(posts()).toHaveLength(2) // se reenvió con su clave y el servidor lo rechazó por permiso
    expect(container.querySelector('[data-testid="alta-pendiente"]')).not.toBeNull()
    expect(container.textContent).not.toContain("no se había guardado")
    await click(boton("Descartar"))
    expect(container.textContent).toContain("podría haberse guardado")
    await act(async () => root.unmount())
  })

  test("permiso vencido desde la carga: sin catálogo, pero el guardado propio sin confirmar se puede resolver", async () => {
    await dejarPendiente("Lentejas")
    permisos = { ...permisos, vigente: false, crear: false, editar: false, precios: false }
    estadoAlta = () => new Response(JSON.stringify({ ok: true, estado: "REGISTRADA", productoId: "p-lentejas", operacion: "ALTA_PRODUCTO" }), { status: 200 })
    const { container, root } = await render()
    expect(container.textContent).toContain("No tenés un permiso vigente")
    expect(container.querySelector('ul[aria-label="Productos"]')).toBeNull() // el catálogo no se muestra
    expect([...container.querySelectorAll("button")].some((b) => b.textContent?.includes("Nuevo"))).toBe(false)
    expect(container.querySelector('[data-testid="alta-pendiente"]')!.textContent).toContain("Lentejas")
    await click(boton("Confirmar ahora"))
    expect(posts()).toHaveLength(1) // se resolvió consultando, sin operación nueva
    expect(container.querySelector('[data-testid="alta-pendiente"]')).toBeNull()
    expect(container.textContent).toContain("«Lentejas» quedó guardado")
    expect(hayAltaPendiente("tienda", "emp-a")).toBe(false)
    await act(async () => root.unmount())
  })

  test("reintento directo tras perder el permiso: 403 y no consta guardado → el pendiente se conserva (mismo criterio)", async () => {
    respuestaAlta = () => { throw new TypeError("network") }
    const { container, root } = await render()
    await click(boton("Nuevo"))
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Polenta")
    await click(boton("Crear producto"))
    respuestaAlta = () => new Response(JSON.stringify({ ok: false, error: "Tu permiso para el catálogo no está vigente" }), { status: 403 })
    await click(boton("Crear producto")) // mismo contenido: misma clave
    const enviados = posts().map((x) => (x.body as Record<string, unknown>).idempotencyKey)
    expect(enviados).toHaveLength(2)
    expect(enviados[1]).toBe(enviados[0])
    expect(llamadas.some((l) => l.url.startsWith(`${BASE}/altas/`))).toBe(true)
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("queda pendiente")
    expect(hayAltaPendiente("tienda", "emp-a")).toBe(true)
    expect(hayAltaPendiente("tienda", "emp-b")).toBe(false) // otro responsable de la terminal no lo ve
    await click(boton("Volver"))
    expect(container.querySelector('[data-testid="alta-pendiente"]')!.textContent).toContain("Polenta")
    await act(async () => root.unmount())
  })

  test("terminal compartida: el pendiente de un responsable no se le muestra ni se le reenvía a otro", async () => {
    await dejarPendiente("Galletitas") // queda pendiente para emp-a
    operadorId = "emp-b" // se identifica otro empleado en la misma terminal
    const otro = await render()
    expect(otro.container.querySelector('[data-testid="alta-pendiente"]')).toBeNull()
    await act(async () => otro.root.unmount())
    document.body.innerHTML = ""
    operadorId = "emp-a" // vuelve el responsable original: lo sigue teniendo
    const vuelve = await render()
    expect(vuelve.container.querySelector('[data-testid="alta-pendiente"]')!.textContent).toContain("Galletitas")
    expect(posts()).toHaveLength(1)
    await act(async () => vuelve.root.unmount())
  })

  test("sin permiso de stock inicial: no aparecen campos de stock", async () => {
    const { container, root } = await render()
    await click(boton("Nuevo"))
    expect(container.querySelector('[data-testid="stock-inicial-producto"]')).toBeNull()
    await click(boton("Agregar variante"))
    expect(container.querySelector('[data-testid="stock-inicial-variante"]')).toBeNull()
    await act(async () => root.unmount())
  })
})

describe("T7-F4 — foto del producto", () => {
  test("producto nuevo: sube al endpoint del empleado y bloquea Guardar mientras sube", async () => {
    let terminar: () => void = () => {}
    subida = () => new Promise((r) => { terminar = () => r(new Response(JSON.stringify({ ok: true, url: FOTO }), { status: 200 })) })
    const { container, root } = await render()
    await click(boton("Nuevo"))
    await typeInto(container.querySelector("#ce-nombre") as HTMLInputElement, "Yerba")
    await elegirFoto(container)
    await wait()
    expect(boton("Subiendo foto").disabled).toBe(true)
    expect(llamadas.find((l) => l.url === `${BASE}/imagen`)!.body).toMatchObject({ category: "productos", type: "image" })
    await act(async () => { terminar() })
    await wait()
    await click(boton("Crear producto"))
    expect(posts()[0].body).toMatchObject({ nombre: "Yerba", imagenUrl: FOTO })
    await act(async () => root.unmount())
  })

  test("producto existente: envía el productoId; si la subida falla se ve el error y se conserva la foto anterior", async () => {
    subida = async () => new Response(JSON.stringify({ ok: false, error: "No se pudo guardar la imagen: el almacenamiento de imágenes no está disponible." }), { status: 503 })
    const { container, root } = await render()
    await click([...container.querySelectorAll('ul[aria-label="Productos"] button')][0])
    await elegirFoto(container)
    await wait()
    expect(llamadas.find((l) => l.url === `${BASE}/imagen`)!.body).toMatchObject({ productoId: "p-coca" })
    expect(container.querySelector('[data-testid="image-upload-error"]')!.textContent).toContain("almacenamiento")
    await click(boton("Guardar cambios"))
    expect(puts()).toHaveLength(0) // nada cambió: la foto anterior (ninguna) se conserva
    await act(async () => root.unmount())
  })
})

describe("T7-F4 — variantes nuevas y códigos de barras", () => {
  test("agregar una variante a un producto existente: Enter del lector no guarda; los ceros iniciales se conservan", async () => {
    const { container, root } = await render()
    await click([...container.querySelectorAll('ul[aria-label="Productos"] button')][0])
    await click(boton("Agregar variante"))
    const fila = container.querySelector('[data-testid="variante-nueva"]')!
    await typeInto(fila.querySelector('input[aria-label="Nombre de la variante"]') as HTMLInputElement, "2 L")
    const codigo = fila.querySelector('input[placeholder="Código de barras"]') as HTMLInputElement
    await typeInto(codigo, "0012345")
    await key(codigo, "Enter") // un lector USB/Bluetooth termina con Enter
    expect(puts()).toHaveLength(0)
    await typeInto(fila.querySelector('input[aria-label="Precio de la variante"]') as HTMLInputElement, "2100")
    await click(boton("Guardar cambios"))
    const enviado = puts()[0].body as Record<string, unknown>
    expect(enviado.variantesNuevas).toEqual([{ nombre: "2 L", codigoBarras: "0012345", precio: 2100 }])
    expect(Object.keys(enviado).sort()).toEqual(["idempotencyKey", "variantesNuevas"]) // alta de variantes: con su clave
    expect(String(enviado.idempotencyKey)).toMatch(/^[0-9a-f-]{36}$/)
    await act(async () => root.unmount())
  })

  test("la cámara completa SÓLO el código de la variante desde la que se abrió", async () => {
    const { container, root } = await render()
    await click([...container.querySelectorAll('ul[aria-label="Productos"] button')][0])
    await click(boton("Agregar variante"))
    const fila = container.querySelector('[data-testid="variante-nueva"]')!
    inView = [{ rawValue: "0779123456789", format: "ean_13" }]
    await click(fila.querySelector('button[aria-label="Escanear código de barras"]')!)
    await wait(400)
    expect((fila.querySelector('input[placeholder="Código de barras"]') as HTMLInputElement).value).toBe("0779123456789")
    expect((container.querySelector("#ce-cb") as HTMLInputElement).value).toBe("")
    expect(puts()).toHaveLength(0)
    await act(async () => root.unmount())
  })

  test("variante nueva con permiso de stock: sus campos aparecen sólo en la fila nueva y viajan como stockInicial", async () => {
    permisos = { ...permisos, stockInicial: true }
    const { container, root } = await render()
    await click([...container.querySelectorAll('ul[aria-label="Productos"] button')][0])
    expect(container.querySelector('[data-testid="stock-inicial-producto"]')).toBeNull() // existente: sin existencias editables
    expect(container.querySelector('[data-testid="variante-existente"] [data-testid="stock-inicial-variante"]')).toBeNull()
    await click(boton("Agregar variante"))
    const fila = container.querySelector('[data-testid="variante-nueva"]')!
    await typeInto(fila.querySelector('input[aria-label="Nombre de la variante"]') as HTMLInputElement, "3 L")
    await click(fila.querySelector('[data-testid="stock-inicial-variante"] input[type="checkbox"]')!)
    await typeInto(fila.querySelector('input[aria-label="Stock inicial de la variante"]') as HTMLInputElement, "10")
    await typeInto(fila.querySelector('input[aria-label="Stock mínimo de la variante"]') as HTMLInputElement, "2")
    await click(boton("Guardar cambios"))
    expect((puts()[0].body as Record<string, unknown>).variantesNuevas).toEqual([{ nombre: "3 L", codigoBarras: null, stockInicial: { cantidad: 10, stockMinimo: 2 } }])
    await act(async () => root.unmount())
  })

  test("sin permiso de editar: no hay «Agregar variante» ni foto editable", async () => {
    permisos = { ...permisos, editar: false }
    const { container, root } = await render()
    await click([...container.querySelectorAll('ul[aria-label="Productos"] button')][0])
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Agregar variante")).toBe(false)
    expect((container.querySelector('input[type="file"]') as HTMLInputElement).disabled).toBe(true)
    await act(async () => root.unmount())
  })
})
