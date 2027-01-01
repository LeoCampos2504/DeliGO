// T7-F19-C3-A1: worker privado de borrado, plazos de los adjuntos privados, barrido de subidas abandonadas,
// reconciliación de objetos tardíos y purgas (diseño §3.10, §3.11 y §3.13; M80 y M81).
// - Reclamo: transacción corta con el pedido bloqueado FOR UPDATE; se vuelve a evaluar la retención y, si el adjunto
//   quedó cubierto, se revierte eliminando → vinculado y se cancela el job. reclamadoEn es irreversible (M81).
// - Borrado real fuera de transacción con la identidad exacta del job (clave del adjunto, recurso raw privado),
//   confirmado en el proveedor con exists() == false antes de completadoEn. La verificación diferida (24 h, fijada por
//   la base) repite el borrado y la comprobación antes de verificadoEn y borradoVerificadoEn.
// - Fallo: intentos con espera creciente; a los 20, agotadoEn (se cuenta, sin datos).
// - Reconciliación: lista chat-adjuntos/ en el proveedor; un objeto sin adjunto se encola como huérfano (también si
//   reaparece después de un job ya verificado); un objeto que reaparece tras el borrado verificado de su adjunto se
//   vuelve a borrar y se cuenta.
// Las respuestas sólo llevan conteos.
import { Prisma, type PrismaClient } from "@prisma/client"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { descartarEn, encolarBorradoEn } from "./autoridad"
import type { AlmacenAdjuntos } from "./almacen"
import { esClaveAdjunto, PROVEEDOR_PRIVADO, RECURSO_PRIVADO } from "./almacen"
import { decidirDestinoEvidencia, retencionCubre, retencionEnEfecto } from "./destino"
import { ahoraTx, bloquearPedidos, cargarRetenciones, invalidarRevision } from "./evidencia"

export const INTENTOS_MAX = 20
export const LOTE_PLAZOS = 256
export const ABANDONO_ADMITIDO_MIN = 10
export const ABANDONO_PENDIENTE_MIN = 60
export const TARDIO_HORAS = 24

type JobPrivado = {
  id: string
  identifier: string
  adjuntoId: string | null
  pedidoId: string | null
  reclamadoEn: Date | null
  completadoEn: Date | null
}

export type ResultadoWorker = {
  reclamados: number
  revertidosPorRetencion: number
  retenidos: number
  completados: number
  verificados: number
  fallidos: number
  agotados: number
}

async function registrarFallo(jobId: string, cliente: PrismaClient): Promise<boolean> {
  const [f] = await cliente.$queryRaw<Array<{ agotado: boolean }>>(Prisma.sql`
    UPDATE "chat_attachment_deletion_jobs" SET "attempts" = "attempts" + 1, "lastAttemptAt" = "fn_c3_ahora_utc"(),
      "agotadoEn" = CASE WHEN "attempts" + 1 >= ${INTENTOS_MAX} THEN "fn_c3_ahora_utc"() ELSE NULL END
    WHERE "id" = ${jobId} RETURNING ("agotadoEn" IS NOT NULL) AS "agotado"`)
  return Boolean(f?.agotado)
}

/** Reclamo bajo el bloqueo del pedido. "revertido": una retención lo cubre y todavía no estaba reclamado. */
async function reclamar(job: JobPrivado, cliente: PrismaClient): Promise<"reclamado" | "revertido" | "retenido" | "omitido"> {
  return cliente.$transaction(async (tx) => {
    if (job.pedidoId) await bloquearPedidos(tx, [job.pedidoId])
    const [vivo] = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "chat_attachment_deletion_jobs" WHERE "id" = ${job.id} AND "reclamadoEn" IS NULL FOR UPDATE SKIP LOCKED`)
    if (!vivo) return "omitido"
    if (job.adjuntoId && job.pedidoId) {
      const [a] = await tx.$queryRaw<Array<{ estado: string; mensajeId: string | null; mensajeOrigenId: string | null }>>(Prisma.sql`
        SELECT "estado", "mensajeId", "mensajeOrigenId" FROM "adjuntos_chat" WHERE "id" = ${job.adjuntoId} FOR UPDATE`)
      if (a && a.estado !== "eliminando" && a.estado !== "descartado") {
        // Job obsoleto (el adjunto volvió a vinculado o ya terminó por otro camino): sin reclamo; si sigue vinculado se
        // cancela (M81 lo permite fuera de eliminando/descartado).
        if (a.estado === "vinculado") await tx.$executeRaw(Prisma.sql`DELETE FROM "chat_attachment_deletion_jobs" WHERE "id" = ${job.id}`)
        return "omitido"
      }
      if (a?.estado === "eliminando") {
        const ahora = await ahoraTx(tx)
        const retenciones = (await cargarRetenciones(tx, [job.pedidoId])).get(job.pedidoId) ?? []
        const elemento = { adjuntoIds: [job.adjuntoId], mensajeIds: [a.mensajeId, a.mensajeOrigenId].filter((x): x is string => !!x) }
        if (retenciones.some((r) => retencionEnEfecto(r, ahora) && retencionCubre(r, elemento))) {
          // Antes del punto irreversible una retención todavía salva el elemento.
          await tx.$executeRaw(Prisma.sql`UPDATE "adjuntos_chat" SET "estado" = 'vinculado' WHERE "id" = ${job.adjuntoId}`)
          await tx.$executeRaw(Prisma.sql`DELETE FROM "chat_attachment_deletion_jobs" WHERE "id" = ${job.id}`)
          await invalidarRevision(tx, [job.pedidoId])
          return "revertido"
        }
      }
    }
    await tx.$executeRaw(Prisma.sql`UPDATE "chat_attachment_deletion_jobs" SET "reclamadoEn" = "fn_c3_ahora_utc"() WHERE "id" = ${job.id}`)
    return "reclamado"
  })
}

/** Borra y confirma en el proveedor: el objeto ya no existe. */
async function borrarConfirmado(almacen: AlmacenAdjuntos, storageKey: string): Promise<boolean> {
  try {
    await almacen.delete({ storageKey })
    return !(await almacen.exists({ storageKey }))
  } catch {
    return false
  }
}

/**
 * Reclamo, borrado confirmado, completado y verificación diferida de los jobs privados. Con `pedidoId`, sólo los de ese pedido que
 * falten completar y sin esperar el próximo reintento: lo usa la recuperación de una base (T7-F19-C7), con su propia conexión.
 */
export async function procesarBorradosPrivados(almacen: AlmacenAdjuntos, limite = 50, p: { cliente?: PrismaClient; pedidoId?: string } = {}): Promise<ResultadoWorker> {
  const cliente = p.cliente ?? db
  const r: ResultadoWorker = { reclamados: 0, revertidosPorRetencion: 0, retenidos: 0, completados: 0, verificados: 0, fallidos: 0, agotados: 0 }
  const jobs = await cliente.$queryRaw<JobPrivado[]>(Prisma.sql`
    SELECT j."id", j."identifier", j."adjuntoId", a."pedidoId", j."reclamadoEn", j."completadoEn"
    FROM "chat_attachment_deletion_jobs" j LEFT JOIN "adjuntos_chat" a ON a."id" = j."adjuntoId"
    WHERE j."provider" = ${PROVEEDOR_PRIVADO} AND ${p.pedidoId === undefined ? Prisma.sql`j."agotadoEn" IS NULL AND j."verificadoEn" IS NULL
      AND (j."completadoEn" IS NULL OR j."verificarDespuesDe" <= "fn_c3_ahora_utc"())
      AND (j."lastAttemptAt" IS NULL
        OR j."lastAttemptAt" + LEAST(power(2, LEAST(j."attempts", 12)) * INTERVAL '1 minute', INTERVAL '24 hours') <= "fn_c3_ahora_utc"())` : Prisma.sql`a."pedidoId" = ${p.pedidoId} AND j."completadoEn" IS NULL`}
    ORDER BY j."createdAt" ASC, j."id" ASC
    LIMIT ${limite}`)

  for (const job of jobs) {
    if (!job.reclamadoEn) {
      let paso: Awaited<ReturnType<typeof reclamar>>
      try {
        paso = await reclamar(job, cliente)
      } catch (e) {
        // La base rechazó el reclamo (p. ej. una retención entró entre la lectura y el bloqueo): se reintenta luego.
        if (String((e as Error)?.message).includes("DELIGO_C3_EVIDENCIA_RETENIDA")) {
          r.retenidos++
          continue
        }
        // Cualquier otro rechazo: se cuenta y se reintenta con espera; nunca frena el resto del lote.
        r.fallidos++
        if (await registrarFallo(job.id, cliente).catch(() => false)) r.agotados++
        continue
      }
      if (paso === "revertido") r.revertidosPorRetencion++
      if (paso !== "reclamado") continue
      r.reclamados++
    }

    if (!(await borrarConfirmado(almacen, job.identifier))) {
      r.fallidos++
      if (await registrarFallo(job.id, cliente)) r.agotados++
      continue
    }

    if (!job.completadoEn) {
      await cliente.$transaction(async (tx) => {
        await tx.$executeRaw(Prisma.sql`
          UPDATE "chat_attachment_deletion_jobs" SET "completadoEn" = "fn_c3_ahora_utc"() WHERE "id" = ${job.id} AND "completadoEn" IS NULL`)
        if (job.adjuntoId) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "adjuntos_chat" SET "estado" = 'eliminado', "eliminadoEn" = "fn_c3_ahora_utc"()
            WHERE "id" = ${job.adjuntoId} AND "estado" IN ('eliminando', 'descartado')`)
        }
      })
      r.completados++
    } else {
      await cliente.$transaction(async (tx) => {
        await tx.$executeRaw(Prisma.sql`
          UPDATE "chat_attachment_deletion_jobs" SET "verificadoEn" = "fn_c3_ahora_utc"() WHERE "id" = ${job.id} AND "verificadoEn" IS NULL`)
        if (job.adjuntoId) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "adjuntos_chat" SET "borradoVerificadoEn" = "fn_c3_ahora_utc"()
            WHERE "id" = ${job.adjuntoId} AND "borradoVerificadoEn" IS NULL`)
        }
      })
      r.verificados++
    }
  }
  return r
}

/** Plazos de §3.11 para adjuntos privados vinculados: eliminando + job bajo el bloqueo del pedido. */
export async function aplicarPlazosPrivados(limite = LOTE_PLAZOS): Promise<{ evaluados: number; aEliminar: number; conservados: number }> {
  const candidatos = await db.$queryRaw<Array<{ id: string; pedidoId: string }>>(Prisma.sql`
    SELECT a."id", a."pedidoId" FROM "adjuntos_chat" a JOIN "pedidos" p ON p."id" = a."pedidoId"
    WHERE a."estado" = 'vinculado'
      AND (a."vinculadoEn" <= "fn_c3_ahora_utc"() - INTERVAL '30 days'
        OR COALESCE(p."entregadoFecha", p."canceladoFecha") <= "fn_c3_ahora_utc"() - INTERVAL '10 days')
      AND NOT "fn_c3_cubierto"(a."pedidoId", COALESCE(a."mensajeId", a."mensajeOrigenId"), a."id")
    ORDER BY a."vinculadoEn" ASC, a."id" ASC
    LIMIT ${limite}`)
  const porPedido = new Map<string, string[]>()
  for (const c of candidatos) porPedido.set(c.pedidoId, [...(porPedido.get(c.pedidoId) ?? []), c.id])
  let aEliminar = 0
  let conservados = 0
  for (const [pedidoId, ids] of [...porPedido.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await db.$transaction(async (tx) => {
      const pedido = (await bloquearPedidos(tx, [pedidoId])).get(pedidoId)
      if (!pedido) return
      const ahora = await ahoraTx(tx)
      const retenciones = (await cargarRetenciones(tx, [pedidoId])).get(pedidoId) ?? []
      const filas = await tx.$queryRaw<Array<{ id: string; mensajeId: string | null; mensajeOrigenId: string | null; vinculadoEn: Date }>>(Prisma.sql`
        SELECT "id", "mensajeId", "mensajeOrigenId", "vinculadoEn" FROM "adjuntos_chat"
        WHERE "id" IN (${Prisma.join(ids)}) AND "estado" = 'vinculado' ORDER BY "id" FOR UPDATE`)
      let cambio = false
      for (const f of filas) {
        const destino = decidirDestinoEvidencia({
          elemento: { clase: "privado", adjuntoIds: [f.id], mensajeIds: [f.mensajeId, f.mensajeOrigenId].filter((x): x is string => !!x), vinculadoEn: f.vinculadoEn },
          pedido,
          retenciones,
          motivo: "cleanup",
          ahora,
        })
        if (destino.destino !== "eliminar_ahora") {
          conservados++
          continue
        }
        await tx.$executeRaw(Prisma.sql`UPDATE "adjuntos_chat" SET "estado" = 'eliminando' WHERE "id" = ${f.id} AND "estado" = 'vinculado'`)
        await encolarBorradoEn(tx, f.id)
        aEliminar++
        cambio = true
      }
      if (cambio) await invalidarRevision(tx, [pedidoId])
    })
  }
  return { evaluados: candidatos.length, aEliminar, conservados }
}

/** Subidas abandonadas: admitido → rechazado (abandono); pendiente sin lease vigente → descartado + job. */
export async function barrerAbandonados(limite = 200): Promise<{ rechazados: number; descartados: number }> {
  const rechazados = await db.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "estado" = 'rechazado', "motivoRechazo" = 'abandono', "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL
    WHERE "id" IN (
      SELECT "id" FROM "adjuntos_chat"
      WHERE "estado" = 'admitido' AND ("subidaLeaseHasta" IS NULL OR "subidaLeaseHasta" <= "fn_c3_ahora_utc"())
        AND "creadoEn" <= "fn_c3_ahora_utc"() - make_interval(mins => ${ABANDONO_ADMITIDO_MIN}::int)
      ORDER BY "creadoEn" LIMIT ${limite})
      AND "estado" = 'admitido' AND ("subidaLeaseHasta" IS NULL OR "subidaLeaseHasta" <= "fn_c3_ahora_utc"())`)
  const pendientes = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "adjuntos_chat"
    WHERE "estado" = 'pendiente' AND "origen" = 'subida'
      AND ("subidaLeaseHasta" IS NULL OR "subidaLeaseHasta" <= "fn_c3_ahora_utc"())
      AND "creadoEn" <= "fn_c3_ahora_utc"() - make_interval(mins => ${ABANDONO_PENDIENTE_MIN}::int)
    ORDER BY "creadoEn" LIMIT ${limite}`)
  let descartados = 0
  for (const p of pendientes) {
    await db.$transaction(async (tx) => {
      const [f] = await tx.$queryRaw<Array<{ estado: string; vence: Date | null }>>(Prisma.sql`
        SELECT "estado", "subidaLeaseHasta" AS "vence" FROM "adjuntos_chat" WHERE "id" = ${p.id} FOR UPDATE`)
      if (f?.estado !== "pendiente") return
      await descartarEn(tx, p.id, null)
      descartados++
    })
  }
  return { rechazados, descartados }
}

/** Objetos del prefijo privado sin respaldo en la base, también después de jobs ya completados o verificados. */
export async function reconciliarAlmacen(almacen: AlmacenAdjuntos, paginas = 5): Promise<{ listados: number; huerfanosEncolados: number; tardiosBorrados: number }> {
  let cursor: string | undefined
  let listados = 0
  let huerfanosEncolados = 0
  let tardiosBorrados = 0
  const limiteTardio = Date.now() - TARDIO_HORAS * 60 * 60 * 1000
  for (let i = 0; i < paginas; i++) {
    const pagina = await almacen.list({ cursor })
    for (const item of pagina.items) {
      listados++
      if (!esClaveAdjunto(item.storageKey) || !item.createdAt || item.createdAt.getTime() > limiteTardio) continue
      const [a] = await db.$queryRaw<Array<{ estado: string; verificado: boolean }>>(Prisma.sql`
        SELECT a."estado", (j."verificadoEn" IS NOT NULL) AS "verificado"
        FROM "adjuntos_chat" a LEFT JOIN "chat_attachment_deletion_jobs" j ON j."adjuntoId" = a."id"
        WHERE a."storageKey" = ${item.storageKey}`)
      if (a) {
        // Reapareció después del borrado verificado de su adjunto: el reclamo ya fue irreversible, se vuelve a borrar.
        if (a.estado === "eliminado" && a.verificado && (await borrarConfirmado(almacen, item.storageKey))) tardiosBorrados++
        continue
      }
      const encolado = await db.$transaction(async (tx) => {
        await tx.$executeRaw(Prisma.sql`SELECT "fn_c3_bloquear_clave"(${item.storageKey})`)
        const [j] = await tx.$queryRaw<Array<{ id: string; verificado: boolean }>>(Prisma.sql`
          SELECT "id", ("verificadoEn" IS NOT NULL) AS "verificado" FROM "chat_attachment_deletion_jobs"
          WHERE "provider" = ${PROVEEDOR_PRIVADO} AND "resourceType" = ${RECURSO_PRIVADO} AND "identifier" = ${item.storageKey}
          FOR UPDATE`)
        if (j && !j.verificado) return false
        // Un job huérfano ya verificado se cierra (M81 lo permite) y nace uno nuevo para el objeto tardío.
        if (j) await tx.$executeRaw(Prisma.sql`DELETE FROM "chat_attachment_deletion_jobs" WHERE "id" = ${j.id}`)
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "chat_attachment_deletion_jobs" ("id", "provider", "resourceType", "identifier", "attempts", "createdAt")
          VALUES (${randomUUID()}, ${PROVEEDOR_PRIVADO}, ${RECURSO_PRIVADO}, ${item.storageKey}, 0, "fn_c3_ahora_utc"())`)
        return true
      })
      if (encolado) huerfanosEncolados++
    }
    if (!pagina.cursor) break
    cursor = pagina.cursor
  }
  return { listados, huerfanosEncolados, tardiosBorrados }
}

/** Retenciones vencidas sin resolver: se cierran como «vencida» en su propio `hasta` (sin cambiar la cobertura). */
export async function marcarRetencionesVencidas(): Promise<number> {
  return db.$executeRaw(Prisma.sql`
    UPDATE "retenciones_pedido" SET "resueltaEn" = "hasta", "estadoFinal" = 'vencida', "resueltaPor" = 'sistema'
    WHERE "resueltaEn" IS NULL AND "hasta" <= "fn_c3_ahora_utc"()`)
}

/** Purgas: jobs privados verificados hace 30 días, rechazados de más de un día y operaciones fuera de toda cuota. */
export async function purgar(limite = 500): Promise<{ jobs: number; rechazados: number; operaciones: number }> {
  const jobs = await db.$executeRaw(Prisma.sql`
    DELETE FROM "chat_attachment_deletion_jobs" WHERE "id" IN (
      SELECT "id" FROM "chat_attachment_deletion_jobs"
      WHERE "provider" = ${PROVEEDOR_PRIVADO} AND "verificadoEn" <= "fn_c3_ahora_utc"() - INTERVAL '30 days'
      ORDER BY "verificadoEn" LIMIT ${limite})`)
  const operaciones = await db.$executeRaw(Prisma.sql`
    DELETE FROM "operaciones_adjunto_chat" WHERE "id" IN (
      SELECT "id" FROM "operaciones_adjunto_chat" WHERE "creadoEn" <= "fn_c3_ahora_utc"() - INTERVAL '2 days'
      ORDER BY "creadoEn" LIMIT ${limite})`)
  const rechazados = await db.$executeRaw(Prisma.sql`
    DELETE FROM "adjuntos_chat" WHERE "id" IN (
      SELECT "id" FROM "adjuntos_chat" WHERE "estado" = 'rechazado' AND "creadoEn" <= "fn_c3_ahora_utc"() - INTERVAL '1 day'
      ORDER BY "creadoEn" LIMIT ${limite})`)
  return { jobs, rechazados, operaciones }
}

/** Invariante (sólo lectura): ningún vinculado vive más de 31 días sin una retención vigente o en gracia. */
export async function verificarInvariantePlazos(): Promise<number> {
  const [f] = await db.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`
    SELECT count(*) AS "n" FROM "adjuntos_chat" a
    WHERE a."estado" = 'vinculado' AND a."vinculadoEn" < "fn_c3_ahora_utc"() - INTERVAL '31 days'
      AND NOT "fn_c3_cubierto"(a."pedidoId", COALESCE(a."mensajeId", a."mensajeOrigenId"), a."id")`)
  return Number(f.n)
}
