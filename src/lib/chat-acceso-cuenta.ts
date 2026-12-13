import { db } from "@/lib/db"

// ============================================
// Acceso al chat cliente↔negocio de un pedido para las cuentas (Cliente y dueño)
// ============================================
// Extraído sin cambios de src/app/api/chat/mensajes/[pedidoId]/route.ts (T7-F19-C3-A0) para que la ruta de mensajes
// y la de descarga de adjuntos compartan exactamente la misma regla: Cliente por clienteId, dueño por negocioId,
// nunca pedidos de mesa ni otros tipos de usuario. Devuelve la misma lectura del pedido, cuyo chatRevision usa el GET
// (P2-T04 MODEL_R).

export type ChatAccessPedido = {
  id: string
  clienteId: string | null
  negocioId: string
  estado: string
  metodoEntrega: string
  chatRevision: number
}

export async function verifyChatAccess(
  userId: string,
  userType: string,
  pedidoId: string
): Promise<{ access: boolean; reason?: string; pedido: ChatAccessPedido | null }> {
  if (userType !== "cliente" && userType !== "negocio") {
    return { access: false, reason: "Sin acceso a este chat", pedido: null }
  }

  const pedido = await db.pedido.findUnique({
    where: { id: pedidoId },
    select: {
      id: true,
      clienteId: true,
      negocioId: true,
      estado: true,
      metodoEntrega: true,
      chatRevision: true,
    },
  })

  if (!pedido) return { access: false, reason: "Pedido no encontrado", pedido: null }

  // Mesa orders (invitados) don't have chat
  if (pedido.metodoEntrega === "mesa") {
    return { access: false, reason: "Los pedidos de mesa no tienen chat", pedido: null }
  }

  if (userType === "cliente") {
    return { access: pedido.clienteId === userId, pedido }
  } else if (userType === "negocio") {
    return { access: pedido.negocioId === userId, pedido }
  }

  return { access: false, pedido: null }
}
