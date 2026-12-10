"use client"

import { ChevronRight, MessageCircle, Navigation } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cantidadPedidos } from "@/hooks/use-pedidos-cuenta"
import { puedeSeguirDeliveryCuenta } from "@/lib/pedido-cuenta-acciones"
import { statusLabel } from "@/lib/utils"
import { EstadoPedidoIcono } from "@/components/shared/estado-pedido-icono"

// T7-F19-C2 (acceso unificado): bloque «Cuenta» del panel rápido. Sólo presenta los pedidos activos de
// la consulta compartida `["cliente-pedidos","activos", idCliente]` (sin consultas propias) y delega las
// acciones: «Ver» y «Seguir» llevan a la sección completa; «Chat» y «Conversaciones» abren el ChatSheet.
// Sin contador de no leídos por pedido: no hay una fuente autorizada sin consultas N+1.
// `truncado`: la lista del servidor está limitada y hay más pedidos; el total se muestra como «20+».

export interface PedidoActivoCuentaResumen {
  id: string
  negocioNombre: string
  estado: string
  metodoEntrega: string
  seguimientoDeliveryActivo?: boolean
}

const MAXIMO_VISIBLES = 3

export function PanelCuentaRapido({ pedidos, truncado = false, cargando, noLeidos, onVer, onChat, onSeguir, onConversaciones }: {
  pedidos: PedidoActivoCuentaResumen[]
  truncado?: boolean
  cargando: boolean
  noLeidos: number
  onVer: (id: string) => void
  onChat: (id: string) => void
  onSeguir: (id: string) => void
  onConversaciones: () => void
}) {
  const visibles = pedidos.slice(0, MAXIMO_VISIBLES)
  const restantes = pedidos.length - visibles.length
  return (
    <div className="space-y-4">
      <section aria-labelledby="panel-cuenta-activos" className="space-y-2">
        <h3 id="panel-cuenta-activos" className="text-sm font-bold">
          Pedidos activos{pedidos.length > 0 ? ` (${cantidadPedidos(pedidos.length, truncado)})` : ""}
        </h3>
        {cargando ? (
          <Skeleton className="h-20 w-full rounded-xl" />
        ) : visibles.length === 0 ? (
          <p className="text-xs text-muted-foreground">No tenés pedidos activos. Tu historial está en «Ver todos los pedidos».</p>
        ) : (
          <ul className="space-y-2">
            {visibles.map((pedido) => (
              <li key={pedido.id} className="rounded-xl border border-border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{pedido.negocioNombre}</p>
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <EstadoPedidoIcono estado={pedido.estado} />
                      {statusLabel(pedido.estado)}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" className="h-8 shrink-0 gap-1 text-xs" onClick={() => onVer(pedido.id)} aria-label={`Ver el pedido a ${pedido.negocioNombre}`}>
                    Ver <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <div className="mt-2 flex gap-2">
                  <Button variant="outline" size="sm" className="h-8 flex-1 gap-1.5 text-xs" onClick={() => onChat(pedido.id)} aria-label={`Abrir el chat del pedido a ${pedido.negocioNombre}`}>
                    <MessageCircle className="h-3.5 w-3.5" /> Chat
                  </Button>
                  {puedeSeguirDeliveryCuenta(pedido) && (
                    <Button size="sm" className="h-8 flex-1 gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => onSeguir(pedido.id)} aria-label={`Seguir en vivo el pedido a ${pedido.negocioNombre}`}>
                      <Navigation className="h-3.5 w-3.5" /> Seguir
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {restantes > 0 && (
          <p className="text-xs text-muted-foreground">
            {truncado ? `y ${restantes} o más` : `y ${restantes} más`} en «Ver todos los pedidos».
          </p>
        )}
      </section>

      <Button variant="outline" className="w-full justify-between" onClick={onConversaciones}>
        <span className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4" aria-hidden="true" /> Conversaciones
        </span>
        {noLeidos > 0 && (
          <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white">
            {noLeidos > 99 ? "99+" : noLeidos} sin leer
          </span>
        )}
      </Button>
    </div>
  )
}
