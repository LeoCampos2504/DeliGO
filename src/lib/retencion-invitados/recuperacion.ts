// ============================================
// T7-F19-C7 — Repetir las fases A, B y C al recuperar una base
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §6 y §20.5. Un respaldo trae de vuelta accesos, datos y vínculos que ya se
// habían retirado. La recuperación repite cada fase en su orden histórico, con las mismas escrituras que el ejecutor y con la política
// que se usó entonces, no la del respaldo. Ni el modo ni los plazos cuentan: la decisión ya se había tomado.
import { Prisma, type PrismaClient } from "@prisma/client"
import { AlmacenAdjuntosNoDisponible, obtenerAlmacenAdjuntos, type AlmacenAdjuntos } from "@/lib/adjuntos-chat/almacen"
import { descartarEn, encolarBorradoEn } from "@/lib/adjuntos-chat/autoridad"
import { procesarBorradosPrivados } from "@/lib/adjuntos-chat/borrado"
import { decidirDestinoEvidencia } from "@/lib/adjuntos-chat/destino"
import { ahoraTx, bloquearPedidos, cargarRetenciones, invalidarRevision } from "@/lib/adjuntos-chat/evidencia"
import { queueChatAttachmentDeletionJobs, resolveChatAttachmentDeletionTargets } from "@/lib/chat-attachment-deletion"
import type { Aplicador, Aplicadores, Preparador } from "@/lib/registro-decisiones/restauracion"
import { aplicarFase, type Fase } from "./fases"

const politicaDe = (datos: Record<string, unknown>): boolean => {
  if (typeof datos.enmascararNegocio !== "boolean") throw new Error("DELIGO_C7_POLITICA_DESCONOCIDA")
  return datos.enmascararNegocio
}

const repetir = (fase: Fase): Aplicador => async (tx, { sujetoId: pedidoId, datos }) => {
  await tx.$executeRaw(Prisma.sql`SELECT "fn_c7_candado"(false)`)
  if (!(await bloquearPedidos(tx, [pedidoId])).has(pedidoId)) return "sin_efecto" // se creó después del respaldo
  const invitado = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = ${pedidoId} FOR UPDATE`)
  if (invitado.length === 0) return "sin_efecto"
  await aplicarFase(tx, pedidoId, fase, { enmascararNegocio: fase === "fase_b" && politicaDe(datos) })
  return "aplicada"
}

export const APLICADORES_DE_FASES: Aplicadores = { fase_a: repetir("fase_a"), fase_b: repetir("fase_b"), fase_c: repetir("fase_c") }

/**
 * Antes de repetir una fase B: los archivos del pedido. Cuando se ejecutó ya no quedaba ninguno, pero el respaldo los trae como si
 * existieran. Se vuelven a dar por borrados por el mismo camino de siempre —trabajo durable, borrado y comprobación en el almacén—,
 * que es repetible aunque el objeto ya no esté. Sin almacén configurado, la recuperación se detiene acá.
 */
export function prepararFases(db: PrismaClient, almacen: () => AlmacenAdjuntos = obtenerAlmacenAdjuntos): Preparador {
  return async ({ tipo, sujetoId: pedidoId, datos }) => {
    if (tipo !== "fase_b") return
    const quedan = await descolgarArchivos(db, pedidoId, politicaDe(datos))
    if (quedan === 0) return
    let destino: AlmacenAdjuntos
    try {
      destino = almacen()
    } catch (e) {
      if (e instanceof AlmacenAdjuntosNoDisponible) throw new Error("RECUPERACION_SIN_ALMACEN_DE_ADJUNTOS")
      throw e
    }
    await procesarBorradosPrivados(destino, quedan, { cliente: db, pedidoId })
    if ((await sinTerminar(db, pedidoId)) > 0) throw new Error("RECUPERACION_ADJUNTO_SIN_BORRAR")
  }
}

const sinTerminar = (db: PrismaClient | Prisma.TransactionClient, pedidoId: string) =>
  db.adjuntoChat.count({ where: { pedidoId, estado: { notIn: ["rechazado", "eliminado"] } } })

/** Deja cada archivo del pedido con su trabajo de borrado. Devuelve cuántos adjuntos privados faltan borrar. */
async function descolgarArchivos(db: PrismaClient, pedidoId: string, enmascararNegocio: boolean): Promise<number> {
  return db.$transaction(async (tx) => {
    const pedido = (await bloquearPedidos(tx, [pedidoId])).get(pedidoId)
    if (!pedido) return 0
    const ahora = await ahoraTx(tx)
    const retenciones = (await cargarRetenciones(tx, [pedidoId])).get(pedidoId) ?? []
    const filas = await tx.$queryRaw<Array<{ id: string; estado: string; mensajeId: string | null; mensajeOrigenId: string | null; vinculadoEn: Date | null }>>(Prisma.sql`
      SELECT "id", "estado", "mensajeId", "mensajeOrigenId", "vinculadoEn" FROM "adjuntos_chat"
      WHERE "pedidoId" = ${pedidoId} AND "estado" NOT IN ('rechazado', 'eliminado') ORDER BY "id" FOR UPDATE`)
    for (const f of filas) {
      if (f.estado === "admitido") {
        await tx.$executeRaw(Prisma.sql`
          UPDATE "adjuntos_chat" SET "estado" = 'rechazado', "motivoRechazo" = 'abandono', "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL WHERE "id" = ${f.id}`)
      } else if (f.estado === "pendiente") {
        await descartarEn(tx, f.id, null)
      } else if (f.estado === "vinculado") {
        const { destino } = decidirDestinoEvidencia({
          elemento: { clase: "privado", adjuntoIds: [f.id], mensajeIds: [f.mensajeId, f.mensajeOrigenId].filter((x): x is string => !!x), vinculadoEn: f.vinculadoEn ?? ahora },
          pedido, retenciones, motivo: "fase_b", ahora,
        })
        // La historia dice que la fase se hizo sin ninguna retención en efecto: si acá hay una, algo no coincide y lo mira una persona.
        if (destino !== "eliminar_ahora") throw new Error("RECUPERACION_ADJUNTO_RETENIDO")
        await tx.$executeRaw(Prisma.sql`UPDATE "adjuntos_chat" SET "estado" = 'eliminando' WHERE "id" = ${f.id} AND "estado" = 'vinculado'`)
        await encolarBorradoEn(tx, f.id)
      } else {
        await encolarBorradoEn(tx, f.id) // eliminando o descartado: no hace nada si el trabajo ya está
      }
    }
    // Archivos viejos con dirección pública: el trabajo se encola antes de quitar la dirección, en la misma transacción.
    const heredados = await tx.$queryRaw<Array<{ id: string; pedidoId: string; imagenUrl: string | null; archivoUrl: string | null }>>(Prisma.sql`
      SELECT "id", "pedidoId", "imagenUrl", "archivoUrl" FROM "chat_mensajes" WHERE "pedidoId" = ${pedidoId} AND ("imagenUrl" IS NOT NULL OR "archivoUrl" IS NOT NULL)
        AND ("autorInvitado" OR (${enmascararNegocio}::boolean AND "remitente" <> 'cliente'))`)
    if (heredados.length > 0) {
      await queueChatAttachmentDeletionJobs(tx, heredados.flatMap(resolveChatAttachmentDeletionTargets))
      await tx.$executeRaw(Prisma.sql`
        UPDATE "chat_mensajes" SET "imagenUrl" = NULL, "archivoUrl" = NULL, "archivoNombre" = NULL, "archivoTipo" = NULL
        WHERE "id" IN (${Prisma.join(heredados.map((m) => m.id))})`)
    }
    if (filas.length + heredados.length > 0) await invalidarRevision(tx, [pedidoId])
    return sinTerminar(tx, pedidoId)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 30_000 })
}
