// T7-F19-C2 (acceso unificado): rutas, enlaces antiguos y origen de regreso de «Mis pedidos».
// Funciones puras (salvo el registro de origen, en memoria): sin datos de pedidos, sin almacenamiento web.

export const RUTA_MIS_PEDIDOS = "/cliente/mis-pedidos"
export const RUTA_INICIO_CLIENTE = "/cliente"

/**
 * Parámetros de enlace de pedido que se conservan al redirigir un enlace antiguo `?tab=pedidos`:
 * los consumen `ClientOrdersPanel` (`pedidoId`, `review`, `focusPedido`) y el `ChatProvider` global
 * (`chat`), que los leen de la URL al montar. `tab` nunca se reenvía.
 */
export const PARAMETROS_ENLACE_PEDIDO = ["pedidoId", "review", "focusPedido", "chat"] as const

/** Parámetros que `/` reenvía a `/cliente/` (antes se perdían: `reviewReplyNotification` usa `/?tab=pedidos`). */
export const PARAMETROS_RAIZ_REENVIADOS = ["tab", ...PARAMETROS_ENLACE_PEDIDO] as const

const LARGO_MAXIMO_PARAMETRO = 200

function copiarParametros(origen: URLSearchParams, destino: URLSearchParams, nombres: readonly string[]) {
  for (const nombre of nombres) {
    const valor = origen.get(nombre)
    if (valor && valor.length <= LARGO_MAXIMO_PARAMETRO) destino.set(nombre, valor)
  }
}

/** Destino de un enlace antiguo `/cliente?tab=pedidos[&pedidoId=…&focusPedido=1|&review=1][&chat=…]`. */
export function rutaSeccionDesdeEnlaceAntiguo(params: URLSearchParams): string {
  const destino = new URLSearchParams({ pestana: "cuenta" })
  copiarParametros(params, destino, PARAMETROS_ENLACE_PEDIDO)
  return `${RUTA_MIS_PEDIDOS}?${destino.toString()}`
}

/** Destino de `/` con su consulta: sólo los parámetros conocidos, el resto se descarta como antes. */
export function rutaClienteDesdeRaiz(params: Record<string, string | string[] | undefined> | undefined): string {
  const origen = new URLSearchParams()
  for (const nombre of PARAMETROS_RAIZ_REENVIADOS) {
    const valor = params?.[nombre]
    const unico = Array.isArray(valor) ? valor[0] : valor
    if (typeof unico === "string") origen.set(nombre, unico)
  }
  const destino = new URLSearchParams()
  copiarParametros(origen, destino, PARAMETROS_RAIZ_REENVIADOS)
  const consulta = destino.toString()
  return `/cliente/${consulta ? `?${consulta}` : ""}`
}

/** Rutas donde está montada la burbuja «Mis pedidos» (layouts de `/cliente` y `/n`). */
export function tieneAccesoUnificadoPedidos(pathname: string | null): boolean {
  if (!pathname) return false
  return pathname === "/cliente" || pathname.startsWith("/cliente/") || pathname.startsWith("/n/")
}

/** Ruta interna de la misma aplicación: empieza con una sola «/», sin esquema, host ni barras invertidas. */
export function esRutaInternaSegura(ruta: unknown): ruta is string {
  if (typeof ruta !== "string" || ruta.length === 0 || ruta.length > 2048) return false
  if (!ruta.startsWith("/") || ruta.startsWith("//") || ruta.includes("\\")) return false
  if (/[\u0000-\u001f\u007f]/.test(ruta)) return false
  try {
    const base = "https://deligo.invalid"
    return new URL(ruta, base).origin === base
  } catch {
    return false
  }
}

// ── Origen de regreso ──
// La burbuja registra la ruta de origen justo antes de navegar a la sección. La sección lo consume UNA
// vez al montar y lo conserva en su propia instancia: mientras esa instancia vive, la entrada anterior
// del historial es el origen y «Volver» hace `router.back()`. Sin origen (enlace directo, notificación,
// recarga, PWA abierta en frío, regreso con Adelante) «Volver» va a `/cliente` con `replace`.
// Sólo en memoria; nunca se acepta una ruta externa.

const VIGENCIA_ORIGEN_MS = 10_000
let origenPendiente: { ruta: string; registrado: number } | null = null

export function registrarOrigenMisPedidos(ruta: unknown, ahora = Date.now()) {
  origenPendiente = esRutaInternaSegura(ruta) && !ruta.startsWith(RUTA_MIS_PEDIDOS) ? { ruta, registrado: ahora } : null
}

export function consumirOrigenMisPedidos(ahora = Date.now()): string | null {
  const pendiente = origenPendiente
  origenPendiente = null
  if (!pendiente || ahora - pendiente.registrado > VIGENCIA_ORIGEN_MS) return null
  return pendiente.ruta
}
