import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { processPendingChatAttachmentDeletions } from "@/lib/chat-attachment-deletion"
import { ejecutarMantenimientoPrivado } from "@/lib/adjuntos-chat/mantenimiento"
import { borrarMensajesVacios, limpiarHeredadosVencidos } from "@/lib/adjuntos-chat/limpieza"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { purgarEvaluacionesVencidas } from "@/lib/cobertura-servicio"
import { purgarSesionesInvitadoVacias } from "@/lib/sesion-invitado"
import { purgarIntentosCompraInvitado } from "@/lib/intento-compra-invitado"
import { purgarAutenticacionesRecientes } from "@/lib/autenticacion-reciente"
import { correrRetencionInvitados, type Corrida } from "@/lib/retencion-invitados/ejecutor"

// ============================================
// GET/POST /api/chat/cleanup
// Deletes chat files (images & PDFs) from Cloudinary
// for messages older than 10 days.
// Called by cron job — requires a secret API key.
//
// Auth options:
//   Header: x-cleanup-secret <value>
//   Query:  ?secret=<value>
//
// Fails closed outside development: if CLEANUP_SECRET isn't configured,
// the endpoint is unavailable rather than silently open.
//
// 19-B0.2D1: además del cleanup histórico por antigüedad de abajo (sin
// cambios en su lógica/cadencia/umbral/selección), este endpoint ahora
// también reintenta el outbox durable de eliminación de cuenta
// (`ChatAttachmentDeletionJob`) — mismo secreto, mismo endpoint, para no
// crear un segundo cron. Un job que falla acá simplemente permanece para el
// próximo ciclo; nunca aborta el cleanup histórico ni viceversa.
//
// CHAT-HISTORICAL-ATTACHMENT-RETRY-1: el cleanup histórico de abajo ahora
// enruta el borrado físico por el MISMO outbox durable (nunca una segunda
// arquitectura) — antes intentaba `cloudinary.uploader.destroy(...)`
// directamente y limpiaba `imagenUrl`/`archivoUrl` sin importar si ese
// intento había fallado, perdiendo para siempre la única referencia
// necesaria para reintentar. Ahora, dentro de una transacción DB corta, se
// encola el job durable ANTES de limpiar los punteros — si el borrado físico
// falla, el job sigue disponible para el próximo ciclo de este mismo cron
// (o cualquier corrida futura de `processPendingChatAttachmentDeletions`),
// exactamente igual que ya garantiza la eliminación de cuenta.
// ============================================

const CLEANUP_DAYS = 10

// Shared cleanup logic — works with both GET and POST
async function runCleanup(req: NextRequest) {
  // Simple auth: require a secret to prevent unauthorized calls
  // Supports both header (x-cleanup-secret) and query param (?secret=)
  const headerSecret = req.headers.get("x-cleanup-secret")
  const querySecret = req.nextUrl.searchParams.get("secret")
  const providedSecret = headerSecret || querySecret

  const isDev = process.env.NODE_ENV === "development"
  const cleanupSecret = process.env.CLEANUP_SECRET

  if (!isDev && !cleanupSecret) {
    return NextResponse.json({ error: "No disponible" }, { status: 404 })
  }

  if (!isDev && providedSecret !== cleanupSecret) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 })
  }

  try {
    // ─────────────────────────────────────────────
    // Step 0: Retry pending outbox jobs (19-B0.2D1 — account deletion
    // attachments). Independiente del cleanup histórico de abajo: un fallo
    // acá no afecta al Step 1-4, y viceversa.
    // ─────────────────────────────────────────────
    const outboxResult = await processPendingChatAttachmentDeletions()
    console.log(
      `[Chat Cleanup] Outbox: processed=${outboxResult.processed} deleted=${outboxResult.deleted} failed=${outboxResult.failed}`
    )

    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - CLEANUP_DAYS)
    console.log(`[Chat Cleanup] Cutoff: ${cutoff.toISOString()}`)

    // ─────────────────────────────────────────────
    // T7-F19-C3-A1 (§3.10, §3.11, §3.13): retención antes que cualquier borrado. Cada paso decide con la regla única
    // de destino bajo el bloqueo de sus pedidos, en lotes de 256, y está aislado: un fallo de uno no frena a los demás
    // ni cambia la respuesta de los pasos históricos. Las respuestas sólo llevan conteos.
    // ─────────────────────────────────────────────
    const privado = await ejecutarMantenimientoPrivado(req.nextUrl.searchParams.get("reconciliar") === "1")

    // Steps 1-3 (heredados con URL pública, 10 días por mensaje): el job durable se encola ANTES de limpiar los
    // punteros, en la misma transacción, salvo retención vigente o en gracia; después, intento inmediato del outbox.
    const historico = await limpiarHeredadosVencidos()
    console.log(`[Chat Cleanup] Heredados: mensajes=${historico.mensajes} objetos=${historico.objetosEncolados}`)
    const historicalOutboxResult =
      historico.objetosEncolados > 0 ? await processPendingChatAttachmentDeletions() : null
    const deletedFiles = historicalOutboxResult?.deleted ?? 0
    const failedFiles = historicalOutboxResult?.failed ?? 0

    // Step 4: mensajes vacíos viejos, sin adjunto privado (NOT EXISTS, R-01) y sin retención, por lotes.
    const deletedEmptyCount = await borrarMensajesVacios()
    console.log(`[Chat Cleanup] Deleted ${deletedEmptyCount} empty messages`)

    // T7-F18-B/C/D (§16): retención de 180 días de las evaluaciones de
    // cobertura reutilizando ESTE mantenimiento periódico (sin un servicio
    // nuevo). Aislado: un fallo acá nunca afecta el cleanup de chat ni su
    // respuesta. La inserción también purga de forma oportunista.
    let coberturaEvaluacionesPurgadas: number | null = null
    try {
      coberturaEvaluacionesPurgadas = await purgarEvaluacionesVencidas(db)
    } catch (error) {
      console.error("[Cobertura] Purga de evaluaciones falló:", safeErrorForLog(error))
    }

    try {
      await purgarSesionesInvitadoVacias(db)
    } catch (error) {
      console.error("[Invitado] Purga de sesiones vacías falló:", safeErrorForLog(error))
    }

    try {
      await purgarIntentosCompraInvitado(db)
    } catch (error) {
      console.error("[Invitado] Purga de intentos vencidos falló:", safeErrorForLog(error))
    }

    // T7-F19-C6 etapa 4 (§2.2): evidencia de autenticación reciente registrada hace más de 24 h. Aislado.
    try {
      await purgarAutenticacionesRecientes(db)
    } catch (error) {
      console.error("[Reautenticacion] Purga de evidencias falló:", safeErrorForLog(error))
    }

    // T7-F19-C7 (diseño §5.4): retención de pedidos invitados. APAGADO por defecto: sólo lee su interruptor. Va al final, después del
    // borrado de adjuntos del que depende, y aislado. La respuesta sólo lleva cantidades.
    let retencionInvitados: Corrida | null = null
    try {
      retencionInvitados = await correrRetencionInvitados(db)
    } catch (error) {
      console.error("[Retención] La corrida falló:", safeErrorForLog(error))
    }

    return NextResponse.json({
      coberturaEvaluacionesPurgadas,
      retencionInvitados,
      success: true,
      outbox: outboxResult,
      cutoff: cutoff.toISOString(),
      messagesProcessed: historico.mensajes,
      filesDeleted: deletedFiles,
      filesFailed: failedFiles,
      emptyMessagesDeleted: deletedEmptyCount,
      adjuntosPrivados: privado,
    })
  } catch (error) {
    // Log the full error so it shows up in Railway logs
    console.error("[Chat Cleanup] Error:", safeErrorForLog(error))
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    )
  }
}

// Support both GET and POST so cron-job.org works with its default (GET)
export async function GET(req: NextRequest) {
  return runCleanup(req)
}

export async function POST(req: NextRequest) {
  return runCleanup(req)
}
