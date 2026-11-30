// ============================================
// F10-B1 — cashier (área "caja") helpers for /api/operativo/caja/**
// ============================================
// The cashier is authenticated ONLY through the personal operational session
// (CuentaOperativa + Empleado) resolved by resolveOperativoAreaForSlug(…, "caja"):
// approved, non-suspended business with employees enabled, GENERIC rubro, an
// active employee of THAT business with área efectiva "caja". negocioId /
// empleadoId always come from that resolution — never from the URL beyond the
// slug, never from the body.
//
// T7-F2: these SAME routes also serve the Caja of an operational terminal, through
// ONE resolver (resolveCajaOperador). The request chooses the context explicitly:
//   - without `X-DeliGO-Contexto: terminal` → personal session, exactly as before
//     (resolveOperativoAreaForSlug, unchanged; the terminal cookie is ignored);
//   - with it → ONLY the terminal path (the personal cookie is ignored; never a
//     silent fallback to a personal or owner session): valid terminal session with
//     área caja (generic rubro), slug of THAT terminal's business, the responsible
//     identified with their PIN in THAT terminal session (server state) and the
//     `X-DeliGO-Identificacion` the screen was showing (a stale tab can never act
//     as the new responsible). The header selects; it never authorizes.
// Either way the actor is { tipo: "EMPLEADO", empleadoId } with that employee's own
// individual permissions; the terminal grants no financial permission of its own.
//
// Blind-close safety (F10-B2 prepared now): these responses expose only what a
// cashier needs to sell and to confirm THEIR OWN sale. Never: expected cash,
// differences, totals per payment method, business-wide summaries, Mercado Pago
// balances, financial movements or other cashiers' sales.

import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { OPERATIONAL_SESSION_COOKIE_NAME } from "@/lib/auth"
import { conOrigenAuditoria, fijarOrigenAuditoria } from "@/lib/audit"
import { noStore, resolveOperativoAreaForSlug, type OperativoMozoAuth } from "@/lib/operativo-mozo"
import { resolveTerminalSession } from "@/lib/operaciones-terminal-auth"
import { hasTerminalArea } from "@/lib/operaciones-terminal-access"
import { confirmacionVigente, identificacionVigente, type ContextoConfirmacion } from "@/lib/caja-terminal-identificacion"
import type { VentaCajaConItems } from "@/lib/caja-venta-service"

export const CAJA_CONTEXTO_HEADER = "x-deligo-contexto"
export const CAJA_IDENTIFICACION_HEADER = "x-deligo-identificacion"

export type OrigenCaja =
  | { tipo: "personal" }
  | {
      tipo: "terminal"
      terminalOperativaId: string
      sesionTerminalId: string
      identificacionId: string
      confirmacionContexto: string | null
      confirmacionVigenteHasta: Date | null
    }

export type CajaAuthOk = Extract<OperativoMozoAuth, { ok: true }> & { origen: OrigenCaja }
export type CajaAuthFail =
  | Extract<OperativoMozoAuth, { ok: false }>
  | { ok: false; status: 401 | 403; state: "identificacion_requerida" | "responsable_cambiado" | "terminal_no_valida"; terminal: true }
export type CajaOperadorAuth = CajaAuthOk | CajaAuthFail

/** Envuelve un handler de Caja: habilita el origen terminal en la auditoría de ESE request. */
export const conContextoCaja = conOrigenAuditoria

/**
 * ÚNICA autoridad de las rutas /api/operativo/caja/[slug]/**: contexto personal (sin cambios) o
 * de terminal, elegido por el encabezado. Devuelve la misma forma que resolveOperativoAreaForSlug.
 */
export async function resolveCajaOperador(req: NextRequest, slug: string): Promise<CajaOperadorAuth> {
  if (req.headers.get(CAJA_CONTEXTO_HEADER)?.trim().toLowerCase() !== "terminal") {
    const personal = await resolveOperativoAreaForSlug(req, slug, "caja")
    return personal.ok ? { ...personal, origen: { tipo: "personal" } } : personal
  }

  const ctx = await resolveTerminalSession(req)
  if (!ctx) return { ok: false, status: 401, state: "terminal_no_valida", terminal: true }
  if (!hasTerminalArea(ctx, "caja") || ctx.negocio.slug !== slug) {
    return { ok: false, status: 403, state: "acceso_no_disponible" }
  }
  // Mismas condiciones del negocio que la ruta personal (aprobado, no suspendido, empleados
  // habilitados; el rubro genérico ya lo exige hasTerminalArea("caja")).
  const negocio = await db.negocio.findFirst({
    where: { id: ctx.negocio.id, slug, aprobado: true, suspendido: false, empleadosActivos: true },
    select: { id: true, nombre: true, slug: true, colorPrincipal: true, logoUrl: true, salonActivo: true, empleadosActivos: true, rubro: true },
  })
  if (!negocio) return { ok: false, status: 403, state: "acceso_no_disponible" }

  const identificacion = await identificacionVigente(ctx)
  if (!identificacion) return { ok: false, status: 401, state: "identificacion_requerida", terminal: true }
  if (req.headers.get(CAJA_IDENTIFICACION_HEADER)?.trim() !== identificacion.id) {
    return { ok: false, status: 401, state: "responsable_cambiado", terminal: true }
  }

  // Fail-closed: una ruta que no envuelve su handler (conContextoCaja) no puede operar desde la
  // terminal sin registrar el origen en la auditoría.
  if (!fijarOrigenAuditoria({ tipo: "terminal", terminalOperativaId: ctx.terminal.id, identificacionId: identificacion.id })) {
    console.error("[CajaOperador] ruta de Caja sin conContextoCaja: se rechaza el origen terminal")
    return { ok: false, status: 403, state: "acceso_no_disponible" }
  }

  const { areaOperativa, ...empleado } = identificacion.empleado
  return {
    ok: true,
    cuenta: identificacion.cuenta,
    empleado,
    areaOperativa,
    areaOperativaEfectiva: "caja",
    negocio,
    origen: {
      tipo: "terminal",
      terminalOperativaId: ctx.terminal.id,
      sesionTerminalId: ctx.sessionId,
      identificacionId: identificacion.id,
      confirmacionContexto: identificacion.confirmacionContexto,
      confirmacionVigenteHasta: identificacion.confirmacionVigenteHasta,
    },
  }
}

/**
 * Operaciones sensibles desde la terminal: exige la confirmación con PIN vigente del MISMO
 * responsable, en ESTA sesión de terminal y para ESTE contexto. El origen personal no cambia
 * (null). Nunca reemplaza las autorizaciones individuales que la ruta sigue exigiendo.
 */
export function exigirConfirmacionCaja(auth: CajaAuthOk, contexto: ContextoConfirmacion): NextResponse | null {
  if (auth.origen.tipo !== "terminal") return null
  if (confirmacionVigente(auth.origen, contexto)) return null
  return noStore(
    NextResponse.json(
      { ok: false, code: "CONFIRMACION_PIN_REQUERIDA", contexto, error: "Confirmá esta operación con tu PIN." },
      { status: 403 }
    )
  )
}

export function cajaAuthFailure(auth: CajaAuthFail): NextResponse {
  const response = NextResponse.json(
    { ok: false, estado: auth.state, error: auth.status === 401 ? "No autenticado" : "Acceso no disponible" },
    { status: auth.status }
  )
  // Sólo el origen personal borra SU cookie; un fallo de terminal nunca toca la sesión personal.
  if ("clearSession" in auth && auth.clearSession) response.cookies.delete(OPERATIONAL_SESSION_COOKIE_NAME)
  return noStore(response)
}

/** The cashier's own confirmed sale — only what the success screen shows. */
export function ventaParaCajero(venta: VentaCajaConItems) {
  return {
    id: venta.id,
    total: venta.total,
    metodoPago: venta.metodoPago,
    cantidadItems: venta.cantidadItems,
    createdAt: venta.createdAt,
    items: venta.items.map((item) => ({
      id: item.id,
      productoId: item.productoId,
      varianteNombre: item.varianteNombre,
      nombre: item.nombre,
      precio: item.precio,
      cantidad: item.cantidad,
      subtotal: item.subtotal,
    })),
  }
}
