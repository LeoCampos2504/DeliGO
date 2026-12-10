"use client"

import { useEffect, type RefObject } from "react"
import { create } from "zustand"

// T7-F19-C2: coordinador de capas para la burbuja «Mis pedidos» (cuenta e invitado).
// - Barras inferiores (carrito, BottomNav) informan su altura: la burbuja queda por encima de la más alta.
// - Capas bloqueantes (hojas, diálogos, checkout, chat, mapa) ocultan la burbuja y posponen los avisos.
//   Además de los registros explícitos, `useDialogosAbiertosComoCapa` cuenta cualquier diálogo Radix
//   abierto (reseña, repetir, confirmaciones, acceso, dirección, ChatSheet) sin modificar esos componentes.
// - La sección completa visible (/cliente/mis-pedidos) oculta la burbuja.
// Sin datos de pedidos: sólo alturas e identificadores de capas.

interface CapasInvitado {
  barras: Record<string, number>
  bloqueos: Record<string, true>
  secciones: Record<string, true>
  fijarBarra: (id: string, alto: number | null) => void
  fijarBloqueo: (id: string, activo: boolean) => void
  fijarSeccion: (id: string, visible: boolean) => void
}

function conClave<T>(mapa: Record<string, T>, id: string, valor: T | null): Record<string, T> {
  if (valor === null) {
    if (!(id in mapa)) return mapa
    const resto = { ...mapa }
    delete resto[id]
    return resto
  }
  return mapa[id] === valor ? mapa : { ...mapa, [id]: valor }
}

export const useCapasInvitado = create<CapasInvitado>((set) => ({
  barras: {},
  bloqueos: {},
  secciones: {},
  fijarBarra: (id, alto) => set((s) => ({ barras: conClave(s.barras, id, alto) })),
  fijarBloqueo: (id, activo) => set((s) => ({ bloqueos: conClave(s.bloqueos, id, activo ? true : null) })),
  fijarSeccion: (id, visible) => set((s) => ({ secciones: conClave(s.secciones, id, visible ? true : null) })),
}))

export const altoBarrasInferiores = (barras: Record<string, number>) => Math.max(0, ...Object.values(barras))
export const hayCapaBloqueanteInvitado = () => Object.keys(useCapasInvitado.getState().bloqueos).length > 0

/** Informa la altura de una barra fija inferior mientras está montada y visible. */
export function useBarraInferiorInvitado(id: string, ref: RefObject<HTMLElement | null>, visible: boolean) {
  useEffect(() => {
    const { fijarBarra } = useCapasInvitado.getState()
    const elemento = ref.current
    if (!visible || !elemento || typeof ResizeObserver === "undefined") {
      fijarBarra(id, null)
      return
    }
    // Distancia desde el borde inferior de la ventana hasta el borde superior de la barra (incluye
    // la safe area y el margen propio de la barra). Elementos fijos: no se usa offsetParent.
    const medir = () => {
      const caja = elemento.getBoundingClientRect()
      fijarBarra(id, caja.height > 0 ? Math.max(0, Math.round(window.innerHeight - caja.top)) : 0)
    }
    medir()
    const observador = new ResizeObserver(medir)
    observador.observe(elemento)
    window.addEventListener("resize", medir)
    return () => {
      observador.disconnect()
      window.removeEventListener("resize", medir)
      fijarBarra(id, null)
    }
  }, [id, ref, visible])
}

/** Registra una capa bloqueante (hoja, diálogo, checkout) mientras `abierta`. */
export function useCapaBloqueanteInvitado(id: string, abierta: boolean) {
  useEffect(() => {
    const { fijarBloqueo } = useCapasInvitado.getState()
    fijarBloqueo(id, abierta)
    return () => fijarBloqueo(id, false)
  }, [id, abierta])
}

/** Marca del contenido propio de la burbuja: su panel no se cuenta como capa bloqueante. */
export const ATRIBUTO_CAPA_PROPIA = "data-capa-propia"
const SELECTOR_DIALOGO_ABIERTO =
  `[role="dialog"][data-state="open"]:not([${ATRIBUTO_CAPA_PROPIA}]), [role="alertdialog"][data-state="open"]`

/**
 * Registra como capa bloqueante cualquier diálogo abierto del documento (Radix marca `role` y
 * `data-state`). Observa sólo altas/bajas y cambios de `data-state`, agrupados por cuadro.
 */
export function useDialogosAbiertosComoCapa(id = "dialogo-abierto") {
  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return
    const { fijarBloqueo } = useCapasInvitado.getState()
    let cuadro = 0
    const evaluar = () => {
      cuadro = 0
      fijarBloqueo(id, document.querySelector(SELECTOR_DIALOGO_ABIERTO) !== null)
    }
    const programar = () => {
      if (!cuadro) cuadro = window.requestAnimationFrame(evaluar)
    }
    evaluar()
    const observador = new MutationObserver(programar)
    observador.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] })
    return () => {
      observador.disconnect()
      if (cuadro) window.cancelAnimationFrame(cuadro)
      fijarBloqueo(id, false)
    }
  }, [id])
}

/** Registra una sección completa «Mis pedidos» visible: la burbuja se oculta. */
export function useSeccionMisPedidosVisible(id: string, visible: boolean) {
  useEffect(() => {
    const { fijarSeccion } = useCapasInvitado.getState()
    fijarSeccion(id, visible)
    return () => fijarSeccion(id, false)
  }, [id, visible])
}

export type PestanaMisPedidos = "cuenta" | "invitado"

/** Pestaña pedida a la sección «Mis pedidos» (parámetro `pestana`, enlace de pedido o «Ver» del aviso). */
export const usePestanaMisPedidos = create<{ solicitada: PestanaMisPedidos | null; solicitar: (p: PestanaMisPedidos | null) => void }>((set) => ({
  solicitada: null,
  solicitar: (solicitada) => set({ solicitada }),
}))
