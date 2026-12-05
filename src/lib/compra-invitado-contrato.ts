export const SESION_INVITADO_HEADER = "X-Deligo-Sesion-Invitado"
export const NEGOCIO_INVITADO_HEADER = "X-Deligo-Negocio"
export const RECHAZO_COMPRA_INVITADA_HEADER = "X-Deligo-Compra-Rechazada"
export const CLAVE_PEDIDO_PATRON = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const MAX_ALIAS_INVITADO = 60
export const CART_STORAGE_NAME = "deligo-cart-v2"

export interface ReciboInvitado {
  codigo: string
  metodoEntrega: string
  total: number
}

export function leerAliasInvitado(value: unknown): string | null {
  if (typeof value !== "string") return null
  const alias = value.trim()
  // No permitir controles de presentación ni caracteres de control en avisos operativos.
  return alias && alias.length <= MAX_ALIAS_INVITADO && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(alias) ? alias : null
}
