// ============================================
// T7-F19-C7 — Recuperación de una base restaurada y comprobación de apertura
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §5–§8. Las decisiones posteriores al respaldo se vuelven a
// aplicar UNA POR UNA y en su orden histórico; la primera falla detiene el proceso. Ante cualquier duda no se abre.
// Quién la consulta y cuándo: apertura.ts.
import { Prisma, type PrismaClient } from "@prisma/client"
import { deleteClientAccountInTransaction, sanearVinculosDeCuentaInexistente } from "@/lib/client-account-deletion"
import type { AlmacenRegistro } from "./almacen"
import { abrirSobre } from "./firma"
import { cerrarConciliadas, conciliarReposiciones, leerConstancias } from "./conciliacion"
import {
  claveDecision, claveIntencion, conciliarIntenciones, hashSobre, prefijoDecisiones, prefijoIntenciones, verificarCadena,
  revisarLatidos, type CuerpoDecision, type CuerpoIntencion, type DecisionExterna, type LatidoLeido, type ObjetoRegistro, type ProblemaRegistro, type TipoDecision,
} from "./formato"
import { leerLatidos } from "./latidos"
import { claveVigente, controlRegistro, cuerpoIntencion, turnosDeClave, usarIntencion, type ContextoRegistro } from "./registro"
import { hashesDeSobres, importarSobres } from "./sobres"

type Tx = Prisma.TransactionClient

export type MotivoCierre =
  | "REGISTRO_INACCESIBLE"
  | "REGISTRO_NO_INICIADO"
  | "RESPALDO_ANTERIOR_AL_REGISTRO"
  | "ENTORNO_DISTINTO"
  | ProblemaRegistro
  | "REGISTRO_EXTERNO_INCOMPLETO" // la base ya había exportado algo que afuera no está
  | "REGISTRO_DIVERGENTE" // la base y el registro cuentan historias distintas
  | "BASE_ATRASADA" // hay decisiones externas que la base no conoce
  | "DECISIONES_SIN_REAPLICAR"
  | "DECISIONES_SIN_EXPORTAR"
  | "INTENCIONES_ABIERTAS" // de resultado incierto: la base no puede asegurar si se ejecutaron
  | "VINCULACIONES_SIN_TITULAR" // la cuenta no estaba en el respaldo y nadie lo revisó
  | "EFECTO_AUSENTE" // una decisión consta, pero la base no la refleja
  | "CONFLICTO"
  | "ACCESOS_SIN_CERRAR"
  | "REGISTRO_SILENCIOSO" // el último latido es demasiado viejo respecto de la falla

export class RecuperacionRechazadaError extends Error {
  constructor(readonly motivos: MotivoCierre[]) { super(`RECUPERACION_RECHAZADA: ${motivos.join(", ")}`) }
}

type Lectura =
  | { ok: false; motivos: MotivoCierre[] }
  | {
      ok: true
      decisiones: DecisionExterna[]
      /** Última secuencia que existe afuera. */
      ultimaExterna: number
      /** Intenciones externas sin decisión que las cierre (sólo en la lectura completa). */
      abiertas: CuerpoIntencion[]
      /** Hay intenciones afuera que la base no conoce. */
      desconocidas: number
      /** Todas las que hay afuera, con el hash de su sobre si se leyó. */
      presentes: ReadonlyMap<string, string | undefined>
      /** Los objetos leídos y verificados, tal cual están afuera. */
      objetos: ObjetoRegistro[]
      /** Intenciones de la base, abiertas, que nunca se exportaron Y cuya ausencia afuera se acaba de comprobar. */
      nuncaExportadas: string[]
    }

export async function leerObjetos(almacen: AlmacenRegistro, claves: string[]): Promise<ObjetoRegistro[]> {
  const objetos: ObjetoRegistro[] = []
  for (let i = 0; i < claves.length; i += 20) {
    objetos.push(...await Promise.all(claves.slice(i, i + 20).map(async (clave) => {
      const contenido = await almacen.leer(clave)
      if (contenido === null) throw new Error("REGISTRO_OBJETO_AUSENTE")
      return { clave, contenido }
    })))
  }
  return objetos
}

/**
 * Lee y comprueba el registro externo, y que sea la continuación de lo que la base ya tenía.
 *
 * Completa: todo desde la secuencia 1 (recuperación y mantenimiento). Si no, desde la última decisión que la base exportó:
 * el hash de ésa prueba todas las anteriores. En los dos casos se listan todas las intenciones.
 * `nombradas`: intenciones que un latido dio por abiertas; se leen siempre, para comprobar que sean las mismas.
 */
async function leerRegistro(db: PrismaClient, reg: ContextoRegistro, completa: boolean, nombradas: readonly string[] = []): Promise<Lectura> {
  const no = (...motivos: MotivoCierre[]): Lectura => ({ ok: false, motivos })
  const { almacen, entorno, llavero } = reg
  const control = await controlRegistro(db)
  // Una base sin el inicio no puede demostrar qué pasó antes de él: no hay excepción (§7).
  if (!control.entorno || control.ultimaSecuencia === BigInt(0)) {
    try {
      return no((await almacen.listar(prefijoDecisiones(entorno))).length > 0 ? "RESPALDO_ANTERIOR_AL_REGISTRO" : "REGISTRO_NO_INICIADO")
    } catch {
      return no("REGISTRO_INACCESIBLE")
    }
  }
  if (control.entorno !== entorno) return no("ENTORNO_DISTINTO")

  const base = completa ? null : await db.registroDecision.findFirst({
    where: { exportadaEn: { not: null } }, orderBy: { secuencia: "desc" }, select: { secuencia: true, cuerpo: true },
  })
  const desde = base ? {
    secuencia: Number(base.secuencia), hashAnterior: (JSON.parse(base.cuerpo!) as CuerpoDecision).hashAnterior,
    claveVigente: await claveVigente(db, llavero, Number(base.secuencia)),
  } : undefined
  // Lo que la base da por exportado se lee ANTES que lo externo: así, otro proceso exportando ahora no parece un faltante.
  const ultimaExportada = await db.registroDecision.aggregate({ where: { exportadaEn: { not: null } }, _max: { secuencia: true } })
  const locales = await db.intencionDecision.findMany({ select: { id: true, tipo: true, sujetoId: true, creadaEn: true, exportadaEn: true, cerradaEn: true } })
  let objetos: ObjetoRegistro[]
  let clavesIntencion: string[]
  let objetosIntencion: ObjetoRegistro[]
  try {
    const previa = desde && desde.secuencia > 1 ? claveDecision(entorno, desde.secuencia - 1) : undefined
    objetos = await leerObjetos(almacen, await almacen.listar(prefijoDecisiones(entorno), previa))
    clavesIntencion = await almacen.listar(prefijoIntenciones(entorno))
    const interesan = new Set([...locales.filter((i) => !i.cerradaEn).map((i) => i.id), ...nombradas].map((id) => claveIntencion(entorno, id)))
    if (!completa) for (const o of objetos) {
      const sobre = abrirSobre(o.clave, o.contenido, llavero)
      const id = sobre.ok ? (JSON.parse(sobre.cuerpo) as CuerpoDecision).intencionId : null
      if (id) interesan.add(claveIntencion(entorno, id))
    }
    objetosIntencion = await leerObjetos(almacen, completa ? clavesIntencion : clavesIntencion.filter((k) => interesan.has(k)))
  } catch {
    return no("REGISTRO_INACCESIBLE")
  }
  const cadena = verificarCadena(entorno, objetos, llavero, desde)
  if (!cadena.ok) return no(cadena.problema)
  const intenciones = conciliarIntenciones(entorno, objetosIntencion, cadena.decisiones, llavero)
  if (!intenciones.ok) return no(intenciones.problema)

  const ultimaExterna = cadena.decisiones.at(-1)?.secuencia ?? 0
  if (Number(ultimaExportada._max.secuencia ?? 0) > ultimaExterna) return no("REGISTRO_EXTERNO_INCOMPLETO")
  // La última decisión en común debe ser idéntica; por la cadena, eso prueba todo lo anterior.
  const comun = Math.min(Number(control.ultimaSecuencia), ultimaExterna)
  if (comun > 0) {
    const local = await db.registroDecision.findUnique({ where: { secuencia: comun }, select: { hash: true } })
    if (local?.hash !== cadena.decisiones.find((d) => d.secuencia === comun)?.hash) return no("REGISTRO_DIVERGENTE")
  }
  // Y lo que la base guardó antes de exportar debe ser, byte por byte, lo que hay afuera.
  const leidos = [...objetos, ...objetosIntencion]
  const sobres = await hashesDeSobres(db, leidos.map((o) => o.clave))
  if (leidos.some((o) => (sobres.get(o.clave) ?? hashSobre(o.contenido)) !== hashSobre(o.contenido))) return no("REGISTRO_DIVERGENTE")
  const presentes = new Set(clavesIntencion)
  const leidas = new Map(objetosIntencion.map((o) => [o.clave, o.contenido]))
  const nuncaExportadas: string[] = []
  for (const i of locales) {
    const clave = claveIntencion(entorno, i.id)
    if (!presentes.has(clave)) {
      if (i.exportadaEn) return no("REGISTRO_EXTERNO_INCOMPLETO")
      if (!i.cerradaEn) nuncaExportadas.push(i.id)
      continue
    }
    const contenido = leidas.get(clave)
    const sobre = contenido === undefined ? null : abrirSobre(clave, contenido, llavero)
    if (sobre?.ok && sobre.cuerpo !== cuerpoIntencion(entorno, i)) return no("REGISTRO_DIVERGENTE")
  }
  // Y lo que la base conoce, DESPUÉS: una intención nueva puede haber salido mientras se leía.
  const conocidas = new Set((await db.intencionDecision.findMany({ select: { id: true } })).map((i) => claveIntencion(entorno, i.id)))
  for (const d of await db.registroDecision.findMany({ where: { intencionId: { not: null } }, select: { intencionId: true } })) conocidas.add(claveIntencion(entorno, d.intencionId!))
  return {
    ok: true, decisiones: cadena.decisiones, ultimaExterna, abiertas: completa ? intenciones.abiertas : [],
    desconocidas: clavesIntencion.filter((k) => !conocidas.has(k)).length, nuncaExportadas,
    presentes: new Map(clavesIntencion.map((k) => [k.slice(prefijoIntenciones(entorno).length, -".json".length), leidas.has(k) ? hashSobre(leidas.get(k)!) : undefined])),
    objetos: leidos,
  }
}

/** Lo que dicen los latidos, contra lo que se acaba de leer afuera y lo que sabe la base. */
async function cotejarLatidos(db: PrismaClient, reg: ContextoRegistro, latidos: readonly LatidoLeido[], r: Extract<Lectura, { ok: true }>): Promise<MotivoCierre | null> {
  if (latidos.length === 0) return null
  // Las rotaciones posteriores al respaldo no están en la base, pero sí en lo que se acaba de leer y verificar afuera.
  const t = await turnosDeClave(db)
  const externas = r.decisiones.filter((d) => d.tipo === "rotacion_clave" && !t.rotaciones.some((x) => x.secuencia === d.secuencia))
  const turnos = { inicial: t.inicial, rotaciones: [...t.rotaciones, ...externas.map((d) => ({ secuencia: d.secuencia, entra: d.datos.entra as string }))].sort((a, b) => a.secuencia - b.secuencia) }
  const propias = await db.registroDecision.findMany({ where: { secuencia: { in: [...new Set(latidos.map((l) => l.secuencia))] } }, select: { secuencia: true, hash: true } })
  const hashes = new Map([...r.decisiones.map((d) => [d.secuencia, d.hash] as const), ...propias.map((d) => [Number(d.secuencia), d.hash!] as const)])
  return revisarLatidos(latidos, { ultimaExterna: r.ultimaExterna, hashDe: (n) => hashes.get(n), intencionesPresentes: r.presentes, turnos, llavero: reg.llavero })
}

/**
 * Cierra intenciones que nunca salieron de la base. Sólo con los identificadores que acaba de devolver una lectura del
 * registro: que `exportadaEn` sea nulo no alcanza, porque una respuesta ambigua pudo haberla dejado afuera.
 */
export async function anularNuncaExportadas(db: PrismaClient, ids: readonly string[]): Promise<number> {
  const { count } = await db.intencionDecision.updateMany({
    where: { id: { in: [...ids] }, cerradaEn: null, exportadaEn: null }, data: { cerradaEn: new Date(), resultado: "anulada", motivoAnulacion: "nunca_exportada" },
  })
  return count
}

/** ¿Ese latido es de este registro? Su clave debía regir en ese momento y su hash debe ser el de la cadena, leída entera. */
export async function problemaDeLatido(db: PrismaClient, reg: ContextoRegistro, latido: LatidoLeido): Promise<MotivoCierre | null> {
  const r = await leerRegistro(db, reg, true)
  if (r.ok) return cotejarLatidos(db, reg, [latido], r)
  if (r.motivos.includes("REGISTRO_INACCESIBLE")) throw new Error("REGISTRO_INACCESIBLE")
  return r.motivos[0]
}

/**
 * Pasa la base a RESTAURACION e importa lo posterior al respaldo. No aplica nada. Se puede repetir tras un corte.
 * Una decisión que la base ya tenía confirmada, pero sin numerar al tomar el respaldo, sólo recibe su número.
 */
export async function importarRegistro(db: PrismaClient, reg: ContextoRegistro): Promise<{ importadas: number; inciertas: number; reposicionesPorActa: number; actasSinUsar: number }> {
  // Antes de escribir nada: los latidos pueden mostrar que falta algo que ninguna decisión nombra.
  let l: Awaited<ReturnType<typeof leerLatidos>>
  try {
    l = await leerLatidos(reg, new Date(), Infinity)
  } catch {
    throw new RecuperacionRechazadaError(["REGISTRO_INACCESIBLE"])
  }
  if (!l.ok) throw new RecuperacionRechazadaError([l.problema])
  const r = await leerRegistro(db, reg, true)
  const problema = r.ok ? await cotejarLatidos(db, reg, l.latidos, r) : null
  if (problema) throw new RecuperacionRechazadaError([problema])
  if (!r.ok) throw new RecuperacionRechazadaError(r.motivos)
  await db.registroControl.updateMany({ where: { id: 1, estado: "NORMAL" }, data: { estado: "RESTAURACION" } })
  await db.registroControl.updateMany({ where: { id: 1, conflictoEn: { not: null } }, data: { conflictoEn: null } })
  // Primero los sobres: ninguna decisión ni intención consta como exportada sin el suyo.
  await importarSobres(db, r.objetos)

  let importadas = 0
  for (const d of r.decisiones.slice(Number((await controlRegistro(db)).ultimaSecuencia))) {
    const ahora = new Date()
    const sello = { secuencia: d.secuencia, cuerpo: d.cuerpo, hash: d.hash, selladaEn: ahora, exportadaEn: ahora, importadaEn: ahora }
    const propia = await db.registroDecision.findUnique({ where: { decisionId: d.decisionId }, select: { id: true } })
    if (propia) {
      await db.registroDecision.update({ where: { id: propia.id }, data: { ...sello, reaplicadaEn: ahora, resultadoReaplicacion: "ya_presente" } })
    } else {
      await db.registroDecision.create({
        data: {
          ...sello, decisionId: d.decisionId, tipo: d.tipo, sujetoId: d.sujetoId, datos: d.datos as Prisma.InputJsonValue,
          decididaEn: new Date(d.decididaEn), intencionId: d.intencionId,
        },
      })
    }
    importadas++
  }
  // Intenciones que la base tenía abiertas y cuya decisión se conoció después del respaldo.
  await db.$executeRaw(Prisma.sql`
    UPDATE "intenciones_decision" i SET "cerradaEn" = "fn_c3_ahora_utc"(),
      "resultado" = CASE WHEN d."tipo" = 'intencion_anulada' THEN 'anulada' ELSE 'ejecutada' END,
      "motivoAnulacion" = CASE WHEN d."tipo" = 'intencion_anulada' THEN 'importada' END
    FROM "registro_decisiones" d WHERE i."cerradaEn" IS NULL AND d."intencionId" = i."id" AND d."importadaEn" IS NOT NULL`)
  for (const i of r.abiertas) {
    if (await db.intencionDecision.findUnique({ where: { id: i.id }, select: { id: true } })) continue
    const ahora = new Date()
    await db.intencionDecision.create({
      data: { id: i.id, tipo: i.tipo, sujetoId: i.sujetoId, creadaEn: new Date(i.creadaEn), exportadaEn: ahora, importadaEn: ahora },
    })
  }
  // El respaldo puede ser de antes de que se exigiera anunciar (inicio a medio hacer): una base en uso siempre lo exige.
  await db.registroControl.updateMany({ where: { id: 1, exigirIntencion: false }, data: { exigirIntencion: true } })
  // Lo que nunca salió no se ejecutó, y consta. Una solicitud de baja en ese estado queda «a confirmar» (trigger de M86).
  await anularNuncaExportadas(db, r.nuncaExportadas)
  const reposiciones = await importarActas(db, reg, r)
  return { importadas, inciertas: await db.intencionDecision.count({ where: { cerradaEn: null } }), ...reposiciones }
}

/** Antes de levantar un bloqueo: lo que consta afuera de una reposición que esta base cree sin hacer. Exige el registro íntegro. */
export async function conciliarConElRegistro(db: PrismaClient, reg: ContextoRegistro): Promise<void> {
  if ((await db.registroReposicionObjeto.count({ where: { asentadoEn: null } })) === 0) return
  const r = await leerRegistro(db, reg, true)
  if (!r.ok) throw new RecuperacionRechazadaError(r.motivos)
  const afuera = new Map(r.objetos.map((o) => [o.clave, hashSobre(o.contenido)]))
  await conciliarReposiciones(db, await leerConstancias(reg, r.decisiones), (ruta) => afuera.get(ruta))
  await cerrarConciliadas(db)
}

/**
 * Reposiciones hechas después del respaldo cuya constancia no llegó a la cadena: se conocen por su acta externa, y quedan asentadas al
 * terminar la recuperación. El acta no está firmada: sólo se toman los objetos que hoy están afuera, verificados, con ese mismo hash.
 * Las que el respaldo ya tenía autorizadas no se crean: se ponen al día (conciliacion.ts).
 */
async function importarActas(db: PrismaClient, reg: ContextoRegistro, r: Extract<Lectura, { ok: true }>): Promise<{ reposicionesPorActa: number; actasSinUsar: number }> {
  const c = await leerConstancias(reg, r.decisiones)
  const { actas, ilegibles, asentados } = c
  const afuera = new Map(r.objetos.map((o) => [o.clave, hashSobre(o.contenido)]))
  await conciliarReposiciones(db, c, (ruta) => afuera.get(ruta))
  await cerrarConciliadas(db)
  let porActa = 0
  let sinUsar = ilegibles
  for (const a of actas) {
    const propia = await db.registroReposicion.findUnique({ where: { id: a.id }, select: { plan: true } })
    if (propia) {
      if (propia.plan !== a.plan) sinUsar++ // manda la base: el acta no está firmada
      continue
    }
    const faltan = a.objetos.filter((o) => !asentados.has(`${a.id} ${o.ruta}`))
    if (faltan.length === 0) continue
    const objetos = faltan.filter((o) => afuera.get(o.ruta) === o.hash)
    if (objetos.length === 0) { sinUsar++; continue }
    const ahora = new Date()
    const autorizadaEn = new Date(a.autorizadaEn)
    await db.registroReposicion.create({
      data: {
        id: a.id, plan: a.plan, persona: null, causa: a.causa, estado: "VERIFICADA", autorizadaEn, verificadaEn: ahora, importadaEn: ahora,
        objetos: { create: objetos.map((o) => ({ ...o, intentadoEn: autorizadaEn, resultado: "ya_estaba", resueltoEn: ahora })) },
      },
    })
    porActa++
  }
  return { reposicionesPorActa: porActa, actasSinUsar: sinUsar }
}

/**
 * Repite el efecto dentro de la transacción. «sin_efecto»: la cuenta o el pedido no existen en el respaldo. La base no
 * acepta un resultado que no coincida con lo que quedó. La fase B se repite con la política de `datos`, no con la actual.
 */
type ResultadoAplicador = "aplicada" | "sin_efecto" | "sin_titular" | "aplicada_sin_cuenta"
export type Aplicador = (tx: Tx, d: { sujetoId: string; datos: Record<string, unknown>; decididaEn: Date }) => Promise<ResultadoAplicador>
/** Trabajo previo a una decisión, fuera de su transacción y repetible: por ejemplo, borrar archivos en el almacén. */
export type Preparador = (d: { tipo: TipoDecision; sujetoId: string; datos: Record<string, unknown> }) => Promise<void>
/** Las fases las aporta su ejecutor (src/lib/retencion-invitados/recuperacion.ts). Lo demás se repite con las operaciones propias de este módulo. */
export type Aplicadores = Record<"fase_a" | "fase_b" | "fase_c", Aplicador> & Partial<Record<TipoDecision, Aplicador>>

export class ReaplicacionDetenidaError extends Error {
  constructor(readonly secuencia: number, readonly tipo: string, readonly causa: unknown) {
    super(`REAPLICACION_DETENIDA en ${secuencia} (${tipo}): ${causa instanceof Error ? causa.message : String(causa)}`)
  }
}

type Elemento = { id: string; adjuntoId: string | null; mensajeId: string | null }

async function pedidoExiste(tx: Tx, id: string) {
  return (await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT 1 FROM "pedidos" WHERE "id" = ${id} FOR UPDATE`)).length > 0
}

/** Elementos que se pueden volver a cargar: existen en el respaldo. */
async function elementosPresentes(tx: Tx, pedidoId: string, elementos: Elemento[]) {
  for (const e of elementos) {
    const n = e.adjuntoId
      ? await tx.adjuntoChat.count({ where: { id: e.adjuntoId, pedidoId } })
      : await tx.chatMensaje.count({ where: { id: e.mensajeId ?? "", pedidoId } })
    if (n === 0) return false
  }
  return true
}

const cargarElementos = (tx: Tx, retencionId: string, pedidoId: string, elementos: Elemento[]) =>
  tx.retencionElemento.createMany({ data: elementos.map((e) => ({ id: e.id, retencionId, pedidoId, adjuntoId: e.adjuntoId, mensajeId: e.mensajeId })) })

/**
 * Vuelve con su identificador y fechas originales. Una selección ya vencida, o con elementos que el respaldo no tiene,
 * vuelve con alcance «pedido»: protege de más, nunca de menos.
 */
const reaplicarRetencion: Aplicador = async (tx, { sujetoId: pedidoId, datos }) => {
  if (!(await pedidoExiste(tx, pedidoId))) return "sin_efecto"
  const r = datos as { retencionId: string; motivo: string; alcance: string; desde: string; hasta: string; elementos: Elemento[] }
  const hasta = new Date(r.hasta)
  const seleccion = r.alcance === "seleccion" && hasta.getTime() > Date.now() + 60_000 && (await elementosPresentes(tx, pedidoId, r.elementos))
  await tx.retencionPedido.create({
    data: { id: r.retencionId, pedidoId, motivo: r.motivo, alcance: seleccion ? "seleccion" : "pedido", desde: new Date(r.desde), hasta, creadaPor: "recuperacion" },
  })
  if (seleccion) await cargarElementos(tx, r.retencionId, pedidoId, r.elementos)
  return "aplicada"
}

const reaplicarAmpliacion: Aplicador = async (tx, { sujetoId: pedidoId, datos }) => {
  if (!(await pedidoExiste(tx, pedidoId))) return "sin_efecto"
  const { retencionId, elementos } = datos as { retencionId: string; elementos: Elemento[] }
  const r = await tx.retencionPedido.findUnique({ where: { id: retencionId } })
  if (!r || r.alcance === "pedido") return "sin_efecto" // ya cubre el pedido entero
  if (r.resueltaEn || r.hasta.getTime() <= Date.now() + 60_000 || !(await elementosPresentes(tx, pedidoId, elementos))) {
    throw new Error("RETENCION_NO_AMPLIABLE") // decide una persona: no se deja un elemento sin proteger
  }
  await cargarElementos(tx, retencionId, pedidoId, elementos)
  return "aplicada"
}

const reaplicarResolucion: Aplicador = async (tx, { sujetoId: pedidoId, datos }) => {
  if (!(await pedidoExiste(tx, pedidoId))) return "sin_efecto"
  const r = datos as { retencionId: string; resueltaEn: string; estadoFinal: string }
  const { count } = await tx.retencionPedido.updateMany({
    where: { id: r.retencionId, resueltaEn: null }, data: { resueltaEn: new Date(r.resueltaEn), estadoFinal: r.estadoFinal },
  })
  return count === 1 ? "aplicada" : "sin_efecto"
}

/**
 * Repite una vinculación confirmada: titularidad, cierre de accesos y asociación de mensajes, en el orden que exige M84.
 * Si el respaldo no tiene la cuenta, el pedido queda vinculado y sin titular —el estado que deja una cuenta borrada—: nunca
 * vuelve a ser invitado. Ese caso no se da por resuelto: impide abrir hasta que una persona lo revise.
 */
const reaplicarVinculacion: Aplicador = async (tx, { sujetoId: pedidoId, datos }) => {
  if (!(await pedidoExiste(tx, pedidoId))) return "sin_efecto"
  const { clienteId, vinculadoEn, mensajes } = datos as { clienteId: string; vinculadoEn: string; mensajes: string[] }
  const fila = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = ${pedidoId} FOR NO KEY UPDATE`)
  if (fila.length === 0) return "sin_efecto"
  const conCuenta = (await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT 1 FROM "clientes" WHERE "id" = ${clienteId} FOR SHARE`)).length > 0
  await tx.$executeRaw(Prisma.sql`
    UPDATE "accesos_pedido_invitado" SET "revocadoEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'vinculacion'
    WHERE "pedidoId" = ${pedidoId} AND "revocadoEn" IS NULL`)
  await tx.$executeRaw(Prisma.sql`
    DELETE FROM "reservas_canje_invitado" WHERE "claveId" IN (SELECT "id" FROM "claves_recuperacion_invitado" WHERE "pedidoId" = ${pedidoId})`)
  await tx.$executeRaw(Prisma.sql`
    UPDATE "claves_recuperacion_invitado" SET "estado" = 'REVOCADA', "revocadaEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'vinculacion'
    WHERE "pedidoId" = ${pedidoId} AND "estado" = 'ACTIVA'`)
  if (conCuenta) await tx.$executeRaw(Prisma.sql`UPDATE "pedidos" SET "clienteId" = ${clienteId} WHERE "id" = ${pedidoId}`)
  await tx.pedidoInvitado.update({ where: { pedidoId }, data: { vinculadoClienteId: conCuenta ? clienteId : null, vinculadoEn: new Date(vinculadoEn) } })
  if (conCuenta) {
    await tx.chatMensaje.updateMany({ where: { id: { in: mensajes }, pedidoId, autorTipo: "invitado", enmascaradoEn: null }, data: { borradoConClienteId: clienteId } })
  }
  await tx.auditLog.create({
    data: {
      userId: clienteId, userType: "cliente", accion: "pedido.invitado_vinculado", recurso: "pedido", recursoId: pedidoId,
      detalle: JSON.stringify({ recuperacion: true, vinculadoEn, titularAusente: !conCuenta }),
    },
  })
  return conCuenta ? "aplicada" : "sin_titular"
}

/**
 * Repite una baja. Si la cuenta está en el respaldo, con el mismo borrado que usa la aplicación. Que no esté NO significa que
 * no haya nada que hacer: pudo crearse después del respaldo y vincular pedidos que sí están, con todos sus datos. Esos se
 * sanean igual, sin recrear la cuenta. «sin_efecto» queda sólo para una cuenta ausente y sin pedidos vinculados.
 */
const reaplicarBaja: Aplicador = async (tx, { sujetoId: clienteId }) => {
  if ((await tx.cliente.count({ where: { id: clienteId } })) > 0) {
    await deleteClientAccountInTransaction(tx, clienteId)
    return "aplicada"
  }
  const vinculos = await tx.$queryRaw<Array<{ pedidoId: string; mensajes: string[] }>>(Prisma.sql`
    SELECT "pedidoId", "mensajes" FROM "fn_rd_vinculos_de"(${clienteId}) ORDER BY "pedidoId"`)
  if (vinculos.length === 0) return "sin_efecto"
  await sanearVinculosDeCuentaInexistente(tx, clienteId, vinculos)
  return "aplicada_sin_cuenta"
}

/**
 * Ejecuta una baja de resultado incierto que una persona ya confirmó (confirmarIntencion), exista o no la cuenta en la base.
 * Con la cuenta, la decisión la escribe el trigger; sin ella, la escribe la misma función de la base.
 */
export async function completarBajaConfirmada(db: PrismaClient, intencionId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const i = await tx.intencionDecision.findUniqueOrThrow({ where: { id: intencionId } })
    if (i.tipo !== "cuenta_eliminada" || !i.resueltaPor) throw new Error("BAJA_SIN_CONFIRMAR")
    // La solicitud, si la hay, se bloquea antes que las filas de la cuenta: el mismo orden que cancelar y que el reintento.
    await tx.$queryRaw(Prisma.sql`SELECT 1 FROM "solicitudes_baja_cuenta" WHERE "intencionId" = ${intencionId} FOR UPDATE`)
    await usarIntencion(tx, intencionId)
    const r = await reaplicarBaja(tx, { sujetoId: i.sujetoId, datos: {}, decididaEn: new Date() })
    if (r !== "aplicada") await tx.$executeRaw(Prisma.sql`SELECT "fn_rd_registrar"('cuenta_eliminada', ${i.sujetoId}, '{}'::jsonb, true)`)
    await tx.solicitudBajaCuenta.updateMany({ where: { intencionId, estado: { notIn: ["CANCELADA", "EJECUTADA"] } }, data: { estado: "EJECUTADA", cerradaEn: new Date(), leaseToken: null, leaseHasta: null } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 30_000 })
}

/** Vinculaciones recuperadas sin su cuenta y todavía sin revisar (la misma cuenta que hace la base). */
export async function vinculacionesSinTitular(db: PrismaClient): Promise<Array<{ decisionId: string; pedidoId: string; clienteId: string }>> {
  return db.$queryRaw(Prisma.sql`
    SELECT d."decisionId", d."sujetoId" AS "pedidoId", d."datos" ->> 'clienteId' AS "clienteId" FROM "registro_decisiones" d
    WHERE d."resultadoReaplicacion" = 'sin_titular' AND d."revisadaEn" IS NULL AND NOT EXISTS (
      SELECT 1 FROM "registro_decisiones" b WHERE b."tipo" = 'cuenta_eliminada' AND b."sujetoId" = d."datos" ->> 'clienteId')
    ORDER BY d."secuencia"`)
}

/** Una persona deja constancia de que revisó ese caso. No cambia el pedido: sigue vinculado y sin titular. */
export async function revisarVinculacionSinTitular(db: PrismaClient, decisionId: string, persona: string): Promise<boolean> {
  const { count } = await db.registroDecision.updateMany({
    where: { decisionId, resultadoReaplicacion: "sin_titular", revisadaEn: null }, data: { revisadaEn: new Date(), revisadaPor: persona },
  })
  return count === 1
}

/** Tipos que no cambian datos de personas: consta que se leyeron. */
const SIN_APLICAR: readonly TipoDecision[] = ["inicio_registro", "control", "rotacion_clave", "intencion_anulada", "objeto_repuesto"]

/** Aplica lo importado en su orden histórico, una transacción por decisión. Se puede reanudar y repetir. */
export async function reaplicarDecisiones(db: PrismaClient, aplicadores: Aplicadores, preparar?: Preparador): Promise<Record<string, number>> {
  const propios: Partial<Record<TipoDecision, Aplicador>> = {
    cuenta_eliminada: reaplicarBaja, retencion_creada: reaplicarRetencion, retencion_ampliada: reaplicarAmpliacion,
    retencion_resuelta: reaplicarResolucion, vinculacion: reaplicarVinculacion, ...aplicadores,
  }
  const resumen: Record<string, number> = {}
  for (;;) {
    const d = await db.registroDecision.findFirst({ where: { importadaEn: { not: null }, reaplicadaEn: null }, orderBy: { secuencia: "asc" } })
    if (!d) return resumen
    const tipo = d.tipo as TipoDecision
    let resultado: string
    try {
      if (SIN_APLICAR.includes(tipo)) {
        resultado = "omitida"
        await db.registroDecision.update({ where: { id: d.id }, data: { reaplicadaEn: new Date(), resultadoReaplicacion: resultado } })
      } else {
        await preparar?.({ tipo, sujetoId: d.sujetoId, datos: d.datos as Record<string, unknown> })
        resultado = await db.$transaction(async (tx) => {
          await tx.$executeRaw(Prisma.sql`SELECT set_config('deligo.reaplica', ${d.decisionId}, true)`)
          const r = await propios[tipo]!(tx, { sujetoId: d.sujetoId, datos: d.datos as Record<string, unknown>, decididaEn: d.decididaEn })
          // «aplicada» y «sin_titular» las marca el trigger, al ver el cambio real; si no hubo cambio, se detecta abajo.
          if (r === "sin_efecto" || r === "aplicada_sin_cuenta") await tx.registroDecision.update({ where: { id: d.id }, data: { reaplicadaEn: new Date(), resultadoReaplicacion: r } })
          return r
        }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 30_000 })
        const despues = await db.registroDecision.findUniqueOrThrow({ where: { id: d.id }, select: { resultadoReaplicacion: true } })
        if (despues.resultadoReaplicacion !== resultado) throw new Error("SIN_CAMBIO_REGISTRADO")
      }
    } catch (causa) {
      throw new ReaplicacionDetenidaError(Number(d.secuencia), tipo, causa)
    }
    resumen[`${tipo}:${resultado}`] = (resumen[`${tipo}:${resultado}`] ?? 0) + 1
  }
}

/** Las revocaciones de sesiones, claves y permisos posteriores al respaldo no se conocen: se cierra todo. */
export async function cerrarAccesos(db: PrismaClient): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`DELETE FROM "sesiones"`)
    await tx.$executeRaw(Prisma.sql`UPDATE "sesiones_terminal_salon" SET "revokedAt" = "fn_c3_ahora_utc"() WHERE "revokedAt" IS NULL`)
    await tx.$executeRaw(Prisma.sql`UPDATE "sesiones_invitado" SET "revocadaEn" = "fn_c3_ahora_utc"() WHERE "revocadaEn" IS NULL`)
    await tx.$executeRaw(Prisma.sql`DELETE FROM "reservas_canje_invitado"`)
    await tx.$executeRaw(Prisma.sql`
      UPDATE "claves_recuperacion_invitado" SET "estado" = 'REVOCADA', "revocadaEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'retencion'
      WHERE "estado" = 'ACTIVA'`)
    await tx.registroControl.updateMany({ where: { id: 1, estado: "RESTAURACION" }, data: { accesosCerradosEn: new Date() } })
  }, { timeout: 60_000 })
}

/** Dos horas de latidos alcanzan para ver un retroceso reciente; la lectura completa mira dos días. */
const LATIDOS_AL_ARRANCAR = 24
export type Falla = { momento: Date; silencioMaximoMs: number }
export type ResultadoApertura = { abrir: true; nuncaExportadas: string[] } | { abrir: false; motivos: MotivoCierre[] }

/**
 * ¿Se puede abrir al público? Sólo con todo comprobado. `falla` se informa al recuperar: exige que el registro haya
 * dado señales hasta poco antes, para detectar que falta el final. Al recuperar, la lectura siempre es completa.
 */
export async function evaluarApertura(db: PrismaClient, reg: ContextoRegistro, p: { falla?: Falla; completa?: boolean } = {}): Promise<ResultadoApertura> {
  let r: Lectura
  let latidos: LatidoLeido[]
  const completa = p.completa === true || p.falla !== undefined
  let control: Awaited<ReturnType<typeof controlRegistro>>
  try {
    control = await controlRegistro(db)
    // Los latidos se leen ANTES que la cadena: nunca prometen más de lo que ya estaba exportado en ese momento.
    const l = await leerLatidos(reg, p.falla?.momento ?? new Date(), completa || control.estado === "RESTAURACION" ? Infinity : LATIDOS_AL_ARRANCAR)
    if (!l.ok) return { abrir: false, motivos: [l.problema] }
    latidos = l.latidos
    r = await leerRegistro(db, reg, completa || control.estado === "RESTAURACION", latidos.flatMap((x) => x.abiertas.map((a) => a.id)))
    control = await controlRegistro(db) // después de leer afuera: otra decisión pudo sellarse mientras tanto
  } catch {
    return { abrir: false, motivos: ["REGISTRO_INACCESIBLE"] }
  }
  if (!r.ok) return { abrir: false, motivos: r.motivos }
  const motivos: MotivoCierre[] = []
  const problema = await cotejarLatidos(db, reg, latidos, r)
  if (problema) motivos.push(problema)
  if (r.ultimaExterna > Number(control.ultimaSecuencia)) motivos.push("BASE_ATRASADA")
  if (await db.registroDecision.count({ where: { importadaEn: { not: null }, reaplicadaEn: null } })) motivos.push("DECISIONES_SIN_REAPLICAR")
  // En una base que nunca se restauró, tener algo por exportar o una intención en curso es normal. Pero una base restaurada
  // puede no saberlo: por eso una intención abierta sólo es normal si la guardó este mismo servidor, sin interrupciones
  // (fn_rd_instancia). Si no, su resultado es incierto, también en el arranque habitual. Tampoco es normal una intención
  // externa que la base no conoce. La única que no cuenta es la que nunca se exportó Y cuya ausencia afuera se comprobó en
  // esta misma lectura (H-C7-18): no pudo haberse ejecutado. Con `exportadaEn` nulo pero presente afuera, sigue siendo incierta.
  const recuperando = control.estado === "RESTAURACION" || p.falla !== undefined
  if (recuperando && (await db.registroDecision.count({ where: { exportadaEn: null } }))) motivos.push("DECISIONES_SIN_EXPORTAR")
  const [abiertas] = await db.$queryRaw<Array<{ total: number; inciertas: number }>>(Prisma.sql`
    SELECT count(*)::int AS "total", (count(*) FILTER (WHERE "instancia" IS DISTINCT FROM "fn_rd_instancia"()))::int AS "inciertas"
    FROM "intenciones_decision" WHERE "cerradaEn" IS NULL AND NOT ("id" = ANY(${r.nuncaExportadas}::text[]))`)
  if (r.desconocidas > 0 || abiertas.inciertas > 0 || (recuperando && (r.abiertas.length > 0 || abiertas.total > 0))) {
    motivos.push("INTENCIONES_ABIERTAS")
  }
  if ((await vinculacionesSinTitular(db)).length > 0) motivos.push("VINCULACIONES_SIN_TITULAR")
  const [efectos] = await db.$queryRaw<Array<{ ausentes: number }>>(Prisma.sql`
    SELECT count(*)::int AS "ausentes" FROM "registro_decisiones"
    WHERE ("importadaEn" IS NULL OR "reaplicadaEn" IS NOT NULL) AND NOT "fn_rd_efecto"("tipo", "sujetoId", "datos", true)`)
  if (efectos.ausentes > 0) motivos.push("EFECTO_AUSENTE")
  if (control.conflictoEn) motivos.push("CONFLICTO")
  if (control.estado === "RESTAURACION" && !control.accesosCerradosEn) motivos.push("ACCESOS_SIN_CERRAR")
  // Sólo cuentan los latidos anteriores a la falla: los de la propia recuperación no prueban nada.
  if (p.falla && (latidos.length === 0 || Date.parse(latidos[0].emitidoEn) < p.falla.momento.getTime() - p.falla.silencioMaximoMs)) motivos.push("REGISTRO_SILENCIOSO")
  return motivos.length === 0 ? { abrir: true, nuncaExportadas: r.nuncaExportadas } : { abrir: false, motivos: [...new Set(motivos)] }
}

/** Último paso de la recuperación. La base vuelve a comprobar por su cuenta lo que puede comprobar sola. */
export async function terminarRestauracion(db: PrismaClient, reg: ContextoRegistro, falla: Falla): Promise<void> {
  const r = await evaluarApertura(db, reg, { falla })
  if (!r.abrir) throw new RecuperacionRechazadaError(r.motivos)
  await db.registroControl.update({ where: { id: 1 }, data: { estado: "NORMAL" } })
}
