import { NextResponse, type NextRequest } from "next/server"

export const INVITADO_NO_STORE = { "Cache-Control": "private, no-store" } as const

export function invitadoJson<T>(data: T, status = 200) {
  return NextResponse.json(data, { status, headers: INVITADO_NO_STORE })
}

export function rechazarMutacionInvitadoDeOtroOrigen(req: NextRequest): NextResponse | null {
  const origin = req.headers.get("origin")
  const fetchSite = req.headers.get("sec-fetch-site")
  if (!origin || origin !== req.nextUrl.origin || (fetchSite && fetchSite !== "same-origin")) {
    return invitadoJson({ error: "Origen no permitido" }, 403)
  }
  return null
}
