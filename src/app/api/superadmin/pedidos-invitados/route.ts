import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { cambiarComprasInvitado, pedidosInvitadosHabilitados } from "@/lib/pedidos-invitados-config"
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { requireSuperadminSession } from "@/lib/superadmin-auth"

const cambioSchema = z.strictObject({ desde: z.boolean(), hasta: z.boolean() })

function errorConfiguracion(error: unknown) {
  console.error("Error en la configuración de compras de invitado:", safeErrorForLog(error))
  return invitadoJson({ error: "Configuración de compras de invitado no disponible" }, 500)
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return invitadoJson({ error: "Acceso denegado" }, auth.status)
    return invitadoJson({ habilitados: await pedidosInvitadosHabilitados(db) })
  } catch (error) {
    return errorConfiguracion(error)
  }
}

export async function PATCH(req: NextRequest) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return invitadoJson({ error: "Acceso denegado" }, auth.status)
    const limite = checkRateLimit("superadminConfigMutation", auth.admin.id)
    if (!limite.allowed) return rateLimitResponse(limite)
    const input = cambioSchema.safeParse(await req.json().catch(() => null))
    if (!input.success) return invitadoJson({ error: "Cambio inválido" }, 400)

    const result = await db.$transaction((tx) => cambiarComprasInvitado(tx, { ...input.data, adminId: auth.admin.id }))
    if (result.kind === "sin-configuracion") return invitadoJson({ error: "Configuración no disponible" }, 503)
    if (result.kind === "conflicto") return invitadoJson({ code: "CONFIGURACION_DESACTUALIZADA", habilitados: result.habilitados }, 409)
    return invitadoJson({ habilitados: result.habilitados, cambio: result.cambio })
  } catch (error) {
    return errorConfiguracion(error)
  }
}
