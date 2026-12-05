/// <reference types="bun-types" />
import { afterEach, beforeEach, expect, test } from "bun:test"
import { enviarCompraInvitada, hayIntentoInvitado, verificarReciboInvitado } from "./compra-invitado-cliente"
import { SESION_INVITADO_HEADER } from "./compra-invitado-contrato"

const carrito = { negocioId: "local-qa", carritoId: "aacc2659-d0e7-419a-af1d-0a16a4957481" }
const payload = { aliasInvitado: "Alias QA", direccion: "Calle de prueba", ubicacionActual: { lat: 1, lng: 1 } }
const recibo = { codigo: "abc123", total: 1500, metodoEntrega: "domicilio" }
const objetos = ["navigator", "window", "localStorage", "fetch"] as const
const originales = new Map(objetos.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
const fetches: Array<{ url: string; method: string; key: string | null; sujeto: string | null }> = []
let sesion: string | null
let ordenes: Map<string, typeof recibo>
let perderRespuesta: boolean
let pausarRenovacion: (() => Promise<void>) | null
let storage: Storage

function binding(key: typeof objetos[number], value: unknown) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
}

beforeEach(() => {
  sesion = null
  ordenes = new Map()
  fetches.length = 0
  perderRespuesta = false
  pausarRenovacion = null
  const datos: Record<string, string> = {}
  storage = new Proxy({
    getItem: (key: string) => datos[key] ?? null,
    setItem: (key: string, value: string) => { datos[key] = value },
    removeItem: (key: string) => { delete datos[key] },
  }, { ownKeys: () => Object.keys(datos), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }) as unknown as Storage
  binding("localStorage", storage)
  binding("window", new EventTarget())
  let cola: Promise<unknown> = Promise.resolve()
  binding("navigator", { locks: { request: (name: string, _options: unknown, callback: () => Promise<unknown>) => {
    expect(name).toBe("deligo:sesion-invitada")
    const proximo = cola.then(callback)
    cola = proximo.catch(() => undefined)
    return proximo
  } } })
  binding("fetch", async (url: string, options: RequestInit) => {
    const method = options.method ?? "GET"
    const headers = new Headers(options.headers)
    const key = headers.get("Idempotency-Key")
    const sujeto = headers.get(SESION_INVITADO_HEADER)
    fetches.push({ url, method, key, sujeto })
    if (url === "/api/invitado/sesion") {
      if (method === "GET") return sesion ? Response.json({ sesionId: sesion }) : new Response(null, { status: 401 })
      if (method === "POST") sesion = "sujeto-invitado"
      if (method === "PATCH") await pausarRenovacion?.()
      return new Response(null, { status: 204 })
    }
    expect(sujeto).toBe(sesion)
    const scope = `${sujeto}:${key}`
    const anterior = ordenes.get(scope)
    if (method === "GET") return anterior ? Response.json(anterior) : new Response(null, { status: 404 })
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
  expect(hayIntentoInvitado(carrito)).toBe(false)
  expect(fetches).toHaveLength(0)
  const results = await Promise.all([enviarCompraInvitada(carrito, payload), enviarCompraInvitada(carrito, payload)])
  expect(results.map(r => r.status)).toEqual([201, 200])
  expect(fetches.filter(f => f.url === "/api/invitado/sesion" && f.method === "POST")).toHaveLength(1)
  expect(fetches.filter(f => f.url === "/api/pedidos").map(f => [f.key, f.sujeto])).toEqual([
    [carrito.carritoId, "sujeto-invitado"], [carrito.carritoId, "sujeto-invitado"],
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
  expect(await a).toEqual(recibo)
  expect((await b).status).toBe(200)
  expect(ordenes.size).toBe(1)
  sesion = "otra-sesion"
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("pertenece a una sesión")
})

test("sin exclusión de navegador se detiene antes de emitir o comprar", async () => {
  binding("navigator", {})
  await expect(enviarCompraInvitada(carrito, payload)).rejects.toThrow("no puede coordinar")
  expect(fetches).toHaveLength(0)
})
