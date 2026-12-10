"use client"

import { formatPrice } from "@/lib/utils"
import { formatPedidoItemSecciones, getIngredientesQuitadosNombres } from "@/lib/pedido-item-personalizacion"
import type { ItemPedidoComprador } from "@/lib/pedido-comprador-proyeccion"

// T7-F19-C2: lista de ítems compartida por la cuenta y el invitado. La presentación recibe ítems ya
// interpretados; cada familia tiene su adaptador puro (sin recalcular precios ni permisos).

export interface ItemPresentacion {
  clave: string
  cantidad: number
  nombre: string
  detalle: string
  secciones: string[]
  agregados: string[]
  quitados: string[]
  subtotal: number
}

/** Ítem persistido de la cuenta (JSON en texto): mismo parseo que tenía `ItemsList`. */
export interface ItemCuentaCrudo {
  id: string
  nombre: string
  varianteNombre?: string | null
  precio: number
  cantidad: number
  agregados: string
  secciones: string
  ingredientesQuitados: unknown
  talle: string
  color: string
}

export function itemsDesdeCuenta(items: ItemCuentaCrudo[]): ItemPresentacion[] {
  return items.map((item) => {
    let agregados: string[] = []
    try {
      const parsed = JSON.parse(item.agregados || "[]")
      agregados = Array.isArray(parsed) ? parsed.map((a: { nombre: string } | string) => typeof a === "string" ? a : a.nombre) : []
    } catch {
      agregados = []
    }
    return {
      clave: item.id,
      cantidad: item.cantidad,
      nombre: item.nombre,
      detalle: [item.varianteNombre, item.talle, item.color].filter(Boolean).join(" · "),
      secciones: formatPedidoItemSecciones(item.secciones),
      agregados,
      // P1-A.2A-i: acepta formato histórico o estructurado
      quitados: getIngredientesQuitadosNombres(item.ingredientesQuitados),
      subtotal: item.precio * item.cantidad,
    }
  })
}

/** Ítem de la proyección invitada de C1 (ya interpretado por los parsers compartidos). */
export function itemsDesdeInvitado(items: ItemPedidoComprador[]): ItemPresentacion[] {
  return items.map((item, i) => ({
    clave: String(i),
    cantidad: item.cantidad,
    nombre: item.nombre,
    detalle: [item.varianteNombre, item.talle, item.color].filter(Boolean).join(" · "),
    secciones: formatPedidoItemSecciones(item.secciones),
    agregados: item.agregados.map((a) => a.nombre),
    quitados: item.ingredientesQuitados,
    subtotal: item.precio * item.cantidad,
  }))
}

export function ListaItemsPedido({ items }: { items: ItemPresentacion[] }) {
  return (
    <div className="space-y-2 max-h-48 overflow-y-auto scrollbar-thin">
      {items.map((item) => (
        <div key={item.clave} className="flex items-start gap-3 p-2 rounded-lg bg-muted/30">
          <div className="w-8 h-8 rounded-md bg-primary/10 flex items-center justify-center shrink-0 text-xs font-bold text-primary">
            {item.cantidad}x
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{item.nombre}</p>
            {item.detalle && <p className="text-[11px] text-muted-foreground">{item.detalle}</p>}
            {item.secciones.length > 0 && (
              <p className="text-[11px] text-primary/70">
                {item.secciones.join(" · ")}
              </p>
            )}
            {item.agregados.length > 0 && (
              <p className="text-[11px] text-primary/70">
                + {item.agregados.join(", ")}
              </p>
            )}
            {item.quitados.length > 0 && (
              <p className="text-[11px] text-red-500/70 dark:text-red-400/70">
                Sin {item.quitados.join(", ")}
              </p>
            )}
          </div>
          <span className="text-xs font-semibold shrink-0">
            {formatPrice(item.subtotal)}
          </span>
        </div>
      ))}
    </div>
  )
}
