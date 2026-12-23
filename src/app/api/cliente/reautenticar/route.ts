// T7-F19-C6 etapa 4 (diseño C6 §3.2): reautenticación con contraseña de la sesión de cuenta vigente.
//
// - Bajo /api/cliente: el proxy exige la cookie de la familia cliente (por path, nunca anulable) y el mismo origen.
//   Además se corrobora el origen acá (Origin + Fetch Metadata).
// - H-C6-13: el cuerpo nombra la cuenta que mostraba el diálogo (`clienteEsperadoId`). Si la sesión ya es de otra, 409
//   antes de cualquier límite y de mirar la contraseña: no se prueba contra otra cuenta, no gasta sus intentos y no le
//   registra evidencia.
// - Fuerza bruta: límite por IP y cuenta, y el MISMO límite persistente por cuenta que el login normal
//   (loginThrottleKey("cliente", email)): adivinar la contraseña por esta vía consume el cupo del login y viceversa.
// - Si la contraseña coincide, registra la evidencia `password` para ESTA sesión y ESTE cliente. No crea ni rota la
//   sesión y no toca ninguna otra cookie (la invitada queda intacta).
// - Cuenta sin contraseña (sólo Google): 409 SIN_CONTRASENA; la alternativa certificada (G1-B) es crear una contraseña
//   con «Olvidé mi contraseña» e iniciar sesión con ella. El restablecimiento por sí solo no da evidencia.
import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { evaluatePasswordHash, SESSION_COOKIE_NAME } from "@/lib/auth"
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import {
  checkLoginAccountThrottle,
  clearLoginFailures,
  LOGIN_THROTTLE_MESSAGE,
  loginThrottleKey,
  recordLoginFailure,
} from "@/lib/auth-login-throttle"
import { rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import {
  confirmarContrasenaVigente,
  CUENTA_CAMBIADA,
  leerCuentaEsperada,
  registrarAutenticacionConPassword,
  resolverSesionCliente,
  SesionSinEvidenciaPosible,
  VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS,
} from "@/lib/autenticacion-reciente"
import { safeErrorForLog } from "@/lib/log-safe-error"

const NO_STORE = { "Cache-Control": "private, no-store" } as const
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: NO_STORE })

export async function POST(req: NextRequest) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen

  const sesion = await resolverSesionCliente(req.cookies.get(SESSION_COOKIE_NAME)?.value)
  if (!sesion) return json({ error: "No autenticado", code: "NO_AUTENTICADO" }, 401)

  const cuerpo = (await req.json().catch(() => null)) as { password?: unknown; clienteEsperadoId?: unknown } | null
  const clienteEsperadoId = leerCuentaEsperada(cuerpo?.clienteEsperadoId)
  if (clienteEsperadoId === null) return json({ error: "Solicitud inválida", code: "SOLICITUD_INVALIDA" }, 400)
  if (clienteEsperadoId !== sesion.clienteId) return json(CUENTA_CAMBIADA, 409)

  const rl = checkRateLimit("reautenticar", `${getClientIp(req)}:${sesion.clienteId}`)
  if (!rl.allowed) return rateLimitResponse(rl, LOGIN_THROTTLE_MESSAGE)

  const password = cuerpo?.password
  if (typeof password !== "string" || password.length === 0 || password.length > 1024) {
    return json({ error: "Ingresá tu contraseña" }, 400)
  }

  const cliente = await db.cliente.findUnique({ where: { id: sesion.clienteId }, select: { id: true, email: true, password: true } })
  if (!cliente) return json({ error: "No autenticado", code: "NO_AUTENTICADO" }, 401)
  if (!cliente.password) {
    return json({ error: "Tu cuenta usa Google y no tiene contraseña.", code: "SIN_CONTRASENA" }, 409)
  }

  const throttleKey = loginThrottleKey("cliente", cliente.email.toLowerCase().trim())
  const throttle = await checkLoginAccountThrottle(throttleKey)
  if (!throttle.allowed) return rateLimitResponse({ retryAfterMs: throttle.retryAfterMs }, LOGIN_THROTTLE_MESSAGE)

  const evaluacion = await evaluatePasswordHash(password, cliente.password)
  if (!evaluacion.valid) {
    const fallo = await recordLoginFailure(throttleKey)
    if (fallo?.throttled) return rateLimitResponse({ retryAfterMs: fallo.retryAfterMs }, LOGIN_THROTTLE_MESSAGE)
    return json({ error: "Contraseña incorrecta", code: "CONTRASENA_INCORRECTA" }, 401)
  }
  if (throttle.hadActiveFailures) await clearLoginFailures(throttleKey)

  // H2: la contraseña se reconfirma con la fila del cliente bloqueada; un restablecimiento o un cambio confirmado en el
  // medio la invalida. La sesión se bloquea antes de evaluar su vigencia (una revocación concurrente: 401, nunca 500).
  let vigente = true
  try {
    await db.$transaction(async (tx) => {
      vigente = await confirmarContrasenaVigente(tx, { clienteId: cliente.id, password, hashVerificado: cliente.password! })
      if (vigente) await registrarAutenticacionConPassword(tx, { sessionToken: sesion.sessionToken, clienteId: cliente.id })
    })
  } catch (error) {
    if (error instanceof SesionSinEvidenciaPosible) return json({ error: "No autenticado", code: "NO_AUTENTICADO" }, 401)
    console.error("[Reautenticar] No se pudo registrar la evidencia:", safeErrorForLog(error))
    return json({ error: "No se pudo confirmar tu identidad. Intentá de nuevo." }, 500)
  }
  // Válida al verificarla y cambiada en el medio: 401 como una contraseña incorrecta, sin sumar un fallo (igual que el login).
  if (!vigente) return json({ error: "Contraseña incorrecta", code: "CONTRASENA_INCORRECTA" }, 401)
  return json({ ok: true, metodo: "password", vigenciaSegundos: VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS })
}
