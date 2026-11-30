import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOperacionesArea } from "@/lib/operaciones-terminal-access"
import { empleadosIdentificables, identificacionVigente } from "@/lib/caja-terminal-identificacion"
import { safeErrorForLog } from "@/lib/log-safe-error"

// ============================================
// T7-F2 — GET /api/operaciones/caja/contexto (terminal de Caja)
// ============================================
// Sólo con la sesión de TERMINAL (cookie deligo_operaciones_terminal) y área caja (rubro
// genérico, re-chequeado en cada request). Devuelve lo mínimo para la pantalla: negocio,
// terminal, responsable identificado (si hay) y los NOMBRES de quienes pueden identificarse.
// Nunca: PINs, hashes, permisos, áreas, montos, datos de turnos ajenos ni datos del dueño.

const NO_STORE = { "Cache-Control": "private, no-store" } as const

export async function GET(req: NextRequest) {
  try {
    const auth = await requireOperacionesArea(req, "caja")
    if (!auth.ok) return auth.response
    const ctx = auth.context
    const negocio = await db.negocio.findFirst({
      where: { id: ctx.negocio.id, aprobado: true, suspendido: false },
      select: { id: true, nombre: true, slug: true, colorPrincipal: true, logoUrl: true, empleadosActivos: true },
    })
    if (!negocio || !negocio.empleadosActivos) {
      return NextResponse.json({ ok: false, error: "La Caja no está disponible para este negocio." }, { status: 403, headers: NO_STORE })
    }
    const [identificacion, empleados] = await Promise.all([identificacionVigente(ctx), empleadosIdentificables(negocio.id)])
    return NextResponse.json(
      {
        ok: true,
        negocio: { id: negocio.id, nombre: negocio.nombre, slug: negocio.slug, colorPrincipal: negocio.colorPrincipal, logoUrl: negocio.logoUrl },
        terminal: { id: ctx.terminal.id, nombre: ctx.terminal.nombre },
        responsable: identificacion
          ? { identificacionId: identificacion.id, empleadoId: identificacion.empleado.id, nombre: identificacion.empleado.nombre, desde: identificacion.iniciadaEn }
          : null,
        empleados,
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    console.error("[CajaTerminal] contexto:", safeErrorForLog(error))
    return NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500, headers: NO_STORE })
  }
}
