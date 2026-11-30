// ============================================
// T7-F2 — Identificación del responsable en una terminal de Caja
// ============================================
// La terminal (activada por el dueño con el código de vinculación) autoriza el DISPOSITIVO. La
// persona responsable de cada operación se identifica eligiendo su nombre y escribiendo su PIN
// personal; el servidor lo valida y guarda la identificación ACTIVA atada a la sesión de terminal
// (tabla identificaciones_caja_terminal). No hay cookie, token ni sesión personal nueva: el
// navegador nunca guarda quién es el responsable, y un id de empleado enviado por el cliente
// nunca prueba identidad (sólo el PIN verificado en el servidor).
//
// Validez, re-chequeada en CADA request: sesión y terminal vigentes (resolveTerminalSession +
// área caja) · identificación de ESA sesión sin finalizar · empleado activo del mismo negocio, con
// área efectiva caja y cuenta operativa vinculada activa · PIN usado todavía vigente y de la misma
// cuenta. Si algo deja de valer, la identificación se finaliza con su motivo.

import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { auditLogWithClient, auditLog } from "@/lib/audit"
import { resolveAreaOperativaEfectiva } from "@/lib/area-operativa"
import { nombreVisibleEmpleado } from "@/lib/empleado-identidad"
import type { TerminalSessionContext } from "@/lib/operaciones-terminal-auth"
import { cifradoPinDisponible, normalizarPinCaja, PIN_FALLOS_EMPLEADO, PIN_FALLOS_TERMINAL, pinCoincide, reservarIntentoPin } from "@/lib/caja-pin"

export const CONFIRMACION_PIN_VENTANA_MS = 2 * 60 * 1000

/** Operaciones sensibles: además de la identificación, piden reingresar el PIN (ventana de 2 min). */
export const CONTEXTOS_CONFIRMACION = [
  "cierre_turno",
  "egreso",
  "retiro_personal",
  "devolucion_cambio",
  "anticipo_efectivo",
  "pago_proveedor",
] as const
export type ContextoConfirmacion = (typeof CONTEXTOS_CONFIRMACION)[number]

export function esContextoConfirmacion(value: unknown): value is ContextoConfirmacion {
  return typeof value === "string" && (CONTEXTOS_CONFIRMACION as readonly string[]).includes(value)
}

export type MotivoFinIdentificacion =
  | "cambio_responsable"
  | "salida"
  | "cierre_turno"
  | "otra_terminal"
  | "terminal_revocada"
  | "pin_invalidado"
  | "empleado_no_habilitado"

type Db = typeof db | Prisma.TransactionClient

const EMPLEADO_SELECT = {
  id: true,
  nombre: true,
  codigo: true,
  rol: true,
  activo: true,
  eliminado: true,
  negocioId: true,
  areaOperativa: true,
  cuentaOperativaId: true,
  cuentaOperativa: { select: { id: true, nombre: true, activo: true, eliminado: true } },
} as const

type EmpleadoFila = Prisma.EmpleadoGetPayload<{ select: typeof EMPLEADO_SELECT }>

function empleadoHabilitado(e: EmpleadoFila | null, negocioId: string): e is EmpleadoFila & { cuentaOperativaId: string } {
  return Boolean(
    e &&
      e.activo &&
      !e.eliminado &&
      e.negocioId === negocioId &&
      e.cuentaOperativaId &&
      e.cuentaOperativa?.activo &&
      !e.cuentaOperativa.eliminado &&
      resolveAreaOperativaEfectiva({ areaOperativa: e.areaOperativa, rol: e.rol }) === "caja"
  )
}

/** PIN vigente del empleado, emitido para la cuenta que hoy tiene vinculada. */
async function pinVigente(client: Db, empleadoId: string, cuentaOperativaId: string) {
  return client.pinCajaEmpleado.findFirst({
    where: { empleadoId, cuentaOperativaId, revocadoEn: null },
    select: { id: true, pinHash: true },
  })
}

/** Empleados que pueden identificarse en una terminal de este negocio (sólo id y nombre visible). */
export async function empleadosIdentificables(negocioId: string): Promise<{ id: string; nombre: string }[]> {
  const empleados = await db.empleado.findMany({
    where: { negocioId, activo: true, eliminado: false, cuentaOperativaId: { not: null } },
    select: { ...EMPLEADO_SELECT, pinesCaja: { where: { revocadoEn: null }, select: { cuentaOperativaId: true }, take: 1 } },
  })
  return empleados
    .filter((e) => empleadoHabilitado(e, negocioId) && e.pinesCaja[0]?.cuentaOperativaId === e.cuentaOperativaId)
    .map((e) => ({ id: e.id, nombre: nombreVisibleEmpleado(e) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
}

export interface IdentificacionVigente {
  id: string
  iniciadaEn: Date
  confirmacionContexto: string | null
  confirmacionVigenteHasta: Date | null
  empleado: { id: string; nombre: string; codigo: string; rol: string; activo: boolean; negocioId: string; areaOperativa: string }
  cuenta: { id: string; nombre: string }
}

async function finalizar(client: Db, where: Prisma.IdentificacionCajaTerminalWhereInput, motivo: MotivoFinIdentificacion, ahora = new Date()) {
  return client.identificacionCajaTerminal.updateMany({
    where: { ...where, finalizadaEn: null },
    data: { finalizadaEn: ahora, motivoFin: motivo, confirmacionContexto: null, confirmacionVigenteHasta: null },
  })
}

/**
 * Identificación activa de ESTA sesión de terminal, re-validada. Si dejó de valer (PIN revocado o
 * regenerado, empleado deshabilitado, sin área Caja, cuenta desvinculada), se finaliza y devuelve
 * null. Nunca la crea ni la cambia.
 */
export async function identificacionVigente(ctx: TerminalSessionContext): Promise<IdentificacionVigente | null> {
  const fila = await db.identificacionCajaTerminal.findFirst({
    where: { sesionTerminalId: ctx.sessionId, terminalOperativaId: ctx.terminal.id, negocioId: ctx.negocio.id, finalizadaEn: null },
    select: {
      id: true,
      iniciadaEn: true,
      ultimaActividadEn: true,
      confirmacionContexto: true,
      confirmacionVigenteHasta: true,
      pinCaja: { select: { revocadoEn: true, cuentaOperativaId: true } },
      empleado: { select: EMPLEADO_SELECT },
    },
  })
  if (!fila) return null
  const e = fila.empleado
  if (!empleadoHabilitado(e, ctx.negocio.id)) {
    await finalizar(db, { id: fila.id }, "empleado_no_habilitado")
    return null
  }
  if (fila.pinCaja.revocadoEn || fila.pinCaja.cuentaOperativaId !== e.cuentaOperativaId) {
    await finalizar(db, { id: fila.id }, "pin_invalidado")
    return null
  }
  // Última actividad: como mucho una escritura por minuto.
  if (Date.now() - fila.ultimaActividadEn.getTime() > 60_000) {
    await db.identificacionCajaTerminal.updateMany({ where: { id: fila.id, finalizadaEn: null }, data: { ultimaActividadEn: new Date() } }).catch(() => {})
  }
  return {
    id: fila.id,
    iniciadaEn: fila.iniciadaEn,
    confirmacionContexto: fila.confirmacionContexto,
    confirmacionVigenteHasta: fila.confirmacionVigenteHasta,
    empleado: { id: e.id, nombre: nombreVisibleEmpleado(e), codigo: e.codigo, rol: e.rol, activo: e.activo, negocioId: e.negocioId, areaOperativa: e.areaOperativa },
    cuenta: { id: e.cuentaOperativa!.id, nombre: e.cuentaOperativa!.nombre },
  }
}

export type ResultadoPinTerminal =
  | { ok: true }
  | { ok: false; status: 400 | 401 | 403 | 429 | 503; code: string; error: string; reintentarEnMs?: number }

type FalloPin = Extract<ResultadoPinTerminal, { ok: false }>

const PIN_INCORRECTO: FalloPin = { ok: false, status: 401, code: "PIN_INCORRECTO", error: "PIN incorrecto." }
const PIN_NO_DISPONIBLE: FalloPin = { ok: false, status: 503, code: "PIN_NO_DISPONIBLE", error: "La identificación con PIN no está disponible en este momento." }
const BLOQUEADO = (ms: number): FalloPin => ({
  ok: false,
  status: 429,
  code: "PIN_BLOQUEADO",
  error: "Demasiados intentos con PIN incorrecto. Esperá unos minutos o pedile ayuda al administrador.",
  reintentarEnMs: ms,
})

/**
 * Verifica el PIN de un empleado bajo la autoridad ATÓMICA de intentos: primero RESERVA un intento
 * (empleado en todas las terminales + terminal; nunca se supera el límite aunque lleguen muchas
 * peticiones a la vez), después verifica. Correcto → libera la reserva; incorrecto → la reserva queda
 * como fallo. Sin clave de servidor no se verifica ni se consume nada (fail-closed, 503).
 */
async function verificarPin(
  ctx: TerminalSessionContext,
  empleadoId: string,
  pinGuardado: { id: string; pinHash: string | null } | null,
  pinRaw: unknown
): Promise<ResultadoPinTerminal> {
  if (!cifradoPinDisponible()) return PIN_NO_DISPONIBLE
  const reserva = await reservarIntentoPin(empleadoId, ctx.terminal.id)
  if (!reserva.ok) return BLOQUEADO(reserva.reintentarEnMs)
  const pin = normalizarPinCaja(pinRaw)
  if (pin && pinGuardado && (await pinCoincide(pin, pinGuardado.pinHash, { pinId: pinGuardado.id, empleadoId }))) {
    await reserva.liberar()
    return { ok: true }
  }
  const bloqueado = reserva.empleado >= PIN_FALLOS_EMPLEADO || reserva.terminal >= PIN_FALLOS_TERMINAL
  if (bloqueado) {
    await auditLog({
      userId: empleadoId,
      userType: "empleado",
      accion: "caja_terminal.pin_bloqueado",
      recurso: "terminal_operativa",
      recursoId: ctx.terminal.id,
      detalle: { negocioId: ctx.negocio.id, terminalOperativaId: ctx.terminal.id },
    })
    return BLOQUEADO(15 * 60 * 1000)
  }
  return PIN_INCORRECTO
}

export type ResultadoIdentificacion = { ok: true; identificacionId: string } | FalloPin

/**
 * Identifica al responsable: el empleado elegido + SU PIN. Si había otro responsable en esta
 * terminal, su identificación termina (cambio_responsable); si el mismo empleado estaba
 * identificado en otra terminal, esa termina (otra_terminal). Nunca toca turnos, montos ni
 * operaciones pendientes.
 */
export async function identificarResponsable(ctx: TerminalSessionContext, empleadoIdRaw: unknown, pinRaw: unknown): Promise<ResultadoIdentificacion> {
  const empleadoId = typeof empleadoIdRaw === "string" ? empleadoIdRaw : ""
  if (!empleadoId) return { ok: false, status: 400, code: "EMPLEADO_INVALIDO", error: "Elegí tu nombre." }
  const empleado = await db.empleado.findFirst({ where: { id: empleadoId, negocioId: ctx.negocio.id }, select: EMPLEADO_SELECT })
  // Mismo error que un PIN incorrecto: no se revela si el empleado existe o está habilitado.
  if (!empleadoHabilitado(empleado, ctx.negocio.id)) return PIN_INCORRECTO
  const vigente = await pinVigente(db, empleado.id, empleado.cuentaOperativaId)
  const verificado = await verificarPin(ctx, empleado.id, vigente, pinRaw)
  if (!verificado.ok) return verificado
  if (!vigente) return PIN_INCORRECTO

  for (let intento = 1; ; intento++) {
    try {
      const id = await db.$transaction(async (tx) => {
        const pinAun = await tx.pinCajaEmpleado.findFirst({ where: { id: vigente.id, revocadoEn: null }, select: { id: true } })
        if (!pinAun) return null
        const ahora = new Date()
        const anterior = await tx.identificacionCajaTerminal.findFirst({
          where: { sesionTerminalId: ctx.sessionId, finalizadaEn: null },
          select: { id: true, empleadoId: true },
        })
        await finalizar(tx, { sesionTerminalId: ctx.sessionId }, "cambio_responsable", ahora)
        await finalizar(tx, { empleadoId: empleado.id, NOT: { sesionTerminalId: ctx.sessionId } }, "otra_terminal", ahora)
        const creada = await tx.identificacionCajaTerminal.create({
          data: {
            negocioId: ctx.negocio.id,
            terminalOperativaId: ctx.terminal.id,
            sesionTerminalId: ctx.sessionId,
            empleadoId: empleado.id,
            pinCajaId: vigente.id,
            iniciadaEn: ahora,
            ultimaActividadEn: ahora,
          },
          select: { id: true },
        })
        await auditLogWithClient(tx, {
          userId: empleado.id,
          userType: "empleado",
          accion: "caja_terminal.responsable_identificado",
          recurso: "terminal_operativa",
          recursoId: ctx.terminal.id,
          detalle: {
            negocioId: ctx.negocio.id,
            terminalOperativaId: ctx.terminal.id,
            identificacionId: creada.id,
            ...(anterior ? { identificacionAnteriorId: anterior.id, responsableAnteriorId: anterior.empleadoId } : {}),
          },
        })
        return creada.id
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
      if (!id) return PIN_INCORRECTO
      return { ok: true, identificacionId: id }
    } catch (error) {
      const conflicto = error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")
      if (!conflicto || intento >= 3) throw error
    }
  }
}

/** «Salir» / «Cambiar responsable»: termina la identificación activa de esta sesión de terminal. */
export async function finalizarIdentificacionSesion(ctx: TerminalSessionContext, motivo: "salida" | "cierre_turno"): Promise<boolean> {
  const activa = await db.identificacionCajaTerminal.findFirst({
    where: { sesionTerminalId: ctx.sessionId, finalizadaEn: null },
    select: { id: true, empleadoId: true },
  })
  if (!activa) return false
  const res = await finalizar(db, { id: activa.id }, motivo)
  if (res.count > 0) {
    await auditLog({
      userId: activa.empleadoId,
      userType: "empleado",
      accion: "caja_terminal.responsable_finalizado",
      recurso: "terminal_operativa",
      recursoId: ctx.terminal.id,
      detalle: { negocioId: ctx.negocio.id, terminalOperativaId: ctx.terminal.id, identificacionId: activa.id, motivo },
    })
  }
  return res.count > 0
}

/** Termina UNA identificación (p. ej. al cerrar el turno de su responsable desde la terminal). */
export async function finalizarIdentificacionPorId(identificacionId: string, motivo: "cierre_turno" | "salida"): Promise<boolean> {
  const activa = await db.identificacionCajaTerminal.findFirst({
    where: { id: identificacionId, finalizadaEn: null },
    select: { id: true, empleadoId: true, negocioId: true, terminalOperativaId: true },
  })
  if (!activa) return false
  const res = await finalizar(db, { id: activa.id }, motivo)
  if (res.count > 0) {
    await auditLog({
      userId: activa.empleadoId,
      userType: "empleado",
      accion: "caja_terminal.responsable_finalizado",
      recurso: "terminal_operativa",
      recursoId: activa.terminalOperativaId,
      detalle: { negocioId: activa.negocioId, terminalOperativaId: activa.terminalOperativaId, identificacionId: activa.id, motivo },
    })
  }
  return res.count > 0
}

/**
 * Confirmación con PIN para una operación sensible: el PIN del MISMO responsable identificado en
 * ESTA sesión de terminal, para UN contexto, durante 2 minutos. No reemplaza ningún permiso
 * individual (cada ruta los sigue exigiendo).
 */
export async function confirmarOperacionSensible(ctx: TerminalSessionContext, identificacionId: string, contextoRaw: unknown, pinRaw: unknown): Promise<ResultadoPinTerminal> {
  if (!esContextoConfirmacion(contextoRaw)) return { ok: false, status: 400, code: "CONTEXTO_INVALIDO", error: "Operación inválida." }
  const vigente = await identificacionVigente(ctx)
  if (!vigente || vigente.id !== identificacionId) {
    return { ok: false, status: 401, code: "IDENTIFICACION_REQUERIDA", error: "Volvé a identificarte." }
  }
  const fila = await db.identificacionCajaTerminal.findUnique({ where: { id: vigente.id }, select: { pinCaja: { select: { id: true, pinHash: true, revocadoEn: true } } } })
  const verificado = await verificarPin(ctx, vigente.empleado.id, fila && !fila.pinCaja.revocadoEn ? fila.pinCaja : null, pinRaw)
  if (!verificado.ok) return verificado
  const hasta = new Date(Date.now() + CONFIRMACION_PIN_VENTANA_MS)
  const res = await db.identificacionCajaTerminal.updateMany({
    where: { id: vigente.id, sesionTerminalId: ctx.sessionId, finalizadaEn: null },
    data: { confirmacionContexto: contextoRaw, confirmacionVigenteHasta: hasta },
  })
  if (res.count !== 1) return { ok: false, status: 401, code: "IDENTIFICACION_REQUERIDA", error: "Volvé a identificarte." }
  await auditLog({
    userId: vigente.empleado.id,
    userType: "empleado",
    accion: "caja_terminal.confirmacion_pin",
    recurso: "terminal_operativa",
    recursoId: ctx.terminal.id,
    detalle: { negocioId: ctx.negocio.id, terminalOperativaId: ctx.terminal.id, identificacionId: vigente.id, contexto: contextoRaw },
  })
  return { ok: true }
}

/** true si la identificación tiene una confirmación vigente para ESTE contexto. */
export function confirmacionVigente(identificacion: Pick<IdentificacionVigente, "confirmacionContexto" | "confirmacionVigenteHasta">, contexto: ContextoConfirmacion, ahora = new Date()): boolean {
  return identificacion.confirmacionContexto === contexto && Boolean(identificacion.confirmacionVigenteHasta && identificacion.confirmacionVigenteHasta > ahora)
}
