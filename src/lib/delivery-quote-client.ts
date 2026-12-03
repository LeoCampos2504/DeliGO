// ============================================
// DeliGO — Cotización de delivery en el cliente (T7-F18-A, F-T7-25)
// ============================================
// Lógica pura (sin React ni DOM) que usan el carrito y la página del negocio
// para consultar `GET /api/negocio/delivery-zonas`. Antes cada consumidor
// hacía `fetch(...).then(r => r.json())` sin mirar `res.ok`: un 401/500 se
// interpretaba como «delivery sin zona» y se mostraba en silencio el precio
// plano del negocio como si fuera el confirmado.
//
// Reglas:
//   - Sólo una respuesta 2xx con forma válida es una cotización. Un error HTTP,
//     de red o una respuesta malformada es `error` (nunca cobertura ni precio).
//   - Cada cotización lleva la clave (slug + coordenadas) para la que se pidió:
//     una respuesta de una dirección anterior nunca se aplica a la vigente.
//   - Se puede confirmar delivery sólo con una cotización `valida` para la
//     dirección vigente. El servidor igual vuelve a cotizar al crear el pedido
//     (autoridad única `resolveDeliveryQuote`); esto evita mostrar un precio
//     que no se va a cobrar.

export type EstadoCotizacionDelivery =
  | { estado: "inactiva" }
  | { estado: "consultando"; clave: string }
  | { estado: "valida"; clave: string; precioDelivery: number; zonaNombre: string | null; mode: "simple" | "expert" }
  | { estado: "fuera_de_zona"; clave: string }
  | { estado: "no_disponible"; clave: string }
  | { estado: "error"; clave: string }

export interface DestinoCotizacion {
  slug: string
  lat: number
  lng: number
}

export function claveCotizacionDelivery(destino: DestinoCotizacion): string {
  return `${destino.slug}|${destino.lat}|${destino.lng}`
}

export function urlCotizacionDelivery(destino: DestinoCotizacion): string {
  const params = new URLSearchParams({ slug: destino.slug, lat: String(destino.lat), lng: String(destino.lng) })
  return `/api/negocio/delivery-zonas?${params.toString()}`
}

/** Interpreta la respuesta HTTP. Nunca devuelve `valida` para un error o una forma inesperada. */
export function interpretarRespuestaCotizacion(clave: string, ok: boolean, data: unknown): EstadoCotizacionDelivery {
  if (!ok || typeof data !== "object" || data === null) return { estado: "error", clave }
  const d = data as Record<string, unknown>
  if (d.delivery === true) {
    const precio = d.precioDelivery
    const modo = d.mode
    if (typeof precio !== "number" || !Number.isFinite(precio) || precio < 0) return { estado: "error", clave }
    if (modo !== "simple" && modo !== "expert") return { estado: "error", clave }
    return {
      estado: "valida",
      clave,
      precioDelivery: precio,
      zonaNombre: typeof d.zonaNombre === "string" ? d.zonaNombre : null,
      mode: modo,
    }
  }
  if (d.delivery === false && d.reason === "outside_zones") return { estado: "fuera_de_zona", clave }
  if (d.delivery === false && d.reason === "no_delivery") return { estado: "no_disponible", clave }
  return { estado: "error", clave }
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>

/** Consulta la cotización. Devuelve `null` sólo si la consulta fue cancelada. */
export async function consultarCotizacionDelivery(
  fetchImpl: FetchLike,
  destino: DestinoCotizacion,
  signal?: AbortSignal
): Promise<EstadoCotizacionDelivery | null> {
  const clave = claveCotizacionDelivery(destino)
  try {
    const res = await fetchImpl(urlCotizacionDelivery(destino), { signal })
    if (signal?.aborted) return null
    if (!res.ok) return { estado: "error", clave }
    let data: unknown
    try {
      data = await res.json()
    } catch {
      return signal?.aborted ? null : { estado: "error", clave }
    }
    if (signal?.aborted) return null
    return interpretarRespuestaCotizacion(clave, true, data)
  } catch {
    return signal?.aborted ? null : { estado: "error", clave }
  }
}

/**
 * Estado aplicable a la dirección vigente: si el estado guardado corresponde a
 * otra clave (dirección anterior), se considera que la vigente se está
 * consultando — nunca se muestra ni se usa la cotización vieja.
 */
export function cotizacionVigente(
  estado: EstadoCotizacionDelivery,
  destino: DestinoCotizacion | null
): EstadoCotizacionDelivery {
  if (!destino) return { estado: "inactiva" }
  const clave = claveCotizacionDelivery(destino)
  if (estado.estado === "inactiva" || estado.clave !== clave) return { estado: "consultando", clave }
  return estado
}

/** Sólo una cotización válida para la dirección vigente permite confirmar por delivery. */
export function puedeConfirmarDelivery(estado: EstadoCotizacionDelivery, destino: DestinoCotizacion | null): boolean {
  if (!destino) return false
  return estado.estado === "valida" && estado.clave === claveCotizacionDelivery(destino)
}

/** El delivery no puede ofrecerse para la dirección (fuera de zona o negocio sin delivery). */
export function deliveryNoDisponible(estado: EstadoCotizacionDelivery): boolean {
  return estado.estado === "fuera_de_zona" || estado.estado === "no_disponible"
}

/**
 * Cambio automático a retiro (comportamiento existente del carrito): sólo
 * cuando el delivery no puede ofrecerse para la dirección y el negocio tiene
 * retiro habilitado. Un negocio «solo delivery» nunca termina en retiro, y un
 * error de consulta nunca cambia el método (se reintenta).
 */
export function debeCambiarARetiro(
  estado: EstadoCotizacionDelivery,
  metodoEntrega: string,
  retiroHabilitado: boolean | undefined
): boolean {
  return deliveryNoDisponible(estado) && metodoEntrega === "domicilio" && retiroHabilitado !== false
}

export interface ControladorCotizacion {
  /** Pide la cotización del destino (o la desactiva con `null`). Ignora repeticiones del mismo destino ya cotizado. */
  consultar: (destino: DestinoCotizacion | null) => void
  /** Vuelve a consultar el destino vigente (p. ej. después de un error). */
  reintentar: () => void
  /** Cancela la consulta en curso (desmontaje). */
  cancelar: () => void
  estado: () => EstadoCotizacionDelivery
}

/**
 * Controlador sin React: una consulta por destino, cancelación de la anterior
 * al cambiar de dirección y descarte de respuestas tardías.
 */
export function crearControladorCotizacion(
  fetchImpl: FetchLike,
  onCambio: (estado: EstadoCotizacionDelivery) => void
): ControladorCotizacion {
  let estado: EstadoCotizacionDelivery = { estado: "inactiva" }
  let destinoVigente: DestinoCotizacion | null = null
  let enCurso: AbortController | null = null
  let secuencia = 0

  const fijar = (nuevo: EstadoCotizacionDelivery) => {
    estado = nuevo
    onCambio(nuevo)
  }

  const lanzar = (destino: DestinoCotizacion) => {
    enCurso?.abort()
    const controlador = new AbortController()
    enCurso = controlador
    const mia = ++secuencia
    fijar({ estado: "consultando", clave: claveCotizacionDelivery(destino) })
    void consultarCotizacionDelivery(fetchImpl, destino, controlador.signal).then((resultado) => {
      if (resultado === null || mia !== secuencia) return // cancelada o superada por otra dirección
      enCurso = null
      fijar(resultado)
    })
  }

  return {
    consultar(destino) {
      if (!destino) {
        destinoVigente = null
        secuencia++
        enCurso?.abort()
        enCurso = null
        if (estado.estado !== "inactiva") fijar({ estado: "inactiva" })
        return
      }
      const clave = claveCotizacionDelivery(destino)
      if (destinoVigente && claveCotizacionDelivery(destinoVigente) === clave && estado.estado !== "inactiva") {
        return // mismo destino: no se repite la consulta (el reintento es explícito)
      }
      destinoVigente = destino
      lanzar(destino)
    },
    reintentar() {
      if (destinoVigente) lanzar(destinoVigente)
    },
    cancelar() {
      // Se olvida el destino: un nuevo `consultar` (p. ej. al volver a montar)
      // debe lanzar la consulta otra vez en lugar de esperar una cancelada.
      destinoVigente = null
      secuencia++
      enCurso?.abort()
      enCurso = null
    },
    estado: () => estado,
  }
}
