import { Prisma } from "@prisma/client"
import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { filtroPedidosComprador, idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { invitadoJson } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { ambitoInvitado, chatNoLeidosPorPedidoInvitado, idsConNovedadInvitado } from "@/lib/novedades-invitado"
import { DETALLE_PEDIDO_INVITADO_SELECT, proyectarDetalleInvitado } from "@/lib/pedido-comprador-proyeccion"
import { sesionDeCredencialInvitado } from "@/lib/sesion-invitado"

// T7-F19-C1: detalle de un pedido del invitado actual. El permiso y los datos se leen en la misma
// consulta; cualquier pedido no legible recibe la misma respuesta. Sólo lectura.
//
// T7-F19-C2: el pedido, sus ítems y su negocio (Prisma los trae en sentencias sucesivas, sin
// `relationJoins`), la marca de novedad y el ámbito se leen en UNA transacción `REPEATABLE READ` de
// sólo lectura: todo sale de la misma instantánea en la que se comprobó el permiso.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    const filtro = await filtroPedidosComprador(req, "invitado")
    if (!filtro) return noDisponible()
    const detalle = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")
      const fila = await tx.pedido.findFirst({ where: { AND: [{ id }, filtro] }, select: DETALLE_PEDIDO_INVITADO_SELECT })
      if (!fila) return null
      const pendientes = await idsConNovedadInvitado(tx, req, filtro, [fila.id])
      const sesion = await sesionDeCredencialInvitado(tx, req)
      // T7-F19-C3-C: mensajes sin leer del chat, en la misma instantánea (sin consulta nueva del cliente).
      const noLeidos = await chatNoLeidosPorPedidoInvitado(tx, filtro, [fila.id])
      return {
        ...proyectarDetalleInvitado(fila), cambioSinRevisar: pendientes.has(fila.id),
        ambito: sesion ? ambitoInvitado(sesion.id) : null, chatNoLeidos: noLeidos.get(fila.id) ?? 0,
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 10000 })
    return detalle ? invitadoJson(detalle) : noDisponible()
  } catch (error) {
    console.error("Error al obtener un pedido de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo obtener el pedido." }, 500)
  }
}
