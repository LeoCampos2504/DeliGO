// ============================================
// DeliGO — Validador compartido del slug público de un negocio (T7-F5, F-T7-15)
// ============================================
// Única regla para el `slug` que llega del cliente a las rutas públicas de mesa
// (GET /api/public/mesa-cuenta y POST /api/public/mesa-geofence). Antes cada ruta
// tenía la suya: mesa-cuenta exigía /^[a-z0-9-]{1,80}$/ (con minúsculas forzadas) y
// mesa-geofence aceptaba cualquier texto. Un slug real con «_» o de más de 80
// caracteres abría la ocupación por la geocerca pero su cuenta respondía 400.
//
// Decisiones:
//   - Alfabeto: letras, dígitos, «_» y «-». `generateSlug` (registro) sólo produce
//     [a-z0-9-] y los negocios creados por otras vías existentes tienen «_»; ninguno
//     de esos caracteres necesita codificarse en una URL.
//   - Sin normalización: sólo se recortan espacios exteriores. NUNCA se cambia
//     mayúsculas/minúsculas ni se reemplazan caracteres: la búsqueda en la base es
//     exacta (`Negocio.slug` es único y sensible a mayúsculas), así que un texto
//     modificado podría identificar a OTRO negocio. Un slug con mayúsculas pasa el
//     formato y, si no existe exactamente así, responde igual que un negocio
//     inexistente.
//   - Longitud máxima 160: el registro produce slugs de largo ≤ nombre + 9
//     (sufijo `-<base36>` ante colisión) y el nombre no tiene un tope propio; el
//     slug más largo observado en TESTING tiene 89. 160 deja margen para nombres
//     reales y mantiene acotada la clave del rate limiter y la consulta a la base.
//   - El slug es un dato PÚBLICO (impreso en el QR): sólo sirve para resolver el
//     negocio. Nunca autoriza nada; la autorización de la cuenta es exclusivamente la
//     credencial de ocupación (cookie HttpOnly) revalidada en el servidor.

export const SLUG_PUBLICO_MAX_LENGTH = 160

const SLUG_PUBLICO_PATTERN = /^[A-Za-z0-9_-]+$/

/** Devuelve el slug tal cual (sin espacios exteriores) si tiene un formato válido; si no, `null`. */
export function parseSlugPublico(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  // Corte previo barato: nunca se recorre ni se recorta un texto absurdamente largo.
  if (raw.length > SLUG_PUBLICO_MAX_LENGTH * 2) return null
  const value = raw.trim()
  if (value.length === 0 || value.length > SLUG_PUBLICO_MAX_LENGTH) return null
  return SLUG_PUBLICO_PATTERN.test(value) ? value : null
}
