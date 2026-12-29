import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { REGISTRO_NO_DISPONIBLE, RegistroNoDisponibleError } from "@/lib/registro-decisiones/operacion"
import { renovarRetencion } from "@/lib/adjuntos-chat/retencion"
import { RETENCION_MAX_DIAS } from "@/lib/adjuntos-chat/destino"

// T7-F19-C3-A1 — POST /api/superadmin/retenciones/[retencionId]/renovar: la vigente queda «renovada» y nace otra con
// los mismos elementos y hasta 90 días más (§3.11). Sólo SuperAdmin; auditada.

const NO_STORE = { "Cache-Control": "private, no-store" }
const esquema = z.strictObject({ dias: z.number().int().min(1).max(RETENCION_MAX_DIAS) })

export async function POST(req: NextRequest, { params }: { params: Promise<{ retencionId: string }> }) {
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return NextResponse.json({ error: "Acceso denegado" }, { status: auth.status, headers: NO_STORE })
    const limite = checkRateLimit("superadminPrivilegedMutation", createRateLimitKey(getClientIp(req), auth.admin.id))
    if (!limite.allowed) return rateLimitResponse(limite)
    const input = esquema.safeParse(await req.json().catch(() => null))
    if (!input.success) return NextResponse.json({ error: "Renovación inválida" }, { status: 400, headers: NO_STORE })
    const { retencionId } = await params
    const r = await renovarRetencion({ retencionId, dias: input.data.dias, adminId: auth.admin.id })
    if (!r.ok) {
      const status = r.codigo === "RETENCION_NO_ENCONTRADA" ? 404 : 409
      return NextResponse.json({ error: "No se pudo renovar la retención", code: r.codigo }, { status, headers: NO_STORE })
    }
    return NextResponse.json({ ok: true, retencionId: r.retencionId, hasta: r.hasta.toISOString() }, { headers: NO_STORE })
  } catch (error) {
    if (error instanceof RegistroNoDisponibleError) return NextResponse.json(REGISTRO_NO_DISPONIBLE, { status: 503, headers: NO_STORE })
    console.error("[SuperAdmin Retenciones] Error al renovar:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
  }
}
