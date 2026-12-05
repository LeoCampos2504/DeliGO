import { NextResponse, type NextRequest } from "next/server"
import { getAllowedOrigins } from "@/lib/request-security"

export const INVITADO_NO_STORE = { "Cache-Control": "private, no-store" } as const

export function invitadoJson<T>(data: T, status = 200) {
  return NextResponse.json(data, { status, headers: INVITADO_NO_STORE })
}

export function rechazarMutacionInvitadoDeOtroOrigen(req: NextRequest, { lectura = false } = {}): NextResponse | null {
  const origin = req.headers.get("origin")
  const fetchSite = req.headers.get("sec-fetch-site")
  if (lectura && !origin && fetchSite === "same-origin") return null
  const mismoOrigen = origin === req.nextUrl.origin
  // Si Next ve una URL interna, corroborar con Fetch Metadata y la lista configurada.
  // Los encabezados del proxy no son una fuente de orígenes permitidos.
  const origenPublicoConfigurado = fetchSite === "same-origin" && getAllowedOrigins().includes(origin ?? "")
  if (!origin || (!mismoOrigen && !origenPublicoConfigurado) || (fetchSite && fetchSite !== "same-origin")) {
    return invitadoJson({ error: "Origen no permitido" }, 403)
  }
  return null
}
