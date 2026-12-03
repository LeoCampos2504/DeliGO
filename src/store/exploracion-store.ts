"use client"

import { create } from "zustand"
import { persist } from "zustand/middleware"
import { ubicacionExploracionValida, type UbicacionExploracion } from "@/lib/cobertura-exploracion"

// ============================================
// DeliGO — Ubicación de exploración (T7-F18-B/C/D, §12)
// ============================================
// Sólo en el dispositivo. Independiente del carrito: elegir dónde explorar
// NUNCA modifica `deliveryAddress` ni las direcciones guardadas, y cambiar la
// dirección de entrega NUNCA cambia la exploración (sólo la acción explícita
// «Explorar alrededor de mi dirección de entrega»). Nunca se envía al
// confirmar un pedido: la compuerta usa una lectura GPS fresca aparte.

interface ExploracionState {
  ubicacion: UbicacionExploracion | null
  setUbicacion: (ubicacion: UbicacionExploracion) => void
  limpiar: () => void
}

export const useExploracionStore = create<ExploracionState>()(
  persist(
    (set) => ({
      ubicacion: null,
      setUbicacion: (ubicacion) => {
        if (!ubicacionExploracionValida(ubicacion)) return
        set({ ubicacion })
      },
      limpiar: () => set({ ubicacion: null }),
    }),
    {
      name: "deligo-exploracion-v1",
      partialize: (state) => ({ ubicacion: state.ubicacion }),
      // Un valor corrupto o de otra versión se descarta: nunca se explora con
      // coordenadas inválidas (equivale a "sin exploración": nada se oculta).
      merge: (persisted, current) => {
        const ubicacion = (persisted as { ubicacion?: unknown } | null)?.ubicacion
        return { ...current, ubicacion: ubicacionExploracionValida(ubicacion) ? ubicacion : null }
      },
    }
  )
)
