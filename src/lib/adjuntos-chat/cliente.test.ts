/// <reference types="bun-types" />
// T7-F19-C3-A1: envío de adjuntos desde el navegador (fetch simulado, sin red). La clave de idempotencia es la misma
// en cada reintento; sólo se reintenta ante error de red, 503 y 409 ADJUNTO_EN_CURSO; el resto se informa tal cual.
import { afterEach, describe, expect, test } from "bun:test"
import { enviarAdjuntoPrivado, nuevaClaveIdempotencia } from "./cliente"

const original = globalThis.fetch
afterEach(() => {
  globalThis.fetch = original
})

type Llamada = { url: string; clave: string | null; archivo: FormDataEntryValue | null; texto: FormDataEntryValue | null }

function simular(respuestas: Array<Response | "red">): Llamada[] {
  const llamadas: Llamada[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const body = init.body as FormData
    llamadas.push({ url, clave: new Headers(init.headers).get("idempotency-key"), archivo: body.get("file"), texto: body.get("texto") })
    const r = respuestas.shift()
    if (!r || r === "red") throw new TypeError("network")
    return r
  }) as typeof fetch
  return llamadas
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
const archivo = () => new File([new Uint8Array([1, 2, 3])], "foto.jpg", { type: "image/jpeg" })

describe("enviarAdjuntoPrivado", () => {
  test("éxito: multipart con archivo, texto y la clave en Idempotency-Key", async () => {
    const llamadas = simular([json(201, { ok: true, mensaje: { id: "m1" } })])
    const clave = nuevaClaveIdempotencia()
    const r = await enviarAdjuntoPrivado({ url: "/api/x/adjunto", archivo: archivo(), texto: "hola", clave })
    expect(r).toEqual({ ok: true, status: 201, data: { ok: true, mensaje: { id: "m1" } } })
    expect(llamadas.length).toBe(1)
    expect(llamadas[0].clave).toBe(clave)
    expect(llamadas[0].texto).toBe("hola")
    expect((llamadas[0].archivo as File).name).toBe("foto.jpg")
  })

  test("red, 503 con Retry-After y 409 ADJUNTO_EN_CURSO se reintentan con la MISMA clave", async () => {
    const llamadas = simular(["red", json(503, { error: "x", code: "ADJUNTO_NO_DISPONIBLE" }, { "Retry-After": "0" }), json(200, { ok: true })])
    const r = await enviarAdjuntoPrivado({ url: "/u", archivo: archivo(), clave: "k-1" })
    expect(r.ok).toBe(true)
    expect(llamadas.map((l) => l.clave)).toEqual(["k-1", "k-1", "k-1"])

    const otra = simular([json(409, { error: "en curso", code: "ADJUNTO_EN_CURSO" }, { "Retry-After": "0" }), json(200, { ok: true })])
    expect((await enviarAdjuntoPrivado({ url: "/u", archivo: archivo(), clave: "k-2" })).ok).toBe(true)
    expect(otra.length).toBe(2)
  }, 15_000)

  test("422, 429, 403 y 409 de conflicto no se reintentan y devuelven el error del servidor", async () => {
    for (const [status, code] of [[422, "ADJUNTO_NO_ADMITIDO"], [429, "CUOTA"], [403, null], [409, "IDEMPOTENCIA_CONFLICTO"]] as const) {
      const llamadas = simular([json(status, { error: `error ${status}`, code })])
      const r = await enviarAdjuntoPrivado({ url: "/u", archivo: archivo(), clave: "k" })
      expect(r).toMatchObject({ ok: false, status, error: `error ${status}`, code })
      expect(llamadas.length).toBe(1)
    }
  })

  test("agotados los intentos devuelve el último fallo", async () => {
    const llamadas = simular(["red", "red"])
    const r = await enviarAdjuntoPrivado({ url: "/u", archivo: archivo(), clave: "k", intentos: 2 })
    expect(r).toMatchObject({ ok: false, status: 0, error: "Error de conexión" })
    expect(llamadas.length).toBe(2)
  }, 15_000)
})
