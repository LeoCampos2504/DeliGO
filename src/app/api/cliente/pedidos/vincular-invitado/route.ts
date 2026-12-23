import type { NextRequest } from "next/server"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { SESSION_COOKIE_NAME } from "@/lib/auth"
import { resolverSesionCliente } from "@/lib/autenticacion-reciente"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { vincularPedidoInvitado } from "@/lib/pedidos-invitado-vinculacion"
import { enviarOrdenRevocacionInvitado } from "@/lib/realtime-invitado"

// T7-F19-C6 etapa 6 (diseño C6 §4): vincula UN pedido invitado a la cuenta abierta. Bajo /api/cliente: el proxy presenta
// la cookie de la familia cliente y la cookie invitada llega aparte. Sólo POST y mismo origen estricto. Funciona con las
// compras invitadas apagadas. El 404 es uniforme: no distingue inexistente, ajeno, vencido ni vinculado a otra cuenta.
const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
const sesionRequerida = () => invitadoJson({ error: "Iniciá sesión para vincular el pedido.", code: "SESION_REQUERIDA" }, 401)

/** Cuerpo estricto: un objeto con la única clave `pedidoId` (texto). Otra cosa → null (400). */
async function leerPedidoId(req: NextRequest): Promise<string | null> {
  try {
    const cuerpo: unknown = await req.json()
    if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) return null
    const claves = Object.keys(cuerpo)
    const { pedidoId } = cuerpo as { pedidoId?: unknown }
    return claves.length === 1 && typeof pedidoId === "string" ? pedidoId : null
  } catch {
    return null
  }
}

export async function POST(req: NextRequest) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  try {
    const sesion = await resolverSesionCliente(req.cookies.get(SESSION_COOKIE_NAME)?.value)
    if (!sesion) return sesionRequerida()
    const pedidoId = await leerPedidoId(req)
    if (pedidoId === null) return invitadoJson({ error: "Solicitud inválida", code: "SOLICITUD_INVALIDA" }, 400)
    if (!idPedidoConsultable(pedidoId)) return noDisponible()

    const r = await vincularPedidoInvitado(db, req, { pedidoId, clienteId: sesion.clienteId, sesionId: sesion.sesionId })
    if (r.kind === "sesion_requerida") return sesionRequerida()
    if (r.kind === "no_disponible") return noDisponible()
    if (r.kind === "reautenticacion_requerida") {
      return invitadoJson({ error: "Confirmá tu identidad para vincular el pedido.", code: "REAUTENTICACION_REQUERIDA" }, 401)
    }
    // Después del commit: corta en vivo SÓLO este pedido en la sesión invitada (C4 §8). Nunca lanza; si no llega, G2 ya
    // no tiene destinatario invitado y el token y la sala vencen a los 120 s.
    if (r.sesionRevocada) await enviarOrdenRevocacionInvitado({ accion: "revocar-acceso", sesionId: r.sesionRevocada, pedidoId })
    return invitadoJson({ estado: "vinculado", pedidoId })
  } catch (error) {
    console.error("[Vincular pedido invitado] Error:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo vincular el pedido. Intentá de nuevo." }, 500)
  }
}
