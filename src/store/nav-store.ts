"use client"

import { create } from "zustand"
import { persist } from "zustand/middleware"

// ============================================
// Client navigation tabs
// ============================================

// T7-F19-C2 (acceso unificado): «Pedidos» dejó de ser una pestaña del BottomNav. La sección completa
// vive en `/cliente/mis-pedidos` y se abre desde la burbuja «Mis pedidos». Los enlaces antiguos con
// `?tab=pedidos` se redirigen a esa ruta (next.config.ts y `/cliente`), sin pasar por esta store.
export type ClientTab = "inicio" | "favoritos" | "promos" | "perfil"

export const PESTANAS_CLIENTE: readonly ClientTab[] = ["inicio", "favoritos", "promos", "perfil"]

/** Un valor persistido o recibido que no es una pestaña vigente (p. ej., el antiguo «pedidos») es Inicio. */
export function normalizarPestanaCliente(valor: unknown): ClientTab {
  return typeof valor === "string" && (PESTANAS_CLIENTE as readonly string[]).includes(valor) ? (valor as ClientTab) : "inicio"
}

interface NavState {
  activeTab: ClientTab
  setActiveTab: (tab: ClientTab) => void
  openAddressForm: boolean // flag to auto-open address form in profile
  setOpenAddressForm: (v: boolean) => void
  _hasHydrated: boolean
  setHasHydrated: (v: boolean) => void
}

export const useNavStore = create<NavState>()(
  persist(
    (set) => ({
      activeTab: "inicio" as ClientTab,
      setActiveTab: (tab: ClientTab) => set({ activeTab: normalizarPestanaCliente(tab) }),
      openAddressForm: false,
      setOpenAddressForm: (v: boolean) => set({ openAddressForm: v }),
      _hasHydrated: false,
      setHasHydrated: (v: boolean) => set({ _hasHydrated: v }),
    }),
    {
      name: "deligo-nav",
      // Versión 1 (T7-F19-C2): un `activeTab` guardado como «pedidos» (o desconocido) migra a Inicio.
      version: 1,
      migrate: (persistido) => ({ activeTab: normalizarPestanaCliente((persistido as { activeTab?: unknown } | null)?.activeTab) }),
      // También con la versión vigente: un valor manipulado o corrupto nunca llega a la store.
      merge: (persistido, actual) => ({ ...actual, activeTab: normalizarPestanaCliente((persistido as { activeTab?: unknown } | null)?.activeTab) }),
      partialize: (state) => ({ activeTab: normalizarPestanaCliente(state.activeTab) }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true)
      },
    }
  )
)
