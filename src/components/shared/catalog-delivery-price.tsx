import type { EstadoCotizacionDelivery } from "@/lib/delivery-quote-client"
import { etiquetaPrecioDelivery } from "@/lib/delivery-quote-label"
import { cn, formatPrice } from "@/lib/utils"

export function CatalogDeliveryPrice({ cotizacion, deliveryMode, precioConfigurado, reintentar, className }: {
  cotizacion: EstadoCotizacionDelivery
  deliveryMode?: string
  precioConfigurado: number
  reintentar: () => void
  className?: string
}) {
  if (cotizacion.estado === "error") {
    return (
      <button type="button" onClick={reintentar} className="font-semibold text-muted-foreground underline-offset-2 hover:underline">
        Costo a confirmar · Reintentar
      </button>
    )
  }

  // Por zonas, el precio base no representa el de ningún destino.
  if (cotizacion.estado === "inactiva" && deliveryMode === "expert") {
    return <span className={cn("font-semibold", className)}>Por zona</span>
  }
  const etiqueta = cotizacion.estado === "inactiva" && precioConfigurado > 0
    ? formatPrice(precioConfigurado)
    : etiquetaPrecioDelivery(cotizacion, formatPrice)
  return <span className={cn("font-semibold", cotizacion.estado === "consultando" ? "text-muted-foreground" : className)}>{etiqueta}</span>
}
