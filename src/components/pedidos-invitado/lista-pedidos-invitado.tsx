"use client"

import { useState } from "react"
import { ChevronRight, Loader2, MessageCircle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useMasPedidosInvitado, usePrimeraPaginaInvitado } from "@/hooks/use-pedidos-invitado"
import type { PedidoListadoInvitado } from "@/lib/pedidos-invitado-cliente"
import { cn, formatPrice, statusLabel, timeAgo } from "@/lib/utils"
import { EstadoPedidoIcono } from "@/components/shared/estado-pedido-icono"

// T7-F19-C2: lista de pedidos invitados (panel rápido y sección completa). Primera página de una sola
// instantánea con ambas secciones; «Cargar más» por sección con los cursores opacos de C1. Los ids
// repetidos se descartan (un pedido puede pasar de sección entre páginas); la primera página manda.

export const SIN_PEDIDOS_INVITADO = "Todavía no hay pedidos como invitado en este navegador"

function TarjetaPedido({ pedido, onAbrir }: { pedido: PedidoListadoInvitado; onAbrir: (id: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onAbrir(pedido.id)}
        className="w-full flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-left hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${pedido.negocioNombre}, pedido ${pedido.codigo}, ${statusLabel(pedido.estado)}${pedido.cambioSinRevisar ? ", con novedades" : ""}${(pedido.chatNoLeidos ?? 0) > 0 ? `, ${pedido.chatNoLeidos} mensajes sin leer` : ""}`}
      >
        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
          <EstadoPedidoIcono estado={pedido.estado} className="h-[18px] w-[18px]" />
          {pedido.cambioSinRevisar && <span className="absolute -top-0.5 -right-1 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-card" />}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold truncate">{pedido.negocioNombre}</span>
          <span className="block text-xs text-muted-foreground">
            #{pedido.codigo} · {statusLabel(pedido.estado)} · {timeAgo(new Date(pedido.fecha))}
          </span>
        </span>
        {(pedido.chatNoLeidos ?? 0) > 0 && (
          <span aria-hidden="true" data-indicador="mensajes" className="h-5 min-w-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center gap-0.5 shrink-0">
            <MessageCircle className="h-2.5 w-2.5" />
            {(pedido.chatNoLeidos ?? 0) > 99 ? "99+" : pedido.chatNoLeidos}
          </span>
        )}
        <span className="text-sm font-bold shrink-0">{formatPrice(pedido.total)}</span>
        <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
      </button>
    </li>
  )
}

function Seccion({ titulo, pedidos, cursor, seccion, vistos, onAbrir }: {
  titulo: string; pedidos: PedidoListadoInvitado[]; cursor: string | null; seccion: "activos" | "recientes"
  vistos: Set<string>; onAbrir: (id: string) => void
}) {
  const [pedirMas, setPedirMas] = useState(false)
  const mas = useMasPedidosInvitado(seccion, cursor, pedirMas)
  const adicionales: PedidoListadoInvitado[] = []
  for (const pagina of mas.data?.pages ?? []) {
    for (const pedido of pagina.pedidos) {
      if (vistos.has(pedido.id)) continue
      vistos.add(pedido.id)
      adicionales.push(pedido)
    }
  }
  const hayMas = cursor !== null && (!pedirMas || mas.hasNextPage)
  if (pedidos.length === 0 && adicionales.length === 0) return null
  return (
    <section aria-label={titulo} className="space-y-2">
      <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{titulo}</h3>
      <ul className="space-y-2">
        {[...pedidos, ...adicionales].map((pedido) => <TarjetaPedido key={pedido.id} pedido={pedido} onAbrir={onAbrir} />)}
      </ul>
      {hayMas && (
        <Button
          variant="ghost" size="sm" className="w-full" disabled={mas.isFetching}
          onClick={() => (pedirMas ? void mas.fetchNextPage() : setPedirMas(true))}
        >
          {mas.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : "Cargar más"}
        </Button>
      )}
    </section>
  )
}

export function ListaPedidosInvitado({ onAbrir, className }: { onAbrir: (id: string) => void; className?: string }) {
  const { data, error, isPending, refetch, isFetching } = usePrimeraPaginaInvitado(true)
  if (isPending) {
    return <div className="py-10 flex justify-center" role="status" aria-label="Cargando pedidos"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
  }
  if (!data) {
    return (
      <div className="py-10 text-center space-y-3" role="status">
        <p className="text-sm font-semibold">{error ? "No pudimos cargar tus pedidos" : SIN_PEDIDOS_INVITADO}</p>
        {error ? <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}><RefreshCw className="h-4 w-4 mr-1.5" /> Reintentar</Button> : null}
      </div>
    )
  }
  const vistos = new Set([...data.activos, ...data.recientes].map((pedido) => pedido.id))
  if (data.activos.length === 0 && data.recientes.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground" role="status">{SIN_PEDIDOS_INVITADO}</p>
  }
  return (
    <div className={cn("space-y-5", className)}>
      <Seccion titulo="En curso" pedidos={data.activos} cursor={data.siguienteActivos} seccion="activos" vistos={vistos} onAbrir={onAbrir} />
      <Seccion titulo="Recientes" pedidos={data.recientes} cursor={data.siguienteRecientes} seccion="recientes" vistos={vistos} onAbrir={onAbrir} />
    </div>
  )
}
