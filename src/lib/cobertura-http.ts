import { NextResponse } from "next/server"
import { CoberturaConfigInvalidaError, CoberturaServicioError } from "@/lib/cobertura-servicio"
import { safeErrorForLog } from "@/lib/log-safe-error"

// T7-F18-B/C/D: respuestas HTTP de la cobertura comercial — siempre sin caché
// (contienen configuración privada o estado comercial del negocio).
export const COBERTURA_NO_STORE = { "Cache-Control": "private, no-store" } as const

export function coberturaJson<T>(data: T, init?: { status?: number }) {
  return NextResponse.json(data, { status: init?.status ?? 200, headers: COBERTURA_NO_STORE })
}

export function respuestaErrorCobertura(error: unknown, contexto: string) {
  if (error instanceof CoberturaServicioError) {
    return coberturaJson({ error: error.message, code: error.code, ...error.extra }, { status: error.status })
  }
  if (error instanceof CoberturaConfigInvalidaError) {
    return coberturaJson({ error: "La configuración de cobertura no está disponible", code: error.code }, { status: 503 })
  }
  console.error(`[Cobertura] ${contexto}:`, safeErrorForLog(error))
  return coberturaJson({ error: "Error interno del servidor" }, { status: 500 })
}
