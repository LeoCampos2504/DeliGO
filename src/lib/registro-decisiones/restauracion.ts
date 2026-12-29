// ============================================
// T7-F19-C7 — Recuperación de una base restaurada y comprobación de apertura
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §5–§8. Las decisiones posteriores al respaldo se vuelven a
// aplicar UNA POR UNA y en su orden histórico; la primera falla detiene el proceso. Ante cualquier duda no se abre.
// Nada consulta `evaluarApertura` desde la aplicación todavía (etapa 2).
import { Prisma, type PrismaClient } from "@prisma/client"
import { deleteClientAccountInTransaction, sanearVinculosDeCuentaInexistente } from "@/lib/client-account-deletion"
import type { AlmacenRegistro } from "./almacen"
import {
  claveIntencion, conciliarIntenciones, prefijoDecisiones, prefijoIntenciones, verificarCadena,
  type CuerpoIntencion, type DecisionExterna, type Entorno, type ObjetoRegistro, type ProblemaRegistro, type TipoDecision,
} from "./formato"
import { controlRegistro, cuerpoIntencion, usarIntencion } from "./registro"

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
  | "REGISTRO_SILENCIOSO" // el último registro es demasiado viejo respecto de la falla

export class RecuperacionRechazadaError extends Error {
  constructor(readonly motivos: MotivoCierre[]) { super(`RECUPERACION_RECHAZADA: ${motivos.join(", ")}`) }
}

type Lectura =
  | { ok: false; motivos: MotivoCierre[] }
  | { ok: true; entorno: Entorno; decisiones: DecisionExterna[]; abiertas: CuerpoIntencion[] }

async function leerObjetos(almacen: AlmacenRegistro, prefijo: string): Promise<ObjetoRegistro[]> {
  const claves = await almacen.listar(prefijo)
  const objetos: ObjetoRegistro[] = []
  for (let i = 0; i < claves.length; i += 20) {
    objetos.push(...await Promise.all(claves.slice(i, i + 20).map(async (clave) => {
      const cuerpo = await almacen.leer(clave)
      if (cuerpo === null) throw new Error("REGISTRO_OBJETO_AUSENTE")
      return { clave, cuerpo }
    })))
  }
  return objetos
}

/** Lee y comprueba el registro externo completo, y que sea la continuación de lo que la base ya tenía. */
async function leerRegistro(db: PrismaClient, almacen: AlmacenRegistro, entornoEsperado: Entorno): Promise<Lectura> {
  const no = (...motivos: MotivoCierre[]): Lectura => ({ ok: false, motivos })
  const control = await controlRegistro(db)
  let objetos: ObjetoRegistro[]
  let objetosIntencion: ObjetoRegistro[]
  try {
    objetos = await leerObjetos(almacen, prefijoDecisiones(entornoEsperado))
    objetosIntencion = await leerObjetos(almacen, prefijoIntenciones(entornoEsperado))
  } catch {
    return no("REGISTRO_INACCESIBLE")
  }
  // Una base sin el inicio no puede demostrar qué pasó antes de él: no hay excepción (§7).
  if (!control.entorno || control.ultimaSecuencia === BigInt(0)) {
    return no(objetos.length > 0 ? "RESPALDO_ANTERIOR_AL_REGISTRO" : "REGISTRO_NO_INICIADO")
  }
  if (control.entorno !== entornoEsperado) return no("ENTORNO_DISTINTO")
  const cadena = verificarCadena(entornoEsperado, objetos)
  if (!cadena.ok) return no(cadena.problema)
  const intenciones = conciliarIntenciones(entornoEsperado, objetosIntencion, cadena.decisiones)
  if (!intenciones.ok) return no(intenciones.problema)

  const ultimaExportada = await db.registroDecision.aggregate({ where: { exportadaEn: { not: null } }, _max: { secuencia: true } })
  if (Number(ultimaExportada._max.secuencia ?? 0) > cadena.decisiones.length) return no("REGISTRO_EXTERNO_INCOMPLETO")
  // La última decisión en común debe ser idéntica; por la cadena, eso prueba todo lo anterior.
  const comun = Math.min(Number(control.ultimaSecuencia), cadena.decisiones.length)
  if (comun > 0) {
    const local = await db.registroDecision.findUnique({ where: { secuencia: comun }, select: { hash: true } })
    if (local?.hash !== cadena.decisiones[comun - 1].hash) return no("REGISTRO_DIVERGENTE")
  }
  const externas = new Map(objetosIntencion.map((o) => [o.clave, o.cuerpo]))
  for (const i of await db.intencionDecision.findMany({ select: { id: true, tipo: true, sujetoId: true, creadaEn: true, exportadaEn: true } })) {
    const externa = externas.get(claveIntencion(entornoEsperado, i.id))
    if (externa === undefined && i.exportadaEn) return no("REGISTRO_EXTERNO_INCOMPLETO")
    if (externa !== undefined && externa !== cuerpoIntencion(entornoEsperado, i)) return no("REGISTRO_DIVERGENTE")
  }
  return { ok: true, entorno: entornoEsperado, decisiones: cadena.decisiones, abiertas: intenciones.abiertas }
}

/**
 * Pasa la base a RESTAURACION e importa lo posterior al respaldo. No aplica nada. Se puede repetir tras un corte.
 * Una decisión que la base ya tenía confirmada, pero sin numerar al tomar el respaldo, sólo recibe su número.
 */
export async function importarRegistro(db: PrismaClient, almacen: AlmacenRegistro, entorno: Entorno): Promise<{ importadas: number; inciertas: number }> {
  const r = await leerRegistro(db, almacen, entorno)
  if (!r.ok) throw new RecuperacionRechazadaError(r.motivos)
  await db.registroControl.updateMany({ where: { id: 1, estado: "NORMAL" }, data: { estado: "RESTAURACION" } })
  await db.registroControl.updateMany({ where: { id: 1, conflictoEn: { not: null } }, data: { conflictoEn: null } })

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
  return { importadas, inciertas: await db.intencionDecision.count({ where: { cerradaEn: null } }) }
}

/**
 * Repite el efecto dentro de la transacción. «sin_efecto»: la cuenta o el pedido no existen en el respaldo. La base no
 * acepta un resultado que no coincida con lo que quedó. La fase B se repite con la política de `datos`, no con la actual.
 */
type ResultadoAplicador = "aplicada" | "sin_efecto" | "sin_titular" | "aplicada_sin_cuenta"
export type Aplicador = (tx: Tx, d: { sujetoId: string; datos: Record<string, unknown>; decididaEn: Date }) => Promise<ResultadoAplicador>
/** Las fases las aporta su ejecutor (etapa 2). Lo demás se repite con las operaciones propias de este módulo. */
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
    await usarIntencion(tx, intencionId)
    const r = await reaplicarBaja(tx, { sujetoId: i.sujetoId, datos: {}, decididaEn: new Date() })
    if (r !== "aplicada") await tx.$executeRaw(Prisma.sql`SELECT "fn_rd_registrar"('cuenta_eliminada', ${i.sujetoId}, '{}'::jsonb, true)`)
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
const SIN_APLICAR: readonly TipoDecision[] = ["inicio_registro", "control", "latido", "intencion_anulada"]

/** Aplica lo importado en su orden histórico, una transacción por decisión. Se puede reanudar y repetir. */
export async function reaplicarDecisiones(db: PrismaClient, aplicadores: Aplicadores): Promise<Record<string, number>> {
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

/**
 * ¿Se puede abrir al público? Sólo con todo comprobado. `falla` se informa al recuperar: exige que el registro haya
 * dado señales hasta poco antes, para detectar que falta el final.
 */
export async function evaluarApertura(
  db: PrismaClient,
  almacen: AlmacenRegistro,
  p: { entorno: Entorno; falla?: { momento: Date; silencioMaximoMs: number } },
): Promise<{ abrir: true } | { abrir: false; motivos: MotivoCierre[] }> {
  let r: Lectura
  try {
    r = await leerRegistro(db, almacen, p.entorno)
  } catch {
    return { abrir: false, motivos: ["REGISTRO_INACCESIBLE"] }
  }
  if (!r.ok) return { abrir: false, motivos: r.motivos }
  const control = await controlRegistro(db)
  const motivos: MotivoCierre[] = []
  if (r.decisiones.length > Number(control.ultimaSecuencia)) motivos.push("BASE_ATRASADA")
  if (await db.registroDecision.count({ where: { importadaEn: { not: null }, reaplicadaEn: null } })) motivos.push("DECISIONES_SIN_REAPLICAR")
  // En una base que nunca se restauró, tener algo por exportar o una intención en curso es normal. Pero una base restaurada
  // puede no saberlo: por eso una intención abierta sólo es normal si la guardó este mismo servidor, sin interrupciones
  // (fn_rd_instancia). Si no, su resultado es incierto, también en el arranque habitual. Tampoco es normal una intención
  // externa que la base no conoce.
  const recuperando = control.estado === "RESTAURACION" || p.falla !== undefined
  if (recuperando && (await db.registroDecision.count({ where: { exportadaEn: null } }))) motivos.push("DECISIONES_SIN_EXPORTAR")
  const conocidas = await db.intencionDecision.count({ where: { id: { in: r.abiertas.map((i) => i.id) } } })
  const [abiertas] = await db.$queryRaw<Array<{ total: number; inciertas: number }>>(Prisma.sql`
    SELECT count(*)::int AS "total", (count(*) FILTER (WHERE "instancia" IS DISTINCT FROM "fn_rd_instancia"()))::int AS "inciertas"
    FROM "intenciones_decision" WHERE "cerradaEn" IS NULL`)
  if (conocidas < r.abiertas.length || abiertas.inciertas > 0 || (recuperando && (r.abiertas.length > 0 || abiertas.total > 0))) {
    motivos.push("INTENCIONES_ABIERTAS")
  }
  if ((await vinculacionesSinTitular(db)).length > 0) motivos.push("VINCULACIONES_SIN_TITULAR")
  const [efectos] = await db.$queryRaw<Array<{ ausentes: number }>>(Prisma.sql`
    SELECT count(*)::int AS "ausentes" FROM "registro_decisiones"
    WHERE ("importadaEn" IS NULL OR "reaplicadaEn" IS NOT NULL) AND NOT "fn_rd_efecto"("tipo", "sujetoId", "datos", true)`)
  if (efectos.ausentes > 0) motivos.push("EFECTO_AUSENTE")
  if (control.conflictoEn) motivos.push("CONFLICTO")
  if (control.estado === "RESTAURACION" && !control.accesosCerradosEn) motivos.push("ACCESOS_SIN_CERRAR")
  if (p.falla) {
    // Sólo cuentan las decisiones anteriores a la falla: las de la propia recuperación no prueban nada.
    const previas = r.decisiones.map((d) => Date.parse(d.decididaEn)).filter((t) => t <= p.falla!.momento.getTime())
    if (Math.max(0, ...previas) < p.falla.momento.getTime() - p.falla.silencioMaximoMs) motivos.push("REGISTRO_SILENCIOSO")
  }
  return motivos.length === 0 ? { abrir: true } : { abrir: false, motivos }
}

/** Último paso de la recuperación. La base vuelve a comprobar por su cuenta lo que puede comprobar sola. */
export async function terminarRestauracion(
  db: PrismaClient, almacen: AlmacenRegistro, p: { entorno: Entorno; falla: { momento: Date; silencioMaximoMs: number } },
): Promise<void> {
  const r = await evaluarApertura(db, almacen, p)
  if (!r.abrir) throw new RecuperacionRechazadaError(r.motivos)
  await db.registroControl.update({ where: { id: 1 }, data: { estado: "NORMAL" } })
}
