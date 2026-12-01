// ============================================
// T7-F4 — altas del catálogo del empleado con resultado incierto (navegador)
// ============================================
// Antes de enviar un alta (producto o variantes nuevas) la pantalla la guarda como «pendiente» en el navegador,
// separada por negocio y por operador (en la terminal compartida otro responsable nunca ve ni reenvía la de otro).
// Módulo chico y sin dependencias para que las pantallas de Caja puedan saber si hay algo pendiente sin cargar el
// catálogo completo.

export const baseCatalogo = (slug: string) => `/api/operativo/caja/${encodeURIComponent(slug)}/catalogo`
export const clavePendiente = (base: string, operadorId: string) => `deligo:catalogo-pendiente:${base}:${operadorId}`

/**
 * ¿El PROPIO operador tiene un alta sin confirmar en este negocio? Los accesos de la Caja personal y de la terminal
 * lo usan para llevarlo a «Productos» a resolverla aunque su permiso haya vencido (sólo consultar o reenviar esa misma
 * operación; el catálogo y las operaciones nuevas siguen exigiendo el permiso en el servidor).
 */
export function hayAltaPendiente(slug: string, operadorId: string | null | undefined): boolean {
  if (!operadorId || typeof window === "undefined") return false
  try { return Boolean(window.localStorage.getItem(clavePendiente(baseCatalogo(slug), operadorId))) } catch { return false }
}
