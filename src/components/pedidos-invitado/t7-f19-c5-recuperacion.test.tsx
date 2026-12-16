/// <reference types="bun-types" />

// T7-F19-C5: comportamiento real en el DOM (happy-dom) del formulario de recuperación y del botón de la clave.
// - El carácter de control se valida en el navegador: una clave mal escrita no llega al servidor.
// - Precisión 1: la advertencia (el otro dispositivo pierde SÓLO este pedido) aparece antes de confirmar; la
//   confirmación sale sólo al aceptarla.
// - Precisión 4: REPETIR_RESERVA repite el paso 1 y confirma de nuevo, bajo el mismo Web Lock.
// - La clave nunca queda en almacenamiento del navegador; «Ya la guardé» la quita del DOM.
import { afterEach, beforeEach, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import type { ReactNode } from "react"

GlobalRegistrator.register({ url: "https://deligo.test/cliente/mis-pedidos" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })
const locks: string[] = []
let colaLock: Promise<unknown> = Promise.resolve()
Object.defineProperty(navigator, "locks", {
  configurable: true,
  value: {
    request: (nombre: string, _opciones: unknown, accion: () => Promise<unknown>) => {
      locks.push(nombre)
      const turno = colaLock.then(() => accion())
      colaLock = turno.catch(() => undefined)
      return turno
    },
  },
})
const toasts: string[] = []
mock.module("sonner", () => ({ toast: Object.assign((m: string) => toasts.push(m), { success: (m: string) => toasts.push(m), error: (m: string) => toasts.push(m) }) }))

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { RecuperarPedidoInvitado } = await import("./recuperar-pedido")
const { ClaveRecuperacionPedido } = await import("./clave-recuperacion")
const { claveDesdeValores, presentarClaveRecuperacion } = await import("@/lib/recuperacion-invitado-formato")

const CLAVE = presentarClaveRecuperacion(claveDesdeValores(Array.from({ length: 26 }, (_, i) => (i * 5 + 1) % 32)))
const fetchOriginal = globalThis.fetch
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement
let llamadas: Array<{ ruta: string; metodo: string; body: unknown }>
let respuestas: Record<string, Array<{ status: number; body?: unknown }>>
const json = (body: unknown, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  localStorage.clear()
  sessionStorage.clear()
  llamadas = []
  locks.length = 0
  toasts.length = 0
  respuestas = {}
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), location.origin)
    const metodo = init?.method ?? "GET"
    llamadas.push({ ruta: url.pathname, metodo, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const cola = respuestas[`${metodo} ${url.pathname}`]
    const r = cola?.length ? (cola.length > 1 ? cola.shift()! : cola[0]) : { status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } }
    return json(r.body, r.status)
  }) as typeof fetch
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host.remove()
  document.body.innerHTML = ""
  globalThis.fetch = fetchOriginal
})

async function montar(elemento: ReactNode) {
  root = createRoot(host)
  await act(async () => root!.render(<QueryClientProvider client={new QueryClient()}>{elemento}</QueryClientProvider>))
}
const texto = () => document.body.textContent ?? ""
function boton(etiqueta: string): HTMLButtonElement {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes(etiqueta))
  if (!b) throw new Error("sin botón: " + etiqueta)
  return b as HTMLButtonElement
}
async function clic(etiqueta: string) {
  await act(async () => { boton(etiqueta).click() })
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
}
async function escribir(valor: string) {
  const input = document.querySelector<HTMLInputElement>("#clave-recuperacion-entrada")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, valor)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function enviar() {
  await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
}
function sinClaveEnAlmacenamiento() {
  const normal = CLAVE.replace(/^DG1-|-/g, "")
  for (const almacen of [localStorage, sessionStorage]) {
    for (let i = 0; i < almacen.length; i++) {
      const valor = almacen.getItem(almacen.key(i)!) ?? ""
      expect(valor.replace(/-/g, "").toUpperCase()).not.toContain(normal)
    }
  }
  expect(location.href).not.toContain(normal)
}

test("formulario: el campo no se autocompleta ni corrige y una clave mal escrita no llega al servidor", async () => {
  await montar(<RecuperarPedidoInvitado alRecuperar={() => undefined} />)
  await clic("¿Compraste en otro dispositivo?")
  const input = document.querySelector<HTMLInputElement>("#clave-recuperacion-entrada")!
  expect(input.getAttribute("autocomplete")).toBe("off")
  expect(input.getAttribute("spellcheck")).toBe("false")
  expect(input.getAttribute("autocapitalize")).toBe("characters")
  const ultimo = CLAVE.at(-1) === "0" ? "1" : "0"
  await escribir(CLAVE.slice(0, -1) + ultimo)
  await enviar()
  expect(texto()).toContain("Revisá la clave")
  expect(llamadas).toHaveLength(0)
})

test("precisión 1: advertencia antes de confirmar; la confirmación sale sólo al aceptar y el pedido se abre", async () => {
  respuestas["POST /api/invitado/recuperar"] = [{ status: 200, body: { estado: "reservado", reserva: "res-1", codigo: "abc123", negocioNombre: "Comercio QA" } }]
  respuestas["GET /api/invitado/sesion"] = [{ status: 200, body: { sesionId: "s" } }]
  respuestas["POST /api/invitado/recuperar/confirmar"] = [{ status: 200, body: { estado: "autorizado", pedidoId: "pedido-abc123" } }]
  const recuperados: string[] = []
  await montar(<RecuperarPedidoInvitado alRecuperar={(id) => recuperados.push(id)} />)
  await clic("¿Compraste en otro dispositivo?")
  await escribir(CLAVE.toLowerCase())
  await enviar()
  expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual(["POST /api/invitado/recuperar", "GET /api/invitado/sesion"])
  expect(llamadas[0].body).toEqual({ clave: CLAVE.toLowerCase() })
  expect(texto()).toContain("#abc123")
  expect(texto()).toContain("Comercio QA")
  expect(texto()).toContain("dejará de ver únicamente este pedido")
  expect(texto()).toContain("sus demás pedidos no cambian")
  await clic("Abrir aquí")
  expect(llamadas.at(-1)).toEqual({ ruta: "/api/invitado/recuperar/confirmar", metodo: "POST", body: { reserva: "res-1" } })
  expect(recuperados).toEqual(["pedido-abc123"])
  expect(locks.every((n) => n === "deligo:sesion-invitada")).toBe(true)
  expect(locks.length).toBe(2)
  sinClaveEnAlmacenamiento()
})

test("cancelar la advertencia no confirma nada", async () => {
  respuestas["POST /api/invitado/recuperar"] = [{ status: 200, body: { estado: "reservado", reserva: "res-1", codigo: "abc123", negocioNombre: "Comercio QA" } }]
  respuestas["GET /api/invitado/sesion"] = [{ status: 200, body: { sesionId: "s" } }]
  await montar(<RecuperarPedidoInvitado alRecuperar={() => undefined} />)
  await clic("¿Compraste en otro dispositivo?")
  await escribir(CLAVE)
  await enviar()
  const dialogo = document.querySelector('[role="alertdialog"]')!
  await act(async () => { [...dialogo.querySelectorAll("button")].find((b) => b.textContent === "Cancelar")!.click() })
  expect(llamadas.some((l) => l.ruta === "/api/invitado/recuperar/confirmar")).toBe(false)
})

test("precisión 4: REPETIR_RESERVA repite el paso 1 y confirma con la reserva nueva; ya_autorizado abre directo", async () => {
  respuestas["POST /api/invitado/recuperar"] = [
    { status: 200, body: { estado: "reservado", reserva: "res-1", codigo: "abc123", negocioNombre: "Comercio QA" } },
    { status: 200, body: { estado: "reservado", reserva: "res-2", codigo: "abc123", negocioNombre: "Comercio QA" } },
  ]
  respuestas["GET /api/invitado/sesion"] = [{ status: 200, body: { sesionId: "s" } }]
  respuestas["POST /api/invitado/recuperar/confirmar"] = [{ status: 409, body: { code: "REPETIR_RESERVA" } }, { status: 200, body: { estado: "autorizado", pedidoId: "p1" } }]
  const recuperados: string[] = []
  await montar(<RecuperarPedidoInvitado alRecuperar={(id) => recuperados.push(id)} />)
  await clic("¿Compraste en otro dispositivo?")
  await escribir(CLAVE)
  await enviar()
  await clic("Abrir aquí")
  const confirmaciones = llamadas.filter((l) => l.ruta === "/api/invitado/recuperar/confirmar").map((l) => l.body)
  expect(confirmaciones).toEqual([{ reserva: "res-1" }, { reserva: "res-2" }])
  expect(recuperados).toEqual(["p1"])

  llamadas = []
  respuestas["POST /api/invitado/recuperar"] = [{ status: 200, body: { estado: "ya_autorizado", pedidoId: "p1" } }]
  await clic("¿Compraste en otro dispositivo?")
  await escribir(CLAVE)
  await enviar()
  expect(recuperados).toEqual(["p1", "p1"])
  expect(llamadas.some((l) => l.ruta === "/api/invitado/recuperar/confirmar")).toBe(false)
})

test("errores: clave no verificable y demasiados intentos se informan sin abrir nada", async () => {
  respuestas["POST /api/invitado/recuperar"] = [{ status: 404, body: { code: "CLAVE_NO_VERIFICABLE" } }, { status: 429, body: { code: "RECUPERACION_LIMITADA" } }]
  await montar(<RecuperarPedidoInvitado alRecuperar={() => { throw new Error("no debería abrir") }} />)
  await clic("¿Compraste en otro dispositivo?")
  await escribir(CLAVE)
  await enviar()
  expect(texto()).toContain("No pudimos verificar esa clave")
  await enviar()
  expect(texto()).toContain("Demasiados intentos")
})

test("botón de la clave: se muestra una vez, se copia y «Ya la guardé» la quita del DOM; luego ofrece generar una nueva", async () => {
  respuestas["GET /api/invitado/pedidos/p1/clave"] = [{ status: 200, body: { emitida: false, emitidaEn: null } }]
  respuestas["POST /api/invitado/pedidos/p1/clave"] = [{ status: 201, body: { clave: CLAVE, emitidaEn: "2026-12-16T12:00:00.000Z" } }]
  let copiado = ""
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copiado = t } } })
  await montar(<ClaveRecuperacionPedido pedidoId="p1" />)
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  expect(texto()).toContain("Opcional")
  await clic("Guardar clave de recuperación")
  expect(texto()).toContain(CLAVE)
  expect(texto()).toContain("se muestra una sola vez")
  await clic("Copiar")
  expect(copiado).toBe(CLAVE)
  await clic("Ya la guardé")
  expect(texto()).not.toContain(CLAVE)
  expect(texto()).toContain("Clave emitida el")
  expect(boton("Generar una nueva")).toBeTruthy()
  sinClaveEnAlmacenamiento()
})

test("botón de la clave: 404 informa la pérdida de acceso", async () => {
  respuestas["GET /api/invitado/pedidos/p1/clave"] = [{ status: 200, body: { emitida: false, emitidaEn: null } }]
  respuestas["POST /api/invitado/pedidos/p1/clave"] = [{ status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } }]
  let perdido = false
  await montar(<ClaveRecuperacionPedido pedidoId="p1" alPerderAcceso={() => { perdido = true }} />)
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  await clic("Guardar clave de recuperación")
  expect(perdido).toBe(true)
})
