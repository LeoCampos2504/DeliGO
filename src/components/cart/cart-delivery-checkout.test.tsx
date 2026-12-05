import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import type { ComponentProps } from "react"

GlobalRegistrator.register({ url: "https://deligo.test/n/qa-para-delivery" })
const globalsOriginales = new Map(["IS_REACT_ACT_ENVIRONMENT", "isSecureContext"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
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

mock.module("@/components/location/mapa-destino-invitado", () => ({
  MapaDestinoInvitado: ({ lat, lng }: { lat: number; lng: number }) => <div role="img" aria-label={`Destino ${lat},${lng}`} />,
}))

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { CartPanel } = await import("./cart-panel")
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
let puntoGps: { lat: number; lng: number }
let lecturasGps: number
let errorGps: number | null
let geocodificar: boolean
let cortarPedido: boolean
let pedidoProcesado: ReturnType<typeof Promise.withResolvers<void>>
Object.defineProperty(navigator, "geolocation", {
  configurable: true,
  value: { getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback, opciones: PositionOptions) => {
    expect(opciones.maximumAge).toBe(0)
    lecturasGps++
    if (errorGps !== null) {
      fail({ code: errorGps, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: "QA" })
    } else {
      const coordenadas = { latitude: puntoGps.lat, longitude: puntoGps.lng, accuracy: 30,
        altitude: null, altitudeAccuracy: null, heading: null, speed: null }
      const timestamp = Date.now()
      ok({ coords: { ...coordenadas, toJSON: () => coordenadas }, timestamp, toJSON: () => ({ coords: coordenadas, timestamp }) })
    }
  } },
})

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  localStorage.clear()
  consultas = []
  pedidos = []
  sesionActiva = false
  puntoGps = destinos[0]
  lecturasGps = 0
  errorGps = null
  geocodificar = true
  cortarPedido = false
  pedidoProcesado = Promise.withResolvers<void>()
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "object" && "url" in input ? input.url : String(input), location.origin)
    if (url.pathname === "/api/negocio/delivery-zonas") {
      return new Promise<Response>(resolver => consultas.push({ lat: url.searchParams.get("lat"), resolver }))
    }
    if (url.hostname === "nominatim.openstreetmap.org") {
      return geocodificar ? Response.json({ display_name: "QA dentro" }) : new Response(null, { status: 503 })
    }
    if (url.pathname === "/api/invitado/sesion") {
      if (init?.method === "POST") {
        sesionActiva = true
        return new Response(null, { status: 204 })
      }
      return sesionActiva ? Response.json({ sesionId: "invitado-qa" }) : new Response(null, { status: 401 })
    }
    if (url.pathname === "/api/invitado/compra") {
      return new Headers(init?.headers).get("X-Deligo-Accion-Intento") === "resolver"
        ? Response.json({ estado: "cerrado_sin_pedido" })
        : Response.json({ estado: "preparado", clave: crypto.randomUUID(), comprobante: "comprobante-de-prueba" })
    }
    if (url.pathname === "/api/pedidos") {
      pedidoProcesado.resolve()
      if (cortarPedido) { cortarPedido = false; throw new TypeError("corte QA previo al envío") }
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

afterAll(() => {
  for (const [key, descriptor] of globalsOriginales) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
  GlobalRegistrator.unregister()
})

function Checkout({ retiroHabilitado, registrado }: { retiroHabilitado: boolean; registrado: boolean }) {
  return (
    <CartPanel
      negocio={{ ...negocio, retiroHabilitado }}
      canOrder={registrado}
      comprasInvitadas={!registrado}
    />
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
  await act(async () => {
    elemento.click()
    if (elemento.textContent?.startsWith("Confirmar pedido")) {
      await pedidoProcesado.promise
      pedidoProcesado = Promise.withResolvers<void>()
    }
  })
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

test.each([true, false])("invitado captura destino fijo y recotiza otro GPS sin perder el checkout (retiro habilitado=%s)", async retiroHabilitado => {
  await abrirCheckout(retiroHabilitado)
  expect(lecturasGps).toBe(0)
  await click("Como invitado")
  expect(!!boton(/^Retiro/)).toBe(retiroHabilitado)
  await escribir('input[autocomplete="nickname"]', "Invitado QA")
  await escribir("textarea", "Nota QA")
  await click("Transferencia")
  expectSinTotalConfirmado()
  expect(host.textContent).not.toContain("Volvé al inicio")

  await click("Obtener mi ubicación")
  expectSinTotalConfirmado()
  await responder("10", Response.json({ delivery: false, reason: "outside_zones" }))
  expect(host.textContent).toContain("Fuera de la zona de delivery")
  expectSinTotalConfirmado()

  expect(host.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Destino 10,20")
  expect(boton("Elegir dirección")).toBeUndefined()
  expect(boton("Cambiar dirección")).toBeUndefined()
  puntoGps = destinos[1]
  geocodificar = retiroHabilitado
  await click("Actualizar mi ubicación")
  expectSinTotalConfirmado()

  if (!retiroHabilitado) {
    await responder("11", new Response(null, { status: 503 }))
    expect(host.textContent).toContain("No pudimos calcular el costo del delivery")
    expectSinTotalConfirmado()
    expect(boton("Actualizar mi ubicación")).toBeDefined()
    await click("Reintentar cálculo del delivery")
    expectSinTotalConfirmado()
  }

  let precioDelivery = retiroHabilitado ? 300 : 0
  let latEntrega = 11
  await responder("11", Response.json({ delivery: true, precioDelivery, mode: "expert", zonaNombre: "QA" }))
  expect(host.textContent).toContain(`Delivery${precioDelivery === 0 ? "Gratis" : formatPrice(precioDelivery)}`)
  if (!retiroHabilitado) {
    expect(boton(/^Confirmar pedido/)?.disabled).toBe(true)
    await escribir('input[maxlength="200"]', "Portón azul")
  } else {
    expect(boton(`Confirmar pedido · ${formatPrice(1400)}`)).toBeDefined()
    puntoGps = { lat: 12, lng: 20 }
    await click("Actualizar mi ubicación")
    expectSinTotalConfirmado()
    latEntrega = 12
    precioDelivery = 420
    await responder("12", Response.json({ delivery: true, precioDelivery, mode: "expert", zonaNombre: "QA" }))
    expect(pedidos).toHaveLength(0)
  }
  expect(boton(`Confirmar pedido · ${formatPrice(1100 + precioDelivery)}`)?.disabled).toBe(false)
  await click(/^Confirmar pedido/)
  expect(pedidos).toEqual([expect.objectContaining({
    aliasInvitado: "Invitado QA", notas: "Nota QA", metodoPago: "transferencia", metodoEntrega: "domicilio",
    direccion: retiroHabilitado ? "QA dentro" : "", referencia: retiroHabilitado ? "" : "Portón azul",
    lat: latEntrega, lng: 20, precioDelivery, total: 1100 + precioDelivery,
    ubicacionActual: expect.objectContaining({ lat: latEntrega, lng: 20, accuracy: 30 }),
    items: [expect.objectContaining({ productoId: "sku-qa", cantidad: 1 })],
  })])
  expect(host.textContent).toContain(`Pedido 123abc · ${formatPrice(1100 + precioDelivery)}`)
})

test("retiro invitado en OFF no envía con GPS denegado y no solicita domicilio", async () => {
  await abrirCheckout(true)
  await click("Como invitado")
  await click(/^Retiro/)
  await escribir('input[autocomplete="nickname"]', "Invitado QA")
  errorGps = 1
  await click("Obtener mi ubicación")
  expect(host.textContent).toContain("Permití el acceso a la ubicación")
  expect(boton(/^Confirmar pedido/)?.disabled).toBe(true)
  expect(pedidos).toHaveLength(0)
  errorGps = 2
  await click("Obtener mi ubicación")
  expect(host.textContent).toContain("No pudimos obtener tu ubicación")
  expect(boton(/^Confirmar pedido/)?.disabled).toBe(true)
  errorGps = null
  await click("Obtener mi ubicación")
  expect(host.textContent).toContain("Ubicación obtenida")
  expect(host.textContent).not.toContain("Referencia de entrega")
  expect(consultas).toHaveLength(0)
  await click(/^Confirmar pedido/)
  expect(pedidos).toEqual([expect.objectContaining({ metodoEntrega: "retiro", direccion: null, lat: null, lng: null,
    ubicacionActual: expect.objectContaining({ lat: 10, lng: 20 }) })])
})

test("B-04a cierra intento perdido, conserva borrador y pide otra captura y confirmación", async () => {
  await abrirCheckout(false)
  await click("Como invitado")
  await escribir('input[autocomplete="nickname"]', "Invitado QA")
  await escribir("textarea", "Nota QA")
  await click("Transferencia")
  await click("Obtener mi ubicación")
  await responder("10", Response.json({ delivery: true, precioDelivery: 300, mode: "expert" }))
  cortarPedido = true
  await click(/^Confirmar pedido/)
  expect(pedidos).toHaveLength(0)
  expect(boton("Resolver pedido pendiente")).toBeDefined()
  await click("Resolver pedido pendiente")
  expect(pedidos).toHaveLength(0)
  expectSinTotalConfirmado()
  expect(host.querySelector<HTMLInputElement>('input[autocomplete="nickname"]')?.value).toBe("Invitado QA")
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Nota QA")
  puntoGps = destinos[1]
  await click("Obtener mi ubicación")
  await responder("11", Response.json({ delivery: true, precioDelivery: 430, mode: "expert" }))
  expect(pedidos).toHaveLength(0)
  await click(`Confirmar pedido · ${formatPrice(1530)}`)
  expect(pedidos).toEqual([expect.objectContaining({
    aliasInvitado: "Invitado QA", notas: "Nota QA", metodoPago: "transferencia", precioDelivery: 430, lat: 11,
  })])
})

test("cuenta registrada mantiene la dirección de lectura y el cambio histórico a retiro", async () => {
  await abrirCheckout(true, true)
  expect(host.textContent).toContain("QA fuera")
  expect(boton("Cambiar dirección")).toBeUndefined()
  expect(boton("Elegir dirección")).toBeUndefined()
  expect(boton("Obtener mi ubicación")).toBeUndefined()
  expectSinTotalConfirmado()
  await responder("10", Response.json({ delivery: false, reason: "outside_zones" }))
  expect(boton(/^Retiro/)).toBeDefined()
  expect(boton(/^Delivery/)).toBeUndefined()
  expect(boton(`Confirmar pedido · ${formatPrice(1100)}`)?.disabled).toBe(false)
})
