// ============================================
// T7-F2 — PIN personal de Caja: alta, consulta, regeneración y revocación
// ============================================
// Titular: el EMPLEADO, desde SU cuenta operativa (sesión personal) y con identidad verificada
// recientemente (`sesionOperativaReciente`). El dueño sólo puede REVOCAR (nunca ver, definir ni
// regenerar). Regenerar o revocar invalida en el acto el PIN anterior y termina las
// identificaciones de terminal que se hicieron con él.

import { randomUUID } from "crypto"
import type { NextRequest } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { findSesionByToken, OPERATIONAL_SESSION_COOKIE_NAME, OPERATIONAL_SESSION_USER_TYPE } from "@/lib/auth"
import { auditLogWithClient } from "@/lib/audit"
import { resolveAreaOperativaEfectiva } from "@/lib/area-operativa"
import { nombreVisibleEmpleado } from "@/lib/empleado-identidad"
import { CAJA_PIN_CLAVE_VERSION, cifradoPinDisponible, cifrarPinCaja, descifrarPinCaja, generarPinCaja, hashPinCaja } from "@/lib/caja-pin"

/** Ventana de identidad reciente para ver o regenerar el PIN (inicio de sesión o reverificación). */
export const REVERIFICACION_VENTANA_MS = 10 * 60 * 1000

/**
 * true si la sesión operativa personal del request se creó hace menos de 10 minutos: un inicio de
 * sesión o una reverificación (contraseña o Google), que rotan la sesión. Sólo lee.
 */
export async function sesionOperativaReciente(req: NextRequest, ahora = new Date()): Promise<boolean> {
  const token = req.cookies.get(OPERATIONAL_SESSION_COOKIE_NAME)?.value
  if (!token) return false
  const sesion = await findSesionByToken(token)
  if (!sesion || sesion.userType !== OPERATIONAL_SESSION_USER_TYPE || sesion.expiresAt <= ahora) return false
  return ahora.getTime() - sesion.createdAt.getTime() <= REVERIFICACION_VENTANA_MS
}

export type MotivoRevocacionPin = "regenerado" | "revocado_dueno"

export interface EmpleadoPinCaja {
  empleadoId: string
  negocioId: string
  negocioNombre: string
  areaCaja: boolean
  pinVigente: { id: string; generadoEn: Date } | null
}

/** Empleos activos de la cuenta con su estado de PIN (nunca el PIN). */
export async function empleosConPinCaja(cuentaOperativaId: string): Promise<EmpleadoPinCaja[]> {
  const empleados = await db.empleado.findMany({
    where: { cuentaOperativaId, activo: true, eliminado: false, negocio: { aprobado: true, suspendido: false } },
    select: {
      id: true,
      negocioId: true,
      areaOperativa: true,
      rol: true,
      negocio: { select: { nombre: true } },
      pinesCaja: {
        where: { revocadoEn: null, cuentaOperativaId },
        select: { id: true, generadoEn: true },
        take: 1,
      },
    },
    orderBy: { id: "asc" },
  })
  return empleados.map((e) => ({
    empleadoId: e.id,
    negocioId: e.negocioId,
    negocioNombre: e.negocio.nombre,
    areaCaja: resolveAreaOperativaEfectiva({ areaOperativa: e.areaOperativa, rol: e.rol }) === "caja",
    pinVigente: e.pinesCaja[0] ?? null,
  }))
}

/** El empleado de ESTA cuenta (activo, área Caja); null si no corresponde. */
async function empleadoTitular(tx: Prisma.TransactionClient | typeof db, cuentaOperativaId: string, empleadoId: string) {
  const empleado = await tx.empleado.findFirst({
    where: { id: empleadoId, cuentaOperativaId, activo: true, eliminado: false, negocio: { aprobado: true, suspendido: false } },
    select: { id: true, negocioId: true, areaOperativa: true, rol: true },
  })
  if (!empleado) return null
  if (resolveAreaOperativaEfectiva({ areaOperativa: empleado.areaOperativa, rol: empleado.rol }) !== "caja") return null
  return empleado
}

/** Revoca el PIN vigente (borra hash y cifrado) y termina las identificaciones hechas con él. */
async function revocarVigente(tx: Prisma.TransactionClient, empleadoId: string, motivo: MotivoRevocacionPin, ahora: Date) {
  const vigentes = await tx.pinCajaEmpleado.findMany({ where: { empleadoId, revocadoEn: null }, select: { id: true } })
  if (vigentes.length === 0) return 0
  const ids = vigentes.map((p) => p.id)
  await tx.pinCajaEmpleado.updateMany({
    where: { id: { in: ids }, revocadoEn: null },
    data: { revocadoEn: ahora, motivoRevocacion: motivo, pinHash: null, pinCifrado: null },
  })
  await tx.identificacionCajaTerminal.updateMany({
    where: { pinCajaId: { in: ids }, finalizadaEn: null },
    data: { finalizadaEn: ahora, motivoFin: "pin_invalidado", confirmacionContexto: null, confirmacionVigenteHasta: null },
  })
  return ids.length
}

export type ResultadoPin =
  | { ok: true; pin: string; generadoEn: Date }
  | { ok: false; status: 403 | 404 | 503; error: string }

const SIN_CLAVE: ResultadoPin = { ok: false, status: 503, error: "El PIN de Caja no está disponible en este momento." }
const NO_CORRESPONDE: ResultadoPin = { ok: false, status: 404, error: "No tenés un puesto de Caja en ese negocio." }

/** Genera (primera vez) o regenera el PIN del titular. Devuelve el PIN SÓLO para mostrarlo ahora. */
export async function generarPinTitular(cuentaOperativaId: string, empleadoId: string): Promise<ResultadoPin> {
  if (!cifradoPinDisponible()) return SIN_CLAVE
  const pin = generarPinCaja()
  // El id se fija antes: el verificador (HMAC con secreto de servidor) y el cifrado quedan atados a ESTE registro.
  const id = `pcj_${randomUUID().replace(/-/g, "")}`
  const pinHash = await hashPinCaja(pin, { pinId: id, empleadoId })
  return db.$transaction(async (tx) => {
    const empleado = await empleadoTitular(tx, cuentaOperativaId, empleadoId)
    if (!empleado) return NO_CORRESPONDE
    const ahora = new Date()
    const anteriores = await revocarVigente(tx, empleado.id, "regenerado", ahora)
    const creado = await tx.pinCajaEmpleado.create({
      data: {
        id,
        negocioId: empleado.negocioId,
        empleadoId: empleado.id,
        cuentaOperativaId,
        pinHash,
        pinCifrado: cifrarPinCaja(pin, { pinId: id, empleadoId: empleado.id, cuentaOperativaId }),
        claveVersion: CAJA_PIN_CLAVE_VERSION,
        generadoEn: ahora,
      },
      select: { generadoEn: true },
    })
    // Auditoría SIN el PIN, el hash ni el cifrado.
    await auditLogWithClient(tx, {
      userId: cuentaOperativaId,
      userType: "cuenta_operativa",
      accion: anteriores > 0 ? "empleado.pin_caja_regenerado" : "empleado.pin_caja_generado",
      recurso: "empleado",
      recursoId: empleado.id,
      detalle: { negocioId: empleado.negocioId },
    })
    return { ok: true as const, pin, generadoEn: creado.generadoEn }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

/** Muestra el PIN vigente a su titular (descifrado en memoria; no se guarda en ningún lado). */
export async function mostrarPinTitular(cuentaOperativaId: string, empleadoId: string): Promise<ResultadoPin> {
  if (!cifradoPinDisponible()) return SIN_CLAVE
  const empleado = await empleadoTitular(db, cuentaOperativaId, empleadoId)
  if (!empleado) return NO_CORRESPONDE
  const vigente = await db.pinCajaEmpleado.findFirst({
    where: { empleadoId: empleado.id, cuentaOperativaId, revocadoEn: null },
    select: { id: true, pinCifrado: true, generadoEn: true },
  })
  if (!vigente) return { ok: false, status: 404, error: "Todavía no tenés un PIN de Caja." }
  const pin = descifrarPinCaja(vigente.pinCifrado, { pinId: vigente.id, empleadoId: empleado.id, cuentaOperativaId })
  if (!pin) return { ok: false, status: 503, error: "No se pudo mostrar el PIN. Podés regenerarlo." }
  return { ok: true, pin, generadoEn: vigente.generadoEn }
}

/** El dueño revoca el PIN de un empleado de SU negocio. Nunca devuelve ni recibe un PIN. */
export async function revocarPinPorDueno(negocioId: string, empleadoId: string): Promise<{ ok: true; revocados: number } | { ok: false }> {
  return db.$transaction(async (tx) => {
    const empleado = await tx.empleado.findFirst({ where: { id: empleadoId, negocioId, eliminado: false }, select: { id: true } })
    if (!empleado) return { ok: false as const }
    const revocados = await revocarVigente(tx, empleado.id, "revocado_dueno", new Date())
    if (revocados > 0) {
      await auditLogWithClient(tx, {
        userId: negocioId,
        userType: "negocio",
        accion: "empleado.pin_caja_revocado",
        recurso: "empleado",
        recursoId: empleado.id,
        detalle: { negocioId },
      })
    }
    return { ok: true as const, revocados }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

export interface EstadoPinDueno {
  empleadoId: string
  nombre: string
  vinculado: boolean
  areaCaja: boolean
  configurado: boolean
  generadoEn: Date | null
}

/**
 * Estado del PIN para el dueño: empleados del área Caja (y quien todavía tenga un PIN vigente),
 * sólo «configurado» y la fecha. Nunca el PIN, su hash ni su cifrado.
 */
export async function estadoPinesParaDueno(negocioId: string): Promise<EstadoPinDueno[]> {
  const empleados = await db.empleado.findMany({
    where: { negocioId, eliminado: false, activo: true },
    select: {
      id: true,
      nombre: true,
      rol: true,
      areaOperativa: true,
      cuentaOperativaId: true,
      cuentaOperativa: { select: { nombre: true, eliminado: true } },
      pinesCaja: { where: { revocadoEn: null }, select: { generadoEn: true, cuentaOperativaId: true }, take: 1 },
    },
    orderBy: { nombre: "asc" },
  })
  return empleados
    .map((e) => {
      const pin = e.pinesCaja[0]
      // Un PIN emitido para otra cuenta (puesto re-vinculado) no cuenta como configurado.
      const configurado = Boolean(pin && e.cuentaOperativaId && pin.cuentaOperativaId === e.cuentaOperativaId)
      return {
        empleadoId: e.id,
        nombre: nombreVisibleEmpleado(e),
        vinculado: Boolean(e.cuentaOperativaId),
        areaCaja: resolveAreaOperativaEfectiva({ areaOperativa: e.areaOperativa, rol: e.rol }) === "caja",
        configurado,
        generadoEn: configurado ? pin!.generadoEn : null,
        tienePin: Boolean(pin),
      }
    })
    .filter((e) => e.areaCaja || e.tienePin)
    .map(({ tienePin: _tienePin, ...e }) => e)
}
