// T7-F5 (F-T7-16, variante A) — panel público de cuenta de mesa (happy-dom). Componente REAL con el
// cliente REAL de la cuenta; sólo `fetch` está simulado (respuestas guionadas de GET /api/public/mesa-cuenta)
// y el intervalo de polling se dispara a mano. Verifica: aviso al perder la sesión, botón de verificación
// (acción consciente, nunca automática), recarga inmediata tras verificar, detalle cerrado, sin importes
// anteriores tras la pérdida, ocupación cerrada sin resurrección y pedido rechazado avisado por la página.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register({ url: "https://deligo.ar/n/paola-vinal?mesa=2" })
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterAll(() => {
  GlobalRegistrator.unregister()
})

const React = await import("react")
const { createRoot } = await import("react-dom/client")
const { act } = React
const { MesaClienteCuentaPanel } = await import("./mesa-cliente-cuenta-panel")
type PanelProps = Parameters<typeof MesaClienteCuentaPanel>[0]

const SLUG = "paola-vinal"
const KEY = `${SLUG}:2`

type Respuesta = { status: number; body: unknown } | "red"
let guion: Respuesta[]
let urls: string[]
const originalFetch = globalThis.fetch
const originalSetInterval = globalThis.setInterval
let poll: (() => void) | null

const activa = (total: number) => ({
  status: 200,
  body: {
    ok: true,
    status: "activa",
    negocio: { nombre: "Paola Viñal" },
    mesa: { numero: 2 },
    pedidos: [],
    totalGeneral: total,
    pedidosIncluidosCount: 1,
    pedidosExcluidosCount: 0,
    pedidosPendientesCount: 0,
    puedeCerrar: true,
  },
})
const SIN_SESION = { status: 200, body: { ok: true, status: "sin_sesion" } }
const CERRADA = { status: 200, body: { ok: true, status: "cerrada" } }

beforeEach(() => {
  guion = []
  urls = []
  poll = null
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input))
    const r = guion.shift() ?? SIN_SESION
    if (r === "red") throw new TypeError("Failed to fetch")
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } })
  }) as typeof fetch
  globalThis.setInterval = ((fn: () => void) => {
    poll = fn
    return 1 as unknown as ReturnType<typeof setInterval>
  }) as typeof setInterval
})

afterEach(() => {
  globalThis.fetch = originalFetch
  globalThis.setInterval = originalSetInterval
  document.body.innerHTML = ""
})

async function flush() {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 15))
  })
}

function render(props: Partial<PanelProps> = {}) {
  const host = document.createElement("div")
  document.body.appendChild(host)
  const root = createRoot(host)
  const el = (p: Partial<PanelProps>) => React.createElement(MesaClienteCuentaPanel, { slug: SLUG, mesaNumero: 2, ...p })
  act(() => root.render(el(props)))
  return { host, rerender: (p: Partial<PanelProps>) => act(() => root.render(el(p))) }
}

async function tick() {
  await act(async () => {
    poll?.()
  })
  await flush()
}

const texto = () => document.body.textContent ?? ""
const aviso = () => document.querySelector("[data-testid='mesa-cuenta-acceso-perdido']")
const botonVerificar = () => document.querySelector<HTMLButtonElement>("[data-testid='mesa-cuenta-verificar-ubicacion']")

describe("T7-F5 F-T7-16 — pérdida de sesión en el panel", () => {
  test("6/7. activa → sin_sesion: aviso con botón, sin importes; un error de red posterior no los recupera", async () => {
    let perdidas = 0
    guion = [activa(1500), SIN_SESION, "red", { status: 500, body: { error: "x" } }]
    render({ onVerificarUbicacion: () => undefined, onAccesoPerdido: () => (perdidas += 1) })
    await flush()
    expect(texto()).toContain("Tu cuenta:")
    expect(texto()).toContain("1.500")

    await tick()
    expect(aviso()).not.toBeNull()
    expect(texto()).toContain("Tu acceso a esta mesa ya no está vigente en este dispositivo.")
    expect(texto()).toContain("Volvé a verificar tu ubicación")
    expect(texto()).not.toContain("abriste otra mesa")
    expect(texto()).not.toContain("1.500")
    expect(botonVerificar()).not.toBeNull()
    expect(perdidas).toBeGreaterThanOrEqual(1)

    await tick()
    await tick()
    expect(aviso()).not.toBeNull()
    expect(texto()).not.toContain("1.500")
    expect(texto()).not.toContain("Tu cuenta:")
  })

  test("el detalle de cuenta abierto se cierra al perder la sesión", async () => {
    guion = [activa(2300), SIN_SESION]
    render({ onVerificarUbicacion: () => undefined })
    await flush()
    const abrir = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes("Tu cuenta:"))!
    act(() => abrir.click())
    await flush()
    expect(texto()).toContain("Detalle de tu cuenta")
    await tick()
    expect(texto()).not.toContain("Detalle de tu cuenta")
    expect(texto()).not.toContain("2.300")
  })

  test("sin sesión previa en esta pestaña, sin_sesion sigue oculto (comportamiento existente)", async () => {
    guion = [SIN_SESION, SIN_SESION]
    const { host } = render({ onVerificarUbicacion: () => undefined })
    await flush()
    await tick()
    expect(host.innerHTML).toBe("")
  })
})

describe("T7-F5 F-T7-16 — recuperación consciente", () => {
  test("8. el botón llama al flujo de verificación (nunca automático); tras confirmar, recarga en el acto", async () => {
    let verificaciones = 0
    guion = [activa(1500), SIN_SESION, SIN_SESION, SIN_SESION, activa(400)]
    const props = { onVerificarUbicacion: () => (verificaciones += 1) }
    const { rerender } = render(props)
    await flush()
    await tick()
    expect(aviso()).not.toBeNull()

    // El polling NO re-verifica solo.
    await tick()
    await tick()
    expect(verificaciones).toBe(0)
    expect(urls.every((u) => u.startsWith("/api/public/mesa-cuenta?"))).toBe(true)

    act(() => botonVerificar()!.click())
    expect(verificaciones).toBe(1)

    const fetchesAntes = urls.length
    rerender({ ...props, verificacionConfirmada: { sessionKey: KEY, nonce: 1 } })
    await flush()
    expect(urls.length).toBe(fetchesAntes + 1) // recarga inmediata, sin esperar el polling
    expect(aviso()).toBeNull()
    expect(texto()).toContain("400")
  })

  test("verificación confirmada para OTRA mesa/negocio no afecta a este panel", async () => {
    guion = [activa(1500), SIN_SESION]
    const { rerender } = render({ onVerificarUbicacion: () => undefined })
    await flush()
    await tick()
    const fetchesAntes = urls.length
    rerender({ onVerificarUbicacion: () => undefined, verificacionConfirmada: { sessionKey: "otro-negocio:2", nonce: 1 } })
    await flush()
    expect(urls.length).toBe(fetchesAntes)
    expect(aviso()).not.toBeNull()
  })

  test("mientras verifica, el botón queda deshabilitado", async () => {
    guion = [activa(1500), SIN_SESION]
    const { rerender } = render({ onVerificarUbicacion: () => undefined })
    await flush()
    await tick()
    rerender({ onVerificarUbicacion: () => undefined, verificandoUbicacion: true })
    expect(botonVerificar()!.disabled).toBe(true)
  })
})

describe("T7-F5 F-T7-16 — respuestas tardías, cierre y pedidos", () => {
  test("10. una respuesta lenta de una consulta anterior no pisa a la más reciente", async () => {
    let liberarLenta: (() => void) | null = null
    let n = 0
    globalThis.fetch = (async () => {
      n += 1
      if (n === 1) return new Response(JSON.stringify(activa(1500).body), { status: 200 })
      if (n === 2) {
        // consulta vieja: devuelve "activa" DESPUÉS de que la nueva ya respondió sin_sesion
        await new Promise<void>((r) => (liberarLenta = r))
        return new Response(JSON.stringify(activa(1500).body), { status: 200 })
      }
      return new Response(JSON.stringify(SIN_SESION.body), { status: 200 })
    }) as unknown as typeof fetch
    render({ onVerificarUbicacion: () => undefined })
    await flush()
    await act(async () => {
      poll?.() // consulta 2 (lenta)
      poll?.() // consulta 3 (rápida, sin_sesion)
    })
    await flush()
    expect(aviso()).not.toBeNull()
    await act(async () => {
      liberarLenta?.()
    })
    await flush()
    expect(aviso()).not.toBeNull()
    expect(texto()).not.toContain("1.500")
  })

  test("11. ocupación cerrada: mensaje existente, y un error posterior no resucita la cuenta", async () => {
    guion = [activa(3100), CERRADA, "red"]
    render({ onVerificarUbicacion: () => undefined })
    await flush()
    await tick()
    expect(texto()).toContain("Esta cuenta de mesa ya no está activa.")
    expect(texto()).not.toContain("3.100")
    await tick()
    expect(texto()).not.toContain("3.100")
    expect(texto()).not.toContain("Tu cuenta:")
  })

  test("12. pedido rechazado por credencial inválida (aviso de la página): aviso y cuenta descartada", async () => {
    guion = [activa(900), "red"]
    const { rerender } = render({ onVerificarUbicacion: () => undefined })
    await flush()
    expect(texto()).toContain("900")
    rerender({ onVerificarUbicacion: () => undefined, accesoPerdido: { sessionKey: KEY, nonce: 1 } })
    await flush()
    expect(aviso()).not.toBeNull()
    expect(texto()).not.toContain("900")
    await tick() // error de red posterior
    expect(texto()).not.toContain("900")
  })

  test("sin flujo de verificación disponible, el aviso indica volver a abrir el enlace o el QR (sin botón)", async () => {
    guion = [activa(100), SIN_SESION]
    render({})
    await flush()
    await tick()
    expect(aviso()).not.toBeNull()
    expect(botonVerificar()).toBeNull()
    expect(texto()).toContain("Volvé a abrir el enlace o el QR de la mesa")
  })
})
