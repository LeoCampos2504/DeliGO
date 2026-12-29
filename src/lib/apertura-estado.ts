// ============================================
// T7-F19-C7 — ¿Este proceso puede atender al público? (sólo memoria: sin base, red ni dependencias)
// ============================================
// Lo escribe registro-decisiones/apertura.ts y lo leen el proxy y cualquier otro punto de entrada. Vive en globalThis porque el
// arranque, el proxy y las rutas se empaquetan por separado, pero corren en el mismo proceso.

export interface EstadoApertura {
  abierto: boolean
  motivos: string[]
  desde: number
}

const CLAVE = Symbol.for("deligo.apertura")
const global = globalThis as unknown as Record<symbol, EstadoApertura | undefined>

export const CODIGO_SERVICIO_CERRADO = "SERVICIO_CERRADO"

export function guardarEstadoApertura(abierto: boolean, motivos: string[]): void {
  const previo = global[CLAVE]
  if (previo && previo.abierto === abierto && previo.motivos.join() === motivos.join()) return
  global[CLAVE] = { abierto, motivos, desde: Date.now() }
}

export const estadoApertura = (): EstadoApertura | null => global[CLAVE] ?? null

/** El registro se exige con cualquier valor que no sea vacío o APAGADO: un valor mal escrito cierra, no abre. */
export const registroExigido = (valor = process.env.REGISTRO_DECISIONES) => !["", "APAGADO"].includes((valor ?? "").trim().toUpperCase())

/** Sin una comprobación hecha sólo se atiende si el registro no se exige (comportamiento anterior a C7). */
export function servicioCerrado(): boolean {
  const e = global[CLAVE]
  return e ? !e.abierto : registroExigido()
}
