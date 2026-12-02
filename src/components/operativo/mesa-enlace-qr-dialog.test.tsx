// T7-F5 — diálogo de QR y enlace de mesa (happy-dom): título con número y nombre, QR del enlace, copiar, compartir
// nativo con alternativa de copia, y P0-B (enlace null → sin QR ni acciones). Sin red: el diálogo no llama APIs.
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register({ url: "https://deligo.ar/operaciones/salon" })
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterAll(() => {
  GlobalRegistrator.unregister()
})

const toasts: string[] = []
mock.module("sonner", () => ({
  toast: {
    success: (m: string) => toasts.push(`ok:${m}`),
    error: (m: string) => toasts.push(`error:${m}`),
  },
}))

const React = await import("react")
const { createRoot } = await import("react-dom/client")
const { act } = React
const { MesaEnlaceQrDialog } = await import("./mesa-enlace-qr-dialog")
const QRCode = (await import("qrcode")).default

let fetchCalls: number
const originalFetch = globalThis.fetch
let copiados: string[]
let compartidos: Array<{ url?: string; title?: string }>

async function flush() {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 20))
  })
}

type Props = { enlace: string | null; nombre?: string; numero?: number; key?: string }
function elemento(props: Props) {
  return React.createElement(MesaEnlaceQrDialog, {
    key: props.key,
    mesa: { numero: props.numero ?? 7, nombre: props.nombre ?? "Ventana" },
    enlace: props.enlace,
    accent: "#FB8C00",
  })
}

function render(props: Props) {
  const host = document.createElement("div")
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(elemento(props))
  })
  return { host, root, rerender: (p: Props) => act(() => root.render(elemento(p))) }
}

const qrDe = (url: string) => QRCode.toDataURL(url, { width: 300, margin: 2, color: { dark: "#000000", light: "#ffffff" } })

function boton(texto: string): HTMLButtonElement {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === texto)
  if (!b) throw new Error(`botón no encontrado: ${texto}`)
  return b as HTMLButtonElement
}

async function abrir() {
  await act(async () => {
    boton("QR y enlace").click()
  })
  await flush()
}

beforeEach(() => {
  toasts.length = 0
  fetchCalls = 0
  copiados = []
  compartidos = []
  globalThis.fetch = (async () => {
    fetchCalls += 1
    throw new Error("el diálogo no debe llamar APIs")
  }) as unknown as typeof fetch
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (t: string) => void copiados.push(t) },
  })
  Object.defineProperty(navigator, "share", { configurable: true, value: undefined })
})

afterEach(() => {
  document.body.innerHTML = ""
  globalThis.fetch = originalFetch
})

describe("T7-F5 — MesaEnlaceQrDialog", () => {
  test("muestra número y nombre de la mesa, el enlace completo y el QR que lo codifica", async () => {
    render({ enlace: "/n/la-esquina?mesa=7" })
    await abrir()
    expect(document.body.textContent).toContain("Mesa 7 — Ventana")
    const url = "https://deligo.ar/n/la-esquina?mesa=7"
    expect(document.querySelector("[data-testid='mesa-enlace-url']")?.textContent).toBe(url)
    const img = document.querySelector("img[alt='QR de la mesa 7']") as HTMLImageElement | null
    expect(img).not.toBeNull()
    const esperado = await QRCode.toDataURL(url, { width: 300, margin: 2, color: { dark: "#000000", light: "#ffffff" } })
    expect(img!.getAttribute("src")).toBe(esperado)
    expect(fetchCalls).toBe(0)
  })

  test("copiar enlace escribe la URL en el portapapeles", async () => {
    render({ enlace: "/n/la-esquina?mesa=7" })
    await abrir()
    await act(async () => {
      boton("Copiar").click()
    })
    await flush()
    expect(copiados).toEqual(["https://deligo.ar/n/la-esquina?mesa=7"])
    expect(toasts).toContain("ok:Enlace copiado")
  })

  test("compartir usa la hoja nativa cuando existe", async () => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: { url?: string; title?: string }) => void compartidos.push(data),
    })
    render({ enlace: "/n/la-esquina?mesa=7" })
    await abrir()
    await act(async () => {
      boton("Compartir").click()
    })
    await flush()
    expect(compartidos).toHaveLength(1)
    expect(compartidos[0].url).toBe("https://deligo.ar/n/la-esquina?mesa=7")
    expect(compartidos[0].title).toBe("Mesa 7 — Ventana")
    expect(copiados).toEqual([])
  })

  test("sin hoja nativa, compartir copia el enlace como alternativa", async () => {
    render({ enlace: "/n/la-esquina?mesa=7" })
    await abrir()
    await act(async () => {
      boton("Compartir").click()
    })
    await flush()
    expect(copiados).toEqual(["https://deligo.ar/n/la-esquina?mesa=7"])
    expect(toasts.some((t) => t.includes("el enlace se copió"))).toBe(true)
  })

  test("si el usuario cancela la hoja nativa no se copia nada", async () => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async () => {
        throw new DOMException("cancelado", "AbortError")
      },
    })
    render({ enlace: "/n/la-esquina?mesa=7" })
    await abrir()
    await act(async () => {
      boton("Compartir").click()
    })
    await flush()
    expect(copiados).toEqual([])
  })

  test("P0-B: sin enlace (ubicación sin calibrar) no hay QR, ni copiar, ni compartir, ni descargar", async () => {
    render({ enlace: null, nombre: "" })
    await abrir()
    expect(document.body.textContent).toContain("Mesa 7")
    expect(document.querySelector("[data-testid='mesa-qr-sin-ubicacion']")).not.toBeNull()
    expect(document.querySelector("img[alt='QR de la mesa 7']")).toBeNull()
    expect(document.querySelector("[data-testid='mesa-enlace-url']")).toBeNull()
    for (const t of ["Copiar", "Compartir", "Descargar"]) {
      expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === t)).toBe(false)
    }
    expect(fetchCalls).toBe(0)
  })

  test("sin API de portapapeles (contexto no seguro) copia con la alternativa, dentro del diálogo", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined })
    const capturas: Array<{ cmd: string; valor?: string; enDialogo: boolean }> = []
    const original = document.execCommand
    document.execCommand = ((cmd: string) => {
      const area = document.querySelector("textarea")
      capturas.push({ cmd, valor: area?.value, enDialogo: !!area?.closest("[role='dialog']") })
      return true
    }) as typeof document.execCommand
    try {
      render({ enlace: "/n/la-esquina?mesa=7" })
      await abrir()
      await act(async () => {
        boton("Copiar").focus()
        boton("Copiar").click()
      })
      await flush()
      expect(capturas).toEqual([{ cmd: "copy", valor: "https://deligo.ar/n/la-esquina?mesa=7", enDialogo: true }])
      expect(document.querySelector("textarea")).toBeNull() // el textarea temporal se retira
      expect(toasts).toContain("ok:Enlace copiado")
    } finally {
      document.execCommand = original
    }
  })

  test("si el portapapeles rechaza la escritura, usa la alternativa; si ambas fallan, avisa sin marcar copiado", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => { throw new DOMException("denegado", "NotAllowedError") } },
    })
    const original = document.execCommand
    let llamadas = 0
    document.execCommand = (() => { llamadas += 1; return false }) as typeof document.execCommand
    try {
      render({ enlace: "/n/la-esquina?mesa=7" })
      await abrir()
      await act(async () => {
        boton("Copiar").click()
      })
      await flush()
      expect(llamadas).toBe(1)
      expect(toasts.some((t) => t.startsWith("error:No se pudo copiar"))).toBe(true)
      expect(document.body.textContent).not.toContain("Copiado")
    } finally {
      document.execCommand = original
    }
  })

  test("al cambiar de mesa con el diálogo abierto no se muestra, descarga ni copia el QR/enlace anterior", async () => {
    const r = render({ enlace: "/n/la-esquina?mesa=7", numero: 7 })
    await abrir()
    const qr7 = await qrDe("https://deligo.ar/n/la-esquina?mesa=7")
    expect((document.querySelector("img[alt='QR de la mesa 7']") as HTMLImageElement).getAttribute("src")).toBe(qr7)

    r.rerender({ enlace: "/n/la-esquina?mesa=8", numero: 8, nombre: "Patio" })
    await flush()
    const srcs = [...document.querySelectorAll("img")].map((i) => i.getAttribute("src"))
    expect(srcs).not.toContain(qr7)
    expect(document.querySelector("[data-testid='mesa-enlace-url']")?.textContent).toBe("https://deligo.ar/n/la-esquina?mesa=8")
    expect(boton("Descargar").disabled).toBe(true)
    await act(async () => {
      boton("Copiar").click()
    })
    await flush()
    expect(copiados).toEqual(["https://deligo.ar/n/la-esquina?mesa=8"])
  })

  test("con key por mesa (como en las pantallas), otra mesa abre con su propio QR", async () => {
    const r = render({ enlace: "/n/la-esquina?mesa=7", numero: 7, key: "m7" })
    await abrir()
    r.rerender({ enlace: "/n/la-esquina?mesa=8", numero: 8, nombre: "Patio", key: "m8" })
    await flush()
    expect(document.querySelector("img")).toBeNull() // remontado: el diálogo anterior se cerró
    await abrir()
    const img = document.querySelector("img[alt='QR de la mesa 8']") as HTMLImageElement | null
    expect(img?.getAttribute("src")).toBe(await qrDe("https://deligo.ar/n/la-esquina?mesa=8"))
    expect(document.body.textContent).toContain("Mesa 8 — Patio")
    expect(fetchCalls).toBe(0)
  })
})
