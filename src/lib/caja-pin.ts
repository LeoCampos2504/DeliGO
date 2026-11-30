// ============================================
// T7-F2 — PIN personal de Caja (primitivas puras + límites de intentos)
// ============================================
// El PIN identifica al responsable dentro de una terminal de Caja YA activada por el dueño.
// No es una credencial de acceso: no crea sesiones, cookies ni tokens y no permite entrar a la
// cuenta operativa personal.
//
// - Lo GENERA DeliGO en el servidor: 6 dígitos con `crypto.randomInt` (aleatorio criptográfico),
//   descartando secuencias triviales. El empleado no lo elige.
// - Verificación: hash PBKDF2 versionado (`hashPassword` / `evaluatePasswordHash`, la misma
//   infraestructura que las contraseñas).
// - Consulta privada por su titular: AES-256-GCM (cifrado autenticado de Node `crypto`) con la
//   clave `CAJA_PIN_ENCRYPTION_KEY` (32 bytes en base64), que vive SÓLO en la configuración del
//   entorno — nunca en el repositorio ni en la base. Los datos asociados (AAD) atan el cifrado a
//   ESE registro, empleado y cuenta: un cifrado copiado a otra fila no se puede abrir.
//   Sin clave configurada, generar y mostrar fallan cerrado (503); la verificación sigue
//   funcionando porque sólo usa el hash.
// - Nunca se escribe el PIN en logs, auditorías, respuestas administrativas ni en el navegador
//   de forma persistente.

import { createCipheriv, createDecipheriv, randomBytes, randomInt } from "crypto"
import { db } from "@/lib/db"
import { evaluatePasswordHash, hashPassword } from "@/lib/auth"
import { safeErrorForLog } from "@/lib/log-safe-error"

export const CAJA_PIN_LONGITUD = 6
export const CAJA_PIN_CLAVE_ENV = "CAJA_PIN_ENCRYPTION_KEY"
export const CAJA_PIN_CLAVE_VERSION = 1

const PIN_PATTERN = /^\d{6}$/

/** Normaliza lo que escribe el empleado: sólo 6 dígitos exactos (espacios ignorados). */
export function normalizarPinCaja(input: unknown): string | null {
  if (typeof input !== "string") return null
  const pin = input.replace(/\s+/g, "")
  return PIN_PATTERN.test(pin) ? pin : null
}

/** Secuencias fáciles de adivinar: todos iguales, escaleras y repeticiones de un par / trío. */
export function esPinTrivial(pin: string): boolean {
  if (!PIN_PATTERN.test(pin)) return true
  const d = pin.split("").map(Number)
  if (d.every((x) => x === d[0])) return true
  const asc = d.every((x, i) => i === 0 || x === (d[i - 1] + 1) % 10)
  const desc = d.every((x, i) => i === 0 || x === (d[i - 1] + 9) % 10)
  if (asc || desc) return true
  if (pin === pin.slice(0, 2).repeat(3) || pin === pin.slice(0, 3).repeat(2)) return true
  return false
}

/** PIN nuevo: aleatorio criptográfico, nunca trivial. */
export function generarPinCaja(): string {
  for (;;) {
    const pin = String(randomInt(0, 1_000_000)).padStart(CAJA_PIN_LONGITUD, "0")
    if (!esPinTrivial(pin)) return pin
  }
}

export async function hashPinCaja(pin: string): Promise<string> {
  return hashPassword(pin)
}

export async function pinCoincide(pin: string, hash: string | null): Promise<boolean> {
  if (!hash) return false
  return (await evaluatePasswordHash(pin, hash)).valid
}

// ---------- Cifrado autenticado (consulta privada) ----------

function claveCifrado(): Buffer | null {
  const raw = process.env[CAJA_PIN_CLAVE_ENV]
  if (!raw) return null
  try {
    const key = Buffer.from(raw.trim(), "base64")
    return key.length === 32 ? key : null
  } catch {
    return null
  }
}

/** true si el entorno tiene una clave válida para guardar PINs consultables. Nunca expone la clave. */
export function cifradoPinDisponible(): boolean {
  return claveCifrado() !== null
}

export interface PinCifradoContexto {
  pinId: string
  empleadoId: string
  cuentaOperativaId: string
}

function aad(ctx: PinCifradoContexto, version: number): Buffer {
  return Buffer.from(`deligo:caja-pin:v${version}:${ctx.pinId}:${ctx.empleadoId}:${ctx.cuentaOperativaId}`, "utf8")
}

/** `v1.<iv>.<tag>.<cifrado>` en base64url. Lanza si no hay clave (el llamador responde 503). */
export function cifrarPinCaja(pin: string, ctx: PinCifradoContexto): string {
  const key = claveCifrado()
  if (!key) throw new Error("CAJA_PIN_SIN_CLAVE")
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  cipher.setAAD(aad(ctx, CAJA_PIN_CLAVE_VERSION))
  const ct = Buffer.concat([cipher.update(pin, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return [`v${CAJA_PIN_CLAVE_VERSION}`, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".")
}

/** Descifra y valida integridad + contexto. null ante cualquier problema (sin detalles). */
export function descifrarPinCaja(valor: string | null, ctx: PinCifradoContexto): string | null {
  if (!valor) return null
  const key = claveCifrado()
  if (!key) return null
  const partes = valor.split(".")
  if (partes.length !== 4 || partes[0] !== `v${CAJA_PIN_CLAVE_VERSION}`) return null
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(partes[1], "base64url"))
    decipher.setAAD(aad(ctx, CAJA_PIN_CLAVE_VERSION))
    decipher.setAuthTag(Buffer.from(partes[2], "base64url"))
    const pin = Buffer.concat([decipher.update(Buffer.from(partes[3], "base64url")), decipher.final()]).toString("utf8")
    return PIN_PATTERN.test(pin) ? pin : null
  } catch {
    return null
  }
}

// ---------- Límites de intentos (fallan CERRADO) ----------
// Se reutiliza la tabla existente `login_throttle` con claves propias. El límite por EMPLEADO es
// global (todas las terminales del negocio): cambiar de PC no lo reinicia. El límite por TERMINAL
// corta la enumeración de PINs entre varios empleados desde una misma PC.

export const PIN_FALLOS_EMPLEADO = 5
export const PIN_FALLOS_TERMINAL = 20
export const PIN_VENTANA_MS = 15 * 60 * 1000

export const claveIntentosEmpleado = (empleadoId: string) => `caja_pin:empleado:${empleadoId}`
export const claveIntentosTerminal = (terminalId: string) => `caja_pin:terminal:${terminalId}`

export type DecisionIntentosPin = { permitido: true } | { permitido: false; reintentarEnMs: number }

/** Sólo lee. Ante un error del almacenamiento NO permite (fail-closed: es atribución de dinero). */
export async function intentosPinPermitidos(empleadoId: string, terminalId: string): Promise<DecisionIntentosPin> {
  try {
    const filas = await db.loginThrottle.findMany({
      where: { throttleKey: { in: [claveIntentosEmpleado(empleadoId), claveIntentosTerminal(terminalId)] } },
      select: { throttleKey: true, count: true, resetAt: true },
    })
    const ahora = Date.now()
    for (const fila of filas) {
      if (fila.resetAt.getTime() <= ahora) continue
      const limite = fila.throttleKey.startsWith("caja_pin:empleado:") ? PIN_FALLOS_EMPLEADO : PIN_FALLOS_TERMINAL
      if (fila.count >= limite) return { permitido: false, reintentarEnMs: fila.resetAt.getTime() - ahora }
    }
    return { permitido: true }
  } catch (error) {
    console.error("[CajaPin] intentos: lectura fallida (se bloquea):", safeErrorForLog(error))
    return { permitido: false, reintentarEnMs: PIN_VENTANA_MS }
  }
}

// Las columnas son TIMESTAMP sin zona y Prisma las lee como UTC: todo se calcula en SQL en UTC
// (independiente de la zona horaria de la sesión de la base), nunca con una fecha del proceso.
async function sumarFallo(clave: string): Promise<number | null> {
  const ventanaSeg = Math.round(PIN_VENTANA_MS / 1000)
  const filas = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "login_throttle" ("throttle_key", "count", "reset_at", "updated_at")
    VALUES (${clave}, 1, (NOW() AT TIME ZONE 'UTC') + make_interval(secs => ${ventanaSeg}), NOW() AT TIME ZONE 'UTC')
    ON CONFLICT ("throttle_key") DO UPDATE SET
      "count" = CASE WHEN "login_throttle"."reset_at" <= (NOW() AT TIME ZONE 'UTC') THEN 1 ELSE "login_throttle"."count" + 1 END,
      "reset_at" = CASE WHEN "login_throttle"."reset_at" <= (NOW() AT TIME ZONE 'UTC') THEN EXCLUDED."reset_at" ELSE "login_throttle"."reset_at" END,
      "updated_at" = NOW() AT TIME ZONE 'UTC'
    RETURNING "count"
  `
  return filas[0]?.count ?? null
}

/** Registra un PIN incorrecto en ambas dimensiones. Devuelve true si quedó bloqueado. */
export async function registrarFalloPin(empleadoId: string, terminalId: string): Promise<boolean> {
  const [emp, term] = await Promise.all([sumarFallo(claveIntentosEmpleado(empleadoId)), sumarFallo(claveIntentosTerminal(terminalId))])
  return (emp ?? 0) >= PIN_FALLOS_EMPLEADO || (term ?? 0) >= PIN_FALLOS_TERMINAL
}

/** Tras un PIN correcto se limpia sólo el contador del empleado (el de la terminal vence solo). */
export async function limpiarFallosPinEmpleado(empleadoId: string): Promise<void> {
  await db.loginThrottle.deleteMany({ where: { throttleKey: claveIntentosEmpleado(empleadoId) } }).catch(() => {})
}
