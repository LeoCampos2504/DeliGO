// ============================================
// DeliGO — Cobertura comercial del lado del cliente (T7-F18-B/C/D)
// ============================================
// Pura (sin React ni red): arma los campos de ubicación del pedido y clasifica
// las respuestas de cobertura. El servidor es la única autoridad: acá nunca se
// decide si un pedido está permitido, sólo qué se envía y qué se muestra.

import { evaluarLecturaGps, mapearErrorGeolocalizacion, type ErrorGpsCliente } from "@/lib/cobertura-comercial"
import type { ClientGeolocationResult } from "@/lib/client-geolocation"

export interface EstadoCoberturaNegocio {
  requiereUbicacionParaPedir: boolean
  configurada: boolean
  pedidosOnlineSuspendidos: boolean
}

export type CamposUbicacionPedido =
  | { ubicacionActual: { lat: number; lng: number; accuracy: number; capturadaEn: number; enviadaEn: number } }
  | { ubicacionActualError: ErrorGpsCliente }
  | Record<string, never>

/**
 * `capturadaEn` es SIEMPRE `position.timestamp` (momento de captura del
 * dispositivo); `enviadaEn` es el reloj del mismo dispositivo al enviar. Si el
 * helper no trae marca de captura válida no se inventa: se envía sin ella y el
 * servidor la clasifica como lectura inválida.
 */
export function camposUbicacionPedido(lectura: ClientGeolocationResult | null, enviadaEn: number): CamposUbicacionPedido {
  if (!lectura) return {}
  if (!lectura.ok) return { ubicacionActualError: mapearErrorGeolocalizacion(lectura.reason) }
  return {
    ubicacionActual: {
      lat: lectura.lat,
      lng: lectura.lng,
      accuracy: lectura.accuracy,
      capturadaEn: lectura.timestamp,
      enviadaEn,
    },
  }
}

export function evaluarUbicacionCliente(lectura: ClientGeolocationResult | null, ahora: number) {
  const campos = camposUbicacionPedido(lectura, ahora)
  return evaluarLecturaGps(
    "ubicacionActual" in campos ? campos.ubicacionActual : undefined,
    "ubicacionActualError" in campos ? campos.ubicacionActualError : undefined,
  )
}

// Sólo retiro y delivery fuera de OFF leen el GPS al confirmar. Mesa nunca
// (tiene su propia geocerca). Un 403 de GPS del servidor prevalece sobre una
// ficha atrasada para el próximo envío manual del mismo intento.
export function requiereLecturaGpsCobertura(params: {
  metodoEntrega: string
  cobertura: EstadoCoberturaNegocio | undefined | null
  gpsRequeridoPorServidor?: boolean
}): boolean {
  if (params.metodoEntrega !== "retiro" && params.metodoEntrega !== "domicilio") return false
  return params.cobertura?.requiereUbicacionParaPedir === true || params.gpsRequeridoPorServidor === true
}

export function esRechazoCobertura(status: number, code: unknown): code is string {
  return status === 403 && typeof code === "string" && code.startsWith("COBERTURA_")
}

export function esCambioConfiguracionNegocio(status: number, code: unknown): boolean {
  return status === 409 && code === "CONFIGURACION_NEGOCIO_CAMBIO"
}

// Los rechazos por lectura de GPS se resuelven reintentando (con permiso o
// mejor señal); los de ubicación/dirección fuera de cobertura, no.
export function rechazoCoberturaReintentable(code: string): boolean {
  return code.startsWith("COBERTURA_GPS_")
}
