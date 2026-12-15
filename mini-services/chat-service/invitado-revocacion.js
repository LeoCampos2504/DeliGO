// T7-F19-C4: revocación desde el servidor para el comprador invitado (diseño C4 §4.3 y §4.6).
//
// - Marcas de revocación por (sub, pedido) y por sub: rechazan todo token o capacidad cuya autorización (`aut`, ms,
//   tomado por el monolito ANTES de consultar el permiso) sea anterior o igual a la revocación más un margen de reloj.
//   Una autorización consultada antes de la revocación nunca recupera el acceso aunque su firma sea posterior.
// - Memoria acotada: cada marca vive MARCA_TTL_MS (vida máxima del token más margen) y hay un tope. Con el tope
//   alcanzado el almacén queda «degradado»: el servicio falla cerrado para TODOS los sockets invitados (conexión,
//   unión, emisión y recepción) hasta que el barrido baje la ocupación; las cuentas no se ven afectadas.
// - Órdenes internas `revocar-acceso` y `revocar-sesion`, con HMAC (el mismo autenticador del puente), cuerpo pequeño,
//   esquema estricto, límite por segundo y deduplicación acotada por `ordenId`.

const MARGEN_RELOJ_MS = 2000
const MARCA_TTL_MS = 120_000 + MARGEN_RELOJ_MS + 13_000
const MAX_MARCAS = 5000
const SALIDA_DEGRADADO = 0.8
const INTERNAL_REVOKE_PATH = "/internal/realtime/revocar"
const REVOKE_BODY_LIMIT_BYTES = 2048
const REVOKE_RATE_PER_SECOND = 50
const ORDEN_DEDUPE_MAX = 5000
const IDENT = /^[A-Za-z0-9_-]{1,128}$/
const ORDER_ID_PATTERN = /^[^:]{1,128}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function createRevocationStore(options = {}) {
  const ttlMs = options.ttlMs ?? MARCA_TTL_MS
  const maxEntries = options.maxEntries ?? MAX_MARCAS
  const margenMs = options.margenMs ?? MARGEN_RELOJ_MS
  const now = options.now ?? (() => Date.now())
  // clave → { revocadaEn, vence }
  const marcas = new Map()
  let degradado = false
  // H-C4-01: una orden descartada por saturación no deja marca; su protección es el modo degradado, que se mantiene
  // al menos hasta que vencen todas las credenciales que esa orden revocaba (la vida de una marca, 135 s, cubre el
  // token y la sala de 120 s más el margen de reloj). Cada descarte extiende el plazo.
  let degradadoHasta = 0

  function barrer() {
    const t = now()
    for (const [clave, marca] of marcas) if (marca.vence <= t) marcas.delete(clave)
    if (degradado && t >= degradadoHasta && marcas.size < Math.floor(maxEntries * SALIDA_DEGRADADO)) degradado = false
    return marcas.size
  }

  function registrar(clave, revocadaEn) {
    barrer()
    const existente = marcas.get(clave)
    if (existente) {
      // Idempotente: conserva la revocación más tardía y renueva el vencimiento.
      existente.revocadaEn = Math.max(existente.revocadaEn, revocadaEn)
      existente.vence = now() + ttlMs
      return { registrada: true, degradadoNuevo: false }
    }
    if (marcas.size >= maxEntries) {
      const degradadoNuevo = !degradado
      degradado = true
      degradadoHasta = Math.max(degradadoHasta, now() + ttlMs)
      return { registrada: false, degradadoNuevo }
    }
    marcas.set(clave, { revocadaEn, vence: now() + ttlMs })
    return { registrada: true, degradadoNuevo: false }
  }

  function rechaza(clave, aut) {
    const marca = marcas.get(clave)
    if (!marca || marca.vence <= now()) return false
    return !(typeof aut === "number" && aut > marca.revocadaEn + margenMs)
  }

  return {
    revocarAcceso: (sub, pedidoId, revocadaEn) => registrar("p:" + sub + ":" + pedidoId, revocadaEn),
    revocarSesion: (sub, revocadaEn) => registrar("s:" + sub, revocadaEn),
    /** true si la sesión `sub` tiene una marca que alcanza a una autorización tomada en `aut`. */
    sesionRechazada: (sub, aut) => degradado || rechaza("s:" + sub, aut),
    /** true si (sub, pedido) o la sesión tienen una marca que alcanza a `aut`. */
    accesoRechazado: (sub, pedidoId, aut) => degradado || rechaza("s:" + sub, aut) || rechaza("p:" + sub + ":" + pedidoId, aut),
    /** Para la entrega: cualquier marca vigente sobre (sub, pedido) o la sesión bloquea, sin mirar `aut`. */
    entregaBloqueada: (sub, pedidoId) => degradado || marcas.has("s:" + sub) || marcas.has("p:" + sub + ":" + pedidoId),
    degradado: () => degradado,
    barrer,
    tamano: () => marcas.size,
  }
}

function createBoundedDedupe(maxEntries = ORDEN_DEDUPE_MAX, ttlMs = MARCA_TTL_MS, now = () => Date.now()) {
  const entradas = new Map()
  return {
    claim(clave) {
      const t = now()
      for (const [k, vence] of entradas) {
        if (vence > t) break
        entradas.delete(k)
      }
      if (entradas.has(clave) && entradas.get(clave) > t) return false
      if (entradas.size >= maxEntries) entradas.delete(entradas.keys().next().value)
      entradas.set(clave, t + ttlMs)
      return true
    },
    tamano: () => entradas.size,
  }
}

function errorEsquema() {
  const error = new Error("REVOKE_SCHEMA_INVALID")
  error.code = "REVOKE_SCHEMA_INVALID"
  return error
}

/** Esquema estricto de la orden. `kind` la distingue de un sobre de publicación (no son intercambiables). */
function parseRevokeOrder(rawBody) {
  let o
  try {
    o = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody))
  } catch {
    throw errorEsquema()
  }
  if (o === null || typeof o !== "object" || Array.isArray(o)) throw errorEsquema()
  const permitidos = o.accion === "revocar-acceso"
    ? ["kind", "ordenId", "accion", "sub", "pedidoId", "revocadaEn"]
    : ["kind", "ordenId", "accion", "sub", "revocadaEn"]
  const claves = Object.keys(o)
  if (claves.length !== permitidos.length || !permitidos.every((k) => claves.includes(k))) throw errorEsquema()
  if (o.kind !== "revocacion-invitado") throw errorEsquema()
  if (o.accion !== "revocar-acceso" && o.accion !== "revocar-sesion") throw errorEsquema()
  if (typeof o.ordenId !== "string" || !UUID.test(o.ordenId)) throw errorEsquema()
  if (typeof o.sub !== "string" || !IDENT.test(o.sub)) throw errorEsquema()
  if (o.accion === "revocar-acceso" && (typeof o.pedidoId !== "string" || !ORDER_ID_PATTERN.test(o.pedidoId))) throw errorEsquema()
  if (!Number.isSafeInteger(o.revocadaEn) || o.revocadaEn <= 0) throw errorEsquema()
  return o
}

function createRateLimiterPerSecond(max, now = () => Date.now()) {
  let ventana = 0
  let usados = 0
  return {
    allow() {
      const s = Math.floor(now() / 1000)
      if (s !== ventana) {
        ventana = s
        usados = 0
      }
      if (usados >= max) return false
      usados += 1
      return true
    },
  }
}

/**
 * Handler HTTP de las órdenes. `aplicar(orden, { degradadoNuevo })` expulsa los sockets en esta réplica.
 * Respuestas: 200 aplicada o duplicada (idempotente), 400 esquema, 401/503 autenticación, 413, 429.
 */
function createInternalRevokeHandler({ auth, store, aplicar, readRawBody, dedupe = createBoundedDedupe(), limiter = createRateLimiterPerSecond(REVOKE_RATE_PER_SECOND) }) {
  function enviar(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
    res.end(JSON.stringify(body))
  }
  return async function handle(req, res) {
    let rawBody
    try {
      rawBody = await readRawBody(req, REVOKE_BODY_LIMIT_BYTES)
    } catch (error) {
      enviar(res, error?.code === "BODY_TOO_LARGE" ? 413 : 400, { ok: false })
      return
    }
    const authResult = auth.verify(req.headers, rawBody)
    if (!authResult.ok) {
      console.warn("[Chat] internal_revoke_rejected category=" + authResult.code)
      enviar(res, authResult.code === "AUTH_UNAVAILABLE" ? 503 : 401, { ok: false })
      return
    }
    if (!limiter.allow()) {
      console.warn("[Chat] internal_revoke_rejected category=rate_limited")
      enviar(res, 429, { ok: false })
      return
    }
    let orden
    try {
      orden = parseRevokeOrder(rawBody)
    } catch {
      console.warn("[Chat] internal_revoke_rejected category=schema")
      enviar(res, 400, { ok: false })
      return
    }
    if (!dedupe.claim(orden.ordenId)) {
      enviar(res, 200, { ok: true, duplicada: true })
      return
    }
    const resultado = orden.accion === "revocar-acceso"
      ? store.revocarAcceso(orden.sub, orden.pedidoId, orden.revocadaEn)
      : store.revocarSesion(orden.sub, orden.revocadaEn)
    if (!resultado.registrada) console.warn("[Chat] revocation_store_full")
    const expulsados = aplicar(orden, { degradadoNuevo: resultado.degradadoNuevo })
    console.log("[Chat] internal_revoke result=applied accion=" + orden.accion + " sockets=" + expulsados)
    enviar(res, 200, { ok: true })
  }
}

module.exports = {
  INTERNAL_REVOKE_PATH,
  MARCA_TTL_MS,
  MARGEN_RELOJ_MS,
  MAX_MARCAS,
  REVOKE_BODY_LIMIT_BYTES,
  createBoundedDedupe,
  createInternalRevokeHandler,
  createRateLimiterPerSecond,
  createRevocationStore,
  parseRevokeOrder,
}
