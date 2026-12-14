import { NextRequest, NextResponse } from "next/server"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { descargarEvidencia } from "@/lib/adjuntos-chat/retencion"

// T7-F19-C3-A1 — GET /api/superadmin/retenciones/[retencionId]/evidencias/[elementoId]?motivo=… (§3.12)
// Descarga auditada de una evidencia cubierta: siempre attachment (también imágenes), private no-store, nosniff y
// CSP sandbox (cabecerasDescargaAdjunto); integridad verificada; nunca una URL de almacenamiento.

const NO_STORE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }

export async function GET(req: NextRequest, { params }: { params: Promise<{ retencionId: string; elementoId: string }> }) {
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return NextResponse.json({ error: "Acceso denegado" }, { status: auth.status, headers: NO_STORE })
    const limite = checkRateLimit("superadminPrivilegedMutation", createRateLimitKey(getClientIp(req), auth.admin.id))
    if (!limite.allowed) return rateLimitResponse(limite)
    const motivo = req.nextUrl.searchParams.get("motivo")?.trim() ?? ""
    if (motivo.length < 3 || motivo.length > 200) return NextResponse.json({ error: "Motivo de acceso requerido" }, { status: 400, headers: NO_STORE })
    const { retencionId, elementoId } = await params
    const r = await descargarEvidencia({ retencionId, elementoId, adminId: auth.admin.id, motivoAcceso: motivo })
    if (!r.ok) {
      return r.motivo === "no_disponible"
        ? NextResponse.json({ error: "La evidencia no está disponible en este momento", code: "ADJUNTO_NO_DISPONIBLE" }, { status: 503, headers: NO_STORE })
        : NextResponse.json({ error: "Evidencia no disponible" }, { status: 404, headers: NO_STORE })
    }
    return new NextResponse(new Uint8Array(r.adjunto.bytes), { status: 200, headers: r.adjunto.headers })
  } catch (error) {
    console.error("[SuperAdmin Evidencias] Error al descargar:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
  }
}
