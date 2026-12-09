/// <reference types="bun-types" />

// T7-F19-C1: una excepción interna en las rutas invitadas responde 500 genérico, con
// `private, no-store`, sin Set-Cookie y sin filtrar el mensaje interno. La base se reemplaza por
// un doble que falla (mismo patrón aislado que `src/app/api/pedidos/[id]/tracking/route.test.ts`).
import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test"
import { NextRequest } from "next/server"

const INTERNO = "detalle-interno-postgres-10.0.0.7-columna-secreta"
const falla = async () => { throw new Error(INTERNO) }

mock.module("@/lib/db", () => ({
  db: { pedido: { findFirst: falla, findMany: falla }, $transaction: falla },
}))

const { GET: listar } = await import("./route")
const { GET: detalle } = await import("./[id]/route")
const { GET: tracking } = await import("./[id]/tracking/route")

const cookie = `__Host-deligo_invitado=${"k".repeat(43)}`
const req = (path: string) => new NextRequest(`https://deligo.test${path}`, { headers: { Cookie: cookie } })
const params = { params: Promise.resolve({ id: "ckpedido123" }) }

let consola: ReturnType<typeof spyOn>
beforeAll(() => { consola = spyOn(console, "error").mockImplementation(() => {}) })
afterAll(() => { consola.mockRestore() })

test("las tres rutas invitadas responden 500 genérico, sin caché ni datos internos", async () => {
  const casos = [
    [await listar(req("/api/invitado/pedidos")), "No se pudieron obtener los pedidos."],
    [await detalle(req("/api/invitado/pedidos/ckpedido123"), params), "No se pudo obtener el pedido."],
    [await tracking(req("/api/invitado/pedidos/ckpedido123/tracking"), params), "No se pudo obtener el seguimiento."],
  ] as const
  for (const [response, mensaje] of casos) {
    expect(response.status).toBe(500)
    expect(response.headers.get("Cache-Control")).toBe("private, no-store")
    expect(response.headers.get("Set-Cookie")).toBeNull()
    const texto = await response.text()
    expect(JSON.parse(texto)).toEqual({ error: mensaje })
    expect(texto).not.toContain(INTERNO)
  }
  expect(consola).toHaveBeenCalledTimes(3)
})
