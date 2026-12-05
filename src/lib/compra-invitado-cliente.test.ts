/// <reference types="bun-types" />
import { afterEach, beforeEach, expect, test } from "bun:test"
import { claveLocalCompraInvitada, comprobarNavegadorCompraInvitada, enviarCompraInvitada, estadoIntentoInvitado, verificarReciboInvitado } from "./compra-invitado-cliente"
import { ACCION_INTENTO_INVITADO_HEADER, CART_STORAGE_NAME, RECHAZO_COMPRA_INVITADA_HEADER, SESION_INVITADO_HEADER } from "./compra-invitado-contrato"

const carrito = { negocioId: "local-qa", carritoId: "aacc2659-d0e7-419a-af1d-0a16a4957481", revision: "revision-original" }
const payload = { aliasInvitado: "Alias QA", direccion: "Calle de prueba", ubicacionActual: { lat: 1, lng: 1 } }
const recibo = { codigo: "abc123", total: 1500, metodoEntrega: "domicilio" }
const objetos = ["navigator", "window", "localStorage", "fetch", "isSecureContext", "crypto"] as const
const originales = new Map(objetos.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
const fetches: Array<{ url: string; method: string; key: string | null; sujeto: string | null; body: string | null }> = []
let sesion: string | null
let ordenes: Map<string, typeof recibo>
let perderRespuesta: boolean
let ocultarRecibo: boolean
let rechazo: Response | null
let pausarRenovacion: (() => Promise<void>) | null
let storage: Storage
const claveEmitida = "602e6df6-9365-43a2-b074-fc828126545a"
let preparaciones: Map<string, string>
let perderPreparacion: boolean
let perderCierre: boolean
let cortadoAntesDeEnviar: boolean
let cerrados: Set<string>

function binding(key: typeof objetos[number], value: unknown) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
}

beforeEach(() => {
  sesion = null
  ordenes = new Map()
  fetches.length = 0
  perderRespuesta = false
  ocultarRecibo = false
  rechazo = null
  pausarRenovacion = null
  preparaciones = new Map()
  perderPreparacion = false
  perderCierre = false
  cortadoAntesDeEnviar = false
  cerrados = new Set()
  const datos: Record<string, string> = {}
  storage = new Proxy({
    getItem: (key: string) => datos[key] ?? null,
    setItem: (key: string, value: string) => { datos[key] = value },
    removeItem: (key: string) => { delete datos[key] },
  }, { ownKeys: () => Object.keys(datos), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }) as unknown as Storage
  binding("localStorage", storage)
  binding("window", new EventTarget())
  binding("isSecureContext", true)
  let cola: Promise<unknown> = Promise.resolve()
  binding("navigator", { locks: { request: (name: string, _options: unknown, callback: () => Promise<unknown>) => {
    expect(["deligo:sesion-invitada", "deligo:sesion-invitada:prueba"]).toContain(name)
    const proximo = cola.then(callback)
    cola = proximo.catch(() => undefined)
    return proximo
  } } })
  binding("fetch", async (url: string, options: RequestInit) => {
    const method = options.method ?? "GET"
    const headers = new Headers(options.headers)
    const key = headers.get("Idempotency-Key")
    const sujeto = headers.get(SESION_INVITADO_HEADER)
    fetches.push({ url, method, key, sujeto, body: typeof options.body === "string" ? options.body : null })
    if (url === "/api/invitado/sesion") {
      if (method === "GET") return sesion ? Response.json({ sesionId: sesion }) : new Response(null, { status: 401 })
      if (method === "POST") sesion = "sujeto-invitado"
      if (method === "PATCH") await pausarRenovacion?.()
      return new Response(null, { status: 204 })
    }
    expect(sujeto).toBe(sesion)
    const scope = `${sujeto}:${key}`
    const anterior = ordenes.get(scope)
    if (url === "/api/invitado/compra") {
      expect(method).toBe("POST")
      const accion = headers.get(ACCION_INTENTO_INVITADO_HEADER)
      if (accion === "preparar") {
        const { preparacionId } = JSON.parse(String(options.body))
        if (!preparaciones.has(preparacionId)) preparaciones.set(preparacionId, preparaciones.size === 0 ? claveEmitida : crypto.randomUUID())
        if (perderPreparacion) { perderPreparacion = false; throw new Error("respuesta de preparación perdida") }
        return Response.json({ estado: "preparado", clave: preparaciones.get(preparacionId), comprobante: "comprobante-de-prueba" })
      }
      if (accion === "resolver" && !anterior) {
        cerrados.add(scope)
        if (perderCierre) { perderCierre = false; throw new Error("respuesta de cierre perdida") }
        return Response.json({ estado: "cerrado_sin_pedido" })
      }
      return anterior && !ocultarRecibo ? Response.json(anterior) : new Response(null, { status: 404 })
    }
    if (cortadoAntesDeEnviar) { cortadoAntesDeEnviar = false; throw new Error("corte antes del envío") }
    if (cerrados.has(scope)) return new Response(null, { status: 409 })
    if (rechazo) return rechazo.clone()
    if (anterior) return Response.json(anterior)
    ordenes.set(scope, recibo)
    if (perderRespuesta) {
      perderRespuesta = false
      throw new Error("conexión interrumpida después del commit")
    }
    return Response.json(recibo, { status: 201 })
  })
})

afterEach(() => {
  for (const [key, descriptor] of originales) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

test("dos pestañas sobre el mismo carrito emiten una sesión y usan la misma clave", async () => {
  expect(estadoIntentoInvitado(carrito)).toBe(null)
  expect(fetches).toHaveLength(0)
  const results = await Promise.all([enviarCompraInvitada(carrito, payload), enviarCompraInvitada(carrito, payload)])
  expect(results.map(r => r.status)).toEqual([201, 200])
  expect(fetches.filter(f => f.url === "/api/invitado/sesion" && f.method === "POST")).toHaveLength(1)
  expect(fetches.filter(f => f.url === "/api/pedidos").map(f => [f.key, f.sujeto])).toEqual([
    [claveEmitida, "sujeto-invitado"],
  ])
  expect(fetches.filter(f => f.url === "/api/invitado/compra" && f.key).map(f => [f.key, f.sujeto])).toEqual([
    [claveEmitida, "sujeto-invitado"],
  ])
  expect(ordenes.size).toBe(1)
})

test("una renovación tardía conserva el sujeto, el reintento y la consulta del recibo", async () => {
  perderRespuesta = true
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("conexión interrumpida")
  const [key] = Object.keys(storage)
  expect(storage.getItem(key)).not.toContain(payload.direccion)
  expect(storage.getItem(key)).not.toContain(payload.aliasInvitado)
  const entrando = Promise.withResolvers<void>()
  const liberar = Promise.withResolvers<void>()
  pausarRenovacion = () => { entrando.resolve(); return liberar.promise }
  const a = verificarReciboInvitado(carrito)
  await entrando.promise
  const b = enviarCompraInvitada(carrito, payload)
  expect(fetches.filter(f => f.url === "/api/pedidos")).toHaveLength(1)
  liberar.resolve()
  expect(await a).toEqual({ estado: "confirmado", recibo })
  expect((await b).status).toBe(200)
  expect(ordenes.size).toBe(1)
  sesion = "otra-sesion"
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("pertenece a una sesión")
})

test("sin exclusión de navegador se detiene antes de emitir o comprar", async () => {
  binding("navigator", {})
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("no admite compras")
  expect(fetches).toHaveLength(0)
})

test("preflight comprueba lock efectivo, contexto seguro, almacenamiento escribible y UUID antes de emitir", async () => {
  expect(await comprobarNavegadorCompraInvitada()).toBe(true)
  expect(Object.keys(storage)).toHaveLength(0)
  binding("crypto", {})
  expect(await comprobarNavegadorCompraInvitada()).toBe(false)
  binding("crypto", originales.get("crypto")?.get?.() ?? originales.get("crypto")?.value)
  binding("isSecureContext", false)
  expect(await comprobarNavegadorCompraInvitada()).toBe(false)
  binding("isSecureContext", true)
  binding("localStorage", { setItem: () => { throw new Error("Almacenamiento bloqueado") } })
  expect(await comprobarNavegadorCompraInvitada()).toBe(false)
  binding("localStorage", storage)
  binding("navigator", { locks: { request: () => Promise.reject(new Error("No disponible")) } })
  expect(await comprobarNavegadorCompraInvitada()).toBe(false)
  expect(fetches).toHaveLength(0)
})

test("404 y rechazos de un reintento conservan el intento ambiguo y la clave original", async () => {
  perderRespuesta = true
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("después del commit")
  ocultarRecibo = true
  expect(await verificarReciboInvitado(carrito)).toEqual({ estado: "pendiente" })
  const original = storage.getItem(claveLocalCompraInvitada(carrito))
  rechazo = new Response(null, { status: 400, headers: { [RECHAZO_COMPRA_INVITADA_HEADER]: "1" } })
  expect((await enviarCompraInvitada(carrito)).status).toBe(400)
  expect(storage.getItem(claveLocalCompraInvitada(carrito))).toBe(original)
  expect(estadoIntentoInvitado(carrito)).toBe("pendiente")
  const cambio = { ...payload, direccion: "Otra dirección", ubicacionActual: { lat: 2, lng: 2 } }
  await expect(enviarCompraInvitada({ ...carrito, revision: "posterior" }, cambio)).rejects.toThrow("Conservamos el envío original")
  expect(storage.getItem(claveLocalCompraInvitada(carrito))).toBe(original)
  expect((await enviarCompraInvitada({ ...carrito, revision: "posterior" })).status).toBe(400)
  const pedidos = fetches.filter(f => f.url === "/api/pedidos")
  expect(pedidos.map(f => f.key)).toEqual([claveEmitida, claveEmitida, claveEmitida])
  for (const envio of pedidos) expect(JSON.parse(envio.body!)).toMatchObject(payload)
})

test("ni un primer rechazo de envío libera el carrito sin resolución autoritativa", async () => {
  rechazo = new Response(null, { status: 403, headers: { [RECHAZO_COMPRA_INVITADA_HEADER]: "1" } })
  expect((await enviarCompraInvitada(carrito, payload)).status).toBe(403)
  expect(estadoIntentoInvitado(carrito)).toBe("pendiente")
  expect(await verificarReciboInvitado(carrito)).toEqual({ estado: "pendiente" })
  expect(await verificarReciboInvitado(carrito, true)).toMatchObject({ estado: "cerrado_sin_pedido" })
  expect(estadoIntentoInvitado(carrito)).toBe("cerrado")
})

test("B-04a pierde ambas respuestas, reusa la preparación y sólo compra de nuevo por confirmación explícita", async () => {
  perderPreparacion = true
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("preparación perdida")
  expect(estadoIntentoInvitado(carrito)).toBe("preparando")
  expect(preparaciones.size).toBe(1)
  expect(fetches.filter(f => f.url === "/api/pedidos")).toHaveLength(0)

  cortadoAntesDeEnviar = true
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("corte antes")
  expect(preparaciones.size).toBe(1)
  expect(ordenes.size).toBe(0)
  perderCierre = true
  await expect(verificarReciboInvitado(carrito, true)).rejects.toThrow("cierre perdida")
  expect(estadoIntentoInvitado(carrito)).toBe("pendiente")
  expect(await verificarReciboInvitado(carrito, true)).toMatchObject({ estado: "cerrado_sin_pedido" })
  expect(await verificarReciboInvitado(carrito, true)).toMatchObject({ estado: "cerrado_sin_pedido" })
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("otra pestaña")
  expect(preparaciones.size).toBe(1)
  expect(ordenes.size).toBe(0)
  expect((await enviarCompraInvitada(carrito, payload, claveEmitida)).status).toBe(201)
  expect(preparaciones.size).toBe(2)
  expect(ordenes.size).toBe(1)
})

test("recuperar tras recarga sólo concilia la revisión confirmada y no sobrescribe otra pestaña", async () => {
  const { useCartStore } = await import("@/store/cart-store")
  const estadoGuardado = (compraCarritoId: string | null, compraCarritoRevision: string, cantidad: number) => JSON.stringify({
    version: 0, state: { activeNegocioId: carrito.negocioId, compraCarritoId, compraCarritoRevision, items: [{ key: "producto", cantidad }] },
  })
  const original = estadoGuardado(carrito.carritoId, carrito.revision, 1)
  storage.setItem(CART_STORAGE_NAME, original)
  perderRespuesta = true
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("después del commit")
  await useCartStore.persist.rehydrate()
  expect(useCartStore.getState().items[0].cantidad).toBe(1)

  const editado = estadoGuardado(carrito.carritoId, "revision-nueva", 2)
  storage.setItem(CART_STORAGE_NAME, editado) // otra pestaña guardó su cambio antes de la respuesta
  expect(await verificarReciboInvitado(carrito)).toEqual({ estado: "confirmado", recibo })
  expect(useCartStore.getState().conciliarCompraInvitada(carrito)).toBe(true)
  expect(useCartStore.getState().items).toHaveLength(0)
  expect(storage.getItem(CART_STORAGE_NAME)).toBe(editado)
  await useCartStore.persist.rehydrate()
  expect(useCartStore.getState().items[0].cantidad).toBe(2)
  expect(useCartStore.getState().conciliarCompraInvitada({ ...carrito, revision: "revision-nueva" })).toBe(false)

  const otroCarrito = estadoGuardado(crypto.randomUUID(), "otra-revision", 3)
  storage.setItem(CART_STORAGE_NAME, otroCarrito)
  await useCartStore.persist.rehydrate()
  expect(useCartStore.getState().conciliarCompraInvitada(carrito)).toBe(false)
  expect(storage.getItem(CART_STORAGE_NAME)).toBe(otroCarrito)

  storage.setItem(CART_STORAGE_NAME, original)
  await useCartStore.persist.rehydrate()
  expect(useCartStore.getState().items).toHaveLength(0)
  expect(estadoIntentoInvitado(carrito)).toBe("confirmado")
  expect(ordenes.size).toBe(1)
})
