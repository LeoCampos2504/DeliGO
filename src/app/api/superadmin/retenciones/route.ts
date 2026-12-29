import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { REGISTRO_NO_DISPONIBLE, RegistroNoDisponibleError } from "@/lib/registro-decisiones/operacion"
import { crearRetencion, MOTIVOS_RETENCION } from "@/lib/adjuntos-chat/retencion"
import { RETENCION_MAX_DIAS } from "@/lib/adjuntos-chat/destino"

// ============================================
// T7-F19-C3-A1 — POST /api/superadmin/retenciones: retención por reclamo (diseño §3.11 a §3.13)
// ============================================
// Sólo SuperAdmin. Vencimiento obligatorio (1 a 90 días). `alcance = pedido` cubre todo el pedido; `seleccion`, sólo
// los adjuntos y mensajes listados (del mismo pedido; la base lo vuelve a exigir). La respuesta informa lo revertido
// antes del reclamo y lo que ya no se podía salvar (borrado reclamado), sin contenido. Auditada.

const NO_STORE = { "Cache-Control": "private, no-store" }
const id = z.string().min(1).max(64)
const esquema = z.strictObject({
  pedidoId: id,
  motivo: z.enum(MOTIVOS_RETENCION),
  alcance: z.enum(["pedido", "seleccion"]),
  dias: z.number().int().min(1).max(RETENCION_MAX_DIAS),
  adjuntoIds: z.array(id).max(200).optional(),
  mensajeIds: z.array(id).max(200).optional(),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireSuperadminSession(req)
    if (!auth.ok) return NextResponse.json({ error: "Acceso denegado" }, { status: auth.status, headers: NO_STORE })
    const limite = checkRateLimit("superadminPrivilegedMutation", createRateLimitKey(getClientIp(req), auth.admin.id))
    if (!limite.allowed) return rateLimitResponse(limite)
    const input = esquema.safeParse(await req.json().catch(() => null))
    if (!input.success) return NextResponse.json({ error: "Retención inválida" }, { status: 400, headers: NO_STORE })
    const r = await crearRetencion({ ...input.data, adminId: auth.admin.id })
    if (!r.ok) {
      const status = r.codigo === "PEDIDO_NO_ENCONTRADO" ? 404 : 400
      return NextResponse.json({ error: "No se pudo crear la retención", code: r.codigo }, { status, headers: NO_STORE })
    }
    return NextResponse.json(
      { ok: true, retencionId: r.retencionId, hasta: r.hasta.toISOString(), revertidos: r.revertidos, perdidos: r.perdidos, heredados: r.heredados },
      { status: 201, headers: NO_STORE },
    )
  } catch (error) {
    if (error instanceof RegistroNoDisponibleError) return NextResponse.json(REGISTRO_NO_DISPONIBLE, { status: 503, headers: NO_STORE })
    console.error("[SuperAdmin Retenciones] Error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500, headers: NO_STORE })
  }
}
