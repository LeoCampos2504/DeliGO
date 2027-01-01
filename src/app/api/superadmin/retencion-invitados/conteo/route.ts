import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { autorizarRetencion, errorRetencion, limitarRetencion, retencionJson } from "@/lib/retencion-invitados/http"
import { contarSituaciones } from "@/lib/retencion-invitados/situacion"

// T7-F19-C7 etapa 3 — GET /api/superadmin/retencion-invitados/conteo: cuántos pedidos hay hoy en cada fase y por qué no avanzan, en cualquier modo.
// Recorre todos los pedidos invitados, por eso se pide aparte. De sólo lectura: no vale como simulación.
export async function GET(req: NextRequest) {
  try {
    const a = await autorizarRetencion(req)
    if ("respuesta" in a) return a.respuesta
    const limite = limitarRetencion(req, a.admin.id)
    if (limite) return limite
    const { conteo: situacion, alcance } = await contarSituaciones(db)
    return retencionJson({ situacion, alcance })
  } catch (error) {
    return errorRetencion(error, "conteo")
  }
}
