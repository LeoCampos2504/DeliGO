import { NextResponse, type NextRequest } from "next/server"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { obtenerAdjuntoParaDescarga } from "@/lib/adjuntos-chat/descarga"
import { db } from "@/lib/db"
import { invitadoJson } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { resolverAccesoPedidoInvitado } from "@/lib/sesion-invitado"

// ============================================
// T7-F19-C3-C — descarga de un adjunto del chat del comprador invitado (§3.8)
// ============================================
// Autoridad: la MISMA de la lectura del chat invitado (cookie invitada y predicado de C1 en cada solicitud). El
// adjunto debe ser de ESE pedido, estar vinculado a un mensaje no enmascarado y obtenerse con integridad verificada.
// Nunca responde ni redirige con una URL de almacenamiento. 404 genérico para todo lo no servible (incluido sin
// acceso, con el MISMO cuerpo que el resto de las rutas invitadas) · 503 si existe pero no se pudo obtener con integridad.

const noEncontrado = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; adjuntoId: string }> }) {
  try {
    const { id, adjuntoId } = await params
    if (!idPedidoConsultable(id)) return noEncontrado()
    const acceso = await resolverAccesoPedidoInvitado(db, req, id)
    if (!acceso) return noEncontrado()
    const resultado = await obtenerAdjuntoParaDescarga({ pedidoId: id, adjuntoId })
    if (!resultado.ok) {
      if (resultado.motivo === "no_disponible") {
        return invitadoJson({ error: "El adjunto no está disponible en este momento", code: "ADJUNTO_NO_DISPONIBLE" }, 503)
      }
      return noEncontrado()
    }
    return new NextResponse(new Uint8Array(resultado.adjunto.bytes), { status: 200, headers: resultado.adjunto.headers })
  } catch (error) {
    console.error("[Chat invitado adjunto GET] Error:", safeErrorForLog(error))
    return invitadoJson({ error: "Error interno" }, 500)
  }
}
