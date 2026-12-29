// ============================================
// T7-F19-C7 — Solicitud de baja de cuenta y su reintento automático (D-C7-21)
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §15.5. Se usa sólo con el registro de decisiones exigido; sin él, la baja es
// la de siempre (deleteClientAccount). Reglas:
//   · La solicitud y su intención se guardan juntas. Todos los reintentos usan esa misma intención.
//   · Nada se borra sin la intención exportada, y todo se vuelve a comprobar dentro de la transacción del borrado.
//   · Cancelar, ejecutar y reprogramar se serializan con el bloqueo de la fila de la solicitud.
//   · Lo incierto o lo que necesita una confirmación nueva NUNCA se ejecuta solo: además lo impide la base (M86).
import { randomUUID } from "crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import {
  ClientAccountDeletionConflictError, ClientHasActiveOrdersError, CLIENT_ACCOUNT_DELETION_TERMINAL_STATES, deleteClientAccountInTransaction,
  retryClientAccountDeletion,
} from "@/lib/client-account-deletion"
import { processPendingChatAttachmentDeletions } from "@/lib/chat-attachment-deletion"
import { sendAccountDeletedEmail } from "@/lib/email"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { claveIntencion } from "./registro-decisiones/formato"
import { comprobarIntegridad } from "./registro-decisiones/integridad"
import { conLimite } from "./registro-decisiones/limite"
import { exportarIntencion, sincronizarRegistro, usarIntencion, type ContextoRegistro } from "./registro-decisiones/registro"

type Tx = Prisma.TransactionClient

/** Versión del texto que la persona acepta al escribir ELIMINAR. Cambia si cambia lo que se le informa. */
export const VERSION_TEXTO_BAJA = "2026-12-30"
export const ESTADOS_ACTIVOS = ["PENDIENTE", "EN_ESPERA", "A_CONFIRMAR", "EN_REVISION"] as const
/** Espaciado provisional entre intentos; después del último, cada hora. */
export const ESPERAS_MIN = [1, 5, 15, 60] as const
/** Tope técnico: pasa a revisión humana, no se descarta. El plazo máximo legal es otro dato y sigue sin valor. */
export const INTENTOS_ANTES_DE_REVISION = 30
const LEASE_MS = 2 * 60_000
const EXPORTACION_MS = 8_000
const INTEGRIDAD_MS = 20_000
const LOTE = 20

export type EstadoBaja = (typeof ESTADOS_ACTIVOS)[number]
export interface VistaBaja { estado: EstadoBaja; solicitadaEn: string; enCurso: boolean }

const vista = (s: { estado: string; solicitadaEn: Date; ultimoMotivo: string | null }): VistaBaja => ({
  estado: s.estado as EstadoBaja, solicitadaEn: s.solicitadaEn.toISOString(), enCurso: s.ultimoMotivo === "pedido_en_curso",
})

const activa = (cliente: PrismaClient | Tx, clienteId: string) =>
  cliente.solicitudBajaCuenta.findFirst({ where: { clienteId, estado: { in: [...ESTADOS_ACTIVOS] } } })

export async function estadoDeBaja(db: PrismaClient, clienteId: string): Promise<VistaBaja | null> {
  const s = await activa(db, clienteId)
  return s ? vista(s) : null
}

const nuevaIntencion = (tx: Tx, clienteId: string) =>
  tx.intencionDecision.create({ data: { id: randomUUID(), tipo: "cuenta_eliminada", sujetoId: clienteId } })

/** Una sola activa por cuenta: repetir el pedido devuelve la misma. */
export async function solicitarBaja(db: PrismaClient, clienteId: string): Promise<{ id: string; estado: string }> {
  for (let intento = 0; ; intento++) {
    const previa = await activa(db, clienteId)
    if (previa) return previa
    try {
      return await db.$transaction(async (tx) => {
        const i = await nuevaIntencion(tx, clienteId)
        return tx.solicitudBajaCuenta.create({ data: { clienteId, intencionId: i.id, versionTexto: VERSION_TEXTO_BAJA } })
      })
    } catch (error) {
      // Dos pedidos a la vez: el índice único deja uno solo; el otro lo lee.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") || intento >= 2) throw error
    }
  }
}

const bloquear = async (tx: Tx, id: string) =>
  (await tx.$queryRaw<Array<{ id: string; clienteId: string; intencionId: string; estado: string; leaseToken: string | null; confirmadaEn: Date }>>(Prisma.sql`
    SELECT "id", "clienteId", "intencionId", "estado", "leaseToken", "confirmadaEn" FROM "solicitudes_baja_cuenta" WHERE "id" = ${id} FOR UPDATE`))[0]

const codigoBase = (error: unknown) => {
  const e = error as { message?: unknown; meta?: unknown }
  return `${String(e?.message ?? "")} ${JSON.stringify(e?.meta ?? {})}`.match(/DELIGO_(?:RD|SB)_[A-Z_]+/g)?.at(-1) ?? null
}

/** Cierra la intención de una solicitud ya bloqueada. false: no se pudo afirmar que no se ejecutó. */
async function anularIntencionDe(tx: Tx, reg: ContextoRegistro | null, intencionId: string): Promise<boolean> {
  const [i] = await tx.$queryRaw<Array<{ abierta: boolean; anulada: boolean; exportada: boolean; propia: boolean }>>(Prisma.sql`
    SELECT "cerradaEn" IS NULL AS "abierta", "resultado" IS NOT DISTINCT FROM 'anulada' AS "anulada", "exportadaEn" IS NOT NULL AS "exportada",
      "instancia" IS NOT DISTINCT FROM "fn_rd_instancia"() AS "propia"
    FROM "intenciones_decision" WHERE "id" = ${intencionId} FOR UPDATE`)
  if (!i.abierta) return i.anulada
  let motivoAnulacion = "no_ejecutada"
  if (!i.propia) {
    // De antes de un reinicio o una restauración: sólo si nunca salió Y se comprueba que afuera no está.
    if (i.exportada || !reg) return false
    try {
      if ((await conLimite(EXPORTACION_MS, reg.almacen.leer(claveIntencion(reg.entorno, intencionId)))) !== null) return false
    } catch {
      return false
    }
    motivoAnulacion = "nunca_exportada"
  }
  await tx.intencionDecision.update({ where: { id: intencionId }, data: { cerradaEn: new Date(), resultado: "anulada", motivoAnulacion } })
  return true
}

const EN_TX = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20_000 } as const

/**
 * Cancela si todavía no se ejecutó. Si el borrado está en curso, espera a que termine y manda lo que haya confirmado primero.
 * «pausada»: no se pudo cerrar la intención en este momento, pero la solicitud quedó sin poder ejecutarse sola.
 */
export async function cancelarBaja(db: PrismaClient, reg: ContextoRegistro | null, clienteId: string): Promise<"cancelada" | "pausada" | "sin_solicitud"> {
  const previa = await activa(db, clienteId)
  if (!previa) return "sin_solicitud"
  return db.$transaction(async (tx) => {
    const s = await bloquear(tx, previa.id)
    if (!s || !(ESTADOS_ACTIVOS as readonly string[]).includes(s.estado)) return "sin_solicitud"
    if (await anularIntencionDe(tx, reg, s.intencionId)) {
      await tx.solicitudBajaCuenta.update({ where: { id: s.id }, data: { estado: "CANCELADA", cerradaEn: new Date(), leaseToken: null, leaseHasta: null } })
      return "cancelada"
    }
    if (s.estado !== "A_CONFIRMAR") {
      await tx.solicitudBajaCuenta.update({ where: { id: s.id }, data: { estado: "A_CONFIRMAR", ultimoMotivo: "incierta", leaseToken: null, leaseHasta: null } })
    }
    return "pausada"
  }, EN_TX)
}

/** La persona volvió a escribir ELIMINAR. Sólo tiene efecto sobre una solicitud «a confirmar»: nace otra intención. */
export async function confirmarBaja(db: PrismaClient, reg: ContextoRegistro, clienteId: string): Promise<"confirmada" | "no_disponible" | "sin_cambios"> {
  const previa = await activa(db, clienteId)
  if (previa?.estado !== "A_CONFIRMAR") return "sin_cambios"
  return db.$transaction(async (tx) => {
    const s = await bloquear(tx, previa.id)
    if (s?.estado !== "A_CONFIRMAR") return "sin_cambios"
    if (!(await anularIntencionDe(tx, reg, s.intencionId))) return "no_disponible"
    const i = await nuevaIntencion(tx, clienteId)
    await tx.solicitudBajaCuenta.update({
      where: { id: s.id },
      data: { intencionId: i.id, estado: "PENDIENTE", versionTexto: VERSION_TEXTO_BAJA, intentos: 0, ultimoMotivo: null, proximoIntentoEn: new Date(), leaseToken: null, leaseHasta: null },
    })
    return "confirmada"
  }, EN_TX)
}

interface Tomada { id: string; clienteId: string; intencionId: string; intentos: number; propia: boolean; token: string }

/** Toma una solicitud vencida, o ésa si se indica. Dos procesos nunca toman la misma: fila bloqueada y candado con vencimiento. */
async function tomar(db: PrismaClient, id?: string): Promise<Tomada | null> {
  const token = randomUUID()
  const [s] = await db.$queryRaw<Array<Omit<Tomada, "token">>>(Prisma.sql`
    UPDATE "solicitudes_baja_cuenta" SET "leaseToken" = ${token}, "leaseHasta" = "fn_c3_ahora_utc"() + make_interval(secs => ${LEASE_MS / 1000}),
      "intentos" = "intentos" + 1, "ultimoIntentoEn" = "fn_c3_ahora_utc"()
    WHERE "id" = (
      SELECT "id" FROM "solicitudes_baja_cuenta" WHERE "estado" IN ('PENDIENTE', 'EN_ESPERA')
        AND ("leaseHasta" IS NULL OR "leaseHasta" <= "fn_c3_ahora_utc"())
        AND ${id ? Prisma.sql`"id" = ${id}` : Prisma.sql`"proximoIntentoEn" <= "fn_c3_ahora_utc"()`}
      ORDER BY "proximoIntentoEn" LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING "id", "clienteId", "intencionId", "intentos", "instancia" IS NOT DISTINCT FROM "fn_rd_instancia"() AS "propia"`)
  return s ? { ...s, token } : null
}

const soltar = (db: PrismaClient | Tx, s: Tomada, data: Prisma.SolicitudBajaCuentaUpdateManyMutationInput) =>
  db.solicitudBajaCuenta.updateMany({
    where: { id: s.id, leaseToken: s.token, estado: { in: ["PENDIENTE", "EN_ESPERA"] } }, data: { leaseToken: null, leaseHasta: null, ...data },
  })

const dentro = (minutos: number) => new Date(Date.now() + minutos * 60_000)

async function reprogramar(db: PrismaClient, reg: ContextoRegistro, s: Tomada, motivo: "registro_inaccesible" | "conflicto" | "error"): Promise<ResultadoIntento> {
  if (s.intentos >= INTENTOS_ANTES_DE_REVISION) {
    // Una intención exportada no queda abierta esperando a nadie: se cierra, y la persona vuelve a confirmar.
    if (motivo !== "registro_inaccesible") return pausar(db, reg, s, "intentos")
    await soltar(db, s, { estado: "EN_REVISION", ultimoMotivo: "intentos" })
    return "en_revision"
  }
  await soltar(db, s, { estado: "PENDIENTE", ultimoMotivo: motivo, proximoIntentoEn: dentro(ESPERAS_MIN[s.intentos - 1] ?? 60) })
  return "pendiente"
}

/** No se puede seguir sin la persona. Cierra la intención si es posible afirmar que no se ejecutó. */
async function pausar(db: PrismaClient, reg: ContextoRegistro, s: Tomada, motivo: "reinicio" | "pedido_en_curso" | "incierta" | "intentos" | "plazo"): Promise<ResultadoIntento> {
  await db.$transaction(async (tx) => {
    const actual = await bloquear(tx, s.id)
    if (actual?.leaseToken !== s.token) return
    await soltar(tx, s, { estado: "A_CONFIRMAR", ultimoMotivo: motivo })
    await anularIntencionDe(tx, reg, s.intencionId)
  }, EN_TX)
  return "a_confirmar"
}

export type ResultadoIntento = "ejecutada" | "pendiente" | "en_espera" | "a_confirmar" | "en_revision" | "nada"

class SolicitudInactivaError extends Error {}
class PlazoVencidoError extends Error {}

/** Sin plazo cargado (hoy, a la espera de la validación legal) nunca vence por tiempo. */
const plazoVencido = async (cliente: PrismaClient | Tx, id: string) => (await cliente.$queryRaw<unknown[]>(Prisma.sql`
  SELECT 1 FROM "solicitudes_baja_cuenta" s, "registro_control" c WHERE s."id" = ${id} AND c."plazoMaximoBajaHoras" IS NOT NULL
    AND s."confirmadaEn" + make_interval(hours => c."plazoMaximoBajaHoras") < "fn_c3_ahora_utc"()`)).length > 0

const conPedidoEnCurso = async (cliente: PrismaClient | Tx, clienteId: string) =>
  (await cliente.pedido.count({ where: { clienteId, estado: { notIn: [...CLIENT_ACCOUNT_DELETION_TERMINAL_STATES] } } })) > 0

/** Alteración confirmada, conflicto o recuperación: ninguna solicitud se toca, ni gasta intentos. */
const suspendidas = async (db: PrismaClient) => {
  const c = await db.registroControl.findUniqueOrThrow({ where: { id: 1 } })
  return c.alteracionEn !== null || c.conflictoEn !== null || c.estado !== "NORMAL"
}

/** Un intento. Con `id`, el que hace la propia persona al pedirla; sin él, la siguiente que corresponda. */
export async function intentarBaja(db: PrismaClient, reg: ContextoRegistro, id?: string): Promise<ResultadoIntento> {
  if (await suspendidas(db)) return id ? "pendiente" : "nada"
  const s = await tomar(db, id)
  if (!s) return "nada"
  // El servidor de la base cambió desde la confirmación: la persona pudo haberla cancelado en lo que se perdió.
  if (!s.propia) return pausar(db, reg, s, "reinicio")
  if ((await db.cliente.count({ where: { id: s.clienteId } })) === 0) {
    await soltar(db, s, { estado: "EN_REVISION", ultimoMotivo: "sin_cuenta" })
    return "en_revision"
  }
  if (await plazoVencido(db, s.id)) {
    await soltar(db, s, { estado: "EN_REVISION", ultimoMotivo: "plazo" })
    return "en_revision"
  }
  // ANTES de exportar: una intención exportada no debe quedar abierta horas esperando que termine un pedido.
  if (await conPedidoEnCurso(db, s.clienteId)) {
    await soltar(db, s, { estado: "EN_ESPERA", ultimoMotivo: "pedido_en_curso", proximoIntentoEn: dentro(60) })
    return "en_espera"
  }
  // Ninguna baja se ejecuta como si el registro estuviera íntegro sin haberlo mirado: una alteración queda bloqueada para todos.
  let integro = false
  try {
    integro = (await conLimite(INTEGRIDAD_MS, comprobarIntegridad(db, reg))).estado === "integro"
  } catch { /* sin comprobar */ }
  if (!integro) return reprogramar(db, reg, s, "registro_inaccesible")
  try {
    await conLimite(EXPORTACION_MS, exportarIntencion(db, reg, s.intencionId))
  } catch (error) {
    console.warn("[Baja] No se pudo registrar; se reintenta:", safeErrorForLog(error))
    return reprogramar(db, reg, s, "registro_inaccesible")
  }

  let email: string | null = null
  try {
    await retryClientAccountDeletion(() => db.$transaction(async (tx) => {
      const actual = await bloquear(tx, s.id)
      if (!actual || actual.leaseToken !== s.token || actual.intencionId !== s.intencionId || !["PENDIENTE", "EN_ESPERA"].includes(actual.estado)) throw new SolicitudInactivaError()
      const control = await tx.registroControl.findUniqueOrThrow({ where: { id: 1 } })
      if (control.estado !== "NORMAL" || control.conflictoEn || control.alteracionEn) throw new Error("REGISTRO_NO_NORMAL")
      if (await plazoVencido(tx, s.id)) throw new PlazoVencidoError()
      email = (await tx.cliente.findUnique({ where: { id: s.clienteId }, select: { email: true } }))?.email ?? null
      await usarIntencion(tx, s.intencionId)
      await deleteClientAccountInTransaction(tx, s.clienteId)
      await tx.sesion.deleteMany({ where: { userId: s.clienteId, userType: "cliente" } })
      await tx.solicitudBajaCuenta.update({ where: { id: s.id }, data: { estado: "EJECUTADA", cerradaEn: new Date(), leaseToken: null, leaseHasta: null } })
    }, EN_TX))
  } catch (error) {
    if (error instanceof SolicitudInactivaError) return "nada" // cancelada, o la tomó otro al vencer el candado
    // Apareció un pedido entre la exportación y el borrado: lo hizo la persona después de pedir la baja. Que vuelva a decidir.
    if (error instanceof ClientHasActiveOrdersError) return pausar(db, reg, s, "pedido_en_curso")
    if (error instanceof PlazoVencidoError) return pausar(db, reg, s, "plazo")
    const codigo = codigoBase(error)
    if (codigo === "DELIGO_RD_RESULTADO_INCIERTO") return pausar(db, reg, s, "incierta")
    if (codigo === "DELIGO_SB_SOLICITUD_NO_ACTIVA" || codigo === "DELIGO_RD_INTENCION_CERRADA") return "nada"
    if (codigo === "DELIGO_RD_REGISTRO_BLOQUEADO") return reprogramar(db, reg, s, "registro_inaccesible") // se bloqueó después de comprobarlo
    console.error("[Baja] Falló el intento; se reintenta:", safeErrorForLog(error))
    return reprogramar(db, reg, s, error instanceof ClientAccountDeletionConflictError ? "conflicto" : "error")
  }

  // La cuenta ya no existe: nada de lo que sigue puede cambiar ese resultado.
  for (const despues of [() => sincronizarRegistro(db, reg), () => processPendingChatAttachmentDeletions(), async () => { if (email && !id) await sendAccountDeletedEmail(email) }]) {
    try { await despues() } catch (error) { console.error("[Baja] Paso posterior sin completar:", safeErrorForLog(error)) }
  }
  return "ejecutada"
}

export async function procesarSolicitudesDeBaja(db: PrismaClient, reg: ContextoRegistro): Promise<Partial<Record<ResultadoIntento, number>>> {
  const resumen: Partial<Record<ResultadoIntento, number>> = {}
  if (await suspendidas(db)) return resumen
  for (let n = 0; n < LOTE; n++) {
    const r = await intentarBaja(db, reg)
    if (r === "nada" && !(await quedanVencidas(db))) return resumen
    resumen[r] = (resumen[r] ?? 0) + 1
  }
  return resumen
}

const quedanVencidas = async (db: PrismaClient) => (await db.$queryRaw<unknown[]>(Prisma.sql`
  SELECT 1 FROM "solicitudes_baja_cuenta" WHERE "estado" IN ('PENDIENTE', 'EN_ESPERA') AND "proximoIntentoEn" <= "fn_c3_ahora_utc"()
    AND ("leaseHasta" IS NULL OR "leaseHasta" <= "fn_c3_ahora_utc"()) LIMIT 1`)).length > 0
