import type { NextRequest } from "next/server"
import { buscarCompraInvitada, reciboCompraInvitada, SUJETO_INVITADO_PATRON } from "@/lib/compra-invitado"
import { CLAVE_PEDIDO_PATRON, NEGOCIO_INVITADO_HEADER, SESION_INVITADO_HEADER } from "@/lib/compra-invitado-contrato"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { pedidosInvitadosHabilitados } from "@/lib/pedidos-invitados-config"
import { bloquearSesionInvitadoParaCompra } from "@/lib/sesion-invitado"

export async function GET(req: NextRequest) {
  if (req.headers.has("Idempotency-Key")) return consultarRecibo(req, true)
  try {
    return invitadoJson({ habilitados: await pedidosInvitadosHabilitados(db) })
  } catch (error) {
    console.error("Error al consultar configuración de invitados:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo consultar la configuración." }, 503)
  }
}

// Los navegadores sin Fetch Metadata aún envían Origin en el POST del recibo.
// Esta consulta no cambia la cuenta, el pedido, la sesión ni sus permisos.
export async function POST(req: NextRequest) {
  return consultarRecibo(req, false)
}

async function consultarRecibo(req: NextRequest, lectura: boolean) {
  try {
    const origen = rechazarMutacionInvitadoDeOtroOrigen(req, { lectura })
    if (origen) return origen
    const key = req.headers.get("Idempotency-Key") ?? ""
    const sesionId = req.headers.get(SESION_INVITADO_HEADER) ?? ""
    const negocioId = req.headers.get(NEGOCIO_INVITADO_HEADER) ?? ""
    if (!CLAVE_PEDIDO_PATRON.test(key) || !SUJETO_INVITADO_PATRON.test(sesionId) || !SUJETO_INVITADO_PATRON.test(negocioId)) {
      return invitadoJson({ code: "RECIBO_INVITADO_NO_DISPONIBLE" }, 404)
    }
    const resultado = await db.$transaction(async tx => {
      if (!(await bloquearSesionInvitadoParaCompra(tx, req, sesionId))) return null
      return buscarCompraInvitada(tx, req, { negocioId, idempotencyKey: key.toLowerCase(), sesionId })
    })
    return resultado?.estado === "propio"
      ? reciboCompraInvitada(resultado.pedido)
      : invitadoJson({ code: "RECIBO_INVITADO_NO_DISPONIBLE" }, 404)
  } catch (error) {
    console.error("Error al consultar compra de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo consultar la compra." }, 503)
  }
}
