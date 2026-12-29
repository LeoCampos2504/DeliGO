// ============================================
// T7-F19-C7 — ¿Este proceso puede atender al público? (sólo memoria: sin base, red ni dependencias)
// ============================================
// Lo escribe registro-decisiones/apertura.ts y lo leen el proxy y cualquier otro punto de entrada. Vive en globalThis porque el
// arranque, el proxy y las rutas se empaquetan por separado, pero corren en el mismo proceso.

export interface EstadoApertura {
  abierto: boolean
  motivos: string[]
  desde: number
  /** Reloj monótono. Pasado ese momento sin renovarla, la autorización no vale. null: no vence (registro sin exigir). */
  vence: number | null
}

const CLAVE = Symbol.for("deligo.apertura")
const global = globalThis as unknown as Record<symbol, EstadoApertura | undefined>

export const CODIGO_SERVICIO_CERRADO = "SERVICIO_CERRADO"

/** `vigenciaMs`: cuánto vale una apertura si nadie la renueva. Así, una vigilancia trabada cierra en lugar de dejar abierto. */
export function guardarEstadoApertura(abierto: boolean, motivos: string[], vigenciaMs: number | null = null): void {
  const vence = abierto && vigenciaMs !== null ? performance.now() + vigenciaMs : null
  const previo = global[CLAVE]
  const igual = previo && previo.abierto === abierto && previo.motivos.join() === motivos.join()
  global[CLAVE] = { abierto, motivos, desde: igual ? previo.desde : Date.now(), vence }
}

export const estadoApertura = (): EstadoApertura | null => global[CLAVE] ?? null

/** El registro se exige con cualquier valor que no sea vacío o APAGADO: un valor mal escrito cierra, no abre. */
export const registroExigido = (valor = process.env.REGISTRO_DECISIONES) => !["", "APAGADO"].includes((valor ?? "").trim().toUpperCase())

/** Sin una comprobación hecha sólo se atiende si el registro no se exige (comportamiento anterior a C7). */
export function servicioCerrado(): boolean {
  const e = global[CLAVE]
  return e ? !e.abierto || (e.vence !== null && performance.now() > e.vence) : registroExigido()
}
