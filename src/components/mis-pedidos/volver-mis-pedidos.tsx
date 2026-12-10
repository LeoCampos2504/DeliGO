"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { consumirOrigenMisPedidos, RUTA_INICIO_CLIENTE } from "@/lib/mis-pedidos-navegacion"

// T7-F19-C2 (acceso unificado): regreso manual visible de la sección completa «Mis pedidos».
// - Con origen registrado por la burbuja en esta carga (consumido una sola vez al montar esta
//   instancia): la entrada anterior del historial es el catálogo o negocio de origen → `router.back()`.
// - Sin origen (enlace directo, notificación, recarga, PWA en frío, regreso con Adelante):
//   `router.replace("/cliente")`. Nunca navega a una ruta externa ni reabre el panel rápido.

export function VolverMisPedidos() {
  const router = useRouter()
  const [origen] = useState(() => (typeof window === "undefined" ? null : consumirOrigenMisPedidos()))
  const volver = () => {
    if (origen) router.back()
    else router.replace(RUTA_INICIO_CLIENTE)
  }
  return (
    <button
      type="button"
      onClick={volver}
      aria-label={origen ? "Volver a la página anterior" : "Volver al inicio"}
      className="fixed left-3 z-40 top-[calc(env(safe-area-inset-top,0px)+0.5rem)] flex items-center gap-1 rounded-full bg-background/90 backdrop-blur px-3 py-1.5 text-xs font-bold text-foreground shadow-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      Volver
    </button>
  )
}
