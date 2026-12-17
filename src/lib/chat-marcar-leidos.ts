// T7-F19-C6 etapa 2 (F-C3-17, H-C6-06): marcado de leídos de la cuenta, del negocio y de PyR en el orden global de
// bloqueos — primero la fila del pedido, después los mensajes. Antes estas rutas actualizaban chat_mensajes y recién
// después el pedido (el bump de chatRevision), al revés que el borrado de cuenta, la limpieza y los escritores del
// núcleo: dos transacciones podían quedar esperando una la fila que tenía la otra.
//
// - Sin mensajes por marcar no se abre transacción ni se bloquea nada (la consulta previa no bloquea).
// - El UPDATE repite el filtro `leido = false` bajo el bloqueo: un marcado concurrente no se cuenta dos veces.
// - chatRevision sube una sola vez y sólo si algo cambió (mismo invariante de MODEL_R de P2-T04).
// - El chat invitado (chat-invitado.ts) ya seguía este orden y no cambia.
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"

export async function marcarLeidosConRevision(pedidoId: string, filtro: Prisma.ChatMensajeWhereInput): Promise<number> {
  const where: Prisma.ChatMensajeWhereInput = { ...filtro, pedidoId, leido: false }
  const pendiente = await db.chatMensaje.findFirst({ where, select: { id: true } })
  if (!pendiente) return 0
  return db.$transaction(async (tx) => {
    const [pedido] = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "pedidos" WHERE "id" = ${pedidoId} FOR UPDATE`)
    if (!pedido) return 0
    const { count } = await tx.chatMensaje.updateMany({ where, data: { leido: true } })
    if (count > 0) {
      await tx.pedido.update({ where: { id: pedidoId }, data: { chatRevision: { increment: 1 } } })
    }
    return count
  })
}
