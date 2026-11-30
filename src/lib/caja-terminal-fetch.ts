// ============================================
// T7-F2 — transporte de la Caja en la terminal
// ============================================
// La terminal reutiliza TODOS los componentes y rutas de la Caja personal (/api/operativo/caja/[slug]/**).
// Este adaptador se instala sobre window.fetch y agrega a las rutas de Caja del negocio (mismo origen) los
// encabezados del contexto de terminal:
//   - X-DeliGO-Contexto: terminal → el servidor evalúa SÓLO la sesión de terminal (nunca la personal);
//   - X-DeliGO-Identificacion: <id> → la identificación con la que se CARGÓ esta página.
//
// Reglas de aislamiento (corrección de la revisión independiente):
//   1. La identificación es FIJA durante toda la vida del documento: el adaptador la recibe por valor, no
//      por referencia. Una operación iniciada para el responsable A — aun demorada, en un callback o en un
//      reintento — sólo puede salir con la identificación de A. Cuando cambia el responsable, la página se
//      VUELVE A CARGAR (el proveedor lo hace), así ninguna promesa de A sigue viva con un transporte de B.
//      Si en el servidor ya es otra la identificación activa, la operación de A se rechaza (nunca se
//      atribuye a B).
//   2. Sin identificación, una petición de Caja originada en la terminal NO sale (respuesta 401 local, sin
//      red): nunca viaja sin encabezados, porque el navegador podría tener una sesión personal válida.
//   3. Al salir de la Caja de la terminal el adaptador NO se retira: queda CERRADO hasta recargar. Toda
//      petición de Caja posterior se bloquea (401 local) y fuerza la recarga del documento.
//   4. Si el servidor pide confirmación con PIN (403 CONFIRMACION_PIN_REQUERIDA), se pide al responsable
//      y se reintenta UNA vez la MISMA petición (mismo cuerpo, misma Idempotency-Key, misma identificación).
// No guarda nada en el navegador. Ninguno de los encabezados autoriza nada por sí mismo.

export const CAJA_TERMINAL_HEADERS = {
  contexto: "X-DeliGO-Contexto",
  identificacion: "X-DeliGO-Identificacion",
} as const

export interface AdaptadorCajaTerminal {
  slug: string
  /** Identificación con la que se cargó la página (null: todavía nadie identificado → se bloquea). */
  identificacionId: string | null
  /** Pide el PIN del responsable para `contexto`. true si quedó confirmado. */
  confirmar: (contexto: string) => Promise<boolean>
  /** Se llama cuando una petición de Caja llega con el transporte cerrado (el proveedor recarga). */
  alCerrado?: () => void
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface TransporteCajaTerminal {
  fetch: FetchFn
  /** Deja el transporte cerrado: bloquea las rutas de Caja del negocio hasta recargar el documento. */
  cerrar: () => void
  readonly cerrado: boolean
}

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

const bloqueada = (estado: "identificacion_requerida" | "terminal_cerrada") =>
  new Response(JSON.stringify({ ok: false, estado, error: "No autenticado" }), {
    status: 401,
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  })

/** Crea el transporte (puro: recibe el fetch original y el origen; útil en pruebas). */
export function crearTransporteCajaTerminal(original: FetchFn, origen: string, adaptador: AdaptadorCajaTerminal): TransporteCajaTerminal {
  const identificacionId = adaptador.identificacionId // FIJA: nunca se vuelve a leer
  let cerrado = false

  const conEncabezados = (input: RequestInfo | URL, init: RequestInit | undefined, id: string): [RequestInfo | URL, RequestInit] => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set(CAJA_TERMINAL_HEADERS.contexto, "terminal")
    headers.set(CAJA_TERMINAL_HEADERS.identificacion, id)
    return [input, { ...init, headers }]
  }

  const envuelto: FetchFn = async (input, init) => {
    if (!esRutaCajaDelNegocio(rutaMismoOrigen(input, origen), adaptador.slug)) return original(input, init)
    if (cerrado) {
      adaptador.alCerrado?.()
      return bloqueada("terminal_cerrada")
    }
    if (!identificacionId) return bloqueada("identificacion_requerida")
    // Una Request con cuerpo sólo se puede leer una vez: se clona ANTES del primer envío.
    const respaldo = input instanceof Request ? input.clone() : input
    const respuesta = await original(...conEncabezados(input, init, identificacionId))
    if (respuesta.status !== 403) return respuesta
    const datos = (await respuesta.clone().json().catch(() => null)) as { code?: unknown; contexto?: unknown } | null
    if (datos?.code !== "CONFIRMACION_PIN_REQUERIDA" || typeof datos.contexto !== "string") return respuesta
    const confirmado = await adaptador.confirmar(datos.contexto)
    // Sin confirmación, o si mientras tanto se cerró el transporte, no se reintenta.
    if (!confirmado || cerrado) return respuesta
    return original(...conEncabezados(respaldo, init, identificacionId))
  }

  return {
    fetch: envuelto,
    cerrar: () => {
      cerrado = true
    },
    get cerrado() {
      return cerrado
    },
  }
}

// Un solo transporte por documento. Se conserva (cerrado) aunque la Caja de la terminal se desmonte.
let instalado: TransporteCajaTerminal | null = null

/**
 * Instala el transporte en window.fetch. Devuelve null si ya hay uno en este documento (p. ej. se volvió a la
 * Caja de la terminal por navegación interna): el proveedor debe recargar el documento.
 */
export function instalarFetchCajaTerminal(adaptador: AdaptadorCajaTerminal): TransporteCajaTerminal | null {
  if (typeof window === "undefined") return null
  if (instalado) return null
  const transporte = crearTransporteCajaTerminal(window.fetch.bind(window), window.location.origin, adaptador)
  window.fetch = transporte.fetch as typeof fetch
  instalado = transporte
  return transporte
}

/** Sólo para pruebas: el estado de módulo no sobrevive a una recarga real del documento. */
export function __reiniciarTransporteParaPruebas(fetchOriginal?: typeof fetch) {
  instalado = null
  if (fetchOriginal && typeof window !== "undefined") window.fetch = fetchOriginal
}
