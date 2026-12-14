// T7-F19-C3-A1 (revisión de ChatGPT, 2026-12-14): tope de tiempo de la lectura del cuerpo. Una solicitud lenta,
// detenida o desconectada no retiene la ranura ni la reserva de memoria. Sin red ni base de datos.
import { describe, expect, test } from "bun:test"
import { estadoAdmision, leerCuerpoAcotado, tomarRanura } from "./admision"

const TIEMPOS = { totalMs: 300, inactividadMs: 80 }

function solicitud(cuerpo: ReadableStream<Uint8Array>, senal?: AbortSignal): Request {
  return new Request("http://local.test/adjunto", { method: "POST", body: cuerpo, signal: senal, duplex: "half" } as RequestInit)
}

/** Flujo que entrega `trozos` con una pausa entre cada uno y luego queda abierto o se cierra. */
function flujo(trozos: number, pausaMs: number, cerrar: boolean): ReadableStream<Uint8Array> {
  let i = 0
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      if (i >= trozos) {
        if (cerrar) c.close()
        else await new Promise(() => undefined) // detenido: nunca envía más
        return
      }
      if (i > 0) await Bun.sleep(pausaMs)
      i++
      c.enqueue(new Uint8Array(1024))
    },
  })
}

async function leerYLiberar(req: Request) {
  const ranura = tomarRanura()
  if (!ranura) throw new Error("sin ranura")
  try {
    return await leerCuerpoAcotado(req, ranura, undefined, TIEMPOS)
  } finally {
    ranura.liberar()
  }
}

describe("lectura acotada en el tiempo", () => {
  test("un cuerpo normal se lee completo", async () => {
    const r = await leerYLiberar(solicitud(flujo(3, 5, true)))
    expect(r.ok && r.bytes.length).toBe(3072)
    expect(estadoAdmision()).toEqual({ enCurso: 0, reservado: 0 })
  })

  test("detenido sin datos: corta por inactividad y libera ranura y reserva", async () => {
    const inicio = Date.now()
    const r = await leerYLiberar(solicitud(flujo(2, 5, false)))
    expect(r).toEqual({ ok: false, motivo: "tiempo" })
    expect(Date.now() - inicio).toBeLessThan(1000)
    expect(estadoAdmision()).toEqual({ enCurso: 0, reservado: 0 })
  })

  test("goteo lento que nunca supera la inactividad: corta por el tope total", async () => {
    const inicio = Date.now()
    const r = await leerYLiberar(solicitud(flujo(1000, 50, true)))
    expect(r).toEqual({ ok: false, motivo: "tiempo" })
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(TIEMPOS.totalMs - 20)
    expect(Date.now() - inicio).toBeLessThan(1500)
    expect(estadoAdmision()).toEqual({ enCurso: 0, reservado: 0 })
  })

  test("desconexión del cliente: corta enseguida como error de lectura", async () => {
    const control = new AbortController()
    setTimeout(() => control.abort(), 30)
    const r = await leerYLiberar(solicitud(flujo(1, 0, false), control.signal))
    expect(r.ok).toBe(false)
    expect(estadoAdmision()).toEqual({ enCurso: 0, reservado: 0 })
  })

  test("tres solicitudes detenidas no retienen las ranuras más allá del tope", async () => {
    const rs = await Promise.all([1, 2, 3].map(() => leerYLiberar(solicitud(flujo(1, 0, false)))))
    expect(rs.every((r) => !r.ok && r.motivo === "tiempo")).toBe(true)
    expect(tomarRanura()?.liberar()).toBeUndefined()
    expect(estadoAdmision()).toEqual({ enCurso: 0, reservado: 0 })
  })
})
