"use client"

import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"
import { esCarritoInvitadoConfirmado, huboCambiosTrasCompraInvitada, type CarritoCompraInvitada } from "@/lib/compra-invitado-cliente"
import { CART_STORAGE_NAME } from "@/lib/compra-invitado-contrato"

// ============================================
// Cart item types
// ============================================

export interface CartItemAgregado {
  id: string
  nombre: string
  precio: number
}

export interface CartItemSecciones {
  [sectionName: string]: string | Record<string, number> // string = single select, Record = multi-select with quantities
}

// ============================================
// Delivery address types
// ============================================

export interface DeliveryAddress {
  lat: number
  lng: number
  direccion: string
  referencia: string
  alias?: string
  direccionId?: string // links to the Direccion record in DB
}

export interface CartItem {
  key: string // unique identifier for this specific cart entry
  productoId: string
  // P2-T56-R2C-F2: identifies the specific ProductoVariante chosen, when the
  // product has variants. null/undefined for every product without
  // variants — existing cart items keep working unchanged. Two different
  // variants of the same product are always distinct cart lines (see
  // generateCartItemKey).
  varianteId?: string | null
  // Snapshot-for-display only, mirrors PedidoItem.varianteNombre — the
  // server always re-derives price/name authoritatively from the DB, this
  // is never trusted as a price source.
  varianteNombre?: string | null
  nombre: string
  precio: number
  cantidad: number
  agregados: CartItemAgregado[]
  secciones: CartItemSecciones
  // OWN-PRODUCT-OPTION-PRICES-R1: local/display-only price contribution of
  // each selected own-section option, keyed `sectionName::optionName`
  // (already multiplied by quantity for multi-select) — mirrors
  // PedidoItem.seccionesPrecios server-side. Never sent to the server as
  // an authoritative price: POST /api/pedidos only ever receives
  // `secciones` (labels/quantities) and always re-derives the real price
  // from the stored Producto. Optional so every existing call site that
  // builds a CartItem without touching secciones still compiles.
  seccionesPrecios?: Record<string, number>
  ingredientesQuitados: string[] // ingredient names removed
  talle: string
  color: string
  notas: string
}

// Generate a unique key for a cart item based on its options
export function generateCartItemKey(item: Omit<CartItem, "key">): string {
  const seccionesStr = Object.entries(item.secciones)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => {
      if (typeof v === "string") return `${k}:${v}`
      // Record<string, number> — sort entries for stable key
      const sorted = Object.entries(v as Record<string, number>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([ok, ov]) => `${ok}x${ov}`)
        .join(",")
      return `${k}:{${sorted}}`
    })
    .join("|")

  const parts = [
    item.productoId,
    item.varianteId ?? "",
    item.agregados.map((a) => a.id).sort().join(","),
    seccionesStr,
    item.ingredientesQuitados.sort().join(","),
    item.talle,
    item.color,
  ]
  return parts.join("::")
}

// ============================================
// Cart store state & actions
// ============================================

interface CartState {
  // Active business context
  activeNegocioId: string | null
  activeNegocioSlug: string | null
  activeNegocioNombre: string | null
  precioDelivery: number

  // Cart items (per business)
  items: CartItem[]
  compraCarritoId: string | null
  compraCarritoRevision: string | null

  // Delivery address
  deliveryAddress: DeliveryAddress | null
  savedAddresses: DeliveryAddress[]

  // Current public display value; POST /api/pedidos remains authoritative.
  tarifaServicio: number

  // Hydration flag
  _hasHydrated: boolean

  // Actions
  setActiveNegocio: (
    negocioId: string,
    slug: string,
    nombre: string,
    precioDelivery: number
  ) => void
  clearActiveNegocio: () => void
  addItem: (item: Omit<CartItem, "key">) => void
  removeItem: (key: string) => void
  updateQuantity: (key: string, cantidad: number) => void
  clearCart: () => void
  marcarEdicionInvitada: (carrito: CarritoCompraInvitada) => void
  conciliarCompraInvitada: (carrito: CarritoCompraInvitada) => boolean
  separarCarritoConfirmado: (carrito: CarritoCompraInvitada) => void
  setDeliveryAddress: (address: DeliveryAddress | null) => void
  addSavedAddress: (address: DeliveryAddress) => void
  removeSavedAddress: (index: number) => void
  setTarifaServicio: (value: number) => void
  setHasHydrated: (v: boolean) => void

  // Computed-like getters
  totalProductos: () => number
  total: () => number
  totalItems: () => number
}

const sinItems = { items: [], compraCarritoId: null, compraCarritoRevision: null }
let soloMemoria = false

function actualizarSinPersistir(actualizar: () => void) {
  const anterior = soloMemoria
  soloMemoria = true
  try { actualizar() } finally { soloMemoria = anterior }
}

function revisionDelCarrito() {
  return globalThis.crypto?.randomUUID?.() ?? null
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      activeNegocioId: null,
      activeNegocioSlug: null,
      activeNegocioNombre: null,
      precioDelivery: 0,
      ...sinItems,
      deliveryAddress: null,
      savedAddresses: [],
      tarifaServicio: 0,
      _hasHydrated: false,

      setActiveNegocio: (
        negocioId: string,
        slug: string,
        nombre: string,
        precioDelivery: number
      ) => {
        const state = get()
        // If switching to a different business, clear the cart
        if (state.activeNegocioId && state.activeNegocioId !== negocioId) {
          set({
            activeNegocioId: negocioId,
            activeNegocioSlug: slug,
            activeNegocioNombre: nombre,
            precioDelivery,
            ...sinItems,
          })
        } else {
          const actualizar = () => set({
            activeNegocioId: negocioId,
            activeNegocioSlug: slug,
            activeNegocioNombre: nombre,
            precioDelivery,
          })
          if (state.items.length) actualizar()
          else actualizarSinPersistir(actualizar)
        }
      },

      clearActiveNegocio: () => {
        set({
          activeNegocioId: null,
          activeNegocioSlug: null,
          activeNegocioNombre: null,
          precioDelivery: 0,
          ...sinItems,
        })
      },

      addItem: (item: Omit<CartItem, "key">) => {
        const key = generateCartItemKey(item)
        const state = get()
        const existingIndex = state.items.findIndex((i) => i.key === key)

        if (existingIndex >= 0) {
          // Same product + same options: increase quantity
          const updated = [...state.items]
          updated[existingIndex] = {
            ...updated[existingIndex],
            cantidad: updated[existingIndex].cantidad + item.cantidad,
          }
          set({ items: updated, compraCarritoRevision: revisionDelCarrito() })
        } else {
          set({
            items: [...state.items, { ...item, key }],
            compraCarritoId: state.items.length ? state.compraCarritoId : revisionDelCarrito(),
            compraCarritoRevision: revisionDelCarrito(),
          })
        }
      },

      removeItem: (key: string) => {
        const items = get().items.filter((i) => i.key !== key)
        set(items.length ? { items, compraCarritoRevision: revisionDelCarrito() } : sinItems)
      },

      updateQuantity: (key: string, cantidad: number) => {
        if (cantidad <= 0) {
          get().removeItem(key)
          return
        }
        set({
          items: get().items.map((i) =>
            i.key === key ? { ...i, cantidad } : i
          ),
          compraCarritoRevision: revisionDelCarrito(),
        })
      },

      clearCart: () => {
        set({ ...sinItems, activeNegocioId: null, activeNegocioSlug: null, activeNegocioNombre: null, precioDelivery: 0 })
      },

      marcarEdicionInvitada: (carrito) => {
        const actual = get()
        if (actual.activeNegocioId === carrito.negocioId && actual.compraCarritoId === carrito.carritoId &&
            actual.compraCarritoRevision === carrito.revision) {
          set({ compraCarritoRevision: revisionDelCarrito() })
        }
      },

      conciliarCompraInvitada: (carrito) => {
        const actual = get()
        if (actual.activeNegocioId !== carrito.negocioId || actual.compraCarritoId !== carrito.carritoId ||
            actual.compraCarritoRevision !== carrito.revision || !esCarritoInvitadoConfirmado(carrito)) return false
        // El intento confirmado invalida sólo esa revisión. Una escritura del
        // carrito vacío podría sobrescribir la edición guardada en otra pestaña.
        actualizarSinPersistir(() => set(sinItems))
        return true
      },

      separarCarritoConfirmado: (carrito) => {
        const actual = get()
        if (actual.activeNegocioId === carrito.negocioId && actual.compraCarritoId === carrito.carritoId &&
            actual.compraCarritoRevision === carrito.revision && huboCambiosTrasCompraInvitada(carrito)) {
          set({ compraCarritoId: crypto.randomUUID(), compraCarritoRevision: crypto.randomUUID() })
        }
      },

      setDeliveryAddress: (address: DeliveryAddress | null) => {
        set({ deliveryAddress: address })
      },

      addSavedAddress: (address: DeliveryAddress) => {
        const current = get().savedAddresses
        // Avoid duplicates based on lat/lng proximity
        const isDuplicate = current.some(
          (a) => Math.abs(a.lat - address.lat) < 0.0001 && Math.abs(a.lng - address.lng) < 0.0001
        )
        if (!isDuplicate) {
          set({ savedAddresses: [...current, address] })
        }
      },

      removeSavedAddress: (index: number) => {
        const current = get().savedAddresses
        set({ savedAddresses: current.filter((_, i) => i !== index) })
      },

      setTarifaServicio: (value: number) => {
        actualizarSinPersistir(() => set({ tarifaServicio: value }))
      },

      setHasHydrated: (v: boolean) => {
        actualizarSinPersistir(() => set({ _hasHydrated: v }))
      },

      // Computed getters
      totalProductos: () => {
        return get().items.reduce((sum, item) => {
          const agregadosTotal = item.agregados.reduce(
            (aSum, a) => aSum + a.precio,
            0
          )
          // OWN-PRODUCT-OPTION-PRICES-R1: seccionesPrecios values are
          // already the full per-selection contribution (quantity already
          // multiplied in) — sum them directly, same as agregados.
          const seccionesTotal = Object.values(item.seccionesPrecios ?? {}).reduce(
            (sSum, precio) => sSum + precio,
            0
          )
          return sum + (item.precio + agregadosTotal + seccionesTotal) * item.cantidad
        }, 0)
      },

      total: () => {
        const state = get()
        return state.totalProductos() + state.tarifaServicio + state.precioDelivery
      },

      totalItems: () => {
        return get().items.reduce((sum, item) => sum + item.cantidad, 0)
      },
    }),
    {
      name: CART_STORAGE_NAME,
      storage: createJSONStorage(() => {
        if (typeof localStorage === "undefined") throw new Error("Almacenamiento del carrito no disponible")
        return {
          getItem: key => localStorage.getItem(key),
          setItem: (key, value) => { if (!soloMemoria) localStorage.setItem(key, value) },
          removeItem: key => localStorage.removeItem(key),
        }
      }),
      partialize: (state) => ({
        activeNegocioId: state.activeNegocioId,
        activeNegocioSlug: state.activeNegocioSlug,
        activeNegocioNombre: state.activeNegocioNombre,
        precioDelivery: state.precioDelivery,
        items: state.items,
        compraCarritoId: state.compraCarritoId,
        compraCarritoRevision: state.compraCarritoRevision,
        deliveryAddress: state.deliveryAddress,
        savedAddresses: state.savedAddresses,
      }),
      merge: (persistido, inicial) => {
        const carrito = { ...inicial, ...(persistido as Partial<CartState> | undefined) }
        if (carrito.activeNegocioId && esCarritoInvitadoConfirmado({
          negocioId: carrito.activeNegocioId, carritoId: carrito.compraCarritoId, revision: carrito.compraCarritoRevision,
        })) return { ...carrito, ...sinItems }
        return carrito
      },
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true)
      },
    }
  )
)
