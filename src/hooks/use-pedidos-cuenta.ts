"use client"

import { useEffect, useRef } from "react"
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useAuthStore } from "@/store/auth-store"

// T7-F19-C2 (acceso unificado): consultas de pedidos de la CUENTA cliente, compartidas por la burbuja
// «Mis pedidos» y `ClientOrdersPanel`.
// - Misma ruta y respuesta que antes (`/api/cliente/pedidos?estado=…`); la clave suma la identidad:
//   `["cliente-pedidos", lista, idCliente]`. Las invalidaciones existentes por `["cliente-pedidos"]`
//   siguen alcanzándolas.
// - Una sola autoridad de sondeo de activos: la burbuja (montada en los layouts de /cliente y /n, que
//   también contienen la sección completa) llama `usePedidosCuentaActivos({ autoridad: true })`; el
//   panel observa la misma clave sin intervalo propio. Sondeo de 15 s sólo con pedidos activos y página
//   visible (TanStack no ejecuta `refetchInterval` en segundo plano); sin activos no hay sondeo.
// - Refresco inmediato: consulta inicial al montar, foco/visibilidad, apertura del panel
//   (`refrescarPedidosCuentaActivos`) y compra registrada o acciones del panel (invalidación de
//   `["cliente-pedidos"]`).
// - Cambio de actor (logout, A → B): se cancelan y eliminan todas las consultas `["cliente-pedidos"]`;
//   nunca se muestran datos ni contadores de la cuenta anterior.

export const RAIZ_PEDIDOS_CUENTA = "cliente-pedidos"
export const INTERVALO_PEDIDOS_CUENTA_MS = 15_000

export type ListaPedidosCuenta = "activos" | "historial"

export const clavePedidosCuenta = (lista: ListaPedidosCuenta, idCliente: string | null) =>
  [RAIZ_PEDIDOS_CUENTA, lista, idCliente] as const

export async function consultarPedidosCuenta<T>(lista: ListaPedidosCuenta, signal?: AbortSignal): Promise<T[]> {
  const res = await fetch(`/api/cliente/pedidos?estado=${lista}`, { signal })
  if (!res.ok) throw new Error(lista === "activos" ? "Error al cargar pedidos activos" : "Error al cargar historial")
  const data = await res.json()
  return data.pedidos ?? []
}

/** Identidad de la cuenta cliente en memoria (nunca el pathname): null sin sesión o con otro rol. */
export function useIdClienteCuenta(): string | null {
  return useAuthStore((s) => (s.user?.type === "cliente" ? s.user.id : null))
}

export function usePedidosCuentaActivos<T extends { id: string } = { id: string }>({ autoridad }: { autoridad: boolean }) {
  const idCliente = useIdClienteCuenta()
  return useQuery<T[]>({
    queryKey: clavePedidosCuenta("activos", idCliente),
    queryFn: ({ signal }) => consultarPedidosCuenta<T>("activos", signal),
    enabled: idCliente !== null,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchInterval: autoridad ? (query) => ((query.state.data?.length ?? 0) > 0 ? INTERVALO_PEDIDOS_CUENTA_MS : false) : false,
  })
}

export function usePedidosCuentaHistorial<T extends { id: string } = { id: string }>() {
  const idCliente = useIdClienteCuenta()
  return useQuery<T[]>({
    queryKey: clavePedidosCuenta("historial", idCliente),
    queryFn: ({ signal }) => consultarPedidosCuenta<T>("historial", signal),
    enabled: idCliente !== null,
  })
}

export function refrescarPedidosCuentaActivos(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: [RAIZ_PEDIDOS_CUENTA, "activos"] })
}

/** Cancela y elimina la caché de pedidos de cuenta cuando el actor anterior era real y cambió. */
export function useReinicioPedidosCuentaPorActor() {
  const queryClient = useQueryClient()
  const actor = useAuthStore((s) => (s.user ? `${s.user.type}:${s.user.id}` : null))
  const anterior = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    const previo = anterior.current
    anterior.current = actor
    if (previo === undefined || previo === null || previo === actor) return
    void queryClient.cancelQueries({ queryKey: [RAIZ_PEDIDOS_CUENTA] })
    queryClient.removeQueries({ queryKey: [RAIZ_PEDIDOS_CUENTA] })
  }, [actor, queryClient])
}
