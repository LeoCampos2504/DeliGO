"use client"

import { useEffect, useRef, useState } from "react"
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { capacidadesAvisosNavegador, reservarAvisos } from "@/lib/avisos-invitado"
import {
  claveInvitado, consultarDetalleInvitado, consultarPaginaSeccionInvitado, consultarPrimeraPaginaInvitado,
  consultarResumenInvitado, escucharSenalPedidosInvitado, reintentarConsultaInvitado, useIdentidadInvitado,
  type ResumenInvitadoCliente,
} from "@/lib/pedidos-invitado-cliente"
import { hayCapaBloqueanteInvitado, useCapasInvitado } from "@/store/capas-invitado-store"

// T7-F19-C2: consultas invitadas. Sondeo sólo con página visible (TanStack no ejecuta
// `refetchInterval` en segundo plano): resumen 30 s con activos; listas y detalle 15 s mientras haya
// algo activo. Sin sondeo geográfico (D-C2-6).

const INTERVALO_RESUMEN_MS = 30_000
const INTERVALO_PEDIDOS_MS = 15_000

export function useGeneracionInvitado() {
  return useIdentidadInvitado((s) => s.generacion)
}

export function useResumenInvitado() {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  return useQuery({
    queryKey: claveInvitado(generacion, "resumen"),
    queryFn: ({ signal }) => consultarResumenInvitado(queryClient, generacion, signal),
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => ((query.state.data?.activos ?? 0) > 0 ? INTERVALO_RESUMEN_MS : false),
    retry: reintentarConsultaInvitado,
  })
}

/**
 * T7-F19-C5 (H-FC5-03-01): lectura PASIVA del mismo resumen. Observa la caché compartida (y sus cambios) sin consultar
 * nunca: ni al montar ni al remontar con la caché vencida, ni al volver el foco ni por intervalo. La autoridad de la
 * consulta sigue siendo `useResumenInvitado` (la burbuja «Mis pedidos», montada en los layouts de /cliente y /n).
 */
export function useResumenInvitadoPasivo() {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  return useQuery({
    queryKey: claveInvitado(generacion, "resumen"),
    queryFn: ({ signal }) => consultarResumenInvitado(queryClient, generacion, signal),
    enabled: false,
  })
}

export function usePrimeraPaginaInvitado(habilitada: boolean) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  return useQuery({
    queryKey: claveInvitado(generacion, "listado", "inicio"),
    queryFn: ({ signal }) => consultarPrimeraPaginaInvitado(queryClient, generacion, signal),
    enabled: habilitada,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.activos.length ? INTERVALO_PEDIDOS_MS : false),
    retry: reintentarConsultaInvitado,
  })
}

/** Páginas siguientes de una sección, desde el cursor de la primera página («Cargar más»). */
export function useMasPedidosInvitado(seccion: "activos" | "recientes", cursorInicial: string | null, habilitada: boolean) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  return useInfiniteQuery({
    queryKey: claveInvitado(generacion, "listado", "mas", seccion, cursorInicial),
    queryFn: ({ pageParam, signal }) => consultarPaginaSeccionInvitado(queryClient, generacion, seccion, pageParam, signal),
    initialPageParam: cursorInicial ?? "",
    getNextPageParam: (ultima) => ultima.siguiente ?? undefined,
    enabled: habilitada && cursorInicial !== null,
    staleTime: 5_000,
    gcTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: seccion === "activos" ? INTERVALO_PEDIDOS_MS : false,
    retry: reintentarConsultaInvitado,
  })
}

export function useDetalleInvitado(id: string | null) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  return useQuery({
    queryKey: claveInvitado(generacion, "detalle", id),
    queryFn: ({ signal }) => consultarDetalleInvitado(queryClient, generacion, id!, signal),
    enabled: id !== null,
    staleTime: 5_000,
    gcTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      const datos = query.state.data
      return datos && !datos.noDisponible && datos.activo ? INTERVALO_PEDIDOS_MS : false
    },
    retry: reintentarConsultaInvitado,
  })
}

/** Señal entre pestañas: sólo refresca. Un oyente por instancia montada (TanStack deduplica). */
export function useSenalPedidosInvitado() {
  const queryClient = useQueryClient()
  useEffect(() => escucharSenalPedidosInvitado(queryClient), [queryClient])
}

// Estado por carga del documento (no por componente): los remontajes no vuelven a sembrar.
let sembradoEnDocumento = false
let toastsDesactivados = false
let ultimoProcesado: ResumenInvitadoCliente | null = null

function campoEditableActivo() {
  const activo = typeof document === "undefined" ? null : document.activeElement
  return !!activo && (activo instanceof HTMLInputElement || activo instanceof HTMLTextAreaElement || (activo as HTMLElement).isContentEditable)
}

function libreParaAvisar() {
  return document.visibilityState === "visible" && !hayCapaBloqueanteInvitado() && !campoEditableActivo()
}

/**
 * Avisos de novedades (D-C2-4). Montarlo en UN solo componente por árbol (la burbuja). Procesa cada
 * resumen una vez. Si quedaron claves pendientes (pestaña oculta, capa bloqueante o teclado), vuelve
 * a evaluar el último resumen cuando la pestaña vuelve a estar visible, se cierra la capa o el foco
 * sale de un campo de texto; sólo por esos eventos (sin temporizadores ni bucles).
 *
 * Sólo procesa resúmenes de la identidad vigente, y lo vuelve a comprobar dentro del Web Lock y antes
 * del toast: una respuesta de otra generación o ámbito no toca el registro ni avisa.
 */
export function useAvisosPedidosInvitado(resumen: ResumenInvitadoCliente | undefined, alVer: () => void) {
  const bloqueado = useCapasInvitado((s) => Object.keys(s.bloqueos).length > 0)
  const [reevaluacion, setReevaluacion] = useState(0)
  const pendiente = useRef(false)
  const alVerRef = useRef(alVer)
  useEffect(() => { alVerRef.current = alVer }, [alVer])

  useEffect(() => {
    const reevaluar = () => { if (pendiente.current) setReevaluacion((n) => n + 1) }
    // El foco todavía no se movió durante `focusout`: se evalúa en la siguiente vuelta.
    const alSalirDeCampo = () => { window.setTimeout(reevaluar, 0) }
    document.addEventListener("visibilitychange", reevaluar)
    document.addEventListener("focusout", alSalirDeCampo)
    return () => {
      document.removeEventListener("visibilitychange", reevaluar)
      document.removeEventListener("focusout", alSalirDeCampo)
    }
  }, [])

  useEffect(() => {
    if (!resumen || toastsDesactivados) return
    const repetido = resumen === ultimoProcesado
    if (repetido && !(pendiente.current && libreParaAvisar())) return
    const { generacion, ambito } = useIdentidadInvitado.getState()
    if (ambito !== resumen.ambito) return
    ultimoProcesado = resumen
    const capacidades = capacidadesAvisosNavegador()
    if (!capacidades) return
    const vigente = () => {
      const actual = useIdentidadInvitado.getState()
      return actual.generacion === generacion && actual.ambito === resumen.ambito
    }
    const contexto = () => ({
      sembrar: !sembradoEnDocumento,
      visible: document.visibilityState === "visible",
      bloqueado: hayCapaBloqueanteInvitado() || campoEditableActivo(),
      solicitadoEn: resumen.solicitadoEn,
      ahora: Date.now(),
    })
    reservarAvisos(capacidades.lock, capacidades.almacen, resumen, contexto, vigente)
      .then((decision) => {
        if (decision.sembrado) sembradoEnDocumento = true
        pendiente.current = decision.pendientes.length > 0
        // Reservadas de forma durable: el aviso se intenta aunque el componente ya haya cambiado,
        // salvo que la identidad cambió (el aviso se pierde; nunca se duplica).
        if (decision.anunciar.length === 0 || !vigente()) return
        const cantidad = decision.anunciar.length
        toast(cantidad === 1 ? "Hay novedades en tu pedido" : `Hay novedades en ${cantidad} pedidos`, {
          id: "deligo-invitado-novedades",
          action: { label: "Ver", onClick: () => alVerRef.current() },
        })
      })
      .catch(() => {
        // La reserva no se pudo verificar: sin toasts el resto de esta carga; el indicador persiste.
        toastsDesactivados = true
      })
  }, [resumen, bloqueado, reevaluacion])
}
