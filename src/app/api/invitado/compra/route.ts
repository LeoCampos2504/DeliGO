import type { NextRequest } from "next/server"
import { buscarCompraInvitada, hayCookieDeCuenta, reciboCompraInvitada, SUJETO_INVITADO_PATRON } from "@/lib/compra-invitado"
import { CLAVE_PEDIDO_PATRON, NEGOCIO_INVITADO_HEADER, SESION_INVITADO_HEADER } from "@/lib/compra-invitado-contrato"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { pedidosInvitadosHabilitados } from "@/lib/pedidos-invitados-config"
import { bloquearSesionInvitadoParaCompra } from "@/lib/sesion-invitado"

export async function GET(req: NextRequest) {
  const key = req.headers.get("Idempotency-Key")
  try {
    if (key === null) return invitadoJson({ habilitados: await pedidosInvitadosHabilitados(db) })

    // Sólo se permite leer un recibo con la cookie y el intento original.
    const origen = rechazarMutacionInvitadoDeOtroOrigen(req, { lectura: true })
    if (origen) return origen
    const sesionId = req.headers.get(SESION_INVITADO_HEADER) ?? ""
    const negocioId = req.headers.get(NEGOCIO_INVITADO_HEADER) ?? ""
    if (!CLAVE_PEDIDO_PATRON.test(key) || !SUJETO_INVITADO_PATRON.test(sesionId) || !SUJETO_INVITADO_PATRON.test(negocioId) ||
        hayCookieDeCuenta(req)) {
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
