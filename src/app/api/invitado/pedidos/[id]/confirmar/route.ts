import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { dispatchSuperadminPush } from "@/lib/superadmin-push-dispatch"
import {
  confirmarRecepcionPedidoComprador, DebtLimitExceededError, MENSAJES_ACCION_COMPRADOR, notificarConfirmacionComprador,
} from "@/lib/pedido-acciones-comprador"

// T7-F19-C3-B (diseño C3 §4.3): el invitado confirma la recepción con el mismo núcleo que la cuenta
// (CAS idempotente, deuda una sola vez, reintento acotado de F-C3-01). Sólo la cookie invitada (el
// permiso se revalida bajo bloqueo) y mismo origen. 404 uniforme sin acceso · 409 cuando el pedido
// todavía no admite la confirmación, con el mismo mensaje que la cuenta. Una repetición responde el
// mismo éxito sin otro efecto. Nunca consulta el interruptor de compras invitadas (D7). Sin pedido
// de reseña: los invitados no tienen reseñas en F19.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    let outcome
    try {
      outcome = await confirmarRecepcionPedidoComprador(id, { tipo: "invitado", req })
    } catch (error) {
      if (error instanceof DebtLimitExceededError) return invitadoJson({ error: MENSAJES_ACCION_COMPRADOR.deudaConfirmacion }, 409)
      throw error
    }
    if (outcome.resultado === "no_encontrado") return noDisponible()
    if (outcome.resultado === "estado_invalido") return invitadoJson({ error: MENSAJES_ACCION_COMPRADOR.estadoConfirmacion }, 409)
    const respuesta = { ok: true, pedido: { id, clienteConfirmaRecibido: true, clienteConfirmaFecha: outcome.clienteConfirmaFecha } }
    if (outcome.resultado === "ya_confirmado") return invitadoJson(respuesta)

    if (outcome.debtAlert && outcome.debtAlert.recipientIds.length > 0) {
      dispatchSuperadminPush(outcome.debtAlert.recipientIds, {
        type: "negocio_deuda",
        titulo: "Alerta de deuda",
        cuerpo: `${outcome.debtAlert.negocioNombre} superó el 80% de su límite de deuda.`,
        entityId: outcome.debtAlert.negocioId,
        navigateTo: "deudas",
      }).catch(() => {})
    }
    // Avisos posteriores al commit: sin cuenta de origen; el cuerpo usa el alias del snapshot.
    const pedido = await db.pedido.findUnique({
      where: { id },
      select: { id: true, negocioId: true, clienteNombre: true, metodoEntrega: true, mesaNumero: true },
    })
    if (pedido) await notificarConfirmacionComprador(pedido, null)
    return invitadoJson(respuesta)
  } catch (error) {
    console.error("Error al confirmar la recepción de un pedido de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo confirmar la recepción." }, 500)
  }
}
