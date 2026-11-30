// ============================================
// T7-F2 — PIN personal de Caja (primitivas criptográficas + autoridad atómica de intentos)
// ============================================
// El PIN identifica al responsable dentro de una terminal de Caja YA activada por el dueño.
// No es una credencial de acceso: no crea sesiones, cookies ni tokens y no permite entrar a la
// cuenta operativa personal.
//
// - Lo GENERA DeliGO en el servidor: 6 dígitos con `crypto.randomInt` (aleatorio criptográfico),
//   descartando secuencias triviales. El empleado no lo elige.
// - Secreto de servidor: `CAJA_PIN_ENCRYPTION_KEY` (32 bytes en base64) vive SÓLO en la configuración
//   del entorno, nunca en el repositorio ni en la base. De él se derivan con HKDF-SHA256 DOS claves
//   independientes, separadas por propósito (rotular distinto = claves sin relación utilizable):
//     · cifrado  → AES-256-GCM del PIN para que su TITULAR lo vuelva a ver;
//     · verificador → HMAC-SHA256 del PIN («pepper») ANTES del hash PBKDF2.
//   Así, quien obtenga sólo la base no puede probar los 10^6 PIN fuera de línea: le falta la clave.
// - Datos asociados / entrada del HMAC: registro + empleado (+ cuenta para el cifrado). Un hash o un
//   cifrado copiado a otra fila no sirve.
// - Sin una clave válida, TODO lo que necesita el PIN (generar, mostrar, verificar) falla cerrado.
// - Nunca se escribe el PIN en logs, auditorías, respuestas administrativas ni en el navegador de forma
//   persistente.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt } from "crypto"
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

// ---------- Claves derivadas (HKDF-SHA256, separadas por propósito) ----------

const HKDF_SALT = Buffer.from("deligo:caja-pin:hkdf-salt:v1", "utf8")
export const PROPOSITO_CIFRADO = `deligo:caja-pin:aes-256-gcm:v${CAJA_PIN_CLAVE_VERSION}`
export const PROPOSITO_VERIFICADOR = `deligo:caja-pin:verificador-hmac:v${CAJA_PIN_CLAVE_VERSION}`

function claveMaestra(): Buffer | null {
  const raw = process.env[CAJA_PIN_CLAVE_ENV]
  if (!raw) return null
  try {
    const key = Buffer.from(raw.trim(), "base64")
    return key.length === 32 ? key : null
  } catch {
    return null
  }
}

function derivar(proposito: string): Buffer | null {
  const maestra = claveMaestra()
  if (!maestra) return null
  return Buffer.from(hkdfSync("sha256", maestra, HKDF_SALT, Buffer.from(proposito, "utf8"), 32))
}

/** true si el entorno tiene una clave válida. Nunca expone la clave ni sus derivadas. */
export function cifradoPinDisponible(): boolean {
  return claveMaestra() !== null
}

// ---------- Verificador (HMAC con secreto de servidor + PBKDF2) ----------

export interface PinVerificadorContexto {
  pinId: string
  empleadoId: string
}

function pepper(pin: string, ctx: PinVerificadorContexto): string | null {
  const key = derivar(PROPOSITO_VERIFICADOR)
  if (!key) return null
  return createHmac("sha256", key).update(`${PROPOSITO_VERIFICADOR}:${ctx.pinId}:${ctx.empleadoId}:${pin}`, "utf8").digest("hex")
}

/** Hash para guardar. Lanza si no hay clave (el llamador responde 503). */
export async function hashPinCaja(pin: string, ctx: PinVerificadorContexto): Promise<string> {
  const p = pepper(pin, ctx)
  if (!p) throw new Error("CAJA_PIN_SIN_CLAVE")
  return hashPassword(p)
}

/** false ante cualquier problema, incluida la falta de clave (fail-closed). */
export async function pinCoincide(pin: string, hash: string | null, ctx: PinVerificadorContexto): Promise<boolean> {
  if (!hash) return false
  const p = pepper(pin, ctx)
  if (!p) return false
  return (await evaluatePasswordHash(p, hash)).valid
}

// ---------- Cifrado autenticado (consulta privada del titular) ----------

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
  const key = derivar(PROPOSITO_CIFRADO)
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
  const key = derivar(PROPOSITO_CIFRADO)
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

// ---------- Autoridad ATÓMICA de intentos (reserva) ----------
// Tabla existente `login_throttle`, claves propias. Cada verificación de PIN RESERVA primero un intento
// en las dos dimensiones dentro de UNA transacción: el incremento y la comprobación del límite son la
// MISMA sentencia (INSERT … ON CONFLICT DO UPDATE … WHERE count < límite), que toma el bloqueo de la fila.
// Peticiones simultáneas — en una o varias instancias — se serializan sobre esa fila: nunca pasan más
// reservas que el límite. Si la segunda dimensión está agotada, la transacción revierte la primera.
// Un PIN incorrecto CONSERVA su reserva (es el fallo); uno correcto la LIBERA. Todo el tiempo se calcula
// en SQL en UTC (las columnas TIMESTAMP se leen como UTC), sin depender de la zona horaria de la sesión.
// Cualquier error del almacenamiento ⇒ no se verifica (fail-closed).

export const PIN_FALLOS_EMPLEADO = 5
export const PIN_FALLOS_TERMINAL = 20
export const PIN_VENTANA_MS = 15 * 60 * 1000

export const claveIntentosEmpleado = (empleadoId: string) => `caja_pin:empleado:${empleadoId}`
export const claveIntentosTerminal = (terminalId: string) => `caja_pin:terminal:${terminalId}`

export type ReservaIntentoPin =
  | { ok: true; empleado: number; terminal: number; liberar: () => Promise<void> }
  | { ok: false; reintentarEnMs: number }

class LimiteAlcanzado extends Error {
  constructor(readonly clave: string) {
    super("CAJA_PIN_LIMITE")
  }
}

type RawClient = Pick<typeof db, "$queryRaw">

async function reservarEn(tx: RawClient, clave: string, limite: number): Promise<number> {
  const ventanaSeg = Math.round(PIN_VENTANA_MS / 1000)
  const filas = await tx.$queryRaw<{ count: number }[]>`
    INSERT INTO "login_throttle" ("throttle_key", "count", "reset_at", "updated_at")
    VALUES (${clave}, 1, (NOW() AT TIME ZONE 'UTC') + make_interval(secs => ${ventanaSeg}), NOW() AT TIME ZONE 'UTC')
    ON CONFLICT ("throttle_key") DO UPDATE SET
      "count" = CASE WHEN "login_throttle"."reset_at" <= (NOW() AT TIME ZONE 'UTC') THEN 1 ELSE "login_throttle"."count" + 1 END,
      "reset_at" = CASE WHEN "login_throttle"."reset_at" <= (NOW() AT TIME ZONE 'UTC') THEN EXCLUDED."reset_at" ELSE "login_throttle"."reset_at" END,
      "updated_at" = NOW() AT TIME ZONE 'UTC'
    WHERE "login_throttle"."reset_at" <= (NOW() AT TIME ZONE 'UTC') OR "login_throttle"."count" < ${limite}
    RETURNING "count"
  `
  if (filas.length !== 1) throw new LimiteAlcanzado(clave)
  return Number(filas[0].count)
}

async function msHastaReinicio(clave: string): Promise<number> {
  try {
    const filas = await db.$queryRaw<{ ms: number }[]>`
      SELECT GREATEST(0, EXTRACT(EPOCH FROM ("reset_at" - (NOW() AT TIME ZONE 'UTC'))) * 1000)::float8 AS ms
      FROM "login_throttle" WHERE "throttle_key" = ${clave}
    `
    return filas[0] ? Math.ceil(Number(filas[0].ms)) : PIN_VENTANA_MS
  } catch {
    return PIN_VENTANA_MS
  }
}

async function liberar(claves: string[]): Promise<void> {
  try {
    await db.$executeRaw`
      UPDATE "login_throttle" SET "count" = GREATEST("count" - 1, 0), "updated_at" = NOW() AT TIME ZONE 'UTC'
      WHERE "throttle_key" = ANY(${claves}) AND "reset_at" > (NOW() AT TIME ZONE 'UTC')
    `
  } catch (error) {
    // Peor caso: la reserva de un PIN correcto queda contada como fallo hasta que vence la ventana.
    console.error("[CajaPin] liberar reserva:", safeErrorForLog(error))
  }
}

/** Reserva un intento (empleado en TODAS las terminales + terminal). Nunca permite superar los límites. */
export async function reservarIntentoPin(empleadoId: string, terminalId: string): Promise<ReservaIntentoPin> {
  const claves = [claveIntentosEmpleado(empleadoId), claveIntentosTerminal(terminalId)]
  try {
    // Orden fijo de bloqueo (empleado → terminal) en todas las transacciones: sin interbloqueos.
    const [empleado, terminal] = await db.$transaction(async (tx) => [
      await reservarEn(tx, claves[0], PIN_FALLOS_EMPLEADO),
      await reservarEn(tx, claves[1], PIN_FALLOS_TERMINAL),
    ])
    return { ok: true, empleado, terminal, liberar: () => liberar(claves) }
  } catch (error) {
    if (error instanceof LimiteAlcanzado) return { ok: false, reintentarEnMs: await msHastaReinicio(error.clave) }
    console.error("[CajaPin] reservar intento (se bloquea):", safeErrorForLog(error))
    return { ok: false, reintentarEnMs: PIN_VENTANA_MS }
  }
}
