"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ArrowLeft, ClipboardList } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { useAvisosPedidosInvitado, useResumenInvitado, useSenalPedidosInvitado } from "@/hooks/use-pedidos-invitado"
import { altoBarrasInferiores, useCapasInvitado, usePestanaMisPedidos } from "@/store/capas-invitado-store"
import { cn } from "@/lib/utils"
import { DetallePedidoInvitadoVista } from "./detalle-pedido-invitado"
import { ListaPedidosInvitado } from "./lista-pedidos-invitado"

// T7-F19-C2 (D-C2-1, D-C2-5): burbuja persistente «Mis pedidos» del invitado y panel rápido.
// - Se monta una vez por layout (`/cliente` y `/n`); la caché es la del QueryProvider raíz.
// - No se renderiza en el servidor: aparece cuando el resumen informa pedidos.
// - Oculta con la sección completa visible, con capas bloqueantes o con el teclado abierto.
// - Por encima de la barra inferior más alta (carrito o BottomNav), en z-40 (nunca sobre hojas z-50).
//
// Historial: una entrada por nivel (1 panel, 2 detalle), siempre sobre una entrada base sin nivel, así
// que Atrás cierra el detalle y luego el panel. Cada entrada lleva un identificador que sólo vale
// mientras esté registrado en memoria (`ENTRADAS_VIVAS`): tras una recarga, o si el panel se abandonó
// (sección completa visible, «Ver todos los pedidos»), las entradas viejas quedan muertas y se tratan
// como nivel 0 en Atrás/Adelante. Abrir sobre una entrada muerta primero la limpia (replaceState), de
// modo que una entrada vieja nunca impide volver a abrir la burbuja ni abre un panel invisible.

const ESTADO_HISTORIAL = "deligoPedidosInvitado"
export const RUTA_MIS_PEDIDOS = "/cliente/mis-pedidos"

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

export function BurbujaPedidosInvitado() {
  const pathname = usePathname()
  const resumen = useResumenInvitado()
  useSenalPedidosInvitado()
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

  const sincronizar = useCallback(() => {
    const leido = leerHistorial()
    setNivel(leido.nivel)
    setDetalleId(leido.detalleId)
  }, [])

  const abrirPanel = useCallback(() => {
    if (enSeccionRef.current) return
    if (leerHistorial().nivel !== 0) return
    // Entrada muerta (recarga o abandono): se limpia antes de empujar la del panel.
    if (entradaActual()) window.history.replaceState(estadoSinNivel(), "")
    empujarEntrada(1, null)
    sincronizar()
  }, [sincronizar])
  const abrirDetalle = (id: string) => {
    empujarEntrada(2, id)
    sincronizar()
  }
  const cerrarPanel = () => {
    const actual = leerHistorial().nivel
    if (actual > 0) window.history.go(-actual)
    else sincronizar()
  }
  const abandonar = useCallback(() => {
    abandonarHistorial()
    sincronizar()
  }, [sincronizar])

  // Atrás/Adelante.
  useEffect(() => {
    window.addEventListener("popstate", sincronizar)
    return () => window.removeEventListener("popstate", sincronizar)
  }, [sincronizar])

  // Sección completa visible con el panel abierto (pestaña «Pedidos» o /cliente/mis-pedidos): el panel
  // se abandona; no queda abierto por debajo ni reaparece al salir de la sección.
  useEffect(() => useCapasInvitado.subscribe((capas) => {
    if (Object.keys(capas.secciones).length > 0 && leerHistorial().nivel > 0) abandonar()
  }), [abandonar])

  // «Ver» del aviso: con la sección visible, muestra la pestaña Invitado; si no, abre el panel.
  const alVer = useCallback(() => {
    if (enSeccionRef.current) usePestanaMisPedidos.getState().solicitar("invitado")
    else abrirPanel()
  }, [abrirPanel])

  useAvisosPedidosInvitado(resumen.data, alVer)

  const datos = resumen.data
  const visible = !!datos?.hayPedidos && !enSeccion && !bloqueada
  const conNovedades = (datos?.novedadesTotal ?? 0) > 0
  const etiqueta = `Mis pedidos como invitado: ${datos?.activos ?? 0} activos, ${datos?.novedadesTotal ?? 0} con novedades`

  return (
    <>
      {visible && (
        <button
          ref={boton}
          type="button"
          onClick={abrirPanel}
          aria-label={etiqueta}
          className={cn(
            "ios-keyboard-hide keyboard-hide-when-editing fixed right-4 z-40 h-14 w-14 rounded-full",
            "bg-primary text-primary-foreground shadow-lg flex items-center justify-center",
            "transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/50",
          )}
          style={{ bottom: alto > 0 ? `${alto + 12}px` : "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}
        >
          <ClipboardList className="h-6 w-6" aria-hidden="true" />
          {(datos?.activos ?? 0) > 0 && (
            <span aria-hidden="true" className="absolute -top-1 -left-1 min-w-5 h-5 px-1 rounded-full bg-background text-foreground text-[11px] font-bold flex items-center justify-center border border-border">
              {datos!.activos > 99 ? "99+" : datos!.activos}
            </span>
          )}
          {conNovedades && (
            <span aria-hidden="true" className="absolute top-0.5 right-0.5 h-3 w-3 rounded-full bg-destructive ring-2 ring-primary" />
          )}
        </button>
      )}

      <Sheet open={nivel > 0 && !enSeccion} onOpenChange={(abierta) => { if (!abierta) cerrarPanel() }}>
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] rounded-t-2xl pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] max-w-lg mx-auto"
          onCloseAutoFocus={(evento) => {
            evento.preventDefault()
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
              Mis pedidos como invitado
            </SheetTitle>
            <SheetDescription className="sr-only">Pedidos hechos como invitado en este navegador</SheetDescription>
          </SheetHeader>
          <div className="overflow-y-auto px-4 flex-1">
            {nivel === 2 && detalleId ? <DetallePedidoInvitadoVista id={detalleId} /> : <ListaPedidosInvitado onAbrir={abrirDetalle} />}
          </div>
          <div className="px-4">
            <Button asChild variant="outline" className="w-full">
              <Link href={`${RUTA_MIS_PEDIDOS}?pestana=invitado`} onClick={abandonar}>Ver todos los pedidos</Link>
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
