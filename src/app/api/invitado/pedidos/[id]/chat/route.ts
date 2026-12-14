import type { NextRequest } from "next/server"
import { idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import { autoridadInvitado } from "@/lib/adjuntos-chat/actores"
import { sanearTextoChat, TEXTO_MAX } from "@/lib/adjuntos-chat/admision"
import { avisarMensajeInvitado, mensajeProyectado } from "@/lib/adjuntos-chat/avisos"
import { crearMensajeChat, LIMITES_TEXTO_INVITADO } from "@/lib/adjuntos-chat/mensajes"
import { leerChatInvitado, revisionConocida } from "@/lib/chat-invitado"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { resolverAccesoPedidoInvitado } from "@/lib/sesion-invitado"

// ============================================
// T7-F19-C3-C — chat del comprador invitado (diseño C3 §5.3 y §5.4)
// ============================================
// Sólo la cookie invitada y el predicado de C1; nunca la cookie de cuenta. 404 uniforme para todo pedido no legible
// (otro navegador, sesión cerrada, permiso revocado, pedido de cuenta, de mesa o fuera de la ventana). Nunca consulta
// el interruptor de compras invitadas: con compras OFF el chat de los pedidos existentes sigue (D7).
// GET: lectura con `knownRevision` (camino barato del sondeo) o completa con marca de leídos bajo bloqueo.
// POST: texto con Idempotency-Key obligatoria (UUID); el núcleo revalida sesión y permiso bajo el bloqueo del pedido.

const noDisponible = () => invitadoJson(PEDIDO_INVITADO_NO_DISPONIBLE.body, PEDIDO_INVITADO_NO_DISPONIBLE.status)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // La lectura completa marca mensajes como leídos: mismo origen (fetch del propio sitio sin Origin también vale).
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req, { lectura: true })
  if (rechazo) return rechazo
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    const lectura = await leerChatInvitado(req, id, revisionConocida(req.nextUrl.searchParams.get("knownRevision")))
    return lectura ? invitadoJson(lectura) : noDisponible()
  } catch (error) {
    console.error("[Chat invitado GET] Error:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo cargar el chat." }, 500)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rechazo = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (rechazo) return rechazo
  try {
    const { id } = await params
    if (!idPedidoConsultable(id)) return noDisponible()
    const acceso = await resolverAccesoPedidoInvitado(db, req, id)
    if (!acceso) return noDisponible()

    const clave = req.headers.get("idempotency-key")
    if (!clave || !UUID.test(clave)) {
      return invitadoJson({ error: "Falta la clave de idempotencia.", code: "IDEMPOTENCIA_REQUERIDA" }, 400)
    }
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const crudo = body && typeof body === "object" ? body.texto : undefined
    if (typeof crudo !== "string" || !crudo.trim()) return invitadoJson({ error: "El mensaje no puede estar vacío" }, 400)
    if (crudo.length > TEXTO_MAX) {
      return invitadoJson({ error: `El mensaje no puede superar los ${TEXTO_MAX} caracteres.`, code: "TEXTO_EXTENSO" }, 400)
    }
    const { texto, telefonoFiltrado } = sanearTextoChat(crudo)

    const r = await crearMensajeChat({
      autoridad: autoridadInvitado({ req, sesionId: acceso.sesionId }),
      pedidoId: id,
      texto,
      clave: clave.toLowerCase(),
      limites: LIMITES_TEXTO_INVITADO,
    })
    switch (r.tipo) {
      case "sin_acceso": return noDisponible()
      case "cerrado": return invitadoJson({ error: "No se puede chatear en un pedido finalizado", code: "CHAT_CERRADO" }, 409)
      case "conflicto": return invitadoJson({ error: "La clave de idempotencia ya se usó con otro mensaje.", code: "IDEMPOTENCIA_CONFLICTO" }, 409)
      case "limite": {
        const res = invitadoJson({ error: "Estás enviando mensajes muy rápido. Esperá un momento.", code: "LIMITE_MENSAJES" }, 429)
        res.headers.set("Retry-After", "60")
        return res
      }
    }
    const mensaje = await mensajeProyectado(r.mensajeId)
    if (!mensaje) return invitadoJson({ error: "No se pudo enviar el mensaje." }, 500)
    if (r.nuevo) await avisarMensajeInvitado({ mensaje, preview: texto.slice(0, 100) })
    return invitadoJson({ ok: true, mensaje, telefonoFiltrado }, r.nuevo ? 201 : 200)
  } catch (error) {
    console.error("[Chat invitado POST] Error:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo enviar el mensaje." }, 500)
  }
}
