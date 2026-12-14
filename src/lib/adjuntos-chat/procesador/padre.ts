// T7-F19-C3-A1 (DC-4, opción A, autorizada por el operador): el proceso que lanza al hijo deja de ser volcable
// (PR_SET_DUMPABLE=0), así sus archivos de /proc (environ, mem, maps) no son legibles por otro proceso del mismo
// usuario sin CAP_SYS_PTRACE. Se pierden los volcados de memoria del servidor (aceptado por el operador).
// Se aplica en el mismo proceso que lanza al hijo, antes del primer lanzamiento, y se verifica con PR_GET_DUMPABLE.
// No supone Bun: si el runtime real no lo es (sin bun:ffi), devuelve false y el pool no procesa archivos.
// La importación dinámica queda fuera del empaquetado de Next (bun:ffi sólo existe en el runtime de Bun).
const PR_GET_DUMPABLE = 3
const PR_SET_DUMPABLE = 4

let resultado: Promise<boolean> | null = null

export function protegerServidor(): Promise<boolean> {
  return (resultado ??= aplicar())
}

async function aplicar(): Promise<boolean> {
  if (process.platform !== "linux" || process.arch !== "x64" || !process.versions.bun) return false
  try {
    const ffi = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ "bun:ffi")) as typeof import("bun:ffi")
    const { symbols } = ffi.dlopen("libc.so.6", { prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" } })
    if (symbols.prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) !== 0) return false
    return symbols.prctl(PR_GET_DUMPABLE, 0, 0, 0, 0) === 0
  } catch {
    return false
  }
}
