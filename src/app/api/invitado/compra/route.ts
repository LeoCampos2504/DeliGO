import type { NextRequest } from "next/server"
import { buscarCompraInvitada, reciboCompraInvitada, SUJETO_INVITADO_PATRON } from "@/lib/compra-invitado"
import {
  ACCION_INTENTO_INVITADO_HEADER, CLAVE_PEDIDO_PATRON, COMPROBANTE_INTENTO_INVITADO_HEADER,
  HUELLA_INTENTO_INVITADO_PATRON, NEGOCIO_INVITADO_HEADER, SESION_INVITADO_HEADER,
} from "@/lib/compra-invitado-contrato"
import { db } from "@/lib/db"
import { invitadoJson, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { pedidosInvitadosHabilitados } from "@/lib/pedidos-invitados-config"
import { bloquearSesionInvitadoParaCompra } from "@/lib/sesion-invitado"
import { AISLAMIENTO_INTENTO_INVITADO, prepararIntentoInvitado, resolverIntentoInvitado } from "@/lib/intento-compra-invitado"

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
  const accion = req.headers.get(ACCION_INTENTO_INVITADO_HEADER)
  if (accion !== null) return operarIntento(req, accion)
  return consultarRecibo(req, false)
}

async function operarIntento(req: NextRequest, accion: string) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen
  const negocioId = req.headers.get(NEGOCIO_INVITADO_HEADER) ?? ""
  const sesionId = req.headers.get(SESION_INVITADO_HEADER) ?? ""
  const noVerificable = () => invitadoJson({ estado: "no_verificable" }, 404)
  if (!SUJETO_INVITADO_PATRON.test(negocioId) || !SUJETO_INVITADO_PATRON.test(sesionId)) return noVerificable()
  try {
    if (accion === "resolver") {
      const key = req.headers.get("Idempotency-Key") ?? ""
      if (!CLAVE_PEDIDO_PATRON.test(key)) return noVerificable()
      const resultado = await db.$transaction(tx => resolverIntentoInvitado(tx, req,
        { negocioId, sesionId, idempotencyKey: key.toLowerCase() }, req.headers.get(COMPROBANTE_INTENTO_INVITADO_HEADER)),
      AISLAMIENTO_INTENTO_INVITADO)
      if (resultado.estado === "confirmado") return reciboCompraInvitada(resultado.pedido)
      if (resultado.estado === "cerrado_sin_pedido") return invitadoJson(resultado)
      return noVerificable()
    }
    if (accion !== "preparar") return noVerificable()
    const input = await req.json().catch(() => null)
    if (typeof input?.preparacionId !== "string" || !CLAVE_PEDIDO_PATRON.test(input.preparacionId) ||
        typeof input?.huella !== "string" || !HUELLA_INTENTO_INVITADO_PATRON.test(input.huella)) return noVerificable()
    const resultado = await db.$transaction(tx => prepararIntentoInvitado(tx, req, { negocioId, sesionId },
      input.preparacionId.toLowerCase(), input.huella), AISLAMIENTO_INTENTO_INVITADO)
    if (resultado.estado === "no_verificable") return noVerificable()
    if (resultado.estado === "off") return invitadoJson(resultado, 403)
    if (resultado.estado === "limite") return invitadoJson(resultado, 429)
    if (resultado.estado === "conflicto") return invitadoJson(resultado, 409)
    return invitadoJson(resultado)
  } catch (error) {
    console.error("Error al resolver o preparar compra de invitado:", safeErrorForLog(error))
    return invitadoJson({ estado: "no_verificable" }, 503)
  }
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
