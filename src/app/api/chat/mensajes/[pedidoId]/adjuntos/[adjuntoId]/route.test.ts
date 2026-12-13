// T7-F19-C3-A0 — GET /api/chat/mensajes/[pedidoId]/adjuntos/[adjuntoId] (cuenta Cliente y dueño).
// Sin base ni red: la autoridad de acceso y el resolvedor se reemplazan; se comprueba el orden de autorización, los
// códigos de respuesta y que el cuerpo/cabeceras vengan sólo del resolvedor.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"
import { authMockState, installAuthMock, resetAuthMockState } from "@/lib/test-helpers/auth-mock"

installAuthMock()

let acceso: { access: boolean }
let accesoLlamadas: Array<[string, string, string]>
let resultado: unknown
let resolvedorLlamadas: Array<Record<string, unknown>>

mock.module("@/lib/chat-acceso-cuenta", () => ({
  verifyChatAccess: async (userId: string, userType: string, pedidoId: string) => {
    accesoLlamadas.push([userId, userType, pedidoId])
    return { ...acceso, pedido: null }
  },
}))
mock.module("@/lib/adjuntos-chat/descarga", () => ({
  obtenerAdjuntoParaDescarga: async (input: Record<string, unknown>) => {
    resolvedorLlamadas.push(input)
    return resultado
  },
}))
mock.module("@/lib/log-safe-error", () => ({ safeErrorForLog: (e: unknown) => e }))

const { GET } = await import("./route")

const CABECERAS = {
  "Content-Type": "image/png",
  "Content-Disposition": 'inline; filename="Comprobante.png"',
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; sandbox",
}

function llamar(cookie: string | null = "deligo_session=tok") {
  const req = new NextRequest("http://localhost/api/chat/mensajes/ped-1/adjuntos/adj-1?actorFamily=cliente", {
    headers: cookie ? { cookie } : {},
  })
  return GET(req, { params: Promise.resolve({ pedidoId: "ped-1", adjuntoId: "adj-1" }) })
}

beforeEach(() => {
  resetAuthMockState(authMockState)
  authMockState.sessionResult = { userId: "cli-1", userType: "cliente" }
  acceso = { access: true }
  accesoLlamadas = []
  resolvedorLlamadas = []
  resultado = { ok: true, adjunto: { bytes: new Uint8Array([1, 2, 3]), headers: CABECERAS } }
})

describe("T7-F19-C3-A0 — descarga de adjunto del chat de cuenta", () => {
  test("sin cookie o con sesión inválida → 401 sin consultar acceso ni adjunto", async () => {
    expect((await llamar(null)).status).toBe(401)
    authMockState.sessionResult = null
    expect((await llamar()).status).toBe(401)
    expect(accesoLlamadas).toHaveLength(0)
    expect(resolvedorLlamadas).toHaveLength(0)
  })

  test("sin acceso al pedido → 404 genérico sin tocar el adjunto", async () => {
    acceso = { access: false }
    const res = await llamar()
    expect(res.status).toBe(404)
    expect(res.headers.get("cache-control")).toBe("private, no-store")
    expect(accesoLlamadas).toEqual([["cli-1", "cliente", "ped-1"]])
    expect(resolvedorLlamadas).toHaveLength(0)
  })

  test("con acceso: pide el adjunto de ESE pedido y responde los bytes con las cabeceras del resolvedor", async () => {
    const res = await llamar()
    expect(res.status).toBe(200)
    expect(resolvedorLlamadas).toEqual([{ pedidoId: "ped-1", adjuntoId: "adj-1" }])
    for (const [nombre, valor] of Object.entries(CABECERAS)) expect(res.headers.get(nombre)).toBe(valor)
    expect(res.headers.get("location")).toBeNull()
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })

  test("no encontrado → 404; existe pero sin integridad → 503 ADJUNTO_NO_DISPONIBLE", async () => {
    resultado = { ok: false, motivo: "no_encontrado" }
    expect((await llamar()).status).toBe(404)
    resultado = { ok: false, motivo: "no_disponible" }
    const res = await llamar()
    expect(res.status).toBe(503)
    expect((await res.json()).code).toBe("ADJUNTO_NO_DISPONIBLE")
  })
})
