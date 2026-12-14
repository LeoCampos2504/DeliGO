// T7-F19-C3-A1 — contrato de POST /api/chat/mensajes/[pedidoId]/adjunto (cuenta: Cliente y dueño).
// La subida privada, su atomicidad, la idempotencia y la revalidación transaccional están probadas contra PostgreSQL
// real en src/lib/adjuntos-chat/subida.integration.test.ts; acá sólo la ruta, sin base ni red: todo mockeado.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { NextRequest } from "next/server"

type Resultado =
  | { ok: true; mensajeId: string; nuevo: boolean; texto: string; tipo: "imagen" | "pdf" | null }
  | { ok: false; status: number; codigo: string; error: string; reintentarEn?: number }

let sesion: { userId: string; userType: string } | null
let acceso: { access: boolean; reason?: string; pedido: { estado: string } | null }
let subidaResultado: Resultado
let subidaLlamadas: Array<{ pedidoId: string; autoridad: unknown }>
let autoridadArgs: Array<Record<string, unknown>>
let avisos: Array<Record<string, unknown>>

mock.module("@/lib/auth", () => ({ validateSession: async () => sesion }))
mock.module("@/lib/chat-acceso-cuenta", () => ({ verifyChatAccess: async () => acceso }))
mock.module("@/lib/adjuntos-chat/actores", () => ({
  autoridadCuenta: (args: Record<string, unknown>) => {
    autoridadArgs.push(args)
    return { autorTipo: args.userType, autorRef: args.userId }
  },
}))
mock.module("@/lib/adjuntos-chat/subida", () => ({
  subirAdjuntoChat: async (_req: Request, p: { pedidoId: string; autoridad: unknown }) => {
    subidaLlamadas.push(p)
    return subidaResultado
  },
}))
mock.module("@/lib/adjuntos-chat/avisos", () => ({
  mensajeProyectado: async (id: string) => ({ id, pedidoId: "pedido-1", remitente: "cliente", texto: "", fecha: "2026-12-14T00:00:00.000Z", adjunto: { id: "adj-1", tipo: "imagen" } }),
  avisarAdjuntoCuenta: async (p: Record<string, unknown>) => {
    avisos.push(p)
  },
}))

const { POST } = await import("./route")

function post(cookie: string | null = "token-cuenta") {
  const fd = new FormData()
  fd.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff])], "foto.jpg"))
  const headers: Record<string, string> = { "idempotency-key": "6f1c3a0e-6a4b-4c1e-9d2f-2b9e8c7a1d00" }
  if (cookie) headers.cookie = `deligo_session=${cookie}`
  return POST(new NextRequest("http://localhost/api/chat/mensajes/pedido-1/adjunto", { method: "POST", body: fd, headers }), {
    params: Promise.resolve({ pedidoId: "pedido-1" }),
  })
}

beforeEach(() => {
  sesion = { userId: "cliente-1", userType: "cliente" }
  acceso = { access: true, pedido: { estado: "recibido" } }
  subidaResultado = { ok: true, mensajeId: "msg-1", nuevo: true, texto: "", tipo: "imagen" }
  subidaLlamadas = []
  autoridadArgs = []
  avisos = []
})

describe("adjunto privado de la cuenta — autorización", () => {
  test("sin cookie o sesión inválida → 401 sin subir", async () => {
    expect((await post(null)).status).toBe(401)
    sesion = null
    expect((await post()).status).toBe(401)
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("tipos de sesión que no son Cliente ni dueño → 403 sin subir", async () => {
    sesion = { userId: "x", userType: "superadmin" }
    expect((await post()).status).toBe(403)
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("pedido ajeno o de mesa → 403; pedido finalizado → 400; ninguno sube", async () => {
    acceso = { access: false, reason: "Sin acceso a este chat", pedido: null }
    expect((await post()).status).toBe(403)
    acceso = { access: true, pedido: { estado: "entregado" } }
    expect((await post()).status).toBe(400)
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("la autoridad de la subida es la sesión de la cuenta (token, usuario y tipo)", async () => {
    await post()
    expect(autoridadArgs).toEqual([{ token: "token-cuenta", userId: "cliente-1", userType: "cliente" }])
    sesion = { userId: "negocio-1", userType: "negocio" }
    await post()
    expect(autoridadArgs[1]).toEqual({ token: "token-cuenta", userId: "negocio-1", userType: "negocio" })
  })
})

describe("adjunto privado de la cuenta — respuestas", () => {
  test("nuevo → 201 con la proyección permitida (sin URL), no-store y un aviso", async () => {
    const res = await post()
    expect(res.status).toBe(201)
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.mensaje.id).toBe("msg-1")
    expect(JSON.stringify(body)).not.toMatch(/https?:\/\//)
    expect(avisos).toHaveLength(1)
    expect(avisos[0]).toMatchObject({ userType: "cliente", tipo: "imagen" })
  })

  test("replay → 200 con el mismo mensaje y sin aviso", async () => {
    subidaResultado = { ok: true, mensajeId: "msg-1", nuevo: false, texto: "", tipo: null }
    const res = await post()
    expect(res.status).toBe(200)
    expect((await res.json()).mensaje.id).toBe("msg-1")
    expect(avisos).toHaveLength(0)
  })

  test("los fallos de la subida se propagan con código, no-store y Retry-After; sin aviso", async () => {
    for (const [status, codigo, retry] of [[503, "ADJUNTO_NO_DISPONIBLE", 5], [409, "ADJUNTO_EN_CURSO", 2], [403, "SIN_ACCESO", 0], [422, "ADJUNTO_NO_ADMITIDO", 0], [410, "ADJUNTO_VENCIDO", 0]] as const) {
      subidaResultado = { ok: false, status, codigo, error: "x", ...(retry ? { reintentarEn: retry } : {}) }
      const res = await post()
      expect(res.status).toBe(status)
      expect(res.headers.get("Cache-Control")).toBe("private, no-store")
      expect(res.headers.get("Retry-After")).toBe(retry ? String(retry) : null)
      expect((await res.json()).code).toBe(codigo)
    }
    expect(avisos).toHaveLength(0)
  })
})

describe("adjunto privado de la cuenta — sin URLs públicas", () => {
  test("la ruta no usa el guardado público ni acepta URLs", () => {
    const src = readFileSync(resolve(process.cwd(), "src/app/api/chat/mensajes/[pedidoId]/adjunto/route.ts"), "utf8")
    for (const prohibido of ["guardarArchivo", "subida-imagen", "@/lib/cloudinary", "imagenUrl", "archivoUrl"]) {
      expect(src).not.toContain(prohibido)
    }
    expect(src).toContain("subirAdjuntoChat(")
  })
})
