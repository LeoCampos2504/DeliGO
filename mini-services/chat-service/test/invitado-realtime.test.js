// T7-F19-C4: comprador invitado en el servicio de chat — familia, evento del comprador (G2), órdenes G3 con marcas
// (H1), exclusión del relay heredado (H2), compatibilidad con el esquema anterior (H3), «escribiendo…» con limpieza
// y varias pestañas, tracking prohibido, almacén degradado y dos réplicas.
const { after, before, describe, test } = require("node:test")
const assert = require("node:assert/strict")
const { randomUUID } = require("crypto")
const { io } = require("socket.io-client")
const { SignJWT } = require("jose")
const { createChatService } = require("../index")
const { calculateSignature } = require("../internal-publish-auth")
const { parseAndValidateEnvelope } = require("../internal-publish-schema")
const oldSchema = require("./fixtures/internal-publish-schema.v-c3d")
const { MARGEN_RELOJ_MS, createRevocationStore, parseRevokeOrder } = require("../invitado-revocacion")
const { checkSessionActive } = require("../internal-session-check-client")
const { createGuestAccessGate } = require("../invitado-acceso-vigente")

const internalSecret = "test-only-internal-publish-secret-01234567890123456789"
const socketSecret = "test-only-realtime-secret-01234567890123456789"
const services = []

function token(kind, claims, expiresIn = "5m") {
  return new SignJWT({ kind, ...claims })
    .setProtectedHeader({ alg: "HS256", kid: "testing-key" })
    .setIssuer("deligo-next")
    .setAudience("deligo-chat-service")
    .setIssuedAt()
    .setJti(claims.jti || randomUUID())
    .setExpirationTime(expiresIn)
    .sign(new TextEncoder().encode(socketSecret))
}

const uid = (p) => p + "-" + Math.random().toString(36).slice(2)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function startService(options = {}) {
  const service = createChatService({ port: 0, validateSession: async () => ({ valid: true }), validateGuestAccess: async () => ({ valid: true, reason: "active" }), ...options })
  await new Promise((resolve) => service.listen(resolve))
  service.baseUrl = "http://127.0.0.1:" + service.httpServer.address().port
  services.push(service)
  return service
}

function connect(service, auth) {
  return new Promise((resolve, reject) => {
    const socket = io(service.baseUrl, {
      transports: ["websocket"],
      auth,
      extraHeaders: { Origin: "http://localhost:3000" },
      reconnection: false,
      timeout: 1500,
    })
    socket.once("connect", () => resolve(socket))
    socket.once("connect_error", reject)
  })
}

/** Actor y capacidad. `aut` sólo para invitados (ms). */
async function actor(service, { userType, sub = uid(userType), sid = uid("sid"), aut = Date.now(), pedidoId, scopes = ["chat:read", "chat:typing"], capExpiresIn = "5m" }) {
  const extra = userType === "invitado" ? { aut } : {}
  const actorToken = await token("socket-actor", { sub, userType, scopes: [], sid, ...extra })
  const socket = await connect(service, { token: actorToken })
  const capability = async (o = {}) =>
    token("room-capability", {
      sub, userType, scopes: o.scopes || scopes, sid, pedidoId, room: "pedido:" + pedidoId,
      ...(userType === "invitado" ? { aut: o.aut ?? aut } : {}),
    }, o.expiresIn || capExpiresIn)
  const join = async (cap) => new Promise((resolve) => socket.emit("join-order-room", cap, resolve))
  let ack = null
  if (pedidoId) ack = await join(await capability())
  return { socket, sub, sid, ack, capability, join }
}

function collect(socket, event) {
  const items = []
  socket.on(event, (p) => items.push(p))
  return items
}

function message(id, pedidoId) {
  return { id, pedidoId, remitente: "vendedor", texto: "hola", leido: false, fecha: new Date().toISOString(), adjunto: null }
}

function accountEvent(id, pedidoId) {
  return { version: 1, type: "chat.message.created", eventId: id, resourceId: pedidoId, occurredAt: new Date().toISOString(), payload: message(id, pedidoId) }
}

function compradorEvent(id, pedidoId, destinatario) {
  return { ...accountEvent(id, pedidoId), type: "chat.message.created.comprador", destinatario }
}

function signed(rawBody) {
  const timestamp = String(Date.now())
  const requestId = randomUUID()
  return {
    "Content-Type": "application/json",
    "X-DeliGO-Timestamp": timestamp,
    "X-DeliGO-Request-Id": requestId,
    "X-DeliGO-Signature": calculateSignature(internalSecret, timestamp, requestId, rawBody),
  }
}

async function post(service, path, body) {
  const raw = typeof body === "string" ? body : JSON.stringify(body)
  return fetch(service.baseUrl + path, { method: "POST", headers: signed(raw), body: raw })
}

const publish = (service, body) => post(service, "/internal/realtime/publish", body)
const revokeAccess = (service, sub, pedidoId, revocadaEn = Date.now(), ordenId = randomUUID()) =>
  post(service, "/internal/realtime/revocar", { kind: "revocacion-invitado", ordenId, accion: "revocar-acceso", sub, pedidoId, revocadaEn })
const revokeSession = (service, sub, revocadaEn = Date.now(), ordenId = randomUUID()) =>
  post(service, "/internal/realtime/revocar", { kind: "revocacion-invitado", ordenId, accion: "revocar-sesion", sub, revocadaEn })

let svc

before(async () => {
  process.env.NODE_ENV = "test"
  process.env.REALTIME_INTERNAL_PUBLISH_SECRET = internalSecret
  process.env.REALTIME_SOCKET_TOKEN_SECRET = socketSecret
  process.env.REALTIME_KEY_ID = "testing-key"
  process.env.REALTIME_ALLOWED_ORIGINS = "http://localhost:3000"
  svc = await startService()
})

after(async () => {
  for (const s of services) await s.close()
  delete process.env.REALTIME_INTERNAL_PUBLISH_SECRET
})

describe("familia invitado: tokens y scopes", () => {
  test("un token invitado sin aut o con scopes de tracking no conecta", async () => {
    const sinAut = await token("socket-actor", { sub: uid("inv"), userType: "invitado", scopes: [], sid: uid("sid") })
    await assert.rejects(connect(svc, { token: sinAut }), /TOKEN_INVALID/)
    const conTracking = await token("socket-actor", { sub: uid("inv"), userType: "invitado", scopes: ["tracking:watch"], sid: uid("sid"), aut: Date.now() })
    await assert.rejects(connect(svc, { token: conTracking }), /TOKEN_INVALID/)
  })

  test("se une con chat:read y chat:typing; una capacidad con tracking se rechaza", async () => {
    const pedidoId = uid("pedido")
    const g = await actor(svc, { userType: "invitado", pedidoId })
    assert.deepEqual(g.ack, { ok: true, room: "pedido:" + pedidoId, scopes: ["chat:read", "chat:typing"] })
    const ack = await g.join(await g.capability({ scopes: ["tracking:watch"] }))
    assert.equal(ack.ok, false)
    g.socket.disconnect()
  })

  test("la comprobación de sesión pide la familia invitado (y la cuenta no la manda)", async () => {
    process.env.REALTIME_SESSION_CHECK_SECRET = "test-only-session-check-secret-0123456789012345"
    process.env.DELIGO_MONOLITH_INTERNAL_URL = "http://monolito.test"
    const bodies = []
    const fetchImpl = async (_url, init) => {
      bodies.push(JSON.parse(init.body))
      return new Response(JSON.stringify({ valid: true }), { status: 200, headers: { "Content-Type": "application/json" } })
    }
    try {
      await checkSessionActive("sid-inv", { fetchImpl, familia: "invitado" })
      await checkSessionActive("sid-cuenta", { fetchImpl })
    } finally {
      delete process.env.REALTIME_SESSION_CHECK_SECRET
      delete process.env.DELIGO_MONOLITH_INTERNAL_URL
    }
    assert.deepEqual(bodies, [{ sid: "sid-inv", familia: "invitado" }, { sid: "sid-cuenta" }])
  })
})

describe("G2 y H2: separación de publicaciones", () => {
  test("el evento de cuentas no llega al invitado; el del comprador sólo a su destinatario", async () => {
    const pedidoId = uid("pedido")
    const g = await actor(svc, { userType: "invitado", pedidoId })
    const otro = await actor(svc, { userType: "invitado", pedidoId })
    const negocio = await actor(svc, { userType: "negocio", pedidoId })
    const gMsgs = collect(g.socket, "new-message")
    const otroMsgs = collect(otro.socket, "new-message")
    const negMsgs = collect(negocio.socket, "new-message")

    assert.equal((await publish(svc, accountEvent(uid("m"), pedidoId))).status, 200)
    const idComprador = uid("m")
    assert.equal((await publish(svc, compradorEvent(idComprador, pedidoId, g.sub))).status, 200)
    assert.equal((await publish(svc, compradorEvent(uid("m"), pedidoId, null))).status, 200)
    await wait(150)

    assert.deepEqual(gMsgs.map((m) => m.id), [idComprador])
    assert.equal(otroMsgs.length, 0)
    assert.equal(negMsgs.length, 1, "la cuenta sólo recibe su evento")
    assert.deepEqual(Object.keys(gMsgs[0]).sort(), ["adjunto", "fecha", "id", "leido", "pedidoId", "remitente", "texto"])
    for (const s of [g, otro, negocio]) s.socket.disconnect()
  })

  test("el relay heredado no llega al invitado y no suprime su evento (deduplicación separada)", async () => {
    const pedidoId = uid("pedido")
    const g = await actor(svc, { userType: "invitado", pedidoId })
    const negocio = await actor(svc, { userType: "negocio", pedidoId })
    const cliente = await actor(svc, { userType: "cliente", pedidoId })
    const gMsgs = collect(g.socket, "new-message")
    const id = uid("m")
    negocio.socket.emit("message-sent", { pedidoId, message: { id, texto: "legado" } })
    await wait(100)
    assert.equal(gMsgs.length, 0)
    assert.equal((await publish(svc, compradorEvent(id, pedidoId, g.sub))).status, 200)
    await wait(100)
    assert.deepEqual(gMsgs.map((m) => m.id), [id])
    for (const s of [g, negocio, cliente]) s.socket.disconnect()
  })

  test("messages-read no llega al invitado y su mark-read se ignora", async () => {
    const pedidoId = uid("pedido")
    const g = await actor(svc, { userType: "invitado", pedidoId })
    const negocio = await actor(svc, { userType: "negocio", pedidoId })
    const gReads = collect(g.socket, "messages-read")
    const negReads = collect(negocio.socket, "messages-read")
    negocio.socket.emit("mark-read", pedidoId)
    g.socket.emit("mark-read", pedidoId)
    await wait(120)
    assert.equal(gReads.length, 0)
    assert.equal(negReads.length, 0)
    g.socket.disconnect()
    negocio.socket.disconnect()
  })
})

describe("H3: compatibilidad con el esquema anterior", () => {
  test("el esquema nuevo exige destinatario sólo en el evento del comprador", () => {
    const pedidoId = "pedido-esquema"
    assert.throws(() => parseAndValidateEnvelope(JSON.stringify({ ...accountEvent("e1", pedidoId), destinatario: "x" })), /SCHEMA_UNKNOWN_FIELD/)
    const sinDest = compradorEvent("e2", pedidoId, null)
    delete sinDest.destinatario
    assert.throws(() => parseAndValidateEnvelope(JSON.stringify(sinDest)), /SCHEMA_INVALID_ENVELOPE/)
    assert.doesNotThrow(() => parseAndValidateEnvelope(JSON.stringify(compradorEvent("e3", pedidoId, null))))
  })

  test("el servicio anterior rechaza sólo el tipo nuevo y acepta el evento de cuentas sin cambios", () => {
    const pedidoId = "pedido-anterior"
    assert.throws(() => oldSchema.parseAndValidateEnvelope(JSON.stringify(compradorEvent("e4", pedidoId, "inv"))), /SCHEMA_UNKNOWN_(FIELD|TYPE)/)
    assert.doesNotThrow(() => oldSchema.parseAndValidateEnvelope(JSON.stringify(accountEvent("e5", pedidoId))))
  })
})

describe("G3 y H1: revocación sin cooperación del navegador", () => {
  test("revocar-acceso: el socket que la ignora deja de recibir y no vuelve con la capacidad anterior", async () => {
    const pedidoId = uid("pedido")
    const otroPedido = uid("pedido")
    const autAntes = Date.now() - 5000
    const g = await actor(svc, { userType: "invitado", pedidoId, aut: autAntes })
    const capOtro = await g.capability()
    const ackOtro = await new Promise((resolve) =>
      token("room-capability", { sub: g.sub, userType: "invitado", scopes: ["chat:read"], sid: g.sid, pedidoId: otroPedido, room: "pedido:" + otroPedido, aut: autAntes })
        .then((c) => g.socket.emit("join-order-room", c, resolve)))
    assert.equal(ackOtro.ok, true)
    const revocados = collect(g.socket, "acceso-revocado")
    const msgs = collect(g.socket, "new-message")

    const res = await revokeAccess(svc, g.sub, pedidoId)
    assert.equal(res.status, 200)
    await wait(80)
    assert.deepEqual(revocados, [{ pedidoId }])

    // El navegador ignora el aviso: reintenta con la capacidad anterior (aut previo) y con una autorizada antes de la
    // revocación pero firmada después (aut previo, iat nuevo). Ambas se rechazan.
    assert.equal((await g.join(capOtro)).ok, false)
    assert.equal((await g.join(await g.capability({ aut: autAntes }))).ok, false)
    await publish(svc, compradorEvent(uid("m"), pedidoId, g.sub))
    // El otro pedido de la misma sesión sigue (H5: revocar-acceso no toca la sesión).
    const idOtro = uid("m")
    await publish(svc, compradorEvent(idOtro, otroPedido, g.sub))
    await wait(120)
    assert.deepEqual(msgs.map((m) => m.id), [idOtro])
    g.socket.disconnect()
  })

  test("diferencia de reloj: una autorización dentro del margen se rechaza; una posterior al margen entra", async () => {
    const store = createRevocationStore()
    const revocadaEn = 1_000_000
    store.revocarAcceso("inv", "p1", revocadaEn)
    assert.equal(store.accesoRechazado("inv", "p1", revocadaEn - 1), true)
    assert.equal(store.accesoRechazado("inv", "p1", revocadaEn + MARGEN_RELOJ_MS), true)
    assert.equal(store.accesoRechazado("inv", "p1", revocadaEn + MARGEN_RELOJ_MS + 1), false)
    assert.equal(store.accesoRechazado("inv", "p2", revocadaEn - 1), false)
  })

  test("las marcas vencen: pasado su TTL ya no rechazan", () => {
    let t = 0
    const store = createRevocationStore({ ttlMs: 1000, now: () => t })
    store.revocarSesion("inv", 0)
    assert.equal(store.sesionRechazada("inv", 0), true)
    t = 1001
    store.barrer()
    assert.equal(store.sesionRechazada("inv", 0), false)
    assert.equal(store.tamano(), 0)
  })

  test("revocar-sesion desconecta todas las pestañas; el token anterior no reconecta; la orden es idempotente", async () => {
    const pedidoId = uid("pedido")
    const sub = uid("inv")
    const sid = uid("sid")
    const autAntes = Date.now() - 5000
    const a = await actor(svc, { userType: "invitado", pedidoId, sub, sid, aut: autAntes })
    const b = await actor(svc, { userType: "invitado", pedidoId, sub, sid, aut: autAntes })
    const cortes = [new Promise((r) => a.socket.once("disconnect", r)), new Promise((r) => b.socket.once("disconnect", r))]
    const ordenId = randomUUID()
    assert.equal((await revokeSession(svc, sub, Date.now(), ordenId)).status, 200)
    await Promise.all(cortes)
    const dup = await revokeSession(svc, sub, Date.now(), ordenId)
    assert.deepEqual(await dup.json(), { ok: true, duplicada: true })
    assert.equal((await revokeSession(svc, uid("ausente"))).status, 200)
    const viejo = await token("socket-actor", { sub, userType: "invitado", scopes: [], sid, aut: autAntes })
    await assert.rejects(connect(svc, { token: viejo }), /TOKEN_INVALID/)
  })

  test("una revocación que llega mientras se valida la conexión la rechaza", async () => {
    const sub = uid("inv")
    const s = await startService({
      validateSession: async () => {
        await revokeSession(s, sub)
        return { valid: true }
      },
    })
    const t = await token("socket-actor", { sub, userType: "invitado", scopes: [], sid: uid("sid"), aut: Date.now() - 100 })
    await assert.rejects(connect(s, { token: t }), /TOKEN_INVALID/)
  })

  test("órdenes inválidas: esquema, firma, sobre de publicación y tamaño", async () => {
    assert.equal((await post(svc, "/internal/realtime/revocar", { kind: "revocacion-invitado", accion: "revocar-sesion" })).status, 400)
    assert.equal((await post(svc, "/internal/realtime/revocar", accountEvent("x", "p"))).status, 400)
    const raw = JSON.stringify({ kind: "revocacion-invitado", ordenId: randomUUID(), accion: "revocar-sesion", sub: "inv", revocadaEn: Date.now() })
    const sinFirma = await fetch(svc.baseUrl + "/internal/realtime/revocar", { method: "POST", headers: { "Content-Type": "application/json" }, body: raw })
    assert.equal(sinFirma.status, 401)
    assert.equal((await post(svc, "/internal/realtime/revocar", "x".repeat(3000))).status, 413)
    assert.throws(() => parseRevokeOrder(JSON.stringify({ kind: "revocacion-invitado", ordenId: randomUUID(), accion: "revocar-acceso", sub: "inv", revocadaEn: 1 })))
  })
})

describe("almacén degradado: falla cerrado para invitados, no para cuentas", () => {
  test("al superar el tope se expulsan los invitados conectados y no entran nuevos; la cuenta sigue", async () => {
    const s = await startService({ revocationStore: createRevocationStore({ maxEntries: 2 }) })
    const pedidoId = uid("pedido")
    const g = await actor(s, { userType: "invitado", pedidoId })
    const negocio = await actor(s, { userType: "negocio", pedidoId })
    const negMsgs = collect(negocio.socket, "new-message")
    const corte = new Promise((r) => g.socket.once("disconnect", r))
    await revokeSession(s, uid("inv"))
    await revokeSession(s, uid("inv"))
    await revokeSession(s, uid("inv"))
    await corte
    const t = await token("socket-actor", { sub: uid("inv"), userType: "invitado", scopes: [], sid: uid("sid"), aut: Date.now() })
    await assert.rejects(connect(s, { token: t }), /TOKEN_INVALID/)
    await publish(s, accountEvent(uid("m"), pedidoId))
    await wait(100)
    assert.equal(negMsgs.length, 1)
    negocio.socket.disconnect()
  })
})

describe("H-C4-01: el modo degradado cubre la vida de las credenciales de las órdenes descartadas", () => {
  test("marcas de distintas edades: no sale antes de tiempo aunque vacíe; cada descarte extiende el plazo", () => {
    let t = 0
    const store = createRevocationStore({ ttlMs: 1000, maxEntries: 5, now: () => t })
    for (const sub of ["a", "b", "c"]) store.revocarSesion(sub, t)
    t = 500
    for (const sub of ["d", "e"]) store.revocarSesion(sub, t)
    t = 600
    assert.deepEqual(store.revocarSesion("descartada", t), { registrada: false, degradadoNuevo: true })
    assert.equal(store.sesionRechazada("descartada", t + 5000), true)

    // t=1001: vencen las tres marcas más viejas (quedan 2 < 80 %), pero la orden descartada revocó credenciales que
    // pueden seguir vigentes hasta t=1600: el almacén sigue degradado (antes salía acá).
    t = 1001
    store.barrer()
    assert.equal(store.tamano(), 2)
    assert.equal(store.degradado(), true)
    assert.equal(store.entregaBloqueada("descartada", "p1"), true)

    // Otro descarte (con lugar libre ya no hay descarte: se llena primero) extiende el plazo.
    for (const sub of ["f", "g", "h"]) store.revocarSesion(sub, t)
    assert.equal(store.revocarSesion("descartada-2", t).registrada, false)
    t = 1600
    store.barrer()
    assert.equal(store.degradado(), true, "el segundo descarte (t=1001) protege hasta t=2001")
    t = 2001
    store.barrer()
    assert.equal(store.degradado(), false)
    assert.equal(store.sesionRechazada("descartada", t), false)
  })

  test("sin bajar del 80 % tampoco sale aunque haya pasado el plazo", () => {
    let t = 0
    const store = createRevocationStore({ ttlMs: 1000, maxEntries: 5, now: () => t })
    for (const sub of ["a", "b", "c", "d", "e"]) store.revocarSesion(sub, t)
    store.revocarSesion("x", t)
    t = 999
    for (const sub of ["a", "b", "c", "d"]) store.revocarSesion(sub, t) // renuevan su vencimiento
    t = 1500
    store.barrer()
    assert.equal(store.tamano(), 4)
    assert.equal(store.degradado(), true)
  })
})

describe("«escribiendo…»: identidad neutra, limpieza y varias pestañas", () => {
  test("H-C4-02: detener voluntariamente en una pestaña no apaga el aviso si otra sigue escribiendo", async () => {
    const pedidoId = uid("pedido")
    const sub = uid("inv")
    const sid = uid("sid")
    const a = await actor(svc, { userType: "invitado", pedidoId, sub, sid })
    const b = await actor(svc, { userType: "invitado", pedidoId, sub, sid })
    const negocio = await actor(svc, { userType: "negocio", pedidoId })
    const stops = collect(negocio.socket, "user-stop-typing")
    b.socket.emit("typing", pedidoId)
    a.socket.emit("typing", pedidoId)
    await wait(80)
    a.socket.emit("stop-typing", pedidoId)
    await wait(120)
    assert.equal(stops.length, 0, "la pestaña B sigue escribiendo")
    b.socket.emit("stop-typing", pedidoId)
    await wait(120)
    assert.deepEqual(stops, [{ pedidoId, userId: sub }])
    // Una cuenta con una sola pestaña sigue emitiendo su stop-typing voluntario (aunque no haya escrito antes).
    const gStops = collect(a.socket, "user-stop-typing")
    negocio.socket.emit("stop-typing", pedidoId)
    await wait(120)
    assert.deepEqual(gStops, [{ pedidoId, userId: negocio.sub }])
    for (const s of [a, b, negocio]) s.socket.disconnect()
  })

  test("el invitado sale con su seudónimo y nombre neutro; el negocio le llega; se corta al revocar", async () => {
    const pedidoId = uid("pedido")
    const g = await actor(svc, { userType: "invitado", pedidoId })
    const negocio = await actor(svc, { userType: "negocio", pedidoId })
    const negTyping = collect(negocio.socket, "user-typing")
    const gTyping = collect(g.socket, "user-typing")
    g.socket.emit("typing", pedidoId)
    negocio.socket.emit("typing", pedidoId)
    await wait(100)
    assert.deepEqual(negTyping, [{ pedidoId, userId: g.sub, userType: "invitado", userName: "Invitado" }])
    assert.equal(gTyping.length, 1)
    await revokeAccess(svc, g.sub, pedidoId)
    await wait(60)
    negocio.socket.emit("typing", pedidoId)
    await wait(100)
    assert.equal(gTyping.length, 1)
    g.socket.disconnect()
    negocio.socket.disconnect()
  })

  test("al desconectar se emite user-stop-typing salvo que otra pestaña del mismo actor siga escribiendo", async () => {
    const pedidoId = uid("pedido")
    const sub = uid("inv")
    const sid = uid("sid")
    const a = await actor(svc, { userType: "invitado", pedidoId, sub, sid })
    const b = await actor(svc, { userType: "invitado", pedidoId, sub, sid })
    const negocio = await actor(svc, { userType: "negocio", pedidoId })
    const stops = collect(negocio.socket, "user-stop-typing")
    a.socket.emit("typing", pedidoId)
    b.socket.emit("typing", pedidoId)
    await wait(80)
    a.socket.disconnect()
    await wait(120)
    assert.equal(stops.length, 0, "la pestaña B sigue escribiendo")
    b.socket.disconnect()
    await wait(120)
    assert.deepEqual(stops, [{ pedidoId, userId: sub }])
    negocio.socket.disconnect()
  })

  test("el vencimiento del permiso limpia «escribiendo…» y corta el evento del comprador (G4)", async () => {
    const pedidoId = uid("pedido")
    const g = await actor(svc, { userType: "invitado", pedidoId, capExpiresIn: "2s" })
    const negocio = await actor(svc, { userType: "negocio", pedidoId })
    const stops = collect(negocio.socket, "user-stop-typing")
    const msgs = collect(g.socket, "new-message")
    // 2 s (no 1 s): la expiración del JWT es por segundo; con 1 s la unión puede caer justo en el vencimiento.
    // La emisión de «escribiendo…» se repite para que esté vigente (≤ 3 s) cuando vence el permiso.
    g.socket.emit("typing", pedidoId)
    await wait(1200)
    g.socket.emit("typing", pedidoId)
    await wait(1300)
    assert.deepEqual(stops, [{ pedidoId, userId: g.sub }])
    await publish(svc, compradorEvent(uid("m"), pedidoId, g.sub))
    await wait(100)
    assert.equal(msgs.length, 0)
    g.socket.disconnect()
    negocio.socket.disconnect()
  })
})

describe("tracking prohibido para invitados", () => {
  test("el invitado no recibe ubicación del puente ni del relay", async () => {
    const pedidoId = uid("pedido")
    const g = await actor(svc, { userType: "invitado", pedidoId })
    const loc = collect(g.socket, "repartidor-location")
    await publish(svc, { version: 1, type: "tracking.location.updated", eventId: uid("t"), resourceId: pedidoId, occurredAt: new Date().toISOString(), payload: { pedidoId, lat: -34.6, lng: -58.4, timestamp: new Date().toISOString() } })
    await wait(100)
    assert.equal(loc.length, 0)
    g.socket.disconnect()
  })
})

describe("dos réplicas", () => {
  test("G2 filtra en ambas; G3 sólo actúa en la réplica que recibe la orden", async () => {
    const r1 = svc
    const r2 = await startService()
    const pedidoId = uid("pedido")
    const sub = uid("inv")
    const sid = uid("sid")
    const autAntes = Date.now() - 5000
    const en1 = await actor(r1, { userType: "invitado", pedidoId, sub, sid, aut: autAntes })
    const en2 = await actor(r2, { userType: "invitado", pedidoId, sub, sid, aut: autAntes })
    const m1 = collect(en1.socket, "new-message")
    const m2 = collect(en2.socket, "new-message")
    const rev1 = collect(en1.socket, "acceso-revocado")
    const rev2 = collect(en2.socket, "acceso-revocado")

    await revokeAccess(r1, sub, pedidoId)
    await wait(80)
    assert.equal(rev1.length, 1)
    assert.equal(rev2.length, 0, "la orden no llega a la otra réplica")

    // Después de revocar, el monolito publica con destinatario null (G2): ninguna réplica entrega al invitado.
    await publish(r1, compradorEvent(uid("m"), pedidoId, null))
    await publish(r2, compradorEvent(uid("m"), pedidoId, null))
    await wait(120)
    assert.equal(m1.length + m2.length, 0)
    en1.socket.disconnect()
    en2.socket.disconnect()
  })
})

// La orden G3 no llegó o se perdió: el permiso vigente se consulta por acción. Acá la autoridad es un doble con
// respuestas controladas; el recorrido con la ruta y la base reales está en t7-f19-c6-sockets.integration.test.ts.
describe("H-C6-11: permiso vigente por acción, sin depender de la orden G3", () => {
  const VIGENTE = { valid: true, reason: "active" }
  const REVOCADO = { valid: false, reason: "inactive" }
  const FALLA = { valid: false, reason: "network_or_timeout" }

  test("la consulta empieza después de la acción: nunca se usa una en curso; las que esperan comparten la siguiente", async () => {
    const pendientes = []
    const gate = createGuestAccessGate(() => new Promise((resolve) => pendientes.push(resolve)))
    const orden = []
    const pedir = (n) => gate.verificar("sid", "p").then((r) => orden.push(n + ":" + r))
    const primera = pedir(1)
    const resto = [pedir(2), pedir(3)]
    await wait(5)
    assert.equal(pendientes.length, 1, "una sola consulta en curso")
    pendientes[0](VIGENTE)
    await primera
    await wait(5)
    assert.equal(pendientes.length, 2, "las dos que esperaban comparten una consulta nueva")
    const cuarta = pedir(4) // llega con la segunda ya empezada: espera otra
    pendientes[1](REVOCADO)
    await Promise.all(resto)
    await wait(5)
    assert.equal(pendientes.length, 3)
    pendientes[2](REVOCADO)
    await cuarta
    assert.deepEqual(orden, ["1:vigente", "2:revocado", "3:revocado", "4:revocado"])
    await wait(5)
    assert.equal(gate.tamano(), 0, "no retiene entradas")
  })

  test("una excepción o una respuesta que no afirma el permiso no autoriza ni cuenta como revocación", async () => {
    const respuestas = [() => { throw new Error("x") }, () => null, () => FALLA, () => ({ valid: "true" })]
    const gate = createGuestAccessGate(async () => respuestas.shift()())
    for (let i = 0; i < 4; i++) assert.equal(await gate.verificar("sid", "p"), "indeterminado")
  })

  test("un monolito anterior, que contesta sólo por la sesión, no autoriza el pedido", async () => {
    process.env.REALTIME_SESSION_CHECK_SECRET = "test-only-session-check-secret-0123456789012345"
    process.env.DELIGO_MONOLITH_INTERNAL_URL = "http://monolito.test"
    const cuerpos = []
    const consultar = (respuesta) => checkSessionActive("sid-inv", { familia: "invitado", pedidoId: "p1", fetchImpl: async (_url, init) => {
      cuerpos.push(JSON.parse(init.body))
      return new Response(JSON.stringify(respuesta), { status: 200, headers: { "Content-Type": "application/json" } })
    } })
    try {
      assert.deepEqual(await consultar({ valid: true }), { valid: false, reason: "access_check_unsupported" })
      assert.deepEqual(await consultar({ valid: true, acceso: true }), { valid: true, reason: "active" })
      assert.deepEqual(await consultar({ valid: false, acceso: false }), { valid: false, reason: "inactive" })
    } finally {
      delete process.env.REALTIME_SESSION_CHECK_SECRET
      delete process.env.DELIGO_MONOLITH_INTERNAL_URL
    }
    assert.deepEqual(cuerpos[0], { sid: "sid-inv", familia: "invitado", pedidoId: "p1" })
  })

  test("sin respuesta de la autoridad: nada se emite ni se une, pero el socket no se expulsa y se recupera solo", async () => {
    let respuesta = VIGENTE
    const service = await startService({ validateGuestAccess: async () => respuesta })
    const pedidoId = uid("pedido")
    const g = await actor(service, { userType: "invitado", pedidoId })
    const negocio = await actor(service, { userType: "negocio", pedidoId })
    const alNegocio = collect(negocio.socket, "user-typing")
    const alInvitado = collect(g.socket, "user-typing")
    const revocado = collect(g.socket, "acceso-revocado")
    respuesta = FALLA
    g.socket.emit("typing", pedidoId)
    negocio.socket.emit("typing", pedidoId)
    assert.deepEqual(await g.join(await g.capability()), { ok: false, code: "CAPABILITY_INVALID" })
    await wait(100)
    assert.deepEqual([alNegocio.length, alInvitado.length, revocado.length], [0, 0, 0])
    respuesta = VIGENTE
    g.socket.emit("typing", pedidoId)
    negocio.socket.emit("typing", pedidoId)
    await wait(100)
    assert.deepEqual([alNegocio.length, alInvitado.length], [1, 1])
    g.socket.disconnect()
    negocio.socket.disconnect()
  })

  test("una negativa explícita saca al socket sólo de ese pedido, apaga su «escribiendo…» y le avisa una vez", async () => {
    const revocados = new Set()
    const service = await startService({ validateGuestAccess: async (_sid, pedidoId) => (revocados.has(pedidoId) ? REVOCADO : VIGENTE) })
    const [p1, p2] = [uid("pedido"), uid("pedido")]
    const g = await actor(service, { userType: "invitado", pedidoId: p1 })
    const capP2 = await token("room-capability", { sub: g.sub, userType: "invitado", scopes: ["chat:read", "chat:typing"], sid: g.sid, pedidoId: p2, room: "pedido:" + p2, aut: Date.now() })
    assert.equal((await g.join(capP2)).ok, true)
    const n1 = await actor(service, { userType: "negocio", pedidoId: p1 })
    const n2 = await actor(service, { userType: "negocio", pedidoId: p2 })
    const typing1 = collect(n1.socket, "user-typing")
    const stop1 = collect(n1.socket, "user-stop-typing")
    const typing2 = collect(n2.socket, "user-typing")
    const aviso = collect(g.socket, "acceso-revocado")
    g.socket.emit("typing", p1)
    await wait(80)
    assert.equal(typing1.length, 1)
    revocados.add(p1)
    for (let i = 0; i < 3; i++) g.socket.emit("typing", p1)
    n1.socket.emit("typing", p1)
    await wait(120)
    assert.equal(typing1.length, 1, "ninguna escritura nueva")
    assert.equal(stop1.length, 1, "se apaga la que estaba en pantalla")
    assert.deepEqual(aviso, [{ pedidoId: p1 }])
    g.socket.emit("typing", p2)
    await wait(80)
    assert.equal(typing2.length, 1, "el otro pedido sigue")
    for (const s of [g, n1, n2]) s.socket.disconnect()
  })

  test("carreras: una orden o una desconexión durante la consulta gana sobre una respuesta «vigente»", async () => {
    let liberar = null
    let frenar = false
    const service = await startService({ validateGuestAccess: () => (frenar ? new Promise((r) => { liberar = () => r(VIGENTE) }) : Promise.resolve(VIGENTE)) })
    const pedidoId = uid("pedido")
    const g = await actor(service, { userType: "invitado", pedidoId })
    const negocio = await actor(service, { userType: "negocio", pedidoId })
    const alNegocio = collect(negocio.socket, "user-typing")
    frenar = true
    g.socket.emit("typing", pedidoId)
    await wait(50)
    await revokeAccess(service, g.sub, pedidoId)
    liberar()
    await wait(50)
    assert.equal(alNegocio.length, 0)
    const union = g.join(await g.capability({ aut: Date.now() + MARGEN_RELOJ_MS + 5000 })) // capacidad nueva, posterior a la marca
    await wait(50)
    await revokeAccess(service, g.sub, pedidoId, Date.now() + 60_000) // llega otra orden durante la consulta
    liberar()
    assert.equal((await union).ok, false)
    g.socket.disconnect()
    negocio.socket.disconnect()
  })

  test("las cuentas no consultan el permiso invitado y el cierre repetido de un invitado tiene tope", async () => {
    let consultas = 0
    const service = await startService({ validateGuestAccess: async () => { consultas += 1; return VIGENTE } })
    const pedidoId = uid("pedido")
    const negocio = await actor(service, { userType: "negocio", pedidoId })
    const cliente = await actor(service, { userType: "cliente", pedidoId })
    const alCliente = collect(cliente.socket, "user-typing")
    negocio.socket.emit("typing", pedidoId)
    await wait(60)
    assert.deepEqual([alCliente.length, consultas], [1, 0])
    const g = await actor(service, { userType: "invitado", pedidoId })
    const cierres = collect(negocio.socket, "user-stop-typing")
    for (let i = 0; i < 60; i++) g.socket.emit("stop-typing", pedidoId)
    await wait(200)
    assert.ok(cierres.length <= 30, "tope por socket")
    for (const s of [negocio, cliente, g]) s.socket.disconnect()
  })
})
