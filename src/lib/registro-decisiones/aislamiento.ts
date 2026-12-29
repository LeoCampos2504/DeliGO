// ============================================
// T7-F19-C7 — Condiciones para recuperar una base: nadie más conectado y el servidor anterior detenido
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §17.4. Que un servidor cierre solo a los pocos segundos no alcanza:
// mientras tanto podría escribir en la base que se está recuperando, y el anterior, seguir escribiendo el registro.
import { Prisma, type PrismaClient } from "@prisma/client"
import { RANURA_LATIDO_MS } from "./formato"
import { hayLatidosDespues, ultimoLatido } from "./latidos"
import type { ContextoRegistro } from "./registro"
import { problemaDeLatido } from "./restauracion"

export const APP_OPERADOR = "deligo-operador"
/** Un servidor vivo late una vez por ranura: pasada una entera más un margen sin señales, no está escribiendo. */
export const SILENCIO_MINIMO_MS = RANURA_LATIDO_MS + 60_000

export type FaltaDeAislamiento =
  | "SIN_DECLARAR" // falta decir que el servidor anterior se detuvo y su credencial se revocó
  | "OTRAS_CONEXIONES" // hay otro cliente conectado a esta base
  | "SERVIDOR_ANTERIOR_ACTIVO" // latió después de la falla declarada
  | "SILENCIO_INSUFICIENTE" // su último latido es demasiado reciente para saber que se detuvo
  | "LATIDO_NO_VERIFICABLE" // hay uno ilegible, mal firmado, de una clave que no regía o que no coincide con la cadena: no prueba nada
  | "SIN_LATIDOS" // un registro en uso siempre latió antes de la falla: si no hay ninguno, falta la prueba
  | "FALLA_EN_EL_FUTURO"
  | "SIN_IDENTIFICAR" // esta conexión no se identificó como la del operador
  | "REGISTRO_INACCESIBLE"

export class AislamientoError extends Error {
  constructor(readonly faltas: FaltaDeAislamiento[], readonly otras: number) { super(`RECUPERACION_SIN_AISLAMIENTO: ${faltas.join(", ")}`) }
}

/** Conexiones de clientes a esta base que no son de esta herramienta. No distingue de quién: cualquiera puede escribir. */
export async function otrasConexiones(db: PrismaClient): Promise<{ propia: boolean; otras: number }> {
  const [r] = await db.$queryRaw<Array<{ propia: boolean; otras: number }>>(Prisma.sql`
    SELECT current_setting('application_name') LIKE ${`${APP_OPERADOR}%`} AS "propia",
      (SELECT count(*)::int FROM pg_stat_activity WHERE "datname" = current_database()
        -- Sin permiso para ver las sesiones ajenas, sus datos llegan nulos: cuentan igual.
        AND COALESCE("backend_type", 'client backend') = 'client backend'
        AND "pid" <> pg_backend_pid() AND "application_name" IS DISTINCT FROM current_setting('application_name')) AS "otras"`)
  return r
}

export async function exigirAislamiento(db: PrismaClient, reg: ContextoRegistro, p: { falla: Date; declarado: boolean }, ahora = new Date()): Promise<void> {
  const faltas: FaltaDeAislamiento[] = []
  if (!p.declarado) faltas.push("SIN_DECLARAR")
  if (p.falla.getTime() > ahora.getTime()) faltas.push("FALLA_EN_EL_FUTURO")
  const c = await otrasConexiones(db)
  if (!c.propia) faltas.push("SIN_IDENTIFICAR")
  if (c.otras > 0) faltas.push("OTRAS_CONEXIONES")
  try {
    // La prueba de que el servidor anterior calló es un latido VÁLIDO, anterior a la falla y ya viejo, y nada después. Cualquier
    // otra cosa —ninguno, uno que no se puede verificar— es falta de evidencia, no evidencia de silencio.
    const reciente = await ultimoLatido(reg, ahora)
    if (!reciente.ok) faltas.push("LATIDO_NO_VERIFICABLE")
    else if (reciente.latido && Date.parse(reciente.latido.emitidoEn) > p.falla.getTime()) faltas.push("SERVIDOR_ANTERIOR_ACTIVO")
    else {
      const previo = reciente.latido ? reciente : await ultimoLatido(reg, p.falla) // la falla puede ser de hace varios días
      if (!previo.ok) faltas.push("LATIDO_NO_VERIFICABLE")
      else if (!previo.latido) faltas.push("SIN_LATIDOS")
      else if (await problemaDeLatido(db, reg, previo.latido)) faltas.push("LATIDO_NO_VERIFICABLE")
      else if (ahora.getTime() - Date.parse(previo.latido.emitidoEn) < SILENCIO_MINIMO_MS) faltas.push("SILENCIO_INSUFICIENTE")
      if (faltas.length === 0 && await hayLatidosDespues(reg, p.falla)) faltas.push("SERVIDOR_ANTERIOR_ACTIVO")
    }
  } catch {
    faltas.push("REGISTRO_INACCESIBLE")
  }
  if (faltas.length > 0) throw new AislamientoError(faltas, c.otras)
}

/** Dos operadores a la vez no: un candado de la base, tomado mientras dura el comando. */
export async function conCandadoDeOperador<T>(db: PrismaClient, fn: () => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    const [r] = await tx.$queryRaw<Array<{ libre: boolean }>>(Prisma.sql`SELECT pg_try_advisory_xact_lock(7185, 2) AS "libre"`)
    if (!r.libre) throw new Error("REGISTRO_OTRO_OPERADOR")
    return fn()
  }, { maxWait: 10_000, timeout: 30 * 60_000 })
}
