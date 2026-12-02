// ============================================
// DeliGO — Generación del slug de un negocio nuevo (T7-F5, F-T7-17)
// ============================================
// El registro armaba el slug con `generateSlug(nombre)` y, ante colisión, le agregaba
// `-<Date.now() en base36>`; el nombre comercial no tiene tope, así que un nombre muy
// largo producía un slug que las rutas públicas de mesa (validador compartido de
// src/lib/slug-publico.ts, máximo SLUG_PUBLICO_MAX_LENGTH) rechazarían.
//
// Reglas:
//   - Una sola longitud máxima compartida: SLUG_PUBLICO_MAX_LENGTH (generación y
//     validación usan la misma constante).
//   - Sólo se limita el SLUG: el nombre comercial se guarda completo.
//   - La base se recorta a SLUG_BASE_MAX_LENGTH, reservando lugar para el sufijo de
//     colisión («-» + hasta 11 caracteres; hoy Date.now() en base36 ocupa 8), sin
//     dejar un «-» final colgando.
//   - Un nombre sin ningún carácter utilizable (p. ej. sólo símbolos) produce la base
//     "negocio" en vez de un slug vacío, que ninguna ruta pública aceptaría.
//   - La unicidad sigue igual: el registro consulta si la base existe y, si existe,
//     agrega el sufijo; `Negocio.slug` es único en la base.
//   - Sólo afecta a negocios NUEVOS: ningún slug existente se recalcula ni se renombra.

import { generateSlug } from "@/lib/utils"
import { SLUG_PUBLICO_MAX_LENGTH } from "@/lib/slug-publico"

export const SLUG_SUFIJO_COLISION_MAX_LENGTH = 11
/** «-» + sufijo de colisión. */
export const SLUG_BASE_MAX_LENGTH = SLUG_PUBLICO_MAX_LENGTH - 1 - SLUG_SUFIJO_COLISION_MAX_LENGTH
export const SLUG_BASE_FALLBACK = "negocio"

export function slugBaseNegocio(nombre: string): string {
  const base = generateSlug(nombre).slice(0, SLUG_BASE_MAX_LENGTH).replace(/-+$/, "")
  return base || SLUG_BASE_FALLBACK
}

export function slugNegocioConSufijo(base: string, sufijo: string): string {
  return `${base.slice(0, SLUG_BASE_MAX_LENGTH)}-${sufijo.slice(0, SLUG_SUFIJO_COLISION_MAX_LENGTH)}`
}
