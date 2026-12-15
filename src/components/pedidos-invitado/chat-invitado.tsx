"use client"

import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, MessageCircle, Paperclip, Send } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { MessageBubble } from "@/components/chat/chat-view"
import { useDocumentoVisibleInvitado } from "@/hooks/use-documento-visible-invitado"
import { useGeneracionInvitado } from "@/hooks/use-pedidos-invitado"
import { useChatInvitadoEnVivo } from "@/hooks/use-chat-invitado-en-vivo"
import { MENSAJE_FORMATO_NO_ADMITIDO, nuevaClaveIdempotencia, TIPOS_IMAGEN_ADMITIDOS } from "@/lib/adjuntos-chat/cliente"
import {
  adjuntoDescargaInvitadoHref, aplicarInstantaneaInvitado, CHAT_INVITADO_NO_DISPONIBLE, claveChatInvitado, consultarChatInvitado, enviarAdjuntoInvitado,
  enviarTextoInvitado, incorporarMensajeInvitado, intervaloSondeoChatInvitado, type ChatInvitadoCliente,
} from "@/lib/chat-invitado-cliente"
import { SONDEO_ESTADO_CON_REALTIME_MS } from "@/lib/realtime-invitado-cliente"
import { ErrorConsultaInvitado, refrescarPedidosInvitado, reintentarConsultaInvitado } from "@/lib/pedidos-invitado-cliente"
import { useCapaBloqueanteInvitado } from "@/store/capas-invitado-store"

// T7-F19-C3-C: chat del comprador invitado desde el detalle de su pedido (diseño C3 §5.4).
// - T7-F19-C4: mensajes y «escribiendo…» en vivo con un gestor propio, SÓLO con la hoja abierta y la pestaña visible.
//   Con la conexión activa la consulta pasa a 30 s (estado del pedido y chatRevision: si cambió, lectura completa);
//   sin conexión vuelve el sondeo de 10 s con espera creciente hasta 60 s ante fallos. Con la hoja cerrada no hay
//   socket ni consultas del chat; los no leídos llegan en las consultas que ya existen (resumen, listado y detalle).
// - La lectura completa marca como leídos los mensajes del negocio y del repartidor; al abrir y al cerrar se refrescan
//   los contadores.
// - Un cambio de identidad invitada (generación) cierra la hoja: la clave del chat pertenece a la generación.
// - 404: el pedido dejó de ser legible (sesión cerrada, permiso revocado): se cierra y el detalle lo informa.
// - Misma burbuja que la cuenta (MessageBubble) con la descarga privada invitada; nunca una URL de almacenamiento.

const MAX_IMAGEN = 10 * 1024 * 1024
const MAX_PDF = 5 * 1024 * 1024
const TEXTO_MAX = 2000
const formatoCantidad = (n: number) => (n > 99 ? "99+" : String(n))

function validarArchivo(archivo: File): string | null {
  const esImagen = (TIPOS_IMAGEN_ADMITIDOS as readonly string[]).includes(archivo.type)
  if (!esImagen && archivo.type !== "application/pdf") return MENSAJE_FORMATO_NO_ADMITIDO
  if (esImagen && archivo.size > MAX_IMAGEN) return "La imagen no puede superar 10 MB."
  if (!esImagen && archivo.size > MAX_PDF) return "El PDF no puede superar 5 MB."
  return null
}

function HojaChatInvitado({ pedidoId, abierta, alCerrar, alPerderAcceso }: {
  pedidoId: string; abierta: boolean; alCerrar: () => void; alPerderAcceso: () => void
}) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  const visible = useDocumentoVisibleInvitado()
  const fallos = useRef(0)
  const clave = claveChatInvitado(generacion, pedidoId)
  const enVivo = useChatInvitadoEnVivo({
    pedidoId, generacion, activa: abierta && visible, queryClient,
    releer: () => void queryClient.refetchQueries({ queryKey: clave, exact: true }),
  })
  const consulta = useQuery({
    queryKey: clave,
    queryFn: async ({ signal }) => {
      try {
        const previo = queryClient.getQueryData<ChatInvitadoCliente>(clave)
        const datos = aplicarInstantaneaInvitado(previo, await consultarChatInvitado(pedidoId, previo, signal))
        fallos.current = 0
        return datos
      } catch (error) {
        fallos.current += 1
        throw error
      }
    },
    enabled: abierta,
    staleTime: 0,
    refetchInterval: () => {
      if (!abierta || !visible) return false
      return enVivo.conectado && fallos.current === 0 ? SONDEO_ESTADO_CON_REALTIME_MS : intervaloSondeoChatInvitado(fallos.current)
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: abierta,
    retry: (intentos, error) => reintentarConsultaInvitado(intentos, error),
  })
  const sinAcceso = consulta.error instanceof ErrorConsultaInvitado && consulta.error.status === 404
  const datos = sinAcceso ? undefined : consulta.data

  // Al perder el acceso se cierra y el detalle muestra «ya no está disponible».
  useEffect(() => {
    if (!sinAcceso) return
    toast.error(CHAT_INVITADO_NO_DISPONIBLE)
    queryClient.removeQueries({ queryKey: clave })
    alCerrar()
    alPerderAcceso()
    // `clave` deriva de generación y pedido, ya incluidos.
  }, [sinAcceso, generacion, pedidoId])

  // La primera lectura completa marcó los mensajes como leídos: los contadores se refrescan.
  const leida = !!datos
  useEffect(() => {
    if (abierta && leida) refrescarPedidosInvitado(queryClient)
  }, [abierta, leida])

  const lista = useRef<HTMLDivElement | null>(null)
  const cantidad = datos?.mensajes.length ?? 0
  useEffect(() => {
    lista.current?.scrollTo({ top: lista.current.scrollHeight })
  }, [cantidad])

  const [texto, setTexto] = useState("")
  const [enviando, setEnviando] = useState<null | "texto" | "adjunto">(null)
  const [progreso, setProgreso] = useState(0)
  // Una clave por contenido: reintentar el mismo texto (o el mismo archivo) nunca duplica el mensaje.
  const claveTexto = useRef<{ texto: string; clave: string } | null>(null)
  const claveArchivo = useRef<{ archivo: File; clave: string } | null>(null)
  const archivo = useRef<HTMLInputElement | null>(null)

  const tras = (r: Awaited<ReturnType<typeof enviarTextoInvitado>>) => {
    if (r.ok) {
      incorporarMensajeInvitado(queryClient, generacion, pedidoId, r.mensaje)
      if (r.telefonoFiltrado) toast.info("Por seguridad, ocultamos números de teléfono del mensaje.")
      void consulta.refetch()
      return true
    }
    toast.error(r.mensaje)
    if (r.noDisponible) {
      queryClient.removeQueries({ queryKey: clave })
      alCerrar()
      alPerderAcceso()
    } else void consulta.refetch()
    return false
  }

  const enviarTexto = async () => {
    const contenido = texto.trim()
    if (!contenido || enviando) return
    if (claveTexto.current?.texto !== contenido) claveTexto.current = { texto: contenido, clave: nuevaClaveIdempotencia() }
    enVivo.detenerEscritura()
    setEnviando("texto")
    const r = await enviarTextoInvitado(pedidoId, contenido, claveTexto.current.clave)
    setEnviando(null)
    if (tras(r)) {
      claveTexto.current = null
      setTexto("")
    }
  }

  const enviarArchivo = async (elegido: File) => {
    const error = validarArchivo(elegido)
    if (error) {
      toast.error(error)
      return
    }
    if (claveArchivo.current?.archivo !== elegido) claveArchivo.current = { archivo: elegido, clave: nuevaClaveIdempotencia() }
    setEnviando("adjunto")
    setProgreso(0)
    const r = await enviarAdjuntoInvitado({ pedidoId, archivo: elegido, clave: claveArchivo.current.clave, onProgress: setProgreso })
    setEnviando(null)
    if (tras(r)) claveArchivo.current = null
  }

  const abiertoChat = datos?.abierto === true
  return (
    <Sheet open={abierta} onOpenChange={(valor) => { if (!valor) alCerrar() }}>
      <SheetContent side="bottom" className="h-[90dvh] max-w-lg mx-auto rounded-t-2xl flex flex-col p-0" data-chat-invitado="">
        <SheetHeader className="border-b px-4 py-3">
          <SheetTitle className="text-base">{datos?.pedido.negocioNombre ?? "Chat del pedido"}</SheetTitle>
          <SheetDescription className="text-xs">Conversación con el negocio sobre este pedido</SheetDescription>
        </SheetHeader>

        <div ref={lista} className="flex-1 overflow-y-auto px-4 py-3 space-y-2" aria-live="polite">
          {!datos && consulta.isPending && (
            <div className="py-10 flex justify-center" role="status" aria-label="Cargando chat">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          )}
          {!datos && consulta.isError && !sinAcceso && (
            <div className="py-10 text-center space-y-3" role="status">
              <p className="text-sm font-semibold">No pudimos cargar el chat</p>
              <Button variant="outline" size="sm" onClick={() => void consulta.refetch()}>Reintentar</Button>
            </div>
          )}
          {datos && datos.mensajes.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">Todavía no hay mensajes. Escribile al negocio.</p>
          )}
          {datos?.mensajes.map((m, i) => (
            <MessageBubble
              key={m.id}
              message={m}
              isMine={m.remitente === "cliente"}
              showSender={i === 0 || datos.mensajes[i - 1].remitente !== m.remitente}
              userType="cliente"
              adjuntoHref={m.adjunto?.disponible ? adjuntoDescargaInvitadoHref(pedidoId, m.adjunto.id) : null}
            />
          ))}
        </div>

        {/* Fila propia (fuera del historial): «escribiendo…» nunca queda recortado ni mueve la lectura. */}
        <div className="h-5 px-4 text-xs text-muted-foreground" aria-live="polite" data-escribiendo-invitado="">
          {enVivo.escribiendo && abiertoChat && (
            <span className="inline-flex items-center gap-1">
              El negocio está escribiendo
              <span className="inline-flex gap-0.5" aria-hidden="true">
                <span className="h-1 w-1 rounded-full bg-current animate-bounce [animation-delay:-0.3s]" />
                <span className="h-1 w-1 rounded-full bg-current animate-bounce [animation-delay:-0.15s]" />
                <span className="h-1 w-1 rounded-full bg-current animate-bounce" />
              </span>
            </span>
          )}
        </div>

        <div className="border-t px-3 py-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)]">
          {datos && !abiertoChat ? (
            <p className="text-xs text-center text-muted-foreground py-2">El pedido finalizó: el chat quedó cerrado.</p>
          ) : (
            <div className="flex items-end gap-2">
              <input
                ref={archivo}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const elegido = e.target.files?.[0]
                  e.target.value = ""
                  if (elegido) void enviarArchivo(elegido)
                }}
              />
              <Button
                variant="ghost" size="icon" className="shrink-0" aria-label="Adjuntar comprobante"
                disabled={!datos || !!enviando} onClick={() => archivo.current?.click()}
              >
                {enviando === "adjunto" ? <span className="text-[10px] font-bold">{progreso}%</span> : <Paperclip className="h-5 w-5" />}
              </Button>
              <Textarea
                value={texto}
                onChange={(e) => {
                  setTexto(e.target.value.slice(0, TEXTO_MAX))
                  if (e.target.value.trim()) enVivo.avisarEscritura()
                  else enVivo.detenerEscritura()
                }}
                onBlur={() => enVivo.detenerEscritura()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    void enviarTexto()
                  }
                }}
                placeholder="Escribí un mensaje…"
                aria-label="Mensaje"
                rows={1}
                maxLength={TEXTO_MAX}
                className="min-h-10 max-h-32 resize-none"
                disabled={!datos}
              />
              <Button size="icon" className="shrink-0" aria-label="Enviar" disabled={!datos || !texto.trim() || !!enviando} onClick={() => void enviarTexto()}>
                {enviando === "texto" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/**
 * Botón «Chat con el negocio» del detalle invitado, con los mensajes sin leer; abre la hoja del chat. `abrirAlMontar`
 * (enlace `?chatInvitado=` de compartir comprobante) la abre una sola vez al montar, en la generación vigente.
 */
export function ChatPedidoInvitado({ pedidoId, noLeidos, alPerderAcceso, abrirAlMontar = false }: {
  pedidoId: string; noLeidos: number; alPerderAcceso: () => void; abrirAlMontar?: boolean
}) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  // La hoja queda abierta sólo para la generación en la que se abrió: un cambio de identidad invitada la cierra (sus
  // datos pertenecían a la generación anterior).
  const [abiertaEn, setAbiertaEn] = useState<number | null>(() => (abrirAlMontar ? generacion : null))
  const abierta = abiertaEn === generacion
  useCapaBloqueanteInvitado("chat-invitado", abierta)

  const cerrar = () => {
    setAbiertaEn(null)
    refrescarPedidosInvitado(queryClient)
  }
  return (
    <>
      <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setAbiertaEn(generacion)} aria-label={noLeidos > 0 ? `Chat con el negocio, ${noLeidos} sin leer` : "Chat con el negocio"}>
        <MessageCircle className="h-4 w-4" />
        Chat con el negocio
        {noLeidos > 0 && (
          <span aria-hidden="true" className="ml-1 h-5 min-w-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
            {formatoCantidad(noLeidos)}
          </span>
        )}
      </Button>
      {abierta && <HojaChatInvitado pedidoId={pedidoId} abierta={abierta} alCerrar={cerrar} alPerderAcceso={alPerderAcceso} />}
    </>
  )
}
