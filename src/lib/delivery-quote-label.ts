// T7-F18-A (observación visual de la certificación de 31686b6e) — texto del costo
// de delivery según el estado de la cotización. Sólo presentación: el importe
// que se suma al total y se envía al pedido sigue saliendo de la cotización
// válida (y el servidor recalcula con resolveDeliveryQuote). Una cotización
// desconocida, fallida o inexistente NUNCA se muestra como «Gratis».
import type { EstadoCotizacionDelivery } from "@/lib/delivery-quote-client"

export function etiquetaPrecioDelivery(
  estado: EstadoCotizacionDelivery,
  formatearPrecio: (importe: number) => string
): string {
  switch (estado.estado) {
    case "valida":
      return estado.precioDelivery > 0 ? formatearPrecio(estado.precioDelivery) : "Gratis"
    case "consultando":
      return "Calculando…"
    case "fuera_de_zona":
    case "no_disponible":
      return "No disponible"
    case "error":
    case "inactiva":
    default:
      return "A confirmar"
  }
}
