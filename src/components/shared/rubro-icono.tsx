import { createElement } from "react"
import { Shirt, Store, Utensils, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

// Iconografía de interfaz: ícono Lucide del rubro, para negocios sin logo y productos sin
// imagen. Coincide con los filtros de categorías del inicio del cliente.
export function iconoRubro(rubro: string | null | undefined): LucideIcon {
  if (rubro === "restaurante") return Utensils
  if (rubro === "ropa") return Shirt
  return Store
}

/** Ícono decorativo del rubro (aria-hidden): el nombre del negocio o producto ya lo acompaña. */
export function RubroIcono({
  rubro,
  className,
  strokeWidth = 2,
}: {
  rubro: string | null | undefined
  className?: string
  strokeWidth?: number
}) {
  // createElement: el ícono es uno de los componentes estáticos de Lucide de iconoRubro().
  return createElement(iconoRubro(rubro), { className: cn("shrink-0", className), strokeWidth, "aria-hidden": true })
}
