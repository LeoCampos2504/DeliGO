import { NextRequest, NextResponse } from "next/server"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { resolverRetencion } from "@/lib/adjuntos-chat/retencion"

// T7-F19-C3-A1 — POST /api/superadmin/retenciones/[retencionId]/resolver: registra la resolución; el borrado queda
// para el cleanup cuando termina la gracia de 30 días (§3.13). Sólo SuperAdmin; auditada.

const NO_STORE = { "Cache-Control": "private, no-store" }

export async function POST(req: NextRequest, { params }: { params: Promise<{ retencionId: string }> }) {
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return NextResponse.json({ error: "Acceso denegado" }, { status: auth.status, headers: NO_STORE })
    const limite = checkRateLimit("superadminPrivilegedMutation", createRateLimitKey(getClientIp(req), auth.admin.id))
    if (!limite.allowed) return rateLimitResponse(limite)
    const { retencionId } = await params
    const r = await resolverRetencion({ retencionId, adminId: auth.admin.id })
    if (!r.ok) {
      const status = r.codigo === "RETENCION_NO_ENCONTRADA" ? 404 : 409
      return NextResponse.json({ error: "No se pudo resolver la retención", code: r.codigo }, { status, headers: NO_STORE })
    }
    return NextResponse.json({ ok: true, graciaHasta: r.graciaHasta.toISOString() }, { headers: NO_STORE })
  } catch (error) {
    console.error("[SuperAdmin Retenciones] Error al resolver:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
  }
}
