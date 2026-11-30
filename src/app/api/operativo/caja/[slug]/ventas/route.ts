import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { auditLogWithClient } from "@/lib/audit"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { isValidVentaIdempotencyKey } from "@/lib/caja-venta"
import { mapStockLifecycleError } from "@/lib/stock-lifecycle"
import { esConflictoConcurrenteVenta, parseVentaCajaRequestBody, registrarVentaCaja, VENTA_CONFLICTO_CONCURRENTE_CODE, VENTA_CONFLICTO_CONCURRENTE_MENSAJE } from "@/lib/caja-venta-service"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, ventaParaCajero, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { turnoAbiertoDeActor } from "@/lib/caja-turnos-service"

// ============================================
// F10-B1 — POST /api/operativo/caja/[slug]/ventas (cashier sale)
// ============================================
// 1. personal operational session → active employee of THIS business with área
//    "caja" (generic rubro, approved, not suspended) — resolveOperativoAreaForSlug;
// 2. Idempotency-Key REQUIRED (no legacy mode for employees);
// 3. delegates to the single F10-B0 engine (registrarVentaCaja) with the actor
//    derived from the session: { tipo: "EMPLEADO", empleadoId } — same prices,
//    stock, R3A reservations and atomicity as the owner's Caja;
// 4. responds with the cashier's own sale only (ventaParaCajero).
// No turno yet (F10-B2). The body can never choose negocio, employee, actor,
// prices or totals.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params
    const auth = await resolveCajaOperador(req, slug)
    if (!auth.ok) return cajaAuthFailure(auth)

    const rawKey = req.headers.get("idempotency-key")?.trim() ?? ""
    if (!isValidVentaIdempotencyKey(rawKey)) {
      return noStore(
        NextResponse.json(
          { ok: false, error: "Falta una Idempotency-Key válida para registrar la venta.", code: "IDEMPOTENCY_KEY_REQUIRED" },
          { status: 400 }
        )
      )
    }

    const parsed = parseVentaCajaRequestBody(await req.json().catch(() => null))
    if (!parsed.ok) return noStore(NextResponse.json({ ok: false, error: parsed.error }, { status: 400 }))

    // F10-B2.1: the employee's OWN open shift, resolved from the session (the
    // body can never name a shift); the engine re-validates it.
    const turno = await turnoAbiertoDeActor(db, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id })

    const result = await registrarVentaCaja(db, {
      negocioId: auth.negocio.id,
      actor: { tipo: "EMPLEADO", empleadoId: auth.empleado.id },
      turnoCajaId: turno?.id ?? null,
      metodoPago: parsed.metodoPago,
      lines: parsed.lines,
      idempotencyKey: rawKey.toLowerCase(),
      inicioVentaId: parsed.inicioVentaId ?? null,
      totalMostrado: parsed.totalMostrado,
    }, {
      // R1 (2026-11-13): audit INSIDE the sale's transaction (new sales only).
      auditar: (tx, venta) => auditLogWithClient(tx, {
        userId: auth.empleado.id,
        userType: "empleado",
        accion: "venta.creada",
        recurso: "venta",
        recursoId: venta.id,
        detalle: { negocioId: auth.negocio.id, total: venta.total, metodoPago: venta.metodoPago, cantidadItems: venta.cantidadItems, ...(parsed.inicioVentaId ? { inicioVentaId: parsed.inicioVentaId } : {}) },
      }),
    })

    if (!result.ok) {
      return noStore(
        NextResponse.json(
          result.code ? { ok: false, error: result.error, code: result.code } : { ok: false, error: result.error },
          { status: result.status }
        )
      )
    }
    if (result.replayed) {
      return noStore(NextResponse.json(ventaParaCajero(result.venta), { status: 200, headers: { "Idempotency-Replayed": "true" } }))
    }

    return noStore(NextResponse.json(ventaParaCajero(result.venta), { status: 201 }))
  } catch (error) {
    // E3 (QA 2026-11-12): an exhausted concurrency conflict is NOT a stock change
    // (stock errors keep their own messages below); nothing internal is exposed.
    if (esConflictoConcurrenteVenta(error)) {
      return noStore(
        NextResponse.json({ ok: false, error: VENTA_CONFLICTO_CONCURRENTE_MENSAJE, code: VENTA_CONFLICTO_CONCURRENTE_CODE }, { status: 409 })
      )
    }
    const stockError = mapStockLifecycleError(error)
    if (stockError) return noStore(NextResponse.json(stockError.body, { status: stockError.status }))
    console.error("Error creating venta de caja (operativo):", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error al registrar la venta" }, { status: 500 }))
  }
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
