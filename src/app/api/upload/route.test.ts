// ============================================
// T7-F3 — POST /api/upload permissions (unchanged handler, now reachable by
// the owner under coexisting sessions via ?actorFamily=negocio in the proxy)
// ============================================
// The handler stays the authority: a business image needs a real "negocio"
// session, the folder comes from THAT session's business (never from the
// request), and the file type/signature checks still apply. T7-F19-C3-A0: the
// chat category is retired (410); chat attachments go to the private authority.
import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest, NextResponse } from "next/server"

const SESSIONS: Record<string, { userId: string; userType: string }> = {
  "tok-negocio": { userId: "neg-1", userType: "negocio" },
  "tok-cliente": { userId: "cli-1", userType: "cliente" },
  "tok-repartidor": { userId: "rep-1", userType: "repartidor" },
  "tok-operativa": { userId: "op-1", userType: "cuenta_operativa" },
}
mock.module("@/lib/auth", () => ({
  validateSession: async (token: string) => SESSIONS[token] ?? null,
}))
mock.module("@/lib/db", () => ({
  db: {
    negocio: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "neg-1" ? { slug: "tienda-propia" } : null) },
    pedido: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === "ped-1" ? { clienteId: "cli-1", negocioId: "neg-1", metodoEntrega: "delivery" } : null,
    },
  },
}))
mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 }),
  getClientIp: () => "127.0.0.1",
  rateLimitResponse: (_r: unknown, message?: string) => NextResponse.json({ error: message || "Demasiados intentos" }, { status: 429 }),
}))
const uploads: string[] = []
let cloudinaryFalla = false
mock.module("@/lib/cloudinary", () => ({
  uploadImage: async (_file: File, folder: string) => {
    if (cloudinaryFalla) return null
    uploads.push(folder)
    return { url: `https://res.cloudinary.com/demo/image/upload/v1/${folder}/foto.png`, publicId: `${folder}/foto` }
  },
  uploadFile: async () => null,
}))

const env = { ...process.env }
process.env.CLOUDINARY_CLOUD_NAME = "demo"
process.env.CLOUDINARY_API_KEY = "test-key"
process.env.CLOUDINARY_API_SECRET = "test-secret"
afterAll(() => {
  process.env.CLOUDINARY_CLOUD_NAME = env.CLOUDINARY_CLOUD_NAME
  process.env.CLOUDINARY_API_KEY = env.CLOUDINARY_API_KEY
  process.env.CLOUDINARY_API_SECRET = env.CLOUDINARY_API_SECRET
})

const { POST } = await import("./route")

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])

// Uint8Array<ArrayBuffer> (not ArrayBufferLike) is a valid BlobPart for File.
function upload(token: string | null, fields: Record<string, string>, bytes: Uint8Array<ArrayBuffer> = PNG, type = "image/png", name = "foto.png") {
  const form = new FormData()
  form.set("file", new File([bytes], name, { type }))
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  return new NextRequest("http://localhost/api/upload?actorFamily=negocio", {
    method: "POST",
    body: form,
    headers: token ? { cookie: `deligo_session=${token}` } : {},
  })
}

beforeEach(() => {
  uploads.length = 0
})

describe("T7-F3 — /api/upload keeps its own authority", () => {
  test("owner with a valid session uploads a product image to Cloudinary under ITS business folder (requested slug ignored)", async () => {
    const res = await POST(upload("tok-negocio", { category: "productos", type: "image", slug: "otro-negocio" }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.url).toStartWith("https://res.cloudinary.com/")
    expect(uploads).toEqual(["productos/tienda-propia"])
  })

  test("no session cookie or an unknown session → 401, nothing uploaded", async () => {
    expect((await POST(upload(null, { category: "productos", type: "image" }))).status).toBe(401)
    expect((await POST(upload("tok-desconocido", { category: "productos", type: "image" }))).status).toBe(401)
    expect(uploads).toEqual([])
  })

  test("actors without permission (cliente, repartidor, cuenta operativa) → 403 for business images", async () => {
    for (const token of ["tok-cliente", "tok-repartidor", "tok-operativa"]) {
      expect((await POST(upload(token, { category: "productos", type: "image" }))).status).toBe(403)
    }
    expect(uploads).toEqual([])
  })

  test("file checks still apply: wrong signature → 400, non-image type → 400", async () => {
    const fake = new Uint8Array(16).fill(0x41)
    expect((await POST(upload("tok-negocio", { category: "productos", type: "image" }, fake))).status).toBe(400)
    expect((await POST(upload("tok-negocio", { category: "productos", type: "image" }, PNG, "image/gif", "foto.gif"))).status).toBe(400)
    expect(uploads).toEqual([])
  })

  test("T7-F4: in Railway a Cloudinary failure is a visible 503, never a non-persistent local success", async () => {
    cloudinaryFalla = true
    process.env.RAILWAY_ENVIRONMENT_ID = "testing"
    try {
      const res = await POST(upload("tok-negocio", { category: "productos", type: "image" }))
      expect(res.status).toBe(503)
      const body = await res.json()
      expect(body.url).toBeUndefined()
      expect(body.error).toContain("almacenamiento")
    } finally {
      cloudinaryFalla = false
      delete process.env.RAILWAY_ENVIRONMENT_ID
    }
    expect(uploads).toEqual([])
  })

  test("T7-F19-C3-A0: the chat category is retired — any session gets 410 ADJUNTO_CHAT_ACTUALIZAR_APP and nothing is stored", async () => {
    for (const [token, type, slug] of [
      ["tok-cliente", "image", "ped-1"],
      ["tok-cliente", "file", "ped-1"],
      ["tok-cliente", "image", "ped-x"],
      ["tok-negocio", "image", "ped-1"],
      ["tok-repartidor", "image", "ped-1"],
    ] as const) {
      const res = await POST(upload(token, { category: "chat", type, slug }))
      const body = await res.json()
      expect([token, res.status, body.code, body.url]).toEqual([token, 410, "ADJUNTO_CHAT_ACTUALIZAR_APP", undefined])
    }
    expect(uploads).toEqual([])
  })

  test("T7-F19-C3-A0: retiring chat does not change the business categories nor the session check", async () => {
    expect((await POST(upload(null, { category: "chat", type: "image", slug: "ped-1" }))).status).toBe(401)
    const res = await POST(upload("tok-negocio", { category: "logos", type: "image" }))
    expect(res.status).toBe(200)
    expect(uploads).toEqual(["logos/tienda-propia"])
  })
})
