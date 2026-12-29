// ============================================
// T7-F19-C7 — Registro de decisiones: intención, sellado y exportación
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §2–§4. La decisión la escribe la base (triggers de M85) en la
// transacción que la ejecuta; acá se anuncia antes y se exporta después. NADIE llama a este módulo desde la aplicación
// todavía (etapa 2): no hay almacenamiento real.
import { randomUUID } from "crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import type { AlmacenRegistro } from "./almacen"
import {
  canonico, claveDecision, claveIntencion, hashCuerpo, VERSION_REGISTRO,
  type CuerpoDecision, type CuerpoIntencion, type Entorno, type TipoDecision, type TipoIntencion,
} from "./formato"

type Tx = Prisma.TransactionClient
const LOTE = 200

export class RegistroNoIniciadoError extends Error {
  constructor() { super("REGISTRO_NO_INICIADO") }
}
/** El almacenamiento tiene OTRO contenido en la misma clave: hay dos bases escribiendo el mismo registro. */
export class RegistroConflictoError extends Error {
  constructor(readonly clave: string) { super("REGISTRO_CONFLICTO") }
}

export async function controlRegistro(cliente: PrismaClient | Tx) {
  return cliente.registroControl.findUniqueOrThrow({ where: { id: 1 } })
}

async function entornoIniciado(db: PrismaClient): Promise<Entorno> {
  const c = await controlRegistro(db)
  if (!c.entorno) throw new RegistroNoIniciadoError()
  return c.entorno as Entorno
}

/** Crea el objeto o comprueba que ya existía idéntico. Repetirlo es seguro, también después de un corte ambiguo. */
async function exportarObjeto(db: PrismaClient, almacen: AlmacenRegistro, clave: string, cuerpo: string): Promise<void> {
  if ((await almacen.crear(clave, cuerpo)) === "creado") return
  if ((await almacen.leer(clave)) === cuerpo) return
  await db.registroControl.updateMany({ where: { id: 1, conflictoEn: null }, data: { conflictoEn: new Date() } })
  throw new RegistroConflictoError(clave)
}

/** Inicio del registro, con su primera decisión sellada en la misma transacción. Una sola vez por base. */
export async function iniciarRegistro(db: PrismaClient, entorno: Entorno): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.registroControl.updateMany({ where: { id: 1, iniciadoEn: null }, data: { entorno, iniciadoEn: new Date() } })
    if (count === 0) throw new Error("REGISTRO_YA_INICIADO")
    await tx.registroDecision.create({ data: { tipo: "inicio_registro", sujetoId: "registro" } })
    await sellarEn(tx, 1)
  })
}

/** Guarda la intención, la exporta y recién entonces la da por exportada. Si lanza, la operación NO debe ejecutarse. */
export async function anunciarDecision(db: PrismaClient, almacen: AlmacenRegistro, tipo: TipoIntencion, sujetoId: string): Promise<string> {
  const entorno = await entornoIniciado(db)
  const fila = await db.intencionDecision.create({ data: { id: randomUUID(), tipo, sujetoId } })
  await exportarIntencion(db, almacen, entorno, fila)
  return fila.id
}

export function cuerpoIntencion(entorno: Entorno, f: { id: string; tipo: string; sujetoId: string; creadaEn: Date }): string {
  const c: CuerpoIntencion = {
    v: VERSION_REGISTRO, entorno, id: f.id, tipo: f.tipo as TipoIntencion, sujetoId: f.sujetoId, creadaEn: f.creadaEn.toISOString(),
  }
  return canonico(c)
}

async function exportarIntencion(
  db: PrismaClient, almacen: AlmacenRegistro, entorno: Entorno, f: { id: string; tipo: string; sujetoId: string; creadaEn: Date },
) {
  await exportarObjeto(db, almacen, claveIntencion(entorno, f.id), cuerpoIntencion(entorno, f))
  await db.intencionDecision.updateMany({ where: { id: f.id, exportadaEn: null }, data: { exportadaEn: new Date() } })
}

/** Ata la transacción a su intención. Los triggers comprueban que exista, esté exportada, abierta y sea de este sujeto. */
export async function usarIntencion(tx: Tx, intencionId: string): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT set_config('deligo.intencion', ${intencionId}, true)`)
}

/**
 * Cierra una intención que no se ejecutó. Espera a la transacción que la esté usando (bloquea la misma fila): si
 * termina ejecutándose, no anula nada y devuelve false.
 *
 * Sin `persona`, afirma que no se ejecutó: la base sólo lo acepta si el servidor es el mismo, sin interrupciones, que la
 * guardó. Si pudo haber una restauración en el medio lanza DELIGO_RD_RESULTADO_INCIERTO, y la tiene que resolver alguien.
 */
export async function anularIntencion(db: PrismaClient, intencionId: string, persona?: string): Promise<boolean> {
  const { count } = await db.intencionDecision.updateMany({
    where: { id: intencionId, cerradaEn: null },
    data: { cerradaEn: new Date(), resultado: "anulada", ...(persona ? { motivoAnulacion: "resolucion_manual", resueltaPor: persona } : { motivoAnulacion: "no_ejecutada" }) },
  })
  return count === 1
}

/** Una persona confirma que una intención de resultado incierto se debe ejecutar. No ejecuta nada por sí misma. */
export async function confirmarIntencion(db: PrismaClient, intencionId: string, persona: string): Promise<boolean> {
  const { count } = await db.intencionDecision.updateMany({
    where: { id: intencionId, cerradaEn: null, resueltaPor: null }, data: { resueltaPor: persona },
  })
  return count === 1
}

export async function registrarLatido(db: PrismaClient): Promise<void> {
  await entornoIniciado(db)
  await db.registroDecision.create({ data: { tipo: "latido", sujetoId: "registro" } })
}

/** Numera y encadena decisiones confirmadas, en orden. La fila de control serializa a dos selladores. */
async function sellarEn(tx: Tx, limite: number): Promise<number> {
  const [control] = await tx.$queryRaw<Array<{ entorno: Entorno | null; ultimaSecuencia: bigint; ultimoHash: string }>>(Prisma.sql`
    SELECT "entorno", "ultimaSecuencia", "ultimoHash" FROM "registro_control" WHERE "id" = 1 FOR UPDATE`)
  if (!control.entorno) throw new RegistroNoIniciadoError()
  // El inicio va siempre primero, aunque haya decisiones registradas antes de iniciar.
  const filas = await tx.$queryRaw<Array<{ id: bigint; decisionId: string; tipo: TipoDecision; sujetoId: string; datos: Record<string, unknown>; decididaEn: Date; intencionId: string | null }>>(Prisma.sql`
    SELECT "id", "decisionId", "tipo", "sujetoId", "datos", "decididaEn", "intencionId" FROM "registro_decisiones"
    WHERE "secuencia" IS NULL ORDER BY ("tipo" = 'inicio_registro') DESC, "id" LIMIT ${limite}`)
  let secuencia = Number(control.ultimaSecuencia)
  let hashAnterior = control.ultimoHash
  for (const f of filas) {
    const c: CuerpoDecision = {
      v: VERSION_REGISTRO, entorno: control.entorno, secuencia: ++secuencia, decisionId: f.decisionId, tipo: f.tipo,
      sujetoId: f.sujetoId, datos: f.datos, decididaEn: f.decididaEn.toISOString(), intencionId: f.intencionId, hashAnterior,
    }
    const cuerpo = canonico(c)
    hashAnterior = hashCuerpo(cuerpo)
    await tx.registroDecision.update({ where: { id: f.id }, data: { secuencia, cuerpo, hash: hashAnterior, selladaEn: new Date() } })
  }
  return filas.length
}

export async function sellarPendientes(db: PrismaClient): Promise<number> {
  let total = 0
  for (;;) {
    const n = await db.$transaction((tx) => sellarEn(tx, LOTE), { timeout: 30_000 })
    total += n
    if (n < LOTE) return total
  }
}

/** Exporta lo sellado en estricta secuencia. Se detiene en la primera falla: afuera nunca queda un hueco. */
export async function exportarPendientes(db: PrismaClient, almacen: AlmacenRegistro): Promise<number> {
  const entorno = await entornoIniciado(db)
  let total = 0
  for (;;) {
    const f = await db.registroDecision.findFirst({
      where: { secuencia: { not: null }, exportadaEn: null }, orderBy: { secuencia: "asc" }, select: { id: true, secuencia: true, cuerpo: true },
    })
    if (!f) return total
    await exportarObjeto(db, almacen, claveDecision(entorno, Number(f.secuencia)), f.cuerpo!)
    await db.registroDecision.updateMany({ where: { id: f.id, exportadaEn: null }, data: { exportadaEn: new Date() } })
    total++
  }
}

/** Intenciones que quedaron sin exportar (corte antes de ejecutar): se exportan o se pueden anular. */
export async function sincronizarRegistro(db: PrismaClient, almacen: AlmacenRegistro): Promise<void> {
  const entorno = await entornoIniciado(db)
  const sueltas = await db.intencionDecision.findMany({ where: { exportadaEn: null, cerradaEn: null }, orderBy: { creadaEn: "asc" } })
  for (const f of sueltas) await exportarIntencion(db, almacen, entorno, f)
  await sellarPendientes(db)
  await exportarPendientes(db, almacen)
}
