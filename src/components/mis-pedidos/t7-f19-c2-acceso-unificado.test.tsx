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
const { refrescarPedidosCuentaActivos, reiniciarRetencionCuentaParaPruebas, usePedidosCuentaActivos } = await import("@/hooks/use-pedidos-cuenta")
const { ChatFab } = await import("@/components/chat/chat-fab")
const { useChatDeepLink, useChatActorReset } = await import("@/providers/chat-provider")
const { RealtimeContext } = await import("@/providers/realtime-provider")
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
// Cookie vigente en el servidor. `undefined`: sigue a la identidad en memoria (casos sin otra pestaña).
// Un valor fijo simula que otra pestaña cambió la cookie (cuenta B) o cerró la sesión (null).
let cookieServidor: string | null | undefined
// Identidad que responde /api/auth/me cuando difiere de la cookie de /api/cliente/* (sólo para el caso
// de una identidad que el servidor confirma como la misma).
let meServidor: string | null | undefined
let falloCuenta: number | "red" | null
let compuertaCuenta: Promise<void> | null
let compuertaMe: Promise<void> | null
let noLeidosServidor: Record<string, number>

const pedidoCuenta = (id: string, extra: Record<string, unknown> = {}) => ({
  id, negocioNombre: `Comercio ${id}`, estado: "preparando", metodoEntrega: "retiro", seguimientoDeliveryActivo: true, ...extra,
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const cliente = (id: string) => ({ id, type: "cliente" as const, nombre: `Cliente ${id}` })
const identidadServidor = () => {
  if (cookieServidor !== undefined) return cookieServidor
  const actual = useAuthStore.getState().user
  return actual?.type === "cliente" ? actual.id : null
}

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  ruta = "/n/demo"
  window.history.replaceState(null, "", "/n/demo")
  navegaciones.length = 0
  consultas = []
  cuentaServidor = {}
  cookieServidor = undefined
  meServidor = undefined
  falloCuenta = null
  compuertaCuenta = null
  compuertaMe = null
  noLeidosServidor = {}
  reiniciarRetencionCuentaParaPruebas()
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
      // La identidad se resuelve con la cookie del momento de la petición (como el servidor real).
      const id = identidadServidor()
      if (compuertaCuenta) {
        const compuerta = compuertaCuenta
        compuertaCuenta = null
        await compuerta
      }
      if (falloCuenta === "red") throw new TypeError("Failed to fetch")
      if (falloCuenta) return json({ error: "Error interno del servidor" }, falloCuenta)
      if (!id) return json({ error: "No autenticado" }, 401)
      const lista = url.searchParams.get("estado") === "activos" ? cuentaServidor[id] ?? [] : []
      return json({ ok: true, clienteId: id, pedidos: lista.slice(0, 20), truncado: lista.length > 20 })
    }
    if (url.pathname === "/api/auth/me") {
      // Identidad con la cookie del momento de la petición; la respuesta puede llegar después.
      const id = meServidor !== undefined ? meServidor : identidadServidor()
      if (compuertaMe) await compuertaMe
      return id ? json({ ok: true, user: { id, type: "cliente", nombre: `Cliente ${id}`, email: "cliente@ejemplo.test" } }) : json({ error: "No autenticado" }, 401)
    }
    if (url.pathname === "/api/chat/no-leidos") {
      const id = identidadServidor()
      return id ? json({ noLeidos: noLeidosServidor[id] ?? 0, pedidosActivos: 0, actorId: id, actorType: "cliente" }) : json({ error: "No autenticado" }, 401)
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

// ---------------------------------------------------------------------------------------------------
// T7-F19-C2 (correcciones): identidad autenticada por el servidor, aperturas externas del chat,
// acciones diferidas y listas limitadas.
// ---------------------------------------------------------------------------------------------------

const consultasMe = () => consultas.filter((c) => c === "/api/auth/me?actorFamily=cliente").length
const datosCuentaEnCache = (qc: InstanceType<typeof QueryClient>, id: string) =>
  qc.getQueryData<{ pedidos: Array<{ id: string }> }>(["cliente-pedidos", "activos", id])
const realtimeFalso = {
  client: { registerResync: () => () => {} },
} as unknown as NonNullable<Parameters<typeof RealtimeContext.Provider>[0]["value"]>

function DeepLinkYReinicio() {
  useChatDeepLink()
  useChatActorReset()
  return null
}

describe("identidad autenticada por el servidor (cookie cambiada en otra pestaña)", () => {
  test("cookie B con identidad A en memoria: la respuesta de B nunca se guarda ni se muestra como de A; sincroniza y pasa a B", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1"), pedidoCuenta("a2")]
    cuentaServidor.B = [pedidoCuenta("b1"), pedidoCuenta("b2"), pedidoCuenta("b3")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "2")
    const guardadoBajoA: string[] = []
    qc.getQueryCache().subscribe((evento) => {
      const datos = evento.query.state.data as { pedidos?: Array<{ id: string }> } | undefined
      if (evento.query.queryKey[2] === "A") for (const p of datos?.pedidos ?? []) guardadoBajoA.push(p.id)
    })
    // Otra pestaña cambia la cookie a B; esta pestaña sigue en A. La sincronización queda en espera
    // para observar el estado intermedio.
    cookieServidor = "B"
    let liberarMe!: () => void
    compuertaMe = new Promise((r) => { liberarMe = r })
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => consultasMe() === 1)
    await tic(30)
    expect(useAuthStore.getState().user?.id).toBe("A")
    expect(indicador("activos")).toBeNull()
    expect(datosCuentaEnCache(qc, "A")).toBeUndefined()
    // Sin consultas mientras la cuenta está retenida.
    const antes = consultasActivosCuenta()
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await tic(30)
    expect(consultasActivosCuenta()).toBe(antes)
    liberarMe()
    await esperar(() => useAuthStore.getState().user?.id === "B")
    await esperar(() => indicador("activos") === "3")
    expect(guardadoBajoA.some((id) => id.startsWith("b"))).toBe(false)
    expect(datosCuentaEnCache(qc, "A")).toBeUndefined()
    expect(datosCuentaEnCache(qc, "B")?.pedidos.map((p) => p.id)).toEqual(["b1", "b2", "b3"])
    expect(consultasMe()).toBe(1)
    // La autoridad de sesión sólo resincroniza ESTA pestaña: nunca cierra sesiones ni toca cookies.
    expect(consultas.some((c) => c.startsWith("/api/auth/logout"))).toBe(false)
  })

  test("401 confirmado (sesión cerrada en otra pestaña): oculta y elimina la cuenta, logout local y conserva el invitado", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    resumenServidor = { ...resumenServidor, hayPedidos: true, activos: 1 }
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "2")
    cookieServidor = null
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => useAuthStore.getState().user === null)
    await esperar(() => indicador("activos") === "1")
    expect(burbuja()!.getAttribute("aria-label")).toBe("Mis pedidos: 1 pedido activo")
    expect(qc.getQueriesData({ queryKey: ["cliente-pedidos"] }).filter(([, datos]) => datos !== undefined)).toEqual([])
    expect(qc.getQueriesData({ queryKey: ["invitado"] }).some(([, datos]) => datos !== undefined)).toBe(true)
    expect(consultasMe()).toBe(1)
    expect(consultas.some((c) => c.startsWith("/api/auth/logout"))).toBe(false)
  })

  test("errores transitorios (500 y red) no confirman pérdida de acceso: se conservan los datos y no se sincroniza", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1"), pedidoCuenta("a2")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "2")
    falloCuenta = 500
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await tic(60)
    expect(indicador("activos")).toBe("2")
    falloCuenta = "red"
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await tic(60)
    expect(indicador("activos")).toBe("2")
    expect(datosCuentaEnCache(qc, "A")?.pedidos).toHaveLength(2)
    expect(consultasMe()).toBe(0)
    expect(useAuthStore.getState().user?.id).toBe("A")
  })

  test("respuesta atrasada de A que llega después del cambio a B: no repuebla ni se muestra", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    cuentaServidor.B = [pedidoCuenta("b1"), pedidoCuenta("b2")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "1")
    let liberar!: () => void
    compuertaCuenta = new Promise((r) => { liberar = r })
    await act(async () => { void refrescarPedidosCuentaActivos(qc) })
    await tic(20)
    await act(async () => useAuthStore.setState({ user: cliente("B") }))
    await esperar(() => indicador("activos") === "2")
    liberar()
    await tic(80)
    expect(indicador("activos")).toBe("2")
    expect(datosCuentaEnCache(qc, "A")).toBeUndefined()
    expect(consultasMe()).toBe(0)
  })

  test("el servidor confirma la misma cuenta: un solo reintento; una nueva discrepancia la deja retenida, sin bucles", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    cuentaServidor.B = [pedidoCuenta("b1")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "1")
    cookieServidor = "B"
    meServidor = "A"
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => consultasMe() === 2)
    await tic(150)
    // Inicial + refresco + único reintento; dos sincronizaciones y nada más.
    expect(consultasActivosCuenta()).toBe(3)
    expect(consultasMe()).toBe(2)
    expect(indicador("activos")).toBeNull()
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await act(async () => { window.dispatchEvent(new Event("focus")) })
    await tic(80)
    expect(consultasActivosCuenta()).toBe(3)
    expect(consultasMe()).toBe(2)
    expect(useAuthStore.getState().user?.id).toBe("A")
  })

  test("no leídos: el total de otra identidad nunca se muestra como de A; tras sincronizar se ve el de B", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    cuentaServidor.B = [pedidoCuenta("b1")]
    noLeidosServidor = { A: 2, B: 7 }
    const qc = await montar(
      <RealtimeContext.Provider value={realtimeFalso}>
        <DeepLinkYReinicio />
        <ChatFab />
        <BurbujaMisPedidos />
      </RealtimeContext.Provider>,
    )
    await esperar(() => indicador("mensajes") === "2")
    cookieServidor = "B"
    // Una consulta de no leídos de ChatFab (apertura del chat) con la cookie ya cambiada.
    await act(async () => useChatStore.getState().setSheetOpen(true))
    await esperar(() => consultas.filter((c) => c.startsWith("/api/chat/no-leidos")).length >= 2)
    await tic(30)
    expect(useAuthStore.getState().user?.id).toBe("A")
    expect(useChatStore.getState().unreadCount).toBe(0)
    await act(async () => useChatStore.getState().setSheetOpen(false))
    // La consulta de pedidos detecta la discrepancia y la autoridad de sesión pasa la pestaña a B.
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => useAuthStore.getState().user?.id === "B")
    await esperar(() => indicador("mensajes") === "7" && indicador("activos") === "1")
    expect(datosCuentaEnCache(qc, "B")?.pedidos.map((p) => p.id)).toEqual(["b1"])
  })
})

describe("aperturas externas del chat con el panel abierto", () => {
  beforeEach(() => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("o1")]
  })

  test("otra capa abre el ChatSheet: el panel cede, se conserva el destino, no se reabre y el foco vuelve a la burbuja", async () => {
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    await act(async () => {
      const chat = useChatStore.getState()
      chat.openConversation("externo")
      chat.setSheetOpen(true)
    })
    await esperar(() => !panel())
    expect(useChatStore.getState().isSheetOpen).toBe(true)
    expect(useChatStore.getState().activePedidoId).toBe("externo")
    expect((window.history.state as Record<string, unknown> | null)?.deligoPedidosInvitado).toBeUndefined()
    expect(navegaciones).toEqual([])
    await act(async () => useChatStore.getState().setSheetOpen(false))
    await esperar(() => !!burbuja() && document.activeElement === burbuja())
    await tic(60)
    expect(panel()).toBeNull()
    expect(useChatStore.getState().activePedidoId).toBe("externo")
  })

  test("deep link `?chat=` de una notificación con el panel abierto: abre ese pedido, consume el parámetro y cierra el panel", async () => {
    await montar(<><DeepLinkYReinicio /><BurbujaMisPedidos /></>)
    await abrirPanel()
    window.history.replaceState(window.history.state, "", "/n/demo?chat=notificado")
    await act(async () => { window.dispatchEvent(new Event("focus")) })
    await esperar(() => !panel())
    expect(useChatStore.getState().isSheetOpen).toBe(true)
    expect(useChatStore.getState().activePedidoId).toBe("notificado")
    await tic(60)
    expect(window.location.search).toBe("")
    expect(leerNivelHistorial()).toBeUndefined()
    await act(async () => useChatStore.getState().setSheetOpen(false))
    await tic(80)
    expect(panel()).toBeNull()
  })

  test("el chat abierto desde el propio panel no se trata como apertura externa", async () => {
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    const largo = window.history.length
    await clic(botonPorEtiqueta("Abrir el chat del pedido a Comercio o1"))
    await esperar(() => useChatStore.getState().isSheetOpen && !panel())
    await tic(60)
    expect(useChatStore.getState().activePedidoId).toBe("o1")
    expect(window.history.length).toBe(largo)
  })
})

function leerNivelHistorial() {
  return (window.history.state as Record<string, unknown> | null)?.deligoPedidosInvitado
}

describe("acciones diferidas del panel y cambio de cuenta", () => {
  beforeEach(() => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("o1")]
    cuentaServidor.B = []
  })

  test("Chat pedido con la cuenta A y la cuenta cambia antes de cerrar el panel: no se abre nada", async () => {
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    await act(async () => {
      botonPorEtiqueta("Abrir el chat del pedido a Comercio o1")!.click()
      useAuthStore.setState({ user: cliente("B") })
    })
    await tic(120)
    expect(useChatStore.getState().isSheetOpen).toBe(false)
    expect(useChatStore.getState().activePedidoId).toBeNull()
    expect(panel()).toBeNull()
    expect(leerNivelHistorial()).toBeUndefined()
  })

  test("Ver pedido con la cuenta A y logout antes de cerrar el panel: no navega", async () => {
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    await act(async () => {
      botonPorEtiqueta("Ver el pedido a Comercio o1")!.click()
      useAuthStore.setState({ user: null })
    })
    await tic(120)
    expect(navegaciones).toEqual([])
    expect(panel()).toBeNull()
  })

  test("cambio de cuenta con el panel abierto: el panel se cierra y no queda nivel en el historial", async () => {
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    await act(async () => useAuthStore.setState({ user: cliente("B") }))
    await esperar(() => !panel())
    await tic(60)
    expect(leerNivelHistorial()).toBeUndefined()
  })
})

describe("lista limitada por el servidor (20)", () => {
  test("más de 20 activos: «20+» en la burbuja y el panel, y la etiqueta dice «o más»", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = Array.from({ length: 25 }, (_, i) => pedidoCuenta(`p${i}`))
    await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "20+")
    expect(burbuja()!.getAttribute("aria-label")).toBe("Mis pedidos: 20 o más pedidos activos, 0 mensajes sin leer")
    await abrirPanel()
    expect(panel()!.textContent).toContain("Pedidos activos (20+)")
    expect(panel()!.textContent).toContain("y 17 o más en «Ver todos los pedidos».")
  })

  test("exactamente 20: total exacto; con un pedido invitado más, «21+» sólo si la cuenta está truncada", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = Array.from({ length: 20 }, (_, i) => pedidoCuenta(`p${i}`))
    resumenServidor = { ...resumenServidor, hayPedidos: true, activos: 1 }
    await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "21")
    expect(burbuja()!.getAttribute("aria-label")).toBe("Mis pedidos: 21 pedidos activos, 0 mensajes sin leer")
    await act(async () => root?.unmount())
    cuentaServidor.A = Array.from({ length: 21 }, (_, i) => pedidoCuenta(`p${i}`))
    await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "21+")
  })
})

// ---------------------------------------------------------------------------------------------------
// T7-F19-C2 (ajustes finales): sincronización protegida, cierre inmediato por retención, acciones
// bloqueadas y exclusión de hojas sin depender del `popstate`.
// ---------------------------------------------------------------------------------------------------

/** `history.go` que emite su `popstate` recién después de `ms` (navegador lento). */
function demorarHistoryGo(ms: number) {
  const historial = window.history
  const original = historial.go.bind(historial)
  Object.defineProperty(historial, "go", {
    configurable: true,
    writable: true,
    value: (delta?: number) => { setTimeout(() => original(delta), ms) },
  })
  return () => { Object.defineProperty(historial, "go", { configurable: true, writable: true, value: original }) }
}

describe("sincronización de identidad con respuestas diferidas", () => {
  test("cambio de actor (otra familia) mientras syncSession está en vuelo: la respuesta atrasada no lo sobrescribe", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "1")
    cookieServidor = "B"
    let liberarMe!: () => void
    compuertaMe = new Promise((r) => { liberarMe = r })
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => consultasMe() === 1)
    // Mientras tanto, en esta pestaña se inicia una sesión de otra familia.
    await act(async () => useAuthStore.setState({ user: { id: "N1", type: "negocio", nombre: "Negocio" } }))
    liberarMe()
    await tic(80)
    expect(useAuthStore.getState().user).toMatchObject({ id: "N1", type: "negocio" })
  })

  test("401 atrasado mientras la pestaña ya pasó a otra cuenta: no la cierra", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    cuentaServidor.C = [pedidoCuenta("c1"), pedidoCuenta("c2")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "1")
    cookieServidor = null
    let liberarMe!: () => void
    compuertaMe = new Promise((r) => { liberarMe = r })
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => consultasMe() === 1)
    cookieServidor = "C"
    await act(async () => useAuthStore.setState({ user: cliente("C") }))
    liberarMe()
    await tic(80)
    expect(useAuthStore.getState().user?.id).toBe("C")
    await esperar(() => indicador("activos") === "2")
  })

  test("al confirmarse la discrepancia, antes de que responda syncSession: se cierran el chat de la cuenta y su contador", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "1")
    await act(async () => {
      const chat = useChatStore.getState()
      chat.openConversation("a1")
      chat.setSheetOpen(true)
      chat.setUnreadCount(3)
    })
    cookieServidor = "B"
    compuertaMe = new Promise(() => {})
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => consultasMe() === 1)
    expect(useAuthStore.getState().user?.id).toBe("A")
    expect(useChatStore.getState()).toMatchObject({ isSheetOpen: false, activePedidoId: null, unreadCount: 0 })
    await esperar(() => !!burbuja())
    expect(indicador("mensajes")).toBeNull()
    expect(indicador("activos")).toBeNull()
  })

  test("al confirmarse la discrepancia con el panel abierto: se cierra sin esperar y la acción diferida no se ejecuta", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    const qc = await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    const restaurar = demorarHistoryGo(250)
    try {
      cookieServidor = "B"
      compuertaMe = new Promise(() => {})
      // «Chat» queda diferido hasta el popstate (demorado); en ese lapso se confirma la discrepancia.
      await clic(botonPorEtiqueta("Abrir el chat del pedido a Comercio a1"))
      await act(async () => { await refrescarPedidosCuentaActivos(qc) })
      await esperar(() => consultasMe() === 1)
      expect(panel()).toBeNull()
      await tic(400)
      expect(useChatStore.getState().isSheetOpen).toBe(false)
      expect(useChatStore.getState().activePedidoId).toBeNull()
      expect(navegaciones).toEqual([])
      expect(panel()).toBeNull()
    } finally {
      restaurar()
    }
  })

  test("un cambio efectivo de actor limpia la retención y el presupuesto de reintento", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("a1")]
    cuentaServidor.B = [pedidoCuenta("b1"), pedidoCuenta("b2")]
    const qc = await montar(<BurbujaMisPedidos />)
    await esperar(() => indicador("activos") === "1")
    // A queda retenida tras dos discrepancias con la misma identidad confirmada.
    cookieServidor = "B"
    meServidor = "A"
    await act(async () => { await refrescarPedidosCuentaActivos(qc) })
    await esperar(() => consultasMe() === 2)
    await tic(80)
    expect(indicador("activos")).toBeNull()
    // Cambio efectivo a B y regreso a A con su cookie: A vuelve a consultar y mostrar sus datos.
    meServidor = undefined
    await act(async () => useAuthStore.setState({ user: cliente("B") }))
    await esperar(() => indicador("activos") === "2")
    cookieServidor = "A"
    await act(async () => useAuthStore.setState({ user: cliente("A") }))
    await esperar(() => indicador("activos") === "1")
  })
})

describe("exclusión de hojas con popstate demorado", () => {
  test("apertura externa del chat: el panel se cierra en el acto, no reaparece al cerrar el chat antes del popstate", async () => {
    useAuthStore.setState({ user: cliente("A") })
    cuentaServidor.A = [pedidoCuenta("o1")]
    await montar(<BurbujaMisPedidos />)
    await abrirPanel()
    const restaurar = demorarHistoryGo(300)
    try {
      await act(async () => {
        const chat = useChatStore.getState()
        chat.openConversation("externo")
        chat.setSheetOpen(true)
      })
      expect(panel()).toBeNull()
      expect(leerNivelHistorial()).toBeDefined() // el popstate todavía no llegó
      await act(async () => useChatStore.getState().setSheetOpen(false))
      await tic(50)
      expect(panel()).toBeNull()
      await esperar(() => leerNivelHistorial() === undefined)
      await esperar(() => !!burbuja() && document.activeElement === burbuja())
      await tic(50)
      expect(panel()).toBeNull()
      expect(useChatStore.getState().activePedidoId).toBe("externo")
    } finally {
      restaurar()
    }
  })
})
