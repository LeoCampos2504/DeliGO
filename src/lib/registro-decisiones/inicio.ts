// ============================================
// T7-F19-C7 — Inicio del registro: reanudable e idempotente
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §17.1. Cada paso deja la base en un estado que el control de apertura
// reconoce como incompleto (REGISTRO_INICIO_INCOMPLETO) hasta el último. Repetirlo continúa desde donde quedó.
import type { PrismaClient } from "@prisma/client"
import { exigirDurabilidad } from "./durabilidad"
import { clavePublicaDe } from "./firma"
import { raizRegistro } from "./formato"
import { emitirLatido } from "./latidos"
import { claveVigente, controlRegistro, FirmaNoDisponibleError, iniciarRegistro, sincronizarRegistro, type ContextoRegistro } from "./registro"
import { evaluarApertura, RecuperacionRechazadaError } from "./restauracion"

export async function completarInicio(db: PrismaClient, reg: ContextoRegistro): Promise<{ reanudado: boolean }> {
  const previo = await controlRegistro(db)
  if (previo.estado !== "NORMAL") throw new Error("REGISTRO_EN_RECUPERACION")
  // También al reanudar: una base que puede perder lo que confirmó no sirve para esto (H-C7-29).
  await exigirDurabilidad(db)
  const reanudado = previo.iniciadoEn !== null
  if (!reanudado) {
    // Antes de tocar la base: que se pueda firmar, que se pueda leer afuera y que no haya ya un registro. Si lo hay, esta base es
    // un respaldo anterior a él, y empezar otro lo contradiría.
    const f = reg.firmantes[0]
    if (!f || !clavePublicaDe(reg.llavero, f.id)) throw new FirmaNoDisponibleError(f?.id ?? "")
    if ((await reg.almacen.listar(raizRegistro(reg.entorno))).length > 0) throw new Error("REGISTRO_EXTERNO_NO_VACIO")
    await iniciarRegistro(db, reg).catch((e: unknown) => { if ((e as Error).message !== "REGISTRO_YA_INICIADO") throw e })
  }
  const inicial = await claveVigente(db, reg.llavero, 1)
  if (!clavePublicaDe(reg.llavero, inicial)) throw new FirmaNoDisponibleError(inicial)
  // La primera decisión sale ANTES de exigir: una base que exige anunciar sin poder hacerlo no deja de estar incompleta.
  await sincronizarRegistro(db, reg)
  await db.registroControl.updateMany({ where: { id: 1, exigirIntencion: false }, data: { exigirIntencion: true } })
  await sincronizarRegistro(db, reg)
  await emitirLatido(db, reg)
  const r = await evaluarApertura(db, reg, { completa: true })
  if (!r.abrir) throw new RecuperacionRechazadaError(r.motivos)
  return { reanudado }
}
