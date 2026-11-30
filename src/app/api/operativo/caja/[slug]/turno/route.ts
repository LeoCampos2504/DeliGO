import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { auditLog } from "@/lib/audit"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { moneyToNumber } from "@/lib/money"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, exigirConfirmacionCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { finalizarIdentificacionPorId } from "@/lib/caja-terminal-identificacion"
import { abrirTurnoCaja, cerrarTurnoCaja, CIERRE_ORIGEN_RECUPERACION, asegurarCajaPredeterminada, listarFondosRemanentesTransferibles, TURNO_ESTADO_ABIERTO, TURNO_ESTADO_CERRADO_DECLARADO, turnoAbiertoDeActor } from "@/lib/caja-turnos-service"

// ============================================
// F10-B2.1 — cashier: THEIR OWN shift
// ============================================
// Personal operational session + área caja (resolveOperativoAreaForSlug),
// generic business only. GET → the active registers of their business (with
// a plain "ocupada" flag, never who/what) + their own open shift (register,
// opening time, the opening cash THEY declared) + the business's shift mode.
// POST → open their own shift or blind-close their own shift; both require an
// Idempotency-Key. The response never includes expected cash, differences,
// totals, balances, other people's shifts or movements.
// T5 (operator, 2026-11-27): every active employee with área caja of an eligible
// business can open and close THEIR OWN shift, in TESTING and in Production. The
// former F10-B2.2-B pilot gate (TESTING + flag + employee allowlist) is retired;
// the authority is the resolver above plus the shift service (own shift,
// idempotency, concurrency, blind close, administrative recovery).
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params
    const auth = await resolveCajaOperador(req, slug)
    if (!auth.ok) return cajaAuthFailure(auth)
    await asegurarCajaPredeterminada(db, auth.negocio.id)
    const [cajas, abiertas, propio, ultimoCierre, negocio] = await Promise.all([
      db.cajaFisica.findMany({
        where: { negocioId: auth.negocio.id, activa: true },
        select: { id: true, nombre: true, esPredeterminada: true },
        orderBy: [{ esPredeterminada: "desc" }, { createdAt: "asc" }],
      }),
      db.turnoCaja.findMany({ where: { negocioId: auth.negocio.id, estado: TURNO_ESTADO_ABIERTO }, select: { cajaFisicaId: true } }),
      turnoAbiertoDeActor(db, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }),
      db.turnoCaja.findFirst({
        where: { negocioId: auth.negocio.id, estado: TURNO_ESTADO_CERRADO_DECLARADO, responsableTipo: "EMPLEADO", responsableId: auth.empleado.id },
        orderBy: { cerradoEn: "desc" },
        select: { id: true, cerradoEn: true, cierreOrigen: true, cajaFisica: { select: { id: true, nombre: true } } },
      }),
      db.negocio.findUnique({ where: { id: auth.negocio.id }, select: { cajaTurnosModo: true } }),
    ])
    const ocupadas = new Set(abiertas.map((t) => t.cajaFisicaId))
    const fondosTransferibles = await listarFondosRemanentesTransferibles(db, auth.negocio.id, cajas.map((c) => c.id))
    const fondoPorCaja = new Map(fondosTransferibles.map((fondo) => [fondo.cajaFisicaId, fondo]))
    return noStore(
      NextResponse.json({
        ok: true,
        modoTurnos: negocio?.cajaTurnosModo ?? "OPCIONAL",
        // Kept for the client contract: only an authorized cashier reaches this point.
        aperturaHabilitada: true,
        cajas: cajas.map((c) => {
          const fondo = fondoPorCaja.get(c.id)
          return {
            id: c.id,
            nombre: c.nombre,
            esPredeterminada: c.esPredeterminada,
            ocupada: ocupadas.has(c.id),
            fondoTransferible: fondo ? { turnoOrigenId: fondo.turnoOrigenId, importe: fondo.fondoRemanenteDecimal.toFixed(2) } : null,
          }
        }),
        turno: propio
          ? { id: propio.id, caja: propio.cajaFisica, abiertoEn: propio.abiertoEn, fondoInicial: moneyToNumber(propio.fondoInicialDecimal) }
          : null,
        ultimoCierre: !propio && ultimoCierre?.cerradoEn
          // F10-B2.2-G: only WHO closed it (no count, expected cash, difference or reason).
          ? { id: ultimoCierre.id, caja: ultimoCierre.cajaFisica, cerradoEn: ultimoCierre.cerradoEn, cerradoPorAdministracion: ultimoCierre.cierreOrigen === CIERRE_ORIGEN_RECUPERACION }
          : null,
      })
    )
  } catch (error) {
    console.error("Error reading turno de caja (operativo):", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error al obtener el turno" }, { status: 500 }))
  }
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params
    const auth = await resolveCajaOperador(req, slug)
    if (!auth.ok) return cajaAuthFailure(auth)
    const body = (await req.json().catch(() => null)) as { action?: unknown; turnoCajaId?: unknown; efectivoContado?: unknown; cajaFisicaId?: unknown; fondoInicial?: unknown; transferirDesdeTurnoCajaId?: unknown; confirmoRecepcionFondo?: unknown } | null
    if (body?.action === "close") {
      if (typeof body.turnoCajaId !== "string") return noStore(NextResponse.json({ ok: false, error: "Turno inválido." }, { status: 400 }))
      // T7-F2: desde la terminal, el cierre ciego pide la confirmación con PIN del mismo responsable.
      const confirmacion = exigirConfirmacionCaja(auth, "cierre_turno")
      if (confirmacion) return confirmacion
      const result = await cerrarTurnoCaja(db, {
        negocioId: auth.negocio.id,
        actor: { tipo: "EMPLEADO", empleadoId: auth.empleado.id },
        turnoCajaId: body.turnoCajaId,
        efectivoContado: body.efectivoContado,
        idempotencyKey: req.headers.get("idempotency-key")?.trim() ?? "",
      })
      if (!result.ok) {
        return noStore(NextResponse.json({ ok: false, error: result.error, ...(result.code ? { code: result.code } : {}) }, { status: result.status }))
      }
      const { turno, replayed } = result.value
      if (!replayed) await auditLog({
        userId: auth.empleado.id,
        userType: "empleado",
        accion: "turno_caja.cerrado_declarado",
        recurso: "turno_caja",
        recursoId: turno.id,
        detalle: { negocioId: auth.negocio.id, estado: TURNO_ESTADO_CERRADO_DECLARADO },
      })
      // T7-F2: cerrado SU turno, termina la identificación del responsable en esta terminal.
      if (auth.origen.tipo === "terminal") await finalizarIdentificacionPorId(auth.origen.identificacionId, "cierre_turno")
      return noStore(NextResponse.json(
        { ok: true, turno: { id: turno.id, estado: turno.estado, cerradoEn: turno.cerradoEn.toISOString() } },
        { status: 200, headers: replayed ? { "Idempotency-Replayed": "true" } : undefined }
      ))
    }
    if (body?.cajaFisicaId !== undefined && body.cajaFisicaId !== null && typeof body.cajaFisicaId !== "string") {
      return noStore(NextResponse.json({ ok: false, error: "Caja inválida" }, { status: 400 }))
    }
    const result = await abrirTurnoCaja(db, {
      negocioId: auth.negocio.id,
      actor: { tipo: "EMPLEADO", empleadoId: auth.empleado.id },
      cajaFisicaId: (body?.cajaFisicaId as string | null | undefined) ?? null,
      fondoInicial: body?.fondoInicial,
      transferirDesdeTurnoCajaId: body?.transferirDesdeTurnoCajaId,
      confirmoRecepcionFondo: body?.confirmoRecepcionFondo,
      idempotencyKey: req.headers.get("idempotency-key")?.trim() ?? "",
    })
    if (!result.ok) {
      return noStore(
        NextResponse.json(result.code ? { ok: false, error: result.error, code: result.code } : { ok: false, error: result.error }, { status: result.status })
      )
    }
    const { turno, replayed } = result.value
    if (!replayed) {
      await auditLog({
        userId: auth.empleado.id,
        userType: "empleado",
        accion: "turno_caja.abierto",
        recurso: "turno_caja",
        recursoId: turno.id,
        detalle: { negocioId: auth.negocio.id, cajaFisicaId: turno.cajaFisicaId, fondoInicial: turno.fondoInicialDecimal.toFixed(2) },
      })
    }
    return noStore(
      NextResponse.json(
        { ok: true, turno: { id: turno.id, caja: turno.cajaFisica, abiertoEn: turno.abiertoEn, fondoInicial: moneyToNumber(turno.fondoInicialDecimal) } },
        { status: replayed ? 200 : 201, headers: replayed ? { "Idempotency-Replayed": "true" } : undefined }
      )
    )
  } catch (error) {
    console.error("Error opening turno de caja (operativo):", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error al abrir el turno" }, { status: 500 }))
  }
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
