// P2-T04 Stage 3B — focal unit tests for the Operaciones PyR text-message
// route (R-MUT-06 create, R-MUT-07 mark-read): both must now invalidate
// Pedido.chatRevision atomically, exactly like the main Chat route already
// does. No real DB (Prisma), no network — every dependency is mocked.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest, NextResponse } from "next/server"

type QueryRawLockRow = { clienteId: string | null; negocioNombre: string }

const DEFAULT_CONTEXT = {
  terminal: { id: "terminal-1", nombre: "Terminal Test" },
  negocio: { id: "negocio-1", nombre: "Negocio Test", colorPrincipal: "#000000" },
}

let authResult: { ok: true; context: typeof DEFAULT_CONTEXT } | { ok: false; response: NextResponse }
let hasScopeResult: boolean
let pedidoFindFirstResult: { clienteNombre: string; estado: string; metodoEntrega: string } | null
let chatMensajesRecord: Array<{
  id: string
  remitente: string
  texto: string
  imagenUrl: string | null
  archivoUrl: string | null
  archivoNombre: string | null
  archivoTipo: string | null
  fecha: Date
  leido: boolean
}>
let markReadUpdateCount: number
// T7-F19-C6 etapa 2 (F-C3-17): orden del marcado de leídos (consulta previa, bloqueo del pedido, updateMany, bump).
let marcadoOrden: string[] = []
let pedidoUpdateCalls: Array<Record<string, unknown>>
let createCallCount: number
let createShouldThrow: Error | null
let queryRawLockResult: QueryRawLockRow[]

const FIXED_DATE = new Date("2026-08-23T00:00:00.000Z")

mock.module("@/lib/db", () => {
  const chatMensaje = {
    findMany: async () => chatMensajesRecord,
    // Consulta previa sin bloqueo: hay algo por marcar mientras el próximo updateMany vaya a cambiar filas.
    findFirst: async () => {
      marcadoOrden.push("chatMensaje.findFirst")
      return markReadUpdateCount > 0 ? { id: "pendiente" } : null
    },
    updateMany: async () => {
      marcadoOrden.push("chatMensaje.updateMany")
      const count = markReadUpdateCount
      markReadUpdateCount = 0
      return { count }
    },
    create: async () => {
      createCallCount += 1
      if (createShouldThrow) throw createShouldThrow
      return { id: "msg-server-1" }
    },
  }
  const pedido = {
    findFirst: async () => pedidoFindFirstResult,
    update: async (args: Record<string, unknown>) => {
      marcadoOrden.push("pedido.update")
      pedidoUpdateCalls.push(args)
      return {}
    },
  }
  const queryRaw = async (strings: TemplateStringsArray | { sql?: string }, ..._values: unknown[]) => {
    // Bloqueo del pedido del marcado de leídos (Prisma.sql); las demás sentencias son el bloqueo del núcleo.
    if (!Array.isArray(strings) && /FROM "pedidos" WHERE "id" = \? FOR UPDATE/.test((strings as { sql?: string }).sql ?? "")) {
      marcadoOrden.push("pedidos.forUpdate")
      return [{ id: "pedido-1" }]
    }
    return queryRawLockResult
  }
  const db = {
    pedido,
    chatMensaje,
    cliente: { findUnique: async () => ({ pushSubscription: null }) },
    $queryRaw: queryRaw,
    $transaction: async (fn: (tx: { chatMensaje: typeof chatMensaje; pedido: typeof pedido; $queryRaw: typeof queryRaw }) => Promise<unknown>) =>
      fn({ chatMensaje, pedido, $queryRaw: queryRaw }),
  }
  dbRef = db
  return { db }
})

// La primera llamada autoriza la solicitud; la segunda es la revalidación del POST cuando el núcleo rechaza
// (reauthResult, si se define, simula una Terminal revocada entre ambas).
let authCalls: number
let reauthResult: { ok: false; response: NextResponse } | null
let scopeCalls: number
let reauthSinScope: boolean
mock.module("@/lib/operaciones-terminal-access", () => ({
  requireOperacionesScope: async () => {
    authCalls += 1
    return authCalls > 1 && reauthResult ? reauthResult : authResult
  },
  hasTerminalScope: () => {
    scopeCalls += 1
    return scopeCalls > 1 && reauthSinScope ? false : hasScopeResult
  },
}))

mock.module("@/lib/push", () => ({
  createNotification: async () => {},
  chatMessageNotification: () => ({ title: "t", body: "b" }),
}))

// `mock.module` is process-global (not scoped per file) in bun:test — this
// route only calls `checkRateLimit`, but the shape includes `rateLimitResponse`
// too so that whichever PyR test file loads first in a combined run leaves a
// mock compatible with the operativo/pyr route, which does need it.
mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 }),
  rateLimitResponse: (result: { retryAfterMs?: number }, message?: string) =>
    NextResponse.json({ ok: false, error: message || "Demasiados intentos" }, { status: 429 }),
}))

// T7-F19-C3-D: la ruta escribe con el núcleo compartido (crearMensajeChat con autoridadTerminal). Este sustituto tiene la
// misma forma de resultado y reproduce su única transacción sobre los mocks de arriba (pedido bloqueado → create +
// chatRevision + 1; sin fila bloqueada → sin_acceso), para conservar las comprobaciones de P2-T04 sobre la ruta. El
// núcleo real (bloqueo, revalidación de la autoridad bajo el bloqueo, estados canónicos de PyR, autoría privada) se
// verifica sobre PostgreSQL en src/lib/t7-f19-c3-d-chat.integration.test.ts.
let dbRef: any
let nucleoCalls: Array<{ autoridad: { autorTipo: string; autorRef: string; remitente: string; negocioId: string | null }; pedidoId: string; texto: string; clave: string | null; limites: unknown }>
let publicados: string[]
mock.module("@/lib/adjuntos-chat/mensajes", () => ({
  crearMensajeChat: async (p: (typeof nucleoCalls)[number]) => {
    nucleoCalls.push(p)
    return dbRef.$transaction(async (tx: any) => {
      const locked = await tx.$queryRaw`SELECT "clienteId", "negocioNombre" FROM "pedidos" FOR UPDATE`
      if (locked.length === 0) return { tipo: "sin_acceso" }
      const creado = await tx.chatMensaje.create({ data: { pedidoId: p.pedidoId, remitente: p.autoridad.remitente, texto: p.texto } })
      await tx.pedido.update({ where: { id: p.pedidoId }, data: { chatRevision: { increment: 1 } } })
      return { tipo: "ok", mensajeId: creado.id, nuevo: true, pedido: { clienteId: locked[0].clienteId, negocioNombre: locked[0].negocioNombre } }
    })
  },
}))
mock.module("@/lib/adjuntos-chat/avisos", () => ({
  publicarMensajeConfirmado: async (id: string) => {
    publicados.push(id)
  },
}))

const { GET, POST } = await import("./route")

function buildGetRequest(pedidoId = "pedido-1") {
  return new NextRequest(`http://localhost/api/operaciones/pyr/mensajes/${pedidoId}`)
}
function callGet(pedidoId = "pedido-1") {
  return GET(buildGetRequest(pedidoId), { params: Promise.resolve({ pedidoId }) })
}

// Cookie de sesión de la Terminal (TERMINAL_SESSION_COOKIE_NAME de src/lib/operaciones-terminal-auth.ts, literal para no
// cargar ese módulo antes de los mocks): la autoridad del núcleo revalida su hash bajo el bloqueo.
function buildPostRequest(pedidoId = "pedido-1", body: Record<string, unknown> = { texto: "hola" }, conCookie = true) {
  return new NextRequest(`http://localhost/api/operaciones/pyr/mensajes/${pedidoId}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(conCookie ? { cookie: "deligo_operaciones_terminal=token-crudo" } : {}) },
    body: JSON.stringify(body),
  })
}
function callPost(pedidoId = "pedido-1", body?: Record<string, unknown>, conCookie = true) {
  return POST(buildPostRequest(pedidoId, body, conCookie), { params: Promise.resolve({ pedidoId }) })
}

beforeEach(() => {
  authResult = { ok: true, context: DEFAULT_CONTEXT }
  hasScopeResult = true
  pedidoFindFirstResult = { clienteNombre: "Cliente Test", estado: "recibido", metodoEntrega: "domicilio" }
  chatMensajesRecord = [
    { id: "m1", remitente: "cliente", texto: "hola", imagenUrl: null, archivoUrl: null, archivoNombre: null, archivoTipo: null, fecha: FIXED_DATE, leido: false },
  ]
  markReadUpdateCount = 1
  marcadoOrden = []
  pedidoUpdateCalls = []
  createCallCount = 0
  createShouldThrow = null
  queryRawLockResult = [{ clienteId: "cliente-1", negocioNombre: "Negocio Test" }]
  authCalls = 0
  reauthResult = null
  scopeCalls = 0
  reauthSinScope = false
  nucleoCalls = []
  publicados = []
})

describe("Operaciones PyR mensajes — P2-T04 Stage 3B chatRevision invalidation", () => {
  test("PYR-REV-01: successful create bumps Pedido.chatRevision by exactly 1, same transaction as the create", async () => {
    const res = await callPost()
    expect(res.status).toBe(200)
    expect(createCallCount).toBe(1)
    expect(pedidoUpdateCalls).toHaveLength(1)
    expect(pedidoUpdateCalls[0]).toEqual({
      where: { id: "pedido-1" },
      data: { chatRevision: { increment: 1 } },
    })
  })

  test("PYR-REV-02: a create failure inside the transaction never bumps the revision — no standalone successful create path", async () => {
    createShouldThrow = new Error("simulated DB failure")
    const res = await callPost()
    expect(res.status).toBe(500)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("PYR-REV-03: mark-read with count>0 bumps the revision exactly once", async () => {
    markReadUpdateCount = 1
    const res = await callGet()
    expect(res.status).toBe(200)
    expect(pedidoUpdateCalls).toHaveLength(1)
    expect(pedidoUpdateCalls[0]).toEqual({
      where: { id: "pedido-1" },
      data: { chatRevision: { increment: 1 } },
    })
    // F-C3-17: el pedido se bloquea antes de tocar los mensajes.
    expect(marcadoOrden).toEqual(["chatMensaje.findFirst", "pedidos.forUpdate", "chatMensaje.updateMany", "pedido.update"])
  })

  test("PYR-REV-04: mark-read with count=0 never bumps the revision", async () => {
    markReadUpdateCount = 0
    const res = await callGet()
    expect(res.status).toBe(200)
    expect(pedidoUpdateCalls).toHaveLength(0)
    // Sin nada por marcar no se bloquea el pedido.
    expect(marcadoOrden).not.toContain("pedidos.forUpdate")
  })

  test("PYR-REV-05: an authorization failure produces zero ChatMensaje mutation and zero revision bump", async () => {
    authResult = { ok: false, response: NextResponse.json({ ok: false }, { status: 403 }) }
    const resGet = await callGet()
    const resPost = await callPost()
    expect(resGet.status).toBe(403)
    expect(resPost.status).toBe(403)
    expect(createCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("PYR-REV-06: response/status contract is unchanged — no chatRevision/historyRevision leaked into either shape", async () => {
    const resGet = await callGet()
    const bodyGet = await resGet.json()
    expect(bodyGet.ok).toBe(true)
    expect(bodyGet.mensajes).toBeDefined()
    expect(bodyGet.pedido).toBeDefined()
    expect(bodyGet.capacidades).toBeDefined()
    expect(bodyGet).not.toHaveProperty("chatRevision")
    expect(bodyGet).not.toHaveProperty("historyRevision")

    const resPost = await callPost()
    const bodyPost = await resPost.json()
    expect(bodyPost).toEqual({ ok: true, mensaje: { id: "msg-server-1" } })
  })

  test("pedido inactive at lock time (409) never bumps the revision", async () => {
    queryRawLockResult = []
    const res = await callPost()
    expect(res.status).toBe(409)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })
})

describe("Operaciones PyR mensajes — T7-F19-C3-D núcleo compartido y realtime", () => {
  test("C3-D: the POST writes only through the shared core with the Terminal authority, no key, no core limits, sanitized text", async () => {
    const res = await callPost("pedido-1", { texto: "  <i>listo</i> 11 4444 5555  " })
    expect(res.status).toBe(200)
    expect(nucleoCalls).toHaveLength(1)
    const { autoridad, ...resto } = nucleoCalls[0]
    expect([autoridad.autorTipo, autoridad.autorRef, autoridad.remitente, autoridad.negocioId]).toEqual(["pyr_terminal", "terminal-1", "vendedor", "negocio-1"])
    expect(resto).toEqual({ pedidoId: "pedido-1", texto: "&lt;i&gt;listo&lt;/i&gt; [***]", clave: null, limites: null })
  })

  test("C3-D: a confirmed message is published in realtime exactly once, after the commit, with its id", async () => {
    const res = await callPost()
    expect(await res.json()).toEqual({ ok: true, mensaje: { id: "msg-server-1" } })
    expect(publicados).toEqual(["msg-server-1"])
  })

  test("C3-D: rejected by the core with the Terminal still valid → generic 409, nothing created, bumped or published", async () => {
    queryRawLockResult = []
    const res = await callPost()
    expect(res.status).toBe(409)
    expect([createCallCount, pedidoUpdateCalls.length, publicados.length]).toEqual([0, 0, 0])
  })

  test("C3-D: rejected by the core because the Terminal was revoked → its own access response, nothing published", async () => {
    queryRawLockResult = []
    reauthResult = { ok: false, response: NextResponse.json({ ok: false, error: "Terminal revocada" }, { status: 401 }) }
    const res = await callPost()
    expect(res.status).toBe(401)
    expect(publicados).toHaveLength(0)
  })

  test("C3-D: rejected by the core and the Terminal lost the reply scope → 403, nothing published", async () => {
    queryRawLockResult = []
    reauthSinScope = true
    const res = await callPost()
    expect(res.status).toBe(403)
    expect(publicados).toHaveLength(0)
  })

  test("C3-D: without the Terminal session cookie the POST answers 401 and never reaches the core", async () => {
    const res = await callPost("pedido-1", { texto: "hola" }, false)
    expect(res.status).toBe(401)
    expect(nucleoCalls).toHaveLength(0)
  })
})
