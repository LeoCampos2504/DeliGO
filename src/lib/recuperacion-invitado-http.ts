import type { NextRequest } from "next/server"
import { invitadoJson } from "@/lib/invitado-http"
import { checkRateLimit, createRateLimitKey, getClientIp } from "@/lib/rate-limit"

// T7-F19-C5: respuestas HTTP compartidas por las rutas de recuperación. Ninguna lleva la clave ni su derivado, y
// ningún log incluye el cuerpo de la solicitud.
const MAX_CUERPO = 2048

export const respuestasRecuperacion = {
  noVerificable: () => invitadoJson({ code: "CLAVE_NO_VERIFICABLE", error: "No pudimos verificar esa clave." }, 404),
  sinConfigurar: () => invitadoJson({ code: "RECUPERACION_NO_DISPONIBLE", error: "La recuperación de pedidos no está disponible en este momento." }, 503),
  repetirReserva: () => invitadoJson({ code: "REPETIR_RESERVA" }, 409),
  limitada: () => {
    const res = invitadoJson({ code: "RECUPERACION_LIMITADA", error: "Demasiados intentos. Esperá un momento y volvé a intentar." }, 429)
    res.headers.set("Retry-After", "60")
    return res
  },
  error: () => invitadoJson({ error: "No se pudo completar la recuperación." }, 500),
}

/** Límite blando por IP (en memoria). Los presupuestos persistentes son la autoridad. */
export function limiteIpRecuperacion(req: NextRequest): boolean {
  return checkRateLimit("invitadoRecuperacion", createRateLimitKey(getClientIp(req))).allowed
}

/** Cuerpo JSON acotado; undefined si falta, es inválido o supera el tope. */
export async function leerCuerpoRecuperacion(req: NextRequest): Promise<Record<string, unknown> | undefined> {
  try {
    const texto = await req.text()
    if (!texto || texto.length > MAX_CUERPO) return undefined
    const valor = JSON.parse(texto) as unknown
    return valor && typeof valor === "object" && !Array.isArray(valor) ? valor as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}
