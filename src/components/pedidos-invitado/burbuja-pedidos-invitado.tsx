"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ArrowLeft, ClipboardList } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { useAvisosPedidosInvitado, useResumenInvitado, useSenalPedidosInvitado } from "@/hooks/use-pedidos-invitado"
import { altoBarrasInferiores, useCapasInvitado } from "@/store/capas-invitado-store"
import { cn } from "@/lib/utils"
import { DetallePedidoInvitadoVista } from "./detalle-pedido-invitado"
import { ListaPedidosInvitado } from "./lista-pedidos-invitado"

// T7-F19-C2 (D-C2-1, D-C2-5): burbuja persistente «Mis pedidos» del invitado y panel rápido.
// - Se monta una vez por layout (`/cliente` y `/n`); la caché es la del QueryProvider raíz.
// - No se renderiza en el servidor: aparece cuando el resumen informa pedidos.
// - Oculta con la sección completa visible, con capas bloqueantes o con el teclado abierto.
// - Por encima de la barra inferior más alta (carrito o BottomNav), en z-40 (nunca sobre hojas z-50).
// - Atrás cierra el detalle y luego el panel (una entrada de historial por nivel).

const ESTADO_HISTORIAL = "deligoPedidosInvitado"
export const RUTA_MIS_PEDIDOS = "/cliente/mis-pedidos"

type Nivel = 0 | 1 | 2

function nivelDelHistorial(): Nivel {
  const valor = (window.history.state as Record<string, unknown> | null)?.[ESTADO_HISTORIAL]
  return valor === 1 || valor === 2 ? valor : 0
}

export function BurbujaPedidosInvitado() {
  const pathname = usePathname()
  const resumen = useResumenInvitado()
  useSenalPedidosInvitado()
  const [nivel, setNivel] = useState<Nivel>(0)
  const [detalleId, setDetalleId] = useState<string | null>(null)
  const boton = useRef<HTMLButtonElement>(null)
  const seccionVisible = useCapasInvitado((s) => Object.keys(s.secciones).length > 0)
  const bloqueada = useCapasInvitado((s) => Object.keys(s.bloqueos).length > 0)
  const alto = useCapasInvitado((s) => altoBarrasInferiores(s.barras))

  const empujar = (siguiente: Nivel) => {
    window.history.pushState({ ...(window.history.state ?? {}), [ESTADO_HISTORIAL]: siguiente }, "")
    setNivel(siguiente)
  }
  const abrirPanel = useCallback(() => {
    if (nivelDelHistorial() !== 0) return
    window.history.pushState({ ...(window.history.state ?? {}), [ESTADO_HISTORIAL]: 1 }, "")
    setNivel(1)
  }, [])
  const abrirDetalle = (id: string) => {
    setDetalleId(id)
    empujar(2)
  }
  const cerrarPanel = () => {
    const actual = nivelDelHistorial()
    if (actual > 0) window.history.go(-actual)
    else setNivel(0)
  }

  useEffect(() => {
    const alVolver = () => {
      const n = nivelDelHistorial()
      setNivel(n)
      if (n < 2) setDetalleId(null)
    }
    window.addEventListener("popstate", alVolver)
    return () => window.removeEventListener("popstate", alVolver)
  }, [])

  useAvisosPedidosInvitado(resumen.data, abrirPanel)

  const datos = resumen.data
  const enSeccion = pathname === RUTA_MIS_PEDIDOS || seccionVisible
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
              <Link href={`${RUTA_MIS_PEDIDOS}?pestana=invitado`}>Ver todos los pedidos</Link>
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
