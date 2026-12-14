import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthenticatedCliente } from "@/lib/cliente-auth"
import { createNotification, reviewRequestNotification } from "@/lib/push"
import { DeudaReversionError } from "@/lib/pedido-cancelacion-financiera"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { dispatchSuperadminPush } from "@/lib/superadmin-push-dispatch"
import {
  cancelarPedidoComprador, confirmarRecepcionPedidoComprador, DebtLimitExceededError, MENSAJES_ACCION_COMPRADOR,
  notificarCancelacionComprador, notificarConfirmacionComprador,
} from "@/lib/pedido-acciones-comprador"

// Seguridad-6B: acciones sobre un pedido puntual de un cliente — nunca deben
// quedar cacheadas (navegador o proxy intermedio).
function noStoreJson<T>(data: T, init?: ResponseInit) {
  const response = NextResponse.json(data, init)
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

// PUT /api/cliente/pedidos/[id] - Order actions (cancel, confirm receipt)
//
// T7-F19-C3-B: la lógica transaccional (CAS, tolerancia, deuda, reservas — motivo
// "CANCELADO_CLIENTE" —, alerta de deuda y reintento acotado de F-C3-01) vive en los núcleos
// compartidos de `@/lib/pedido-acciones-comprador`, que también usa el invitado. Esta ruta conserva
// los mensajes, los códigos HTTP y los avisos de la cuenta.
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const cliente = await getAuthenticatedCliente(req)
    if (!cliente) {
      return noStoreJson({ error: "No autenticado" }, { status: 401 })
    }

    const body = await req.json()
    const { action } = body // "cancelar" | "confirmar"

    const pedido = await db.pedido.findUnique({
      where: { id },
      select: {
        id: true, clienteId: true, negocioId: true, negocioNombre: true, clienteNombre: true,
        metodoEntrega: true, mesaNumero: true, estado: true,
      },
    })

    if (!pedido || pedido.clienteId !== cliente.id) {
      return noStoreJson({ error: "Pedido no encontrado" }, { status: 404 })
    }
    const comprador = { tipo: "cuenta" as const, clienteId: cliente.id }

    if (action === "cancelar") {
      let outcome
      try {
        outcome = await cancelarPedidoComprador(id, comprador)
      } catch (error) {
        if (error instanceof DeudaReversionError) {
          return noStoreJson({ error: MENSAJES_ACCION_COMPRADOR.deudaCancelacion }, { status: 400 })
        }
        throw error
      }

      if (outcome.resultado === "no_encontrado") {
        return noStoreJson({ error: "Pedido no encontrado" }, { status: 404 })
      }
      if (outcome.resultado === "no_cancelable") {
        return noStoreJson({ error: MENSAJES_ACCION_COMPRADOR.noCancelable }, { status: 400 })
      }
      if (outcome.resultado === "fuera_de_tolerancia") {
        return noStoreJson({ error: MENSAJES_ACCION_COMPRADOR.fueraDeTolerancia(outcome.toleranciaMin) }, { status: 400 })
      }
      if (outcome.resultado === "conflicto") {
        return noStoreJson({ error: MENSAJES_ACCION_COMPRADOR.conflictoCancelacion }, { status: 400 })
      }

      // Notify negocio and Operaciones that the order was cancelled by the client.
      // 19-B0.2E1: cliente.id es la sesión autenticada que ejecuta esta cancelación.
      await notificarCancelacionComprador(pedido, cliente.id)

      return noStoreJson({
        ok: true,
        pedido: {
          id,
          estado: "cancelado",
          canceladoPor: "cliente",
          canceladoFecha: outcome.canceladoFecha,
        },
      })
    }

    if (action === "confirmar") {
      let outcome
      try {
        outcome = await confirmarRecepcionPedidoComprador(id, comprador)
      } catch (error) {
        if (error instanceof DebtLimitExceededError) {
          return noStoreJson({ error: MENSAJES_ACCION_COMPRADOR.deudaConfirmacion }, { status: 400 })
        }
        throw error
      }

      if (outcome.resultado === "no_encontrado") {
        return noStoreJson({ error: "Pedido no encontrado" }, { status: 404 })
      }

      if (outcome.resultado === "estado_invalido") {
        return noStoreJson({ error: MENSAJES_ACCION_COMPRADOR.estadoConfirmacion }, { status: 400 })
      }

      // Respuesta segura: nunca expone tarifaServicio, deudaAcumulada, deudaTarifa,
      // limiteDeuda ni negocioId. El frontend actual solo revisa `res.ok` e invalida
      // queries — no lee campos de `pedido` en la respuesta de esta acción.
      const responseBody = {
        ok: true,
        pedido: {
          id,
          estado: pedido.estado,
          clienteConfirmaRecibido: true,
          clienteConfirmaFecha: outcome.clienteConfirmaFecha,
        },
      }

      if (outcome.resultado === "ya_confirmado") {
        // Repetición idempotente: mismo éxito, sin un segundo efecto financiero ni
        // una segunda ronda de notificaciones.
        return noStoreJson(responseBody)
      }

      if (outcome.debtAlert && outcome.debtAlert.recipientIds.length > 0) {
        dispatchSuperadminPush(outcome.debtAlert.recipientIds, {
          type: "negocio_deuda",
          titulo: "Alerta de deuda",
          cuerpo: `${outcome.debtAlert.negocioNombre} superó el 80% de su límite de deuda.`,
          entityId: outcome.debtAlert.negocioId,
          navigateTo: "deudas",
        }).catch(() => {})
      }

      // Notify negocio and repartidores that client confirmed receipt.
      // 19-B0.2E1: cliente.id es la sesión autenticada que confirma la recepción.
      await notificarConfirmacionComprador(pedido, cliente.id)

      // Send "rate your order" notification after delay (for retiro/mesa orders delivered by negocio)
      if (pedido.estado === "listo_para_retirar") {
        const negocioNombre = pedido.negocioNombre
        setTimeout(async () => {
          try {
            const existingReview = await db.resena.findUnique({
              where: { pedidoId: id },
              select: { id: true },
            })
            if (!existingReview && pedido.clienteId) {
              const clienteForReview = await db.cliente.findUnique({
                where: { id: pedido.clienteId! },
                select: { pushSubscription: true },
              })
              const reviewPayload = reviewRequestNotification(id, negocioNombre)
              await createNotification({
                userId: pedido.clienteId!,
                userType: "cliente",
                tipo: "review_request",
                titulo: reviewPayload.title,
                cuerpo: reviewPayload.body,
                pedidoId: id,
                pushSubscription: clienteForReview?.pushSubscription ?? null,
                pushPayload: reviewPayload,
                cleanupExpired: { model: "cliente", id: pedido.clienteId! },
              })
            }
          } catch (reviewPushError) {
            console.error("[Push] Failed to send review request notification:", safeErrorForLog(reviewPushError))
          }
        }, 2 * 60 * 1000) // 2 minutes
      }

      return noStoreJson(responseBody)
    }

    return noStoreJson({ error: "Acción no válida" }, { status: 400 })
  } catch (error) {
    console.error("Cliente pedido PUT error:", safeErrorForLog(error))
    return noStoreJson({ error: "Error interno del servidor" }, { status: 500 })
  }
}
