// T7-F19-C3-A1: piezas comunes de los caminos que deciden sobre evidencia del chat (cleanup, borrado de cuenta, worker,
// retenciones). Toda decisión ocurre con los pedidos bloqueados FOR UPDATE en orden ascendente (mismo orden que
// bumpChatRevisionForPedidos y deleteClientAccountInTransaction) y con el reloj de la base.
import { Prisma } from "@prisma/client"
import type { Tx } from "./actores"
import type { RetencionDestino } from "./destino"

/** Inicio de la transacción en UTC (el mismo instante que usa fn_c3_cubierto). */
export async function ahoraTx(tx: Tx): Promise<Date> {
  const [f] = await tx.$queryRaw<Array<{ ahora: Date }>>(Prisma.sql`SELECT "fn_c3_inicio_tx_utc"() AS "ahora"`)
  return f.ahora
}

/** Bloquea los pedidos FOR UPDATE en orden ascendente y devuelve sus fechas de cierre. */
export async function bloquearPedidos(tx: Tx, pedidoIds: readonly string[]) {
  const ids = [...new Set(pedidoIds)].sort()
  const pedidos = new Map<string, { entregadoFecha: Date | null; canceladoFecha: Date | null }>()
  for (const id of ids) {
    const [p] = await tx.$queryRaw<Array<{ entregadoFecha: Date | null; canceladoFecha: Date | null }>>(Prisma.sql`
      SELECT "entregadoFecha", "canceladoFecha" FROM "pedidos" WHERE "id" = ${id} FOR UPDATE`)
    if (p) pedidos.set(id, p)
  }
  return pedidos
}

/** Retenciones de los pedidos (ya bloqueados) con sus elementos, para decidirDestinoEvidencia. */
export async function cargarRetenciones(tx: Tx, pedidoIds: readonly string[]): Promise<Map<string, RetencionDestino[]>> {
  const mapa = new Map<string, RetencionDestino[]>()
  const ids = [...new Set(pedidoIds)]
  if (ids.length === 0) return mapa
  const filas = await tx.$queryRaw<Array<{ id: string; pedidoId: string; alcance: string; hasta: Date; resueltaEn: Date | null }>>(Prisma.sql`
    SELECT "id", "pedidoId", "alcance", "hasta", "resueltaEn" FROM "retenciones_pedido" WHERE "pedidoId" IN (${Prisma.join(ids)})`)
  if (filas.length === 0) return mapa
  const elementos = await tx.$queryRaw<Array<{ retencionId: string; adjuntoId: string | null; mensajeId: string | null }>>(Prisma.sql`
    SELECT "retencionId", "adjuntoId", "mensajeId" FROM "retenciones_elementos" WHERE "retencionId" IN (${Prisma.join(filas.map((f) => f.id))})`)
  for (const f of filas) {
    const r: RetencionDestino = {
      alcance: f.alcance,
      hasta: f.hasta,
      resueltaEn: f.resueltaEn,
      elementos: elementos.filter((e) => e.retencionId === f.id).map((e) => ({ adjuntoId: e.adjuntoId, mensajeId: e.mensajeId })),
    }
    mapa.set(f.pedidoId, [...(mapa.get(f.pedidoId) ?? []), r])
  }
  return mapa
}

/** chatRevision + 1 de cada pedido afectado, en orden ascendente (los pedidos ya están bloqueados). */
export async function invalidarRevision(tx: Tx, pedidoIds: Iterable<string>): Promise<void> {
  for (const id of [...new Set(pedidoIds)].sort()) {
    await tx.$executeRaw(Prisma.sql`UPDATE "pedidos" SET "chatRevision" = "chatRevision" + 1 WHERE "id" = ${id}`)
  }
}
