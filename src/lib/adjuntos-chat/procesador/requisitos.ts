// T7-F19-C3-A1 (DC-4): requisitos de aislamiento antes de procesar un archivo. Puro y sin bun:ffi: lo usan el pool
// (servidor, empaquetado por Next) y el hijo (importaciones relativas).
import type { EstadoAislamiento } from "./aislamiento"

/**
 * Faltantes del aislamiento obligatorio; vacío si se puede procesar. Obligatorio en Linux (despliegue y CI) y con
 * NODE_ENV=production; en el desarrollo local en Windows o macOS no se exige (no hay mecanismos equivalentes).
 * Ningún interruptor lo desactiva en Linux.
 */
export function faltantesAislamiento(p: {
  obligatorio: boolean
  padreProtegido: boolean
  hijo: EstadoAislamiento | null
}): string[] {
  if (!p.obligatorio) return []
  const f: string[] = []
  if (!p.padreProtegido) f.push("padre_volcable")
  const h = p.hijo
  if (!h) return [...f, "sin_estado"]
  if (h.plataforma !== "linux-x64") f.push("plataforma")
  if (!h.noNewPrivs) f.push("no_new_privs")
  if (!h.landlock) f.push("landlock")
  if (!h.seccomp) f.push("seccomp")
  if (h.entornoPadreBloqueado !== true) f.push("entorno_padre")
  if (h.error) f.push("error")
  return f
}

/** Política de la plataforma actual (o forzada por quien la llama; sólo puede endurecerla). */
export function aislamientoObligatorio(exigir = false): boolean {
  return exigir || process.platform === "linux" || process.env.NODE_ENV === "production"
}
