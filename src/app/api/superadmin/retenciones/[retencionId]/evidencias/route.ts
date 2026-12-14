import { NextRequest, NextResponse } from "next/server"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { listarEvidencias } from "@/lib/adjuntos-chat/retencion"

// T7-F19-C3-A1 — GET /api/superadmin/retenciones/[retencionId]/evidencias?motivo=… (§3.12)
// La retención no concede acceso a nadie más: sólo SuperAdmin, con un motivo de acceso en cada solicitud, mientras la
// retención está vigente o en gracia (después, 404 aunque el borrado no haya corrido). Cada lista queda en AuditLog
// sin contenido. Muestra el texto original de mensajes retenidos de cuentas eliminadas.

const NO_STORE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }

function motivoAcceso(req: NextRequest): string | null {
  const motivo = req.nextUrl.searchParams.get("motivo")?.trim() ?? ""
  return motivo.length >= 3 && motivo.length <= 200 ? motivo : null
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ retencionId: string }> }) {
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return NextResponse.json({ error: "Acceso denegado" }, { status: auth.status, headers: NO_STORE })
    const limite = checkRateLimit("superadminPrivilegedMutation", createRateLimitKey(getClientIp(req), auth.admin.id))
    if (!limite.allowed) return rateLimitResponse(limite)
    const motivo = motivoAcceso(req)
    if (!motivo) return NextResponse.json({ error: "Motivo de acceso requerido" }, { status: 400, headers: NO_STORE })
    const { retencionId } = await params
    const evidencias = await listarEvidencias({ retencionId, adminId: auth.admin.id, motivoAcceso: motivo })
    if (!evidencias) return NextResponse.json({ error: "Retención no disponible" }, { status: 404, headers: NO_STORE })
    return NextResponse.json({ ok: true, evidencias }, { headers: NO_STORE })
  } catch (error) {
    console.error("[SuperAdmin Evidencias] Error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
  }
}
