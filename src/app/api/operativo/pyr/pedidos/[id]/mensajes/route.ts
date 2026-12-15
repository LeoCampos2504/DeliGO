import { NextRequest, NextResponse } from "next/server"
import { OPERATIONAL_SESSION_COOKIE_NAME } from "@/lib/auth"
import { db } from "@/lib/db"
import { noStore, resolveOperativoAreaForSlug } from "@/lib/operativo-mozo"
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { createNotification, chatMessageNotification } from "@/lib/push"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { PYR_ACTIVE_ESTADOS_NO_MESA as ESTADOS_ACTIVOS_NO_MESA } from "@/lib/order-transitions"
import { MENSAJE_FUENTE_SELECT, proyectarMensajePyrPersonal } from "@/lib/adjuntos-chat/proyeccion"
import { autoridadPersonal } from "@/lib/adjuntos-chat/actores"
import { sanearTextoChat } from "@/lib/adjuntos-chat/admision"
import { publicarMensajeConfirmado } from "@/lib/adjuntos-chat/avisos"
import { crearMensajeChat } from "@/lib/adjuntos-chat/mensajes"

// ============================================
// DeliGO Operaciones - PyR personal: mensajes de un pedido activo
// ============================================
// Identidad: EXCLUSIVAMENTE cuenta personal (deligo_operativo_session) via
// resolveOperativoAreaForSlug(..., "pyr"). No usa cookie/APIs/scopes de terminal
// (requireOperacionesScope/hasTerminalScope quedan fuera). Con slug como query param
// tecnico, mismo patron que el resto de los endpoints personales de PyR. El negocio se
// deriva SIEMPRE del contexto seguro (auth.negocio.id); el slug/id nunca autorizan por si
// solos. Alcance de pedido IDENTICO al listado (GET /api/operativo/pyr/pedidos): mismo
// negocioId, metodoEntrega != "mesa", mismo conjunto de estados activos. Un pedido fuera de
// ese alcance responde 404 generico (no revela si existe en otro negocio, es de mesa o ya
// esta finalizado).
//
// GET: solo lectura de la conversacion cliente<->negocio (nunca "repartidor"), orden
// estable ascendente (fecha, id), limite fijo de mensajes devueltos. Los adjuntos se
// exponen SOLO como metadata (disponible/tipo/nombre); la URL cruda de storage nunca se
// devuelve - ver route.ts de mensajes/[messageId]/adjunto para el acceso autorizado.
//
// POST: unica mutacion permitida, mensaje de texto plano del personal PyR hacia el
// cliente (remitente "vendedor", igual que ya usa el negocio de cuenta completa y la
// Terminal Operativa - no es un valor nuevo de negocio). Reutiliza EXACTAMENTE, sin
// reimplementar: el rate limit "chat" existente (src/lib/rate-limit.ts), la notificacion
// push existente al cliente (chatMessageNotification/createNotification de src/lib/push.ts)
// y el saneado unico del chat (sanearTextoChat: escape HTML + filtro de telefonos). T7-F19-C3-D:
// la escritura pasa por el nucleo compartido de mensajes (crearMensajeChat con autoridadPersonal),
// que bloquea el pedido y revalida la autoridad bajo ese bloqueo en la misma transaccion que crea
// el mensaje; un pedido que se finaliza entre la lectura y la escritura no permite crear un mensaje.
// Despues del commit publica el evento realtime con la proyeccion permitida.

// Limite fijo y seguro de mensajes devueltos (sin paginacion de cliente en esta etapa).
// Mismo valor que ya usa la Terminal Operativa PyR para esta misma conversacion.
const MENSAJES_LIMIT = 200

// El chat de cuenta completa (cliente/negocio) no define un maximo real de longitud; la
// Terminal Operativa PyR introdujo este tope seguro para esta misma conversacion. Se
// reutiliza el mismo valor para el personal PyR, por ser la misma conversacion.
const MAX_TEXTO_LEN = 2000

function badRequest(error = "Solicitud invalida") {
  return noStore(NextResponse.json({ ok: false, error }, { status: 400 }))
}

function notFound() {
  return noStore(NextResponse.json({ ok: false, error: "Pedido no disponible" }, { status: 404 }))
}

// Misma respuesta de acceso que el GET (401 sin sesión, 403 con su estado) para la revalidación del POST.
function authDenied(auth: { status: number; state: string; clearSession?: boolean }) {
  const response = NextResponse.json(
    { ok: false, estado: auth.state, error: auth.status === 401 ? "No autenticado" : "Acceso no disponible" },
    { status: auth.status }
  )
  if (auth.clearSession) response.cookies.delete(OPERATIONAL_SESSION_COOKIE_NAME)
  return noStore(response)
}

// GET - Lee la conversacion de un pedido PyR activo no-mesa (solo lectura).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: pedidoId } = await params
    const slug = req.nextUrl.searchParams.get("slug")?.trim()
    if (!slug) return badRequest("Slug requerido")

    // 401 sin sesion - 403 area_no_habilitada (area efectiva != pyr) - 403 acceso_no_disponible.
    const auth = await resolveOperativoAreaForSlug(req, slug, "pyr")
    if (!auth.ok) {
      const response = NextResponse.json(
        {
          ok: false,
          estado: auth.state,
          error: auth.status === 401 ? "No autenticado" : "Acceso no disponible",
        },
        { status: auth.status }
      )
      if (auth.clearSession) {
        response.cookies.delete(OPERATIONAL_SESSION_COOKIE_NAME)
      }
      return noStore(response)
    }

    const negocioId = auth.negocio.id

    // Mismo alcance exacto que el listado de pedidos activos: fuera de ese alcance, 404
    // generico sin distinguir motivo (otro negocio, de mesa, o ya no activo).
    const pedido = await db.pedido.findFirst({
      where: {
        id: pedidoId,
        negocioId,
        metodoEntrega: { not: "mesa" },
        estado: { in: [...ESTADOS_ACTIVOS_NO_MESA] },
      },
      select: { id: true, estado: true, metodoEntrega: true, clienteNombre: true },
    })
    if (!pedido) return notFound()

    // Conversacion cliente<->negocio unicamente (nunca "repartidor"). Se traen los mas
    // recientes (orden desc + limite) y se revierte a ascendente para mostrar - mismo
    // patron ya usado por la Terminal Operativa PyR para esta misma conversacion.
    const rows = await db.chatMensaje.findMany({
      where: { pedidoId, remitente: { in: ["cliente", "vendedor"] } },
      orderBy: [{ fecha: "desc" }, { id: "desc" }],
      take: MENSAJES_LIMIT,
      select: MENSAJE_FUENTE_SELECT,
    })
    // T7-F19-C3-A0 (§3.7): proyección con campos permitidos (sin URLs de almacenamiento ni clienteId; mensajes de
    // cuentas eliminadas enmascarados y sin adjunto).
    const mensajes = rows.reverse().map(proyectarMensajePyrPersonal)

    // Marcar como leidos SOLO los mensajes de cliente realmente devueltos (best-effort; un
    // fallo no impide mostrar la conversacion).
    // P2-T04 Stage 3B (R-MUT-07): atomico con el bump de Pedido.chatRevision — solo si
    // count>0 — mismo invariant de MODEL_R que ya rige el mark-read del chat principal.
    const clienteMsgIds = rows.filter((m) => m.remitente === "cliente" && !m.leido).map((m) => m.id)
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
        console.error("[OperativoPyR] Fallo al marcar mensajes como leidos")
      }
    }

    return noStore(
      NextResponse.json({
        ok: true,
        pedido: {
          id: pedido.id,
          estado: pedido.estado,
          metodoEntrega: pedido.metodoEntrega,
          clienteNombre: pedido.clienteNombre,
        },
        mensajes,
      })
    )
  } catch (error) {
    console.error("[OperativoPyR] Error loading mensajes:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500 }))
  }
}

// POST - Envia un mensaje de texto como negocio en un pedido PyR activo no-mesa. Unica
// mutacion permitida en este archivo: no hay envio de archivos por parte del personal.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: pedidoId } = await params
    const slug = req.nextUrl.searchParams.get("slug")?.trim()
    if (!slug) return badRequest("Slug requerido")

    const auth = await resolveOperativoAreaForSlug(req, slug, "pyr")
    if (!auth.ok) {
      const response = NextResponse.json(
        {
          ok: false,
          estado: auth.state,
          error: auth.status === 401 ? "No autenticado" : "Acceso no disponible",
        },
        { status: auth.status }
      )
      if (auth.clearSession) {
        response.cookies.delete(OPERATIONAL_SESSION_COOKIE_NAME)
      }
      return noStore(response)
    }

    const negocioId = auth.negocio.id

    // Body estricto: solo { mensaje: string }. Cualquier clave extra -> 400. El emisor
    // nunca se acepta del cliente: el servidor siempre crea el mensaje como "vendedor".
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest()
    const ALLOWED_KEYS = new Set(["mensaje"])
    if (Object.keys(body as Record<string, unknown>).some((key) => !ALLOWED_KEYS.has(key))) {
      return badRequest()
    }
    const rawMensaje = (body as Record<string, unknown>).mensaje
    if (typeof rawMensaje !== "string") return badRequest()
    const trimmed = rawMensaje.trim()
    if (!trimmed) return badRequest("El mensaje no puede estar vacio")
    if (trimmed.length > MAX_TEXTO_LEN) return badRequest("El mensaje es demasiado largo")

    // Escape de HTML + filtro de telefonos (T7-F19-C3-D: el saneado unico del chat, mismas reglas).
    const { texto } = sanearTextoChat(trimmed)
    if (!texto) return badRequest("El mensaje no puede estar vacio")

    // Rate limit reutilizando el tipo existente "chat" (30/min), clave por cuenta personal
    // + pedido (equivalente a la clave por terminal + pedido que ya usa la Terminal
    // Operativa para esta misma conversacion).
    const rl = checkRateLimit("chat", `${auth.cuenta.id}:${pedidoId}`)
    if (!rl.allowed) {
      return noStore(rateLimitResponse(rl, "Estas enviando mensajes muy rapido. Espera un momento."))
    }

    const token = req.cookies.get(OPERATIONAL_SESSION_COOKIE_NAME)?.value
    if (!token) return authDenied({ status: 401, state: "sin_sesion" })

    // T7-F19-C3-D: creacion con el nucleo compartido de mensajes (el mismo del invitado, la cuenta y la Terminal).
    // Bloquea el pedido FOR UPDATE y, bajo ese bloqueo, revalida la cuenta personal (sesion operativa vigente, cuenta
    // activa, empleado activo del negocio con area efectiva pyr, negocio aprobado con empleados activos) y el pedido
    // (del negocio, no-mesa, en uno de los estados activos canonicos de PyR, PYR_ACTIVE_ESTADOS_NO_MESA); inserta el
    // mensaje y sube chatRevision en la MISMA transaccion (P2-T04 R-MUT-06). Cambio intencional de C3-D: los estados
    // admitidos pasan de los cuatro literales anteriores a los seis canonicos (se suman aceptado y
    // esperando_repartidor), igual que el GET, el listado y los adjuntos del personal PyR.
    const resultado = await crearMensajeChat({
      autoridad: autoridadPersonal({ token, cuentaId: auth.cuenta.id, empleadoId: auth.empleado.id, negocioId }),
      pedidoId,
      texto,
      clave: null,
      limites: null,
    })
    if (resultado.tipo !== "ok") {
      if (resultado.tipo !== "sin_acceso" && resultado.tipo !== "cerrado") throw new Error("Resultado inesperado del nucleo de mensajes")
      // Ningun mensaje. Sesion perdida o area retirada → su respuesta de acceso (401/403); si la autoridad personal
      // sigue vigente, el pedido inexistente / ajeno / de mesa / finalizado responde el 404 generico de siempre.
      const reauth = await resolveOperativoAreaForSlug(req, slug, "pyr")
      return reauth.ok ? notFound() : authDenied(reauth)
    }
    const created = { mensajeId: resultado.mensajeId, clienteId: resultado.pedido.clienteId, negocioNombre: resultado.pedido.negocioNombre }

    // T7-F19-C3-D: evento realtime despues del commit, con la proyeccion permitida y el contrato de la cuenta
    // (best-effort: nunca cambia la respuesta confirmada).
    await publicarMensajeConfirmado(created.mensajeId)

    // Notificacion al cliente reutilizando EXACTAMENTE el mismo flujo de chat existente
    // (best-effort, nunca bloquea la respuesta ya confirmada).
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
        console.error("[OperativoPyR] Fallo una notificacion de chat")
      }
    }

    return noStore(NextResponse.json({ ok: true, mensaje: { id: created.mensajeId } }))
  } catch (error) {
    console.error("[OperativoPyR] Error al enviar mensaje:", safeErrorForLog(error))
    return noStore(NextResponse.json({ ok: false, error: "Error del servidor" }, { status: 500 }))
  }
}
