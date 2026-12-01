"use client"

// ============================================
// Caja — navegación por secciones e indicador de turno (presentación)
// ============================================
// Patrón de la Caja de Terminal (Vender · Turno · Ventas anteriores · Salidas de Caja) en un control segmentado
// compacto pensado primero para el celular: una sola fila, ícono + rótulo corto, sin desplazamiento horizontal.
// Sólo presentación: no decide permisos ni conoce reglas de turnos, ventas o dinero. Las secciones se ocultan
// (nunca se desmontan) desde la página que lo usa, así el carrito y los intentos pendientes no se pierden.

import type { ComponentType } from "react"
import { BadgeCheck, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"

export interface PestanaCaja<T extends string> {
  id: T
  texto: string
  /** Rótulo corto para pantallas chicas (por defecto, `texto`). */
  corto?: string
  icono: ComponentType<{ className?: string }>
  /** Marca discreta (p. ej. etiquetas pendientes). */
  aviso?: boolean
}

export function CajaNavegacion<T extends string>({
  pestanas,
  activa,
  onCambiar,
  idBase,
}: {
  pestanas: Array<PestanaCaja<T>>
  activa: T
  onCambiar: (id: T) => void
  idBase: string
}) {
  return (
    <nav aria-label="Secciones de Caja" className="sticky top-0 z-20 -mx-3 bg-background/95 px-3 py-1.5 backdrop-blur sm:-mx-4 sm:px-4">
      <div
        role="tablist"
        aria-label="Secciones de Caja"
        className="grid gap-1 rounded-2xl border border-border/60 bg-muted/40 p-1"
        style={{ gridTemplateColumns: `repeat(${pestanas.length}, minmax(0, 1fr))` }}
      >
        {pestanas.map((p) => {
          const seleccionada = p.id === activa
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              id={`${idBase}-tab-${p.id}`}
              aria-selected={seleccionada}
              aria-controls={`${idBase}-panel-${p.id}`}
              data-testid={`pestana-${p.id}`}
              onClick={() => onCambiar(p.id)}
              className={cn(
                "relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-semibold leading-tight transition-colors sm:flex-row sm:gap-1.5 sm:text-sm",
                seleccionada ? "bg-background text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
              )}
            >
              <p.icono className="h-4 w-4 shrink-0" />
              <span className="max-w-full truncate sm:hidden">{p.corto ?? p.texto}</span>
              <span className="hidden truncate sm:inline">{p.texto}</span>
              {p.aviso && <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-500" />}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

/** Estado del turno CONFIRMADO por el servidor: indefinido = verificando; null = sin turno. */
export function IndicadorTurnoCaja({ turno }: { turno: { cajaNombre: string } | null | undefined }) {
  if (turno === undefined) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 px-2 py-1 text-[11px] font-semibold text-muted-foreground" data-testid="indicador-turno-verificando">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Turno…
      </span>
    )
  }
  if (turno === null) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100" data-testid="indicador-sin-turno">
        Sin turno abierto
      </span>
    )
  }
  return (
    <span data-testid="indicador-turno" className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
      <BadgeCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">Turno abierto · {turno.cajaNombre}</span>
    </span>
  )
}
