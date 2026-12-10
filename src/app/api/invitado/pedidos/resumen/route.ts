import type { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { invitadoJson } from "@/lib/invitado-http"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { leerResumenInvitado } from "@/lib/novedades-invitado"

// T7-F19-C2: resumen privado para la burbuja «Mis pedidos». Contadores sobre todos los pedidos
// autorizados, claves opacas de novedad y ámbito opaco de la sesión. Sólo lectura: no emite, renueva
// ni revoca sesiones y funciona con compras OFF. Sin cookie invitada responde vacío sin consultar.
export async function GET(req: NextRequest) {
  try {
    return invitadoJson(await leerResumenInvitado(db, req))
  } catch (error) {
    console.error("Error al resumir pedidos de invitado:", safeErrorForLog(error))
    return invitadoJson({ error: "No se pudo obtener el resumen." }, 500)
  }
}
