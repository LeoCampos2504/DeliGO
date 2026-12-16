/// <reference types="bun-types" />

// T7-F19-C5 (F-C5-03): enlace visible a la recuperación con clave en el inicio, en el DOM real (happy-dom).
// - Visitante sin cuenta y sin pedidos invitados: se ve y lleva a /cliente/recuperar-pedido.
// - Con pedidos invitados: no se ve (la burbuja ya lleva a «Mis pedidos», que ofrece la recuperación).
// - Con una sesión de cuenta: no se ve y no cambia nada (la cuenta tiene su enlace, H-C5-03).
// - Reutiliza el resumen invitado: con la burbuja y el enlace montados juntos sale UNA sola consulta, y ninguna más.
// - H-FC5-03-01: el enlace es un lector pasivo. Remontado con la caché vencida (la burbuja sigue montada) no consulta,
//   y sigue reaccionando a los cambios del resumen.
// - Si el resumen falla, se ve igual (la recuperación no depende de él).
import { afterEach, beforeEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { readFileSync } from "node:fs"

GlobalRegistrator.register({ url: "https://deligo.test/cliente" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { EnlaceRecuperarPedidoVisitante } = await import("./enlace-recuperar-visitante")
const { useResumenInvitado } = await import("@/hooks/use-pedidos-invitado")
const { useAuthStore } = await import("@/store/auth-store")

const fetchOriginal = globalThis.fetch
const TEXTO = "¿Compraste sin cuenta en otro dispositivo? Recuperar un pedido"
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement
let rutas: string[]
let resumen: { status: number; body: unknown }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  rutas = []
  resumen = { status: 200, body: { ambito: "a1", hayPedidos: false, activos: 0, novedadesTotal: 0, novedades: [], novedadesCompletas: true, chatNoLeidos: 0 } }
  useAuthStore.setState({ user: null })
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input), location.origin)
    rutas.push(url.pathname)
    if (url.pathname === "/api/invitado/pedidos/resumen") return json(resumen.body, resumen.status)
    return json({ error: "inesperada" }, 500)
  }) as typeof fetch
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host.remove()
  globalThis.fetch = fetchOriginal
  useAuthStore.setState({ user: null })
})

// Consumidor que imita a la burbuja «Mis pedidos»: misma consulta del resumen invitado.
function ConsumidorResumen() {
  useResumenInvitado()
  return null
}

async function montar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <ConsumidorResumen />
        <EnlaceRecuperarPedidoVisitante />
      </QueryClientProvider>,
    )
  })
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)) })
}

const enlace = () => [...host.querySelectorAll("a")].find((a) => a.textContent?.includes(TEXTO))

test("visitante sin cuenta ni pedidos invitados: el enlace se ve y lleva a la recuperación", async () => {
  await montar()
  const a = enlace()
  expect(a).toBeDefined()
  expect(a!.getAttribute("href")).toBe("/cliente/recuperar-pedido")
  // Una sola consulta del resumen compartida con la burbuja, y ninguna otra.
  expect(rutas).toEqual(["/api/invitado/pedidos/resumen"])
})

test("con pedidos invitados en este navegador: el enlace no se ve", async () => {
  resumen.body = { ...(resumen.body as object), hayPedidos: true, activos: 1 }
  await montar()
  expect(enlace()).toBeUndefined()
  expect(rutas).toEqual(["/api/invitado/pedidos/resumen"])
})

test("con una sesión de cuenta: el enlace no se ve", async () => {
  useAuthStore.setState({ user: { id: "c1", type: "cliente", nombre: "QA" } as never })
  await montar()
  expect(enlace()).toBeUndefined()
})

test("si el resumen falla (sin reintentos, 4xx), el enlace se ve igual", async () => {
  // Un 5xx se reintenta hasta 3 veces con espera creciente (la consulta sigue pendiente mientras tanto); un 4xx no.
  resumen = { status: 429, body: { error: "x" } }
  await montar()
  expect(enlace()).toBeDefined()
})

test("el inicio de /cliente monta el enlace sólo en la rama del visitante", () => {
  const pagina = readFileSync(new URL("../../app/cliente/page.tsx", import.meta.url), "utf8")
  const usos = pagina.split("<EnlaceRecuperarPedidoVisitante />").length - 1
  expect(usos).toBe(1)
  const rama = pagina.slice(pagina.indexOf("¡Buen provecho! Descubrí los mejores locales"))
  expect(rama.indexOf("<EnlaceRecuperarPedidoVisitante />")).toBeGreaterThan(0)
  expect(rama.indexOf("<EnlaceRecuperarPedidoVisitante />")).toBeLessThan(rama.indexOf("</header>"))
})

test("H-FC5-03-01: remontar el enlace con la caché vencida no consulta y sigue reaccionando al resumen", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const esperar = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)) }) }
  // La burbuja (autoridad de la consulta) queda montada en su propia raíz durante toda la prueba.
  const hostBurbuja = document.createElement("div")
  document.body.appendChild(hostBurbuja)
  const raizBurbuja = createRoot(hostBurbuja)
  await act(async () => { raizBurbuja.render(<QueryClientProvider client={client}><ConsumidorResumen /></QueryClientProvider>) })
  const montarEnlace = async () => {
    root = createRoot(host)
    await act(async () => { root!.render(<QueryClientProvider client={client}><EnlaceRecuperarPedidoVisitante /></QueryClientProvider>) })
    await esperar()
  }
  try {
    await montarEnlace()
    expect(enlace()).toBeDefined()
    expect(rutas).toEqual(["/api/invitado/pedidos/resumen"])

    // Salir del inicio y volver con el resumen vencido (más viejo que staleTime de 5 s).
    await act(async () => root?.unmount())
    const consulta = client.getQueryCache().getAll().find((q) => JSON.stringify(q.queryKey).includes("resumen"))!
    expect(consulta).toBeDefined()
    consulta.setState({ dataUpdatedAt: Date.now() - 60_000 })
    expect(consulta.isStale()).toBe(true)
    await montarEnlace()
    expect(enlace()).toBeDefined()
    expect(rutas).toEqual(["/api/invitado/pedidos/resumen"])

    // Sigue reaccionando a lo que traiga la burbuja: con pedidos se oculta; sin pedidos vuelve.
    await act(async () => { client.setQueryData(consulta.queryKey, { ...(consulta.state.data as object), hayPedidos: true, activos: 1 }) })
    await esperar()
    expect(enlace()).toBeUndefined()
    await act(async () => { client.setQueryData(consulta.queryKey, { ...(consulta.state.data as object), hayPedidos: false, activos: 0 }) })
    await esperar()
    expect(enlace()).toBeDefined()
    expect(rutas).toEqual(["/api/invitado/pedidos/resumen"])
  } finally {
    await act(async () => raizBurbuja.unmount())
    hostBurbuja.remove()
  }
})

test("H-FC5-03-01: el enlace solo, sin la burbuja, no consulta", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  root = createRoot(host)
  await act(async () => { root!.render(<QueryClientProvider client={client}><EnlaceRecuperarPedidoVisitante /></QueryClientProvider>) })
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)) })
  expect(rutas).toEqual([])
  expect(enlace()).toBeUndefined()
})
