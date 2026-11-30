// ============================================
// T7-F2 — Terminal de Caja: identificación, aislamiento entre responsables y transporte (happy-dom)
// ============================================
// Prueba que la terminal sólo usa sus rutas, que elegir un nombre no alcanza (PIN en un campo de contraseña
// numérico sin autocompletar), que el PIN nunca queda en el navegador, y el aislamiento pedido en la revisión
// independiente: la identidad queda fija por carga de página (cualquier cambio RECARGA el documento y nunca se
// adopta la nueva identidad en caliente), sin identificación las rutas de Caja no salen, al desmontarse el
// transporte queda cerrado, y las confirmaciones con PIN simultáneas comparten un solo diálogo.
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
const { CajaTerminalProvider, useCajaTerminal } = await import("./caja-terminal-provider")
const { __reiniciarTransporteParaPruebas } = await import("@/lib/caja-terminal-fetch")

type Llamada = { url: string; method: string; headers: Headers; body: string | null }
type Responsable = { identificacionId: string; empleadoId: string; nombre: string; desde: string }
let llamadas: Llamada[] = []
let responsable: Responsable | null = null
let respuestasCaja: Array<() => Response> = []
let recargas = 0
const recargarPagina = () => {
  recargas++
}
const ANA: Responsable = { identificacionId: "ident-A", empleadoId: "e1", nombre: "Ana", desde: new Date().toISOString() }
const BETO: Responsable = { identificacionId: "ident-B", empleadoId: "e2", nombre: "Beto", desde: new Date().toISOString() }
const CONTEXTO = () => ({
  ok: true,
  negocio: { id: "n1", nombre: "Kiosco Uno", slug: "kiosco-1", colorPrincipal: "#000", logoUrl: null },
  terminal: { id: "t1", nombre: "Caja principal" },
  responsable,
  empleados: [{ id: "e1", nombre: "Ana" }, { id: "e2", nombre: "Beto" }],
})

const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  llamadas.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : null })
  if (url === "/api/operaciones/caja/contexto") return new Response(JSON.stringify(CONTEXTO()), { status: 200 })
  if (url === "/api/operaciones/caja/identificacion") {
    responsable = ANA
    return new Response(JSON.stringify({ ok: true, identificacionId: ANA.identificacionId }), { status: 200 })
  }
  if (url === "/api/operaciones/caja/identificacion/confirmacion") return new Response(JSON.stringify({ ok: true }), { status: 200 })
  const r = respuestasCaja.shift()
  return r ? r() : new Response(JSON.stringify({ ok: true }), { status: 200 })
}) as typeof fetch

beforeEach(() => {
  llamadas = []
  responsable = null
  respuestasCaja = []
  recargas = 0
  window.sessionStorage.clear()
  window.localStorage.clear()
  // En el navegador window === globalThis; en happy-dom se igualan a mano (el transporte envuelve window.fetch).
  __reiniciarTransporteParaPruebas(fakeFetch)
  globalThis.fetch = fakeFetch
})

/** Hijo mínimo que hace lo que una pantalla de Caja: una operación que, ante 401, pide releer el contexto. */
function Hijo() {
  const t = useCajaTerminal()
  return React.createElement(
    "button",
    {
      id: "vender",
      onClick: async () => {
        const r = await window.fetch("/api/operativo/caja/kiosco-1/ventas", { method: "POST", body: "{}" })
        if (r.status === 401) t.recargar()
      },
    },
    "Vender"
  )
}

async function montar(hijo: React.ReactNode = React.createElement("p", { id: "hijo" }, "Caja")) {
  const div = document.createElement("div")
  document.body.innerHTML = ""
  document.body.appendChild(div)
  const root = createRoot(div)
  await act(async () => {
    root.render(React.createElement(CajaTerminalProvider, { recargarPagina, children: hijo }))
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })
  return { div, root }
}

const botones = (div: HTMLElement) => [...div.querySelectorAll("button")] as HTMLButtonElement[]
const cajaCalls = () => llamadas.filter((l) => l.url.startsWith("/api/operativo/caja/"))
const escribir = async (campo: HTMLInputElement, valor: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(campo, valor)
    campo.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("T7-F2 — identificación del responsable en la terminal", () => {
  test("lista los nombres; elegir uno pide el PIN (contraseña numérica, sin autocompletar); el PIN no queda en el navegador; identificar RECARGA", async () => {
    const { div, root } = await montar()
    expect(div.textContent).toContain("¿Quién atiende la Caja?")
    expect(div.querySelector("#hijo")).toBeNull()
    const ana = botones(div).find((b) => b.textContent?.includes("Ana"))!
    await act(async () => ana.click())
    const campo = div.querySelector('[data-testid="campo-pin"]') as HTMLInputElement
    expect([campo.type, campo.inputMode, campo.autocomplete, campo.maxLength]).toEqual(["password", "numeric", "off", 6])
    await escribir(campo, "40a29b17")
    expect(campo.value).toBe("402917")
    await act(async () => {
      campo.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      await new Promise((r) => setTimeout(r, 20))
    })
    const ident = llamadas.find((l) => l.url === "/api/operaciones/caja/identificacion")!
    expect(JSON.parse(ident.body!)).toEqual({ empleadoId: "e1", pin: "402917" })
    for (const l of llamadas.filter((x) => x !== ident)) expect(l.body ?? "").not.toContain("402917")
    expect(JSON.stringify({ ...window.sessionStorage }) + JSON.stringify({ ...window.localStorage }) + document.cookie).not.toContain("402917")
    // La nueva identidad no se adopta en caliente: se recarga el documento.
    expect(recargas).toBe(1)
    expect(div.querySelector("#hijo")).toBeNull()
    await act(async () => root.unmount())
  })

  test("sin responsable, las rutas de Caja NO salen de la terminal (401 local, sin red)", async () => {
    const { root } = await montar()
    const r = await window.fetch("/api/operativo/caja/kiosco-1/ventas", { method: "POST", body: "{}" })
    expect([r.status, (await r.json()).estado]).toEqual([401, "identificacion_requerida"])
    expect(cajaCalls()).toHaveLength(0)
    await act(async () => root.unmount())
  })
})

describe("T7-F2 — aislamiento entre responsables en el navegador", () => {
  test("con responsable: las rutas de Caja del negocio llevan la identidad de la página; las demás no", async () => {
    responsable = BETO
    const { div, root } = await montar()
    expect(div.querySelector('[data-testid="terminal-caja-responsable"]')?.textContent).toContain("Beto")
    await window.fetch("/api/operativo/caja/kiosco-1/ventas", { method: "POST", body: "{}" })
    await window.fetch("/api/operativo/caja/otro/ventas", { method: "POST", body: "{}" })
    const [propia, ajena] = cajaCalls()
    expect([propia.headers.get("x-deligo-contexto"), propia.headers.get("x-deligo-identificacion")]).toEqual(["terminal", "ident-B"])
    expect([ajena.headers.get("x-deligo-contexto"), ajena.headers.get("x-deligo-identificacion")]).toEqual([null, null])
    await act(async () => root.unmount())
  })

  test("si el servidor ya tiene a OTRO responsable, la página recarga y nunca envía con la identidad nueva", async () => {
    responsable = ANA
    const { root } = await montar(React.createElement(Hijo))
    responsable = BETO // otra pestaña identificó a Beto
    respuestasCaja.push(() => new Response(JSON.stringify({ ok: false, estado: "responsable_cambiado" }), { status: 401 }))
    await act(async () => {
      ;(document.getElementById("vender") as HTMLButtonElement).click()
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(recargas).toBe(1)
    // Una operación demorada de Ana que sale ahora sigue llevando la identidad de Ana (el servidor la rechaza).
    await window.fetch("/api/operativo/caja/kiosco-1/ventas", { method: "POST", body: "{}" })
    const ids = cajaCalls().map((l) => l.headers.get("x-deligo-identificacion"))
    expect(ids.length).toBeGreaterThan(0)
    expect(ids.every((x) => x === "ident-A")).toBe(true)
    await act(async () => root.unmount())
  })

  test("al desmontar la Caja de la terminal el transporte queda CERRADO: nada sale sin encabezados y se recarga", async () => {
    responsable = ANA
    const { root } = await montar()
    await act(async () => root.unmount())
    const r = await window.fetch("/api/operativo/caja/kiosco-1/egresos", { method: "POST", body: "{}" })
    expect([r.status, (await r.json()).estado]).toEqual([401, "terminal_cerrada"])
    expect(cajaCalls()).toHaveLength(0)
    expect(recargas).toBe(1)
  })

  test("«Salir» sin conexión no finge la salida: el responsable sigue y se avisa", async () => {
    responsable = ANA
    const { div, root } = await montar()
    const anterior = window.fetch
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/operaciones/caja/identificacion") throw new TypeError("offline")
      return anterior(input, init)
    }) as typeof fetch
    globalThis.fetch = window.fetch
    const confirmOriginal = window.confirm
    window.confirm = () => true
    await act(async () => {
      botones(div).find((b) => b.textContent?.includes("Salir"))!.click()
      await new Promise((r) => setTimeout(r, 20))
    })
    window.confirm = confirmOriginal
    expect(recargas).toBe(0)
    expect(div.textContent).toContain("No se pudo salir")
    expect(div.querySelector('[data-testid="terminal-caja-responsable"]')?.textContent).toContain("Ana")
    await act(async () => root.unmount())
  })

  test("dos operaciones simultáneas que piden la MISMA confirmación comparten un solo diálogo y ambas reintentan con la identidad de la página", async () => {
    responsable = ANA
    const requerida = () => new Response(JSON.stringify({ code: "CONFIRMACION_PIN_REQUERIDA", contexto: "egreso" }), { status: 403 })
    respuestasCaja.push(requerida, requerida, () => new Response("{}", { status: 201 }), () => new Response("{}", { status: 201 }))
    const { root } = await montar()
    let resultados: Promise<Response[]> = Promise.resolve([])
    await act(async () => {
      resultados = Promise.all([
        window.fetch("/api/operativo/caja/kiosco-1/egresos", { method: "POST", body: '{"n":1}' }),
        window.fetch("/api/operativo/caja/kiosco-1/egresos", { method: "POST", body: '{"n":2}' }),
      ])
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(document.querySelectorAll('[data-testid="terminal-caja-confirmacion"]')).toHaveLength(1)
    const campo = document.querySelector('[data-testid="terminal-caja-confirmacion"] [data-testid="campo-pin"]') as HTMLInputElement
    await escribir(campo, "402917")
    await act(async () => {
      campo.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      await new Promise((r) => setTimeout(r, 30))
    })
    const res = await resultados
    expect(res.map((r) => r.status)).toEqual([201, 201])
    const confirmaciones = llamadas.filter((l) => l.url === "/api/operaciones/caja/identificacion/confirmacion")
    expect(confirmaciones).toHaveLength(1)
    expect(JSON.parse(confirmaciones[0].body!)).toMatchObject({ identificacionId: "ident-A", contexto: "egreso" })
    expect(cajaCalls().map((l) => l.headers.get("x-deligo-identificacion"))).toEqual(["ident-A", "ident-A", "ident-A", "ident-A"])
    await act(async () => root.unmount())
  })

  test("sin terminal válida (401) vuelve a la activación", async () => {
    const sinTerminal = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch
    __reiniciarTransporteParaPruebas(sinTerminal)
    globalThis.fetch = sinTerminal
    routerMock.replace.mockClear()
    const { root } = await montar()
    expect(routerMock.replace).toHaveBeenCalledWith("/operaciones/activar")
    await act(async () => root.unmount())
  })
})
