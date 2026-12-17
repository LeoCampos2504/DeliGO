// P2 — Chat POST route, fully isolated unit tests.
// No real DB (Prisma), no real network, no Railway secret: every dependency
// of route.ts is replaced via mock.module before the route is imported.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { NextRequest } from "next/server"
import { authMockState, installAuthMock, resetAuthMockState } from "@/lib/test-helpers/auth-mock"

const DEFAULT_PEDIDO = {
  id: "pedido-1",
  clienteId: "cliente-1",
  negocioId: "negocio-1",
  negocioNombre: "Negocio Test",
  negocioSlug: "negocio-test",
  clienteNombre: "Cliente Test",
  estado: "recibido",
  total: 1000,
  metodoEntrega: "domicilio",
  metodoPago: "efectivo",
  chatRevision: 5,
}

let pedidoRecord: typeof DEFAULT_PEDIDO | null
let createShouldThrow: Error | null
let createCallCount: number
let publishCalls: Array<Record<string, unknown>>
let publishImpl: (event: Record<string, unknown>) => Promise<unknown>
let pedidoUpdateCalls: Array<Record<string, unknown>>
let chatMensajesRecord: Array<Record<string, unknown>>
let findManyCallCount: number
let markReadUpdateCount: number
// T7-F19-C6 etapa 2 (F-C3-17): orden de las operaciones del marcado de leídos (consulta previa, bloqueo del pedido,
// updateMany, bump) para comprobar pedido → mensajes.
let marcadoOrden: string[]
let dbRef: any
let nucleoCalls: Array<{ autoridad: { autorTipo: string; autorRef: string; remitente: string }; pedidoId: string; texto: string; clave: string | null; limites: unknown }>
let nucleoResultado: { tipo: "cerrado" | "sin_acceso" } | null
let ultimoCreado: Record<string, unknown> | null

const FIXED_DATE = new Date("2026-08-18T00:00:00.000Z")

mock.module("@/lib/db", () => {
  const chatMensaje = {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      createCallCount += 1
      if (createShouldThrow) throw createShouldThrow
      return {
        id: "msg-server-generated-1",
        pedidoId: data.pedidoId,
        remitente: data.remitente,
        texto: data.texto,
        imagenUrl: data.imagenUrl,
        archivoUrl: data.archivoUrl,
        archivoNombre: data.archivoNombre,
        archivoTipo: data.archivoTipo,
        leido: data.leido,
        fecha: FIXED_DATE,
        clienteId: data.clienteId,
      }
    },
    findMany: async () => {
      findManyCallCount += 1
      return chatMensajesRecord
    },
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
  }
  const pedido = {
    findUnique: async () => pedidoRecord,
    // P2-T04 MODEL_R: chatRevision increment, same transaction as create
    // (POST) or as a conditional mark-read bump (GET semantic).
    update: async (args: Record<string, unknown>) => {
      marcadoOrden.push("pedido.update")
      pedidoUpdateCalls.push(args)
      return { chatRevision: 1 }
    },
  }
  // Bloqueo del pedido (FOR UPDATE) dentro de la transacción del marcado.
  const $queryRaw = async (sql: { sql?: string }) => {
    marcadoOrden.push(/FROM "pedidos" WHERE "id" = \? FOR UPDATE/.test(sql?.sql ?? "") ? "pedidos.forUpdate" : "raw.otro")
    return [{ id: "pedido-1" }]
  }
  const db = {
    pedido,
    negocio: {
      findUnique: async () => ({ pushSubscription: null }),
    },
    cliente: {
      findUnique: async () => ({ pushSubscription: null }),
    },
    chatMensaje,
    // Single-connection interactive-transaction stand-in: the callback
    // receives the SAME chatMensaje/pedido mocks above, so a thrown error
    // (e.g. createShouldThrow) propagates out of $transaction exactly like
    // a real Prisma rollback — no standalone successful create path exists.
    $transaction: async (fn: (tx: { chatMensaje: typeof chatMensaje; pedido: typeof pedido; $queryRaw: typeof $queryRaw }) => Promise<unknown>) =>
      fn({ chatMensaje, pedido, $queryRaw }),
  }
  dbRef = db
  return { db }
})

// P2-T05 Hardening H4 (F-P2-T05-22): canonical superset mock, shared with
// the other six Push-related test files — see src/lib/test-helpers/auth-mock.ts
// for why a per-file partial mock.module("@/lib/auth", ...) is unsafe.
installAuthMock()

mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 }),
  getClientIp: () => "127.0.0.1",
  rateLimitResponse: (result: { retryAfterMs?: number }, message?: string) =>
    Response.json({ error: message || "Demasiados intentos" }, { status: 429 }),
}))

mock.module("@/lib/push", () => ({
  createNotification: async () => {},
  chatMessageNotification: () => ({ title: "t", body: "b" }),
}))

// P2-T44-R1P2 (gap G5): el fan-out a PyR es una función separada, con su
// propio wiring test real (pyr-chat-notification.test.ts, contra @/lib/db
// + web-push reales) — acá sólo importa que la ruta la LLAME cuando
// corresponde (remitente=cliente, no-mesa) y no rompa nada si no la mockea
// explícitamente el propio `@/lib/push` (que este archivo ya reemplaza por
// completo más arriba).
mock.module("@/lib/pyr-chat-notification", () => ({
  notifyPyrChatMessage: async () => ({ attemptedEndpoints: [] }),
}))

mock.module("@/lib/resource-url", () => ({
  validateChatImageUrl: (value: unknown) => ({ ok: true, value: typeof value === "string" ? value : "" }),
  validateChatPdfUrl: (value: unknown) => ({ ok: true, value: typeof value === "string" ? value : "" }),
}))

mock.module("@/lib/chat-attachment-deletion", () => ({
  sanitizeDeletedClientChatMessageForRead: (m: unknown) => m,
}))

mock.module("@/lib/log-safe-error", () => ({
  safeErrorForLog: (e: unknown) => e,
}))

mock.module("@/lib/realtime-publish", () => ({
  publishRealtimeEvent: (event: Record<string, unknown>) => {
    publishCalls.push(event)
    return publishImpl(event)
  },
}))

// T7-F19-C3-D: la ruta escribe con el núcleo compartido (crearMensajeChat). Este sustituto tiene la misma forma de
// resultado y reproduce su única transacción sobre los mocks de arriba (create + chatRevision + 1), para conservar las
// comprobaciones de P2-T04 sobre la ruta. El núcleo real (bloqueo del pedido, revalidación de la autoridad bajo el
// bloqueo, autoría privada) se verifica sobre PostgreSQL en src/lib/t7-f19-c3-d-chat.integration.test.ts.
mock.module("@/lib/adjuntos-chat/mensajes", () => ({
  crearMensajeChat: async (p: (typeof nucleoCalls)[number]) => {
    nucleoCalls.push(p)
    if (nucleoResultado) return nucleoResultado
    return dbRef.$transaction(async (tx: any) => {
      const creado = await tx.chatMensaje.create({
        data: {
          pedidoId: p.pedidoId,
          remitente: p.autoridad.remitente,
          texto: p.texto,
          leido: false,
          clienteId: p.autoridad.autorTipo === "cliente" ? p.autoridad.autorRef : null,
          imagenUrl: null,
          archivoUrl: null,
          archivoNombre: null,
          archivoTipo: null,
        },
      })
      await tx.pedido.update({ where: { id: p.pedidoId }, data: { chatRevision: { increment: 1 } } })
      ultimoCreado = creado
      return { tipo: "ok", mensajeId: creado.id, nuevo: true, pedido: {} }
    })
  },
}))

// La proyección real (la misma del GET y del evento) del mensaje que el sustituto acaba de crear.
mock.module("@/lib/adjuntos-chat/avisos", () => ({
  mensajeProyectado: async (id: string) => {
    if (!ultimoCreado || ultimoCreado.id !== id) return null
    const { proyectarMensajeChat } = await import("@/lib/adjuntos-chat/proyeccion")
    return proyectarMensajeChat(ultimoCreado as never)
  },
  // T7-F19-C4: la ruta publica por la publicación única de avisos.ts. Este sustituto reproduce su evento de cuentas
  // sobre el publicador simulado de arriba (el evento del comprador lo cubren las pruebas de realtime-invitado).
  publicarMensajeChat: async (mensaje: { id: string; pedidoId: string; fecha: string }) => {
    const { publishRealtimeEvent } = await import("@/lib/realtime-publish")
    await publishRealtimeEvent({ version: 1, type: "chat.message.created", eventId: mensaje.id, resourceId: mensaje.pedidoId, occurredAt: mensaje.fecha, payload: mensaje as never })
  },
}))

const { POST, GET } = await import("./route")

function buildRequest(body: Record<string, unknown> = { texto: "hola" }) {
  return new NextRequest("http://localhost/api/chat/mensajes/pedido-1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: "deligo_session=fake-session-token",
    },
    body: JSON.stringify(body),
  })
}

function callRoute(pedidoId = "pedido-1", body?: Record<string, unknown>) {
  return POST(buildRequest(body), { params: Promise.resolve({ pedidoId }) })
}

function buildGetRequest(pedidoId = "pedido-1", query = "") {
  return new NextRequest(`http://localhost/api/chat/mensajes/${pedidoId}${query}`, {
    headers: { cookie: "deligo_session=fake-session-token" },
  })
}

function callGet(pedidoId = "pedido-1", query = "") {
  return GET(buildGetRequest(pedidoId, query), { params: Promise.resolve({ pedidoId }) })
}

beforeEach(() => {
  pedidoRecord = { ...DEFAULT_PEDIDO }
  resetAuthMockState(authMockState)
  authMockState.sessionResult = { userId: "cliente-1", userType: "cliente" }
  createShouldThrow = null
  createCallCount = 0
  publishCalls = []
  publishImpl = async (event) => ({ status: "success", eventId: event.eventId, attempts: 1, httpStatus: 200 })
  pedidoUpdateCalls = []
  chatMensajesRecord = []
  findManyCallCount = 0
  markReadUpdateCount = 0
  marcadoOrden = []
  nucleoCalls = []
  nucleoResultado = null
  ultimoCreado = null
})

describe("POST /api/chat/mensajes/[pedidoId] — P2 server-authoritative publish", () => {
  test("A: successful POST persists the message and publishes chat.message.created exactly once with the exact envelope (C3-A0: exactly the 7 projected payload fields)", async () => {
    const res = await callRoute()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.mensaje).toBeTruthy()
    expect(typeof body.telefonoFiltrado).toBe("boolean")
    expect(createCallCount).toBe(1)

    expect(publishCalls.length).toBe(1)
    const event = publishCalls[0] as {
      version: number
      type: string
      eventId: string
      resourceId: string
      occurredAt: string
      payload: Record<string, unknown>
    }
    expect(event.version).toBe(1)
    expect(event.type).toBe("chat.message.created")
    expect(event.eventId).toBe(body.mensaje.id)
    expect(event.resourceId).toBe("pedido-1")
    expect(event.occurredAt).toBe(body.mensaje.fecha)

    // Full payload contract, asserted by deep equality against the exact
    // projected message the HTTP response itself returned — not a subset.
    // T7-F19-C3-A0 (§3.7): the payload is the allowlisted projection; it
    // never carries storage URLs nor clienteId.
    expect(event.payload).toEqual({
      id: body.mensaje.id,
      pedidoId: body.mensaje.pedidoId,
      remitente: body.mensaje.remitente,
      texto: body.mensaje.texto,
      leido: body.mensaje.leido,
      fecha: body.mensaje.fecha,
      // T7-F19-C3-C: autoría histórica (false en la cuenta).
      autorInvitado: false,
      adjunto: null,
    })
    expect(Object.keys(event.payload)).toEqual(["id", "pedidoId", "remitente", "texto", "fecha", "leido", "autorInvitado", "adjunto"])
    expect(Object.keys(body.mensaje)).toEqual(["id", "pedidoId", "remitente", "texto", "fecha", "leido", "autorInvitado", "adjunto"])
    for (const forbidden of ["imagenUrl", "archivoUrl", "archivoNombre", "archivoTipo", "clienteId"]) {
      expect(Object.keys(event.payload)).not.toContain(forbidden)
      expect(Object.keys(body.mensaje)).not.toContain(forbidden)
    }
  })

  test("D (C3-A0): a non-empty attachment URL field answers 410 ADJUNTO_CHAT_ACTUALIZAR_APP without creating, bumping or publishing — even with text", async () => {
    for (const body of [
      { imagenUrl: "https://res.cloudinary.test/chat/pedido-1/photo.jpg" },
      { texto: "hola", imagenUrl: "https://res.cloudinary.test/chat/pedido-1/photo.jpg" },
      { archivoUrl: "https://res.cloudinary.test/chat/pedido-1/doc.pdf", archivoNombre: "doc.pdf", archivoTipo: "application/pdf" },
      { texto: "hola", archivoNombre: "doc.pdf" },
      { texto: "hola", archivoTipo: "application/pdf" },
      { texto: "hola", imagenUrl: 123 },
    ]) {
      createCallCount = 0
      publishCalls = []
      pedidoUpdateCalls = []
      const res = await callRoute("pedido-1", body)
      const json = await res.json()
      expect([res.status, json.code]).toEqual([410, "ADJUNTO_CHAT_ACTUALIZAR_APP"])
      expect(createCallCount).toBe(0)
      expect(pedidoUpdateCalls).toHaveLength(0)
      expect(publishCalls).toHaveLength(0)
    }
  })

  test("D2 (C3-A0): absent, null or empty attachment fields are ignored; the text message is created without URLs", async () => {
    const res = await callRoute("pedido-1", { texto: "hola", imagenUrl: null, archivoUrl: "", archivoNombre: null, archivoTipo: "" })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.mensaje.texto).toBe("hola")
    expect(body.mensaje.adjunto).toBeNull()
    expect(createCallCount).toBe(1)
  })

  test("D3 (C3-A0): a message without text and without attachment is still rejected (400)", async () => {
    const res = await callRoute("pedido-1", { imagenUrl: null })
    expect(res.status).toBe(400)
    expect(createCallCount).toBe(0)
  })

  test("B: a publish failure never turns an already-persisted message into an HTTP error", async () => {
    publishImpl = async (event) => ({ status: "failed", eventId: event.eventId, attempts: 2, httpStatus: 503 })

    const res = await callRoute()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.mensaje).toBeTruthy()
    expect(publishCalls.length).toBe(1)
  })

  test("B2: a disabled publish configuration also preserves HTTP success", async () => {
    publishImpl = async () => ({ status: "disabled", reason: "configuration_incomplete" })

    const res = await callRoute()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(publishCalls.length).toBe(1)
  })

  test("C: a DB create failure skips publish entirely and preserves the existing error response", async () => {
    createShouldThrow = new Error("simulated DB failure")

    const res = await callRoute()
    expect(res.status).toBe(500)
    expect(createCallCount).toBe(1)
    expect(publishCalls.length).toBe(0)
  })

  test("H (P2-T04): a successful POST bumps Pedido.chatRevision by exactly 1, in the same transaction as the create", async () => {
    const res = await callRoute()
    expect(res.status).toBe(200)
    expect(pedidoUpdateCalls).toHaveLength(1)
    expect(pedidoUpdateCalls[0]).toEqual({
      where: { id: "pedido-1" },
      data: { chatRevision: { increment: 1 } },
    })
  })

  test("I (P2-T04): create failure inside the transaction means the revision bump never runs — no standalone successful create path", async () => {
    createShouldThrow = new Error("simulated DB failure")
    const res = await callRoute()
    expect(res.status).toBe(500)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("P2-T04: the realtime payload never carries a revision field", async () => {
    const res = await callRoute()
    await res.json()
    const event = publishCalls[0] as { payload: Record<string, unknown> }
    expect(Object.keys(event.payload)).not.toContain("chatRevision")
    expect(Object.keys(event.payload)).not.toContain("historyRevision")
  })

  test("C3-D: the POST writes only through the shared core — account authority (cliente), no idempotency key, no core limits, sanitized text", async () => {
    const res = await callRoute("pedido-1", { texto: "<b>hola</b> 11 4444 5555" })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(nucleoCalls).toHaveLength(1)
    const llamada = nucleoCalls[0]
    expect({ autorTipo: llamada.autoridad.autorTipo, autorRef: llamada.autoridad.autorRef, remitente: llamada.autoridad.remitente })
      .toEqual({ autorTipo: "cliente", autorRef: "cliente-1", remitente: "cliente" })
    expect([llamada.pedidoId, llamada.clave, llamada.limites]).toEqual(["pedido-1", null, null])
    expect(llamada.texto).toBe("&lt;b&gt;hola&lt;/b&gt; [***]")
    expect(body.telefonoFiltrado).toBe(true)
    expect(body.mensaje.texto).toBe("&lt;b&gt;hola&lt;/b&gt; [***]")
  })

  test("C3-D: the owner (negocio session) writes through the shared core as remitente vendedor", async () => {
    authMockState.sessionResult = { userId: "negocio-1", userType: "negocio" }
    const res = await callRoute()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.mensaje.remitente).toBe("vendedor")
    expect(nucleoCalls.map((c) => [c.autoridad.autorTipo, c.autoridad.autorRef, c.autoridad.remitente])).toEqual([["negocio", "negocio-1", "vendedor"]])
  })

  test("C3-D: a pedido that finished between the access check and the lock keeps the 400 finalizado contract — no publish", async () => {
    nucleoResultado = { tipo: "cerrado" }
    const res = await callRoute()
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "No se puede chatear en un pedido finalizado" })
    expect(nucleoCalls).toHaveLength(1)
    expect(createCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
    expect(publishCalls).toHaveLength(0)
  })

  test("C3-D: authority revoked under the lock (session or ownership) answers 403 without creating, bumping or publishing", async () => {
    nucleoResultado = { tipo: "sin_acceso" }
    const res = await callRoute()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: "Sin acceso a este chat" })
    expect(createCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
    expect(publishCalls).toHaveLength(0)
  })

  test("C3-D: a terminal pedido rejected by the pre-check never reaches the shared core", async () => {
    pedidoRecord = { ...DEFAULT_PEDIDO, estado: "entregado" }
    const res = await callRoute()
    expect(res.status).toBe(400)
    expect(nucleoCalls).toHaveLength(0)
  })

  test("ordering: the HTTP response does not resolve before the awaited publish call resolves", async () => {
    let resolvePublish: (value: unknown) => void = () => {}
    let signalEntered: () => void = () => {}
    const entered = new Promise<void>((resolve) => {
      signalEntered = resolve
    })
    const deferred = new Promise((resolve) => {
      resolvePublish = resolve
    })
    publishImpl = () => {
      // Signals the exact moment the route's awaited call reaches the
      // helper, so the test synchronizes on that real event instead of an
      // arbitrary wall-clock guess.
      signalEntered()
      return deferred as Promise<unknown>
    }

    let settled = false
    const responsePromise = callRoute().then((res) => {
      settled = true
      return res
    })

    await entered
    // One more microtask turn so a (buggy) fire-and-forget publish call
    // would have had a chance to let the response promise settle by now.
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(publishCalls.length).toBe(1)

    resolvePublish({ status: "success", eventId: (publishCalls[0] as { eventId: string }).eventId, attempts: 1, httpStatus: 200 })
    const res = await responsePromise
    expect(settled).toBe(true)
    expect(res.status).toBe(200)
  })
})

describe("GET /api/chat/mensajes/[pedidoId] — P2-T04 MODEL_R safety/semantic contract", () => {
  test("A: semantic (no mode param) returns the full shape (mensajes + pedido) plus historyRevision", async () => {
    chatMensajesRecord = [{ id: "m1", pedidoId: "pedido-1", remitente: "vendedor", texto: "hola", fecha: FIXED_DATE.toISOString(), leido: false, imagenUrl: null, archivoUrl: null, archivoNombre: null, archivoTipo: null, clienteId: null }]
    const res = await callGet()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.mensajes).toHaveLength(1)
    expect(body.pedido.id).toBe("pedido-1")
    expect(body.historyRevision).toBe(5)
    expect(body.unchanged).toBeUndefined()
  })

  test("B: safety with knownRevision equal to current -> unchanged:true, empty mensajes, zero history query, zero mark-read", async () => {
    chatMensajesRecord = [{ id: "m1", pedidoId: "pedido-1", remitente: "vendedor", texto: "hola", fecha: FIXED_DATE.toISOString(), leido: false, imagenUrl: null, archivoUrl: null, archivoNombre: null, archivoTipo: null, clienteId: null }]
    markReadUpdateCount = 3 // would bump revision if mark-read ran — must not run at all
    const res = await callGet("pedido-1", "?mode=safety&knownRevision=5")
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.unchanged).toBe(true)
    expect(body.mensajes).toEqual([])
    expect(body.historyRevision).toBe(5)
    expect(findManyCallCount).toBe(0)
    expect(pedidoUpdateCalls).toHaveLength(0)
  })

  test("C: safety with knownRevision lower than current -> full, unchanged:false, no mark-read", async () => {
    markReadUpdateCount = 2
    const res = await callGet("pedido-1", "?mode=safety&knownRevision=1")
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.unchanged).toBe(false)
    expect(body.historyRevision).toBe(5)
    expect(body.pedido).toBeDefined()
    expect(findManyCallCount).toBe(1)
    expect(pedidoUpdateCalls).toHaveLength(0) // safety never mark-reads, regardless of markReadUpdateCount
  })

  test("D: safety with missing/invalid/malformed knownRevision -> full fail-safe, no mark-read", async () => {
    for (const query of [
      "?mode=safety",
      "?mode=safety&knownRevision=",
      "?mode=safety&knownRevision=abc",
      "?mode=safety&knownRevision=-1",
      "?mode=safety&knownRevision=3.5",
      "?mode=safety&knownRevision=99999999999999999999",
    ]) {
      pedidoUpdateCalls = []
      findManyCallCount = 0
      const res = await callGet("pedido-1", query)
      const body = await res.json()
      expect(res.status).toBe(200)
      expect(body.unchanged).toBe(false)
      expect(findManyCallCount).toBe(1)
      expect(pedidoUpdateCalls).toHaveLength(0)
    }
  })

  test("E: knownRevision greater than current -> treated as mismatch, full, never unchanged:true", async () => {
    const res = await callGet("pedido-1", "?mode=safety&knownRevision=999")
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.unchanged).toBe(false)
  })

  test("F: semantic mark-read with count>0 bumps chatRevision exactly once", async () => {
    markReadUpdateCount = 2
    const res = await callGet("pedido-1", "")
    expect(res.status).toBe(200)
    expect(pedidoUpdateCalls).toHaveLength(1)
    expect(pedidoUpdateCalls[0]).toEqual({
      where: { id: "pedido-1" },
      data: { chatRevision: { increment: 1 } },
    })
    // F-C3-17: el pedido se bloquea antes de tocar los mensajes.
    expect(marcadoOrden).toEqual(["chatMensaje.findFirst", "pedidos.forUpdate", "chatMensaje.updateMany", "pedido.update"])
  })

  test("G: semantic mark-read with count=0 (nothing was unread) never bumps chatRevision", async () => {
    markReadUpdateCount = 0
    const res = await callGet("pedido-1", "")
    expect(res.status).toBe(200)
    expect(pedidoUpdateCalls).toHaveLength(0)
    // Sin nada por marcar no se bloquea el pedido ni se abre la transacción.
    expect(marcadoOrden).toEqual(["chatMensaje.findFirst"])
  })

  test("J: cross-pedido auth stays fail-closed — a cliente without access to this pedido is rejected on both safety and semantic paths", async () => {
    pedidoRecord = { ...DEFAULT_PEDIDO, clienteId: "someone-else" }
    for (const query of ["", "?mode=safety&knownRevision=5"]) {
      const res = await callGet("pedido-1", query)
      expect(res.status).toBe(403)
      expect(findManyCallCount).toBe(0)
    }
  })

  test("K: the historyRevision used in a full response comes from the access-check read, not a later one — captured before the history SELECT even mutates it via this same request's own mark-read", async () => {
    // The access-check read reports chatRevision=5; this SAME request's own
    // mark-read (count>0) will bump it to 6 in the DB — but the response
    // must still report the PRE-bump value (understate-safe), proving the
    // capture point is the access read, not a re-read after mutation.
    markReadUpdateCount = 1
    const res = await callGet("pedido-1", "")
    const body = await res.json()
    expect(body.historyRevision).toBe(5)
    expect(pedidoUpdateCalls).toHaveLength(1) // the bump did happen server-side
  })

  test("safety-mode requests never touch chatMensaje.updateMany (mark-read) even when knownRevision matches exactly", async () => {
    markReadUpdateCount = 5
    await callGet("pedido-1", "?mode=safety&knownRevision=5")
    expect(pedidoUpdateCalls).toHaveLength(0)
    expect(marcadoOrden).toEqual([])
  })

  test("safety mismatch full response never includes unread messages count changes (no mark-read bleed)", async () => {
    markReadUpdateCount = 5
    await callGet("pedido-1", "?mode=safety&knownRevision=0")
    expect(pedidoUpdateCalls).toHaveLength(0)
    expect(marcadoOrden).toEqual([])
  })
})
