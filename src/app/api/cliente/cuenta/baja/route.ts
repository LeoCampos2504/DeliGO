import { NextRequest, NextResponse } from "next/server"
import { cancelarBaja, confirmarBaja, estadoDeBaja } from "@/lib/baja-cuenta"
import { getAuthenticatedCliente } from "@/lib/cliente-auth"
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { configuracionRegistro } from "@/lib/registro-decisiones/configuracion"

// T7-F19-C7 (D-C7-21): estado de la baja pedida por la cuenta abierta, cancelarla o volver a confirmarla. Pedirla es
// DELETE /api/cliente/cuenta. Siempre sobre la cuenta de la sesión: no acepta identificadores.
const NO_STORE = { "Cache-Control": "private, no-store" } as const
const responder = (cuerpo: object, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE })

export async function GET(req: NextRequest) {
  try {
    const cliente = await getAuthenticatedCliente(req)
    if (!cliente) return responder({ error: "No autenticado" }, 401)
    return responder({ baja: configuracionRegistro().exigido ? await estadoDeBaja(db, cliente.id) : null })
  } catch (error) {
    console.error("Baja GET error:", safeErrorForLog(error))
    return responder({ error: "Error interno del servidor" }, 500)
  }
}

export async function POST(req: NextRequest) {
  try {
    const cliente = await getAuthenticatedCliente(req)
    if (!cliente) return responder({ error: "No autenticado" }, 401)
    const registro = configuracionRegistro()
    if (!registro.exigido || !registro.contexto) return responder({ error: "No hay una eliminación pendiente." }, 404)
    const cuerpo = (await req.json().catch(() => null)) as { accion?: unknown; confirmacion?: unknown } | null
    if (cuerpo?.accion === "cancelar") {
      const r = await cancelarBaja(db, registro.contexto, cliente.id)
      if (r === "sin_solicitud") return responder({ error: "No hay una eliminación pendiente." }, 404)
      return responder({ ok: true, resultado: r, baja: await estadoDeBaja(db, cliente.id) })
    }
    if (cuerpo?.accion === "confirmar") {
      if (cuerpo.confirmacion !== "ELIMINAR") return responder({ error: "Debés escribir ELIMINAR para confirmar" }, 400)
      const r = await confirmarBaja(db, registro.contexto, cliente.id)
      if (r === "no_disponible") return responder({ error: "No pudimos tomar tu confirmación ahora. Tu cuenta sigue activa. Probá de nuevo en unos minutos.", code: "REGISTRO_NO_DISPONIBLE" }, 503)
      return responder({ ok: true, resultado: r, baja: await estadoDeBaja(db, cliente.id) })
    }
    return responder({ error: "Solicitud inválida" }, 400)
  } catch (error) {
    console.error("Baja POST error:", safeErrorForLog(error))
    return responder({ error: "Error interno del servidor" }, 500)
  }
}
