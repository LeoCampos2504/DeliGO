// F-T7-01 (paridad) / T7-F19-C3-A1 — adjuntos del chat PyR desde la cuenta operativa personal.
// Pruebas focales de POST /api/operativo/pyr/pedidos/[id]/mensajes/adjunto: autoridad personal (sesión, empleado,
// área PyR, negocio), alcance del pedido, revocación durante la subida, propagación de los fallos de la subida
// privada y separación de las autoridades de Terminal y dueño. Desde T7-F19-C3-A1 el adjunto es privado: la
// atomicidad (mensaje + chatRevision + vínculo), la revalidación transaccional (incluido el cambio de área), la
// idempotencia y la validación real del archivo están probadas contra PostgreSQL y el procesador reales en
// src/lib/adjuntos-chat/subida.integration.test.ts. Acá, sin base ni red: todo mockeado.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { NextRequest, NextResponse } from "next/server"

type Auth =
  | { ok: true; negocio: { id: string }; cuenta: { id: string }; empleado: { id: string } }
  | { ok: false; status: number; state: string; clearSession?: boolean }

type Resultado =
  | { ok: true; mensajeId: string; nuevo: boolean; texto: string; tipo: "imagen" | "pdf" | null }
  | { ok: false; status: number; codigo: string; error: string; reintentarEn?: number }

const OK_AUTH: Auth = { ok: true, negocio: { id: "negocio-1" }, cuenta: { id: "cuenta-1" }, empleado: { id: "empleado-1" } }

let authSequence: Auth[]
let authCalls: number
let pedidoFindFirstResult: { id: string } | null
let pedidoFindFirstWhere: Record<string, unknown> | null
let rateLimitKeys: string[]
let notifications: number
let publicados: string[]
let subidaResultado: Resultado
let subidaLlamadas: Array<{ pedidoId: string; autoridad: unknown }>
let autoridadArgs: Array<Record<string, unknown>>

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

function post(opts: { pedidoId?: string; slug?: string | null; cookie?: string | null } = {}) {
  const pedidoId = opts.pedidoId ?? "pedido-1"
  const fd = new FormData()
  fd.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff])], "foto.jpg"))
  const slug = opts.slug === undefined ? "negocio-slug" : opts.slug
  const cookie = opts.cookie === undefined ? "token-personal" : opts.cookie
  const headers: Record<string, string> = { "idempotency-key": "6f1c3a0e-6a4b-4c1e-9d2f-2b9e8c7a1d00" }
  if (cookie) headers.cookie = `deligo_operativo_session=${cookie}`
  const url = `http://localhost/api/operativo/pyr/pedidos/${pedidoId}/mensajes/adjunto${slug === null ? "" : `?slug=${slug}`}`
  return POST(new NextRequest(url, { method: "POST", body: fd, headers }), { params: Promise.resolve({ id: pedidoId }) })
}

beforeEach(() => {
  authSequence = [OK_AUTH]
  authCalls = 0
  pedidoFindFirstResult = { id: "pedido-1" }
  pedidoFindFirstWhere = null
  rateLimitKeys = []
  notifications = 0
  publicados = []
  subidaResultado = { ok: true, mensajeId: "msg-personal-1", nuevo: true, texto: "", tipo: "imagen" }
  subidaLlamadas = []
  autoridadArgs = []
})

describe("F-T7-01 paridad — envío exitoso desde la cuenta personal PyR", () => {
  test("éxito: sólo el id del mensaje (sin URL), no-store, aviso al cliente y límite por cuenta + pedido", async () => {
    const res = await post()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toEqual({ ok: true, mensaje: { id: "msg-personal-1" } })
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect(subidaLlamadas).toHaveLength(1)
    expect(notifications).toBe(1)
    expect(rateLimitKeys).toEqual(["cuenta-1:pedido-1"])
  })

  test("la autoridad de la subida es la personal del contexto seguro (cuenta, empleado y negocio) con su cookie", async () => {
    await post()
    expect(autoridadArgs).toEqual([{ familia: "personal", token: "token-personal", cuentaId: "cuenta-1", empleadoId: "empleado-1", negocioId: "negocio-1" }])
  })

  test("el alcance del pedido es el del negocio del contexto seguro, no-mesa y activo", async () => {
    await post()
    expect(pedidoFindFirstWhere).toMatchObject({ id: "pedido-1", negocioId: "negocio-1", metodoEntrega: { not: "mesa" } })
  })

  test("C3-D: un adjunto nuevo se publica en realtime una sola vez con el id del mensaje; el replay no publica", async () => {
    await post()
    expect(publicados).toEqual(["msg-personal-1"])
    subidaResultado = { ok: true, mensajeId: "msg-personal-1", nuevo: false, texto: "", tipo: null }
    await post()
    expect(publicados).toEqual(["msg-personal-1"])
  })

  test("C3-D: una subida rechazada no publica", async () => {
    subidaResultado = { ok: false, status: 409, codigo: "SIN_ACCESO", error: "x" }
    await post()
    expect(publicados).toEqual([])
  })

  test("replay de la misma clave → el mismo mensaje y sin un segundo aviso", async () => {
    subidaResultado = { ok: true, mensajeId: "msg-personal-1", nuevo: false, texto: "", tipo: null }
    expect(await (await post()).json()).toEqual({ ok: true, mensaje: { id: "msg-personal-1" } })
    expect(notifications).toBe(0)
  })
})

describe("F-T7-01 paridad — autoridad personal", () => {
  test("sin sesión → 401 sin subir nada", async () => {
    authSequence = [{ ok: false, status: 401, state: "sin_sesion" }]
    const res = await post()
    expect(res.status).toBe(401)
    expect((await res.json()).estado).toBe("sin_sesion")
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("empleado desactivado o sin área PyR → 403 sin subir nada", async () => {
    for (const state of ["area_no_habilitada", "acceso_no_disponible"]) {
      authSequence = [{ ok: false, status: 403, state }]
      authCalls = 0
      const res = await post()
      expect(res.status).toBe(403)
      expect((await res.json()).estado).toBe(state)
    }
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("sin slug → 400", async () => {
    const res = await post({ slug: null })
    expect(res.status).toBe(400)
    expect(authCalls).toBe(0)
  })

  test("pedido ajeno, cerrado o de mesa → 404 genérico antes de subir", async () => {
    pedidoFindFirstResult = null
    expect((await post()).status).toBe(404)
    expect(subidaLlamadas).toHaveLength(0)
  })

  test("el pedido deja de estar activo durante la subida → 404 y ningún aviso", async () => {
    subidaResultado = { ok: false, status: 403, codigo: "SIN_ACCESO", error: "x" }
    expect((await post()).status).toBe(404)
    expect(authCalls).toBe(2)
    expect(notifications).toBe(0)
  })

  test("permiso revocado durante la subida → la revalidación lo rechaza: 403 con su estado y ningún aviso", async () => {
    subidaResultado = { ok: false, status: 403, codigo: "SIN_ACCESO", error: "x" }
    authSequence = [OK_AUTH, { ok: false, status: 403, state: "area_no_habilitada" }]
    const res = await post()
    expect(res.status).toBe(403)
    expect((await res.json()).estado).toBe("area_no_habilitada")
    expect(authCalls).toBe(2)
    expect(notifications).toBe(0)
  })

  test("sesión perdida durante la subida → 401, borra la cookie y ningún aviso", async () => {
    subidaResultado = { ok: false, status: 403, codigo: "SIN_ACCESO", error: "x" }
    authSequence = [OK_AUTH, { ok: false, status: 401, state: "sin_sesion", clearSession: true }]
    const res = await post()
    expect(res.status).toBe(401)
    expect(res.headers.get("set-cookie") ?? "").toContain("deligo_operativo_session=")
    expect(notifications).toBe(0)
  })

  test("sin cookie de la sesión operativa → 401 sin subir nada", async () => {
    expect((await post({ cookie: null })).status).toBe(401)
    expect(subidaLlamadas).toHaveLength(0)
  })
})

describe("T7-F19-C3-A1 — fallos de la subida privada", () => {
  test("almacén privado no disponible → 503 con código y Retry-After, sin mensaje ni aviso", async () => {
    subidaResultado = { ok: false, status: 503, codigo: "ADJUNTO_NO_DISPONIBLE", error: "x", reintentarEn: 5 }
    const res = await post()
    expect(res.status).toBe(503)
    expect(res.headers.get("Retry-After")).toBe("5")
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect((await res.json()).code).toBe("ADJUNTO_NO_DISPONIBLE")
    expect(notifications).toBe(0)
  })

  test("archivo no admitido, demasiado grande, sin clave o cuota → se propaga el estado", async () => {
    for (const [status, codigo] of [[422, "ADJUNTO_NO_ADMITIDO"], [413, "ADJUNTO_DEMASIADO_GRANDE"], [400, "IDEMPOTENCIA_REQUERIDA"], [429, "ADJUNTO_CUOTA"]] as const) {
      subidaResultado = { ok: false, status, codigo, error: "x" }
      const res = await post()
      expect(res.status).toBe(status)
      expect((await res.json()).code).toBe(codigo)
    }
    expect(notifications).toBe(0)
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
    expect(src).toContain("autoridadPersonal(")
    expect(src).not.toContain("autoridadTerminal")
    expect(src).not.toContain("autoridadCuenta")
    expect(src).not.toContain("requireOperacionesScope")
    expect(src).not.toContain("operaciones-terminal-access")
    expect(src).not.toContain("validateSession(")
    expect(src).not.toContain("deligo_session")
    expect(src).not.toContain("/api/operaciones/")
  })

  test("la ruta de la Terminal sigue sólo con su autoridad", () => {
    const src = fuente("src/app/api/operaciones/pyr/mensajes/[pedidoId]/adjunto/route.ts")
    expect(src).toContain('requireOperacionesScope(req, "pyr.mensajes.responder")')
    expect(src).toContain("autoridadTerminal(")
    expect(src).not.toContain("autoridadPersonal")
    expect(src).not.toContain("resolveOperativoAreaForSlug")
    expect(src).not.toContain("validateSession(")
  })

  test("la lógica compartida no autoriza: no lee sesiones ni cookies", () => {
    for (const rel of ["src/lib/pyr-adjunto.ts", "src/lib/adjuntos-chat/subida.ts"]) {
      const src = fuente(rel)
      for (const prohibido of ["requireOperacionesScope", "resolveOperativoAreaForSlug", "validateSession", "cookies", "NextRequest"]) {
        expect(src).not.toContain(prohibido)
      }
    }
  })

  test("ninguna de las dos rutas ni la lógica compartida crean URLs públicas", () => {
    for (const rel of ["src/app/api/operativo/pyr/pedidos/[id]/mensajes/adjunto/route.ts", "src/lib/pyr-adjunto.ts"]) {
      const src = fuente(rel)
      for (const prohibido of ["guardarArchivo", "subida-imagen", "@/lib/cloudinary", "imagenUrl", "archivoUrl", "public/uploads"]) {
        expect(src).not.toContain(prohibido)
      }
    }
  })

  test("la pantalla personal usa su propia ruta, nunca la de la Terminal", () => {
    const src = fuente("src/app/operaciones/mi-panel/[slug]/pyr/pedidos/[id]/mensajes/page.tsx")
    expect(src).toContain("/mensajes/adjunto?${query.toString()}")
    expect(src).not.toContain("/api/operaciones/pyr/mensajes")
    expect(src).toContain('accept="image/png,image/jpeg,image/webp,application/pdf"')
  })
})
