import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOperacionesScope, hasTerminalScope } from "@/lib/operaciones-terminal-access"
import { createNotification, chatMessageNotification } from "@/lib/push"
import { checkRateLimit } from "@/lib/rate-limit"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS } from "@/lib/order-transitions"
import { MENSAJE_FUENTE_SELECT, proyectarMensajePyrTerminal } from "@/lib/adjuntos-chat/proyeccion"
import { sha256Hex, TERMINAL_SESSION_COOKIE_NAME } from "@/lib/operaciones-terminal-auth"
import { autoridadTerminal } from "@/lib/adjuntos-chat/actores"
import { sanearTextoChat } from "@/lib/adjuntos-chat/admision"
import { publicarMensajeConfirmado } from "@/lib/adjuntos-chat/avisos"
import { crearMensajeChat } from "@/lib/adjuntos-chat/mensajes"

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" }

// Mensaje genérico de no-disponibilidad: no revela existencia, pertenencia ni estado interno.
const UNAVAILABLE_MESSAGE = "Este pedido ya no está disponible para mensajes. Volvé a Pedidos y reseñas."

// Límite fijo de mensajes devueltos (más recientes, en orden ascendente). El chat legacy no
// pagina; aquí se acota por seguridad/rendimiento. Documentado en CODEX_REPORT.
const MENSAJES_LIMIT = 200

// El chat legacy NO define un máximo real de longitud de texto; se introduce un tope seguro
// nuevo para la Terminal Operativa. Documentado en CODEX_REPORT.
const MAX_TEXTO_LEN = 2000

function badRequest(error = "Solicitud inválida") {
  return NextResponse.json({ ok: false, error }, { status: 400, headers: NO_STORE_HEADERS })
}

function forbidden() {
  return NextResponse.json(
    { ok: false, error: "Esta terminal no tiene permiso para realizar esa acción." },
    { status: 403, headers: NO_STORE_HEADERS }
  )
}

function conflict() {
  return NextResponse.json({ ok: false, error: UNAVAILABLE_MESSAGE }, { status: 409, headers: NO_STORE_HEADERS })
}

function unauthenticated() {
  return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401, headers: NO_STORE_HEADERS })
}

function tooManyRequests() {
  return NextResponse.json(
    { ok: false, error: "Demasiados intentos. Esperá un momento antes de volver a intentar." },
    { status: 429, headers: NO_STORE_HEADERS }
  )
}


// GET — Lee la conversación de un pedido PyR activo no-mesa. Marca como leídos los mensajes
// del cliente (best-effort). Negocio SIEMPRE desde el contexto seguro.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string }> }
) {
  try {
    // 401 sin sesión válida · 403 sin scope `pyr.mensajes.ver` (que implica área `pyr`).
    const auth = await requireOperacionesScope(req, "pyr.mensajes.ver")
    if (!auth.ok) return auth.response
    const ctx = auth.context
    const negocioId = ctx.negocio.id

    const { pedidoId } = await params

    // Pedido elegible: del negocio, no-mesa y activo. Cualquier otro caso → 409 genérico.
    const pedido = await db.pedido.findFirst({
      where: { id: pedidoId, negocioId, metodoEntrega: { not: "mesa" }, estado: { in: [...ESTADOS_ACTIVOS] } },
      select: { clienteNombre: true, estado: true, metodoEntrega: true },
    })
    if (!pedido) return conflict()

    // Mensajes: solo conversación cliente↔negocio (NUNCA `repartidor`), los más recientes
    // (límite fijo), devueltos en orden ascendente.
    const rows = await db.chatMensaje.findMany({
      where: { pedidoId, remitente: { in: ["cliente", "vendedor"] } },
      orderBy: [{ fecha: "desc" }, { id: "desc" }],
      take: MENSAJES_LIMIT,
      select: MENSAJE_FUENTE_SELECT,
    })
    // T7-F19-C3-A0 (§3.7): proyección con campos permitidos — id, remitente, texto, fecha y adjunto con metadatos y
    // un id opaco. Nunca imagenUrl/archivoUrl, publicId, storageKey ni clienteId; mensajes de cuentas eliminadas
    // enmascarados y sin adjunto.
    const mensajes = rows.reverse().map(proyectarMensajePyrTerminal)

    // Marcar como leídos SOLO los mensajes de cliente realmente devueltos (por `id`), para no
    // marcar mensajes llegados después del findMany que aún no se mostraron. Best-effort: un
    // fallo no impide mostrar la conversación.
    // P2-T04 Stage 3B (R-MUT-07): atómico con el bump de Pedido.chatRevision — sólo si
    // count>0 — para que el mismo invariant de MODEL_R que ya rige el mark-read del chat
    // principal (`/api/chat/mensajes/[pedidoId]`) también cubra este canal.
    const clienteMsgIds = mensajes.filter((m) => m.remitente === "cliente").map((m) => m.id)
    if (clienteMsgIds.length > 0) {
      try {
        await db.$transaction(async (tx) => {
          const result = await tx.chatMensaje.updateMany({
            where: { id: { in: clienteMsgIds }, pedidoId, remitente: "cliente", leido: false },
            data: { leido: true },
          })
          if (result.count > 0) {
            await tx.pedido.update({
              where: { id: pedidoId },
              data: { chatRevision: { increment: 1 } },
            })
          }
        })
      } catch {
        console.error("[OperacionesPyR] Falló al marcar mensajes como leídos")
      }
    }

    return NextResponse.json(
      {
        ok: true,
        terminal: { nombre: ctx.terminal.nombre },
        negocio: { nombre: ctx.negocio.nombre, colorPrincipal: ctx.negocio.colorPrincipal },
        pedido: {
          clienteNombre: pedido.clienteNombre,
          estado: pedido.estado,
          metodoEntrega: pedido.metodoEntrega,
        },
        capacidades: {
          puedeResponderMensajes: hasTerminalScope(ctx, "pyr.mensajes.responder"),
        },
        mensajes,
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch {
    console.error("[OperacionesPyR] Falló la carga de mensajes")
    return NextResponse.json(
      { ok: false, error: "Error del servidor" },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}

// POST — Envía un mensaje de texto como negocio en un pedido PyR activo no-mesa.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ pedidoId: string }> }
) {
  try {
    // 401 / 403 con scope de respuesta (que implica área `pyr`). Nunca confía en la UI.
    const auth = await requireOperacionesScope(req, "pyr.mensajes.responder")
    if (!auth.ok) return auth.response
    const ctx = auth.context
    if (!hasTerminalScope(ctx, "pyr.mensajes.responder")) return forbidden()
    const negocioId = ctx.negocio.id

    const { pedidoId } = await params

    // Body estricto: solo `{ texto: string }`. Cualquier clave extra → 400.
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest()
    const ALLOWED_KEYS = new Set(["texto"])
    if (Object.keys(body as Record<string, unknown>).some((key) => !ALLOWED_KEYS.has(key))) {
      return badRequest()
    }
    const rawTexto = (body as Record<string, unknown>).texto
    if (typeof rawTexto !== "string") return badRequest()
    const trimmed = rawTexto.trim()
    if (!trimmed) return badRequest("El mensaje no puede estar vacío")
    if (trimmed.length > MAX_TEXTO_LEN) return badRequest("El mensaje es demasiado largo")

    // Texto plano: escape de HTML + filtro de teléfonos (T7-F19-C3-D: el saneado único del chat, mismas reglas).
    const { texto } = sanearTextoChat(trimmed)
    if (!texto) return badRequest("El mensaje no puede estar vacío")

    // Rate limit reutilizando el tipo existente `chat`, con clave por terminal + pedido.
    const rl = checkRateLimit("chat", `${ctx.terminal.id}:${pedidoId}`)
    if (!rl.allowed) return tooManyRequests()

    const tokenCrudo = req.cookies.get(TERMINAL_SESSION_COOKIE_NAME)?.value
    if (!tokenCrudo) return unauthenticated()

    // T7-F19-C3-D: creación con el núcleo compartido de mensajes (el mismo del invitado y de la cuenta). Bloquea el
    // pedido FOR UPDATE y, bajo ese bloqueo, revalida la Terminal (activa, no revocada, scope pyr.mensajes.responder,
    // sesión vigente, negocio aprobado) y el pedido (del negocio, no-mesa, en uno de los estados activos canónicos de
    // PyR, PYR_ACTIVE_ESTADOS_NO_MESA); inserta el mensaje y sube chatRevision en la MISMA transacción (P2-T04 R-MUT-06).
    // Una transición de estado que ganó antes deja el pedido fuera de los estados activos → ningún mensaje; si gana el
    // POST, la transición espera al commit. Cambio intencional de C3-D: los estados admitidos pasan de los cuatro
    // literales anteriores a los seis canónicos (se suman aceptado y esperando_repartidor), igual que el GET y los
    // adjuntos de esta misma Terminal.
    const resultado = await crearMensajeChat({
      autoridad: autoridadTerminal({ tokenHash: sha256Hex(tokenCrudo), terminalId: ctx.terminal.id, negocioId }),
      pedidoId,
      texto,
      clave: null,
      limites: null,
    })
    if (resultado.tipo !== "ok") {
      if (resultado.tipo !== "sin_acceso" && resultado.tipo !== "cerrado") throw new Error("Resultado inesperado del núcleo de mensajes")
      // Ningún mensaje. Terminal revocada o sin scope → su respuesta de acceso; si sigue vigente, el pedido
      // inexistente / ajeno / de mesa / finalizado responde el 409 genérico de siempre, sin distinguir el motivo.
      const reauth = await requireOperacionesScope(req, "pyr.mensajes.responder")
      if (!reauth.ok) return reauth.response
      return hasTerminalScope(reauth.context, "pyr.mensajes.responder") ? conflict() : forbidden()
    }
    const created = { mensajeId: resultado.mensajeId, clienteId: resultado.pedido.clienteId, negocioNombre: resultado.pedido.negocioNombre }

    // T7-F19-C3-D: evento realtime después del commit, con la proyección permitida y el contrato de la cuenta
    // (best-effort: nunca cambia la respuesta confirmada).
    await publicarMensajeConfirmado(created.mensajeId)

    // Notificación al cliente reutilizando el flujo de chat existente (best-effort), SOLO
    // después de confirmar la creación del mensaje.
    if (created.clienteId) {
      try {
        const cliente = await db.cliente.findUnique({
          where: { id: created.clienteId },
          select: { pushSubscription: true },
        })
        const payload = chatMessageNotification(pedidoId, created.negocioNombre, texto.slice(0, 100))
        await createNotification({
          userId: created.clienteId,
          userType: "cliente",
          tipo: "chat",
          titulo: payload.title,
          cuerpo: payload.body,
          pedidoId,
          negocioId,
          pushSubscription: cliente?.pushSubscription ?? null,
          pushPayload: payload,
          cleanupExpired: { model: "cliente", id: created.clienteId },
        })
      } catch {
        console.error("[OperacionesPyR] Falló una notificación de chat")
      }
    }

    return NextResponse.json({ ok: true, mensaje: { id: created.mensajeId } }, { headers: NO_STORE_HEADERS })
  } catch {
    console.error("[OperacionesPyR] Falló el envío de mensaje")
    return NextResponse.json(
      { ok: false, error: "Error del servidor" },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
