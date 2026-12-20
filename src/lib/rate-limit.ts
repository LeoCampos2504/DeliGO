// ============================================
// DeliGO - Centralized Rate Limiting Utility
// ============================================
// In-memory rate limiter with auto-cleanup
// Based on the original Flask rate_limit.py

interface RateLimitEntry {
  count: number
  resetAt: number
}

interface RateLimitConfig {
  /** Maximum number of requests allowed in the window */
  maxRequests: number
  /** Time window in milliseconds */
  windowMs: number
}

// Pre-configured rate limits matching the original Flask app
export const RATE_LIMITS = {
  // AUTH-LOGIN-THROTTLE-HARDENING: subido de 5 a 10 — esta capa cuenta TODO
  // intento (éxito o fallo, ver checkRateLimit) por IP, y varias personas
  // pueden compartir una misma red/NAT (comercio, oficina, wifi pública). La
  // protección precisa contra fuerza bruta dirigida a UNA cuenta pasa a la
  // dimensión por cuenta (src/lib/auth-login-throttle.ts, PostgreSQL,
  // ACCOUNT_FAILURE_LIMIT=10 en 10 min, sólo fallos) — esta capa IP sigue
  // siendo sólo la barrera gruesa de primera línea.
  login: { maxRequests: 10, windowMs: 5 * 60 * 1000 },         // 10 per 5 min
  register: { maxRequests: 3, windowMs: 60 * 60 * 1000 },       // 3 per hour
  chat: { maxRequests: 30, windowMs: 60 * 1000 },               // 30 per min
  // TRACKING-PRODUCER: POST /api/repartidor/ubicacion, keyed per
  // repartidorId+pedidoId (not per actor alone) — nominal GPS cadence is a
  // structurally-bounded 12/min per pedido (5s tick, getCurrentPosition
  // timeout 4000ms < interval 5000ms, no overlap possible), so 30 leaves a
  // 2.5x margin without letting one repartidor's concurrent deliveries share
  // a single too-small budget (see Tracking activation gate corrections).
  repartidorUbicacion: { maxRequests: 30, windowMs: 60 * 1000 }, // 30 per repartidor+pedido/min
  review: { maxRequests: 3, windowMs: 5 * 60 * 1000 },          // 3 per 5 min
  reviewModerationBusiness: { maxRequests: 5, windowMs: 24 * 60 * 60 * 1000 }, // 5 per negocio/day
  reviewModerationReview: { maxRequests: 1, windowMs: 24 * 60 * 60 * 1000 }, // 1 per negocio+reseña/day
  reviewModerationBusinessInformation: { maxRequests: 10, windowMs: 60 * 60 * 1000 }, // 10 per negocio/hour
  reviewModerationEvidenceUpload: { maxRequests: 20, windowMs: 60 * 60 * 1000 }, // 20 per negocio/hour
  // P2-T25-R2: replaces the old single "order" bucket (keyed by session-token
  // -or-IP fallback — R1 proved a new login/session reset it for free, see
  // codex-reports/P2_T25_ORDER_ABUSE_RESISTANCE_AUDIT_R1.md) with three
  // INDEPENDENT buckets, all of which must allow a request (see
  // src/app/api/pedidos/route.ts). Numbers below are the R1-recommended
  // TESTING starting point, not empirically-tuned Production values.
  orderAccount: { maxRequests: 5, windowMs: 5 * 60 * 1000 },    // 5 per clienteId/5min — survives new sessions/devices
  orderIp: { maxRequests: 15, windowMs: 5 * 60 * 1000 },        // 15 per IP/5min — applies unconditionally, not just to guests
  // BUSINESS_BUCKET_PRODUCTION_VALIDATION_REQUIRED=SI — 30/5min is a TESTING
  // starting point only, sized to be generous enough for the existing
  // integration suites (each creates well under 30 pedidos per negocio
  // fixture) without being unbounded. Must be revisited with real traffic
  // data before this ships to Production.
  orderBusiness: { maxRequests: 30, windowMs: 5 * 60 * 1000 },  // 30 per negocioId/5min, ALL actors combined
  // P2-T31-R8 (PUSH-RATE-LIMIT-429-STATE-CONSISTENCY-FIX): replaces the old
  // single `push` bucket (10/min, shared by status+subscribe+unsubscribe,
  // all keyed identically by `${ip}:${user.id}`) — physical evidence from
  // Leonardo's iPhone stress test showed real HTTP 429s during ordinary
  // interactive use (repeated Perfil visits + a few rapid ON/OFF toggles),
  // NOT automated abuse. Root cause: every Perfil/Configuración mount fires
  // one read-only status check (`checkPersonalPushStatus`), and the R6/R6A/
  // R6B diagnostic panel's own "ACTUALIZAR ESTADO" button ALSO calls the
  // same status endpoint, plus `permission-prompt.tsx` independently polls
  // it too (DIV-03, a separate known gap) — all sharing the SAME 10-request
  // budget as the deliberate subscribe()/unsubscribe() clicks. A handful of
  // navigations plus a few toggles comfortably exceeds 10 requests/min
  // without any automation at all.
  //
  // Split into two independent buckets:
  //   - `pushStatus`: read-only, side-effect-free (one indexed lookup by
  //     owner+endpoint — see /api/push/status/route.ts). Generous on
  //     purpose: mounts/remounts/cold-launches/diagnostic-panel refreshes
  //     are all legitimate, frequent, and harmless to allow liberally. 60/min
  //     (1/sec sustained) comfortably covers 10+ remounts, several cold
  //     launches, and repeated diagnostic-panel refreshes within a test
  //     session, while still bounding a genuine flood (a real client has no
  //     reason to poll faster than about once a second).
  //   - `pushMutation`: subscribe+unsubscribe combined (each is a real DB
  //     write via push-subscription-repository, already protected by its
  //     own transaction/CAS logic — R2/R3/R5/R5A remain untouched). Raised
  //     from 10 to 20/min — comfortably covers ~10 rapid human ON/OFF
  //     toggles (20 requests) in one minute, which the physical evidence
  //     showed was NOT an unreasonable thing for Leonardo to do while
  //     testing, while still capping sustained automated subscribe/
  //     unsubscribe spam far below what an abuse script would need to do
  //     any real damage (each write is already serialized/idempotent).
  pushStatus: { maxRequests: 60, windowMs: 60 * 1000 },         // 60 per min — read-only status checks
  pushMutation: { maxRequests: 20, windowMs: 60 * 1000 },       // 20 per min — subscribe+unsubscribe combined
  password: { maxRequests: 3, windowMs: 15 * 60 * 1000 },       // 3 per 15 min
  upload: { maxRequests: 20, windowMs: 60 * 1000 },              // 20 per min
  operativoInvite: { maxRequests: 10, windowMs: 15 * 60 * 1000 }, // 10 per 15 min
  operativoJoin: { maxRequests: 5, windowMs: 5 * 60 * 1000 },     // 5 per 5 min
  // T7-F2: PIN personal de Caja (titular: generar/mostrar/reverificar) y terminal (identificar/confirmar).
  // Además de los límites persistentes por empleado y por terminal de caja-pin.ts.
  cajaPinTitular: { maxRequests: 20, windowMs: 15 * 60 * 1000 },   // 20 per cuenta/IP per 15 min
  cajaTerminalPin: { maxRequests: 30, windowMs: 5 * 60 * 1000 },   // 30 per terminal/IP per 5 min
  mozoPushTest: { maxRequests: 3, windowMs: 10 * 60 * 1000 },      // 3 per 10 min
  // P0-C.1: comprobación pública de geocerca de mesa. Generoso a propósito —
  // varias personas de una misma mesa pueden comprobar casi al mismo tiempo,
  // y un reintento tras "inaccurate"/"timeout" no debe agotarse enseguida.
  mesaGeofence: { maxRequests: 20, windowMs: 5 * 60 * 1000 },      // 20 per 5 min
  // T7-F5 (F-T7-15): límite grueso por IP SOLA, evaluado antes que `mesaGeofence`
  // (misma idea que `mesaCuentaPublicaIp`). Generoso: muchos clientes de un local
  // pueden compartir la IP del wifi y cada uno comprueba al abrir el QR y al
  // reintentar; acota el total de claves `ip:slug:mesa` que un IP crea por ventana.
  mesaGeofenceIp: { maxRequests: 200, windowMs: 5 * 60 * 1000 },   // 200 per 5 min
  // 23-B: lectura pública de la cuenta de mesa por el cliente, pensada para
  // polling periódico (no un intento único como mesaGeofence) y para varios
  // dispositivos de la misma mesa que puedan compartir la misma IP (wifi del
  // local) — generoso a propósito, nunca debe cortar un polling normal.
  mesaCuentaPublica: { maxRequests: 180, windowMs: 5 * 60 * 1000 }, // 180 per 5 min
  // 23-B-CORRECCIÓN-1: límite grueso por IP SOLA (sin slug/mesa en la
  // clave), evaluado antes que `mesaCuentaPublica` — acota el total de
  // combinaciones de slug/mesa que un mismo IP puede probar por ventana,
  // independientemente de que cada combinación individual todavía tenga
  // cupo en su propia clave (`ip:slug:mesa`). 600/5min ~ 2 req/s sostenidos:
  // muy por encima de cualquier polling legítimo de varios dispositivos
  // reales en una misma mesa, pero acota la explotación de cardinalidad.
  mesaCuentaPublicaIp: { maxRequests: 600, windowMs: 5 * 60 * 1000 }, // 600 per 5 min
  // 24-A: OAuth Superadmin — bucket propio, separado de "login" (clave
  // compartida legacy) y de "operativoJoin" (Google operativo), para que un
  // abuso en cualquiera de los otros dos no afecte ni se vea afectado por
  // intentos sobre la cuenta de mayor privilegio de la plataforma.
  superadminOAuthStart: { maxRequests: 10, windowMs: 5 * 60 * 1000 },   // 10 per 5 min
  superadminOAuthCallback: { maxRequests: 10, windowMs: 5 * 60 * 1000 }, // 10 per 5 min
  // GOOGLE-OAUTH-TERMS-ACCEPTANCE-GATE-R1: consentimiento explícito que
  // completa el login/registro con Google — mismo tamaño que los buckets de
  // OAuth de arriba, bucket propio para que no comparta cupo con "register"
  // ni "login".
  googleOauthConsentComplete: { maxRequests: 10, windowMs: 5 * 60 * 1000 }, // 10 per 5 min
  superadminReviewModerationAction: { maxRequests: 30, windowMs: 60 * 1000 }, // 30 per superadmin/min
  superadminConfigMutation: { maxRequests: 10, windowMs: 5 * 60 * 1000 }, // 10 per superadmin/5 min
  terminalAdminMutation: { maxRequests: 30, windowMs: 5 * 60 * 1000 }, // 30 per admin/IP per 5 min
  terminalAdminActivation: { maxRequests: 10, windowMs: 15 * 60 * 1000 }, // 10 per admin/IP per 15 min
  superadminPrivilegedMutation: { maxRequests: 30, windowMs: 5 * 60 * 1000 }, // 30 per admin/IP per 5 min
  superadminDestructiveMutation: { maxRequests: 5, windowMs: 15 * 60 * 1000 }, // 5 per admin/IP per 15 min
  superadminBackup: { maxRequests: 2, windowMs: 15 * 60 * 1000 }, // 2 per admin/IP per 15 min
  // T7-F19-C6 etapa 4: reautenticación (contraseña o inicio y vuelta de Google) por IP y cuenta. Además del límite
  // persistente por cuenta del login (src/lib/auth-login-throttle.ts), que comparte con el login normal.
  reautenticar: { maxRequests: 10, windowMs: 10 * 60 * 1000 }, // 10 per IP+cuenta per 10 min
  // T7-F19-C4: token de socket y capacidad de sala del comprador invitado (por sesión e IP).
  invitadoRealtimeToken: { maxRequests: 10, windowMs: 60 * 1000 },
  invitadoRealtimeSala: { maxRequests: 20, windowMs: 60 * 1000 },
  // T7-F19-C5: límite blando por IP de la recuperación con clave (los presupuestos persistentes son la autoridad).
  invitadoRecuperacion: { maxRequests: 30, windowMs: 60 * 1000 },
  general: { maxRequests: 60, windowMs: 60 * 1000 },             // 60 per min (default)
} as const

export type RateLimitType = keyof typeof RATE_LIMITS

// Global rate limit store: Map<type, Map<key, entry>>
const stores = new Map<string, Map<string, RateLimitEntry>>()

// Auto-cleanup: remove entries older than 1 hour, every 10 minutes
const CLEANUP_INTERVAL = 10 * 60 * 1000
const MAX_ENTRY_AGE = 60 * 60 * 1000

let cleanupTimer: ReturnType<typeof setInterval> | null = null

function startCleanup() {
  if (cleanupTimer) return
  cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const [, store] of stores) {
      for (const [key, entry] of store) {
        if (now - entry.resetAt > MAX_ENTRY_AGE) {
          store.delete(key)
        }
      }
    }
  }, CLEANUP_INTERVAL)

  // Don't prevent Node.js from exiting
  if (cleanupTimer.unref) {
    cleanupTimer.unref()
  }
}

// Start cleanup on module load
startCleanup()

/**
 * Check rate limit for a given type and key.
 * Returns { allowed: boolean, remaining: number, resetAt: number }
 *
 * P2-T25-R2: optional `dryRun` inspects the bucket WITHOUT incrementing it —
 * added so a caller that must check several independent buckets for the same
 * request (see the order-creation account/IP/business buckets in
 * src/app/api/pedidos/route.ts) can peek all of them first and only commit
 * (consume real quota) once every bucket has already agreed to allow the
 * request. Without this, a request rejected by the LAST-checked bucket would
 * have already burned one unit of every EARLIER-checked bucket for nothing.
 * Every existing caller is unaffected: `dryRun` defaults to false/absent, and
 * the non-dryRun code path below is byte-for-byte the same logic as before.
 */
export function checkRateLimit(
  type: RateLimitType,
  key: string,
  options?: { dryRun?: boolean }
): { allowed: boolean; remaining: number; resetAt: number; retryAfterMs?: number } {
  const config = RATE_LIMITS[type]
  const now = Date.now()
  const dryRun = options?.dryRun ?? false

  if (!stores.has(type)) {
    if (dryRun) return { allowed: true, remaining: config.maxRequests, resetAt: now + config.windowMs }
    stores.set(type, new Map())
  }
  const store = stores.get(type)!

  const entry = store.get(key)

  // No entry or expired window
  if (!entry || now > entry.resetAt) {
    const resetAt = now + config.windowMs
    if (dryRun) return { allowed: true, remaining: config.maxRequests, resetAt }
    store.set(key, { count: 1, resetAt })
    return { allowed: true, remaining: config.maxRequests - 1, resetAt }
  }

  // Within window — check count
  if (entry.count >= config.maxRequests) {
    const retryAfterMs = entry.resetAt - now
    return { allowed: false, remaining: 0, resetAt: entry.resetAt, retryAfterMs }
  }

  if (dryRun) {
    return { allowed: true, remaining: config.maxRequests - entry.count - 1, resetAt: entry.resetAt }
  }

  entry.count++
  return { allowed: true, remaining: config.maxRequests - entry.count, resetAt: entry.resetAt }
}

/**
 * Get client IP from request headers
 */
export function getClientIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  )
}

/**
 * Create a rate limit key combining IP and optional user ID
 */
export function createRateLimitKey(ip: string, userId?: string): string {
  return userId ? `${ip}:${userId}` : ip
}

/**
 * Rate limit response helper — returns 429 with standard headers
 */
export function rateLimitResponse(result: { retryAfterMs?: number }, message?: string) {
  const headers: Record<string, string> = { "Cache-Control": "private, no-store" }
  if (result.retryAfterMs) {
    headers["Retry-After"] = String(Math.ceil(result.retryAfterMs / 1000))
  }

  return Response.json(
    {
      error: message || "Demasiados intentos. Intentá de nuevo más tarde.",
    },
    { status: 429, headers }
  )
}
