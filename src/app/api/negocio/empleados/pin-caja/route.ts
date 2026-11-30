import { NextRequest, NextResponse } from "next/server"
import { requireNegocioCajaGenerico } from "@/lib/negocio-caja-auth"
import { estadoPinesParaDueno, revocarPinPorDueno } from "@/lib/caja-pin-service"
import { safeErrorForLog } from "@/lib/log-safe-error"

// ============================================
// T7-F2 — dueño: estado y revocación del PIN de Caja de sus empleados
// ============================================
// El dueño NUNCA ve, define ni regenera un PIN: sólo sabe si está configurado (y desde cuándo) y
// puede revocarlo. Revocar invalida en el acto el PIN y las identificaciones de terminal hechas con
// él; el empleado obtiene uno nuevo desde su propia cuenta operativa.

function noStore<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

export async function GET(req: NextRequest) {
  const auth = await requireNegocioCajaGenerico(req)
  if (!auth.ok) return auth.response
  try {
    return noStore(NextResponse.json({ ok: true, empleados: await estadoPinesParaDueno(auth.negocioId) }))
  } catch (error) {
    console.error("[PinCajaDueno] GET:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error interno del servidor" }, { status: 500 }))
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireNegocioCajaGenerico(req)
  if (!auth.ok) return auth.response
  try {
    const body = (await req.json().catch(() => null)) as { empleadoId?: unknown } | null
    const empleadoId = typeof body?.empleadoId === "string" ? body.empleadoId : ""
    if (!empleadoId) return noStore(NextResponse.json({ ok: false, error: "Empleado inválido" }, { status: 400 }))
    const result = await revocarPinPorDueno(auth.negocioId, empleadoId)
    if (!result.ok) return noStore(NextResponse.json({ ok: false, error: "Empleado no encontrado" }, { status: 404 }))
    return noStore(NextResponse.json({ ok: true, revocado: result.revocados > 0 }))
  } catch (error) {
    console.error("[PinCajaDueno] DELETE:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error interno del servidor" }, { status: 500 }))
  }
}
