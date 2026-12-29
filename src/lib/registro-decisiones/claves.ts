import type { Entorno } from "./formato"
import type { Llavero } from "./firma"

/**
 * Claves PÚBLICAS por entorno, con la secuencia desde la que se relevan o revocan (contrato §15.2). Vacío: todavía no hay claves
 * reales, y sin ellas un entorno que exija el registro no abre. Las de «local» salen de un archivo (configuracion.ts).
 */
export const CLAVES_PUBLICAS: Readonly<Record<Entorno, Llavero>> = { production: [], testing: [], local: [] }
