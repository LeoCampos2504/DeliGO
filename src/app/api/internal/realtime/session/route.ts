import { NextRequest, NextResponse } from "next/server"
import { isSesionActiveById } from "@/lib/auth"
import { db } from "@/lib/db"
import { idPedidoConsultable } from "@/lib/acceso-comprador-pedido"
import { sesionDestinatariaPedidoInvitado, sesionInvitadoActivaPorId } from "@/lib/sesion-invitado"
import { createInternalSessionCheckAuth } from "@/lib/internal-session-check-auth"

// Autoridad interna de validación de sesión (P2-T11 Phase A) — consumida
// exclusivamente por el chat-service en connect-time (Phase B). Inerte
// hasta que Phase B exista: ningún código de producto llama esta ruta
// todavía. Nunca acepta identidad de actor del cliente, sólo `sid`
// (Sesion.id) — el chat-service ya verificó criptográficamente ese `sid`
// contra el JWT antes de preguntar.

const SID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

const auth = createInternalSessionCheckAuth()

function noStore<T extends NextResponse>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

export async function POST(req: NextRequest) {
  let rawBody: string
  try {
    rawBody = await req.text()
  } catch {
    return noStore(NextResponse.json({ error: "Invalid request body" }, { status: 400 }))
  }

  const authResult = auth.verify(req.headers, rawBody)
  if (!authResult.ok) {
    console.warn("[Realtime Internal Session] rejected category=" + authResult.code)
    const status = authResult.code === "AUTH_UNAVAILABLE" ? 503 : 401
    return noStore(NextResponse.json({ error: "Unauthorized" }, { status }))
  }

  let sid: unknown
  let familia: unknown
  let pedidoId: unknown
  try {
    const parsed = JSON.parse(rawBody) as { sid?: unknown; familia?: unknown; pedidoId?: unknown } | null
    sid = parsed?.sid
    familia = parsed?.familia
    pedidoId = parsed?.pedidoId
  } catch {
    return noStore(NextResponse.json({ error: "Invalid request body" }, { status: 400 }))
  }

  if (typeof sid !== "string" || !SID_PATTERN.test(sid)) {
    return noStore(NextResponse.json({ error: "Invalid request body" }, { status: 400 }))
  }
  // T7-F19-C4: ausente = sesión de cuenta (servicio anterior); "invitado" = sesión invitada. Otro valor: 400.
  if (familia !== undefined && familia !== "invitado") {
    return noStore(NextResponse.json({ error: "Invalid request body" }, { status: 400 }))
  }
  // T7-F19-C6 (H-C6-11): con `pedidoId` (sólo invitado) pregunta por el permiso vigente de esa sesión sobre ese pedido.
  if (pedidoId !== undefined && (familia !== "invitado" || typeof pedidoId !== "string" || !idPedidoConsultable(pedidoId))) {
    return noStore(NextResponse.json({ error: "Invalid request body" }, { status: 400 }))
  }

  try {
    if (typeof pedidoId === "string") {
      // Mismo predicado que el destinatario del evento del comprador: vínculo, permiso y sesión sin revocar, ventana
      // vigente, sin cuenta y fuera de mesa. `acceso` distingue esta respuesta de la de un servidor anterior.
      const acceso = (await sesionDestinatariaPedidoInvitado(db, pedidoId)) === sid
      return noStore(NextResponse.json({ valid: acceso, acceso }))
    }
    const valid = familia === "invitado" ? await sesionInvitadoActivaPorId(db, sid) : await isSesionActiveById(sid)
    return noStore(NextResponse.json({ valid }))
  } catch {
    console.warn("[Realtime Internal Session] error category=session_lookup_failed")
    return noStore(NextResponse.json({ error: "Internal error" }, { status: 500 }))
  }
}
