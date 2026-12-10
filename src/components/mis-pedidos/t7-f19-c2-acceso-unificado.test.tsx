/// <reference types="bun-types" />

// T7-F19-C2 (acceso unificado): comportamiento real en el DOM (happy-dom) de la burbuja única «Mis
// pedidos»: modos con y sin cuenta, indicadores separados, aislamiento por identidad, una sola
// autoridad de consulta, chat por pedido, cierre del panel antes de otras capas y regreso manual.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import type { ReactNode } from "react"

GlobalRegistrator.register({ url: "https://deligo.test/n/demo" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })
Object.defineProperty(navigator, "locks", {
  configurable: true,
  value: { request: (_n: string, _o: unknown, accion: () => Promise<unknown>) => accion() },
})

let ruta = "/n/demo"
const navegaciones: Array<{ tipo: "push" | "replace" | "back"; href?: string }> = []
mock.module("next/navigation", () => ({
  usePathname: () => ruta,
  useRouter: () => ({
    push(href: string) { navegaciones.push({ tipo: "push", href }) },
    replace(href: string) { navegaciones.push({ tipo: "replace", href }) },
    back() { navegaciones.push({ tipo: "back" }) },
  }),
}))
mock.module("sonner", () => ({ toast: () => {} }))

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider, useQueryClient } = await import("@tanstack/react-query")
const { BurbujaMisPedidos } = await import("./burbuja-mis-pedidos")
const { VolverMisPedidos } = await import("./volver-mis-pedidos")
const { usePedidosCuentaActivos } = await import("@/hooks/use-pedidos-cuenta")
const { useIdentidadInvitado } = await import("@/lib/pedidos-invitado-cliente")
const { consumirOrigenMisPedidos, registrarOrigenMisPedidos } = await import("@/lib/mis-pedidos-navegacion")
const { useCapasInvitado, usePestanaMisPedidos } = await import("@/store/capas-invitado-store")
const { useAuthStore } = await import("@/store/auth-store")
const { useChatStore } = await import("@/store/chat-store")
const { useNavStore } = await import("@/store/nav-store")

const AMBITO = "AbCdEfGhIjKlMnOp"
const fetchOriginal = globalThis.fetch
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement
let cuentaServidor: Record<string, unknown[]>
let resumenServidor: Record<string, unknown>
let consultas: string[]

const pedidoCuenta = (id: string, extra: Record<string, unknown> = {}) => ({
  id, negocioNombre: `Comercio ${id}`, estado: "preparando", metodoEntrega: "retiro", seguimientoDeliveryActivo: true, ...extra,
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const cliente = (id: string) => ({ id, type: "cliente" as const, nombre: `Cliente ${id}` })

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  ruta = "/n/demo"
  window.history.replaceState(null, "", "/n/demo")
  navegaciones.length = 0
  consultas = []
  cuentaServidor = {}
  resumenServidor = { ambito: AMBITO, hayPedidos: false, activos: 0, novedadesTotal: 0, novedades: [], novedadesCompletas: true }
  useIdentidadInvitado.setState({ generacion: 0, ambito: AMBITO })
  useCapasInvitado.setState({ barras: {}, bloqueos: {}, secciones: {} })
  usePestanaMisPedidos.setState({ solicitada: null })
  useAuthStore.setState({ user: null })
  useChatStore.getState().reset()
  localStorage.clear()
  consumirOrigenMisPedidos()
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input), location.origin)
    consultas.push(`${url.pathname}${url.search}`)
    if (url.pathname === "/api/cliente/pedidos") {
      const actual = useAuthStore.getState().user
      return json({ pedidos: url.searchParams.get("estado") === "activos" && actual ? cuentaServidor[actual.id] ?? [] : [] })
    }
    if (url.pathname === "/api/invitado/pedidos/resumen") return json(resumenServidor)
    if (url.pathname === "/api/invitado/pedidos") return json({ ambito: AMBITO, activos: [], recientes: [], siguienteActivos: null, siguienteRecientes: null })
    return json({ code: "PEDIDO_NO_DISPONIBLE" }, 404)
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
const burbuja = () => document.querySelector<HTMLButtonElement>("button[data-burbuja-mis-pedidos]")
const indicador = (nombre: string) => burbuja()?.querySelector(`[data-indicador='${nombre}']`)?.textContent ?? null
const panel = () => document.querySelector("[role=dialog][data-capa-propia]")
const consultasActivosCuenta = () => consultas.filter((c) => c === "/api/cliente/pedidos?estado=activos").length
const botonPorEtiqueta = (etiqueta: string) => document.querySelector<HTMLButtonElement>(`button[aria-label='${etiqueta}']`)
const botonPorTexto = (texto: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(texto))
async function clic(elemento: HTMLElement | null | undefined) {
  await act(async () => {
    elemento!.click()
    await new Promise((r) => setTimeout(r, 30))
  })
}
async function abrirPanel() {
  await esperar(() => !!burbuja())
  await clic(burbuja())
  await esperar(() => !!panel())
}

describe("modo cuenta: siempre visible e indicadores separados", () => {
  test("registrado sin pedidos: visible con 0 activos, sin insignias y una sola consulta inicial", async () => {
    useAuthStore.setState({ user: cliente("A") })
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja() && consultasActivosCuenta() === 1)
    await tic(50)
    expect(burbuja()!.getAttribute("aria-label")).toBe("Mis pedidos: 0 pedidos activos, 0 mensajes sin leer")
    expect(burbuja()!.textContent).toContain("Mis pedidos")
    expect([indicador("activos"), indicador("mensajes"), indicador("novedades")]).toEqual([null, null, null])
    expect(consultasActivosCuenta()).toBe(1)
  })

  test("con pedidos y mensajes: el número de activos no suma mensajes; insignia de mensajes aparte", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("o1"), pedidoCuenta("o2")]
    useChatStore.setState({ unreadCount: 3 })
    await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "2")
    expect(indicador("mensajes")).toBe("3")
    expect(indicador("novedades")).toBeNull()
    expect(burbuja()!.getAttribute("aria-label")).toBe("Mis pedidos: 2 pedidos activos, 3 mensajes sin leer")
  })

  test("ambas familias: activos de cuenta + invitado, punto de novedades invitadas y dos bloques en el panel", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("o1"), pedidoCuenta("o2")]
    resumenServidor = { ...resumenServidor, hayPedidos: true, activos: 1, novedadesTotal: 1 }
    await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "3")
    expect(indicador("novedades")).toBe("")
    expect(burbuja()!.getAttribute("aria-label")).toBe("Mis pedidos: 3 pedidos activos, 0 mensajes sin leer, 1 pedido como invitado con novedades")
    await abrirPanel()
    expect(panel()!.textContent).toContain("Pedidos activos (2)")
    expect(panel()!.textContent).toContain("Pedidos como invitado")
    expect(panel()!.textContent).toContain("Ver todos los pedidos e historial")
  })
})

describe("modo invitado y otros roles", () => {
  test("invitado sin pedidos: oculta y sin consultas de cuenta; con pedidos: visible", async () => {
    await montar(<BurbujaMisPedidos />)
    await tic(80)
    expect(burbuja()).toBeNull()
    expect(consultas.some((c) => c.startsWith("/api/cliente/"))).toBe(false)
    await act(async () => root?.unmount())
    resumenServidor = { ...resumenServidor, hayPedidos: true, activos: 1 }
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja())
    expect(burbuja()!.getAttribute("aria-label")).toBe("Mis pedidos: 1 pedido activo")
    expect(consultas.some((c) => c.startsWith("/api/cliente/"))).toBe(false)
  })

  test("sesión de otro rol: oculta en /cliente (su ChatFab está visible); visible como invitado en un catálogo", async () => {
    useAuthStore.setState({ user: { id: "N1", type: "negocio", nombre: "Negocio" } })
    resumenServidor = { ...resumenServidor, hayPedidos: true, activos: 1 }
    ruta = "/cliente"
    await montar(<BurbujaMisPedidos />)
    await tic(80)
    expect(burbuja()).toBeNull()
    await act(async () => root?.unmount())
    ruta = "/n/demo"
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja())
    expect(consultas.some((c) => c.startsWith("/api/cliente/"))).toBe(false)
  })
})

describe("identidad: logout y cambio de cuenta", () => {
  test("A → B: nunca muestra los activos de A; la caché de A se elimina. Logout: sin datos de cuenta", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1"), pedidoCuenta("a2")]
    cuentaServidor.B = []
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "2")
    await act(async () => useAuthStore.setState({ user: cliente("B") }))
    expect(indicador("activos")).toBeNull()
    await esperar(() => qc.getQueryData(["cliente-pedidos", "activos", "B"]) !== undefined)
    expect(indicador("activos")).toBeNull()
    expect(qc.getQueryData(["cliente-pedidos", "activos", "A"])).toBeUndefined()
    await act(async () => useAuthStore.setState({ user: null }))
    await tic(50)
    // Sólo queda la observación deshabilitada sin identidad (`idCliente` null), sin datos.
    expect(qc.getQueriesData({ queryKey: ["cliente-pedidos"] }).filter(([, datos]) => datos !== undefined)).toEqual([])
    expect(qc.getQueriesData({ queryKey: ["cliente-pedidos"] }).map(([clave]) => clave)).toEqual([["cliente-pedidos", "activos", null]])
    expect(burbuja()).toBeNull()
  })
})

describe("una sola autoridad de consulta", () => {
  function Observador() {
    usePedidosCuentaActivos({ autoridad: false })
    return null
  }
  function Invalidador({ alListo }: { alListo: (qc: ReturnType<typeof useQueryClient>) => void }) {
    alListo(useQueryClient())
    return null
  }
  test("burbuja + panel observando: una consulta; compra registrada y apertura del panel: un refresco cada una", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("o1")]
    let qc!: ReturnType<typeof useQueryClient>
    await montar(<><BurbujaMisPedidos /><Observador /><Invalidador alListo={(c) => { qc = c }} /></>)
    await esperar(() => indicador("activos") === "1")
    await tic(50)
    expect(consultasActivosCuenta()).toBe(1)
    // Compra de cuenta registrada (cart-panel invalida `["cliente-pedidos"]`).
    await act(async () => { await qc.invalidateQueries({ queryKey: ["cliente-pedidos"] }) })
    await tic(30)
    expect(consultasActivosCuenta()).toBe(2)
    await abrirPanel()
    await tic(30)
    expect(consultasActivosCuenta()).toBe(3)
  })
})

describe("panel: chat, conversaciones, sección y seguimiento", () => {
  beforeEach(() => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [
      pedidoCuenta("o1"),
      pedidoCuenta("o2", { metodoEntrega: "domicilio", estado: "en_camino" }),
      pedidoCuenta("o3", { metodoEntrega: "domicilio", estado: "en_camino", seguimientoDeliveryActivo: false }),
    ]
  })

  test("Chat de un pedido: cierra el panel antes, abre esa conversación, oculta la burbuja y devuelve el foco", async () => {
    await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "3")
    await abrirPanel()
    await clic(botonPorEtiqueta("Abrir el chat del pedido a Comercio o1"))
    await esperar(() => useChatStore.getState().isSheetOpen)
    expect(useChatStore.getState().activePedidoId).toBe("o1")
    await esperar(() => !panel())
    expect((window.history.state as Record<string, unknown> | null)?.deligoPedidosInvitado).toBeUndefined()
    await esperar(() => !burbuja())
    await act(async () => useChatStore.getState().setSheetOpen(false))
    await esperar(() => !!burbuja() && document.activeElement === burbuja())
  })

  test("Conversaciones: abre la lista (activas y archivadas) sin conversación seleccionada", async () => {
    useChatStore.setState({ unreadCount: 2, activePedidoId: "viejo" })
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    expect(panel()!.textContent).toContain("2 sin leer")
    await clic(botonPorTexto("Conversaciones"))
    await esperar(() => useChatStore.getState().isSheetOpen)
    expect(useChatStore.getState().activePedidoId).toBeNull()
  })

  test("Ver: cierra el panel, navega a la sección enfocada y registra el origen interno", async () => {
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    await clic(botonPorEtiqueta("Ver el pedido a Comercio o1"))
    await esperar(() => navegaciones.length > 0)
    expect(navegaciones).toEqual([{ tipo: "push", href: "/cliente/mis-pedidos?pestana=cuenta&pedidoId=o1&focusPedido=1" }])
    expect(consumirOrigenMisPedidos()).toBe("/n/demo")
    expect((window.history.state as Record<string, unknown> | null)?.deligoPedidosInvitado).toBeUndefined()
  })

  test("Seguir: sólo domicilio en camino con seguimiento activo; lleva a la sección con seguimiento=1", async () => {
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    expect(botonPorEtiqueta("Seguir en vivo el pedido a Comercio o1")).toBeNull()
    expect(botonPorEtiqueta("Seguir en vivo el pedido a Comercio o3")).toBeNull()
    await clic(botonPorEtiqueta("Seguir en vivo el pedido a Comercio o2"))
    await esperar(() => navegaciones.length > 0)
    expect(navegaciones[0]).toEqual({ tipo: "push", href: "/cliente/mis-pedidos?pestana=cuenta&pedidoId=o2&seguimiento=1" })
  })
})

describe("capas", () => {
  test("cualquier diálogo abierto oculta la burbuja; al cerrarse vuelve", async () => {
    useAuthStore.setState({ user: cliente("A") })
    await montar(<BurbujaMisPedidos />)
    await esperar(() => !!burbuja())
    const dialogo = document.createElement("div")
    dialogo.setAttribute("role", "dialog")
    dialogo.setAttribute("data-state", "open")
    await act(async () => { document.body.appendChild(dialogo) })
    await esperar(() => !burbuja())
    await act(async () => { dialogo.setAttribute("data-state", "closed") })
    await esperar(() => !!burbuja())
  })

  test("el propio panel no se cuenta como capa bloqueante; la sección visible la oculta", async () => {
    useAuthStore.setState({ user: cliente("A") })
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    await tic(50)
    expect(useCapasInvitado.getState().bloqueos["dialogo-abierto"]).toBeUndefined()
    await act(async () => useCapasInvitado.getState().fijarSeccion("seccion", true))
    await esperar(() => !panel() && !burbuja())
  })
})

describe("regreso manual de la sección", () => {
  test("con origen registrado: Atrás del historial; una sola vez", async () => {
    registrarOrigenMisPedidos("/n/demo")
    await montar(<VolverMisPedidos />)
    await clic(botonPorTexto("Volver"))
    expect(navegaciones).toEqual([{ tipo: "back" }])
    expect(consumirOrigenMisPedidos()).toBeNull()
  })

  test("sin origen (enlace directo) o con un origen externo: replace a /cliente", async () => {
    registrarOrigenMisPedidos("https://otro.example/phishing")
    await montar(<VolverMisPedidos />)
    await clic(botonPorTexto("Volver"))
    expect(navegaciones).toEqual([{ tipo: "replace", href: "/cliente" }])
  })
})

describe("nav-store: valor persistido «pedidos»", () => {
  test("migra a Inicio; una pestaña vigente se conserva", async () => {
    localStorage.setItem("deligo-nav", JSON.stringify({ state: { activeTab: "pedidos" }, version: 0 }))
    await useNavStore.persist.rehydrate()
    expect(useNavStore.getState().activeTab).toBe("inicio")
    localStorage.setItem("deligo-nav", JSON.stringify({ state: { activeTab: "promos" }, version: 1 }))
    await useNavStore.persist.rehydrate()
    expect(useNavStore.getState().activeTab).toBe("promos")
    localStorage.setItem("deligo-nav", JSON.stringify({ state: { activeTab: "pedidos" }, version: 1 }))
    await useNavStore.persist.rehydrate()
    expect(useNavStore.getState().activeTab).toBe("inicio")
    expect(JSON.parse(localStorage.getItem("deligo-nav")!)).toEqual({ state: { activeTab: "inicio" }, version: 1 })
  })
})
