// ============================================
// T7-F19-C7 — Registro de decisiones: intención, sellado y exportación
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §2–§4. La decisión la escribe la base (triggers de M85) en la
// transacción que la ejecuta; acá se anuncia antes y se exporta después. La aplicación lo usa sólo con el registro activado
// (configuracion.ts), y hoy no hay almacenamiento real.
import { randomUUID } from "crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import type { AlmacenRegistro } from "./almacen"
import { abrirSobre, cerrarSobre, datosDeRotacion, type Firmante, type Llavero } from "./firma"
import {
  canonico, claveDecision, claveIntencion, claveQueRige, hashCuerpo, VERSION_REGISTRO,
  type CuerpoDecision, type CuerpoIntencion, type Entorno, type TipoDecision, type TipoIntencion, type Turnos,
} from "./formato"
import { guardarSobre, hashesDeSobres, sobreGuardado } from "./sobres"

type Tx = Prisma.TransactionClient
const LOTE = 200

/** Todo lo que hace falta para escribir y verificar. `firmantes` puede estar vacío: verificar no necesita claves privadas. */
export interface ContextoRegistro {
  entorno: Entorno
  almacen: AlmacenRegistro
  llavero: Llavero
  firmantes: readonly Firmante[]
}

export class RegistroNoIniciadoError extends Error {
  constructor() { super("REGISTRO_NO_INICIADO") }
}
/** El almacenamiento tiene OTRO contenido en la misma clave: hay dos bases escribiendo el mismo registro. */
export class RegistroConflictoError extends Error {
  constructor(readonly clave: string) { super("REGISTRO_CONFLICTO") }
}

/** Alteración confirmada o conflicto: no se anuncia, no se exporta ni se late hasta que una persona lo resuelva. */
export class RegistroSuspendidoError extends Error {
  constructor() { super("REGISTRO_BLOQUEADO") }
}
/** Falta la clave privada que rige en esa secuencia: no se exporta con otra. */
export class FirmaNoDisponibleError extends Error {
  constructor(readonly clave: string) { super("REGISTRO_FIRMA_NO_DISPONIBLE") }
}

export async function controlRegistro(cliente: PrismaClient | Tx) {
  return cliente.registroControl.findUniqueOrThrow({ where: { id: 1 } })
}

async function exigirIniciado(db: PrismaClient, reg: ContextoRegistro) {
  const c = await controlRegistro(db)
  if (!c.entorno) throw new RegistroNoIniciadoError()
  if (c.entorno !== reg.entorno) throw new Error("REGISTRO_ENTORNO_DISTINTO")
  if (c.alteracionEn || c.conflictoEn) throw new RegistroSuspendidoError()
  return c
}

/** Quién firmó desde cuándo, según el inicio y las rotaciones que guarda la base. */
export async function turnosDeClave(db: PrismaClient): Promise<Turnos> {
  const filas = await db.registroDecision.findMany({
    where: { tipo: { in: ["inicio_registro", "rotacion_clave"] }, secuencia: { not: null } }, orderBy: { secuencia: "asc" }, select: { tipo: true, secuencia: true, datos: true },
  })
  const inicial = (filas.find((f) => f.tipo === "inicio_registro")?.datos as { clave?: string } | undefined)?.clave ?? ""
  const rotaciones = filas.filter((f) => f.tipo === "rotacion_clave").map((f) => ({ secuencia: Number(f.secuencia), entra: (f.datos as { entra: string }).entra }))
  return { inicial, rotaciones }
}

export async function claveVigente(db: PrismaClient, llavero: Llavero, secuencia: number): Promise<string> {
  const t = await turnosDeClave(db)
  return claveQueRige(secuencia, t.inicial, t.rotaciones, llavero)
}

async function firmantePara(db: PrismaClient, reg: ContextoRegistro, secuencia: number): Promise<Firmante> {
  const id = await claveVigente(db, reg.llavero, secuencia)
  const f = reg.firmantes.find((x) => x.id === id)
  if (!f) throw new FirmaNoDisponibleError(id)
  return f
}

/**
 * Firma UNA vez, guarda el sobre en la base y recién entonces lo sube. Repetirlo sube siempre los mismos bytes, también después
 * de un corte ambiguo o de una rotación: la clave privada no vuelve a intervenir. Si afuera hay otra cosa, es un conflicto.
 *
 * `secuencia`: la de la decisión. null en una intención, que no tiene: sólo se rechaza si su clave se revocó después de firmarla.
 */
async function exportarObjeto(db: PrismaClient, reg: ContextoRegistro, clave: string, cuerpo: string, secuencia: number | null, firmante: () => Promise<Firmante>): Promise<void> {
  const contenido = (await sobreGuardado(db, clave)) ?? (await guardarSobre(db, clave, cerrarSobre(clave, cuerpo, await firmante())))
  const s = abrirSobre(clave, contenido, reg.llavero)
  if (!s.ok || s.cuerpo !== cuerpo) throw new Error("REGISTRO_SOBRE_INVALIDO")
  // No se vuelve a firmar con otra clave: un relevo por compromiso debe regir desde DESPUÉS del último sobre guardado (contrato §19.2).
  const revocada = s.clave.revocadaDesde !== undefined && (secuencia === null || secuencia >= s.clave.revocadaDesde)
  if (revocada || (secuencia !== null && s.clave.id !== await claveVigente(db, reg.llavero, secuencia))) throw new Error("REGISTRO_SOBRE_FUERA_DE_TURNO")
  if ((await reg.almacen.crear(clave, contenido)) === "creado") return
  if ((await reg.almacen.leer(clave)) === contenido) return
  await db.registroControl.updateMany({ where: { id: 1, conflictoEn: null }, data: { conflictoEn: new Date() } })
  throw new RegistroConflictoError(clave)
}

/** Inicio del registro, con su primera decisión sellada en la misma transacción. Una sola vez por base. */
export async function iniciarRegistro(db: PrismaClient, reg: Pick<ContextoRegistro, "entorno" | "firmantes">): Promise<void> {
  if (reg.firmantes.length === 0) throw new FirmaNoDisponibleError("")
  await db.$transaction(async (tx) => {
    const { count } = await tx.registroControl.updateMany({ where: { id: 1, iniciadoEn: null }, data: { entorno: reg.entorno, iniciadoEn: new Date() } })
    if (count === 0) throw new Error("REGISTRO_YA_INICIADO")
    await tx.registroDecision.create({ data: { tipo: "inicio_registro", sujetoId: "registro", datos: { clave: reg.firmantes[0].id } } })
    await sellarEn(tx, 1)
  })
}

/**
 * Rotación normal: la decisión la firma la clave que sale, y adentro lleva la firma de la que entra. Desde la secuencia
 * siguiente rige la nueva. Hasta que se exporte, el servidor necesita las dos privadas.
 */
export async function rotarClave(db: PrismaClient, reg: ContextoRegistro, entrante: Firmante): Promise<void> {
  const control = await exigirIniciado(db, reg)
  if (!reg.llavero.some((k) => k.id === entrante.id && k.publica === entrante.publica)) throw new Error("REGISTRO_CLAVE_SIN_PUBLICAR")
  await sellarPendientes(db)
  const sale = await claveVigente(db, reg.llavero, Number((await controlRegistro(db)).ultimaSecuencia) + 1)
  if (sale === entrante.id) throw new Error("REGISTRO_CLAVE_YA_VIGENTE")
  await db.registroDecision.create({ data: { tipo: "rotacion_clave", sujetoId: "registro", datos: datosDeRotacion(control.entorno!, sale, entrante) } })
  await sellarPendientes(db)
}

/** Guarda la intención, la exporta y recién entonces la da por exportada. Si lanza, la operación NO debe ejecutarse. */
export async function anunciarDecision(db: PrismaClient, reg: ContextoRegistro, tipo: TipoIntencion, sujetoId: string): Promise<string> {
  await exigirIniciado(db, reg)
  const id = await guardarIntencion(db, tipo, sujetoId)
  await exportarIntencion(db, reg, id)
  return id
}

export async function guardarIntencion(db: PrismaClient, tipo: TipoIntencion, sujetoId: string): Promise<string> {
  return (await db.intencionDecision.create({ data: { id: randomUUID(), tipo, sujetoId }, select: { id: true } })).id
}

export function cuerpoIntencion(entorno: Entorno, f: { id: string; tipo: string; sujetoId: string; creadaEn: Date }): string {
  const c: CuerpoIntencion = {
    v: VERSION_REGISTRO, entorno, id: f.id, tipo: f.tipo as TipoIntencion, sujetoId: f.sujetoId, creadaEn: f.creadaEn.toISOString(),
  }
  return canonico(c)
}

/**
 * Exporta una intención ya guardada. Se puede repetir: mismo identificador, mismo cuerpo. Sólo la de este mismo servidor:
 * exportar una anterior a una restauración convertiría en incierto algo que se sabe que no se ejecutó.
 */
export async function exportarIntencion(db: PrismaClient, reg: ContextoRegistro, intencionId: string): Promise<void> {
  const control = await exigirIniciado(db, reg)
  const [f] = await db.$queryRaw<Array<{ id: string; tipo: string; sujetoId: string; creadaEn: Date; propia: boolean; cerrada: boolean }>>(Prisma.sql`
    SELECT "id", "tipo", "sujetoId", "creadaEn", "instancia" IS NOT DISTINCT FROM "fn_rd_instancia"() AS "propia", "cerradaEn" IS NOT NULL AS "cerrada"
    FROM "intenciones_decision" WHERE "id" = ${intencionId}`)
  if (!f || f.cerrada || !f.propia) throw new Error("REGISTRO_INTENCION_NO_EXPORTABLE")
  await exportarObjeto(db, reg, claveIntencion(reg.entorno, f.id), cuerpoIntencion(reg.entorno, f), null, () => firmantePara(db, reg, Number(control.ultimaSecuencia) + 1))
  await db.intencionDecision.updateMany({ where: { id: f.id, exportadaEn: null, cerradaEn: null }, data: { exportadaEn: new Date() } })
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

/** Numera y encadena decisiones confirmadas, en orden. La fila de control serializa a dos selladores. */
async function sellarEn(tx: Tx, limite: number): Promise<number> {
  const [control] = await tx.$queryRaw<Array<{ entorno: Entorno | null; ultimaSecuencia: bigint; ultimoHash: string }>>(Prisma.sql`
    SELECT "entorno", "ultimaSecuencia", "ultimoHash" FROM "registro_control" WHERE "id" = 1 FOR UPDATE`)
  if (!control.entorno) throw new RegistroNoIniciadoError()
  // El inicio va siempre primero, aunque haya decisiones registradas antes de iniciar.
  const filas = await tx.$queryRaw<Array<{ id: bigint; decisionId: string; tipo: TipoDecision; sujetoId: string; datos: Record<string, unknown>; decididaEn: Date; intencionId: string | null }>>(Prisma.sql`
    SELECT "id", "decisionId", "tipo", "sujetoId", "datos", "decididaEn", "intencionId" FROM "registro_decisiones"
    WHERE "secuencia" IS NULL ORDER BY ("tipo" = 'inicio_registro') DESC, "id" LIMIT ${limite}`)
  // Una intención cerrada ya no puede guardar su sobre (M89): el que tenga ahora es el definitivo. La base lo vuelve a comprobar.
  const { entorno } = control
  const sobres = await hashesDeSobres(tx, filas.flatMap((f) => (f.intencionId ? [claveIntencion(entorno, f.intencionId)] : [])))
  let secuencia = Number(control.ultimaSecuencia)
  let hashAnterior = control.ultimoHash
  for (const f of filas) {
    const c: CuerpoDecision = {
      v: VERSION_REGISTRO, entorno: control.entorno, secuencia: ++secuencia, decisionId: f.decisionId, tipo: f.tipo,
      sujetoId: f.sujetoId, datos: f.datos, decididaEn: f.decididaEn.toISOString(), intencionId: f.intencionId,
      intencionSobre: (f.intencionId && sobres.get(claveIntencion(entorno, f.intencionId))) || null, hashAnterior,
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
export async function exportarPendientes(db: PrismaClient, reg: ContextoRegistro): Promise<number> {
  await exigirIniciado(db, reg)
  let total = 0
  for (;;) {
    const f = await db.registroDecision.findFirst({
      where: { secuencia: { not: null }, exportadaEn: null }, orderBy: { secuencia: "asc" }, select: { id: true, secuencia: true, cuerpo: true },
    })
    if (!f) return total
    const secuencia = Number(f.secuencia)
    await exportarObjeto(db, reg, claveDecision(reg.entorno, secuencia), f.cuerpo!, secuencia, () => firmantePara(db, reg, secuencia))
    await db.registroDecision.updateMany({ where: { id: f.id, exportadaEn: null }, data: { exportadaEn: new Date() } })
    total++
  }
}

/** Sella y exporta las decisiones confirmadas. Las intenciones sin exportar no se tocan: las reintenta quien las creó. */
export async function sincronizarRegistro(db: PrismaClient, reg: ContextoRegistro): Promise<void> {
  await exigirIniciado(db, reg)
  await sellarPendientes(db)
  await exportarPendientes(db, reg)
}
