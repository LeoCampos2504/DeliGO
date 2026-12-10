"use client"

import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import type { LucideIcon } from "lucide-react"
import { iconoEstadoPedido } from "@/components/shared/estado-pedido-icono"

// T7-F19-C2: línea de tiempo compartida por la cuenta (`client-orders-panel`) y el invitado. Extraída
// sin cambios de comportamiento; `client-orders-panel` reexporta los mapas y funciones de pasos.

// P2-T29B-R1: mapping explícito estado -> índice de paso, independiente de
// findIndex sobre un array de labels — así "aceptado"/"esperando_repartidor"
// (ausentes en cualquier lista literal anterior) ya no apagan la barra de
// progreso. Un índice por debajo del actual se muestra completado aunque el
// pedido nunca haya pasado literalmente por ese estado (legacy
// recibido->preparando->en_camino salta esperando_repartidor sin apagar el
// paso "Buscando delivery" — feedback físico del operador, P2-T29B-R1 §7).
export const DOMICILIO_STEP_INDEX: Record<string, number> = {
  recibido: 0,
  confirmado: 0, // legacy: ningún flujo activo hoy emite este estado
  aceptado: 0,
  preparando: 1,
  esperando_repartidor: 2,
  en_camino: 3,
  listo_para_retirar: 4, // domicilio no debería llegar acá; se preserva por compat
  entregado: 4,
}

export const RETIRO_STEP_INDEX: Record<string, number> = {
  recibido: 0,
  aceptado: 0,
  confirmado: 1, // legacy: ningún flujo activo hoy emite este estado
  preparando: 2,
  listo_para_retirar: 3,
  entregado: 3,
}

// Primer nodo dinámico (decisión del operador, P2-T29B-R1 §5): una vez que
// el negocio aceptó (cualquier estado posterior a recibido/confirmado), el
// nodo "Recibido" pasa a mostrarse como "Aceptado" EN EL MISMO lugar —
// nunca coexisten como dos nodos separados.
function firstTimelineStepMeta(estado: string): { label: string; icon: LucideIcon } {
  const isAcceptedOrLater = estado !== "recibido" && estado !== "confirmado"
  return isAcceptedOrLater
    ? { label: "Aceptado", icon: iconoEstadoPedido("aceptado") }
    : { label: "Recibido", icon: iconoEstadoPedido("recibido") }
}

// Domicilio: exactamente 5 posiciones visuales (decisión del operador,
// P2-T29B-R1 §3) — nunca 6.
export function domicilioTimelineSteps(estado: string) {
  const first = firstTimelineStepMeta(estado)
  return [
    { key: "recibido", label: first.label, icon: first.icon },
    { key: "preparando", label: "Preparando", icon: iconoEstadoPedido("preparando") },
    { key: "esperando_repartidor", label: "Buscando delivery", icon: iconoEstadoPedido("esperando_repartidor") },
    { key: "en_camino", label: "En camino", icon: iconoEstadoPedido("en_camino") },
    { key: "listo_para_retirar", label: "Listo", icon: iconoEstadoPedido("listo_para_retirar") },
  ]
}

// Retiro: mismo layout de 4 posiciones que ya existía (no se introduce
// "Buscando delivery" — no corresponde a este flujo, P2-T29B-R1 §8), sólo se
// corrige que "aceptado" ya no apague la timeline.
export function retiroTimelineSteps(estado: string) {
  const first = firstTimelineStepMeta(estado)
  return [
    { key: "recibido", label: first.label, icon: first.icon },
    { key: "confirmado", label: "Confirmado", icon: iconoEstadoPedido("confirmado") },
    { key: "preparando", label: "Preparando", icon: iconoEstadoPedido("preparando") },
    { key: "listo_para_retirar", label: "Listo", icon: iconoEstadoPedido("listo_para_retirar") },
  ]
}

export function LineaTiempoPedido({ estado, metodoEntrega }: { estado: string; metodoEntrega: string }) {
  const isDelivery = metodoEntrega === "domicilio"
  // P2-T29B-R1: mapping explícito por estado (ver DOMICILIO_STEP_INDEX /
  // RETIRO_STEP_INDEX arriba) en vez de findIndex sobre el array de labels.
  const relevantSteps = isDelivery ? domicilioTimelineSteps(estado) : retiroTimelineSteps(estado)
  const adjustedStepIndex = (isDelivery ? DOMICILIO_STEP_INDEX : RETIRO_STEP_INDEX)[estado] ?? -1

  return (
    <div className="mb-3">
      <div className="flex items-center justify-between relative">
        {/* Background line */}
        <div className="absolute top-4 left-4 right-4 h-0.5 bg-muted" />
        {/* Progress line */}
        <div
          className="absolute top-4 left-4 h-0.5 bg-primary transition-all duration-500"
          style={{
            width: adjustedStepIndex >= 0
              ? `${(adjustedStepIndex / (relevantSteps.length - 1)) * 100}%`
              : "0%",
          }}
        />

        {relevantSteps.map((step, i) => {
          const isCompleted = i <= adjustedStepIndex
          const isCurrent = i === adjustedStepIndex
          return (
            <div key={step.key} className="relative flex flex-col items-center z-10">
              <motion.div
                className={cn(
                  "w-8 h-8 rounded-full flex items-center justify-center text-sm border-2 transition-all duration-300",
                  isCompleted
                    ? "bg-primary border-primary text-primary-foreground"
                    : "bg-background border-muted-foreground/30 text-muted-foreground/50",
                  isCurrent && "ring-4 ring-primary/20 scale-110"
                )}
                initial={isCurrent ? { scale: 0.8 } : {}}
                animate={isCurrent ? { scale: 1.1 } : {}}
                transition={{ type: "spring", stiffness: 300, damping: 20 }}
              >
                {isCompleted ? <step.icon className="h-4 w-4" strokeWidth={2} aria-hidden="true" /> : (i + 1)}
              </motion.div>
              <span
                className={cn(
                  "text-[9px] mt-1 font-medium text-center leading-tight",
                  isCompleted ? "text-foreground" : "text-muted-foreground/50"
                )}
              >
                {step.label}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
