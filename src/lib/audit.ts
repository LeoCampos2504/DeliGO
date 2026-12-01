// DeliGO - Audit Log Utility
// Registers who did what and when for security tracking

import { AsyncLocalStorage } from "node:async_hooks"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"

export type AuditAction =
  // Productos
  | "producto.creado"
  | "producto.modificado"
  | "producto.eliminado"
  | "producto.precio_cambiado"
  | "producto.stock_cambiado"
  // Inventario / Caja (P2-T56-R1)
  | "producto.stock_ajustado"
  | "venta.creada"
  // Variantes (P2-T56-R2C)
  | "producto.variante_creada"
  | "producto.variante_actualizada"
  // Pedidos
  | "pedido.creado"
  | "pedido.estado_cambiado"
  | "pedido.cancelado"
  // Empleados
  | "empleado.creado"
  | "empleado.modificado"
  | "empleado.eliminado"
  // Negocio
  | "negocio.suspendido"
  | "negocio.reactivado"
  | "negocio.config_cambiada"
  | "negocio.promocionado"
  // Superadmin mutations (P2-T06)
  | "superadmin.backup_creado"
  | "superadmin.cliente_desbloqueado"
  | "superadmin.denuncia_eliminada"
  | "superadmin.deuda_abonada"
  | "superadmin.limite_deuda_modificado"
  | "superadmin.negocio_aprobado"
  | "superadmin.negocio_eliminado"
  | "superadmin.negocio_promocionado"
  | "superadmin.negocio_reactivado"
  | "superadmin.negocio_renovado"
  | "superadmin.config_promocionados_activos_modificada"
  | "superadmin.solicitud_destacado_aprobada"
  | "superadmin.solicitud_destacado_rechazada"
  | "platform.service_fee_updated"
  | "resena.moderacion_tomada"
  | "resena.moderacion_informacion_requerida"
  | "resena.moderacion_aprobada"
  | "resena.moderacion_rechazada"
  // Repartidor
  | "repartidor.creado"
  | "repartidor.asociado"
  | "repartidor.eliminado"
  // Reseñas
  | "resena.respondida"
  // Mesas
  | "mesa.creada"
  | "mesa.eliminada"
  | "mesa.mozo_asignado"
  // General
  | "sesion.login"
  | "sesion.logout"
  // Superadmin Google-only (24-A)
  | "superadmin.google_login"
  | "superadmin.google_bootstrap"
  | "superadmin.google_rechazado"
  | "superadmin.logout"
  | "superadmin.sesion_revocada"
  | "superadmin.anomalia_multiples_registros"

export interface AuditLogParams {
  userId: string
  userType: string
  accion: string
  recurso: string
  recursoId?: string
  detalle?: Record<string, unknown>
  ip?: string
}

type AuditLogClient = Pick<Prisma.TransactionClient, "auditLog">

// ============================================
// T7-F2 — origen de la operación en la auditoría (terminal de Caja)
// ============================================
// Las rutas de Caja que admiten el contexto de terminal envuelven su handler con
// `conOrigenAuditoria`; cuando `resolveCajaOperador` autoriza por terminal, fija el origen
// (terminal + identificación) y TODA auditoría escrita durante ese request — en la ruta o dentro
// de cualquier servicio — lo agrega a su detalle. El origen personal no fija nada: el detalle
// queda exactamente igual que antes.
type OrigenAuditoria = Record<string, unknown>
const origenAuditoriaStorage = new AsyncLocalStorage<{ origen: OrigenAuditoria | null }>()

export function conOrigenAuditoria<A extends unknown[], R>(handler: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return (...args: A) => origenAuditoriaStorage.run({ origen: null }, () => handler(...args))
}

/** Fija el origen del request en curso. false si el handler no está envuelto (el llamador falla cerrado). */
export function fijarOrigenAuditoria(origen: OrigenAuditoria): boolean {
  const store = origenAuditoriaStorage.getStore()
  if (!store) return false
  store.origen = origen
  return true
}

/** T7-F4: origen fijado para el request en curso (terminal + identificación) o null si es personal. */
export function origenAuditoriaActual(): OrigenAuditoria | null {
  return origenAuditoriaStorage.getStore()?.origen ?? null
}

function detalleConOrigen(detalle: Record<string, unknown> | undefined): Record<string, unknown> {
  const base = detalle || {}
  const origen = origenAuditoriaStorage.getStore()?.origen
  return origen && !("origen" in base) ? { ...base, origen } : base
}

/**
 * Writes an audit event through the supplied Prisma client. Unlike auditLog,
 * this helper intentionally propagates errors so callers can keep the audit
 * write in the same transaction as a destructive mutation.
 */
export async function auditLogWithClient(client: AuditLogClient, params: AuditLogParams): Promise<void> {
  await client.auditLog.create({
    data: {
      userId: params.userId,
      userType: params.userType,
      accion: params.accion,
      recurso: params.recurso,
      recursoId: params.recursoId || "",
      detalle: JSON.stringify(detalleConOrigen(params.detalle)),
      ip: params.ip || "",
    },
  })
}

/**
 * Log an audit event to the database.
 * This is fire-and-forget — errors are logged but don't fail the main operation.
 */
export async function auditLog(params: AuditLogParams): Promise<void> {
  try {
    await auditLogWithClient(db, params)
  } catch (error) {
    // Don't fail the main operation if audit logging fails
    console.error("[AuditLog] Failed to write audit log:", safeErrorForLog(error))
  }
}

/**
 * Log a pedido status change (creates both AuditLog and PedidoEvento)
 */
export async function logPedidoEstadoChange(params: {
  pedidoId: string
  estadoNuevo: string
  estadoAnterior: string
  userId?: string
  userType?: string
  nota?: string
}): Promise<void> {
  try {
    // Create PedidoEvento
    await db.pedidoEvento.create({
      data: {
        pedidoId: params.pedidoId,
        estado: params.estadoNuevo,
        estadoAnterior: params.estadoAnterior,
        userId: params.userId || null,
        userType: params.userType || null,
        nota: params.nota || "",
      },
    })

    // Create AuditLog
    if (params.userId) {
      await auditLog({
        userId: params.userId,
        userType: params.userType || "sistema",
        accion: "pedido.estado_cambiado",
        recurso: "pedido",
        recursoId: params.pedidoId,
        detalle: {
          estadoAnterior: params.estadoAnterior,
          estadoNuevo: params.estadoNuevo,
          nota: params.nota,
        },
      })
    }
  } catch (error) {
    console.error("[AuditLog] Failed to log pedido estado change:", safeErrorForLog(error))
  }
}
