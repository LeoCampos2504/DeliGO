// F-ICO-1 — precedencia de errores en la capa HTTP de retiros personales (sin base de datos).
// Un conflicto de serialización que agotó los reintentos de runStockSerializable debe responder con el contrato de
// retiros (409 RETIRO_CONFLICTO_CONCURRENTE), no con el código genérico de stock. Los errores de negocio de stock
// (StockLifecycleError) conservan su código y estado.
import { describe, expect, test } from "bun:test"
import { Prisma } from "@prisma/client"
import { errorHttp, RETIRO_CONFLICTO_CODE } from "@/lib/retiros-personales-http"
import { StockLifecycleError } from "@/lib/stock-lifecycle"

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(`prisma ${code}`, { code, clientVersion: "test", ...(meta ? { meta } : {}) })

async function respuesta(error: unknown) {
  const res = errorHttp(error, "prueba")
  return { status: res.status, body: await res.json(), cacheControl: res.headers.get("cache-control") }
}

describe("F-ICO-1 — errorHttp de retiros personales", () => {
  test("P2034 (serialización agotada) → 409 RETIRO_CONFLICTO_CONCURRENTE", async () => {
    const r = await respuesta(known("P2034"))
    expect([r.status, r.body.ok, r.body.code]).toEqual([409, false, RETIRO_CONFLICTO_CODE])
  })

  test("P2010 con SQLSTATE 40001 → 409 RETIRO_CONFLICTO_CONCURRENTE", async () => {
    const r = await respuesta(known("P2010", { code: "40001" }))
    expect([r.status, r.body.code]).toEqual([409, RETIRO_CONFLICTO_CODE])
  })

  test("deadlock 40P01 → 409 RETIRO_CONFLICTO_CONCURRENTE (sin cambios)", async () => {
    const r = await respuesta(new Prisma.PrismaClientUnknownRequestError("deadlock detected 40P01", { clientVersion: "test" }))
    expect([r.status, r.body.code]).toEqual([409, RETIRO_CONFLICTO_CODE])
  })

  test("StockLifecycleError conserva su código, estado y detalles", async () => {
    const r = await respuesta(new StockLifecycleError("STOCK_INSUFICIENTE", 409, "Sin stock", { disponible: 0 }))
    expect([r.status, r.body.code, r.body.error, r.body.details]).toEqual([409, "STOCK_INSUFICIENTE", "Sin stock", { disponible: 0 }])
  })

  test("P2002 y devolución excedida conservan sus contratos; otros P2010 y errores desconocidos → 500 sin detalles", async () => {
    expect((await respuesta(known("P2002"))).body.code).toBe("RETIRO_YA_DECIDIDO")
    expect((await respuesta(new Error("T7_F1_DEVOLUCION_EXCEDE_RETIRADO"))).body.code).toBe("DEVOLUCION_EXCEDE_RETIRADO")
    const otroRaw = await respuesta(known("P2010", { code: "42501" }))
    const desconocido = await respuesta(new Error("boom"))
    for (const r of [otroRaw, desconocido]) {
      expect([r.status, r.body.code, r.body.error]).toEqual([500, undefined, "No se pudo completar la operación."])
    }
  })

  test("las respuestas son no-store", async () => {
    expect((await respuesta(known("P2034"))).cacheControl).toContain("no-store")
  })
})
