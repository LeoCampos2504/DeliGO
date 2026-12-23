"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ClipboardList, MessageCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { useAvisosPedidosInvitado, useResumenInvitado, useSenalPedidosInvitado } from "@/hooks/use-pedidos-invitado"
import {
  cantidadPedidos, cuentaRetenidaActual, refrescarPedidosCuentaActivos, useCuentaRetenida, usePedidosCuentaActivos,
  useReinicioPedidosCuentaPorActor,
} from "@/hooks/use-pedidos-cuenta"
import { abrirChatPedidoCuenta, abrirListaChatsCuenta } from "@/lib/pedido-cuenta-acciones"
import { esRutaCatalogoNegocio } from "@/lib/cliente-catalog-navigation"
import { registrarOrigenMisPedidos, RUTA_MIS_PEDIDOS } from "@/lib/mis-pedidos-navegacion"
import {
  altoBarrasInferiores, ATRIBUTO_CAPA_PROPIA, useCapaBloqueanteInvitado, useCapasInvitado, useDialogosAbiertosComoCapa,
  usePestanaMisPedidos,
} from "@/store/capas-invitado-store"
import { useAuthStore } from "@/store/auth-store"
import { useChatStore } from "@/store/chat-store"
import { cn } from "@/lib/utils"
import { DetallePedidoInvitadoVista } from "@/components/pedidos-invitado/detalle-pedido-invitado"
import { ListaPedidosInvitado } from "@/components/pedidos-invitado/lista-pedidos-invitado"
import { PanelCuentaRapido, type PedidoActivoCuentaResumen } from "./panel-cuenta-rapido"

// T7-F19-C2 (acceso unificado, D-C2-1/D-C2-5 y §13): la única burbuja «Mis pedidos» del cliente.
// - Se monta una vez por layout (`/cliente` y `/n`); no se renderiza en el servidor.
// - Cuenta cliente: siempre disponible (aun sin pedidos). Reúne activos, conversaciones (el ChatFab no
//   muestra su botón para el cliente en estas rutas: src/components/chat/chat-fab.tsx), historial,
//   detalle y seguimiento autorizado. Es la ÚNICA autoridad del sondeo de activos de la cuenta.
// - Sin sesión: sólo con pedidos invitados vigentes (C2). Sesión de otro rol: sólo como invitado en los
//   catálogos, donde el ChatFab de ese rol ya está oculto (sin superposición).
// - Familias separadas: la cuenta usa `["cliente-pedidos", …]` y `/api/cliente/*`; el invitado
//   `["invitado", …]` y `/api/invitado/*`. No se vinculan ni comparten contadores de origen.
// - Indicadores: número neutro = activos (cuenta + invitado, nunca mensajes); insignia roja = mensajes
//   sin leer de la cuenta (`chat-store.unreadCount`, cuyo único dueño es el ChatFab); punto ámbar =
//   novedades de estado invitadas (registro de C2, sin persistencia nueva).
// - Oculta con la sección completa visible, capas bloqueantes (incluidos el chat y cualquier diálogo) o
//   el teclado abierto (`keyboard-hide-when-editing`, regla iOS en globals.css). Por encima de la barra
//   inferior más alta, en z-40 (nunca sobre hojas z-50).
//
// Historial: una entrada por nivel (1 panel, 2 detalle invitado), siempre sobre una entrada base sin
// nivel, así que Atrás cierra el detalle y luego el panel. Cada entrada lleva un identificador que sólo
// vale mientras esté registrado en memoria (`ENTRADAS_VIVAS`): tras una recarga, o si el panel se
// abandonó, las entradas viejas quedan muertas y se tratan como nivel 0 en Atrás/Adelante. Abrir sobre
// una entrada muerta primero la limpia (replaceState).
// Acciones que salen del panel (chat, conversaciones, sección, seguimiento): primero se cierra el panel
// con `history.go(-nivel)` y, cuando el historial vuelve al nivel 0, se ejecuta la acción. Nunca quedan
// dos hojas modales abiertas ni una entrada del panel por debajo de la sección.
//
// T7-F19-C2 (correcciones):
// - Aperturas externas del chat (deep link `?chat=` de una notificación, enlaces viejos, otra capa):
//   si el ChatSheet se abre con el panel abierto y no lo abrió el panel, el panel cede en el mismo
//   instante (suscripción síncrona al chat-store, antes de que se monte la hoja del chat). No toca la
//   conversación de destino; retrocede sus propias entradas de historial (o las abandona si el deep
//   link ya las reemplazó) sin ejecutar acciones diferidas, y no se reabre al cerrar el chat: el foco
//   vuelve a la burbuja. Un solo retroceso a la vez (`retrocediendo`).
// - Cambio de actor (logout, A → B, sincronización tras una identidad no confirmada): se descartan las
//   acciones diferidas y se cierra el panel. Además cada acción diferida recuerda el actor que la pidió
//   y no se ejecuta si al llegar al nivel 0 el actor ya es otro.
// - El número de activos de la cuenta puede venir de una lista limitada (`truncado`): se muestra «20+».
//
// T7-F19-C2 (ajustes finales):
// - Exclusión de hojas: el panel nunca está abierto mientras el ChatSheet lo está, ni mientras cede
//   (`cediendo`, desde el cierre sin acción hasta que el historial vuelve al nivel 0). No depende de
//   cuándo emita `history.go()` su `popstate`; tampoco se abre si el chat está abierto.
// - Cuenta retenida (pérdida de acceso confirmada, src/hooks/use-pedidos-cuenta.ts): el panel se cierra
//   en ese instante, se descartan las acciones diferidas y ninguna se ejecuta mientras dure la retención;
//   no se muestra contador de mensajes.

const ESTADO_HISTORIAL = "deligoPedidosInvitado"
export { RUTA_MIS_PEDIDOS }

type Nivel = 0 | 1 | 2
interface EntradaHistorial { nivel: 1 | 2; entrada: string }

/** Entradas creadas en esta carga del documento y todavía vigentes, con su detalle abierto. */
const ENTRADAS_VIVAS = new Map<string, string | null>()

function entradaActual(): EntradaHistorial | null {
  const valor = (window.history.state as Record<string, unknown> | null)?.[ESTADO_HISTORIAL] as Partial<EntradaHistorial> | undefined
  if (!valor || (valor.nivel !== 1 && valor.nivel !== 2) || typeof valor.entrada !== "string") return null
  return { nivel: valor.nivel, entrada: valor.entrada }
}

/** Nivel y detalle de la entrada actual; una entrada muerta (recarga o abandono) es nivel 0. */
function leerHistorial(): { nivel: Nivel; detalleId: string | null } {
  const actual = entradaActual()
  if (!actual || !ENTRADAS_VIVAS.has(actual.entrada)) return { nivel: 0, detalleId: null }
  return { nivel: actual.nivel, detalleId: actual.nivel === 2 ? ENTRADAS_VIVAS.get(actual.entrada) ?? null : null }
}

function estadoSinNivel() {
  const estado = { ...((window.history.state as Record<string, unknown> | null) ?? {}) }
  delete estado[ESTADO_HISTORIAL]
  return estado
}

function empujarEntrada(nivel: 1 | 2, detalleId: string | null) {
  const entrada = crypto.randomUUID()
  ENTRADAS_VIVAS.set(entrada, detalleId)
  window.history.pushState({ ...estadoSinNivel(), [ESTADO_HISTORIAL]: { nivel, entrada } }, "")
}

/** Deja todas las entradas del panel muertas y limpia la actual (sin navegar). */
function abandonarHistorial() {
  ENTRADAS_VIVAS.clear()
  if ((window.history.state as Record<string, unknown> | null)?.[ESTADO_HISTORIAL] !== undefined) {
    window.history.replaceState(estadoSinNivel(), "")
  }
}

const formatoCantidad = (n: number) => (n > 99 ? "99+" : String(n))

/** Etiqueta accesible con cada indicador por separado. `activosTruncado`: el total es un mínimo. */
export function etiquetaBurbujaMisPedidos({ activos, activosTruncado = false, noLeidos, novedades, conCuenta }: {
  activos: number; activosTruncado?: boolean; noLeidos: number; novedades: number; conCuenta: boolean
}) {
  const partes = [activosTruncado
    ? `${activos} o más pedidos activos`
    : `${activos} ${activos === 1 ? "pedido activo" : "pedidos activos"}`]
  // T7-F19-C3-C: sin cuenta, los mensajes sin leer del chat invitado se anuncian sólo si hay alguno.
  if (conCuenta || noLeidos > 0) partes.push(`${noLeidos} ${noLeidos === 1 ? "mensaje sin leer" : "mensajes sin leer"}`)
  if (novedades > 0) partes.push(`${novedades} ${novedades === 1 ? "pedido como invitado con novedades" : "pedidos como invitado con novedades"}`)
  return `Mis pedidos: ${partes.join(", ")}`
}

function actorActual(): string | null {
  const user = useAuthStore.getState().user
  return user ? `${user.type}:${user.id}` : null
}

export function BurbujaMisPedidos() {
  const pathname = usePathname()
  const router = useRouter()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const conCuenta = user?.type === "cliente"
  const otroRol = !!user && !conCuenta
  const actor = user ? `${user.type}:${user.id}` : null

  // Cuenta: autoridad única del sondeo de activos y aislamiento de caché por actor.
  useReinicioPedidosCuentaPorActor()
  const cuenta = usePedidosCuentaActivos<PedidoActivoCuentaResumen>({ autoridad: true })
  const retenida = useCuentaRetenida()
  const noLeidos = useChatStore((s) => (conCuenta && !retenida ? s.unreadCount : 0))
  const chatAbierto = useChatStore((s) => s.isSheetOpen)

  // Invitado (C2): resumen, señal entre pestañas y avisos.
  const resumen = useResumenInvitado()
  useSenalPedidosInvitado()

  // Capas: el chat y cualquier diálogo abierto ocultan la burbuja y posponen los avisos.
  useCapaBloqueanteInvitado("chat", chatAbierto)
  useDialogosAbiertosComoCapa()

  // Al montar se lee el historial (Adelante hacia una entrada viva de esta carga). En la hidratación
  // no hay entradas vivas todavía: nivel 0, igual que en el servidor.
  const [nivel, setNivel] = useState<Nivel>(() => (typeof window === "undefined" ? 0 : leerHistorial().nivel))
  const [detalleId, setDetalleId] = useState<string | null>(() => (typeof window === "undefined" ? null : leerHistorial().detalleId))
  const boton = useRef<HTMLButtonElement>(null)
  const seccionVisible = useCapasInvitado((s) => Object.keys(s.secciones).length > 0)
  const bloqueada = useCapasInvitado((s) => Object.keys(s.bloqueos).length > 0)
  const alto = useCapasInvitado((s) => altoBarrasInferiores(s.barras))
  const enSeccion = pathname === RUTA_MIS_PEDIDOS || seccionVisible
  const enSeccionRef = useRef(enSeccion)
  useEffect(() => { enSeccionRef.current = enSeccion }, [enSeccion])
  const conCuentaRef = useRef(conCuenta)
  useEffect(() => { conCuentaRef.current = conCuenta }, [conCuenta])

  // Acción diferida hasta que el panel quede cerrado (nivel 0), y destino del foco al cerrar.
  const pendiente = useRef<(() => void) | null>(null)
  const focoCedido = useRef(false)
  const chatDesdeBurbuja = useRef(false)
  // Hay un `history.go` del panel en curso (evita un segundo retroceso antes del `popstate`).
  const retrocediendo = useRef(false)
  // El propio panel está abriendo el chat (no es una apertura externa).
  const abriendoChatPropio = useRef(false)
  const nivelRef = useRef<Nivel>(nivel)
  useEffect(() => { nivelRef.current = nivel }, [nivel])
  // El panel cedió (chat externo, cambio de actor o retención) y espera volver al nivel 0: queda cerrado.
  const [cediendo, setCediendo] = useState(false)

  const sincronizar = useCallback(() => {
    const leido = leerHistorial()
    if (leido.nivel === 0) {
      retrocediendo.current = false
      setCediendo(false)
    }
    nivelRef.current = leido.nivel
    setNivel(leido.nivel)
    setDetalleId(leido.detalleId)
    if (leido.nivel === 0 && pendiente.current) {
      const accion = pendiente.current
      pendiente.current = null
      // Después de que Next procese el mismo `popstate`.
      window.setTimeout(accion, 0)
    }
  }, [])

  const abrirPanel = useCallback(() => {
    if (enSeccionRef.current) return
    if (useChatStore.getState().isSheetOpen) return
    if (leerHistorial().nivel !== 0) return
    // En nivel 0 ningún retroceso ni cesión del panel sigue pendiente.
    retrocediendo.current = false
    setCediendo(false)
    // Entrada muerta (recarga o abandono): se limpia antes de empujar la del panel.
    if (entradaActual()) window.history.replaceState(estadoSinNivel(), "")
    empujarEntrada(1, null)
    sincronizar()
    if (conCuentaRef.current) void refrescarPedidosCuentaActivos(queryClient)
  }, [sincronizar, queryClient])
  const abrirDetalle = (id: string) => {
    empujarEntrada(2, id)
    sincronizar()
  }
  const retroceder = useCallback((niveles: number) => {
    if (retrocediendo.current) return
    retrocediendo.current = true
    window.history.go(-niveles)
  }, [])
  const cerrarPanel = () => {
    const actual = leerHistorial().nivel
    if (actual > 0) retroceder(actual)
    else sincronizar()
  }
  const abandonar = useCallback(() => {
    abandonarHistorial()
    sincronizar()
  }, [sincronizar])

  /** Cierra el panel sin ejecutar ninguna acción diferida (apertura externa del chat, cambio de actor). */
  const cerrarSinAccion = useCallback(() => {
    pendiente.current = null
    if (nivelRef.current > 0 || leerHistorial().nivel > 0) setCediendo(true)
    if (retrocediendo.current) return
    const vivo = leerHistorial().nivel
    if (vivo > 0) retroceder(vivo)
    // Entradas ya reemplazadas (p. ej. por el deep link del chat) o panel abierto sin entrada viva.
    else if (nivelRef.current > 0 || ENTRADAS_VIVAS.size > 0) abandonar()
  }, [abandonar, retroceder])

  /** Cierra el panel (sin dejar entradas) y después ejecuta la acción, sólo si el actor sigue siendo el mismo. */
  const cerrarYLuego = (accion: () => void) => {
    focoCedido.current = true
    const actorPedido = actorActual()
    const protegida = () => {
      if (actorActual() !== actorPedido || cuentaRetenidaActual()) return
      accion()
    }
    const actual = leerHistorial().nivel
    if (actual > 0) {
      pendiente.current = protegida
      retroceder(actual)
    } else {
      protegida()
    }
  }
  const irASeccion = (consulta: Record<string, string>) => {
    cerrarYLuego(() => {
      registrarOrigenMisPedidos(`${window.location.pathname}${window.location.search}`)
      router.push(`${RUTA_MIS_PEDIDOS}?${new URLSearchParams(consulta).toString()}`)
    })
  }
  const abrirChat = (accion: () => void) => {
    cerrarYLuego(() => {
      chatDesdeBurbuja.current = true
      abriendoChatPropio.current = true
      try {
        accion()
      } finally {
        abriendoChatPropio.current = false
      }
    })
  }

  // Apertura externa del ChatSheet con el panel abierto: el panel cede (ver encabezado). Suscripción
  // síncrona: corre dentro del mismo `setSheetOpen(true)`, antes de que se monte la hoja del chat.
  useEffect(() => useChatStore.subscribe((estado, previo) => {
    if (!estado.isSheetOpen || previo.isSheetOpen || abriendoChatPropio.current) return
    if (nivelRef.current === 0 && leerHistorial().nivel === 0) return
    focoCedido.current = true
    chatDesdeBurbuja.current = true
    cerrarSinAccion()
  }), [cerrarSinAccion])

  // Cuenta retenida: el panel y sus acciones de la cuenta se cierran sin esperar a la sincronización.
  useEffect(() => {
    if (!retenida) return
    chatDesdeBurbuja.current = false
    cerrarSinAccion()
  }, [retenida, cerrarSinAccion])

  // Cambio de actor real (logout, A → B): nada de la cuenta anterior sigue abierto ni pendiente.
  const actorPrevio = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    const previo = actorPrevio.current
    actorPrevio.current = actor
    if (previo === undefined || previo === null || previo === actor) return
    chatDesdeBurbuja.current = false
    cerrarSinAccion()
  }, [actor, cerrarSinAccion])

  // Atrás/Adelante.
  useEffect(() => {
    window.addEventListener("popstate", sincronizar)
    return () => window.removeEventListener("popstate", sincronizar)
  }, [sincronizar])

  // Sección completa visible con el panel abierto: el panel se abandona; no queda abierto por debajo
  // ni reaparece al salir de la sección.
  useEffect(() => useCapasInvitado.subscribe((capas) => {
    if (Object.keys(capas.secciones).length > 0 && leerHistorial().nivel > 0) abandonar()
  }), [abandonar])

  // Al cerrar un chat abierto desde la burbuja, el foco vuelve a la burbuja (ya visible otra vez).
  useEffect(() => {
    if (chatAbierto || !chatDesdeBurbuja.current) return
    chatDesdeBurbuja.current = false
    const temporizador = window.setTimeout(() => boton.current?.focus(), 50)
    return () => window.clearTimeout(temporizador)
  }, [chatAbierto])

  // «Ver» del aviso: con la sección visible, muestra la pestaña Invitado; si no, abre el panel.
  const alVer = useCallback(() => {
    if (enSeccionRef.current) usePestanaMisPedidos.getState().solicitar("invitado")
    else abrirPanel()
  }, [abrirPanel])

  useAvisosPedidosInvitado(resumen.data, alVer)

  const datos = resumen.data
  const conInvitado = !!datos?.hayPedidos
  const pedidosCuenta = conCuenta ? cuenta.data?.pedidos ?? [] : []
  const activosTruncado = conCuenta && cuenta.data?.truncado === true
  const activos = pedidosCuenta.length + (datos?.activos ?? 0)
  const novedades = datos?.novedadesTotal ?? 0
  // T7-F19-C3-C: el indicador de mensajes suma los no leídos del chat invitado (llegan en el resumen ya sondeado).
  const noLeidosTotal = noLeidos + (datos?.chatNoLeidos ?? 0)
  const disponible = conCuenta || (conInvitado && (!otroRol || esRutaCatalogoNegocio(pathname)))
  const visible = disponible && !enSeccion && !bloqueada
  const etiqueta = etiquetaBurbujaMisPedidos({ activos, activosTruncado, noLeidos: noLeidosTotal, novedades, conCuenta })

  return (
    <>
      {visible && (
        <button
          ref={boton}
          type="button"
          onClick={abrirPanel}
          aria-label={etiqueta}
          data-burbuja-mis-pedidos=""
          className={cn(
            "keyboard-hide-when-editing fixed right-4 z-40 h-12 rounded-full pl-4 pr-4 gap-2",
            "bg-primary text-primary-foreground shadow-lg flex items-center justify-center text-sm font-bold",
            "transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/50",
          )}
          style={{ bottom: alto > 0 ? `${alto + 12}px` : "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}
        >
          <ClipboardList className="h-5 w-5" aria-hidden="true" />
          <span aria-hidden="true">Mis pedidos</span>
          {activos > 0 && (
            <span aria-hidden="true" data-indicador="activos" className="min-w-5 h-5 px-1.5 rounded-full bg-primary-foreground text-primary text-[11px] font-bold flex items-center justify-center">
              {cantidadPedidos(activos, activosTruncado)}
            </span>
          )}
          {noLeidosTotal > 0 && (
            <span aria-hidden="true" data-indicador="mensajes" className="absolute -top-2 -right-1 h-5 min-w-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center gap-0.5 border-2 border-background">
              <MessageCircle className="h-2.5 w-2.5" />
              {formatoCantidad(noLeidosTotal)}
            </span>
          )}
          {novedades > 0 && (
            <span aria-hidden="true" data-indicador="novedades" className="absolute -top-1 -left-1 h-3 w-3 rounded-full bg-amber-400 ring-2 ring-background" />
          )}
        </button>
      )}

      <Sheet open={nivel > 0 && !enSeccion && !chatAbierto && !cediendo} onOpenChange={(abierta) => { if (!abierta) cerrarPanel() }}>
        <SheetContent
          side="bottom"
          {...{ [ATRIBUTO_CAPA_PROPIA]: "" }}
          className="max-h-[85dvh] rounded-t-2xl pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] max-w-lg mx-auto"
          onCloseAutoFocus={(evento) => {
            evento.preventDefault()
            if (focoCedido.current) {
              focoCedido.current = false
              return
            }
            boton.current?.focus()
          }}
        >
          <SheetHeader className="pb-0">
            <SheetTitle className="flex items-center gap-2">
              {nivel === 2 && (
                <Button variant="ghost" size="icon" className="h-8 w-8 -ml-2" onClick={() => window.history.back()} aria-label="Volver a la lista">
                  <ArrowLeft className="h-4 w-4" />
                </Button>
              )}
              {conCuenta ? "Mis pedidos" : "Mis pedidos como invitado"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {conCuenta ? "Pedidos activos, conversaciones e historial de tu cuenta" : "Pedidos hechos como invitado en este navegador"}
            </SheetDescription>
          </SheetHeader>
          <div className="overflow-y-auto px-4 flex-1">
            {nivel === 2 && detalleId ? (
              <DetallePedidoInvitadoVista
                id={detalleId}
                // T7-F19-C6: el pedido pasó a la cuenta. Si el detalle sigue abierto, se abre en la sección (Cuenta).
                alPasarACuenta={(id, listo) => void listo.then(() => {
                  if (leerHistorial().detalleId === id) irASeccion({ pestana: "cuenta", pedidoId: id, focusPedido: "1" })
                })}
              />
            ) : conCuenta ? (
              <div className="space-y-5 pb-2">
                <PanelCuentaRapido
                  pedidos={pedidosCuenta}
                  truncado={activosTruncado}
                  cargando={cuenta.isPending}
                  noLeidos={noLeidos}
                  onVer={(id) => irASeccion({ pestana: "cuenta", pedidoId: id, focusPedido: "1" })}
                  onSeguir={(id) => irASeccion({ pestana: "cuenta", pedidoId: id, seguimiento: "1" })}
                  onChat={(id) => abrirChat(() => abrirChatPedidoCuenta(id))}
                  onConversaciones={() => abrirChat(abrirListaChatsCuenta)}
                />
                {conInvitado && (
                  <section aria-labelledby="panel-invitado-titulo" className="space-y-2">
                    <h3 id="panel-invitado-titulo" className="text-sm font-bold">Pedidos como invitado</h3>
                    <ListaPedidosInvitado onAbrir={abrirDetalle} />
                  </section>
                )}
              </div>
            ) : (
              <ListaPedidosInvitado onAbrir={abrirDetalle} />
            )}
          </div>
          <div className="px-4">
            <Button variant="outline" className="w-full" onClick={() => irASeccion({ pestana: conCuenta ? "cuenta" : "invitado" })}>
              {conCuenta ? "Ver todos los pedidos e historial" : "Ver todos los pedidos"}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
