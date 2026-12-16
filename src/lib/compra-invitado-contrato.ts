export const SESION_INVITADO_HEADER = "X-Deligo-Sesion-Invitado"
export const NEGOCIO_INVITADO_HEADER = "X-Deligo-Negocio"
export const RECHAZO_COMPRA_INVITADA_HEADER = "X-Deligo-Compra-Rechazada"
export const ACCION_INTENTO_INVITADO_HEADER = "X-Deligo-Accion-Intento"
export const COMPROBANTE_INTENTO_INVITADO_HEADER = "X-Deligo-Comprobante-Intento"
export const CLAVE_PEDIDO_PATRON = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const HUELLA_INTENTO_INVITADO_PATRON = /^[0-9a-f]{64}$/
export const MAX_ALIAS_INVITADO = 60
export const CART_STORAGE_NAME = "deligo-cart-v2"

export interface ReciboInvitado {
  codigo: string
  /** T7-F19-C5: ausente en respuestas de una versión anterior del servidor (entonces no se ofrece la clave). */
  pedidoId?: string
  metodoEntrega: string
  total: number
}

export async function huellaEnvioInvitado(body: Record<string, unknown>): Promise<string> {
  const intencion = { ...body }
  delete intencion.ubicacionActual
  delete intencion.ubicacionActualError
  const canonico = JSON.stringify(intencion, (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  })
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonico))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("")
}

export function leerAliasInvitado(value: unknown): string | null {
  if (typeof value !== "string") return null
  const alias = value.trim()
  // No permitir controles de presentación ni caracteres de control en avisos operativos.
  return alias && alias.length <= MAX_ALIAS_INVITADO && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(alias) ? alias : null
}
