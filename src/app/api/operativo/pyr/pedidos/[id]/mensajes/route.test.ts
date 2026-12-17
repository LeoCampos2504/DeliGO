// P2-T04 Stage 3B — focal unit tests for the Operativo (personal PyR)
// mensajes route (R-MUT-06 create, R-MUT-07 mark-read): both must now
// invalidate Pedido.chatRevision atomically, exactly like the main Chat
// route already does. No real DB (Prisma), no network — every dependency
// is mocked.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest, NextResponse } from "next/server"

type QueryRawLockRow = { clienteId: string | null; negocioNombre: string }

let authResult:
  | { ok: true; negocio: { id: string }; cuenta: { id: string }; empleado: { id: string } }
  | { ok: false; status: number; state: string; clearSession?: boolean }
let pedidoFindFirstResult: { id: string; estado: string; metodoEntrega: string; clienteNombre: string } | null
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
// (reauthResult, si se define, simula una sesión perdida o un área retirada entre ambas).
let authCalls: number
let reauthResult: { ok: false; status: number; state: string; clearSession?: boolean } | null
mock.module("@/lib/operativo-mozo", () => ({
  resolveOperativoAreaForSlug: async () => {
    authCalls += 1
    return authCalls > 1 && reauthResult ? reauthResult : authResult
  },
  noStore: (response: NextResponse) => response,
}))

// `@/lib/auth` is intentionally NOT mocked here: the route only reads the
// static `OPERATIONAL_SESSION_COOKIE_NAME` string constant from it (used
// solely for `response.cookies.delete(...)` on an auth-denied response) —
// letting it resolve to the real module avoids clobbering `@/lib/auth`'s
// other exports for any OTHER test file mocking it differently when run
// in the same bun:test process (mock.module is process-global, not scoped
// per file).

mock.module("@/lib/push", () => ({
  createNotification: async () => {},
  chatMessageNotification: () => ({ title: "t", body: "b" }),
}))

mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 }),
  rateLimitResponse: (result: { retryAfterMs?: number }, message?: string) =>
    NextResponse.json({ ok: false, error: message || "Demasiados intentos" }, { status: 429 }),
}))

mock.module("@/lib/log-safe-error", () => ({
  safeErrorForLog: (e: unknown) => e,
}))

// T7-F19-C3-D: la ruta escribe con el núcleo compartido (crearMensajeChat con autoridadPersonal). Este sustituto tiene
// la misma forma de resultado y reproduce su única transacción sobre los mocks de arriba (pedido bloqueado → create +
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

function buildGetRequest(pedidoId = "pedido-1", slug = "negocio-slug") {
  return new NextRequest(`http://localhost/api/operativo/pyr/pedidos/${pedidoId}/mensajes?slug=${slug}`)
}
function callGet(pedidoId = "pedido-1", slug?: string) {
  return GET(buildGetRequest(pedidoId, slug), { params: Promise.resolve({ id: pedidoId }) })
}

// Cookie de la sesión operativa personal (OPERATIONAL_SESSION_COOKIE_NAME de src/lib/auth.ts): la autoridad del núcleo
// revalida esa sesión bajo el bloqueo.
function buildPostRequest(pedidoId = "pedido-1", body: Record<string, unknown> = { mensaje: "hola" }, slug = "negocio-slug", conCookie = true) {
  return new NextRequest(`http://localhost/api/operativo/pyr/pedidos/${pedidoId}/mensajes?slug=${slug}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(conCookie ? { cookie: "deligo_operativo_session=token-operativo" } : {}) },
    body: JSON.stringify(body),
  })
}
function callPost(pedidoId = "pedido-1", body?: Record<string, unknown>, conCookie = true) {
  return POST(buildPostRequest(pedidoId, body, "negocio-slug", conCookie), { params: Promise.resolve({ id: pedidoId }) })
}

beforeEach(() => {
  authResult = { ok: true, negocio: { id: "negocio-1" }, cuenta: { id: "cuenta-1" }, empleado: { id: "empleado-1" } }
  authCalls = 0
  reauthResult = null
  nucleoCalls = []
  publicados = []
  pedidoFindFirstResult = { id: "pedido-1", estado: "recibido", metodoEntrega: "domicilio", clienteNombre: "Cliente Test" }
  chatMensajesRecord = [
    { id: "m1", remitente: "cliente", texto: "hola", imagenUrl: null, archivoUrl: null, archivoNombre: null, archivoTipo: null, fecha: FIXED_DATE, leido: false },
  ]
  markReadUpdateCount = 1
  marcadoOrden = []
  pedidoUpdateCalls = []
  createCallCount = 0
  createShouldThrow = null
  queryRawLockResult = [{ clienteId: "cliente-1", negocioNombre: "Negocio Test" }]
})

describe("Operativo PyR mensajes — P2-T04 Stage 3B chatRevision invalidation", () => {
  test("PYR-REV-11: successful create bumps Pedido.chatRevision by exactly 1, same transaction as the create", async () => {
    const res = await callPost()
    expect(res.status).toBe(200)
    expect(createCallCount).toBe(1)
    expect(pedidoUpdateCalls).toHaveLength(1)
    expect(pedidoUpdateCalls[0]).toEqual({
      where: { id: "pedido-1" },
      data: { chatRevision: { increment: 1 } },
    })
  })

  test("a create failure inside the transaction never bumps the revision", async () => {
    createShouldThrow = new Error("simulated DB failure")
    const res = await callPost()
    expect(res.status).toBe(500)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("PYR-REV-12: mark-read with count>0 bumps the revision exactly once", async () => {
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

  test("PYR-REV-13: mark-read with count=0 never bumps the revision", async () => {
    markReadUpdateCount = 0
    const res = await callGet()
    expect(res.status).toBe(200)
    expect(pedidoUpdateCalls).toHaveLength(0)
    // Sin nada por marcar no se bloquea el pedido.
    expect(marcadoOrden).not.toContain("pedidos.forUpdate")
  })

  test("PYR-REV-14: authorization/areaOperativa failure produces zero ChatMensaje mutation and zero revision bump", async () => {
    authResult = { ok: false, status: 403, state: "area_no_habilitada" }
    const resGet = await callGet()
    const resPost = await callPost()
    expect(resGet.status).toBe(403)
    expect(resPost.status).toBe(403)
    expect(createCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("PYR-REV-15: response/status contract is unchanged — no chatRevision/historyRevision leaked into either shape", async () => {
    const resGet = await callGet()
    const bodyGet = await resGet.json()
    expect(bodyGet.ok).toBe(true)
    expect(bodyGet.pedido).toBeDefined()
    expect(bodyGet.mensajes).toBeDefined()
    expect(bodyGet).not.toHaveProperty("chatRevision")
    expect(bodyGet).not.toHaveProperty("historyRevision")

    const resPost = await callPost()
    const bodyPost = await resPost.json()
    expect(bodyPost).toEqual({ ok: true, mensaje: { id: "msg-server-1" } })
  })

  test("pedido inactive at lock time (404) never bumps the revision", async () => {
    queryRawLockResult = []
    const res = await callPost()
    expect(res.status).toBe(404)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })
})

describe("Operativo PyR mensajes — T7-F19-C3-D núcleo compartido y realtime", () => {
  test("C3-D: the POST writes only through the shared core with the personal authority, no key, no core limits, sanitized text", async () => {
    const res = await callPost("pedido-1", { mensaje: "  <i>listo</i> 11 4444 5555  " })
    expect(res.status).toBe(200)
    expect(nucleoCalls).toHaveLength(1)
    const { autoridad, ...resto } = nucleoCalls[0]
    expect([autoridad.autorTipo, autoridad.autorRef, autoridad.remitente, autoridad.negocioId]).toEqual(["pyr_personal", "cuenta-1", "vendedor", "negocio-1"])
    expect(resto).toEqual({ pedidoId: "pedido-1", texto: "&lt;i&gt;listo&lt;/i&gt; [***]", clave: null, limites: null })
  })

  test("C3-D: a confirmed message is published in realtime exactly once, after the commit, with its id", async () => {
    const res = await callPost()
    expect(await res.json()).toEqual({ ok: true, mensaje: { id: "msg-server-1" } })
    expect(publicados).toEqual(["msg-server-1"])
  })

  test("C3-D: rejected by the core with the personal authority still valid → generic 404, nothing created, bumped or published", async () => {
    queryRawLockResult = []
    const res = await callPost()
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ ok: false, error: "Pedido no disponible" })
    expect([createCallCount, pedidoUpdateCalls.length, publicados.length]).toEqual([0, 0, 0])
  })

  test("C3-D: rejected by the core because the area was withdrawn → its 403 with state, nothing published", async () => {
    queryRawLockResult = []
    reauthResult = { ok: false, status: 403, state: "area_no_habilitada" }
    const res = await callPost()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ ok: false, estado: "area_no_habilitada", error: "Acceso no disponible" })
    expect(publicados).toHaveLength(0)
  })

  test("C3-D: without the operational session cookie the POST answers 401 and never reaches the core", async () => {
    const res = await callPost("pedido-1", { mensaje: "hola" }, false)
    expect(res.status).toBe(401)
    expect(nucleoCalls).toHaveLength(0)
  })
})
