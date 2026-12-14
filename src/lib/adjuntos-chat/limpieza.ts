// T7-F19-C3-A1: cleanup de mensajes del chat con la regla única de destino (diseño §3.11 y §3.13).
// - Heredados (URL públicas): 10 días por mensaje, salvo retención vigente o en gracia (y su extensión posterior).
// - Mensajes de cuentas eliminadas que quedaron retenidos: al terminar la gracia se sobrescribe el texto con la
//   constante, se encolan sus objetos y su adjunto privado pasa a eliminando.
// - Mensajes vacíos: se borran sólo sin adjunto privado (NOT EXISTS, R-01) y sin retención.
// Lotes de 256 con orden determinista; cada lote bloquea sus pedidos FOR UPDATE en orden ascendente y decide bajo
// ese bloqueo. La base (M80) vuelve a rechazar cualquier escritura sobre evidencia retenida.
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  DELETED_CLIENT_CHAT_MESSAGE_TEXT,
  queueChatAttachmentDeletionJobs,
  resolveChatAttachmentDeletionTargets,
} from "@/lib/chat-attachment-deletion"
import { encolarBorradoEn } from "./autoridad"
import { decidirDestinoEvidencia } from "./destino"
import { ahoraTx, bloquearPedidos, cargarRetenciones, invalidarRevision } from "./evidencia"

export const LOTE_LIMPIEZA = 256

type MensajeLimpieza = {
  id: string
  pedidoId: string
  fecha: Date
  imagenUrl: string | null
  archivoUrl: string | null
  adjuntoId: string | null
  adjuntoEstado: string | null
}

const SELECT_MENSAJE = Prisma.sql`
  m."id", m."pedidoId", m."fecha", m."imagenUrl", m."archivoUrl",
  a."id" AS "adjuntoId", a."estado" AS "adjuntoEstado"`
const JOIN_ADJUNTO = Prisma.sql`
  LEFT JOIN "adjuntos_chat" a ON a."mensajeId" = m."id" OR a."mensajeOrigenId" = m."id"`

async function porLotes(
  seleccionar: () => Promise<Array<{ id: string; pedidoId: string }>>,
  procesar: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], ids: string[], pedidoIds: string[]) => Promise<number>,
): Promise<number> {
  const candidatos = await seleccionar()
  if (candidatos.length === 0) return 0
  return db.$transaction(async (tx) => {
    const pedidoIds = [...new Set(candidatos.map((c) => c.pedidoId))]
    await bloquearPedidos(tx, pedidoIds)
    return procesar(tx, candidatos.map((c) => c.id), pedidoIds)
  })
}

/** Heredados con URL pública vencidos (10 días): job durable antes de limpiar los punteros, salvo retención. */
export async function limpiarHeredadosVencidos(): Promise<{ mensajes: number; objetosEncolados: number }> {
  let objetosEncolados = 0
  const mensajes = await porLotes(
    () =>
      db.$queryRaw(Prisma.sql`
        SELECT m."id", m."pedidoId" FROM "chat_mensajes" m
        WHERE (m."imagenUrl" IS NOT NULL OR m."archivoUrl" IS NOT NULL)
          AND m."fecha" < "fn_c3_ahora_utc"() - INTERVAL '10 days'
          AND NOT "fn_c3_cubierto"(m."pedidoId", m."id", NULL)
        ORDER BY m."id" LIMIT ${LOTE_LIMPIEZA}`),
    async (tx, ids, pedidoIds) => {
      const ahora = await ahoraTx(tx)
      const retenciones = await cargarRetenciones(tx, pedidoIds)
      const filas = await tx.$queryRaw<MensajeLimpieza[]>(Prisma.sql`
        SELECT ${SELECT_MENSAJE} FROM "chat_mensajes" m ${JOIN_ADJUNTO}
        WHERE m."id" IN (${Prisma.join(ids)}) AND (m."imagenUrl" IS NOT NULL OR m."archivoUrl" IS NOT NULL)
        ORDER BY m."id"`)
      const aLimpiar = filas.filter((m) => {
        // Un heredado con migración a privado en curso queda protegido por su retención; si terminó, lo descarta
        // descartarHeredadosSinRetencion y el mensaje vuelve a esta regla en el próximo ciclo.
        if (m.adjuntoEstado === "pendiente") return false
        const destino = decidirDestinoEvidencia({
          elemento: { clase: "heredado", adjuntoIds: m.adjuntoId ? [m.adjuntoId] : [], mensajeIds: [m.id], fechaMensaje: m.fecha },
          pedido: { entregadoFecha: null, canceladoFecha: null },
          retenciones: retenciones.get(m.pedidoId) ?? [],
          motivo: "cleanup",
          ahora,
        })
        return destino.destino === "eliminar_ahora"
      })
      if (aLimpiar.length === 0) return 0
      const targets = aLimpiar.flatMap(resolveChatAttachmentDeletionTargets)
      objetosEncolados += targets.length
      await queueChatAttachmentDeletionJobs(tx, targets)
      await tx.$executeRaw(Prisma.sql`
        UPDATE "chat_mensajes" SET "imagenUrl" = NULL, "archivoUrl" = NULL, "archivoNombre" = NULL, "archivoTipo" = NULL
        WHERE "id" IN (${Prisma.join(aLimpiar.map((m) => m.id))})`)
      await invalidarRevision(tx, aLimpiar.map((m) => m.pedidoId))
      return aLimpiar.length
    },
  )
  return { mensajes, objetosEncolados }
}

/**
 * T7-F19-C3-C: nunca toma un mensaje invitado sin enmascarar (autorInvitado sin enmascaradoEn): es visible, no de una
 * cuenta eliminada (misma regla que la lectura, §5.2).
 * Mensajes de cuentas Cliente eliminadas (remitente cliente sin clienteId) que conservaron contenido por una retención
 * (o por haberse eliminado antes de 19-B0.2D1): sin retención en efecto, texto constante, objetos encolados y adjunto
 * privado a eliminando. Para la lectura ya estaban enmascarados: no cambia lo que ve ninguna audiencia.
 */
export async function finalizarMensajesDeCuentasEliminadas(): Promise<{ mensajes: number; adjuntos: number }> {
  let adjuntos = 0
  const mensajes = await porLotes(
    () =>
      db.$queryRaw(Prisma.sql`
        SELECT m."id", m."pedidoId" FROM "chat_mensajes" m
        WHERE m."remitente" = 'cliente' AND m."clienteId" IS NULL
          AND (m."enmascaradoEn" IS NOT NULL OR NOT m."autorInvitado")
          AND (m."texto" <> ${DELETED_CLIENT_CHAT_MESSAGE_TEXT} OR m."imagenUrl" IS NOT NULL OR m."archivoUrl" IS NOT NULL
            OR EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."mensajeId" = m."id" AND a."estado" = 'vinculado'))
          AND NOT "fn_c3_cubierto"(m."pedidoId", m."id", NULL)
          AND NOT EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."mensajeOrigenId" = m."id" AND a."estado" = 'pendiente')
        ORDER BY m."id" LIMIT ${LOTE_LIMPIEZA}`),
    async (tx, ids, pedidoIds) => {
      const ahora = await ahoraTx(tx)
      const retenciones = await cargarRetenciones(tx, pedidoIds)
      const filas = await tx.$queryRaw<MensajeLimpieza[]>(Prisma.sql`
        SELECT ${SELECT_MENSAJE} FROM "chat_mensajes" m ${JOIN_ADJUNTO}
        WHERE m."id" IN (${Prisma.join(ids)}) AND m."remitente" = 'cliente' AND m."clienteId" IS NULL
          AND (m."enmascaradoEn" IS NOT NULL OR NOT m."autorInvitado")
        ORDER BY m."id" FOR UPDATE OF m`)
      const aFinalizar = filas.filter(
        (m) =>
          m.adjuntoEstado !== "pendiente" &&
          decidirDestinoEvidencia({
            elemento: { clase: "mensaje_retenido", adjuntoIds: m.adjuntoId ? [m.adjuntoId] : [], mensajeIds: [m.id] },
            pedido: { entregadoFecha: null, canceladoFecha: null },
            retenciones: retenciones.get(m.pedidoId) ?? [],
            motivo: "cuenta",
            ahora,
          }).destino === "eliminar_ahora",
      )
      if (aFinalizar.length === 0) return 0
      await queueChatAttachmentDeletionJobs(tx, aFinalizar.flatMap(resolveChatAttachmentDeletionTargets))
      for (const m of aFinalizar) {
        if (m.adjuntoId && m.adjuntoEstado === "vinculado") {
          await tx.$executeRaw(Prisma.sql`UPDATE "adjuntos_chat" SET "estado" = 'eliminando' WHERE "id" = ${m.adjuntoId} AND "estado" = 'vinculado'`)
          await encolarBorradoEn(tx, m.adjuntoId)
          adjuntos++
        }
      }
      await tx.$executeRaw(Prisma.sql`
        UPDATE "chat_mensajes" SET "texto" = ${DELETED_CLIENT_CHAT_MESSAGE_TEXT}, "imagenUrl" = NULL, "archivoUrl" = NULL,
          "archivoNombre" = NULL, "archivoTipo" = NULL
        WHERE "id" IN (${Prisma.join(aFinalizar.map((m) => m.id))})`)
      await invalidarRevision(tx, aFinalizar.map((m) => m.pedidoId))
      return aFinalizar.length
    },
  )
  return { mensajes, adjuntos }
}

/** Paso 4 del cleanup: mensajes vacíos viejos sin adjunto privado (NOT EXISTS) y sin retención, por lotes. */
export async function borrarMensajesVacios(): Promise<number> {
  return porLotes(
    () =>
      db.$queryRaw(Prisma.sql`
        SELECT m."id", m."pedidoId" FROM "chat_mensajes" m
        WHERE m."fecha" < "fn_c3_ahora_utc"() - INTERVAL '10 days' AND m."texto" = ''
          AND m."imagenUrl" IS NULL AND m."archivoUrl" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."mensajeId" = m."id" OR a."mensajeOrigenId" = m."id")
          AND NOT EXISTS (SELECT 1 FROM "retenciones_elementos" e WHERE e."mensajeId" = m."id")
          AND NOT "fn_c3_cubierto"(m."pedidoId", m."id", NULL)
        ORDER BY m."id" LIMIT ${LOTE_LIMPIEZA}`),
    async (tx, ids) => {
      const borrados = await tx.$queryRaw<Array<{ pedidoId: string }>>(Prisma.sql`
        DELETE FROM "chat_mensajes" m
        WHERE m."id" IN (${Prisma.join(ids)}) AND m."texto" = '' AND m."imagenUrl" IS NULL AND m."archivoUrl" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."mensajeId" = m."id" OR a."mensajeOrigenId" = m."id")
          AND NOT EXISTS (SELECT 1 FROM "retenciones_elementos" e WHERE e."mensajeId" = m."id")
          AND NOT "fn_c3_cubierto"(m."pedidoId", m."id", NULL)
        RETURNING m."pedidoId"`)
      await invalidarRevision(tx, borrados.map((b) => b.pedidoId))
      return borrados.length
    },
  )
}
