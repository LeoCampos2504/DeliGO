import { NextResponse, type NextRequest } from "next/server"
import { enviarOrdenRevocacionInvitado } from "@/lib/realtime-invitado"
import { db } from "@/lib/db"
import { getOrCreateDeviceIdentity, setDeviceCookie } from "@/lib/device-identity"
import { invitadoJson, INVITADO_NO_STORE, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { bloquearConfigComprasInvitado } from "@/lib/pedidos-invitados-config"
import {
  crearSesionInvitado, INVITADO_COOKIE, purgarSesionesInvitadoVacias, renovarSesionInvitado,
  resolverSesionInvitado, revocarSesionInvitado, setSesionInvitadoCookie,
} from "@/lib/sesion-invitado"
import { reservarEmisionInvitado } from "@/lib/sesion-invitado-presupuesto"

export async function GET(req: NextRequest) {
  try {
    const sesion = await resolverSesionInvitado(db, req)
    return sesion ? invitadoJson({ sesionId: sesion.id }) : invitadoJson({ code: "SESION_INVITADO_NO_VIGENTE" }, 401)
  } catch (error) {
    console.error("Error al consultar la sesión de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo consultar la sesión de invitado" }, 500)
  }
}

export async function POST(req: NextRequest) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen
  try {
    const response = new NextResponse(null, { status: 204, headers: INVITADO_NO_STORE })
    if (await resolverSesionInvitado(db, req)) return response
    if (req.cookies.has(INVITADO_COOKIE)) return invitadoJson({ code: "SESION_INVITADO_NO_VIGENTE" }, 409)

    const emitida = await db.$transaction(async (tx) => {
      if (!(await bloquearConfigComprasInvitado(tx))) return { kind: "deshabilitada" } as const
      const reserva = await reservarEmisionInvitado(tx)
      if (!reserva.ok) return { kind: "limitada", esperaSegundos: reserva.esperaSegundos } as const
      const sesion = await crearSesionInvitado(tx, reserva.ahora)
      return { kind: "emitida", token: sesion.token, purgar: reserva.purgar } as const
    })
    if (emitida.kind === "deshabilitada") return invitadoJson({ code: "COMPRAS_INVITADO_DESHABILITADAS" }, 403)
    if (emitida.kind === "limitada") {
      const limitada = invitadoJson({ code: "EMISION_INVITADO_LIMITADA" }, 429)
      limitada.headers.set("Retry-After", String(emitida.esperaSegundos))
      return limitada
    }

    if (emitida.purgar) {
      try {
        await purgarSesionesInvitadoVacias(db)
      } catch (error) {
        console.error("Error al purgar sesiones vacías de invitado:", safeErrorForLog(error))
      }
    }
    setSesionInvitadoCookie(response, emitida.token)
    const device = getOrCreateDeviceIdentity(req)
    if (device.isNew) setDeviceCookie(response, device.token)
    return response
  } catch (error) {
    console.error("Error al emitir la sesión de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo iniciar la sesión de invitado" }, 500)
  }
}

export async function PATCH(req: NextRequest) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen
  try {
    const resultado = await renovarSesionInvitado(db, req)
    if (resultado.kind === "invalida") return invitadoJson({ code: "SESION_INVITADO_NO_VIGENTE" }, 401)
    if (resultado.kind === "conflicto") return invitadoJson({ code: "RENOVACION_INVITADO_EN_CURSO" }, 409)
    const response = new NextResponse(null, { status: 204, headers: INVITADO_NO_STORE })
    if (resultado.kind === "emitida") setSesionInvitadoCookie(response, resultado.token)
    return response
  } catch (error) {
    console.error("Error al renovar la sesión de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo renovar la sesión de invitado" }, 500)
  }
}

export async function DELETE(req: NextRequest) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen
  try {
    const response = new NextResponse(null, { status: 204, headers: INVITADO_NO_STORE })
    const revocada = await revocarSesionInvitado(db, req, response)
    // T7-F19-C4 (G3): después del commit, orden al servicio de chat para cortar los sockets de esa sesión sin depender
    // del navegador. Best-effort: nunca cambia la respuesta (el respaldo es el vencimiento de 120 s).
    if (revocada) await enviarOrdenRevocacionInvitado({ accion: "revocar-sesion", sesionId: revocada })
    return response
  } catch (error) {
    console.error("Error al revocar la sesión de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo cerrar la sesión de invitado" }, 500)
  }
}
