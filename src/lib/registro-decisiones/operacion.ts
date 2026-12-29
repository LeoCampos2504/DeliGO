// ============================================
// T7-F19-C7 — Operaciones de la aplicación que el registro exige anunciar: vincular y crear o renovar una retención
// ============================================
// Con el registro sin exigir no hacen nada: la operación sigue igual que antes. Con él, si no se puede anunciar, la operación
// no se ejecuta y NO se reintenta sola: quien la pidió ve que no se hizo (contrato §15.1).
import type { PrismaClient } from "@prisma/client"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { configuracionRegistro } from "./configuracion"
import type { TipoIntencion } from "./formato"
import { comprobarIntegridad } from "./integridad"
import { conLimite } from "./limite"
import { anularIntencion, exportarIntencion, guardarIntencion, sincronizarRegistro } from "./registro"

/** El registro externo no confirmó: no se cambió nada. */
export class RegistroNoDisponibleError extends Error {
  constructor() { super("REGISTRO_NO_DISPONIBLE") }
}
export const REGISTRO_NO_DISPONIBLE = { error: "No pudimos completar la operación y no se cambió nada. Probá de nuevo en unos minutos.", code: "REGISTRO_NO_DISPONIBLE" } as const

const INTEGRIDAD_MS = 20_000

export const anunciosActivos = () => configuracionRegistro().exigido

/**
 * Anuncia, ejecuta y cierra. `fn` recibe la intención (null sin registro) y debe atarla a su transacción con usarIntencion. Si no
 * se ejecutó, la intención se anula: es el mismo servidor y la transacción ya terminó.
 */
export async function conAnuncio<T>(db: PrismaClient, tipo: TipoIntencion, sujetoId: string, fn: (intencionId: string | null) => Promise<T>): Promise<T> {
  const c = configuracionRegistro()
  if (!c.exigido) return fn(null)
  if (!c.contexto) throw new RegistroNoDisponibleError()
  const reg = c.contexto
  // Vincular no tiene vuelta atrás: igual que una baja, sólo con el registro íntegro y esta base al día.
  if (tipo === "vinculacion") {
    const i = await conLimite(INTEGRIDAD_MS, comprobarIntegridad(db, reg)).catch(() => null)
    if (i?.estado !== "integro") {
      console.warn("[Registro] Vinculación rechazada: registro", i?.estado ?? "sin_comprobar")
      throw new RegistroNoDisponibleError()
    }
  }
  const intencion = await guardarIntencion(db, tipo, sujetoId)
  try {
    await exportarIntencion(db, reg, intencion)
  } catch (error) {
    console.warn("[Registro] No se pudo anunciar una operación:", safeErrorForLog(error))
    // Pudo haber llegado igual (respuesta perdida): la anulación consta, y nadie la va a ejecutar.
    await anularIntencion(db, intencion).catch(() => false)
    throw new RegistroNoDisponibleError()
  }
  try {
    return await fn(intencion)
  } catch (error) {
    // El bloqueo llegó entre la comprobación y la transacción: la base la rechazó entera.
    if (/DELIGO_RD_REGISTRO_BLOQUEADO/.test(`${(error as Error)?.message} ${JSON.stringify((error as { meta?: unknown })?.meta ?? {})}`)) throw new RegistroNoDisponibleError()
    throw error
  } finally {
    // No hace nada si la transacción la consumió. Un fallo acá no cambia el resultado de la operación.
    try {
      await anularIntencion(db, intencion)
      await sincronizarRegistro(db, reg)
    } catch (error) {
      console.warn("[Registro] Queda para la próxima vuelta:", safeErrorForLog(error))
    }
  }
}
