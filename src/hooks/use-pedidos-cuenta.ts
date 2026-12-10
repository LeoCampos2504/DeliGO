"use client"

import { useEffect, useRef } from "react"
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { create } from "zustand"
import { useAuth, type OpcionesSincronizacion } from "@/hooks/use-auth"
import { useAuthStore, type ActiveSessionFamily } from "@/store/auth-store"
import { useChatStore } from "@/store/chat-store"

// T7-F19-C2 (acceso unificado): consultas de pedidos de la CUENTA cliente, compartidas por la burbuja
// «Mis pedidos» y `ClientOrdersPanel`.
// - Misma ruta (`/api/cliente/pedidos?estado=…`); la clave suma la identidad:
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
//
// T7-F19-C2 (correcciones) — identidad autenticada por el servidor:
// La clave usa la identidad en memoria de esta pestaña, pero la petición viaja con la cookie vigente,
// que otra pestaña pudo cambiar (A → B) o cerrar. La respuesta trae `clienteId` (la identidad que el
// servidor autenticó con ESA cookie) y sólo se guarda si coincide con la identidad de la clave. Ante
// discrepancia o 401 (pérdida de acceso confirmada por el servidor):
// 1. la cuenta queda «retenida» en esta pestaña: sus consultas se deshabilitan y se cancelan/eliminan
//    todas las `["cliente-pedidos"]` (nada obsoleto visible ni respuestas atrasadas que repueblen);
// 2. se llama UNA vez la autoridad existente de sincronización de sesión (`useAuth().syncSession`,
//    GET /api/auth/me con `?actorFamily=cliente`): sólo actualiza el store de ESTA pestaña (cliente B,
//    o logout local ante 401). No llama /api/auth/logout ni toca cookies: no invalida sesiones de otras
//    familias ni de otras pestañas;
// 3. el cambio de actor resultante cierra el resto (burbuja: panel y acciones diferidas; chat:
//    `useChatActorReset`; sección: `ClientOrdersPanel` remontado por identidad);
// 4. si el servidor confirma la misma cuenta, se reintenta una sola vez; una segunda discrepancia sin
//    una respuesta válida intermedia deja la cuenta retenida (sin sondeo ni bucles) hasta que cambie
//    el actor o se recargue la página.
// Errores transitorios (red, 5xx, respuesta sin identidad) no confirman pérdida de acceso: se conservan
// los datos válidos y no se sincroniza. Los datos del invitado (`["invitado", …]`) nunca se tocan.
// Sin consultas periódicas nuevas: la verificación viaja en la respuesta que ya se pedía.
//
// T7-F19-C2 (ajustes finales):
// - Desde que se confirma la pérdida de acceso, sin esperar a `syncSession`: se cierra el ChatSheet y se
//   limpia el estado del chat de esa cuenta (conversaciones, mensajes y contador de no leídos); la
//   burbuja cierra el panel y descarta sus acciones diferidas (y no ejecuta ninguna mientras dure la
//   retención); la sección deja de montar `ClientOrdersPanel` (detalle, mapa y diálogos se cierran).
// - La sincronización pasa `actorEsperado`: si el actor de la pestaña cambió mientras esperaba, su
//   respuesta atrasada no se aplica (no sobrescribe ni cierra una sesión posterior, de ninguna familia).
// - Un cambio efectivo de actor limpia la retención y el presupuesto de reintento.

export const RAIZ_PEDIDOS_CUENTA = "cliente-pedidos"
export const INTERVALO_PEDIDOS_CUENTA_MS = 15_000

export type ListaPedidosCuenta = "activos" | "historial"

export interface RespuestaPedidosCuenta<T> {
  pedidos: T[]
  /** El servidor tiene más pedidos de los devueltos (lista limitada): el total no es exacto. */
  truncado: boolean
}

export const clavePedidosCuenta = (lista: ListaPedidosCuenta, idCliente: string | null) =>
  [RAIZ_PEDIDOS_CUENTA, lista, idCliente] as const

/** El servidor confirmó que la cookie vigente ya no es la cuenta de la clave (otra cuenta o sin sesión). */
export class AccesoCuentaNoConfirmado extends Error {
  constructor(readonly motivo: "sin-sesion" | "otra-identidad") {
    super(motivo === "sin-sesion" ? "La sesión de la cuenta ya no está activa" : "La sesión pertenece a otra cuenta")
    this.name = "AccesoCuentaNoConfirmado"
  }
}

export async function consultarPedidosCuenta<T>(
  lista: ListaPedidosCuenta,
  idCliente: string,
  signal?: AbortSignal,
): Promise<RespuestaPedidosCuenta<T>> {
  const res = await fetch(`/api/cliente/pedidos?estado=${lista}`, { signal })
  if (res.status === 401) throw new AccesoCuentaNoConfirmado("sin-sesion")
  if (!res.ok) throw new Error(lista === "activos" ? "Error al cargar pedidos activos" : "Error al cargar historial")
  const data = await res.json()
  // Sin identidad no hay forma de atribuir la respuesta: no se guarda (error transitorio, sin sincronizar).
  if (typeof data?.clienteId !== "string") throw new Error("Respuesta de pedidos sin identidad autenticada")
  if (data.clienteId !== idCliente) throw new AccesoCuentaNoConfirmado("otra-identidad")
  return { pedidos: Array.isArray(data.pedidos) ? data.pedidos : [], truncado: data.truncado === true }
}

/** Identidad de la cuenta cliente en memoria (nunca el pathname): null sin sesión o con otro rol. */
export function useIdClienteCuenta(): string | null {
  return useAuthStore((s) => (s.user?.type === "cliente" ? s.user.id : null))
}

function idClienteActual(): string | null {
  const user = useAuthStore.getState().user
  return user?.type === "cliente" ? user.id : null
}

// --- Retención por identidad no confirmada (memoria de esta pestaña) -------------------------------

const useRetencionCuenta = create<{ retenida: string | null }>(() => ({ retenida: null }))
/** Cuentas que ya usaron su único reintento tras una sincronización que confirmó la misma identidad. */
const reintentoUsado = new Set<string>()
let sincronizacionEnCurso: Promise<unknown> | null = null

type Sincronizar = (familia: ActiveSessionFamily, opciones: OpcionesSincronizacion) => Promise<unknown>

function manejarAccesoNoConfirmado(queryClient: QueryClient, idCliente: string, sincronizar: Sincronizar) {
  // Respuesta de una petición vieja: el actor de esta pestaña ya cambió y su reinicio ya limpió todo.
  if (idClienteActual() !== idCliente) return
  if (useRetencionCuenta.getState().retenida === idCliente) return
  useRetencionCuenta.setState({ retenida: idCliente })
  void queryClient.cancelQueries({ queryKey: [RAIZ_PEDIDOS_CUENTA] })
  queryClient.removeQueries({ queryKey: [RAIZ_PEDIDOS_CUENTA] })
  // El chat abierto, sus datos y el contador pertenecen a la cuenta cuyo acceso se rechazó.
  useChatStore.getState().reset()
  if (sincronizacionEnCurso) return
  sincronizacionEnCurso = sincronizar("cliente", { actorEsperado: `cliente:${idCliente}` })
    .catch(() => undefined)
    .finally(() => {
      sincronizacionEnCurso = null
      if (useRetencionCuenta.getState().retenida !== idCliente) return
      if (idClienteActual() !== idCliente) {
        // Otro actor (B) o sin sesión: el reinicio por actor ya eliminó la caché; se libera la retención.
        reintentoUsado.delete(idCliente)
        useRetencionCuenta.setState({ retenida: null })
        return
      }
      // El servidor confirmó la misma cuenta: un único reintento; si vuelve a fallar, queda retenida.
      if (reintentoUsado.has(idCliente)) return
      reintentoUsado.add(idCliente)
      useRetencionCuenta.setState({ retenida: null })
    })
}

/** La cuenta cliente de esta pestaña está retenida (pérdida de acceso confirmada por el servidor). */
export function useCuentaRetenida(): boolean {
  const idCliente = useIdClienteCuenta()
  return useRetencionCuenta((s) => idCliente !== null && s.retenida === idCliente)
}

export function cuentaRetenidaActual(): boolean {
  const id = idClienteActual()
  return id !== null && useRetencionCuenta.getState().retenida === id
}

/** Cambio efectivo de actor: la retención y el presupuesto de reintento de la cuenta anterior no siguen. */
function liberarRetencionPorCambioDeActor() {
  reintentoUsado.clear()
  if (useRetencionCuenta.getState().retenida !== null) useRetencionCuenta.setState({ retenida: null })
}

/** Solo para pruebas: estado de retención limpio entre casos. */
export function reiniciarRetencionCuentaParaPruebas() {
  reintentoUsado.clear()
  sincronizacionEnCurso = null
  useRetencionCuenta.setState({ retenida: null })
}

function usePedidosCuenta<T>(lista: ListaPedidosCuenta, intervalo: number | false) {
  const queryClient = useQueryClient()
  const { syncSession } = useAuth({ autoSync: false })
  const sincronizar = useRef<Sincronizar>(syncSession)
  useEffect(() => { sincronizar.current = syncSession }, [syncSession])
  const idCliente = useIdClienteCuenta()
  const retenida = useCuentaRetenida()
  return useQuery<RespuestaPedidosCuenta<T>>({
    queryKey: clavePedidosCuenta(lista, idCliente),
    queryFn: async ({ signal }) => {
      const id = idCliente as string
      try {
        const respuesta = await consultarPedidosCuenta<T>(lista, id, signal)
        reintentoUsado.delete(id)
        return respuesta
      } catch (error) {
        if (error instanceof AccesoCuentaNoConfirmado) {
          manejarAccesoNoConfirmado(queryClient, id, (familia, opciones) => sincronizar.current(familia, opciones))
        }
        throw error
      }
    },
    enabled: idCliente !== null && !retenida,
    // Una pérdida de acceso confirmada nunca se reintenta a ciegas; los errores transitorios, como antes.
    retry: (fallos, error) => !(error instanceof AccesoCuentaNoConfirmado) && fallos < 1,
    ...(lista === "activos"
      ? {
          staleTime: 5_000,
          refetchOnWindowFocus: true,
          refetchInterval: intervalo === false
            ? false
            : (query: { state: { data?: RespuestaPedidosCuenta<T> } }) => ((query.state.data?.pedidos.length ?? 0) > 0 ? intervalo : false),
        }
      : {}),
  })
}

export function usePedidosCuentaActivos<T extends { id: string } = { id: string }>({ autoridad }: { autoridad: boolean }) {
  return usePedidosCuenta<T>("activos", autoridad ? INTERVALO_PEDIDOS_CUENTA_MS : false)
}

export function usePedidosCuentaHistorial<T extends { id: string } = { id: string }>() {
  return usePedidosCuenta<T>("historial", false)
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
    liberarRetencionPorCambioDeActor()
  }, [actor, queryClient])
}

/** Texto de una cantidad de pedidos que puede venir de una lista limitada: «20+» en vez de «20». */
export function cantidadPedidos(cantidad: number, truncado: boolean): string {
  if (cantidad > 99) return "99+"
  return truncado ? `${cantidad}+` : String(cantidad)
}
