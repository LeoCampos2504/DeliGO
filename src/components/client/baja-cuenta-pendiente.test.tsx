/// <reference types="bun-types" />
// T7-F19-C7 (D-C7-21): lo que ve una persona con la baja pendiente. Regla central: nada dice que la cuenta ya se eliminó.
import { afterEach, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register({ url: "https://deligo.test/cliente" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })
const toasts: string[] = []
const avisar = (m: string) => { toasts.push(m) }
mock.module("sonner", () => ({ toast: Object.assign(avisar, { success: avisar, error: avisar }) }))

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { BajaCuentaPendiente, TEXTO_BAJA, useBajaCuenta } = await import("@/components/client/baja-cuenta-pendiente")

const pedidos: Array<{ method: string; body: unknown }> = []
let respuesta: { status: number; cuerpo: object } = { status: 200, cuerpo: { ok: true, resultado: "cancelada" } }
let baja: object | null = null
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  if (!init?.method) return new Response(JSON.stringify({ baja }), { status: 200 })
  pedidos.push({ method: init.method, body: JSON.parse(String(init.body)) })
  return new Response(JSON.stringify(respuesta.cuerpo), { status: respuesta.status })
}) as unknown as typeof fetch

function Pantalla() {
  const { data } = useBajaCuenta()
  return data ? <BajaCuentaPendiente baja={data} /> : <p>sin baja</p>
}
let raiz: ReturnType<typeof createRoot> | null = null
async function montar(estado: string | null) {
  baja = estado ? { estado, solicitadaEn: "2026-12-30T00:00:00.000Z", enCurso: false } : null
  const div = document.body.appendChild(document.createElement("div"))
  raiz = createRoot(div)
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => { raiz!.render(<QueryClientProvider client={cliente}><Pantalla /></QueryClientProvider>) })
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  return div
}
const boton = (d: HTMLElement, texto: string) => [...d.querySelectorAll("button")].find((b) => b.textContent!.includes(texto))
const clic = (b: HTMLElement) => act(async () => { b.click(); await new Promise((r) => setTimeout(r, 20)) })
afterEach(async () => { await act(async () => raiz?.unmount()); document.body.innerHTML = ""; pedidos.length = 0; toasts.length = 0 })

test("cada estado dice que la cuenta todavía no se eliminó, y ninguno sugiere lo contrario", async () => {
  for (const estado of Object.keys(TEXTO_BAJA) as Array<keyof typeof TEXTO_BAJA>) {
    const d = await montar(estado)
    expect(d.textContent).toContain("Tu cuenta todavía no se eliminó")
    expect(d.textContent).toContain(TEXTO_BAJA[estado])
    expect(d.textContent).not.toMatch(/cuenta eliminada|fue eliminada|ya se eliminó|listo/i)
    expect(boton(d, "Cancelar y conservar mi cuenta")).toBeTruthy()
    expect([estado, !!boton(d, "Confirmar eliminación")]).toEqual([estado, estado === "A_CONFIRMAR"])
    await act(async () => raiz!.unmount())
  }
  expect((await montar(null)).textContent).toBe("sin baja")
})

test("cancelar manda sólo esa acción y avisa según lo que pasó de verdad", async () => {
  const d = await montar("PENDIENTE")
  await clic(boton(d, "Cancelar")!)
  expect(pedidos).toEqual([{ method: "POST", body: { accion: "cancelar" } }])
  expect(toasts).toEqual(["Cancelaste la eliminación. Tu cuenta sigue activa."])
  respuesta = { status: 404, cuerpo: { error: "No hay una eliminación pendiente." } }
  await clic(boton(d, "Cancelar")!)
  expect(toasts.at(-1)).toBe("No hay una eliminación pendiente.")
})

test("confirmar exige escribir ELIMINAR otra vez", async () => {
  respuesta = { status: 200, cuerpo: { ok: true, resultado: "confirmada" } }
  const d = await montar("A_CONFIRMAR")
  const b = boton(d, "Confirmar eliminación") as HTMLButtonElement
  expect(b.disabled).toBe(true)
  const input = d.querySelector("input")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "ELIMINAR")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  expect(b.disabled).toBe(false)
  await clic(b)
  expect(pedidos).toEqual([{ method: "POST", body: { accion: "confirmar", confirmacion: "ELIMINAR" } }])
  expect(toasts).toEqual(["Recibimos tu confirmación. Tu cuenta todavía no se eliminó."])
})
