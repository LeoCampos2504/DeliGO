import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { concederExcepcionUbicacion } from "@/lib/cobertura-servicio"
import { coberturaJson, respuestaErrorCobertura } from "@/lib/cobertura-http"

// ============================================
// POST /api/superadmin/negocios/[id]/ubicacion-excepcion (T7-F18-B/C/D, P2)
// ============================================
// Concede UN cambio ordinario adicional de ubicación mientras el registro siga
// dentro de la ventana de 30 días (nunca una autorización ilimitada). Motivo
// obligatorio (10..500), auditoría transaccional y aviso al dueño. Nunca edita
// la ubicación ni la cobertura del negocio ni omite D2/D13 o las alertas.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return coberturaJson({ error: "Acceso denegado" }, { status: 403 })
    const limit = checkRateLimit("superadminPrivilegedMutation", createRateLimitKey(getClientIp(req), auth.admin.id))
    if (!limit.allowed) return rateLimitResponse(limit)
    const { id } = await params
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const registro = await concederExcepcionUbicacion(db, {
      negocioId: id,
      superAdminId: auth.admin.id,
      motivo: body?.motivo,
      ip: getClientIp(req),
    })
    return coberturaJson({ ok: true, id: registro.id, fecha: registro.fecha.toISOString() })
  } catch (error) {
    return respuestaErrorCobertura(error, "POST ubicacion-excepcion")
  }
}
