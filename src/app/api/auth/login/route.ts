import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { evaluatePasswordHash, createSession, createSessionWithClient, findSesionByToken, getFamilySessionCookieName, type SessionFamily } from "@/lib/auth"
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import {
  checkLoginAccountThrottle,
  clearLoginFailures,
  LOGIN_THROTTLE_MESSAGE,
  loginThrottleKey,
  recordLoginFailure,
} from "@/lib/auth-login-throttle"
import { getOrCreateDeviceIdentity, setDeviceCookie } from "@/lib/device-identity"
import { ensureClienteBloqueadoRecordForDevice } from "@/lib/client-block-security"
import { maybeUpgradePasswordHash } from "@/lib/password-hash-upgrade"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { signPushOwnerHandoff, setPushOwnerHandoffCookie, safeFingerprint } from "@/lib/push-owner-handoff"
import type { PushSubscriptionOwnerType } from "@/lib/push-subscription-repository"
import { setFamilySessionCookie } from "@/lib/auth-session-cookie"
import { confirmarContrasenaVigente, registrarAutenticacionConPassword } from "@/lib/autenticacion-reciente"

// P2-T18-BLOCKER-AUTH2-R2 (Phase 1): escribe SÓLO la cookie de la familia
// autenticada — nunca toca la cookie de ninguna otra familia (login Cliente
// nunca pisa Negocio y viceversa, por construcción: cada llamada apunta a un
// nombre de cookie distinto). src/proxy.ts resuelve cuál de estas cookies
// corresponde a cada request y la reenvía bajo el nombre legacy
// SESSION_COOKIE_NAME a los route handlers existentes, sin que ninguno de
// ellos (ni este archivo, más allá de este helper) necesite conocer el
// nombre de cookie por familia.
// P2-T40-R1 (STALE_PREVIOUS_OWNER_RULE): antes de sobrescribir la cookie de
// esta family, lee — sólo server-side, nunca de un input del cliente — el
// owner que ocupaba ese MISMO slot inmediatamente antes (si lo hay,
// independientemente de si su sesión ya expiró: findSesionByToken nunca
// filtra por expiresAt). Si ese owner anterior es distinto al que acaba de
// autenticarse, dejar un handoff corto y firmado para que la reconciliación
// del cliente, inmediatamente después de este login, pueda limpiar
// exactamente esa fila de Push — nunca ninguna otra. Se emite igual (con
// prevOwner null) cuando no hay owner anterior o es el mismo, únicamente
// para dar la señal "newSession" que habilita, como máximo una vez, la
// oferta de reactivación de un opt-out manual (ver
// codex-reports/P2_T40_A1_STALE_OWNER_AND_MANUAL_OPTOUT_AUTHORITY.md §20).
// Nunca bloquea el login: cualquier fallo de firma (p.ej. secreto no
// provisionado todavía) simplemente omite la cookie.
// Exported ONLY for src/app/api/auth/login/apply-login-cookies.test.ts —
// a focused unit test of the P2-T40-R1 handoff logic that avoids mocking
// this route's unrelated dependencies (rate limiting, throttle, device
// identity, password hashing). Never imported by any other product file.
export async function applyLoginCookies(
  req: NextRequest,
  response: NextResponse,
  token: string,
  family: SessionFamily,
  newOwnerId: string
): Promise<void> {
  setFamilySessionCookie(response, token, family)

  let prevOwnerType: PushSubscriptionOwnerType | null = null
  let prevOwnerId: string | null = null
  try {
    const previousToken = req.cookies.get(getFamilySessionCookieName(family))?.value
    if (previousToken) {
      const previousSession = await findSesionByToken(previousToken)
      if (previousSession && previousSession.userType === family && previousSession.userId !== newOwnerId) {
        prevOwnerType = family
        prevOwnerId = previousSession.userId
      }
    }
  } catch (error) {
    console.error("[Login] push handoff previous-owner lookup failed:", safeErrorForLog(error))
  }

  const handoff = await signPushOwnerHandoff({ family, prevOwnerType, prevOwnerId })
  if (handoff) setPushOwnerHandoffCookie(response, handoff)

  // P2-T40-R2 (CASE G diagnóstico seguro) — nunca ownerId/token crudos, sólo
  // fingerprints no reversibles y booleanos. Telemetría útil para confirmar
  // en logs reales si el handoff se está minteando cuando corresponde.
  console.log(
    `[PushOwnerHandoff] mint family=${family} newOwner=${safeFingerprint(newOwnerId)} prevOwnerFound=${Boolean(prevOwnerId)} prevOwner=${prevOwnerId ? safeFingerprint(prevOwnerId) : "n/a"} signed=${Boolean(handoff)}`
  )
}

// AUTH-LOGIN-THROTTLE-HARDENING: dimensión por cuenta, compartida vía
// PostgreSQL (src/lib/auth-login-throttle.ts) — independiente del límite por
// IP de arriba. Se llama SOLO cuando la cuenta no existe o la contraseña es
// incorrecta (nunca en estados posteriores como email no verificado/negocio
// no aprobado/etc. — ver §25 del hardening). PRE-COMMIT FINAL CORRECTION:
// ambas dimensiones reutilizan el mismo LOGIN_THROTTLE_MESSAGE (importado de
// auth-login-throttle.ts, nunca duplicado localmente) para que el body de un
// 429 nunca revele cuál de las dos lo disparó. Retry-After sí puede diferir
// legítimamente entre dimensiones (reflejan ventanas distintas, 5min vs
// 10min) — eso no es una fuga, es el tiempo real de espera.
async function accountLoginFailureResponse(throttleKey: string, genericMessage: string) {
  const result = await recordLoginFailure(throttleKey)
  if (result?.throttled) {
    return rateLimitResponse({ retryAfterMs: result.retryAfterMs }, LOGIN_THROTTLE_MESSAGE)
  }
  return NextResponse.json({ error: genericMessage }, { status: 401 })
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    const rl = checkRateLimit("login", ip)
    if (!rl.allowed) {
      return rateLimitResponse(rl, LOGIN_THROTTLE_MESSAGE)
    }

    const body = await req.json()
    const { tipo } = body

    switch (tipo) {
      case "cliente":
        return await loginCliente(body, req)
      case "negocio":
        return await loginNegocio(body, req)
      case "repartidor":
        return await loginRepartidor(body, req)
      // 24-A: el acceso Superadmin por clave común queda retirado por
      // completo — "superadmin" ya no es un `tipo` reconocido acá. El único
      // camino de autenticación es Google OAuth vía
      // /api/superadmin/auth/google (ver src/lib/superadmin-auth.ts).
      default:
        return NextResponse.json(
          { error: "Tipo de login inválido" },
          { status: 400 }
        )
    }
  } catch (error) {
    console.error("Login error:", safeErrorForLog(error))
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    )
  }
}

async function loginCliente(data: { email: string; password: string }, req: NextRequest) {
  const { email, password } = data

  if (!email?.trim() || !password) {
    return NextResponse.json(
      { error: "Email y contraseña son obligatorios" },
      { status: 400 }
    )
  }

  const normalizedEmail = email.toLowerCase().trim()
  const throttleKey = loginThrottleKey("cliente", normalizedEmail)

  const throttle = await checkLoginAccountThrottle(throttleKey)
  if (!throttle.allowed) {
    return rateLimitResponse({ retryAfterMs: throttle.retryAfterMs }, LOGIN_THROTTLE_MESSAGE)
  }

  const cliente = await db.cliente.findUnique({
    where: { email: normalizedEmail },
  })

  if (!cliente || !cliente.password) {
    return accountLoginFailureResponse(throttleKey, "Email o contraseña incorrectos")
  }

  const evaluation = await evaluatePasswordHash(password, cliente.password)
  if (!evaluation.valid) {
    return accountLoginFailureResponse(throttleKey, "Email o contraseña incorrectos")
  }

  if (throttle.hadActiveFailures) {
    await clearLoginFailures(throttleKey)
  }

  // Check email verification
  if (!cliente.emailVerified) {
    return NextResponse.json(
      { ok: false, needsVerification: true, email: cliente.email, userType: "cliente" },
      { status: 403 }
    )
  }

  // PASSWORD-HASH-WORKFACTOR-MIGRATION: rehash oportunista — sólo acá, ya con
  // password+emailVerified confirmados (nunca antes de un gate que podría
  // negar el login). No bloquea el login si falla.
  await maybeUpgradePasswordHash({
    accountType: "cliente",
    accountId: cliente.id,
    plainPassword: password,
    oldStoredHash: cliente.password,
    needsUpgrade: evaluation.needsUpgrade,
  })

  // SEC-DEVICE-1: sólo se lee/genera la identidad de dispositivo acá (puro,
  // sin DB) — la cookie de dispositivo NUNCA se entrega antes de que la
  // transacción de abajo commitee (ver SESSION_LOGIN_ATOMICITY_DEBT).
  const deviceIdentity = getOrCreateDeviceIdentity(req)

  // SESSION_LOGIN_ATOMICITY_DEBT: session INSERT + backfill de
  // dispositivoFingerprint + enrichment SEC-BLOCK-1 viven en una única
  // transacción. REORDER puro (adelantar el backfill/enrichment sin
  // transacción) fue descartado: con una device identity nueva, un fallo en
  // createSession después de un backfill ya committeado dejaría
  // Cliente.dispositivoFingerprint apuntando a un token que la cookie nunca
  // llegó a entregar — y ese backfill nunca puede repetirse (la guarda
  // `dispositivoFingerprint: ""` deja de matchear para siempre). La
  // transacción hace que cualquier fallo interno (session insert, backfill,
  // o SEC-BLOCK-1) revierta los tres writes juntos — nunca queda sesión,
  // fingerprint ni evidencia de bloqueo huérfanos.
  const token = await db.$transaction(async (tx) => {
    // T7-F19-C6 revisión complementaria H2: la contraseña se verificó antes de la transacción; si un restablecimiento
    // o un cambio de contraseña se confirmó en el medio, no se crea sesión (ni evidencia) con la contraseña anterior.
    // Bloquea la fila del cliente primero (orden global: clientes → sesiones); un restablecimiento posterior espera
    // al commit y borra esta sesión.
    if (!(await confirmarContrasenaVigente(tx, { clienteId: cliente.id, password, hashVerificado: cliente.password! }))) {
      return null
    }

    const sessionToken = await createSessionWithClient(tx, cliente.id, "cliente")

    // T7-F19-C6 etapa 4 (§3.2): un login con contraseña es autenticación real; la evidencia queda atada a ESTA
    // sesión y a este cliente, en la misma transacción (si falla, no queda sesión sin evidencia ni al revés).
    await registrarAutenticacionConPassword(tx, { sessionToken, clienteId: cliente.id })

    // Sólo rellena el device id si la cuenta todavía no tiene ninguno
    // (cuentas creadas antes de esta tarea, o cuya cookie se perdió antes
    // del primer registro/pedido) — nunca sobrescribe un valor ya presente
    // en cada login. Una cuenta usada legítimamente desde varios
    // dispositivos no debe perder silenciosamente la señal de un
    // dispositivo anterior sólo por loguearse de nuevo desde otro; el
    // checkout (acción menos frecuente y más relevante para seguridad)
    // sigue actualizando el valor en cada pedido, igual que ya hace con
    // `ultimoIp`.
    if (!cliente.dispositivoFingerprint) {
      await tx.cliente.updateMany({
        where: { id: cliente.id, dispositivoFingerprint: "" },
        data: { dispositivoFingerprint: deviceIdentity.deviceId },
      })
    }

    // SEC-BLOCK-1: el login de una cuenta ya bloqueada sigue permitido sin
    // cambios (nunca se rechaza acá, nunca se invalida la sesión) — solo se
    // enriquece el registro ClienteBloqueado con el dispositivo actual, para
    // que una futura cuenta nueva creada desde este mismo dispositivo sea
    // detectada como evasión (ver findForeignDeviceBlockMatch en
    // src/lib/client-block-security.ts). La IP nunca decide esto.
    if (cliente.bloqueado) {
      await ensureClienteBloqueadoRecordForDevice(tx, {
        clienteId: cliente.id,
        clienteNombre: cliente.nombre,
        deviceId: deviceIdentity.deviceId,
        ip: getClientIp(req),
      })
    }

    return sessionToken
  })
  if (token === null) {
    // La contraseña era válida al verificarla y dejó de serlo por un cambio confirmado en el medio: mismo 401 genérico,
    // sin sumar un fallo al límite por cuenta (no fue un intento de adivinarla; el conteo sigue siendo sólo de fallos).
    return NextResponse.json({ error: "Email o contraseña incorrectos" }, { status: 401 })
  }

  const res = NextResponse.json({
    ok: true,
    user: {
      id: cliente.id,
      type: "cliente",
      nombre: cliente.nombre,
      email: cliente.email,
      telefono: cliente.telefono,
    },
  })
  await applyLoginCookies(req, res, token, "cliente", cliente.id)
  if (deviceIdentity.isNew) {
    setDeviceCookie(res, deviceIdentity.token)
  }
  return res
}

async function loginNegocio(data: { usuario: string; password: string }, req: NextRequest) {
  const { usuario, password } = data

  if (!usuario?.trim() || !password) {
    return NextResponse.json(
      { error: "Usuario y contraseña son obligatorios" },
      { status: 400 }
    )
  }

  const normalizedUsuario = usuario.trim()
  const throttleKey = loginThrottleKey("negocio", normalizedUsuario)

  const throttle = await checkLoginAccountThrottle(throttleKey)
  if (!throttle.allowed) {
    return rateLimitResponse({ retryAfterMs: throttle.retryAfterMs }, LOGIN_THROTTLE_MESSAGE)
  }

  const negocio = await db.negocio.findUnique({
    where: { usuario: normalizedUsuario },
  })

  if (!negocio) {
    return accountLoginFailureResponse(throttleKey, "Usuario o contraseña incorrectos")
  }

  const evaluation = await evaluatePasswordHash(password, negocio.password)
  if (!evaluation.valid) {
    return accountLoginFailureResponse(throttleKey, "Usuario o contraseña incorrectos")
  }

  if (throttle.hadActiveFailures) {
    await clearLoginFailures(throttleKey)
  }

  // Check email verification BEFORE aprobado check
  if (!negocio.emailVerified) {
    return NextResponse.json(
      { ok: false, needsVerification: true, email: negocio.email, userType: "negocio" },
      { status: 403 }
    )
  }

  if (!negocio.aprobado) {
    return NextResponse.json({
      ok: true,
      needsApproval: true,
      negocio: {
        id: negocio.id,
        slug: negocio.slug,
        nombre: negocio.nombre,
        aprobado: false,
      },
    })
  }

  // PASSWORD-HASH-WORKFACTOR-MIGRATION: aprobado===true ya garantizado acá —
  // aplica a la rama suspendido Y a la normal (ambas crean sesión hoy, la
  // suspensión no niega el login, ver §25 del diseño aprobado).
  await maybeUpgradePasswordHash({
    accountType: "negocio",
    accountId: negocio.id,
    plainPassword: password,
    oldStoredHash: negocio.password,
    needsUpgrade: evaluation.needsUpgrade,
  })

  if (negocio.suspendido) {
    // Allow login but mark as suspended so the frontend shows a contact banner
    const token = await createSession(negocio.id, "negocio")
    const res = NextResponse.json({
      ok: true,
      suspended: true,
      user: {
        id: negocio.id,
        type: "negocio",
        nombre: negocio.nombre,
        slug: negocio.slug,
        rubro: negocio.rubro,
        aprobado: negocio.aprobado,
        suspendido: true,
      },
    })
    await applyLoginCookies(req, res, token, "negocio", negocio.id)
    return res
  }

  const token = await createSession(negocio.id, "negocio")
  const res = NextResponse.json({
    ok: true,
    user: {
      id: negocio.id,
      type: "negocio",
      nombre: negocio.nombre,
      slug: negocio.slug,
      rubro: negocio.rubro,
      aprobado: negocio.aprobado,
    },
  })
  await applyLoginCookies(req, res, token, "negocio", negocio.id)
  return res
}

async function loginRepartidor(data: { email: string; password: string }, req: NextRequest) {
  const { email, password } = data

  if (!email?.trim() || !password) {
    return NextResponse.json(
      { error: "Email y contraseña son obligatorios" },
      { status: 400 }
    )
  }

  const normalizedEmail = email.toLowerCase().trim()
  const throttleKey = loginThrottleKey("repartidor", normalizedEmail)

  const throttle = await checkLoginAccountThrottle(throttleKey)
  if (!throttle.allowed) {
    return rateLimitResponse({ retryAfterMs: throttle.retryAfterMs }, LOGIN_THROTTLE_MESSAGE)
  }

  const repartidor = await db.repartidor.findUnique({
    where: { email: normalizedEmail },
  })

  if (!repartidor || !repartidor.password) {
    return accountLoginFailureResponse(throttleKey, "Email o contraseña incorrectos")
  }

  const evaluation = await evaluatePasswordHash(password, repartidor.password)
  if (!evaluation.valid) {
    return accountLoginFailureResponse(throttleKey, "Email o contraseña incorrectos")
  }

  if (throttle.hadActiveFailures) {
    await clearLoginFailures(throttleKey)
  }

  // Check email verification
  if (!repartidor.emailVerified) {
    return NextResponse.json(
      { ok: false, needsVerification: true, email: repartidor.email, userType: "repartidor" },
      { status: 403 }
    )
  }

  if (!repartidor.activo) {
    return NextResponse.json(
      { error: "Tu cuenta está desactivada. Contactá al administrador." },
      { status: 403 }
    )
  }

  // PASSWORD-HASH-WORKFACTOR-MIGRATION: emailVerified+activo ya garantizados acá.
  await maybeUpgradePasswordHash({
    accountType: "repartidor",
    accountId: repartidor.id,
    plainPassword: password,
    oldStoredHash: repartidor.password,
    needsUpgrade: evaluation.needsUpgrade,
  })

  const token = await createSession(repartidor.id, "repartidor")
  const res = NextResponse.json({
    ok: true,
    user: {
      id: repartidor.id,
      type: "repartidor",
      nombre: repartidor.nombre,
      email: repartidor.email,
      activo: repartidor.activo,
    },
  })
  await applyLoginCookies(req, res, token, "repartidor", repartidor.id)
  return res
}
