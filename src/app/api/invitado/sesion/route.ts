import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getOrCreateDeviceIdentity, setDeviceCookie } from "@/lib/device-identity"
import { invitadoJson, INVITADO_NO_STORE, rechazarMutacionInvitadoDeOtroOrigen } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { bloquearConfigComprasInvitado } from "@/lib/pedidos-invitados-config"
import { emitirSesionInvitado, resolverSesionInvitado, revocarSesionInvitado } from "@/lib/sesion-invitado"

export async function POST(req: NextRequest) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen
  try {
    const response = new NextResponse(null, { status: 204, headers: INVITADO_NO_STORE })
    if (await resolverSesionInvitado(db, req)) return response

    const emitida = await db.$transaction(async (tx) => {
      if (!(await bloquearConfigComprasInvitado(tx))) return false
      await emitirSesionInvitado(tx, response)
      return true
    })
    if (!emitida) return invitadoJson({ code: "COMPRAS_INVITADO_DESHABILITADAS" }, 403)

    const device = getOrCreateDeviceIdentity(req)
    if (device.isNew) setDeviceCookie(response, device.token)
    return response
  } catch (error) {
    console.error("Error al emitir la sesión de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo iniciar la sesión de invitado" }, 500)
  }
}

export async function DELETE(req: NextRequest) {
  const origen = rechazarMutacionInvitadoDeOtroOrigen(req)
  if (origen) return origen
  try {
    const response = new NextResponse(null, { status: 204, headers: INVITADO_NO_STORE })
    await revocarSesionInvitado(db, req, response)
    return response
  } catch (error) {
    console.error("Error al revocar la sesión de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo cerrar la sesión de invitado" }, 500)
  }
}
