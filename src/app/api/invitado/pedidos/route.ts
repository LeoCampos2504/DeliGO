import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { filtroPedidosComprador } from "@/lib/acceso-comprador-pedido"
import { invitadoJson } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { decodificarCursorListado, type SeccionListadoInvitado } from "@/lib/pedido-comprador-proyeccion"
import { leerListadoInvitado, LISTADO_INVITADO_VACIO, type SolicitudListadoInvitado } from "@/lib/pedidos-invitado-listado"
import { ambitoInvitado, chatNoLeidosPorPedidoInvitado, idsConNovedadInvitado } from "@/lib/novedades-invitado"
import { sesionDeCredencialInvitado } from "@/lib/sesion-invitado"

// T7-F19-C1: pedidos del invitado actual. Sólo lectura: no emite, renueva ni revoca la sesión y no
// toca pedidos, stock ni finanzas. La cookie de cuenta no interviene (familia "invitado").
//
// Sin parámetros: primera página de `activos` y de `recientes`, leídas sobre la misma instantánea.
// `?activos=<cursor>` o `?recientes=<cursor>`: página siguiente de esa sección. Los cursores son
// propios de cada sección; mezclarlos, enviar ambos o uno manipulado responde 400.
//
// T7-F19-C2: cada pedido suma `cambioSinRevisar` y la respuesta suma `ambito` (identificador opaco de
// la sesión invitada, o null), para que el cliente descarte respuestas de otra identidad. El ámbito se
// lee en la misma transacción REPEATABLE READ que los pedidos y sus marcas (también las páginas siguientes).
function solicitud(req: NextRequest): SolicitudListadoInvitado | null {
  const params = req.nextUrl.searchParams
  const pedidas = (["activos", "recientes"] as const).filter((seccion) => params.has(seccion))
  if (pedidas.length === 0) return { seccion: "inicio" }
  if (pedidas.length > 1 || params.getAll(pedidas[0]).length > 1) return null
  const seccion: SeccionListadoInvitado = pedidas[0]
  const cursor = decodificarCursorListado(params.get(seccion) ?? "")
  return cursor && cursor.seccion === seccion ? { seccion, cursor } : null
}

export async function GET(req: NextRequest) {
  try {
    const pedida = solicitud(req)
    if (!pedida) return invitadoJson({ code: "CURSOR_INVALIDO" }, 400)

    const filtro = await filtroPedidosComprador(req, "invitado")
    if (!filtro) {
      if (pedida.seccion === "activos") return invitadoJson({ activos: [], siguienteActivos: null, ambito: null })
      if (pedida.seccion === "recientes") return invitadoJson({ recientes: [], siguienteRecientes: null, ambito: null })
      return invitadoJson({ ...LISTADO_INVITADO_VACIO, ambito: null })
    }
    const listado = await leerListadoInvitado(db, filtro, pedida, {
      marcarNovedades: (tx, ids) => idsConNovedadInvitado(tx, req, filtro, ids),
      contarNoLeidos: (tx, ids) => chatNoLeidosPorPedidoInvitado(tx, filtro, ids),
      leerAmbito: async (tx) => {
        const sesion = await sesionDeCredencialInvitado(tx, req)
        return sesion ? ambitoInvitado(sesion.id) : null
      },
    })
    return invitadoJson(listado)
  } catch (error) {
    console.error("Error al listar pedidos de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudieron obtener los pedidos." }, 500)
  }
}
