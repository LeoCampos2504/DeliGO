// T7-F19-C3-A1: retención por reclamos y acceso auditado de SuperAdmin (diseño §3.11, §3.12 y §3.13).
// - Crear, renovar y resolver bloquean el pedido FOR UPDATE (los triggers de M80 también) y deciden bajo ese bloqueo.
// - Al crear: revierte eliminando → vinculado y cancela el job de lo que pasa a estar cubierto si todavía no fue
//   reclamado; informa (y audita) lo que ya no se puede salvar porque el borrado fue reclamado; crea el paso 1 de la
//   migración durable de los heredados cubiertos.
// - La retención impide el borrado y nunca concede acceso: sólo SuperAdmin ve evidencias por estas funciones, con un
//   motivo de acceso, mientras la retención está vigente o en gracia, y cada lista o descarga queda en AuditLog sin
//   contenido.
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { cabecerasDescargaAdjunto, resolveAdjuntoBytes, sanitizeDownloadName, type AdjuntoBytes } from "@/lib/chat-adjunto-stream"
import { validateChatImageUrl, validateChatPdfUrl } from "@/lib/resource-url"
import type { Tx } from "./actores"
import { claveAdjunto, obtenerAlmacenAdjuntos } from "./almacen"
import { finRetencion, GRACIA_RETENCION_DIAS, RETENCION_MAX_DIAS, retencionCubre, retencionEnEfecto, type RetencionDestino } from "./destino"
import { ahoraTx, bloquearPedidos, cargarRetenciones, invalidarRevision } from "./evidencia"
import { PREFIJO_ADJUNTO_HEREDADO } from "./proyeccion"
import { conAnuncio } from "@/lib/registro-decisiones/operacion"
import { usarIntencion } from "@/lib/registro-decisiones/registro"

export const MOTIVOS_RETENCION = ["reclamo", "contracargo", "requerimiento_legal", "seguridad"] as const
export type MotivoRetencion = (typeof MOTIVOS_RETENCION)[number]

async function auditar(tx: Tx | typeof db, p: { adminId: string; accion: string; pedidoId: string; detalle: Record<string, unknown> }) {
  await tx.auditLog.create({
    data: { userId: p.adminId, userType: "superadmin", accion: p.accion, recurso: "pedido", recursoId: p.pedidoId, detalle: JSON.stringify(p.detalle) },
  })
}

/** Efectos de una retención nueva sobre lo que pasa a cubrir (pedido ya bloqueado, retención ya insertada). */
async function aplicarCobertura(tx: Tx, pedidoId: string) {
  // Reversión antes del punto irreversible: eliminando sin reclamo y cubierto → vinculado, job cancelado.
  const revertibles = await tx.$queryRaw<Array<{ id: string; jobId: string }>>(Prisma.sql`
    SELECT a."id", j."id" AS "jobId" FROM "adjuntos_chat" a JOIN "chat_attachment_deletion_jobs" j ON j."adjuntoId" = a."id"
    WHERE a."pedidoId" = ${pedidoId} AND a."estado" = 'eliminando' AND j."reclamadoEn" IS NULL
      AND "fn_c3_cubierto"(a."pedidoId", a."mensajeId", a."id")
    ORDER BY a."id" FOR UPDATE OF a, j`)
  for (const r of revertibles) {
    await tx.$executeRaw(Prisma.sql`UPDATE "adjuntos_chat" SET "estado" = 'vinculado' WHERE "id" = ${r.id}`)
    await tx.$executeRaw(Prisma.sql`DELETE FROM "chat_attachment_deletion_jobs" WHERE "id" = ${r.jobId}`)
  }
  // Lo que ya no se puede salvar (borrado reclamado) se informa: nunca se pierde una evidencia en silencio.
  const [perdidos] = await tx.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`
    SELECT count(*) AS "n" FROM "adjuntos_chat" a JOIN "chat_attachment_deletion_jobs" j ON j."adjuntoId" = a."id"
    WHERE a."pedidoId" = ${pedidoId} AND a."estado" IN ('eliminando', 'eliminado') AND j."reclamadoEn" IS NOT NULL
      AND "fn_c3_cubierto"(a."pedidoId", COALESCE(a."mensajeId", a."mensajeOrigenId"), a."id")`)
  // Paso 1 de la migración durable: heredados cubiertos con una sola URL (imagen o PDF) y sin fila todavía.
  const heredados = await tx.$queryRaw<Array<{ id: string; tipo: string }>>(Prisma.sql`
    SELECT m."id", CASE WHEN m."archivoUrl" IS NOT NULL THEN 'pdf' ELSE 'imagen' END AS "tipo"
    FROM "chat_mensajes" m
    WHERE m."pedidoId" = ${pedidoId}
      AND ((m."imagenUrl" IS NOT NULL AND m."archivoUrl" IS NULL)
        OR (m."archivoUrl" IS NOT NULL AND m."imagenUrl" IS NULL AND m."archivoTipo" = 'application/pdf'))
      AND NOT EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."mensajeOrigenId" = m."id" OR a."mensajeId" = m."id")
      AND "fn_c3_cubierto"(m."pedidoId", m."id", NULL)
    ORDER BY m."id"`)
  for (const h of heredados) {
    const id = randomUUID()
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "adjuntos_chat" ("id", "pedidoId", "origen", "autorTipo", "autorRef", "mensajeOrigenId", "idempotencyKey",
        "tipo", "storageKey", "bytesReservados", "estado", "subidaLeaseVersion", "creadoEn")
      VALUES (${id}, ${pedidoId}, 'heredado', 'heredado', ${h.id}, ${h.id}, ${randomUUID()}::uuid, ${h.tipo},
        ${claveAdjunto(id)}, 0, 'pendiente', 0, "fn_c3_ahora_utc"())`)
  }
  if (revertibles.length > 0) await invalidarRevision(tx, [pedidoId])
  return { revertidos: revertibles.length, perdidos: Number(perdidos.n), heredados: heredados.length }
}

export type ResultadoRetencion =
  | { ok: true; retencionId: string; hasta: Date; revertidos: number; perdidos: number; heredados: number }
  | { ok: false; codigo: "PEDIDO_NO_ENCONTRADO" | "ELEMENTO_INVALIDO" | "RETENCION_NO_VIGENTE" | "RETENCION_NO_ENCONTRADA" }

export async function crearRetencion(p: {
  pedidoId: string
  motivo: MotivoRetencion
  alcance: "pedido" | "seleccion"
  dias: number
  adjuntoIds?: string[]
  mensajeIds?: string[]
  adminId: string
}): Promise<ResultadoRetencion> {
  const adjuntoIds = [...new Set(p.adjuntoIds ?? [])]
  const mensajeIds = [...new Set(p.mensajeIds ?? [])]
  if (p.dias < 1 || p.dias > RETENCION_MAX_DIAS || !Number.isInteger(p.dias)) return { ok: false, codigo: "ELEMENTO_INVALIDO" }
  if (p.alcance === "seleccion" && adjuntoIds.length + mensajeIds.length === 0) return { ok: false, codigo: "ELEMENTO_INVALIDO" }
  if (p.alcance === "pedido" && adjuntoIds.length + mensajeIds.length > 0) return { ok: false, codigo: "ELEMENTO_INVALIDO" }
  return conAnuncio(db, "retencion_creada", p.pedidoId, (intencion) => db.$transaction(async (tx) => {
    if (intencion) await usarIntencion(tx, intencion)
    if (!(await bloquearPedidos(tx, [p.pedidoId])).has(p.pedidoId)) return { ok: false, codigo: "PEDIDO_NO_ENCONTRADO" } as const
    const [validos] = await tx.$queryRaw<Array<{ a: bigint; m: bigint }>>(Prisma.sql`
      SELECT
        (SELECT count(*) FROM "adjuntos_chat" WHERE "pedidoId" = ${p.pedidoId} AND "id" = ANY(${adjuntoIds}::text[])) AS "a",
        (SELECT count(*) FROM "chat_mensajes" WHERE "pedidoId" = ${p.pedidoId} AND "id" = ANY(${mensajeIds}::text[])) AS "m"`)
    if (Number(validos.a) !== adjuntoIds.length || Number(validos.m) !== mensajeIds.length) return { ok: false, codigo: "ELEMENTO_INVALIDO" } as const
    const id = randomUUID()
    const [r] = await tx.$queryRaw<Array<{ hasta: Date }>>(Prisma.sql`
      WITH t AS (SELECT "fn_c3_ahora_utc"() AS "n")
      INSERT INTO "retenciones_pedido" ("id", "pedidoId", "motivo", "alcance", "desde", "hasta", "creadaPor")
      SELECT ${id}, ${p.pedidoId}, ${p.motivo}, ${p.alcance}, t."n", t."n" + make_interval(days => ${p.dias}::int), ${p.adminId} FROM t
      RETURNING "hasta"`)
    for (const adjuntoId of adjuntoIds) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "adjuntoId") VALUES (${randomUUID()}, ${id}, ${p.pedidoId}, ${adjuntoId})`)
    }
    for (const mensajeId of mensajeIds) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "mensajeId") VALUES (${randomUUID()}, ${id}, ${p.pedidoId}, ${mensajeId})`)
    }
    const efectos = await aplicarCobertura(tx, p.pedidoId)
    await auditar(tx, {
      adminId: p.adminId,
      accion: "retencion.creada",
      pedidoId: p.pedidoId,
      detalle: { retencionId: id, motivo: p.motivo, alcance: p.alcance, hasta: r.hasta.toISOString(), elementos: adjuntoIds.length + mensajeIds.length, ...efectos },
    })
    return { ok: true, retencionId: id, hasta: r.hasta, ...efectos } as const
  }))
}

/** Renovación: la vigente queda «renovada» y nace otra con los mismos elementos y hasta 90 días más. */
export async function renovarRetencion(p: { retencionId: string; dias: number; adminId: string }): Promise<ResultadoRetencion> {
  if (p.dias < 1 || p.dias > RETENCION_MAX_DIAS || !Number.isInteger(p.dias)) return { ok: false, codigo: "ELEMENTO_INVALIDO" }
  const previa = await db.retencionPedido.findUnique({ where: { id: p.retencionId }, select: { pedidoId: true } })
  if (!previa) return { ok: false, codigo: "RETENCION_NO_ENCONTRADA" }
  return conAnuncio(db, "retencion_creada", previa.pedidoId, (intencion) => db.$transaction(async (tx) => {
    if (intencion) await usarIntencion(tx, intencion)
    await bloquearPedidos(tx, [previa.pedidoId])
    const [r] = await tx.$queryRaw<Array<{ motivo: string; alcance: string; vigente: boolean }>>(Prisma.sql`
      SELECT "motivo", "alcance", ("resueltaEn" IS NULL AND "hasta" > "fn_c3_ahora_utc"()) AS "vigente"
      FROM "retenciones_pedido" WHERE "id" = ${p.retencionId} FOR UPDATE`)
    if (!r?.vigente) return { ok: false, codigo: "RETENCION_NO_VIGENTE" } as const
    const id = randomUUID()
    const [nueva] = await tx.$queryRaw<Array<{ hasta: Date }>>(Prisma.sql`
      WITH t AS (SELECT "fn_c3_ahora_utc"() AS "n")
      INSERT INTO "retenciones_pedido" ("id", "pedidoId", "motivo", "alcance", "desde", "hasta", "creadaPor")
      SELECT ${id}, ${previa.pedidoId}, ${r.motivo}, ${r.alcance}, t."n", t."n" + make_interval(days => ${p.dias}::int), ${p.adminId} FROM t
      RETURNING "hasta"`)
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "adjuntoId", "mensajeId")
      SELECT gen_random_uuid()::text, ${id}, "pedidoId", "adjuntoId", "mensajeId" FROM "retenciones_elementos" WHERE "retencionId" = ${p.retencionId}`)
    await tx.$executeRaw(Prisma.sql`
      UPDATE "retenciones_pedido" SET "resueltaEn" = "fn_c3_ahora_utc"(), "estadoFinal" = 'renovada', "resueltaPor" = ${p.adminId}
      WHERE "id" = ${p.retencionId}`)
    const efectos = await aplicarCobertura(tx, previa.pedidoId)
    await auditar(tx, {
      adminId: p.adminId,
      accion: "retencion.renovada",
      pedidoId: previa.pedidoId,
      detalle: { retencionId: id, anterior: p.retencionId, hasta: nueva.hasta.toISOString(), ...efectos },
    })
    return { ok: true, retencionId: id, hasta: nueva.hasta, ...efectos } as const
  }))
}

/** Resolución: registra resueltaEn; el borrado queda para el cleanup cuando termine la gracia. */
export async function resolverRetencion(p: { retencionId: string; adminId: string }): Promise<{ ok: true; graciaHasta: Date } | { ok: false; codigo: "RETENCION_NO_ENCONTRADA" | "RETENCION_NO_VIGENTE" }> {
  const previa = await db.retencionPedido.findUnique({ where: { id: p.retencionId }, select: { pedidoId: true } })
  if (!previa) return { ok: false, codigo: "RETENCION_NO_ENCONTRADA" }
  return db.$transaction(async (tx) => {
    await bloquearPedidos(tx, [previa.pedidoId])
    const [r] = await tx.$queryRaw<Array<{ resueltaEn: Date | null; hasta: Date }>>(Prisma.sql`
      UPDATE "retenciones_pedido" SET "resueltaEn" = "fn_c3_ahora_utc"(), "estadoFinal" = 'resuelta', "resueltaPor" = ${p.adminId}
      WHERE "id" = ${p.retencionId} AND "resueltaEn" IS NULL AND "hasta" > "fn_c3_ahora_utc"()
      RETURNING "resueltaEn", "hasta"`)
    if (!r) return { ok: false, codigo: "RETENCION_NO_VIGENTE" } as const
    const graciaHasta = new Date(finRetencion(r).getTime() + GRACIA_RETENCION_DIAS * 86_400_000)
    await auditar(tx, { adminId: p.adminId, accion: "retencion.resuelta", pedidoId: previa.pedidoId, detalle: { retencionId: p.retencionId, graciaHasta: graciaHasta.toISOString() } })
    return { ok: true, graciaHasta } as const
  })
}

// --------------------------------------------------------------------------------------------------------------------
// Acceso auditado de SuperAdmin
// --------------------------------------------------------------------------------------------------------------------

export type EvidenciaListada = {
  mensajeId: string
  remitente: string
  texto: string
  fecha: string
  adjunto: { id: string; tipo: string; nombre: string; estado: string; disponible: boolean } | null
}

type RetencionCargada = { pedidoId: string; retencion: RetencionDestino }

async function retencionEnEfectoPorId(retencionId: string): Promise<RetencionCargada | null> {
  return db.$transaction(async (tx) => {
    const [r] = await tx.$queryRaw<Array<{ pedidoId: string }>>(Prisma.sql`SELECT "pedidoId" FROM "retenciones_pedido" WHERE "id" = ${retencionId}`)
    if (!r) return null
    const ahora = await ahoraTx(tx)
    const todas = await tx.$queryRaw<Array<{ alcance: string; hasta: Date; resueltaEn: Date | null }>>(Prisma.sql`
      SELECT "alcance", "hasta", "resueltaEn" FROM "retenciones_pedido" WHERE "id" = ${retencionId}`)
    const elementos = await tx.$queryRaw<Array<{ adjuntoId: string | null; mensajeId: string | null }>>(Prisma.sql`
      SELECT "adjuntoId", "mensajeId" FROM "retenciones_elementos" WHERE "retencionId" = ${retencionId}`)
    const retencion: RetencionDestino = { ...todas[0], elementos }
    // Al vencer la gracia: 404 aunque el borrado todavía no se haya ejecutado.
    return retencionEnEfecto(retencion, ahora) ? { pedidoId: r.pedidoId, retencion } : null
  })
}

type MensajeEvidencia = {
  id: string
  remitente: string
  texto: string
  fecha: Date
  imagenUrl: string | null
  archivoUrl: string | null
  archivoTipo: string | null
  archivoNombre: string | null
  adjuntoId: string | null
  adjuntoTipo: string | null
  adjuntoEstado: string | null
  adjuntoNombre: string | null
}

async function mensajesCubiertos(c: RetencionCargada): Promise<MensajeEvidencia[]> {
  const filas = await db.$queryRaw<MensajeEvidencia[]>(Prisma.sql`
    SELECT m."id", m."remitente", m."texto", m."fecha", m."imagenUrl", m."archivoUrl", m."archivoTipo", m."archivoNombre",
      a."id" AS "adjuntoId", a."tipo" AS "adjuntoTipo", a."estado" AS "adjuntoEstado", a."nombrePresentacion" AS "adjuntoNombre"
    FROM "chat_mensajes" m
    LEFT JOIN "adjuntos_chat" a ON a."id" = (
      SELECT x."id" FROM "adjuntos_chat" x WHERE x."mensajeId" = m."id" OR x."mensajeOrigenId" = m."id" ORDER BY x."creadoEn" DESC LIMIT 1)
    WHERE m."pedidoId" = ${c.pedidoId}
    ORDER BY m."fecha" ASC, m."id" ASC`)
  return filas.filter((m) =>
    retencionCubre(c.retencion, { adjuntoIds: m.adjuntoId ? [m.adjuntoId] : [], mensajeIds: [m.id] }),
  )
}

function idEvidencia(m: MensajeEvidencia): string | null {
  if (m.adjuntoId && (m.adjuntoEstado === "vinculado" || m.adjuntoEstado === "eliminando")) return m.adjuntoId
  if (m.imagenUrl || (m.archivoUrl && m.archivoTipo === "application/pdf")) return `${PREFIJO_ADJUNTO_HEREDADO}${m.id}`
  return null
}

/** Lista las evidencias cubiertas (con el texto original, también de cuentas eliminadas). Auditada. */
export async function listarEvidencias(p: { retencionId: string; adminId: string; motivoAcceso: string }): Promise<EvidenciaListada[] | null> {
  const c = await retencionEnEfectoPorId(p.retencionId)
  if (!c) return null
  const mensajes = await mensajesCubiertos(c)
  await auditar(db, { adminId: p.adminId, accion: "retencion.evidencias_listadas", pedidoId: c.pedidoId, detalle: { retencionId: p.retencionId, motivo: p.motivoAcceso, elementos: mensajes.length } })
  return mensajes.map((m) => {
    const id = idEvidencia(m)
    const esPdf = m.adjuntoTipo ? m.adjuntoTipo === "pdf" : Boolean(m.archivoUrl)
    return {
      mensajeId: m.id,
      remitente: m.remitente,
      texto: m.texto,
      fecha: m.fecha.toISOString(),
      adjunto: id
        ? { id, tipo: esPdf ? "pdf" : "imagen", nombre: m.adjuntoNombre || (esPdf ? "Comprobante" : "Imagen"), estado: m.adjuntoEstado ?? "heredado", disponible: true }
        : m.adjuntoId
          ? { id: m.adjuntoId, tipo: m.adjuntoTipo ?? "archivo", nombre: m.adjuntoNombre || "Adjunto", estado: m.adjuntoEstado ?? "", disponible: false }
          : null,
    }
  })
}

/** Descarga una evidencia cubierta: siempre attachment, integridad verificada. Auditada. */
export async function descargarEvidencia(p: { retencionId: string; elementoId: string; adminId: string; motivoAcceso: string }): Promise<{ ok: true; adjunto: AdjuntoBytes } | { ok: false; motivo: "no_encontrado" | "no_disponible" }> {
  const c = await retencionEnEfectoPorId(p.retencionId)
  if (!c) return { ok: false, motivo: "no_encontrado" }
  const m = (await mensajesCubiertos(c)).find((x) => idEvidencia(x) === p.elementoId)
  if (!m) return { ok: false, motivo: "no_encontrado" }
  await auditar(db, { adminId: p.adminId, accion: "retencion.evidencia_descargada", pedidoId: c.pedidoId, detalle: { retencionId: p.retencionId, elementoId: p.elementoId, motivo: p.motivoAcceso } })

  if (!p.elementoId.startsWith(PREFIJO_ADJUNTO_HEREDADO)) {
    const a = await db.adjuntoChat.findUnique({ where: { id: p.elementoId }, select: { storageKey: true, sha256: true, bytes: true, mimeType: true, tipo: true, nombrePresentacion: true } })
    if (!a?.storageKey || !a.sha256 || !a.bytes || !a.mimeType) return { ok: false, motivo: "no_disponible" }
    try {
      const bytes = await obtenerAlmacenAdjuntos().get({ storageKey: a.storageKey, sha256: a.sha256.trim(), maxBytes: a.bytes })
      const extension = a.mimeType === "application/pdf" ? "pdf" : a.mimeType === "image/png" ? "png" : a.mimeType === "image/webp" ? "webp" : "jpg"
      return {
        ok: true,
        adjunto: {
          bytes,
          headers: cabecerasDescargaAdjunto({ contentType: a.mimeType, disposition: "attachment", filename: sanitizeDownloadName(a.nombrePresentacion || "evidencia", extension) }),
        },
      }
    } catch {
      return { ok: false, motivo: "no_disponible" }
    }
  }
  const esPdf = !m.imagenUrl
  const url = esPdf ? m.archivoUrl : m.imagenUrl
  const valida = url ? (esPdf ? validateChatPdfUrl(url, c.pedidoId) : validateChatImageUrl(url, c.pedidoId)) : null
  if (!valida?.ok) return { ok: false, motivo: "no_disponible" }
  const obtenido = await resolveAdjuntoBytes({ url: valida.value, kind: esPdf ? "pdf" : "imagen", nombreDescarga: "evidencia" }).catch(() => null)
  return obtenido ? { ok: true, adjunto: obtenido } : { ok: false, motivo: "no_disponible" }
}
