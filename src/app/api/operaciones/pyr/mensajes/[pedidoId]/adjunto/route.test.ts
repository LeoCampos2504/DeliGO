// P2-T04 Stage 3B — focal unit tests for the Operaciones PyR attachment
// route (R-MUT-06 create): must now invalidate Pedido.chatRevision
// atomically, exactly like the main Chat route already does. No real DB
// (Prisma), no real Cloudinary/network — every dependency is mocked. F-T7-01: the
// Cloudinary mock is configurable; the only local file I/O is the development
// fallback test, which writes under public/uploads/chat/pedido-ft701-dev and
// removes it afterwards.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { NextRequest, NextResponse } from "next/server"

// Forces `cloudinaryConfigured=true` inside the route so it never reaches
// its local-disk fallback path in this test process.
process.env.CLOUDINARY_CLOUD_NAME = "test-cloud"
process.env.CLOUDINARY_API_KEY = "test-key"
process.env.CLOUDINARY_API_SECRET = "test-secret"

type QueryRawLockRow = { clienteId: string | null; negocioNombre: string }

const DEFAULT_CONTEXT = {
  terminal: { id: "terminal-1", nombre: "Terminal Test" },
  negocio: { id: "negocio-1", nombre: "Negocio Test", colorPrincipal: "#000000" },
}

let authResult: { ok: true; context: typeof DEFAULT_CONTEXT } | { ok: false; response: NextResponse }
let pedidoFindFirstResult: { id: string } | null
let pedidoUpdateCalls: Array<Record<string, unknown>>
let createCallCount: number
let createShouldThrow: Error | null
let queryRawLockResult: QueryRawLockRow[]

mock.module("@/lib/db", () => {
  const chatMensaje = {
    create: async () => {
      createCallCount += 1
      if (createShouldThrow) throw createShouldThrow
      return { id: "msg-server-1" }
    },
  }
  const pedido = {
    findFirst: async () => pedidoFindFirstResult,
    update: async (args: Record<string, unknown>) => {
      pedidoUpdateCalls.push(args)
      return {}
    },
  }
  const queryRaw = async (_strings: TemplateStringsArray, ..._values: unknown[]) => queryRawLockResult
  const db = {
    pedido,
    chatMensaje,
    cliente: { findUnique: async () => ({ pushSubscription: null }) },
    $queryRaw: queryRaw,
    $transaction: async (fn: (tx: { chatMensaje: typeof chatMensaje; pedido: typeof pedido; $queryRaw: typeof queryRaw }) => Promise<unknown>) =>
      fn({ chatMensaje, pedido, $queryRaw: queryRaw }),
  }
  return { db }
})

mock.module("@/lib/operaciones-terminal-access", () => ({
  requireOperacionesScope: async () => authResult,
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

mock.module("@/lib/resource-url", () => ({
  validateChatImageUrl: (value: unknown) => ({ ok: true, value: typeof value === "string" ? value : "" }),
  validateChatPdfUrl: (value: unknown) => ({ ok: true, value: typeof value === "string" ? value : "" }),
}))

// F-T7-01: Cloudinary configurable por prueba ("ok" | "null" = la librería devuelve null | "throw").
let cloudinaryMode: "ok" | "null" | "throw" = "ok"
let cloudinaryNames: string[] = []
mock.module("@/lib/cloudinary", () => ({
  uploadImage: async (file: File) => {
    cloudinaryNames.push(file.name)
    if (cloudinaryMode === "throw") throw new Error("cloudinary caído")
    return cloudinaryMode === "null" ? null : { url: "https://res.cloudinary.test/chat/pedido-1/photo.jpg", publicId: "chat/pedido-1/photo" }
  },
  uploadFile: async (file: File) => {
    cloudinaryNames.push(file.name)
    if (cloudinaryMode === "throw") throw new Error("cloudinary caído")
    return cloudinaryMode === "null" ? null : { url: "https://res.cloudinary.test/chat/pedido-1/comprobante.pdf", publicId: "chat/pedido-1/comprobante" }
  },
}))

const { POST } = await import("./route")

// Minimal real PNG signature so `hasAllowedSignature` accepts it.
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

function buildPngFile(): File {
  return new File([PNG_SIGNATURE], "photo.png", { type: "image/png" })
}

function buildPostRequest(pedidoId = "pedido-1", file: File = buildPngFile()) {
  const formData = new FormData()
  formData.set("file", file)
  return new NextRequest(`http://localhost/api/operaciones/pyr/mensajes/${pedidoId}/adjunto`, {
    method: "POST",
    body: formData,
  })
}
function callPost(pedidoId = "pedido-1", file?: File) {
  return POST(buildPostRequest(pedidoId, file), { params: Promise.resolve({ pedidoId }) })
}

beforeEach(() => {
  cloudinaryMode = "ok"
  cloudinaryNames = []
  delete process.env.RAILWAY_ENVIRONMENT_ID
  process.env.CLOUDINARY_CLOUD_NAME = "test-cloud"
  authResult = { ok: true, context: DEFAULT_CONTEXT }
  pedidoFindFirstResult = { id: "pedido-1" }
  pedidoUpdateCalls = []
  createCallCount = 0
  createShouldThrow = null
  queryRawLockResult = [{ clienteId: "cliente-1", negocioNombre: "Negocio Test" }]
})

describe("Operaciones PyR adjunto — P2-T04 Stage 3B chatRevision invalidation", () => {
  test("PYR-REV-07: successful attachment create bumps Pedido.chatRevision by exactly 1, same transaction as the create", async () => {
    const res = await callPost()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(createCallCount).toBe(1)
    expect(pedidoUpdateCalls).toHaveLength(1)
    expect(pedidoUpdateCalls[0]).toEqual({
      where: { id: "pedido-1" },
      data: { chatRevision: { increment: 1 } },
    })
  })

  test("PYR-REV-08: a create failure inside the transaction is never reported as a successful persisted message, and never bumps the revision", async () => {
    createShouldThrow = new Error("simulated DB failure")
    const res = await callPost()
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.ok).toBe(false)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("PYR-REV-09: authorization/file restrictions unchanged — an unsupported file type is rejected before any DB mutation", async () => {
    const badFile = new File([new Uint8Array([1, 2, 3, 4])], "malware.exe", { type: "application/octet-stream" })
    const res = await callPost("pedido-1", badFile)
    expect(res.status).toBe(400)
    expect(createCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("an authorization failure produces zero ChatMensaje mutation and zero revision bump", async () => {
    authResult = { ok: false, response: NextResponse.json({ ok: false }, { status: 403 }) }
    const res = await callPost()
    expect(res.status).toBe(403)
    expect(createCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("PYR-REV-10: response contract unchanged — no chatRevision/historyRevision leaked into the response", async () => {
    const res = await callPost()
    const body = await res.json()
    expect(body).toEqual({ ok: true, mensaje: { id: "msg-server-1" } })
  })

  test("pedido inactive at lock time (409) never bumps the revision", async () => {
    queryRawLockResult = []
    const res = await callPost()
    expect(res.status).toBe(409)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })
})

// ============================================
// F-T7-01 — almacenamiento persistente de los adjuntos de PyR
// ============================================
const PDF_HEADER = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
const dirLocal = (pedidoId: string) => join(process.cwd(), "public", "uploads", "chat", pedidoId)

describe("F-T7-01 — en Railway nunca se guarda un adjunto en el disco del contenedor", () => {
  afterEach(() => {
    delete process.env.RAILWAY_ENVIRONMENT_ID
  })

  test("Cloudinary devuelve null → 503 explícito, ningún mensaje, ninguna revisión, ningún archivo local", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    cloudinaryMode = "null"
    const res = await callPost("pedido-ft701-null")
    const body = await res.json()
    expect(res.status).toBe(503)
    expect(body).toEqual({ ok: false, error: "No se pudo guardar el archivo: el almacenamiento de archivos no está disponible. Probá de nuevo en unos minutos." })
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect(createCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
    expect(existsSync(dirLocal("pedido-ft701-null"))).toBe(false)
  })

  test("Cloudinary falla con un error → 503, sin mensaje ni archivo local", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    cloudinaryMode = "throw"
    const res = await callPost("pedido-ft701-throw")
    expect(res.status).toBe(503)
    expect(createCallCount).toBe(0)
    expect(existsSync(dirLocal("pedido-ft701-throw"))).toBe(false)
  })

  test("Cloudinary sin configurar → 503 (sin llamar a la librería), sin mensaje ni archivo local", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    delete process.env.CLOUDINARY_CLOUD_NAME
    const res = await callPost("pedido-ft701-sincfg")
    expect(res.status).toBe(503)
    expect(cloudinaryNames).toHaveLength(0)
    expect(createCallCount).toBe(0)
    expect(existsSync(dirLocal("pedido-ft701-sincfg"))).toBe(false)
  })

  test("PDF en Railway con Cloudinary disponible → se guarda en la nube y se registra UN mensaje", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    const res = await callPost("pedido-1", new File([PDF_HEADER], "comprobante.pdf", { type: "application/pdf" }))
    expect(res.status).toBe(200)
    expect(cloudinaryNames).toEqual(["comprobante.pdf"])
    expect(createCallCount).toBe(1)
    expect(pedidoUpdateCalls).toHaveLength(1)
  })

  test("reintento tras un fallo: el fallo no deja mensaje; el reintento exitoso registra exactamente uno", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    cloudinaryMode = "null"
    expect((await callPost()).status).toBe(503)
    expect(createCallCount).toBe(0)
    cloudinaryMode = "ok"
    expect((await callPost()).status).toBe(200)
    expect(createCallCount).toBe(1)
    expect(pedidoUpdateCalls).toHaveLength(1)
  })

  test("archivo válido sin extensión en el nombre → sube con la extensión de su tipo (antes caía al disco local)", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    const res = await callPost("pedido-1", new File([PNG_SIGNATURE], "captura", { type: "image/png" }))
    expect(res.status).toBe(200)
    expect(cloudinaryNames).toEqual(["captura.png"])
  })
})

describe("F-T7-01 — controles de archivo y de acceso sin cambios", () => {
  test("más grande que el máximo → 413 antes de subir nada", async () => {
    const grande = new File([PNG_SIGNATURE, new Uint8Array(10 * 1024 * 1024)], "grande.png", { type: "image/png" })
    const res = await callPost("pedido-1", grande)
    expect(res.status).toBe(413)
    expect(cloudinaryNames).toHaveLength(0)
    expect(createCallCount).toBe(0)
  })

  test("contenido que no coincide con el tipo declarado → 400 antes de subir nada", async () => {
    const falso = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], "falso.pdf", { type: "application/pdf" })
    const res = await callPost("pedido-1", falso)
    expect(res.status).toBe(400)
    expect(cloudinaryNames).toHaveLength(0)
  })

  test("pedido ajeno o inactivo → 409 antes de subir nada", async () => {
    pedidoFindFirstResult = null
    const res = await callPost()
    expect(res.status).toBe(409)
    expect(cloudinaryNames).toHaveLength(0)
    expect(createCallCount).toBe(0)
  })
})

describe("F-T7-01 — el respaldo local sigue disponible sólo en desarrollo", () => {
  const id = "pedido-ft701-dev"
  afterEach(() => {
    rmSync(dirLocal(id), { recursive: true, force: true })
  })

  test("sin Railway y con Cloudinary caído → se guarda en /uploads/chat/<pedido> y se registra el mensaje", async () => {
    cloudinaryMode = "null"
    const res = await callPost(id)
    expect(res.status).toBe(200)
    expect(createCallCount).toBe(1)
    expect(readdirSync(dirLocal(id))).toHaveLength(1)
  })
})
