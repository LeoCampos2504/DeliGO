"use client"

import { useEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Bike, Clock, Loader2, MapPin, RefreshCw, ShoppingBag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { LineaTiempoPedido } from "@/components/pedidos/linea-tiempo-pedido"
import { itemsDesdeInvitado, ListaItemsPedido } from "@/components/pedidos/lista-items-pedido"
import { useDetalleInvitado, useGeneracionInvitado } from "@/hooks/use-pedidos-invitado"
import {
  avisarCambioPedidosInvitado, claveInvitado, ErrorConsultaInvitado, marcarRevisadoInvitado, olvidarPedidoInvitado,
} from "@/lib/pedidos-invitado-cliente"
import { formatPrice, statusEmoji, statusLabel, timeAgo } from "@/lib/utils"

// T7-F19-C2: detalle de un pedido invitado. Sin mapa ni posición del repartidor (D-C2-6) y sin
// acciones. Cuando el detalle se mostró con un cambio sin revisar, informa el estado MOSTRADO
// (`POST …/revisado`); el servidor sólo lo marca si sigue siendo el vigente.

export function DetallePedidoInvitadoVista({ id }: { id: string }) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  const { data, error, isPending, refetch, isFetching } = useDetalleInvitado(id)
  const informado = useRef<string | null>(null)
  const sinAcceso = error instanceof ErrorConsultaInvitado && error.status === 404

  useEffect(() => {
    if (!data || !data.cambioSinRevisar) return
    const marca = `${generacion}:${data.id}:${data.estado}`
    if (informado.current === marca) return
    informado.current = marca
    void marcarRevisadoInvitado(data.id, data.estado).then((resultado) => {
      if (resultado === "revisado") avisarCambioPedidosInvitado(queryClient)
      else if (resultado === "desactualizado") void refetch()
      else if (resultado === "no_disponible") {
        olvidarPedidoInvitado(queryClient, generacion, data.id)
        queryClient.removeQueries({ queryKey: claveInvitado(generacion, "detalle", data.id) })
      } else informado.current = null
    })
  }, [data, generacion, queryClient, refetch])

  if (sinAcceso || (!data && error)) {
    return (
      <div className="py-10 text-center space-y-3" role="status">
        <p className="text-sm font-semibold">{sinAcceso ? "Este pedido ya no está disponible" : "No pudimos cargar el pedido"}</p>
        {!sinAcceso && (
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className="h-4 w-4 mr-1.5" /> Reintentar
          </Button>
        )}
      </div>
    )
  }
  if (isPending || !data) {
    return (
      <div className="py-10 flex justify-center" role="status" aria-label="Cargando pedido">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const esDomicilio = data.metodoEntrega === "domicilio"
  return (
    <article className="space-y-4" aria-labelledby={`pedido-invitado-${data.id}`}>
      <header className="space-y-1">
        <h3 id={`pedido-invitado-${data.id}`} className="font-bold text-base">{data.negocioNombre}</h3>
        <p className="text-xs text-muted-foreground">Pedido #{data.codigo}</p>
        <p className="text-sm font-semibold" aria-live="polite">
          {statusEmoji(data.estado)} {statusLabel(data.estado)}
        </p>
      </header>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5 font-medium">
          {esDomicilio ? <Bike className="h-3.5 w-3.5 text-primary" /> : <ShoppingBag className="h-3.5 w-3.5 text-primary" />}
          {esDomicilio ? "Delivery" : "Retiro en local"}
        </span>
        <span className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5" /> {timeAgo(new Date(data.fecha))}
        </span>
      </div>

      {data.estado !== "cancelado" && <LineaTiempoPedido estado={data.estado} metodoEntrega={data.metodoEntrega} />}

      {data.estado === "cancelado" && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm">
          <p className="font-semibold">Pedido cancelado</p>
          {data.canceladoMotivo && <p className="text-xs text-muted-foreground mt-1">{data.canceladoMotivo}</p>}
        </div>
      )}

      {esDomicilio && data.direccion && (
        <p className="text-xs text-muted-foreground">
          Entrega en: <span className="text-foreground">{data.direccion}</span>
          {data.referencia ? ` · ${data.referencia}` : ""}
        </p>
      )}

      {data.ubicacionLocal && (
        <a
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
          href={`https://www.google.com/maps/search/?api=1&query=${data.ubicacionLocal.lat},${data.ubicacionLocal.lng}`}
          target="_blank" rel="noopener noreferrer"
        >
          <MapPin className="h-4 w-4" /> Ver ubicación del local para retirar
        </a>
      )}

      <ListaItemsPedido items={itemsDesdeInvitado(data.items)} />

      <Separator />
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between"><dt className="text-muted-foreground">Productos</dt><dd>{formatPrice(data.totalProductos)}</dd></div>
        {data.precioDelivery > 0 && (
          <div className="flex justify-between"><dt className="text-muted-foreground">Envío</dt><dd>{formatPrice(data.precioDelivery)}</dd></div>
        )}
        {data.tarifaServicio > 0 && (
          <div className="flex justify-between"><dt className="text-muted-foreground">Servicio</dt><dd>{formatPrice(data.tarifaServicio)}</dd></div>
        )}
        <div className="flex justify-between font-bold"><dt>Total</dt><dd>{formatPrice(data.total)}</dd></div>
      </dl>
      {data.accesoHasta && (
        <p className="text-[11px] text-muted-foreground">
          Podés consultarlo en este navegador hasta el {new Date(data.accesoHasta).toLocaleDateString("es-AR")}.
        </p>
      )}
    </article>
  )
}
