import type { NextRequest } from "next/server"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { autoridadInvitado } from "@/lib/adjuntos-chat/actores"
import { avisarMensajeInvitado, mensajeProyectado, vistaPreviaAdjunto } from "@/lib/adjuntos-chat/avisos"
import { respuestaFalloSubida } from "@/lib/adjuntos-chat/respuesta"
import { subirAdjuntoChat } from "@/lib/adjuntos-chat/subida"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { resolverAccesoPedidoInvitado } from "@/lib/sesion-invitado"

// ============================================
// T7-F19-C3-C — adjunto privado del chat del comprador invitado (diseño C3 §3.1, §3.9 y §5.3)
// ============================================
// La MISMA subida privada certificada en A1 (admisión, hijo, almacén privado y vínculo atómico) con la autoridad
// invitada: sesión y permiso revalidados bajo el bloqueo del pedido en cada transacción, cuotas propias del invitado
// (§3.9.2). Sin acceso, la respuesta es el 404 uniforme del invitado (nunca el 403 de la cuenta). Nunca una URL.

const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    const acceso = await resolverAccesoPedidoInvitado(db, req, id)
    if (!acceso) return noDisponible()

    const r = await subirAdjuntoChat(req, { pedidoId: id, autoridad: autoridadInvitado({ req, sesionId: acceso.sesionId }) })
    if (!r.ok) {
      if (r.codigo === "SIN_ACCESO") return noDisponible()
      const res = respuestaFalloSubida(r)
      res.headers.set("Cache-Control", "private, no-store")
      return res
    }
    const mensaje = await mensajeProyectado(r.mensajeId)
    if (!mensaje) return invitadoJson({ error: "No se pudo enviar el archivo." }, 500)
    if (r.nuevo) await avisarMensajeInvitado({ mensaje, preview: vistaPreviaAdjunto(r.texto, r.tipo) })
    return invitadoJson({ ok: true, mensaje }, r.nuevo ? 201 : 200)
  } catch (error) {
    console.error("[Chat invitado adjunto POST] Error:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo enviar el archivo." }, 500)
  }
}
