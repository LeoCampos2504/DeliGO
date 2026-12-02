"use client"

import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import { Loader2, MapPin, Receipt, RefreshCw } from "lucide-react"
import { fetchMesaClienteCuenta, type MesaClienteCuentaOutcome } from "@/lib/mesa-cliente-cuenta-client"
import {
  computeMesaClienteCuentaUiStateFromStore,
  createMesaClienteCuentaStore,
  mesaClienteCuentaSessionKey,
  reduceMesaClienteCuentaStore,
} from "@/lib/mesa-cliente-cuenta-ui"
import { formatPrice } from "@/lib/utils"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { MesaAccountDetail } from "@/components/shared/mesa-account-detail"

// ============================================
// DeliGO — Panel público de cuenta de mesa para el cliente (23-B)
// ============================================
// Autocontenido: mismo espíritu que MesaOccupancyControl/MesaCuentaDialog/
// CancelarPedidoMesaDialog (src/components/operativo/) — gestiona su propio
// fetch/estado/polling y no asume nada sobre cómo el host maneja el resto de
// sus datos. Solo recibe `slug`/`mesaNumero` (datos públicos, los mismos ya
// impresos en el QR) — nunca negocioId/mesaId/ocupacionId: la autorización
// real la resuelve el servidor exclusivamente a partir de la cookie HttpOnly
// `deligo_mesa_occupancy` (ver src/lib/mesa-cliente-cuenta.ts).
//
// Cuando no hay sesión de cuenta activa para esta mesa (la mayoría de los
// casos: geocerca no calibrada, o el cliente todavía no fue confirmado
// "inside"), el panel NO renderiza nada — no es un estado de error, es el
// estado normal de una mesa sin cuenta pública todavía disponible.
//
// T7-F5 (F-T7-16): si esta pestaña YA tuvo una cuenta activa o una verificación
// confirmada y la autorización se pierde (sin_sesion posterior, o un pedido
// rechazado por credencial inválida — avisado por la página), muestra un aviso con
// «Verificar ubicación» (flujo de geocerca de la página). Nunca se re-verifica solo
// desde el polling. Estado y transiciones: reductor puro en mesa-cliente-cuenta-ui.ts.

const POLL_INTERVAL_MS = 15000

/** Aviso de la página para ESTA mesa: `nonce` distinto = evento nuevo. */
export interface MesaClienteCuentaAviso {
  sessionKey: string
  nonce: number
}

export interface MesaClienteCuentaPanelProps {
  slug: string
  mesaNumero: number
  colorPrincipal?: string
  /** La página confirmó inside + occupancyReady (verificación de ubicación válida). */
  verificacionConfirmada?: MesaClienteCuentaAviso | null
  /** Un pedido de esta mesa fue rechazado por credencial de ocupación inválida. */
  accesoPerdido?: MesaClienteCuentaAviso | null
  /** Acción consciente del cliente: vuelve a verificar la ubicación con el flujo de geocerca existente. */
  onVerificarUbicacion?: () => void
  verificandoUbicacion?: boolean
  /** Se avisa a la página cuando el panel muestra la pérdida (para no seguir mostrando «Ubicación confirmada»). */
  onAccesoPerdido?: () => void
}

export function MesaClienteCuentaPanel({
  slug,
  mesaNumero,
  colorPrincipal,
  verificacionConfirmada,
  accesoPerdido,
  onVerificarUbicacion,
  verificandoUbicacion = false,
  onAccesoPerdido,
}: MesaClienteCuentaPanelProps) {
  const sessionKey = mesaClienteCuentaSessionKey(slug, mesaNumero)

  const [store, dispatch] = useReducer(reduceMesaClienteCuentaStore, sessionKey, createMesaClienteCuentaStore)
  const [detailOpen, setDetailOpen] = useState(false)

  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const avisoVerificacionRef = useRef<number | null>(null)
  const avisoPerdidaRef = useRef<number | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Cambio de mesa/negocio: estado nuevo (ajuste durante el render, mismo patrón
  // que `prevMesaGeofenceKey` en src/app/n/[slug]/page.tsx). El reductor además
  // ignora cualquier evento cuya sessionKey no sea la actual.
  if (store.sessionKey !== sessionKey) {
    dispatch({ type: "session_changed", sessionKey })
  }

  // Cada consulta lleva un número de orden: sólo se acepta la respuesta de la
  // ÚLTIMA iniciada (las tardías se descartan en el reductor).
  const cargar = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++seqRef.current
      dispatch({ type: "request_started", sessionKey, seq })
      const outcome = await fetchMesaClienteCuenta({ slug, mesaNumero }, signal).catch(
        (): MesaClienteCuentaOutcome => ({ kind: "error" })
      )
      if (!mountedRef.current) return
      dispatch({ type: "outcome", sessionKey, seq, outcome })
    },
    [slug, mesaNumero, sessionKey]
  )

  useEffect(() => {
    const controller = new AbortController()
    void cargar(controller.signal)
    const interval = setInterval(() => void cargar(controller.signal), POLL_INTERVAL_MS)
    return () => {
      controller.abort()
      clearInterval(interval)
    }
  }, [cargar])

  // Verificación de ubicación confirmada por la página (inside + occupancyReady):
  // marca la sesión y refresca la cuenta en el acto, sin esperar el polling.
  useEffect(() => {
    const aviso = verificacionConfirmada
    if (!aviso || aviso.sessionKey !== sessionKey || avisoVerificacionRef.current === aviso.nonce) return
    avisoVerificacionRef.current = aviso.nonce
    const confirmarYRecargar = () => {
      dispatch({ type: "verificacion_confirmada", sessionKey })
      void cargar()
    }
    confirmarYRecargar()
  }, [verificacionConfirmada, sessionKey, cargar])

  // Pedido rechazado por credencial de ocupación inválida (avisado por la página).
  useEffect(() => {
    const aviso = accesoPerdido
    if (!aviso || aviso.sessionKey !== sessionKey || avisoPerdidaRef.current === aviso.nonce) return
    avisoPerdidaRef.current = aviso.nonce
    const marcarPerdida = () => dispatch({ type: "acceso_perdido", sessionKey })
    marcarPerdida()
  }, [accesoPerdido, sessionKey])

  const state = computeMesaClienteCuentaUiStateFromStore(store)
  const accesoPerdidoVisible = state.kind === "acceso_perdido"

  // Sin cuenta activa visible, ningún detalle puede quedar abierto con importes
  // anteriores (ajuste durante el render: nunca se pinta un frame con el detalle).
  if (detailOpen && state.kind !== "activa") {
    setDetailOpen(false)
  }

  useEffect(() => {
    if (accesoPerdidoVisible) onAccesoPerdido?.()
  }, [accesoPerdidoVisible, onAccesoPerdido])

  function retryNow() {
    void cargar()
  }

  if (state.kind === "hidden" || state.kind === "loading") return null

  const accent = colorPrincipal ?? "#2563eb"

  if (state.kind === "acceso_perdido") {
    return (
      <div
        className="mx-4 mt-3 p-3 rounded-2xl border border-amber-300/60 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900/50 flex items-center gap-3 animate-in fade-in slide-in-from-top-1 duration-300"
        role="status"
        data-testid="mesa-cuenta-acceso-perdido"
      >
        <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-background">
          <MapPin className="h-4 w-4 text-amber-600" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-foreground">Tu acceso a esta mesa ya no está vigente en este dispositivo.</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {onVerificarUbicacion
              ? "Volvé a verificar tu ubicación para ver tu cuenta y hacer pedidos desde esta mesa."
              : "Volvé a abrir el enlace o el QR de la mesa para ver tu cuenta y hacer pedidos."}
          </p>
        </div>
        {onVerificarUbicacion && (
          <button
            type="button"
            onClick={onVerificarUbicacion}
            disabled={verificandoUbicacion}
            className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-background hover:bg-muted transition-colors text-xs font-semibold text-foreground disabled:opacity-60"
            data-testid="mesa-cuenta-verificar-ubicacion"
          >
            {verificandoUbicacion ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}
            Verificar ubicación
          </button>
        )}
      </div>
    )
  }

  if (state.kind === "cerrada") {
    return (
      <div className="mx-4 mt-3 p-3 rounded-2xl border border-border/60 bg-muted/30 flex items-center gap-3 animate-in fade-in slide-in-from-top-1 duration-300">
        <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-background">
          <Receipt className="h-4 w-4 text-muted-foreground" />
        </div>
        <p className="text-xs text-muted-foreground flex-1 min-w-0">Esta cuenta de mesa ya no está activa.</p>
      </div>
    )
  }

  if (state.kind === "error") {
    return (
      <div className="mx-4 mt-3 p-3 rounded-2xl border border-border/60 bg-muted/30 flex items-center gap-3 animate-in fade-in slide-in-from-top-1 duration-300">
        <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-background">
          <Loader2 className="h-4 w-4 text-muted-foreground" />
        </div>
        <p className="text-xs text-muted-foreground flex-1 min-w-0">No pudimos cargar tu cuenta de mesa.</p>
        <button
          type="button"
          onClick={retryNow}
          className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full hover:bg-background transition-colors text-xs font-semibold text-muted-foreground"
          aria-label="Reintentar cargar la cuenta"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>
    )
  }

  // state.kind === "activa"
  const { cuenta } = state
  return (
    <>
    <button
      type="button"
      onClick={() => setDetailOpen(true)}
      className="mx-4 mt-3 p-3 rounded-2xl border flex items-center gap-3 animate-in fade-in slide-in-from-top-1 duration-300"
      style={{ backgroundColor: `${accent}10`, borderColor: `${accent}30` }}
      aria-live="polite"
    >
      <div
        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
        style={{ backgroundColor: `${accent}15` }}
      >
        <Receipt className="h-5 w-5" style={{ color: accent }} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold" style={{ color: accent }}>
          Tu cuenta: {formatPrice(cuenta.totalGeneral)}
        </p>
        <p className="text-xs text-muted-foreground">
          {cuenta.pedidosPendientesCount > 0
            ? `${cuenta.pedidosPendientesCount} pedido${cuenta.pedidosPendientesCount === 1 ? "" : "s"} en preparación`
            : cuenta.pedidosIncluidosCount > 0
              ? `${cuenta.pedidosIncluidosCount} pedido${cuenta.pedidosIncluidosCount === 1 ? "" : "s"} servido${cuenta.pedidosIncluidosCount === 1 ? "" : "s"}`
              : "Todavía no tenés pedidos servidos"}
          {state.stale ? " · actualizando…" : ""}
        </p>
      </div>
      <span className="text-xs font-semibold" style={{ color: accent }}>Ver</span>
    </button>
    <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>Detalle de tu cuenta · Mesa {cuenta.mesaNumero}</DialogTitle>
        </DialogHeader>
        <div>
          <MesaAccountDetail cuenta={cuenta} />
          <p className="text-xs text-muted-foreground">El pago se registra únicamente al cerrar la cuenta desde el personal del local.</p>
        </div>
      </DialogContent>
    </Dialog>
    </>
  )
}
