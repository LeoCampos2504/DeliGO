import { createElement } from "react"
import {
  Bike,
  ChefHat,
  CircleCheck,
  CircleX,
  ClipboardList,
  Inbox,
  Package,
  PackageCheck,
  Search,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"

// Iconografía de interfaz: ícono Lucide de cada estado de pedido. Reemplaza visualmente a
// statusEmoji() en la interfaz del cliente; statusEmoji() se conserva para sus otros
// consumidores (texto plano y otros roles). Mismos estados y mismo valor por defecto.
const ICONOS_ESTADO: Record<string, LucideIcon> = {
  recibido: Inbox,
  confirmado: CircleCheck,
  aceptado: CircleCheck,
  preparando: ChefHat,
  esperando_repartidor: Search,
  en_camino: Bike,
  listo_para_retirar: Package,
  entregado: PackageCheck,
  cancelado: CircleX,
}

export function iconoEstadoPedido(estado: string): LucideIcon {
  return ICONOS_ESTADO[estado] ?? ClipboardList
}

/** Ícono decorativo del estado: acompaña siempre a la etiqueta textual (aria-hidden). */
export function EstadoPedidoIcono({
  estado,
  className,
  strokeWidth = 2,
}: {
  estado: string
  className?: string
  strokeWidth?: number
}) {
  // createElement: el ícono es uno de los componentes estáticos de Lucide del mapa anterior.
  return createElement(iconoEstadoPedido(estado), {
    className: cn("h-3.5 w-3.5 shrink-0", className),
    strokeWidth,
    "aria-hidden": true,
  })
}
