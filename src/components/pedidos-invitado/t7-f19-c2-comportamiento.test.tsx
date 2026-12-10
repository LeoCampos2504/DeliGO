/// <reference types="bun-types" />

// T7-F19-C2 (correcciones de revisión): comportamiento real en el DOM (happy-dom) de la revisión del
// detalle, del historial de la burbuja y de la reevaluación de avisos pendientes.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import type { ReactNode } from "react"

GlobalRegistrator.register({ url: "https://deligo.test/n/demo" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })
// Web Lock exclusivo (cola de promesas), como el del navegador.
let colaLock: Promise<unknown> = Promise.resolve()
Object.defineProperty(navigator, "locks", {
  configurable: true,
  value: {
    request: (_nombre: string, _opciones: unknown, accion: () => Promise<unknown>) => {
      const turno = colaLock.then(() => accion())
      colaLock = turno.catch(() => undefined)
      return turno
    },
  },
})
let visibilidad: DocumentVisibilityState = "visible"
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibilidad })

let ruta = "/n/demo"
const enlaces: string[] = []
const toasts: Array<{ mensaje: string; ver: () => void }> = []
mock.module("next/navigation", () => ({ usePathname: () => ruta, useRouter: () => ({ push(href: string) { enlaces.push(href) }, replace() {}, back() {} }) }))
mock.module("next/link", () => ({
  default: ({ href, onClick, children, ...resto }: { href: string; onClick?: (e: unknown) => void; children: ReactNode }) => (
    <a href={href} {...resto} onClick={(e) => { e.preventDefault(); onClick?.(e); enlaces.push(href) }}>{children}</a>
  ),
}))
mock.module("sonner", () => ({
  toast: (mensaje: string, opciones: { action: { onClick: () => void } }) => { toasts.push({ mensaje, ver: opciones.action.onClick }) },
}))

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { DetallePedidoInvitadoVista } = await import("./detalle-pedido-invitado")
// T7-F19-C2 (acceso unificado): la burbuja invitada es ahora el modo invitado de la burbuja única.
const { BurbujaMisPedidos } = await import("@/components/mis-pedidos/burbuja-mis-pedidos")
const { claveInvitado, useIdentidadInvitado } = await import("@/lib/pedidos-invitado-cliente")
const { useCapasInvitado, usePestanaMisPedidos } = await import("@/store/capas-invitado-store")

const AMBITO = "AbCdEfGhIjKlMnOp"
const fetchOriginal = globalThis.fetch
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement
let resumenServidor: Record<string, unknown>
let listaServidor: Record<string, unknown>
let detalles: Record<string, { status: number; body: unknown }>
let revisiones: Array<{ id: string; estado: string }>

const pedido = (id: string, extra: Record<string, unknown> = {}) => ({
  id, codigo: id.toUpperCase(), negocioNombre: "Comercio QA", negocioSlug: "demo", logoUrl: null, colorPrincipal: null,
  metodoEntrega: "retiro", estado: "preparando", activo: true, total: 100, fecha: "2026-12-09T00:00:00.000Z", cambioSinRevisar: true, ...extra,
})
const detalle = (id: string, extra: Record<string, unknown> = {}) => ({
  ...pedido(id), ambito: AMBITO, items: [], totalProductos: 100, precioDelivery: 0, tarifaServicio: 0, direccion: null,
  referencia: null, canceladoMotivo: null, ubicacionLocal: null, accesoHasta: null, ...extra,
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  visibilidad = "visible"
  ruta = "/n/demo"
  enlaces.length = 0
  revisiones = []
  detalles = {}
  resumenServidor = { ambito: AMBITO, hayPedidos: true, activos: 1, novedadesTotal: 0, novedades: [], novedadesCompletas: true }
  listaServidor = { ambito: AMBITO, activos: [pedido("o1")], recientes: [], siguienteActivos: null, siguienteRecientes: null }
  useIdentidadInvitado.setState({ generacion: 0, ambito: AMBITO })
  localStorage.clear()
  useCapasInvitado.setState({ barras: {}, bloqueos: {}, secciones: {} })
  usePestanaMisPedidos.setState({ solicitada: null })
  window.history.replaceState(null, "")
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), location.origin)
    if (init?.method === "POST") {
      const id = url.pathname.split("/").at(-2)!
      revisiones.push({ id, estado: (JSON.parse(String(init.body)) as { estado: string }).estado })
      return new Response(null, { status: 204 })
    }
    if (url.pathname === "/api/invitado/pedidos/resumen") return json(resumenServidor)
    if (url.pathname === "/api/invitado/pedidos") return json(listaServidor)
    const respuesta = detalles[url.pathname.split("/").at(-1)!]
    return respuesta ? json(respuesta.body, respuesta.status) : json({ code: "PEDIDO_NO_DISPONIBLE" }, 404)
  }) as typeof fetch
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host.remove()
  document.body.innerHTML = ""
  globalThis.fetch = fetchOriginal
})

async function montar(elemento: ReactNode, qc = new QueryClient()) {
  root = createRoot(host)
  await act(async () => root!.render(<QueryClientProvider client={qc}>{elemento}</QueryClientProvider>))
  return qc
}
async function tic(ms = 20) {
  await act(async () => { await new Promise((r) => setTimeout(r, ms)) })
}
async function esperar(condicion: () => boolean, ms = 3000) {
  const fin = Date.now() + ms
  while (!condicion()) {
    if (Date.now() > fin) throw new Error("condición no alcanzada")
    await tic(10)
  }
}
const dialogo = () => document.querySelector("[role=dialog]")
const burbuja = () => document.querySelector<HTMLButtonElement>("button[aria-label^='Mis pedidos']")
const nivelHistorial = () => (window.history.state as { deligoPedidosInvitado?: { nivel: number } } | null)?.deligoPedidosInvitado?.nivel ?? 0
async function navegar(accion: () => void) {
  await act(async () => {
    accion()
    await new Promise((r) => setTimeout(r, 30))
  })
}

describe("avisos: pendientes reevaluados al liberarse", () => {
  // El sembrado es por carga del documento: los pasos van en una sola prueba, en orden.
  test("teclado, pestaña oculta y capa bloqueante; «Ver» con la sección visible", async () => {
    const clave = (n: number) => `clave${String(n).padStart(17, "0")}`
    resumenServidor = { ...resumenServidor, novedadesTotal: 1, novedades: [clave(1)] }
    const qc = await montar(<BurbujaMisPedidos />)
    const refrescar = async (novedades: string[]) => {
      resumenServidor = { ...resumenServidor, novedadesTotal: novedades.length, novedades }
      await act(async () => { await qc.invalidateQueries({ queryKey: ["invitado"] }) })
      await esperar(() => (qc.getQueryData<{ novedades: string[] }>(claveInvitado(0, "resumen"))?.novedades.length ?? 0) === novedades.length)
      await tic(50)
    }
    await esperar(() => !!burbuja())
    await tic(50)
    expect(toasts).toHaveLength(0) // siembra silenciosa

    // Teclado abierto (campo con foco): queda pendiente; al cerrarlo, un aviso.
    const campo = document.createElement("input")
    document.body.appendChild(campo)
    campo.focus()
    await refrescar([clave(1), clave(2)])
    expect(toasts).toHaveLength(0)
    await act(async () => { campo.blur() })
    await esperar(() => toasts.length === 1)
    expect(toasts[0].mensaje).toBe("Hay novedades en tu pedido")

    // Pestaña oculta: pendiente; al volver visible, un aviso.
    visibilidad = "hidden"
    await refrescar([clave(1), clave(2), clave(3)])
    expect(toasts).toHaveLength(1)
    visibilidad = "visible"
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    await esperar(() => toasts.length === 2)

    // Capa bloqueante: pendiente; al cerrarse, un aviso. Sin repeticiones después.
    await act(async () => useCapasInvitado.getState().fijarBloqueo("hoja", true))
    await refrescar([clave(1), clave(2), clave(3), clave(4)])
    expect(toasts).toHaveLength(2)
    await act(async () => useCapasInvitado.getState().fijarBloqueo("hoja", false))
    await esperar(() => toasts.length === 3)
    await refrescar([clave(1), clave(2), clave(3), clave(4)])
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    await tic(50)
    expect(toasts).toHaveLength(3)

    // «Ver» con la sección completa visible: pide la pestaña Invitado, sin panel ni historial.
    await act(async () => useCapasInvitado.getState().fijarSeccion("seccion", true))
    await act(async () => toasts[2].ver())
    expect(usePestanaMisPedidos.getState().solicitada).toBe("invitado")
    expect(dialogo()).toBeNull()
    expect(nivelHistorial()).toBe(0)
    // Sin la sección, «Ver» abre el panel.
    await act(async () => useCapasInvitado.getState().fijarSeccion("seccion", false))
    await act(async () => toasts[2].ver())
    await esperar(() => !!dialogo())
  })
})

describe("detalle: revisión sólo tras mostrarlo", () => {
  test("pestaña oculta: no informa; al volver la visibilidad informa una sola vez", async () => {
    visibilidad = "hidden"
    detalles.d1 = { status: 200, body: detalle("d1") }
    await montar(<DetallePedidoInvitadoVista id="d1" />)
    await esperar(() => !!document.querySelector("article"))
    await tic(100)
    expect(revisiones).toEqual([])
    visibilidad = "visible"
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    await esperar(() => revisiones.length === 1)
    expect(revisiones).toEqual([{ id: "d1", estado: "preparando" }])
    // Refrescos con el mismo estado y nuevos cambios de visibilidad no repiten la marca.
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    await tic(150)
    expect(revisiones).toHaveLength(1)
  })

  test("datos en caché sin una obtención exitosa tras montar (error del servidor): no informa", async () => {
    const qc = new QueryClient()
    qc.setQueryData(claveInvitado(0, "detalle", "d2"), detalle("d2"), { updatedAt: Date.now() - 60_000 })
    detalles.d2 = { status: 503, body: { error: "x" } }
    await montar(<DetallePedidoInvitadoVista id="d2" />, qc)
    await esperar(() => !!document.querySelector("article"))
    await tic(300)
    expect(document.querySelector("article")).not.toBeNull() // datos conservados ante el error transitorio
    expect(revisiones).toEqual([])
  })

  test("acceso perdido (404): reemplaza los datos en caché, muestra no disponible y no informa", async () => {
    const qc = new QueryClient()
    qc.setQueryData(claveInvitado(0, "detalle", "d3"), detalle("d3"), { updatedAt: Date.now() - 60_000 })
    await montar(<DetallePedidoInvitadoVista id="d3" />, qc)
    await esperar(() => document.body.textContent?.includes("Este pedido ya no está disponible") ?? false)
    expect(qc.getQueryData<unknown>(claveInvitado(0, "detalle", "d3"))).toEqual({ noDisponible: true, id: "d3" })
    expect(document.querySelector("article")).toBeNull()
    expect(revisiones).toEqual([])
  })

  test("respuesta que revela otra identidad: no informa hasta una obtención propia de la identidad nueva", async () => {
    useIdentidadInvitado.setState({ generacion: 0, ambito: "ZzZzZzZzZzZzZzZz" })
    detalles.d4 = { status: 200, body: detalle("d4") }
    const qc = await montar(<DetallePedidoInvitadoVista id="d4" />)
    await esperar(() => useIdentidadInvitado.getState().generacion === 1)
    await esperar(() => !!document.querySelector("article"))
    await tic(200)
    // Cambio de identidad: la respuesta se adoptó en la generación nueva, pero no fue una obtención
    // tras montar de esa consulta; no se informa con datos que vinieron de la consulta anterior.
    expect(useIdentidadInvitado.getState()).toEqual({ generacion: 1, ambito: AMBITO })
    expect(revisiones).toEqual([])
    await act(async () => { await qc.invalidateQueries({ queryKey: ["invitado", 1] }) })
    await esperar(() => revisiones.length === 1)
    expect(revisiones).toEqual([{ id: "d4", estado: "preparando" }])
  })
})

describe("burbuja: historial y capas", () => {
  test("recarga con panel o detalle abierto: la entrada vieja no impide abrir ni abre un panel invisible", async () => {
    window.history.replaceState({ deligoPedidosInvitado: { nivel: 2, entrada: "de-otra-carga" } }, "")
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja())
    expect(dialogo()).toBeNull()
    await navegar(() => burbuja()!.click())
    await esperar(() => !!dialogo())
    expect(nivelHistorial()).toBe(1)
    // Atrás cierra el panel y deja la entrada base limpia (la vieja se limpió antes de empujar).
    await navegar(() => window.history.back())
    await esperar(() => !dialogo())
    expect(window.history.state?.deligoPedidosInvitado).toBeUndefined()
    await navegar(() => burbuja()!.click())
    await esperar(() => !!dialogo())
  })

  test("Atrás y Adelante: detalle, lista y cierre; Adelante restaura el detalle", async () => {
    detalles.o1 = { status: 200, body: detalle("o1") }
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja())
    await navegar(() => burbuja()!.click())
    await esperar(() => !!document.querySelector("[role=dialog] button") && document.body.textContent!.includes("O1"))
    const tarjeta = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((b) => b.textContent?.includes("O1"))!
    await navegar(() => tarjeta.click())
    await esperar(() => !!document.querySelector("[role=dialog] article"))
    expect(nivelHistorial()).toBe(2)
    await navegar(() => window.history.back())
    await esperar(() => !document.querySelector("[role=dialog] article") && !!dialogo())
    await navegar(() => window.history.forward())
    await esperar(() => !!document.querySelector("[role=dialog] article"))
    await navegar(() => window.history.go(-2))
    await esperar(() => !dialogo())
    expect(nivelHistorial()).toBe(0)
  })

  test("Ver todos los pedidos y regreso al catálogo: sin panel abierto al volver y la burbuja se reabre", async () => {
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja())
    await navegar(() => burbuja()!.click())
    await esperar(() => !!dialogo())
    const verTodos = [...document.querySelectorAll("button")].find((a) => a.textContent === "Ver todos los pedidos")!
    await navegar(() => verTodos.click())
    // Primero se cierra el panel (sin dejar su entrada) y después se navega a la sección.
    await esperar(() => enlaces.length > 0)
    expect(enlaces).toEqual(["/cliente/mis-pedidos?pestana=invitado"])
    expect(window.history.state?.deligoPedidosInvitado).toBeUndefined()
    // Navegación a la sección (nueva entrada) y regreso al catálogo con Atrás.
    await navegar(() => { window.history.pushState({}, "", "/cliente/mis-pedidos"); ruta = "/cliente/mis-pedidos" })
    await esperar(() => !dialogo())
    await navegar(() => { ruta = "/n/demo"; window.history.back() })
    await tic(50)
    expect(dialogo()).toBeNull()
    await navegar(() => burbuja()!.click())
    await esperar(() => !!dialogo())
  })

  test("sección completa visible con el panel abierto: se abandona sin quedar abierto debajo", async () => {
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja())
    await navegar(() => burbuja()!.click())
    await esperar(() => !!dialogo())
    await act(async () => useCapasInvitado.getState().fijarSeccion("seccion", true))
    await esperar(() => !dialogo())
    expect(window.history.state?.deligoPedidosInvitado).toBeUndefined()
    await act(async () => useCapasInvitado.getState().fijarSeccion("seccion", false))
    await tic(50)
    expect(dialogo()).toBeNull()
  })
})
