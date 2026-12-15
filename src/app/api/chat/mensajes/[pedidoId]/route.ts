import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { validateSession } from "@/lib/auth"
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { createNotification, chatMessageNotification } from "@/lib/push"
import { notifyPyrChatMessage } from "@/lib/pyr-chat-notification"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { publishRealtimeEvent } from "@/lib/realtime-publish"
import { verifyChatAccess } from "@/lib/chat-acceso-cuenta"
import { MENSAJE_FUENTE_SELECT, proyectarMensajeChat } from "@/lib/adjuntos-chat/proyeccion"
import { autoridadCuenta } from "@/lib/adjuntos-chat/actores"
import { mensajeProyectado } from "@/lib/adjuntos-chat/avisos"
import { crearMensajeChat } from "@/lib/adjuntos-chat/mensajes"
import { sanearTextoChat } from "@/lib/adjuntos-chat/admision"


function hasBodyValue(value: unknown): boolean {
  return value !== undefined && value !== null && !(typeof value === "string" && value.trim() === "")
}

// T7-F19-C3-A0 (§2.2): desde A0 el chat no acepta URLs como adjunto. Un cliente desactualizado (PWA con el bundle
// anterior) que manda un valor NO vacío en cualquiera de estos campos recibe 410 sin crear el mensaje, aunque traiga
// texto. Ausentes, null o "" se aceptan y se ignoran. El único camino de entrada de un adjunto es el archivo hacia la
// autoridad privada (C3-A1).
const CAMPOS_ADJUNTO_URL = ["imagenUrl", "archivoUrl", "archivoNombre", "archivoTipo"] as const
const ADJUNTO_CHAT_ACTUALIZAR_APP = "ADJUNTO_CHAT_ACTUALIZAR_APP"

// P2-T04 MODEL_R: `knownRevision` is untrusted client input — never used as
// a cursor, a WHERE clause, or an authority of any kind, only ever compared
// by strict equality against the server-authoritative `chatRevision`. Only
// an exact non-negative integer within Postgres's `integer` (int4) range is
// "comparable" — anything else (missing, empty, NaN, decimal, negative,
// out-of-range) must fail closed to a FULL response, never to
// `unchanged: true`. A syntactically valid but merely stale/newer value
// (greater than current) is not rejected here — it simply will not match
// the equality check below and falls through to the same FULL path.
const POSTGRES_INT4_MAX = 2_147_483_647

function parseKnownRevision(raw: string | null): number | null {
  if (raw === null) return null
  if (!/^\d+$/.test(raw)) return null
  const parsed = Number(raw)
  if (!Number.isSafeInteger(parsed)) return null
  if (parsed < 0 || parsed > POSTGRES_INT4_MAX) return null
  return parsed
}

async function loadFullPedidoInfo(pedidoId: string) {
  return db.pedido.findUnique({
    where: { id: pedidoId },
    select: {
      id: true,
      negocioNombre: true,
      negocioSlug: true,
      clienteNombre: true,
      estado: true,
      total: true,
      metodoEntrega: true,
      metodoPago: true,
    },
  })
}

// GET /api/chat/mensajes/[pedidoId] — Fetch messages for an order chat
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string }> }
) {
  try {
    const { pedidoId } = await params
    const token = req.cookies.get("deligo_session")?.value
    if (!token) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 })
    }

    const session = await validateSession(token)
    if (!session) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 401 })
    }

    const { userId, userType } = session

    // Verify access — this single Pedido read also carries the
    // server-authoritative chatRevision (P2-T04 MODEL_R): no extra query is
    // issued just to read it.
    const { access, reason, pedido: accessPedido } = await verifyChatAccess(userId, userType, pedidoId)
    if (!access || !accessPedido) {
      return NextResponse.json({ error: reason || "Sin acceso a este chat" }, { status: 403 })
    }

    // P2-T04 MODEL_R: explicit `mode=safety` is the ONLY safety signal —
    // exact match, never inferred from the mere presence of knownRevision.
    // Any other request (including one with no `mode` param at all — old
    // clients, or ChatView's own semantic triggers) is SEMANTIC and always
    // gets the full authoritative snapshot below.
    const isSafetyRequest = req.nextUrl.searchParams.get("mode") === "safety"
    // Captured HERE — from the access-check read, before any history SELECT
    // and before any mark-read mutation — so it can only ever UNDERSTATE the
    // coverage of the snapshot this response ends up returning (safe: causes
    // one redundant future full fetch), never OVERSTATE it (which could hide
    // a real mutation behind a false `unchanged: true`).
    const responseCoverageRevision = accessPedido.chatRevision

    if (isSafetyRequest) {
      const knownRevision = parseKnownRevision(req.nextUrl.searchParams.get("knownRevision"))
      if (knownRevision !== null && knownRevision === responseCoverageRevision) {
        // Equality fast path: zero ChatMensaje queries, zero mark-read,
        // zero realtime, zero additional Pedido read.
        return NextResponse.json({
          unchanged: true,
          historyRevision: responseCoverageRevision,
          mensajes: [],
        })
      }

      // Mismatch, or knownRevision missing/invalid/incomparable — fail-safe
      // to a FULL authoritative snapshot. Never mark-read on a safety path.
      const pedidoInfo = await loadFullPedidoInfo(pedidoId)
      if (!pedidoInfo) {
        return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 })
      }
      const mensajesRaw = await db.chatMensaje.findMany({
        where: { pedidoId },
        orderBy: { fecha: "asc" },
        select: MENSAJE_FUENTE_SELECT,
      })
      const mensajes = mensajesRaw.map(proyectarMensajeChat)

      return NextResponse.json({
        unchanged: false,
        historyRevision: responseCoverageRevision,
        mensajes,
        pedido: {
          id: pedidoInfo.id,
          negocioNombre: pedidoInfo.negocioNombre,
          negocioSlug: pedidoInfo.negocioSlug,
          clienteNombre: pedidoInfo.clienteNombre,
          estado: pedidoInfo.estado,
          total: pedidoInfo.total,
          metodoEntrega: pedidoInfo.metodoEntrega,
          metodoPago: pedidoInfo.metodoPago,
        },
      })
    }

    // Semantic — always full, unconditionally (mount, coverage-token,
    // online, room-rejoin post-coverage, local foreground, and every old
    // client that never sends `mode=safety` at all).
    const pedidoInfo = await loadFullPedidoInfo(pedidoId)
    if (!pedidoInfo) {
      return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 })
    }

    const mensajesRaw = await db.chatMensaje.findMany({
      where: { pedidoId },
      orderBy: { fecha: "asc" },
      select: MENSAJE_FUENTE_SELECT,
    })
    // T7-F19-C3-A0: proyección con campos permitidos (nunca URLs de almacenamiento). Aplica primero el
    // enmascarado de 19-B0.2D1 (defensa en profundidad para cuentas eliminadas) y quita su adjunto.
    const mensajes = mensajesRaw.map(proyectarMensajeChat)

    // Mark messages from other parties as read — semantic only, never on a
    // safety path. P2-T04: atomic with the chatRevision bump, and ONLY
    // bumped when something actually changed (updateMany.count > 0) — a
    // no-op mark-read (nothing was unread) must never advance the revision.
    const otherRemitentes =
      userType === "cliente"
        ? ["vendedor"]
        : ["cliente"]

    await db.$transaction(async (tx) => {
      const markReadResult = await tx.chatMensaje.updateMany({
        where: {
          pedidoId,
          remitente: { in: otherRemitentes },
          leido: false,
        },
        data: { leido: true },
      })
      if (markReadResult.count > 0) {
        await tx.pedido.update({
          where: { id: pedidoId },
          data: { chatRevision: { increment: 1 } },
        })
      }
    })

    return NextResponse.json({
      mensajes,
      historyRevision: responseCoverageRevision,
      pedido: {
        id: pedidoInfo.id,
        negocioNombre: pedidoInfo.negocioNombre,
        negocioSlug: pedidoInfo.negocioSlug,
        clienteNombre: pedidoInfo.clienteNombre,
        estado: pedidoInfo.estado,
        total: pedidoInfo.total,
        metodoEntrega: pedidoInfo.metodoEntrega,
        metodoPago: pedidoInfo.metodoPago,
      },
    })
  } catch (error) {
    console.error("[Chat Mensajes GET] Error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}

// POST /api/chat/mensajes/[pedidoId] — Send a message
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string }> }
) {
  try {
    const { pedidoId } = await params
    const token = req.cookies.get("deligo_session")?.value
    if (!token) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 })
    }

    const session = await validateSession(token)
    if (!session) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 401 })
    }

    const { userId, userType } = session

    // Verify access
    const { access: hasAccess, reason: accessReason } = await verifyChatAccess(userId, userType, pedidoId)
    if (!hasAccess) {
      return NextResponse.json({ error: accessReason || "Sin acceso a este chat" }, { status: 403 })
    }

    // Get the pedido to check if it's still active
    const pedido = await db.pedido.findUnique({
      where: { id: pedidoId },
      select: {
        id: true,
        estado: true,
        clienteId: true,
        negocioId: true,
        negocioNombre: true,
        clienteNombre: true,
        metodoEntrega: true,
      },
    })

    if (!pedido) {
      return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 })
    }

    if (pedido.estado === "entregado" || pedido.estado === "cancelado") {
      return NextResponse.json(
        { error: "No se puede chatear en un pedido finalizado" },
        { status: 400 }
      )
    }

    // Rate limit chat messages
    const ip = getClientIp(req)
    const rl = checkRateLimit("chat", `${ip}:${userId}`)
    if (!rl.allowed) {
      return rateLimitResponse(rl, "Estás enviando mensajes muy rápido. Esperá un momento.")
    }

    const body = await req.json() as Record<string, unknown> | null
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Solicitud inválida" }, { status: 400 })
    }
    if (CAMPOS_ADJUNTO_URL.some((campo) => hasBodyValue(body[campo]))) {
      return NextResponse.json(
        { error: "Actualizá la app para enviar archivos", code: ADJUNTO_CHAT_ACTUALIZAR_APP },
        { status: 410 }
      )
    }
    const textoRecibido = body.texto

    if (textoRecibido !== undefined && textoRecibido !== null && typeof textoRecibido !== "string") {
      return NextResponse.json({ error: "Texto invalido" }, { status: 400 })
    }

    if (typeof textoRecibido !== "string" || !textoRecibido) {
      return NextResponse.json(
        { error: "El mensaje no puede estar vacío" },
        { status: 400 }
      )
    }

    // Escape de HTML y filtro de teléfonos (T7-F19-C3-D: el saneado único del chat, mismas reglas que antes).
    const { texto, telefonoFiltrado } = sanearTextoChat(textoRecibido)

    // T7-F19-C3-D: núcleo compartido de mensajes (el mismo del invitado). Bajo el bloqueo del pedido revalida la sesión
    // y la autoría de la cuenta, inserta el mensaje (autorTipo/autorRef, nunca proyectados) y sube chatRevision en la
    // MISMA transacción (P2-T04 MODEL_R, R-MUT-01): si la inserción falla la revisión no avanza, y viceversa. Sin clave
    // de idempotencia ni límites del núcleo: la cuenta conserva su límite en memoria. La revisión nunca va en el
    // payload realtime (CHAT_REALTIME_REVISION_PAYLOAD_CHANGED=NO); publish y push siguen estrictamente después del
    // commit. Un pedido que terminó entre la comprobación previa y el bloqueo responde el mismo 400 de siempre.
    const resultado = await crearMensajeChat({
      autoridad: autoridadCuenta({ token, userId, userType: userType as "cliente" | "negocio" }),
      pedidoId,
      texto,
      clave: null,
      limites: null,
    })
    switch (resultado.tipo) {
      case "ok":
        break
      case "cerrado":
        return NextResponse.json({ error: "No se puede chatear en un pedido finalizado" }, { status: 400 })
      case "sin_acceso":
        return NextResponse.json({ error: "Sin acceso a este chat" }, { status: 403 })
      default:
        throw new Error("Resultado inesperado del núcleo de mensajes")
    }
    const mensaje = await mensajeProyectado(resultado.mensajeId)
    if (!mensaje) throw new Error("Mensaje confirmado no encontrado")

    // Server-authoritative realtime broadcast: the message is already
    // persisted at this point, so a publish failure/timeout never turns an
    // already-successful send into an HTTP error (see publishRealtimeEvent's
    // typed, non-throwing result — its outcome is intentionally not
    // inspected below). The legacy `message-sent` relay in the Chat service
    // remains untouched as a fallback for stale PWAs/tabs still running the
    // browser-producer code path; both paths share the same dedupe key
    // (`chat.message.created:<mensaje.id>`), so at most one delivers.
    await publishRealtimeEvent({
      version: 1,
      type: "chat.message.created",
      eventId: mensaje.id,
      resourceId: pedidoId,
      occurredAt: mensaje.fecha,
      // T7-F19-C3-A0 (§3.7): el evento lleva exactamente la proyección permitida, nunca el modelo.
      payload: mensaje,
    })

    // Send push notification to the other party
    try {
      const senderName = userType === "cliente" ? pedido.clienteNombre : pedido.negocioNombre
      const messagePreview = texto.slice(0, 100)

      if (userType === "cliente" && pedido.negocioId) {
        // Client sent message → notify negocio.
        // P2-T44-R1P2: reservedPushEndpoints compartido con el fan-out PyR
        // de abajo — Negocio se envía PRIMERO (sin cambios de posición), gana
        // la precedencia determinista si comparte dispositivo con una
        // CuentaOperativa PyR (ver R1P1A §18.2).
        const reservedPushEndpoints = new Set<string>()
        const negocioData = await db.negocio.findUnique({
          where: { id: pedido.negocioId },
          select: { pushSubscription: true },
        })
        const chatPayload = chatMessageNotification(pedidoId, senderName, messagePreview, mensaje.id)
        await createNotification({
          userId: pedido.negocioId,
          userType: "negocio",
          tipo: "chat",
          titulo: chatPayload.title,
          cuerpo: chatPayload.body,
          pedidoId,
          negocioId: pedido.negocioId,
          // 19-B0.2E1: título/cuerpo embeben el nombre del Cliente y un
          // fragmento real de su mensaje — pedido.clienteId es el emisor real
          // (userType === "cliente" en esta rama).
          sourceClienteId: pedido.clienteId,
          pushSubscription: negocioData?.pushSubscription ?? null,
          pushPayload: chatPayload,
          cleanupExpired: { model: "negocio", id: pedido.negocioId },
          reservedPushEndpoints,
        })

        // Fan-out moderno a PyR (P2-T44-R1P2, gap G5) — SOLO cuando el
        // remitente real es el Cliente y el pedido no es de mesa (Salón/Mozo
        // no participan de chat, ver R1P0 §3.4). No cambia el modelo de chat
        // Cliente↔Negocio: PyR sigue siendo destinatario, nunca un
        // participante nuevo del hilo.
        if (pedido.metodoEntrega !== "mesa") {
          try {
            await notifyPyrChatMessage({
              pedidoId,
              negocioId: pedido.negocioId,
              senderName,
              messagePreview,
              reservedPushEndpoints,
            })
          } catch (pyrChatError) {
            console.error("[Push] Failed to send PyR chat notification:", safeErrorForLog(pyrChatError))
          }
        }
      } else if (userType === "negocio" && pedido.clienteId) {
        // Negocio sent message → notify cliente
        const clienteData = await db.cliente.findUnique({
          where: { id: pedido.clienteId },
          select: { pushSubscription: true },
        })
        const chatPayload = chatMessageNotification(pedidoId, senderName, messagePreview, mensaje.id)
        await createNotification({
          userId: pedido.clienteId,
          userType: "cliente",
          tipo: "chat",
          titulo: chatPayload.title,
          cuerpo: chatPayload.body,
          pedidoId,
          negocioId: pedido.negocioId,
          pushSubscription: clienteData?.pushSubscription ?? null,
          pushPayload: chatPayload,
          cleanupExpired: { model: "cliente", id: pedido.clienteId },
        })
      }

    } catch (pushError) {
      console.error("[Push] Failed to send chat notification:", safeErrorForLog(pushError))
    }

    return NextResponse.json({
      ok: true,
      mensaje,
      telefonoFiltrado,
    })
  } catch (error) {
    console.error("[Chat Mensajes POST] Error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
