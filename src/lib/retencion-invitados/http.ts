// T7-F19-C7 etapa 3: respuestas del panel de retención. Siempre sin caché. Traduce los rechazos de la base: las condiciones viven ahí (M85,
// M90 y M91) y acá no se repiten ni se relajan.
import { NextResponse, type NextRequest } from "next/server"
import { rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { RetencionCambiadaError } from "./control"

export const retencionJson = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } })

/** Autoriza y, si es una escritura, exige el mismo origen. */
export async function autorizarRetencion(req: NextRequest): Promise<{ admin: { id: string } } | { respuesta: Response }> {
  if (req.method !== "GET") {
    const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
    if (origen) return { respuesta: origen }
  }
  const auth = await requireSuperadminSession(req)
  return auth.ok ? { admin: { id: auth.admin.id } } : { respuesta: retencionJson({ error: "Acceso denegado" }, auth.status) }
}

export function limitarRetencion(req: NextRequest, adminId: string): Response | null {
  const limite = checkRateLimit("superadminPrivilegedMutation", createRateLimitKey(getClientIp(req), adminId))
  return limite.allowed ? null : rateLimitResponse(limite)
}

const RECHAZOS: Record<string, string> = {
  DELIGO_C7_PLAZOS_EN_ACTIVO: "Con la retención activa los plazos no se cambian. Apagala primero.",
  DELIGO_C7_SIN_SIMULACION: "Falta una simulación de las últimas 24 horas hecha con esta configuración.",
  DELIGO_C7_SIN_REGISTRO: "El registro externo no está iniciado o tiene un bloqueo.",
  DELIGO_C7_PRODUCTION_SIN_HABILITAR: "En Production la retención no se puede activar todavía.",
}

export function errorRetencion(error: unknown, contexto: string) {
  if (error instanceof RetencionCambiadaError) {
    return retencionJson({ error: "La configuración cambió mientras la mirabas. Revisala y volvé a intentar.", code: "RETENCION_CAMBIADA" }, 409)
  }
  const e = error as { code?: unknown; message?: unknown; meta?: unknown }
  const texto = `${String(e?.message ?? "")} ${JSON.stringify(e?.meta ?? {})}`
  const codigo = texto.match(/DELIGO_C7_[A-Z_]+/g)?.at(-1)
  if (codigo && RECHAZOS[codigo]) return retencionJson({ error: RECHAZOS[codigo], code: codigo }, 409)
  if (texto.includes("retencion_invitados_control_activo_check")) return retencionJson({ error: "Faltan plazos o la política sobre los mensajes.", code: "PLAZOS_INCOMPLETOS" }, 409)
  if (texto.includes("retencion_invitados_control_plazos_check")) return retencionJson({ error: "Algún plazo es menor que el mínimo.", code: "PLAZOS_INVALIDOS" }, 400)
  console.error(`[Retención] ${contexto}:`, safeErrorForLog(error))
  // Una espera agotada no dice si el cambio quedó: el panel vuelve a leer antes de ofrecer repetirlo.
  return retencionJson({ error: "No se pudo confirmar la operación. Revisá el estado actual antes de repetirla.", code: "SIN_CONFIRMAR" }, 500)
}
