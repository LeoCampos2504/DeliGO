import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { DeudaReversionError } from "@/lib/pedido-cancelacion-financiera"
import { cancelarPedidoComprador, MENSAJES_ACCION_COMPRADOR, notificarCancelacionComprador } from "@/lib/pedido-acciones-comprador"

// T7-F19-C3-B (diseño C3 §4.3): el invitado cancela su pedido con el mismo núcleo que la cuenta.
// Sólo la cookie invitada (el permiso se revalida bajo bloqueo dentro del núcleo) y mismo origen.
// 404 uniforme sin acceso · 409 cuando el pedido ya no admite la cancelación, con el mismo mensaje
// que la cuenta. Nunca consulta el interruptor de compras invitadas: con compras OFF los pedidos
// existentes se siguen gestionando (D7).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    let outcome
    try {
      outcome = await cancelarPedidoComprador(id, { tipo: "invitado", req })
    } catch (error) {
      if (error instanceof DeudaReversionError) return invitadoJson({ error: MENSAJES_ACCION_COMPRADOR.deudaCancelacion }, 409)
      throw error
    }
    switch (outcome.resultado) {
      case "no_encontrado": return noDisponible()
      case "no_cancelable": return invitadoJson({ error: MENSAJES_ACCION_COMPRADOR.noCancelable }, 409)
      case "fuera_de_tolerancia": return invitadoJson({ error: MENSAJES_ACCION_COMPRADOR.fueraDeTolerancia(outcome.toleranciaMin) }, 409)
      case "conflicto": return invitadoJson({ error: MENSAJES_ACCION_COMPRADOR.conflictoCancelacion }, 409)
    }
    // Avisos posteriores al commit: sin cuenta de origen; el cuerpo usa el alias del snapshot.
    const pedido = await db.pedido.findUnique({
      where: { id },
      select: { id: true, negocioId: true, clienteNombre: true, metodoEntrega: true, mesaNumero: true },
    })
    if (pedido) await notificarCancelacionComprador(pedido, null)
    return invitadoJson({ ok: true, pedido: { id, estado: "cancelado", canceladoFecha: outcome.canceladoFecha } })
  } catch (error) {
    console.error("Error al cancelar un pedido de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo cancelar el pedido." }, 500)
  }
}
