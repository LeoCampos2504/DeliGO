import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { leerControl } from "@/lib/retencion-invitados/control"
import { simularRetencion } from "@/lib/retencion-invitados/ejecutor"
import { autorizarRetencion, errorRetencion, limitarRetencion, retencionJson } from "@/lib/retencion-invitados/http"

// T7-F19-C7 etapa 3 — POST /api/superadmin/retencion-invitados/simulacion: la misma simulación del mantenimiento diario, pedida por una persona.
// Sólo en SIMULACION. Cuenta en una transacción de sólo lectura y no toca ningún pedido; nunca ejecuta una fase, aunque el modo cambie mientras tanto.
export async function POST(req: NextRequest) {
  try {
    const a = await autorizarRetencion(req)
    if ("respuesta" in a) return a.respuesta
    const limite = limitarRetencion(req, a.admin.id)
    if (limite) return limite
    if ((await leerControl(db)).modo !== "SIMULACION") return retencionJson({ error: "Primero pasá a modo SIMULACION.", code: "FUERA_DE_SIMULACION" }, 409)
    const { situacion, alcance, invalida } = await simularRetencion(db, a.admin.id)
    return retencionJson({ situacion, alcance, invalida })
  } catch (error) {
    return errorRetencion(error, "simulación")
  }
}
