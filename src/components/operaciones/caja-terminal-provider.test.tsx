// ============================================
// T7-F2 — Terminal de Caja: pantalla «¿Quién atiende?» y encabezado (happy-dom, fetch simulado)
// ============================================
// Prueba que la terminal sólo usa sus rutas (/api/operaciones/caja/*), que elegir un nombre no alcanza (pide el
// PIN en un campo de contraseña numérico sin autocompletado), que el PIN viaja sólo en el cuerpo de la
// identificación y nunca queda en el navegador, y que con un responsable identificado muestra quién atiende y
// monta las pantallas de Caja con el transporte de terminal (encabezados en las rutas de Caja del negocio).
import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

// Origen http real (el transporte sólo actúa sobre rutas del MISMO origen).
GlobalRegistrator.register({ url: "http://localhost:3000/operaciones/caja" })
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterAll(() => {
  GlobalRegistrator.unregister()
})

const routerMock = { replace: mock(() => {}), push: mock(() => {}) }
mock.module("next/navigation", () => ({ useRouter: () => routerMock }))

const React = await import("react")
const { createRoot } = await import("react-dom/client")
const { act } = React
const { CajaTerminalProvider } = await import("./caja-terminal-provider")

type Llamada = { url: string; method: string; headers: Headers; body: string | null }
let llamadas: Llamada[] = []
let responsable: null | { identificacionId: string; empleadoId: string; nombre: string; desde: string } = null
const CONTEXTO = () => ({
  ok: true,
  negocio: { id: "n1", nombre: "Kiosco Uno", slug: "kiosco-1", colorPrincipal: "#000", logoUrl: null },
  terminal: { id: "t1", nombre: "Caja principal" },
  responsable,
  empleados: [{ id: "e1", nombre: "Ana" }, { id: "e2", nombre: "Beto" }],
})

beforeEach(() => {
  llamadas = []
  responsable = null
  window.sessionStorage.clear()
  window.localStorage.clear()
  // En el navegador window === globalThis; en happy-dom se igualan a mano (el transporte envuelve window.fetch).
  window.fetch = globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    llamadas.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : null })
    if (url === "/api/operaciones/caja/contexto") return new Response(JSON.stringify(CONTEXTO()), { status: 200 })
    if (url === "/api/operaciones/caja/identificacion") {
      responsable = { identificacionId: "ident-1", empleadoId: "e1", nombre: "Ana", desde: new Date().toISOString() }
      return new Response(JSON.stringify({ ok: true, identificacionId: "ident-1" }), { status: 200 })
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }) as typeof fetch
})

async function montar(hijo: React.ReactNode = React.createElement("p", { id: "hijo" }, "Caja")) {
  const div = document.createElement("div")
  document.body.innerHTML = ""
  document.body.appendChild(div)
  const root = createRoot(div)
  await act(async () => {
    root.render(React.createElement(CajaTerminalProvider, null, hijo))
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })
  return { div, root }
}

const botones = (div: HTMLElement) => [...div.querySelectorAll("button")] as HTMLButtonElement[]

describe("T7-F2 — identificación del responsable en la terminal", () => {
  test("lista los nombres; elegir uno pide el PIN (contraseña numérica, sin autocompletar); el PIN sólo viaja en la identificación", async () => {
    const { div, root } = await montar()
    expect(div.textContent).toContain("¿Quién atiende la Caja?")
    expect(div.querySelector("#hijo")).toBeNull()
    expect(llamadas.map((l) => l.url)).toEqual(["/api/operaciones/caja/contexto"])
    const ana = botones(div).find((b) => b.textContent?.includes("Ana"))!
    await act(async () => ana.click())
    const campo = div.querySelector('[data-testid="campo-pin"]') as HTMLInputElement
    expect([campo.type, campo.inputMode, campo.autocomplete, campo.maxLength]).toEqual(["password", "numeric", "off", 6])
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => {
      setter.call(campo, "40a29b17")
      campo.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(campo.value).toBe("402917")
    const form = campo.closest("form")!
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      await new Promise((r) => setTimeout(r, 20))
    })
    const ident = llamadas.find((l) => l.url === "/api/operaciones/caja/identificacion")!
    expect(ident.method).toBe("POST")
    expect(JSON.parse(ident.body!)).toEqual({ empleadoId: "e1", pin: "402917" })
    // Ninguna otra petición llevó el PIN, y no quedó en el navegador.
    for (const l of llamadas.filter((x) => x !== ident)) expect(l.body ?? "").not.toContain("402917")
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain("402917")
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("402917")
    expect(document.cookie).not.toContain("402917")
    // Identificado: encabezado con quién atiende y las pantallas de Caja montadas.
    expect(div.querySelector('[data-testid="terminal-caja-responsable"]')?.textContent).toContain("Ana")
    expect(div.querySelector("#hijo")).not.toBeNull()
    await act(async () => root.unmount())
  })

  test("con responsable: las rutas de Caja del negocio llevan el contexto de terminal; las demás no", async () => {
    responsable = { identificacionId: "ident-9", empleadoId: "e2", nombre: "Beto", desde: new Date().toISOString() }
    const { root } = await montar()
    await act(async () => {
      await window.fetch("/api/operativo/caja/kiosco-1/ventas", { method: "POST", body: "{}" })
      await window.fetch("/api/operativo/caja/otro/ventas", { method: "POST", body: "{}" })
    })
    const propia = llamadas.find((l) => l.url === "/api/operativo/caja/kiosco-1/ventas")!
    const ajena = llamadas.find((l) => l.url === "/api/operativo/caja/otro/ventas")!
    expect([propia.headers.get("x-deligo-contexto"), propia.headers.get("x-deligo-identificacion")]).toEqual(["terminal", "ident-9"])
    expect([ajena.headers.get("x-deligo-contexto"), ajena.headers.get("x-deligo-identificacion")]).toEqual([null, null])
    await act(async () => root.unmount())
    // Desmontada la terminal, el transporte se retira.
    await window.fetch("/api/operativo/caja/kiosco-1/ventas", { method: "POST" })
    expect(llamadas.at(-1)!.headers.get("x-deligo-contexto")).toBeNull()
  })

  test("sin terminal válida (401) vuelve a la activación", async () => {
    window.fetch = globalThis.fetch = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch
    routerMock.replace.mockClear()
    const { root } = await montar()
    expect(routerMock.replace).toHaveBeenCalledWith("/operaciones/activar")
    await act(async () => root.unmount())
  })
})
