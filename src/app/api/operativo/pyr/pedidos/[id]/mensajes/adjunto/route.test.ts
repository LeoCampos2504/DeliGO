// F-T7-01 (paridad) — adjuntos del chat PyR desde la cuenta operativa personal.
// Pruebas focales de POST /api/operativo/pyr/pedidos/[id]/mensajes/adjunto: autoridad personal (sesión, empleado,
// área PyR, negocio), alcance del pedido, revalidación tras la subida, validación del archivo, almacenamiento
// persistente (sin disco local en Railway), atomicidad con chatRevision y separación de las autoridades de Terminal y
// dueño. Sin base real ni red: todo mockeado (Cloudinary configurable).
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { NextRequest, NextResponse } from "next/server"

process.env.CLOUDINARY_CLOUD_NAME = "test-cloud"
process.env.CLOUDINARY_API_KEY = "test-key"
process.env.CLOUDINARY_API_SECRET = "test-secret"

type Auth =
  | { ok: true; negocio: { id: string }; cuenta: { id: string }; empleado: { id: string } }
  | { ok: false; status: number; state: string; clearSession?: boolean }

const OK_AUTH: Auth = { ok: true, negocio: { id: "negocio-1" }, cuenta: { id: "cuenta-1" }, empleado: { id: "empleado-1" } }

let authSequence: Auth[]
let authCalls: number
let pedidoFindFirstResult: { id: string } | null
let pedidoFindFirstWhere: Record<string, unknown> | null
let queryRawLockResult: Array<{ clienteId: string | null; negocioNombre: string }>
let createCalls: Array<Record<string, unknown>>
let pedidoUpdateCalls: Array<Record<string, unknown>>
let rateLimitKeys: string[]
let cloudinaryMode: "ok" | "null" | "throw"
let cloudinaryNames: string[]
let notifications: number

mock.module("@/lib/db", () => {
  const chatMensaje = {
    create: async (args: Record<string, unknown>) => {
      createCalls.push(args)
      return { id: "msg-personal-1" }
    },
  }
  const pedido = {
    findFirst: async (args: { where: Record<string, unknown> }) => {
      pedidoFindFirstWhere = args.where
      return pedidoFindFirstResult
    },
    update: async (args: Record<string, unknown>) => {
      pedidoUpdateCalls.push(args)
      return {}
    },
  }
  const queryRaw = async () => queryRawLockResult
  return {
    db: {
      pedido,
      chatMensaje,
      cliente: { findUnique: async () => ({ pushSubscription: null }) },
      $queryRaw: queryRaw,
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ chatMensaje, pedido, $queryRaw: queryRaw }),
    },
  }
})

mock.module("@/lib/operativo-mozo", () => ({
  resolveOperativoAreaForSlug: async () => {
    const r = authSequence[Math.min(authCalls, authSequence.length - 1)]
    authCalls += 1
    return r
  },
  noStore: (response: NextResponse) => {
    response.headers.set("Cache-Control", "private, no-store")
    return response
  },
}))

mock.module("@/lib/push", () => ({
  createNotification: async () => {
    notifications += 1
  },
  chatMessageNotification: () => ({ title: "t", body: "b" }),
}))

mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: (_tipo: string, key: string) => {
    rateLimitKeys.push(key)
    return { allowed: true, remaining: 10, resetAt: Date.now() + 1000 }
  },
  rateLimitResponse: (_r: unknown, message?: string) => NextResponse.json({ ok: false, error: message || "Demasiados intentos" }, { status: 429 }),
}))

mock.module("@/lib/resource-url", () => ({
  validateChatImageUrl: (value: unknown) => ({ ok: true, value: typeof value === "string" ? value : "" }),
  validateChatPdfUrl: (value: unknown) => ({ ok: true, value: typeof value === "string" ? value : "" }),
}))

mock.module("@/lib/cloudinary", () => ({
  uploadImage: async (file: File) => {
    cloudinaryNames.push(file.name)
    if (cloudinaryMode === "throw") throw new Error("cloudinary caído")
    return cloudinaryMode === "null" ? null : { url: "https://res.cloudinary.test/chat/pedido-1/foto.png", publicId: "chat/pedido-1/foto" }
  },
  uploadFile: async (file: File) => {
    cloudinaryNames.push(file.name)
    if (cloudinaryMode === "throw") throw new Error("cloudinary caído")
    return cloudinaryMode === "null" ? null : { url: "https://res.cloudinary.test/chat/pedido-1/comprobante.pdf", publicId: "chat/pedido-1/comprobante" }
  },
}))

const { POST } = await import("./route")

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])
const png = (name = "foto.png") => new File([PNG], name, { type: "image/png" })
const pdf = (name = "comprobante.pdf") => new File([PDF], name, { type: "application/pdf" })

function post(file: File | null, opts: { pedidoId?: string; slug?: string | null } = {}) {
  const pedidoId = opts.pedidoId ?? "pedido-1"
  const fd = new FormData()
  if (file) fd.set("file", file)
  const slug = opts.slug === undefined ? "negocio-slug" : opts.slug
  const url = `http://localhost/api/operativo/pyr/pedidos/${pedidoId}/mensajes/adjunto${slug === null ? "" : `?slug=${slug}`}`
  return POST(new NextRequest(url, { method: "POST", body: fd }), { params: Promise.resolve({ id: pedidoId }) })
}

const dirLocal = (pedidoId: string) => join(process.cwd(), "public", "uploads", "chat", pedidoId)

beforeEach(() => {
  authSequence = [OK_AUTH]
  authCalls = 0
  pedidoFindFirstResult = { id: "pedido-1" }
  pedidoFindFirstWhere = null
  queryRawLockResult = [{ clienteId: "cliente-1", negocioNombre: "Negocio Test" }]
  createCalls = []
  pedidoUpdateCalls = []
  rateLimitKeys = []
  cloudinaryMode = "ok"
  cloudinaryNames = []
  notifications = 0
  process.env.CLOUDINARY_CLOUD_NAME = "test-cloud"
  delete process.env.RAILWAY_ENVIRONMENT_ID
})

afterEach(() => {
  delete process.env.RAILWAY_ENVIRONMENT_ID
})

describe("F-T7-01 paridad — envío exitoso desde la cuenta personal PyR", () => {
  test("imagen: un mensaje «vendedor» con la imagen, chatRevision +1, aviso al cliente, sin URL en la respuesta", async () => {
    const res = await post(png())
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toEqual({ ok: true, mensaje: { id: "msg-personal-1" } })
    expect(JSON.stringify(body)).not.toContain("cloudinary")
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect(createCalls).toHaveLength(1)
    const data = createCalls[0].data as Record<string, unknown>
    expect(data.remitente).toBe("vendedor")
    expect(data.imagenUrl).toBe("https://res.cloudinary.test/chat/pedido-1/foto.png")
    expect(data.archivoUrl).toBeNull()
    expect(pedidoUpdateCalls).toEqual([{ where: { id: "pedido-1" }, data: { chatRevision: { increment: 1 } } }])
    expect(notifications).toBe(1)
    expect(rateLimitKeys).toEqual(["cuenta-1:pedido-1"])
  })

  test("PDF: guardado como comprobante", async () => {
    const res = await post(pdf())
    expect(res.status).toBe(200)
    const data = createCalls[0].data as Record<string, unknown>
    expect(data.archivoUrl).toBe("https://res.cloudinary.test/chat/pedido-1/comprobante.pdf")
    expect(data.archivoTipo).toBe("application/pdf")
    expect(data.imagenUrl).toBeNull()
  })

  test("el alcance del pedido es el del negocio del contexto seguro, no-mesa y activo", async () => {
    await post(png())
    expect(pedidoFindFirstWhere).toMatchObject({ id: "pedido-1", negocioId: "negocio-1", metodoEntrega: { not: "mesa" } })
  })
})

describe("F-T7-01 paridad — autoridad personal", () => {
  test("sin sesión → 401 sin subir nada", async () => {
    authSequence = [{ ok: false, status: 401, state: "sin_sesion" }]
    const res = await post(png())
    expect(res.status).toBe(401)
    expect((await res.json()).estado).toBe("sin_sesion")
    expect(cloudinaryNames).toHaveLength(0)
    expect(createCalls).toHaveLength(0)
  })

  test("empleado desactivado o sin área PyR → 403 sin subir nada", async () => {
    for (const state of ["area_no_habilitada", "acceso_no_disponible"]) {
      authSequence = [{ ok: false, status: 403, state }]
      authCalls = 0
      const res = await post(png())
      expect(res.status).toBe(403)
      expect((await res.json()).estado).toBe(state)
    }
    expect(cloudinaryNames).toHaveLength(0)
    expect(createCalls).toHaveLength(0)
  })

  test("sin slug → 400", async () => {
    const res = await post(png(), { slug: null })
    expect(res.status).toBe(400)
    expect(authCalls).toBe(0)
  })

  test("pedido ajeno, cerrado o de mesa → 404 genérico antes de subir", async () => {
    pedidoFindFirstResult = null
    const res = await post(png())
    expect(res.status).toBe(404)
    expect(cloudinaryNames).toHaveLength(0)
    expect(createCalls).toHaveLength(0)
  })

  test("el pedido deja de estar activo durante la subida → 404 y ningún mensaje ni revisión", async () => {
    queryRawLockResult = []
    const res = await post(png())
    expect(res.status).toBe(404)
    expect(createCalls).toHaveLength(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("permiso revocado durante la subida → la revalidación lo rechaza y no se crea ningún mensaje", async () => {
    authSequence = [OK_AUTH, { ok: false, status: 403, state: "area_no_habilitada" }]
    const res = await post(png())
    expect(res.status).toBe(403)
    expect(authCalls).toBe(2)
    expect(cloudinaryNames).toHaveLength(1)
    expect(createCalls).toHaveLength(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("sesión perdida durante la subida → 401 y ningún mensaje", async () => {
    authSequence = [OK_AUTH, { ok: false, status: 401, state: "sin_sesion", clearSession: true }]
    const res = await post(png())
    expect(res.status).toBe(401)
    expect(createCalls).toHaveLength(0)
  })

  test("la revalidación resuelve otro negocio u otro empleado → 404 y ningún mensaje", async () => {
    authSequence = [OK_AUTH, { ok: true, negocio: { id: "negocio-2" }, cuenta: { id: "cuenta-1" }, empleado: { id: "empleado-1" } }]
    expect((await post(png())).status).toBe(404)
    authSequence = [OK_AUTH, { ok: true, negocio: { id: "negocio-1" }, cuenta: { id: "cuenta-1" }, empleado: { id: "empleado-2" } }]
    authCalls = 0
    expect((await post(png())).status).toBe(404)
    expect(createCalls).toHaveLength(0)
  })
})

describe("F-T7-01 paridad — validación del archivo", () => {
  test("sin archivo → 400", async () => {
    expect((await post(null)).status).toBe(400)
  })

  test("tipo no permitido → 400; contenido que no coincide con el tipo → 400; ninguno sube", async () => {
    const exe = new File([new Uint8Array([1, 2, 3, 4])], "x.exe", { type: "application/octet-stream" })
    expect((await post(exe)).status).toBe(400)
    const falso = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], "falso.pdf", { type: "application/pdf" })
    expect((await post(falso)).status).toBe(400)
    expect(cloudinaryNames).toHaveLength(0)
  })

  test("imagen > 10 MB y PDF > 5 MB → 413 antes de subir", async () => {
    const imagen = new File([PNG, new Uint8Array(10 * 1024 * 1024)], "grande.png", { type: "image/png" })
    expect((await post(imagen)).status).toBe(413)
    const documento = new File([PDF, new Uint8Array(5 * 1024 * 1024)], "grande.pdf", { type: "application/pdf" })
    expect((await post(documento)).status).toBe(413)
    expect(cloudinaryNames).toHaveLength(0)
    expect(createCalls).toHaveLength(0)
  })
})

describe("F-T7-01 paridad — almacenamiento persistente", () => {
  test("Railway + Cloudinary caído → 503 explícito, sin mensaje ni archivo local", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    cloudinaryMode = "throw"
    const res = await post(png(), { pedidoId: "pedido-personal-throw" })
    expect(res.status).toBe(503)
    expect((await res.json()).error).toContain("almacenamiento de archivos no está disponible")
    expect(createCalls).toHaveLength(0)
    expect(existsSync(dirLocal("pedido-personal-throw"))).toBe(false)
  })

  test("Railway + Cloudinary devuelve null o no está configurado → 503, sin archivo local", async () => {
    process.env.RAILWAY_ENVIRONMENT_ID = "env-test"
    cloudinaryMode = "null"
    expect((await post(pdf(), { pedidoId: "pedido-personal-null" })).status).toBe(503)
    delete process.env.CLOUDINARY_CLOUD_NAME
    expect((await post(png(), { pedidoId: "pedido-personal-sincfg" })).status).toBe(503)
    expect(createCalls).toHaveLength(0)
    expect(existsSync(dirLocal("pedido-personal-null"))).toBe(false)
    expect(existsSync(dirLocal("pedido-personal-sincfg"))).toBe(false)
  })
})

describe("F-T7-01 paridad — autoridades separadas (personal, Terminal, dueño)", () => {
  // Sólo el código: los comentarios nombran a propósito las autoridades de cada ruta.
  const fuente = (rel: string) =>
    readFileSync(resolve(process.cwd(), rel), "utf8")
      .split(/\r?\n/)
      .filter((linea) => !linea.trim().startsWith("//") && !linea.trim().startsWith("*") && !linea.trim().startsWith("/*"))
      .join("\n")

  test("la ruta personal sólo usa la autoridad personal: nada de Terminal ni de la sesión del dueño", () => {
    const src = fuente("src/app/api/operativo/pyr/pedidos/[id]/mensajes/adjunto/route.ts")
    expect(src).toContain('resolveOperativoAreaForSlug(req, slug, "pyr")')
    expect(src).not.toContain("requireOperacionesScope")
    expect(src).not.toContain("operaciones-terminal-access")
    expect(src).not.toContain("validateSession(")
    expect(src).not.toContain("deligo_session")
    expect(src).not.toContain("/api/operaciones/")
  })

  test("la ruta de la Terminal sigue sólo con su autoridad", () => {
    const src = fuente("src/app/api/operaciones/pyr/mensajes/[pedidoId]/adjunto/route.ts")
    expect(src).toContain('requireOperacionesScope(req, "pyr.mensajes.responder")')
    expect(src).not.toContain("resolveOperativoAreaForSlug")
    expect(src).not.toContain("validateSession(")
  })

  test("la lógica compartida no autoriza: no lee sesiones ni cookies", () => {
    const src = fuente("src/lib/pyr-adjunto.ts")
    for (const prohibido of ["requireOperacionesScope", "resolveOperativoAreaForSlug", "validateSession", "cookies", "NextRequest"]) {
      expect(src).not.toContain(prohibido)
    }
  })

  test("la pantalla personal usa su propia ruta, nunca la de la Terminal", () => {
    const src = fuente("src/app/operaciones/mi-panel/[slug]/pyr/pedidos/[id]/mensajes/page.tsx")
    expect(src).toContain("/mensajes/adjunto?${query.toString()}")
    expect(src).not.toContain("/api/operaciones/pyr/mensajes")
    expect(src).toContain('accept="image/png,image/jpeg,image/webp,application/pdf"')
  })
})
