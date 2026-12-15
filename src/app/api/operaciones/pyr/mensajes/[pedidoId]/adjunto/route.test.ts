// P2-T04 Stage 3B / F-T7-01 / T7-F19-C3-A1 — pruebas focales de la ruta de adjuntos PyR de la Terminal.
// Desde T7-F19-C3-A1 el adjunto es privado (diseño §12.4 condición 6): la ruta autoriza con la Terminal, filtra el
// pedido y delega la subida en src/lib/adjuntos-chat/subida.ts. La atomicidad (mensaje + chatRevision + vínculo en
// una transacción), la revalidación transaccional, la idempotencia y la verificación del objeto están probadas contra
// PostgreSQL real en src/lib/adjuntos-chat/subida.integration.test.ts; acá sólo el contrato de la ruta, sin base ni
// red: todo mockeado.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { NextRequest, NextResponse } from "next/server"

const DEFAULT_CONTEXT = {
  terminal: { id: "terminal-1", nombre: "Terminal Test" },
  negocio: { id: "negocio-1", nombre: "Negocio Test", colorPrincipal: "#000000" },
}

type Resultado =
  | { ok: true; mensajeId: string; nuevo: boolean; texto: string; tipo: "imagen" | "pdf" | null }
  | { ok: false; status: number; codigo: string; error: string; reintentarEn?: number }

let authResult: { ok: true; context: typeof DEFAULT_CONTEXT } | { ok: false; response: NextResponse }
let authDespues: typeof authResult | null
let authLlamadas: number
let pedidoFindFirstResult: { id: string } | null
let pedidoFindFirstWhere: Record<string, unknown> | null
let subidaResultado: Resultado
let subidaLlamadas: Array<{ pedidoId: string; autoridad: unknown }>
let autoridadArgs: Array<Record<string, unknown>>
let notifications: number
let publicados: string[]

mock.module("@/lib/db", () => ({
  db: {
    pedido: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        pedidoFindFirstWhere = args.where
        return pedidoFindFirstResult
      },
      findUnique: async () => ({ clienteId: "cliente-1", negocioNombre: "Negocio Test" }),
    },
    cliente: { findUnique: async () => ({ pushSubscription: null }) },
  },
}))

mock.module("@/lib/operaciones-terminal-access", () => ({
  requireOperacionesScope: async () => {
    authLlamadas += 1
    return authLlamadas > 1 && authDespues ? authDespues : authResult
  },
}))

mock.module("@/lib/push", () => ({
  createNotification: async () => {
    notifications += 1
  },
  chatMessageNotification: () => ({ title: "t", body: "b" }),
}))

// `mock.module` es global al proceso en bun:test: la forma incluye `rateLimitResponse` para la ruta personal.
mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 }),
  rateLimitResponse: (_r: unknown, message?: string) => NextResponse.json({ ok: false, error: message || "Demasiados intentos" }, { status: 429 }),
}))

mock.module("@/lib/adjuntos-chat/actores", () => ({
  autoridadTerminal: (args: Record<string, unknown>) => {
    autoridadArgs.push({ familia: "terminal", ...args })
    return { autorTipo: "pyr_terminal", autorRef: args.terminalId }
  },
  autoridadPersonal: (args: Record<string, unknown>) => {
    autoridadArgs.push({ familia: "personal", ...args })
    return { autorTipo: "pyr_personal", autorRef: args.empleadoId }
  },
  autoridadCuenta: (args: Record<string, unknown>) => {
    autoridadArgs.push({ familia: "cuenta", ...args })
    return { autorTipo: args.userType, autorRef: args.userId }
  },
}))

// T7-F19-C3-D: el mensaje nuevo se publica en realtime después del commit (avisos.publicarMensajeConfirmado).
mock.module("@/lib/adjuntos-chat/avisos", () => ({
  publicarMensajeConfirmado: async (id: string) => {
    publicados.push(id)
  },
}))

mock.module("@/lib/adjuntos-chat/subida", () => ({
  subirAdjuntoChat: async (_req: Request, p: { pedidoId: string; autoridad: unknown }) => {
    subidaLlamadas.push(p)
    return subidaResultado
  },
}))

const { POST } = await import("./route")

function callPost(pedidoId = "pedido-1", cookie: string | null = "token-terminal") {
  const form = new FormData()
  form.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff])], "foto.jpg"))
  const headers: Record<string, string> = { "idempotency-key": "6f1c3a0e-6a4b-4c1e-9d2f-2b9e8c7a1d00" }
  if (cookie) headers.cookie = `deligo_operaciones_terminal=${cookie}`
  const req = new NextRequest(`http://localhost/api/operaciones/pyr/mensajes/${pedidoId}/adjunto`, { method: "POST", body: form, headers })
  return POST(req, { params: Promise.resolve({ pedidoId }) })
}

beforeEach(() => {
  authResult = { ok: true, context: DEFAULT_CONTEXT }
  authDespues = null
  authLlamadas = 0
  pedidoFindFirstResult = { id: "pedido-1" }
  pedidoFindFirstWhere = null
  subidaResultado = { ok: true, mensajeId: "msg-server-1", nuevo: true, texto: "", tipo: "imagen" }
  subidaLlamadas = []
  autoridadArgs = []
  notifications = 0
  publicados = []
})

describe("Terminal PyR adjunto — contrato de la ruta", () => {
  test("PYR-REV-10: éxito → 200 con sólo el id del mensaje (sin URL ni revisiones), no-store y un aviso", async () => {
    const res = await callPost()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, mensaje: { id: "msg-server-1" } })
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect(subidaLlamadas).toHaveLength(1)
    expect(notifications).toBe(1)
  })

  test("la autoridad de la subida es la Terminal del contexto seguro con el hash de su cookie", async () => {
    await callPost()
    expect(autoridadArgs).toHaveLength(1)
    const a = autoridadArgs[0]
    expect(a.familia).toBe("terminal")
    expect(a.terminalId).toBe("terminal-1")
    expect(a.negocioId).toBe("negocio-1")
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(a.tokenHash).not.toBe("token-terminal")
    expect(pedidoFindFirstWhere).toMatchObject({ id: "pedido-1", negocioId: "negocio-1", metodoEntrega: { not: "mesa" } })
  })

  test("C3-D: un adjunto nuevo se publica en realtime una sola vez con el id del mensaje; el replay no publica", async () => {
    await callPost()
    expect(publicados).toEqual(["msg-server-1"])
    subidaResultado = { ok: true, mensajeId: "msg-server-1", nuevo: false, texto: "", tipo: null }
    await callPost()
    expect(publicados).toEqual(["msg-server-1"])
  })

  test("C3-D: una subida rechazada no publica", async () => {
    subidaResultado = { ok: false, status: 409, codigo: "SIN_ACCESO", error: "x" }
    await callPost()
    expect(publicados).toEqual([])
  })

  test("replay de la misma clave → 200 con el mismo mensaje y sin un segundo aviso", async () => {
    subidaResultado = { ok: true, mensajeId: "msg-server-1", nuevo: false, texto: "", tipo: null }
    const res = await callPost()
    expect(await res.json()).toEqual({ ok: true, mensaje: { id: "msg-server-1" } })
    expect(notifications).toBe(0)
  })

  test("fallo de autorización → 403 sin subida", async () => {
    authResult = { ok: false, response: NextResponse.json({ ok: false }, { status: 403 }) }
    expect((await callPost()).status).toBe(403)
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("pedido ajeno o inactivo → 409 antes de leer el cuerpo", async () => {
    pedidoFindFirstResult = null
    expect((await callPost()).status).toBe(409)
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("sin cookie de la Terminal → 401 sin subida", async () => {
    expect((await callPost("pedido-1", null)).status).toBe(401)
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("revocación o pedido no disponible durante la subida → 409 genérico, sin aviso", async () => {
    subidaResultado = { ok: false, status: 403, codigo: "SIN_ACCESO", error: "Sin acceso a este chat." }
    const res = await callPost()
    expect(res.status).toBe(409)
    expect(notifications).toBe(0)
  })

  test("Terminal revocada durante la subida → la respuesta de acceso de la Terminal, sin aviso", async () => {
    subidaResultado = { ok: false, status: 403, codigo: "SIN_ACCESO", error: "Sin acceso a este chat." }
    authDespues = { ok: false, response: NextResponse.json({ ok: false }, { status: 403 }) }
    const res = await callPost()
    expect(res.status).toBe(403)
    expect(authLlamadas).toBe(2)
    expect(notifications).toBe(0)
  })

  test("almacén privado no disponible → 503 con código y Retry-After, sin aviso", async () => {
    subidaResultado = { ok: false, status: 503, codigo: "ADJUNTO_NO_DISPONIBLE", error: "x", reintentarEn: 5 }
    const res = await callPost()
    expect(res.status).toBe(503)
    expect(res.headers.get("Retry-After")).toBe("5")
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect((await res.json()).code).toBe("ADJUNTO_NO_DISPONIBLE")
    expect(notifications).toBe(0)
  })

  test("archivo no admitido, demasiado grande o cuota → se propaga el estado de la subida", async () => {
    for (const [status, codigo] of [[422, "ADJUNTO_NO_ADMITIDO"], [413, "ADJUNTO_DEMASIADO_GRANDE"], [429, "ADJUNTO_CUOTA"]] as const) {
      subidaResultado = { ok: false, status, codigo, error: "x" }
      const res = await callPost()
      expect(res.status).toBe(status)
      expect((await res.json()).code).toBe(codigo)
    }
    expect(notifications).toBe(0)
  })
})

describe("Terminal PyR adjunto — sin URLs públicas", () => {
  const codigo = (rel: string) =>
    readFileSync(resolve(process.cwd(), rel), "utf8")
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n")

  test("la ruta y la lógica compartida no usan el guardado público, Cloudinary ni el disco local", () => {
    for (const rel of ["src/app/api/operaciones/pyr/mensajes/[pedidoId]/adjunto/route.ts", "src/lib/pyr-adjunto.ts"]) {
      const src = codigo(rel)
      for (const prohibido of ["guardarArchivo", "subida-imagen", "@/lib/cloudinary", "validateChatImageUrl", "imagenUrl", "archivoUrl", "public/uploads"]) {
        expect(src).not.toContain(prohibido)
      }
    }
    expect(codigo("src/app/api/operaciones/pyr/mensajes/[pedidoId]/adjunto/route.ts")).toContain("subirAdjuntoChat(")
  })
})
