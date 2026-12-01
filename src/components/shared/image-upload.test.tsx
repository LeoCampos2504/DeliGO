// ============================================
// T7-F3 — ImageUpload: owner family declared, visible error, previous image kept (happy-dom)
// ============================================
import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterAll(() => {
  GlobalRegistrator.unregister()
})

const React = await import("react")
const { createRoot } = await import("react-dom/client")
const { act } = React
const { ImageUpload, MultiImageUpload, uploadEndpoint } = await import("./image-upload")

const ANTERIOR = "https://res.cloudinary.com/demo/image/upload/v1/productos/tienda/anterior.jpg"
const NUEVA = "https://res.cloudinary.com/demo/image/upload/v1/productos/tienda/nueva.jpg"
const originalFetch = globalThis.fetch
let calls: string[] = []

function respond(status: number, body: unknown) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
  }) as typeof fetch
}

afterEach(() => {
  globalThis.fetch = originalFetch
  calls = []
  document.body.innerHTML = ""
})

async function pick(container: HTMLElement, size = 1000) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  const file = new File([new Uint8Array(size)], "foto.png", { type: "image/png" })
  Object.defineProperty(input, "files", { configurable: true, value: [file] })
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10))
  })
}

async function renderUpload(value: string | null, category: "productos" | "chat" = "productos") {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  const changes: string[] = []
  const uploading: boolean[] = []
  await act(async () =>
    root.render(<ImageUpload value={value} onChange={(u) => changes.push(u)} onUploadingChange={(b) => uploading.push(b)} category={category} slug="" />)
  )
  return { container, root, changes, uploading }
}

describe("T7-F3 — uploadEndpoint", () => {
  test("business categories declare the owner family; chat keeps the previous request", () => {
    for (const c of ["productos", "agregados", "ingredientes", "logos", "banners", "fondos"] as const) {
      expect(uploadEndpoint(c)).toBe("/api/upload?actorFamily=negocio")
    }
    expect(uploadEndpoint("chat")).toBe("/api/upload")
  })
})

describe("T7-F3 — ImageUpload", () => {
  test("owner upload: request carries ?actorFamily=negocio, the new URL is returned, no error shown", async () => {
    respond(200, { url: NUEVA })
    const { container, root, changes, uploading } = await renderUpload(null)
    await pick(container)
    expect(calls).toEqual(["/api/upload?actorFamily=negocio"])
    expect(changes).toEqual([NUEVA])
    expect(uploading).toEqual([true, false])
    expect(container.querySelector('[data-testid="image-upload-error"]')).toBeNull()
    await act(async () => root.unmount())
  })

  test("401: visible message inside the form, previous image kept (onChange never called)", async () => {
    respond(401, { error: "No autenticado" })
    const { container, root, changes, uploading } = await renderUpload(ANTERIOR)
    await pick(container)
    const error = container.querySelector('[data-testid="image-upload-error"]')!
    expect(error.getAttribute("role")).toBe("alert")
    expect(error.textContent).toContain("sesión de dueño")
    expect(changes).toEqual([])
    expect(container.querySelector("img")!.getAttribute("src")).toBe(ANTERIOR)
    expect(uploading).toEqual([true, false])
    await act(async () => root.unmount())
  })

  test("server validation error is shown as sent; a later successful upload clears it", async () => {
    respond(400, { error: "Contenido de archivo invalido" })
    const { container, root, changes } = await renderUpload(null)
    await pick(container)
    expect(container.querySelector('[data-testid="image-upload-error"]')!.textContent).toBe("Contenido de archivo invalido")
    respond(200, { url: NUEVA })
    await pick(container)
    expect(container.querySelector('[data-testid="image-upload-error"]')).toBeNull()
    expect(changes).toEqual([NUEVA])
    await act(async () => root.unmount())
  })

  test("network failure and oversized file: visible message, nothing uploaded or changed", async () => {
    const offline = async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      throw new Error("offline")
    }
    // typed mock: same call signature as fetch plus Bun's fetch.preconnect
    globalThis.fetch = Object.assign(offline, { preconnect: originalFetch.preconnect })
    const { container, root, changes } = await renderUpload(ANTERIOR)
    await pick(container)
    expect(container.querySelector('[data-testid="image-upload-error"]')!.textContent).toContain("conexión")
    respond(200, { url: NUEVA })
    await pick(container, 6 * 1024 * 1024)
    expect(container.querySelector('[data-testid="image-upload-error"]')!.textContent).toContain("Máximo 5MB")
    expect(calls).toEqual([])
    expect(changes).toEqual([])
    await act(async () => root.unmount())
  })

  test("MultiImageUpload (product gallery) also declares the owner family", async () => {
    respond(200, { url: NUEVA })
    const container = document.createElement("div")
    document.body.appendChild(container)
    const root = createRoot(container)
    const changes: string[][] = []
    await act(async () => root.render(<MultiImageUpload value={[]} onChange={(u) => changes.push(u)} category="productos" slug="" />))
    await pick(container)
    expect(calls).toEqual(["/api/upload?actorFamily=negocio"])
    expect(changes).toEqual([[NUEVA]])
    await act(async () => root.unmount())
  })
})
