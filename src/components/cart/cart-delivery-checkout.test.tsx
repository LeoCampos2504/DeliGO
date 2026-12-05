import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import type { ComponentProps } from "react"
import type { DeliveryAddress } from "@/store/cart-store"

GlobalRegistrator.register({ url: "https://deligo.test/n/qa-para-delivery" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })
Object.defineProperty(globalThis, "isSecureContext", { configurable: true, value: true })
Object.defineProperty(navigator, "locks", {
  configurable: true,
  value: { request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => callback() },
})

const destinos = [
  { direccion: "QA fuera", lat: 10, lng: 20 },
  { direccion: "QA dentro", lat: 11, lng: 20 },
]

mock.module("@/components/location/address-map-picker", () => ({
  AddressMapPicker: ({ onCoordsChange, onDireccionChange }: {
    onCoordsChange: (lat: number, lng: number) => void
    onDireccionChange: (direccion: string) => void
  }) => destinos.map(destino => (
    <button type="button" key={destino.lat} onClick={() => {
      onCoordsChange(destino.lat, destino.lng)
      onDireccionChange(destino.direccion)
    }}>{destino.direccion}</button>
  )),
}))

const { act, useState } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { CartPanel } = await import("./cart-panel")
const { ClientAddressModal } = await import("@/components/location/client-address-modal")
const { useCartStore } = await import("@/store/cart-store")
const { CatalogDeliveryPrice } = await import("@/components/shared/catalog-delivery-price")
const { formatPrice } = await import("@/lib/utils")

const negocio = {
  id: "qa-delivery", slug: "qa-para-delivery", nombre: "Comercio QA", rubro: "negocio",
  colorPrincipal: "#384B98", logoUrl: null, ofreceDelivery: true, precioDelivery: 0,
  tarifaServicio: 100, deliveryMode: "expert", tiempoEntrega: 30, aceptaTransferencia: true,
  aliasBancario: "qa.delivery", productos: [{ id: "sku-qa", stockDisponible: 20 }],
}
const originalFetch = globalThis.fetch
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement
let consultas: { lat: string | null; resolver: (respuesta: Response) => void }[]
let pedidos: unknown[]
let sesionActiva: boolean

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  localStorage.clear()
  consultas = []
  pedidos = []
  sesionActiva = false
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "object" && "url" in input ? input.url : String(input), location.origin)
    if (url.pathname === "/api/negocio/delivery-zonas") {
      return new Promise<Response>(resolver => consultas.push({ lat: url.searchParams.get("lat"), resolver }))
    }
    if (url.pathname === "/api/invitado/sesion") {
      if (init?.method === "POST") {
        sesionActiva = true
        return new Response(null, { status: 204 })
      }
      return sesionActiva ? Response.json({ sesionId: "invitado-qa" }) : new Response(null, { status: 401 })
    }
    if (url.pathname === "/api/pedidos") {
      const pedido = JSON.parse(String(init?.body))
      pedidos.push(pedido)
      return Response.json({ codigo: "123abc", metodoEntrega: pedido.metodoEntrega, total: pedido.total }, { status: 201 })
    }
    throw new Error(`Solicitud inesperada en checkout QA: ${url.pathname}`)
  }) as typeof fetch
})

afterEach(async () => {
  if (root) await act(() => root?.unmount())
  host.remove()
  root = undefined
  globalThis.fetch = originalFetch
})

afterAll(() => { GlobalRegistrator.unregister() })

function Checkout({ retiroHabilitado, registrado }: { retiroHabilitado: boolean; registrado: boolean }) {
  const [direccion, setDireccion] = useState<DeliveryAddress | null>(null)
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <CartPanel
        negocio={{ ...negocio, retiroHabilitado }}
        canOrder={registrado}
        comprasInvitadas={!registrado}
        direccionInvitada={direccion}
        onPedirDireccionInvitada={() => setAbierto(true)}
      />
      {abierto && (
        <ClientAddressModal open={abierto} onOpenChange={setAbierto} direccionInvitada={direccion ?? undefined} onUseForOrder={setDireccion} />
      )}
    </>
  )
}

async function abrirCheckout(retiroHabilitado: boolean, registrado = false) {
  const carrito = useCartStore.getState()
  carrito.clearCart()
  carrito.setActiveNegocio(negocio.id, negocio.slug, negocio.nombre, 0)
  carrito.setDeliveryAddress(registrado ? { ...destinos[0], referencia: "" } : null)
  carrito.addItem({ productoId: "sku-qa", nombre: "Producto QA", precio: 1000, cantidad: 1,
    agregados: [], secciones: {}, ingredientesQuitados: [], talle: "", color: "", notas: "" })
  root = createRoot(host)
  const cliente = new QueryClient()
  await act(() => root!.render(<QueryClientProvider client={cliente}><Checkout retiroHabilitado={retiroHabilitado} registrado={registrado} /></QueryClientProvider>))
  await click("Ver carrito")
  await click(/^Continuar/)
}

function boton(texto: string | RegExp) {
  return [...document.querySelectorAll("button")].find(elemento => {
    const nombre = elemento.textContent?.trim() ?? ""
    return typeof texto === "string" ? nombre.includes(texto) : texto.test(nombre)
  })
}

async function click(texto: string | RegExp) {
  const elemento = boton(texto)
  if (!elemento || elemento.disabled) throw new Error(`No se pudo presionar ${texto}`)
  await act(() => elemento.click())
}

async function escribir(selector: string, valor: string) {
  const campo = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
  const proto = campo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(() => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(campo, valor)
    campo.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

async function responder(lat: string, respuesta: Response) {
  const consulta = consultas.shift()
  expect(consulta?.lat).toBe(lat)
  await act(async () => { consulta!.resolver(respuesta) })
}

function expectSinTotalConfirmado() {
  expect(host.textContent).toContain("TotalA confirmar")
  expect(boton(/^Confirmar pedido/)).toBeUndefined()
}

test("catálogo por zonas distingue pendiente, válidas, fuera de cobertura y error", async () => {
  root = createRoot(host)
  const reintentar = mock(() => {})
  const clave = "qa-para-delivery|11|20"
  const render = (cotizacion: ComponentProps<typeof CatalogDeliveryPrice>["cotizacion"], deliveryMode = "expert") =>
    act(() => root!.render(<CatalogDeliveryPrice cotizacion={cotizacion} deliveryMode={deliveryMode} precioConfigurado={0} reintentar={reintentar} />))

  await render({ estado: "inactiva" })
  expect(host.textContent).toBe("Por zona")
  await render({ estado: "inactiva" }, "simple")
  expect(host.textContent).toBe("A confirmar")
  await render({ estado: "consultando", clave })
  expect(host.textContent).toBe("Calculando…")
  await render({ estado: "valida", clave, precioDelivery: 300, mode: "expert", zonaNombre: "QA" })
  expect(host.textContent).toBe(formatPrice(300))
  await render({ estado: "valida", clave, precioDelivery: 0, mode: "expert", zonaNombre: "QA" })
  expect(host.textContent).toBe("Gratis")
  await render({ estado: "fuera_de_zona", clave })
  expect(host.textContent).toBe("No disponible")
  await render({ estado: "error", clave })
  expect(host.textContent).toBe("Costo a confirmar · Reintentar")
  await click("Reintentar")
  expect(reintentar).toHaveBeenCalledTimes(1)
})

test.each([true, false])("invitado elige y corrige destino sin perder el checkout (retiro habilitado=%s)", async retiroHabilitado => {
  await abrirCheckout(retiroHabilitado)
  await click("Como invitado")
  expect(!!boton(/^Retiro/)).toBe(retiroHabilitado)
  await escribir('input[autocomplete="nickname"]', "Invitado QA")
  await escribir("textarea", "Nota QA")
  await click("Transferencia")
  expectSinTotalConfirmado()
  expect(host.textContent).not.toContain("Volvé al inicio")

  await click("Elegir dirección")
  await click("QA fuera")
  await click("Usar para este pedido")
  expectSinTotalConfirmado()
  await responder("10", Response.json({ delivery: false, reason: "outside_zones" }))
  expect(host.textContent).toContain("Fuera de la zona de delivery")
  expectSinTotalConfirmado()

  await click("Cambiar dirección")
  const dialogo = document.querySelector('[role="dialog"]')!
  expect([...dialogo.querySelectorAll("input")].some(campo => campo.value === "QA fuera")).toBe(true)
  await click("QA dentro")
  await click("Usar para este pedido")
  expectSinTotalConfirmado()

  if (!retiroHabilitado) {
    await responder("11", new Response(null, { status: 503 }))
    expect(host.textContent).toContain("No pudimos calcular el costo del delivery")
    expectSinTotalConfirmado()
    expect(boton("Cambiar dirección")).toBeDefined()
    await click("Reintentar cálculo del delivery")
    expectSinTotalConfirmado()
  }

  const precioDelivery = retiroHabilitado ? 300 : 0
  await responder("11", Response.json({ delivery: true, precioDelivery, mode: "expert", zonaNombre: "QA" }))
  expect(host.textContent).toContain(`Delivery${precioDelivery === 0 ? "Gratis" : formatPrice(precioDelivery)}`)
  expect(boton(`Confirmar pedido · ${formatPrice(1100 + precioDelivery)}`)?.disabled).toBe(false)
  await click(/^Confirmar pedido/)
  expect(pedidos).toEqual([expect.objectContaining({
    aliasInvitado: "Invitado QA", notas: "Nota QA", metodoPago: "transferencia", metodoEntrega: "domicilio",
    direccion: "QA dentro", lat: 11, lng: 20, precioDelivery, total: 1100 + precioDelivery,
    items: [expect.objectContaining({ productoId: "sku-qa", cantidad: 1 })],
  })])
  expect(host.textContent).toContain(`Pedido 123abc · ${formatPrice(1100 + precioDelivery)}`)
})

test("cuenta registrada mantiene la dirección de lectura y el cambio histórico a retiro", async () => {
  await abrirCheckout(true, true)
  expect(host.textContent).toContain("QA fuera")
  expect(boton("Cambiar dirección")).toBeUndefined()
  expect(boton("Elegir dirección")).toBeUndefined()
  expectSinTotalConfirmado()
  await responder("10", Response.json({ delivery: false, reason: "outside_zones" }))
  expect(boton(/^Retiro/)).toBeDefined()
  expect(boton(/^Delivery/)).toBeUndefined()
  expect(boton(`Confirmar pedido · ${formatPrice(1100)}`)?.disabled).toBe(false)
})
