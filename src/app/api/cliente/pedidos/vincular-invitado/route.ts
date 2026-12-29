import type { NextRequest } from "next/server"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { SESSION_COOKIE_NAME } from "@/lib/auth"
import { CUENTA_CAMBIADA, leerCuentaEsperada, resolverSesionCliente } from "@/lib/autenticacion-reciente"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { REGISTRO_NO_DISPONIBLE, RegistroNoDisponibleError } from "@/lib/registro-decisiones/operacion"
import { vincularPedidoInvitado } from "@/lib/pedidos-invitado-vinculacion"
import { enviarOrdenRevocacionInvitado } from "@/lib/realtime-invitado"

// T7-F19-C6 etapa 6 (diseño C6 §4): vincula UN pedido invitado a la cuenta abierta. Bajo /api/cliente: el proxy presenta
// la cookie de la familia cliente y la cookie invitada llega aparte. Sólo POST y mismo origen estricto. Funciona con las
// compras invitadas apagadas. El 404 es uniforme: no distingue inexistente, ajeno, vencido ni vinculado a otra cuenta.
// H-C6-13: el cuerpo nombra la cuenta que el usuario confirmó; si la sesión ya es de otra, 409 sin efectos.
const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
const sesionRequerida = () => invitadoJson({ error: "Iniciá sesión para vincular el pedido.", code: "SESION_REQUERIDA" }, 401)

/** Cuerpo estricto: un objeto con exactamente `pedidoId` (texto) y `clienteEsperadoId` (id). Otra cosa → null (400). */
async function leerSolicitud(req: NextRequest): Promise<{ pedidoId: string; clienteEsperadoId: string } | null> {
  try {
    const cuerpo: unknown = await req.json()
    if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) return null
    const { pedidoId, clienteEsperadoId, ...resto } = cuerpo as Record<string, unknown>
    const esperada = leerCuentaEsperada(clienteEsperadoId)
    if (typeof pedidoId !== "string" || esperada === null || Object.keys(resto).length > 0) return null
    return { pedidoId, clienteEsperadoId: esperada }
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
    const solicitud = await leerSolicitud(req)
    if (!solicitud) return invitadoJson({ error: "Solicitud inválida", code: "SOLICITUD_INVALIDA" }, 400)
    const { pedidoId, clienteEsperadoId } = solicitud
    if (!idPedidoConsultable(pedidoId)) return noDisponible()

    const r = await vincularPedidoInvitado(db, req, { pedidoId, clienteEsperadoId, clienteId: sesion.clienteId, sesionId: sesion.sesionId })
    if (r.kind === "sesion_requerida") return sesionRequerida()
    if (r.kind === "cuenta_cambiada") return invitadoJson(CUENTA_CAMBIADA, 409)
    if (r.kind === "no_disponible") return noDisponible()
    if (r.kind === "reautenticacion_requerida") {
      return invitadoJson({ error: "Confirmá tu identidad para vincular el pedido.", code: "REAUTENTICACION_REQUERIDA" }, 401)
    }
    // Después del commit: corta en vivo SÓLO este pedido en la sesión invitada (C4 §8). Nunca lanza; si no llega, G2 ya
    // no tiene destinatario invitado y el token y la sala vencen a los 120 s.
    if (r.sesionRevocada) await enviarOrdenRevocacionInvitado({ accion: "revocar-acceso", sesionId: r.sesionRevocada, pedidoId })
    return invitadoJson({ estado: "vinculado", pedidoId })
  } catch (error) {
    if (error instanceof RegistroNoDisponibleError) return invitadoJson(REGISTRO_NO_DISPONIBLE, 503)
    console.error("[Vincular pedido invitado] Error:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo vincular el pedido. Intentá de nuevo." }, 500)
  }
}
