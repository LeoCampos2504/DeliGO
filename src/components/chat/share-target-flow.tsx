"use client"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { FileText, ImageIcon, Loader2, CheckCircle2, AlertTriangle, Send, ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/shared/logo"
import { cn, statusLabel, timeAgo } from "@/lib/utils"
import { EstadoPedidoIcono } from "@/components/shared/estado-pedido-icono"
import { toast } from "sonner"
import { getPendingShare, deletePendingShare, type PendingShare } from "@/lib/share-target-store"
import { enviarAdjuntoPrivado, nuevaClaveIdempotencia } from "@/lib/adjuntos-chat/cliente"
import { enviarAdjuntoInvitado } from "@/lib/chat-invitado-cliente"

// ============================================
// Bugfix-4C: flujo común de "recibir comprobante compartido desde una app
// externa" para las 3 PWA con chat (Cliente, Negocio, Operaciones).
// ============================================
// Nunca envía nada automáticamente: siempre requiere que el usuario elija un
// chat/pedido exacto y confirme explícitamente. El archivo compartido vive
// solo en IndexedDB del navegador (ver src/lib/share-target-store.ts y el
// handler duplicado en public/sw.js) hasta ese momento.
//
// T7-F19-C3-C: en la PWA Cliente también se ofrecen los pedidos invitados
// activos de este navegador (sección «Pedidos como invitado»), con o sin
// cuenta. Se envían por la ruta privada invitada (cookie invitada, nunca la de
// cuenta); la familia de cada destino es fija y nunca se reintenta con la otra.
// Con las dos familias, la lista muestra dos secciones separadas («Pedidos de
// tu cuenta» y «Pedidos como invitado»), cada una con su propio tope. «Ir al
// chat» abre la conversación del pedido elegido: la de la cuenta por `?chat=`
// (ChatProvider) y la invitada por `?chatInvitado=` (detalle invitado + hoja).

type Role = "cliente" | "negocio" | "operaciones"

export interface ChatTarget {
  pedidoId: string
  label: string
  sublabel: string
  estado: string
  /** T7-F19-C3-C: pedido invitado de este navegador (ruta invitada). */
  invitado?: boolean
}

type Phase =
  | { kind: "loading" }
  | { kind: "unsupported" }
  | { kind: "rejected" }
  | { kind: "missing" }
  | { kind: "ready"; share: PendingShare; targets: ChatTarget[] }
  | { kind: "no-session" }
  | { kind: "error" }
  | { kind: "sending"; share: PendingShare; pedidoId: string }
  | { kind: "sent"; pedidoId: string; invitado?: boolean }

const MAX_TARGETS = 50

async function loadTargets(role: Role): Promise<{ ok: true; targets: ChatTarget[] } | { ok: false; noSession: boolean }> {
  if (role === "operaciones") {
    const res = await fetch("/api/operaciones/pyr/mensajes", { cache: "no-store" })
    if (res.status === 401) return { ok: false, noSession: true }
    if (!res.ok) return { ok: false, noSession: false }
    const data = await res.json().catch(() => null)
    if (!data || !data.ok || !Array.isArray(data.pedidos)) return { ok: false, noSession: false }
    const targets: ChatTarget[] = data.pedidos.slice(0, MAX_TARGETS).map((p: { id: string; clienteNombre: string | null; estado: string; fecha: string }) => ({
      pedidoId: p.id,
      label: p.clienteNombre || "Cliente",
      sublabel: `${statusLabel(p.estado)} · ${timeAgo(new Date(p.fecha))}`,
      estado: p.estado,
    }))
    return { ok: true, targets }
  }

  // P2-T18-BLOCKER-AUTH2-R13-R2 (F-P2-T18-AUTH02): selector explícito de
  // familia — mismo transporte ?actorFamily= ya certificado en Fase 2,
  // requerido para que /api/chat/conversaciones resuelva sin ambigüedad
  // bajo 2+ cookies de familia coexistiendo. `role` es "cliente"/"negocio"
  // en este punto (la rama "operaciones" ya retornó arriba).
  const pendientesInvitado = role === "cliente" ? loadGuestTargets() : Promise.resolve<ChatTarget[] | null>([])
  const res = await fetch(`/api/chat/conversaciones?actorFamily=${role}`, { cache: "no-store" })
  const invitados = await pendientesInvitado
  // Sin cuenta (o con error de la cuenta) se ofrecen igual los pedidos invitados, si los hay.
  if (!res.ok) {
    if (invitados && invitados.length > 0) return { ok: true, targets: invitados }
    return res.status === 401 ? { ok: false, noSession: true } : { ok: false, noSession: false }
  }
  const data = await res.json().catch(() => null)
  if (!data || !Array.isArray(data.conversations)) return { ok: false, noSession: false }
  const targets: ChatTarget[] = data.conversations.slice(0, MAX_TARGETS).map((c: {
    pedidoId: string
    negocioNombre: string
    clienteNombre: string
    estado: string
    fecha: string
  }) => ({
    pedidoId: c.pedidoId,
    label: role === "cliente" ? c.negocioNombre : c.clienteNombre,
    sublabel: `${statusLabel(c.estado)} · ${timeAgo(new Date(c.fecha))}`,
    estado: c.estado,
  }))
  // Cada familia con su tope: los pedidos invitados nunca quedan fuera porque la cuenta tenga muchas conversaciones.
  return { ok: true, targets: [...targets, ...(invitados ?? [])] }
}

/** Enlace a la conversación invitada de un pedido: abre su detalle en «Mis pedidos» con la hoja del chat. */
export function enlaceChatInvitado(pedidoId: string): string {
  return `/cliente/mis-pedidos?pestana=invitado&chatInvitado=${encodeURIComponent(pedidoId)}`
}

// T7-F19-C3-C: pedidos invitados ACTIVOS de este navegador (primera página del listado invitado; sólo la cookie
// invitada). null si no se pudieron leer: no bloquea los chats de la cuenta.
async function loadGuestTargets(): Promise<ChatTarget[] | null> {
  try {
    const res = await fetch("/api/invitado/pedidos", { cache: "no-store", credentials: "same-origin" })
    if (!res.ok) return null
    const data = await res.json().catch(() => null) as { activos?: unknown } | null
    if (!data || !Array.isArray(data.activos)) return null
    return (data.activos as Array<{ id: string; negocioNombre: string; codigo: string; estado: string; fecha: string }>).slice(0, MAX_TARGETS).map((p) => ({
      pedidoId: p.id,
      label: `${p.negocioNombre} (invitado)`,
      sublabel: `#${p.codigo} · ${statusLabel(p.estado)} · ${timeAgo(new Date(p.fecha))}`,
      estado: p.estado,
      invitado: true,
    }))
  } catch {
    return null
  }
}

// T7-F19-C3-A1: clave de idempotencia estable por archivo compartido y pedido destino: un reintento (automático o del
// usuario) nunca duplica el mensaje.
const clavesEnvio = new Map<string, string>()
function claveEnvio(shareToken: string, pedidoId: string): string {
  const id = `${shareToken}:${pedidoId}`
  let clave = clavesEnvio.get(id)
  if (!clave) {
    clave = nuevaClaveIdempotencia()
    clavesEnvio.set(id, clave)
  }
  return clave
}

async function sendToTarget(role: Role, target: ChatTarget, share: PendingShare): Promise<{ ok: true } | { ok: false; error: string }> {
  const pedidoId = target.pedidoId
  const file = new File([share.blob], share.name, { type: share.type })
  const clave = claveEnvio(share.token, pedidoId)

  if (role === "cliente" && target.invitado) {
    const res = await enviarAdjuntoInvitado({ pedidoId, archivo: file, clave })
    if (res.ok) return { ok: true }
    return { ok: false, error: res.mensaje }
  }

  if (role === "operaciones") {
    const res = await enviarAdjuntoPrivado({
      url: `/api/operaciones/pyr/mensajes/${encodeURIComponent(pedidoId)}/adjunto`,
      archivo: file,
      clave,
    })
    if (res.ok) return { ok: true }
    return { ok: false, error: res.error || "No se pudo enviar el archivo." }
  }

  // Cliente / Negocio: la misma ruta privada que usa ChatView (subida y vínculo atómico en una sola solicitud; nunca
  // una URL de almacenamiento). P2-T18-BLOCKER-AUTH2-R13-R2 (F-P2-T18-AUTH02) y F-T7-02: selector explícito de familia
  // (el rol de esta PWA: cliente o negocio), requerido bajo 2+ cookies de familia. Nunca se reintenta con otra sesión:
  // un 401/403 se muestra tal cual y el archivo sigue disponible para reintentar con la misma clave.
  const msgRes = await enviarAdjuntoPrivado({
    url: `/api/chat/mensajes/${encodeURIComponent(pedidoId)}/adjunto?actorFamily=${role}`,
    archivo: file,
    clave,
  })
  if (!msgRes.ok) return { ok: false, error: msgRes.error || "No se pudo enviar el archivo." }
  return { ok: true }
}

export function ShareTargetFlow({ role }: { role: Role }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [phase, setPhase] = useState<Phase>({ kind: "loading" })
  const [selectedPedidoId, setSelectedPedidoId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function run() {
      const shareToken = searchParams.get("share")
      const unsupported = searchParams.get("unsupported") === "1"
      const rejected = searchParams.get("rejected") === "1"

      if (unsupported) {
        if (!cancelled) setPhase({ kind: "unsupported" })
        return
      }
      if (rejected) {
        if (!cancelled) setPhase({ kind: "rejected" })
        return
      }
      if (!shareToken) {
        if (!cancelled) setPhase({ kind: "missing" })
        return
      }

      const share = await getPendingShare(shareToken)
      if (cancelled) return
      if (!share) {
        setPhase({ kind: "missing" })
        return
      }

      const result = await loadTargets(role)
      if (cancelled) return
      if (!result.ok) {
        setPhase(result.noSession ? { kind: "no-session" } : { kind: "error" })
        return
      }

      setPhase({ kind: "ready", share, targets: result.targets })
    }

    run()

    return () => {
      cancelled = true
    }
  }, [role, searchParams])

  const handleConfirm = async () => {
    if (phase.kind !== "ready" || !selectedPedidoId) return
    const { share } = phase
    const target = phase.targets.find((t) => t.pedidoId === selectedPedidoId)
    if (!target) return
    setPhase({ kind: "sending", share, pedidoId: selectedPedidoId })

    try {
      const result = await sendToTarget(role, target, share)
      if (!result.ok) {
        toast.error(result.error)
        setPhase({ kind: "ready", share, targets: (phase as Extract<Phase, { kind: "ready" }>).targets })
        return
      }
      await deletePendingShare(share.token)
      toast.success("Comprobante enviado")
      setPhase({ kind: "sent", pedidoId: selectedPedidoId, invitado: target.invitado === true })
    } catch {
      toast.error("No se pudo enviar el archivo. Intentá de nuevo.")
      setPhase({ kind: "ready", share, targets: (phase as Extract<Phase, { kind: "ready" }>).targets })
    }
  }

  const goToChat = (pedidoId: string, invitado = false) => {
    if (invitado) {
      // T7-F19-C3-C: la conversación invitada de ESE pedido (detalle invitado con la hoja del chat abierta).
      router.push(enlaceChatInvitado(pedidoId))
    } else if (role === "operaciones") {
      router.push(`/operaciones/pyr/mensajes/${pedidoId}`)
    } else {
      // Bugfix-4A: el ChatProvider global ya sabe abrir el chat exacto
      // cuando la URL trae `?chat=<pedidoId>`.
      router.push(`/${role}?chat=${pedidoId}`)
    }
  }

  return (
    <main className="min-h-dvh bg-background flex flex-col">
      <header className="sticky top-0 z-30 bg-background/95 backdrop-blur-md border-b border-border/50">
        <div className="max-w-lg mx-auto px-4 py-3 flex items-center gap-2">
          <Logo size="sm" />
          <span className="text-sm font-semibold">Adjuntar comprobante</span>
        </div>
      </header>

      <div className="flex-1 max-w-lg w-full mx-auto px-4 py-6">
        {phase.kind === "loading" && (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Cargando…</p>
          </div>
        )}

        {(phase.kind === "unsupported" || phase.kind === "missing") && (
          <FallbackMessage
            title={phase.kind === "unsupported" ? "No se pudo recibir el archivo compartido" : "No hay ningún archivo para adjuntar"}
            description={
              phase.kind === "unsupported"
                ? "Tu dispositivo no permite compartir archivos directamente hacia esta app. Abrí el chat correspondiente y usá el botón Adjuntar comprobante."
                : "El enlace compartido ya no está disponible (puede haber vencido). Abrí el chat correspondiente y usá el botón Adjuntar comprobante."
            }
          />
        )}

        {phase.kind === "rejected" && (
          <FallbackMessage
            title="Ese archivo no se puede compartir"
            description="Solo se aceptan PDF, JPG, PNG o WEBP, hasta 10MB (imágenes) o 5MB (PDF). Probá compartir de nuevo con un archivo permitido, o adjuntalo manualmente desde el chat."
          />
        )}

        {phase.kind === "no-session" && (
          <FallbackMessage
            title="Iniciá sesión para continuar"
            description="Necesitás iniciar sesión en DeliGO para elegir un chat y enviar el comprobante."
          />
        )}

        {phase.kind === "error" && (
          <FallbackMessage
            title="No se pudo cargar tus chats"
            description="Revisá tu conexión e intentá de nuevo, o adjuntá el archivo manualmente desde el chat."
          />
        )}

        {(phase.kind === "ready" || phase.kind === "sending") && (
          <div className="space-y-4">
            <FilePreviewCard share={phase.share} />

            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
              <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                El archivo todavía no fue enviado. Elegí el chat exacto y confirmá.
              </p>
            </div>

            {phase.kind === "ready" && phase.targets.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-6">
                No tenés chats disponibles en este momento.
              </p>
            )}

            {phase.kind === "ready" && phase.targets.length > 0 && (
              <RadioGroup value={selectedPedidoId ?? undefined} onValueChange={setSelectedPedidoId}>
                <div className="space-y-4">
                  {gruposDestino(phase.targets).map((grupo) => (
                    <section key={grupo.id} data-familia={grupo.id} aria-labelledby={grupo.titulo ? `destinos-${grupo.id}` : undefined} className="space-y-2">
                      {grupo.titulo && (
                        <h2 id={`destinos-${grupo.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          {grupo.titulo}
                        </h2>
                      )}
                      {grupo.targets.map((target) => (
                        <Label
                          key={target.pedidoId}
                          htmlFor={`target-${target.pedidoId}`}
                          className={cn(
                            "flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors",
                            selectedPedidoId === target.pedidoId ? "border-primary bg-primary/5" : "border-border/50 hover:bg-muted/40"
                          )}
                        >
                          <RadioGroupItem value={target.pedidoId} id={`target-${target.pedidoId}`} />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold truncate">{target.label}</p>
                            <p className="flex items-center gap-1 text-xs text-muted-foreground"><EstadoPedidoIcono estado={target.estado} className="h-3 w-3" />{target.sublabel}</p>
                          </div>
                        </Label>
                      ))}
                    </section>
                  ))}
                </div>
              </RadioGroup>
            )}

            <Button
              className="w-full rounded-xl gap-2 font-semibold"
              disabled={!selectedPedidoId || phase.kind === "sending"}
              onClick={handleConfirm}
            >
              {phase.kind === "sending" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Enviar al chat seleccionado
            </Button>
          </div>
        )}

        {phase.kind === "sent" && (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <p className="text-sm font-semibold">Comprobante enviado</p>
            <Button className="rounded-xl gap-2 font-semibold" onClick={() => goToChat(phase.pedidoId, phase.invitado === true)}>
              Ir al chat
            </Button>
          </div>
        )}
      </div>
    </main>
  )
}

// T7-F19-C3-C: secciones de destinos. Sólo la cuenta (o Negocio/Operaciones): una lista sin título, como antes. Con
// pedidos invitados, la sección invitada lleva siempre su título y, si también hay cuenta, la de la cuenta el suyo.
export function gruposDestino(targets: ChatTarget[]): Array<{ id: "cuenta" | "invitado"; titulo: string | null; targets: ChatTarget[] }> {
  const cuenta = targets.filter((t) => !t.invitado)
  const invitado = targets.filter((t) => t.invitado)
  if (invitado.length === 0) return [{ id: "cuenta", titulo: null, targets: cuenta }]
  return [
    ...(cuenta.length > 0 ? [{ id: "cuenta" as const, titulo: "Pedidos de tu cuenta", targets: cuenta }] : []),
    { id: "invitado" as const, titulo: "Pedidos como invitado", targets: invitado },
  ]
}

function FallbackMessage({ title, description }: { title: string; description: string }) {
  const router = useRouter()
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-muted text-muted-foreground">
        <AlertTriangle className="h-7 w-7" />
      </div>
      <p className="text-sm font-semibold max-w-xs">{title}</p>
      <p className="text-xs text-muted-foreground max-w-xs">{description}</p>
      <Button variant="outline" className="rounded-xl gap-2 font-semibold" onClick={() => router.back()}>
        <ArrowLeft className="h-4 w-4" />
        Volver
      </Button>
    </div>
  )
}

function FilePreviewCard({ share }: { share: PendingShare }) {
  const isPdf = share.type === "application/pdf"
  const sizeLabel = share.size >= 1024 * 1024
    ? `${(share.size / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(share.size / 1024))} KB`

  return (
    <Card className="border-border/50">
      <CardContent className="p-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
          {isPdf ? <FileText className="h-5 w-5 text-primary" /> : <ImageIcon className="h-5 w-5 text-primary" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold truncate">{share.name}</p>
          <p className="text-xs text-muted-foreground">{isPdf ? "PDF" : "Imagen"} · {sizeLabel}</p>
        </div>
      </CardContent>
    </Card>
  )
}
