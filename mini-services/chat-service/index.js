const { createServer } = require("http")
const { Server } = require("socket.io")
const {
  INTERNAL_PUBLISH_PATH,
  TRACKING_CORRELATION_DEDUPE_TTL_MS,
  createInternalPublishHandler,
  createEventDedupeCache,
  readRawBody,
  trackingCorrelationKey,
} = require("./internal-publish-handler")
const { checkSessionActive } = require("./internal-session-check-client")
const { CONSULTA_CADA_MS, createOpeningGate } = require("./apertura-monolito")
const { createInternalPublishAuth } = require("./internal-publish-auth")
const { COMPRADOR_EVENT_TYPE } = require("./internal-publish-schema")
const {
  INTERNAL_REVOKE_PATH,
  createInternalRevokeHandler,
  createRevocationStore,
} = require("./invitado-revocacion")
const { createGuestAccessGate } = require("./invitado-acceso-vigente")

// T7-F19-C4: "invitado" es el comprador sin cuenta. Sólo chat:read y chat:typing; nunca tracking ni relays
// heredados; recibe contenido privado sólo por el evento del comprador (destinatario vigente, sin marca).
const ALLOWED_USER_TYPES = new Set(["cliente", "negocio", "repartidor", "invitado"])
const INVITADO_SCOPES = new Set(["chat:read", "chat:typing"])
const ESCRITURA_VIGENTE_MS = 3000
const ALLOWED_SCOPES = new Set(["chat:read", "chat:typing", "tracking:watch", "tracking:publish"])
const ORDER_ID_PATTERN = /^[^:]{1,128}$/

const AUTH_REJECT_CODES = {
  INVALID: "TOKEN_INVALID",
  EXPIRED: "TOKEN_EXPIRED",
  CAPABILITY: "CAPABILITY_INVALID",
}

function getAllowedOrigins() {
  const configured = process.env.REALTIME_ALLOWED_ORIGINS || process.env.CLIENT_URLS || process.env.CLIENT_URL || ""
  const origins = configured.split(",").map((value) => value.trim()).filter(Boolean)

  if (process.env.NODE_ENV === "development") {
    origins.push("http://localhost:3000", "http://127.0.0.1:3000")
  }

  return [...new Set(origins)]
}

function getTokenSecret() {
  const secret = process.env.REALTIME_SOCKET_TOKEN_SECRET?.trim()
  if (!secret || secret.length < 32) return null
  return new TextEncoder().encode(secret)
}

function getExpectedKeyId() {
  return process.env.REALTIME_KEY_ID?.trim() || null
}

let josePromise
function getJose() {
  josePromise ||= import("jose")
  return josePromise
}

async function verifySignedToken(token, expectedKind) {
  if (typeof token !== "string" || token.length < 32 || token.length > 4096) {
    throw new Error(AUTH_REJECT_CODES.INVALID)
  }

  const secret = getTokenSecret()
  if (!secret) throw new Error("REALTIME_SOCKET_TOKEN_SECRET_MISSING")

  const { jwtVerify } = await getJose()
  let verified
  try {
    verified = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: "deligo-next",
      audience: "deligo-chat-service",
    })
  } catch (error) {
    if (error?.code === "ERR_JWT_EXPIRED" || error?.name === "JWTExpired") {
      throw new Error(AUTH_REJECT_CODES.EXPIRED)
    }
    throw error
  }

  const { payload, protectedHeader } = verified

  const expectedKeyId = getExpectedKeyId()
  if (expectedKeyId && protectedHeader.kid !== expectedKeyId) {
    throw new Error(AUTH_REJECT_CODES.INVALID)
  }

  if (payload.kind !== expectedKind) throw new Error(AUTH_REJECT_CODES.INVALID)
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error(AUTH_REJECT_CODES.INVALID)
  if (!ALLOWED_USER_TYPES.has(payload.userType)) throw new Error(AUTH_REJECT_CODES.INVALID)
  if (typeof payload.sid !== "string" || !payload.sid) throw new Error(AUTH_REJECT_CODES.INVALID)
  if (typeof payload.jti !== "string" || !payload.jti) throw new Error(AUTH_REJECT_CODES.INVALID)
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) throw new Error(AUTH_REJECT_CODES.INVALID)
  if (!Array.isArray(payload.scopes) || payload.scopes.some((scope) => !ALLOWED_SCOPES.has(scope))) {
    throw new Error(AUTH_REJECT_CODES.INVALID)
  }
  if (payload.userType === "invitado") {
    // `aut`: instante (ms, reloj del monolito) tomado ANTES de consultar el permiso. Lo comparan las marcas.
    if (!Number.isSafeInteger(payload.aut) || payload.aut <= 0) throw new Error(AUTH_REJECT_CODES.INVALID)
    if (payload.scopes.some((scope) => !INVITADO_SCOPES.has(scope))) throw new Error(AUTH_REJECT_CODES.INVALID)
  }

  if (expectedKind === "room-capability") {
    if (typeof payload.pedidoId !== "string" || !ORDER_ID_PATTERN.test(payload.pedidoId)) {
      throw new Error(AUTH_REJECT_CODES.CAPABILITY)
    }
    if (payload.room !== `pedido:${payload.pedidoId}`) throw new Error(AUTH_REJECT_CODES.CAPABILITY)
  }

  return payload
}

function createMetrics() {
  return {
    activeConnections: 0,
    authRejects: 0,
    roomJoins: 0,
    roomRejects: 0,
    rateLimitedEvents: 0,
  }
}

function createRateLimiter(maxEvents, windowMs) {
  const timestamps = []
  return {
    allow() {
      const now = Date.now()
      while (timestamps.length && timestamps[0] <= now - windowMs) timestamps.shift()
      if (timestamps.length >= maxEvents) return false
      timestamps.push(now)
      return true
    },
  }
}

function ack(acknowledgement, payload) {
  if (typeof acknowledgement === "function") acknowledgement(payload)
}

function roomForPedido(pedidoId) {
  return `pedido:${pedidoId}`
}

function getAuthorizedRoom(user, pedidoId, requiredScope) {
  const room = roomForPedido(pedidoId)
  const grant = user.roomGrants.get(room)
  if (!grant || grant.exp <= Math.floor(Date.now() / 1000)) {
    if (grant) removeRoomGrant(user, room)
    return null
  }
  if (requiredScope && !grant.scopes.has(requiredScope)) return null
  return room
}

// Enumerates, across all connected sockets, those currently holding a
// non-expired grant for `room` that includes `requiredScope` — the
// recipient-side counterpart to getAuthorizedRoom's sender-side check, used
// by the Internal Publish Bridge so a socket physically joined to a pedido
// room (e.g. a repartidor with only tracking:publish) cannot receive an
// event it was never granted the scope to read.
function getAuthorizedRecipientSockets(connectedUsers, room, requiredScope, filter) {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const socketIds = []
  for (const [socketId, recipient] of connectedUsers) {
    const grant = recipient.roomGrants.get(room)
    if (!grant || grant.exp <= nowSeconds) continue
    if (requiredScope && !grant.scopes.has(requiredScope)) continue
    if (filter && !filter(recipient)) continue
    socketIds.push(socketId)
  }
  return socketIds
}

function removeRoomGrant(user, room, options = {}) {
  const grant = user.roomGrants.get(room)
  if (!grant) return
  // T7-F19-C4: al perder la sala (salida, vencimiento, revocación o desconexión) se limpia «escribiendo…».
  if (!options.silent && typeof user.onRoomRemoved === "function") user.onRoomRemoved(room)
  clearTimeout(grant.expiryTimer)
  user.roomGrants.delete(room)
  user.rooms.delete(room)
  user.socket.leave(room)
}

function setRoomGrant(user, room, scopes, exp) {
  removeRoomGrant(user, room, { silent: true })
  const expiryTimer = setTimeout(() => removeRoomGrant(user, room), Math.max(0, exp * 1000 - Date.now()))
  expiryTimer.unref?.()
  user.rooms.add(room)
  user.roomGrants.set(room, { scopes, exp, expiryTimer })
  user.socket.join(room)
}

function canUseScope(userType, scope) {
  if (userType === "repartidor") return scope === "tracking:publish"
  if (userType === "cliente") return scope !== "tracking:publish"
  if (userType === "negocio") return scope === "chat:read" || scope === "chat:typing"
  if (userType === "invitado") return INVITADO_SCOPES.has(scope)
  return false
}

// Relay heredado (navegador → servicio). T7-F19-C3-A0 (§3.7): el navegador no es autoridad sobre adjuntos, así que
// este camino sólo reenvía texto con la proyección permitida (sin URLs ni clienteId, adjunto null). Un mensaje con
// adjunto llega por el puente interno del servidor o por la resincronización.
function sanitizeLegacyMessage(message, pedidoId, actor) {
  if (!message || typeof message !== "object") return null
  const text = typeof message.texto === "string" ? message.texto.slice(0, 10000) : ""
  const clean = {
    id: typeof message.id === "string" ? message.id.slice(0, 128) : undefined,
    pedidoId,
    remitente: actor.userType === "cliente" ? "cliente" : "vendedor",
    texto: text,
    leido: Boolean(message.leido),
    fecha: typeof message.fecha === "string" ? message.fecha : new Date().toISOString(),
    adjunto: null,
  }
  if (!clean.texto) return null
  return clean
}

function locationPayload(data) {
  if (!data || typeof data !== "object") return null
  if (typeof data.pedidoId !== "string" || !ORDER_ID_PATTERN.test(data.pedidoId)) return null
  if (!Number.isFinite(data.lat) || !Number.isFinite(data.lng)) return null
  if (data.lat < -90 || data.lat > 90 || data.lng < -180 || data.lng > 180) return null
  const timestamp = typeof data.timestamp === "string" && data.timestamp.length <= 80
    ? data.timestamp
    : new Date().toISOString()
  return { pedidoId: data.pedidoId, lat: data.lat, lng: data.lng, timestamp }
}

function createChatService(options = {}) {
  const port = options.port ?? process.env.PORT ?? 3003
  // Connect-time session validation authority (Phase B). Default is the real
  // HMAC-signed call to the monolith's internal session-check endpoint
  // (Phase A, already deployed); tests inject a stub so the 12 pre-existing
  // auth/room tests never depend on network or a real secret (see
  // test/security.test.js#before()).
  const validateSession = options.validateSession || checkSessionActive
  // T7-F19-C6 (H-C6-11): permiso vigente de un invitado sobre un pedido (misma autoridad, consulta por acción).
  const validateGuestAccess = options.validateGuestAccess ||
    ((sid, pedidoId) => checkSessionActive(sid, { familia: "invitado", pedidoId }))
  const guestAccess = createGuestAccessGate(validateGuestAccess)
  const allowedOrigins = getAllowedOrigins()
  const metrics = createMetrics()
  const connectedUsers = new Map()
  // Shared across the Internal Publish Bridge and the legacy message-sent
  // relay so both producer paths for the same logical event (keyed by
  // "<eventType>:<id>") deliver exactly once, regardless of which arrives
  // first — see the message-sent handler below.
  const eventDedupe = createEventDedupeCache()
  // Shared with the Internal Publish Bridge (see internal-publish-handler.js)
  // for bounded best-effort Tracking cross-path correlation — deliberately a
  // separate instance/TTL from eventDedupe above, never reused for it.
  const trackingCorrelationDedupe = createEventDedupeCache(TRACKING_CORRELATION_DEDUPE_TTL_MS)
  const startedAt = Date.now()
  let internalPublishHandler
  // T7-F19-C4: marcas de revocación del comprador invitado (memoria acotada, ver invitado-revocacion.js).
  const revocations = options.revocationStore || createRevocationStore()
  const sweepTimer = setInterval(() => revocations.barrer(), 30000)
  sweepTimer.unref?.()
  let internalRevokeHandler
  // T7-F19-C7: servidor principal cerrado (base sin comprobar o en recuperación). Corta todos los sockets y no admite otros.
  const opening = createOpeningGate({
    consultar: options.consultarApertura,
    now: options.now,
    alCerrar: () => io.disconnectSockets(true),
  })
  const openingTimer = setInterval(() => void opening.comprobar(), options.consultaAperturaMs ?? CONSULTA_CADA_MS)
  openingTimer.unref?.()

  const httpServer = createServer((req, res) => {
    const url = req.url || ""
    if (url === "/" || url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({
        ok: true,
        service: "deligo-chat",
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      }))
      return
    }
    const requestPath = new URL(url, "http://127.0.0.1").pathname
    if (requestPath === INTERNAL_PUBLISH_PATH) {
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ ok: false, error: "Method not allowed" }))
        return
      }
      if (!internalPublishHandler || opening.estaCerrado()) {
        res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ ok: false, error: "Internal publish unavailable" }))
        return
      }
      void internalPublishHandler(req, res)
      return
    }
    if (requestPath === INTERNAL_REVOKE_PATH) {
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ ok: false }))
        return
      }
      void internalRevokeHandler(req, res)
      return
    }
    if (url.startsWith("/socket.io")) return
    res.writeHead(404, { "Content-Type": "text/plain" })
    res.end("Not found")
  })

  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || !allowedOrigins.includes(origin)) {
          console.warn(`[Chat] CORS blocked category=${origin ? "origin_not_allowed" : "origin_missing"}`)
          return callback(new Error("Origin not allowed"), false)
        }
        return callback(null, true)
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    connectTimeout: 45000,
    allowEIO3: true,
  })

  const pedidoOfRoom = (room) => room.slice("pedido:".length)
  // Cuentas: nunca un socket invitado (H2: relay heredado, messages-read, chat.message.created de cuentas, tracking).
  const accountsOnly = (recipient) => recipient.actor.userType !== "invitado"
  // «Escribiendo…»: cuentas, o un invitado sin marca de revocación sobre esa sala (ni almacén degradado).
  const typingRecipient = (room) => (recipient) =>
    recipient.actor.userType !== "invitado" || !revocations.entregaBloqueada(recipient.actor.userId, pedidoOfRoom(room))
  // Evento del comprador: sólo el invitado destinatario vigente, sin marca y con el almacén sano.
  const compradorRecipient = (room, destinatario) => (recipient) =>
    recipient.actor.userType === "invitado" &&
    destinatario !== null &&
    recipient.actor.userId === destinatario &&
    !revocations.entregaBloqueada(recipient.actor.userId, pedidoOfRoom(room))

  internalPublishHandler = createInternalPublishHandler({
    io,
    eventDedupe,
    trackingCorrelationDedupe,
    getRecipientSockets: (room, requiredScope, envelope) =>
      getAuthorizedRecipientSockets(
        connectedUsers,
        room,
        requiredScope,
        envelope && envelope.type === COMPRADOR_EVENT_TYPE ? compradorRecipient(room, envelope.destinatario) : accountsOnly
      ),
  })

  // T7-F19-C6 (H-C6-11): ejecuta `accion` sólo si el invitado conserva el permiso según una consulta posterior a esta
  // llamada, y si después de esperarla el socket sigue en la sala y sin marca. Una negativa explícita lo saca de esa
  // sala con el mismo aviso que la orden G3; sus otros pedidos no cambian.
  async function withGuestAccess(user, room, accion) {
    const pedidoId = pedidoOfRoom(room)
    const permiso = await guestAccess.verificar(user.actor.sid, pedidoId)
    if (!user.roomGrants.has(room)) return
    if (permiso === "revocado") {
      removeRoomGrant(user, room)
      user.socket.emit("acceso-revocado", { pedidoId })
      console.log("[Chat] guest_expelled reason=access_not_current")
      return
    }
    if (permiso !== "vigente" || !getAuthorizedRoom(user, pedidoId, "chat:typing")) return
    if (revocations.entregaBloqueada(user.actor.userId, pedidoId)) return
    accion()
  }

  // «Escribiendo…» y su cierre: a las cuentas, en el acto; a un invitado, con su permiso vigente comprobado.
  function deliverTyping(user, room, event, payload) {
    for (const socketId of getAuthorizedRecipientSockets(connectedUsers, room, "chat:typing", typingRecipient(room))) {
      if (socketId === user.socketId) continue
      const recipient = connectedUsers.get(socketId)
      if (recipient.actor.userType !== "invitado") io.to(socketId).emit(event, payload)
      else void withGuestAccess(recipient, room, () => io.to(socketId).emit(event, payload))
    }
  }

  function emitStopTyping(user, room) {
    deliverTyping(user, room, "user-stop-typing", { pedidoId: pedidoOfRoom(room), userId: user.actor.userId })
  }

  // Limpia «escribiendo…» de un socket en una sala: emite user-stop-typing sólo si ningún otro socket del mismo actor
  // (otra pestaña) escribió en esa sala en los últimos 3 s.
  // `voluntaria` (stop-typing del propio socket, H-C4-02): emite aunque el socket no tenga una escritura vigente
  // registrada, pero tampoco si otra pestaña del mismo actor sigue escribiendo.
  function clearTyping(user, room, options = {}) {
    const lastAt = user.typing.get(room)
    if (lastAt === undefined && !options.voluntaria) return
    user.typing.delete(room)
    const now = Date.now()
    if (!options.voluntaria && now - lastAt > ESCRITURA_VIGENTE_MS) return
    for (const other of connectedUsers.values()) {
      if (other === user || other.actor.userType !== user.actor.userType || other.actor.userId !== user.actor.userId) continue
      const otherAt = other.typing.get(room)
      if (otherAt !== undefined && now - otherAt <= ESCRITURA_VIGENTE_MS) return
    }
    emitStopTyping(user, room)
  }

  function expelGuest(user, reason) {
    for (const room of [...user.rooms]) removeRoomGrant(user, room)
    user.socket.emit("sesion-revocada", {})
    user.socket.disconnect(true)
    console.log("[Chat] guest_expelled reason=" + reason)
  }

  // Órdenes G3 en esta réplica. Idempotente: sin permiso o sin sockets, no hace nada.
  function applyRevocation(order, { degradadoNuevo }) {
    let affected = 0
    for (const user of [...connectedUsers.values()]) {
      if (user.actor.userType !== "invitado") continue
      if (degradadoNuevo) {
        expelGuest(user, "store_full")
        affected += 1
        continue
      }
      if (user.actor.userId !== order.sub) continue
      if (order.accion === "revocar-acceso") {
        const room = roomForPedido(order.pedidoId)
        if (!user.roomGrants.has(room)) continue
        removeRoomGrant(user, room)
        user.socket.emit("acceso-revocado", { pedidoId: order.pedidoId })
        affected += 1
      } else {
        expelGuest(user, "session_revoked")
        affected += 1
      }
    }
    return affected
  }

  internalRevokeHandler = createInternalRevokeHandler({
    auth: options.revokeAuth || createInternalPublishAuth(),
    store: revocations,
    aplicar: applyRevocation,
    readRawBody,
  })

  io.use(async (socket, next) => {
    if (opening.estaCerrado()) {
      metrics.authRejects += 1
      return next(new Error("TOKEN_INVALID"))
    }
    try {
      const token = socket.handshake.auth?.token
      // 1-3) local JWT verify (signature/issuer/audience/kind/exp, jose) —
      // never spend the internal network call on a token that is already
      // cryptographically invalid or expired (Stage2 CONNECT_VALIDATION_ORDER).
      const claims = await verifySignedToken(token, "socket-actor")

      // 4-5) sid is already claims-verified; ask the Phase A authority
      // whether the Sesion it names is still active. Exactly one call per
      // connection attempt (never per event) — see EXISTING_SOCKET/CACHE
      // invariants in codex-reports.
      const sessionResult = await validateSession(claims.sid, claims.userType === "invitado" ? { familia: "invitado" } : undefined)
      if (!sessionResult || sessionResult.valid !== true) {
        metrics.authRejects += 1
        const category =
          sessionResult && typeof sessionResult.reason === "string" ? sessionResult.reason : "unknown"
        console.warn(`[Chat] socket_auth_rejected category=SESSION_INVALID reason=${category}`)
        // Client always sees the same generic code as any other invalid
        // token — never the internal reason (config/HTTP/timeout/session
        // state), so a rejected reconnect cannot be used to probe why.
        return next(new Error("TOKEN_INVALID"))
      }

      // T7-F19-C4: una autorización tomada antes de revocar la sesión no conecta (ni con el almacén degradado).
      if (claims.userType === "invitado" && revocations.sesionRechazada(claims.sub, claims.aut)) {
        metrics.authRejects += 1
        console.warn("[Chat] socket_auth_rejected category=GUEST_REVOKED")
        return next(new Error("TOKEN_INVALID"))
      }

      // T7-F19-C7: pudo cerrarse mientras se validaba la sesión.
      if (opening.estaCerrado()) return next(new Error("TOKEN_INVALID"))

      // 6) accept only after both checks pass.
      socket.data.actor = {
        aut: claims.aut,
        userId: claims.sub,
        userType: claims.userType,
        scopes: new Set(claims.scopes),
        sid: claims.sid,
        jti: claims.jti,
        tokenExp: claims.exp,
      }
      return next()
    } catch (error) {
      metrics.authRejects += 1
      const message = error?.message === "TOKEN_EXPIRED" ? AUTH_REJECT_CODES.EXPIRED : "TOKEN_INVALID"
      console.warn(`[Chat] socket_auth_rejected category=${message}`)
      return next(new Error(message))
    }
  })

  io.on("connection", (socket) => {
    const actor = socket.data.actor
    // T7-F19-C4 (H1): una revocación que llegó entre la validación de io.use y este registro también corta. La
    // comprobación y el registro ocurren en el mismo tramo síncrono.
    if (actor.userType === "invitado" && revocations.sesionRechazada(actor.userId, actor.aut)) {
      metrics.authRejects += 1
      socket.emit("sesion-revocada", {})
      socket.disconnect(true)
      return
    }
    const personalRoom = `user:${actor.userType}:${actor.userId}`
    const user = {
      socketId: socket.id,
      socket,
      actor,
      rooms: new Set(),
      roomGrants: new Map(),
      typing: new Map(),
      limiters: {
        join: createRateLimiter(20, 60000),
        typing: createRateLimiter(30, 10000),
        stopTyping: createRateLimiter(30, 10000),
        message: createRateLimiter(30, 60000),
        location: createRateLimiter(30, 60000),
      },
    }
    user.onRoomRemoved = (room) => clearTyping(user, room)
    connectedUsers.set(socket.id, user)
    metrics.activeConnections = connectedUsers.size
    socket.join(personalRoom)
    const actorExpiryTimer = setTimeout(() => {
      if (!socket.connected) return
      socket.emit("realtime-auth-expired", { code: AUTH_REJECT_CODES.EXPIRED })
      socket.disconnect(true)
    }, Math.max(0, actor.tokenExp * 1000 - Date.now()))
    actorExpiryTimer.unref?.()
    console.log(`[Chat] socket_connected role=${actor.userType} active=${metrics.activeConnections}`)

    socket.on("join-order-room", async (capability, acknowledgement) => {
      if (!user.limiters.join.allow()) {
        metrics.rateLimitedEvents += 1
        metrics.roomRejects += 1
        ack(acknowledgement, { ok: false, code: "RATE_LIMITED" })
        return
      }

      try {
        const claims = await verifySignedToken(capability, "room-capability")
        const room = roomForPedido(claims.pedidoId)
        const scopes = new Set(claims.scopes)
        const identityMatches = claims.sub === actor.userId && claims.userType === actor.userType && claims.sid === actor.sid
        const scopesAllowed = [...scopes].every((scope) => canUseScope(actor.userType, scope))
        if (!identityMatches || claims.room !== room || !scopes.size || !scopesAllowed) throw new Error(AUTH_REJECT_CODES.CAPABILITY)
        // T7-F19-C4 (H1): sin await entre la última comprobación de marcas y setRoomGrant. Una capacidad autorizada antes de una
        // orden G3 (aut <= revocación + margen) no vuelve a unir el socket, aunque se firmara después.
        if (actor.userType === "invitado" && revocations.accesoRechazado(actor.userId, claims.pedidoId, claims.aut)) {
          throw new Error(AUTH_REJECT_CODES.CAPABILITY)
        }

        // T7-F19-C6 (H-C6-11): la capacidad prueba un permiso pasado; unirse exige el vigente. Una negativa explícita
        // saca además al socket si ya estaba en la sala. Las marcas se vuelven a mirar después de esperar.
        if (actor.userType === "invitado") {
          const permiso = await guestAccess.verificar(actor.sid, claims.pedidoId)
          if (permiso === "revocado" && user.roomGrants.has(room)) {
            removeRoomGrant(user, room)
            socket.emit("acceso-revocado", { pedidoId: claims.pedidoId })
          }
          if (permiso !== "vigente" || !connectedUsers.has(socket.id) || claims.exp <= Math.floor(Date.now() / 1000) ||
              revocations.accesoRechazado(actor.userId, claims.pedidoId, claims.aut)) {
            throw new Error(AUTH_REJECT_CODES.CAPABILITY)
          }
        }

        setRoomGrant(user, room, scopes, claims.exp)
        metrics.roomJoins += 1
        ack(acknowledgement, { ok: true, room, scopes: [...scopes] })
      } catch (error) {
        metrics.roomRejects += 1
        const code = error?.message === AUTH_REJECT_CODES.EXPIRED ? AUTH_REJECT_CODES.EXPIRED : "CAPABILITY_INVALID"
        ack(acknowledgement, { ok: false, code })
      }
    })

    socket.on("join-room", (_pedidoId, acknowledgement) => {
      metrics.roomRejects += 1
      ack(acknowledgement, { ok: false, code: "CAPABILITY_INVALID" })
    })

    socket.on("leave-order-room", (pedidoId, acknowledgement) => {
      if (typeof pedidoId !== "string" || !ORDER_ID_PATTERN.test(pedidoId)) {
        ack(acknowledgement, { ok: false, code: "ROOM_FORBIDDEN" })
        return
      }
      const room = getAuthorizedRoom(user, pedidoId)
      if (!room) {
        ack(acknowledgement, { ok: false, code: "ROOM_FORBIDDEN" })
        return
      }
      removeRoomGrant(user, room)
      ack(acknowledgement, { ok: true, room })
    })

    socket.on("leave-all-rooms", () => {
      for (const room of [...user.rooms]) removeRoomGrant(user, room)
    })

    socket.on("message-sent", (data) => {
      if (!user.limiters.message.allow()) {
        metrics.rateLimitedEvents += 1
        return
      }
      if (!data || typeof data.pedidoId !== "string") return
      const room = getAuthorizedRoom(user, data.pedidoId, "chat:read")
      if (!room || (actor.userType !== "cliente" && actor.userType !== "negocio")) return
      const message = sanitizeLegacyMessage(data.message, data.pedidoId, actor)
      if (!message) return

      // Cross-path dedupe with the Internal Publish Bridge: a stale/cached
      // browser client can still emit this legacy event even after a
      // server-authoritative chat.message.created publish has already
      // delivered the same message.id. Sharing the same eventDedupe instance
      // (and the same logical key format the bridge uses) means whichever
      // path claims the key first performs the relay, and the other becomes
      // a silent no-op — while still allowing this legacy path to act as the
      // realtime fallback if the bridge publish ever fails (its own failure
      // handling already releases the claim, see internal-publish-handler.js).
      const dedupeKey = message.id ? "chat.message.created:" + message.id : null
      if (dedupeKey && !eventDedupe.claim(dedupeKey)) return

      // Recipient-scope filtering (Capability Revocation Hardening REV1_B):
      // physical room membership alone is not receive authority — a socket
      // that lost chat:read but still holds a grant for another scope on
      // this same physical room (e.g. tracking:watch) must not receive
      // message content. Reuses the same helper already relied on by the
      // Internal Publish Bridge and the location-update relay below.
      const recipientSocketIds = getAuthorizedRecipientSockets(connectedUsers, room, "chat:read")
      // Same partial-fan-out safeguard as the Internal Publish Bridge (see
      // internal-publish-handler.js): only release the claim if this relay
      // delivered to nobody at all, so a mid-loop failure can never cause a
      // recipient who already received the event to receive it again.
      let deliveredCount = 0
      try {
        for (const socketId of recipientSocketIds) {
          if (socketId === socket.id) continue
          const recipient = connectedUsers.get(socketId)
          // H2: el invitado nunca recibe el relay heredado (su contenido sólo llega por el evento del comprador).
          if (!recipient || recipient.actor.userType === "repartidor" || recipient.actor.userType === "invitado") continue
          io.to(socketId).emit("new-message", message)
          deliveredCount += 1
        }
      } catch {
        if (dedupeKey && deliveredCount === 0) eventDedupe.release(dedupeKey)
      }
    })

    socket.on("typing", (pedidoId) => {
      if (!user.limiters.typing.allow()) {
        metrics.rateLimitedEvents += 1
        return
      }
      if (typeof pedidoId !== "string") return
      const room = getAuthorizedRoom(user, pedidoId, "chat:typing")
      if (!room) return
      if (actor.userType === "invitado" && revocations.entregaBloqueada(actor.userId, pedidoId)) return
      // El invitado sale con su seudónimo (userId = sub) y un nombre neutro: ningún identificador de sesión.
      const payload = {
        pedidoId,
        userId: actor.userId,
        userType: actor.userType,
        userName: actor.userType === "invitado" ? "Invitado" : "Usuario",
      }
      // Recipient-scope filtering (REV1_B) — see message-sent above.
      const relay = () => {
        user.typing.set(room, Date.now())
        deliverTyping(user, room, "user-typing", payload)
      }
      if (actor.userType === "invitado") void withGuestAccess(user, room, relay)
      else relay()
    })

    socket.on("stop-typing", (pedidoId) => {
      if (typeof pedidoId !== "string") return
      const room = getAuthorizedRoom(user, pedidoId, "chat:typing")
      if (!room) return
      // H-C4-02: misma regla de varias pestañas que la limpieza (recipient-scope filtering REV1_B en emitStopTyping).
      if (actor.userType !== "invitado") {
        clearTyping(user, room, { voluntaria: true })
        return
      }
      // Cada cierre de un invitado consulta el permiso: con el mismo tope que «escribiendo…».
      if (!user.limiters.stopTyping.allow()) {
        metrics.rateLimitedEvents += 1
        return
      }
      void withGuestAccess(user, room, () => clearTyping(user, room, { voluntaria: true }))
    })

    socket.on("mark-read", (pedidoId) => {
      if (typeof pedidoId !== "string") return
      // H2: el invitado marca leídos sólo por HTTP; tampoco recibe messages-read.
      if (actor.userType === "invitado") return
      const room = getAuthorizedRoom(user, pedidoId, "chat:read")
      if (!room) return
      const payload = {
        pedidoId,
        readBy: actor.userId,
        userType: actor.userType,
      }
      // Recipient-scope filtering (REV1_B) — see message-sent above.
      for (const socketId of getAuthorizedRecipientSockets(connectedUsers, room, "chat:read", accountsOnly)) {
        if (socketId === socket.id) continue
        io.to(socketId).emit("messages-read", payload)
      }
    })

    socket.on("location-update", (data) => {
      // Security gates first, in the same order/shape as before this
      // migration — none of them may be bypassed to reach the correlation
      // claim below, so an unauthorized/invalid/rate-limited/wrong-scope
      // event can never poison the shared correlation key space.
      if (!user.limiters.location.allow()) {
        metrics.rateLimitedEvents += 1
        return
      }
      if (actor.userType !== "repartidor") return
      const location = locationPayload(data)
      if (!location) return
      const room = getAuthorizedRoom(user, location.pedidoId, "tracking:publish")
      if (!room) return

      // Stale-PWA compatibility for the server-authoritative Tracking
      // producer (see route.ts): bounded best-effort correlation shared with
      // the Internal Publish Bridge, keyed by the physical GPS sample so
      // whichever path claims pedidoId+lat+lng first performs the relay —
      // see internal-publish-handler.js for the TTL/key rationale. This is
      // NOT exact dedupe: a legacy emit arriving after the TTL can still
      // reach recipients (Tracking Focal Design Correction #2).
      const correlationKey = trackingCorrelationKey(location.pedidoId, location.lat, location.lng)
      if (!trackingCorrelationDedupe.claim(correlationKey)) return

      // D-C2-6: nunca ubicación a un invitado (por scope y por familia).
      const recipientSocketIds = getAuthorizedRecipientSockets(connectedUsers, room, "tracking:watch", accountsOnly)
      // Same partial-fan-out safeguard as the Internal Publish Bridge: only
      // release the claim if this relay delivered to nobody at all.
      let deliveredCount = 0
      try {
        for (const socketId of recipientSocketIds) {
          io.to(socketId).emit("repartidor-location", location)
          deliveredCount += 1
        }
        // Zero authorized recipients (no throw) means nothing was actually
        // delivered — see internal-publish-handler.js for why releasing the
        // claim here is safe and avoids suppressing a later, genuinely
        // useful cross-path delivery once a watcher reconnects within the
        // TTL (Focal Precommit Review, zero-recipient cross-path race).
        if (deliveredCount === 0) trackingCorrelationDedupe.release(correlationKey)
      } catch {
        if (deliveredCount === 0) trackingCorrelationDedupe.release(correlationKey)
      }
    })

    socket.on("disconnect", (reason) => {
      clearTimeout(actorExpiryTimer)
      for (const room of [...user.rooms]) removeRoomGrant(user, room)
      connectedUsers.delete(socket.id)
      metrics.activeConnections = connectedUsers.size
      console.log(`[Chat] socket_disconnected reason=${reason} active=${metrics.activeConnections}`)
    })

    socket.on("error", () => {
      console.warn("[Chat] socket_error")
    })
  })

  return {
    io,
    httpServer,
    metrics,
    allowedOrigins,
    listen(callback) {
      return httpServer.listen(port, "0.0.0.0", callback)
    },
    revocations,
    opening,
    async close() {
      clearInterval(sweepTimer)
      clearInterval(openingTimer)
      io.disconnectSockets(true)
      await new Promise((resolve) => httpServer.close(resolve))
    },
  }
}

if (require.main === module) {
  const service = createChatService()
  service.listen(() => {
    console.log(`[Chat] deligo-chat listening on port ${process.env.PORT || 3003}`)
  })
}

module.exports = {
  createChatService,
  verifySignedToken,
  normalizeAllowedOrigins: getAllowedOrigins,
  sanitizeLegacyMessage,
}
