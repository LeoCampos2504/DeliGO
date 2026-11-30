// ============================================
// T7-F2 — transporte de la Caja en la terminal
// ============================================
// La terminal reutiliza TODOS los componentes y rutas de la Caja personal (/api/operativo/caja/[slug]/**).
// Mientras la pantalla de la terminal está montada, este adaptador agrega a ESAS peticiones (mismo
// origen, mismo negocio) los dos encabezados del contexto de terminal:
//   - X-DeliGO-Contexto: terminal → el servidor evalúa SÓLO la sesión de terminal (nunca la personal);
//   - X-DeliGO-Identificacion: <id> → la identificación que la pantalla muestra; si en el servidor ya es
//     otra (cambio de responsable en otra pestaña), la operación se rechaza en vez de atribuirse a otro.
// Ninguno de los dos autoriza nada por sí mismo. Si el servidor pide la confirmación con PIN de una
// operación sensible (403 CONFIRMACION_PIN_REQUERIDA), se la pide al responsable y reintenta UNA vez la
// MISMA petición (mismo cuerpo, misma Idempotency-Key). No guarda nada en el navegador.

export const CAJA_TERMINAL_HEADERS = {
  contexto: "X-DeliGO-Contexto",
  identificacion: "X-DeliGO-Identificacion",
} as const

export interface AdaptadorCajaTerminal {
  slug: string
  /** Identificación que la pantalla muestra ahora (null: nadie identificado → no se agrega). */
  identificacionId: () => string | null
  /** Pide el PIN del responsable para `contexto`. true si quedó confirmado. */
  confirmar: (contexto: string) => Promise<boolean>
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** Ruta relativa de la petición si es del mismo origen; null si es de otro origen. */
function rutaMismoOrigen(input: RequestInfo | URL, origen: string): string | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  try {
    const url = new URL(raw, origen)
    return url.origin === origen ? url.pathname : null
  } catch {
    return null
  }
}

export function esRutaCajaDelNegocio(ruta: string | null, slug: string): boolean {
  return Boolean(ruta && ruta.startsWith(`/api/operativo/caja/${encodeURIComponent(slug)}/`))
}

/** Crea el fetch envuelto (puro: recibe el fetch original y el origen; útil en pruebas). */
export function crearFetchCajaTerminal(original: FetchFn, origen: string, adaptador: AdaptadorCajaTerminal): FetchFn {
  const conEncabezados = (input: RequestInfo | URL, init: RequestInit | undefined, identificacionId: string): [RequestInfo | URL, RequestInit] => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set(CAJA_TERMINAL_HEADERS.contexto, "terminal")
    headers.set(CAJA_TERMINAL_HEADERS.identificacion, identificacionId)
    return [input, { ...init, headers }]
  }

  return async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!esRutaCajaDelNegocio(rutaMismoOrigen(input, origen), adaptador.slug)) return original(input, init)
    const id = adaptador.identificacionId()
    if (!id) return original(input, init)
    // Una Request con cuerpo sólo se puede leer una vez: se clona ANTES del primer envío.
    const respaldo = input instanceof Request ? input.clone() : input
    const respuesta = await original(...conEncabezados(input, init, id))
    if (respuesta.status !== 403) return respuesta
    const datos = await respuesta.clone().json().catch(() => null) as { code?: unknown; contexto?: unknown } | null
    if (datos?.code !== "CONFIRMACION_PIN_REQUERIDA" || typeof datos.contexto !== "string") return respuesta
    const confirmado = await adaptador.confirmar(datos.contexto)
    const idActual = adaptador.identificacionId()
    // Nunca se reintenta con otra identificación que la de la petición original.
    if (!confirmado || idActual !== id) return respuesta
    return original(...conEncabezados(respaldo, init, id))
  }
}

/** Instala el adaptador en window.fetch mientras la pantalla de la terminal esté montada. */
export function instalarFetchCajaTerminal(adaptador: AdaptadorCajaTerminal): () => void {
  if (typeof window === "undefined") return () => {}
  const original = window.fetch
  const envuelto = crearFetchCajaTerminal(original.bind(window), window.location.origin, adaptador)
  window.fetch = envuelto as typeof fetch
  return () => {
    if (window.fetch === (envuelto as typeof fetch)) window.fetch = original
  }
}
