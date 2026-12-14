// T7-F19-C3-A1 (DC-4): primer módulo que evalúa el hijo. Aplica el aislamiento antes de que se evalúen sharp y la
// biblioteca de PDF, para que los hilos que creen después hereden Landlock (seccomp alcanza a todos con TSYNC).
// Antes de aislarse comprueba la opción A por sí sola: abre y cierra /proc/<padre>/environ SIN leerlo; denegado (EACCES
// o EPERM) prueba que el padre no es volcable para este usuario y sus capacidades.
import { closeSync, openSync } from "node:fs"
import { aislarProcesoActual, type EstadoAislamiento } from "./aislamiento"

function entornoPadreBloqueado(): boolean | null {
  if (process.platform !== "linux") return null
  try {
    closeSync(openSync(`/proc/${process.ppid}/environ`, "r"))
    return false
  } catch (e) {
    const codigo = (e as NodeJS.ErrnoException).code
    return codigo === "EACCES" || codigo === "EPERM"
  }
}

const bloqueado = entornoPadreBloqueado()
export const estadoAislamiento: EstadoAislamiento = { ...aislarProcesoActual(import.meta.dir), entornoPadreBloqueado: bloqueado }
