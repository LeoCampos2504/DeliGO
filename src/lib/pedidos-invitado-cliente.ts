"use client"

import type { QueryClient } from "@tanstack/react-query"
import { create } from "zustand"
import type { DetallePedidoInvitado, ResumenPedidoInvitado } from "@/lib/pedido-comprador-proyeccion"

// T7-F19-C2: caché cliente de pedidos invitados, separada de la cuenta.
//
// Claves `["invitado", generacion, …]`. La cuenta usa `["cliente-pedidos", …]` y nada de este módulo
// la toca (ni consultas, ni invalidaciones, ni señales).
//
// Identidad. Cada respuesta invitada trae `ambito` (opaco, por sesión; null sin sesión vigente):
// - Primer ámbito conocido: se adopta sin cambiar la generación.
// - Mismo ámbito: respuesta vigente.
// - Ámbito distinto (otra sesión, sesión cerrada o revocada): cambio efectivo de identidad. Sube la
//   generación, se eliminan todas las consultas de la anterior y la respuesta que lo detectó se
//   guarda ya en la generación nueva (se adopta sin otra solicitud y sin bucles).
// - Respuesta de una generación que ya no es la vigente: se descarta (nunca repuebla la anterior).
// La señal entre pestañas y la compra sólo INVALIDAN (refresco); no cambian la identidad por sí solas.
//
// Errores: un error de red/500 conserva los datos de la misma generación (TanStack); un 404 del
// detalle elimina ese detalle; un resumen `hayPedidos:false` elimina listas y detalles.

export const SENAL_PEDIDOS_INVITADO = "deligo:invitado:pedidos:senal"
export const RAIZ_INVITADO = "invitado" as const

export interface IdentidadInvitado {
  generacion: number
  /** undefined = todavía no se conoce; null = sin sesión invitada vigente. */
  ambito: string | null | undefined
}

export const useIdentidadInvitado = create<IdentidadInvitado>(() => ({ generacion: 0, ambito: undefined }))

export type ResolucionAmbito =
  | { tipo: "descartar" }
  | { tipo: "vigente" }
  | { tipo: "adoptar"; siguiente: IdentidadInvitado }
  | { tipo: "cambio"; siguiente: IdentidadInvitado }

export function resolverAmbito(actual: IdentidadInvitado, generacionConsulta: number, recibido: string | null): ResolucionAmbito {
  if (generacionConsulta !== actual.generacion) return { tipo: "descartar" }
  if (actual.ambito === undefined) return { tipo: "adoptar", siguiente: { generacion: actual.generacion, ambito: recibido } }
  if (actual.ambito === recibido) return { tipo: "vigente" }
  return { tipo: "cambio", siguiente: { generacion: actual.generacion + 1, ambito: recibido } }
}

export interface ResumenInvitadoCliente {
  ambito: string | null
  hayPedidos: boolean
  activos: number
  novedadesTotal: number
  novedades: string[]
  novedadesCompletas: boolean
  /** `Date.now()` al iniciar la solicitud (regla de depuración de avisos). */
  solicitadoEn: number
}

export type PedidoListadoInvitado = ResumenPedidoInvitado & { cambioSinRevisar: boolean }

export interface PrimeraPaginaInvitado {
  ambito: string | null
  activos: PedidoListadoInvitado[]
  siguienteActivos: string | null
  recientes: PedidoListadoInvitado[]
  siguienteRecientes: string | null
}

export interface PaginaSeccionInvitado {
  ambito: string | null
  pedidos: PedidoListadoInvitado[]
  siguiente: string | null
}

export type DetalleInvitadoCliente = DetallePedidoInvitado & { cambioSinRevisar: boolean; ambito: string | null }

export class ErrorConsultaInvitado extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(`consulta invitada ${status}`)
  }
}

/** Respuesta de una generación anterior: nadie la observa y no se reintenta. */
export class RespuestaDescartadaInvitado extends Error {
  constructor() { super("respuesta de otra identidad") }
}

export const claveInvitado = (generacion: number, ...resto: unknown[]) => [RAIZ_INVITADO, generacion, ...resto] as const

export function reintentarConsultaInvitado(fallos: number, error: unknown) {
  if (error instanceof RespuestaDescartadaInvitado) return false
  if (error instanceof ErrorConsultaInvitado && error.status >= 400 && error.status < 500) return false
  return fallos < 3
}

async function pedirJson(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await fetch(url, { signal, credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } })
  if (!response.ok) {
    const cuerpo = await response.json().catch(() => null) as { code?: unknown } | null
    throw new ErrorConsultaInvitado(response.status, typeof cuerpo?.code === "string" ? cuerpo.code : null)
  }
  return response.json() as Promise<Record<string, unknown>>
}

/**
 * Aplica la regla de identidad a una respuesta válida de la generación `generacion`. En un cambio,
 * elimina la generación anterior y guarda la respuesta en la nueva bajo `["invitado", g+1, ...resto]`.
 */
export function aplicarIdentidad<T>(queryClient: QueryClient, generacion: number, resto: readonly unknown[], ambito: string | null, datos: T): T {
  const resolucion = resolverAmbito(useIdentidadInvitado.getState(), generacion, ambito)
  if (resolucion.tipo === "descartar") throw new RespuestaDescartadaInvitado()
  if (resolucion.tipo === "adoptar") useIdentidadInvitado.setState(resolucion.siguiente)
  if (resolucion.tipo === "cambio") {
    useIdentidadInvitado.setState(resolucion.siguiente)
    void queryClient.cancelQueries({ queryKey: [RAIZ_INVITADO, generacion] })
    queryClient.removeQueries({ queryKey: [RAIZ_INVITADO, generacion] })
    if (datos !== null) queryClient.setQueryData(claveInvitado(resolucion.siguiente.generacion, ...resto), datos)
  }
  return datos
}

export async function consultarResumenInvitado(queryClient: QueryClient, generacion: number, signal?: AbortSignal): Promise<ResumenInvitadoCliente> {
  const solicitadoEn = Date.now()
  const crudo = await pedirJson("/api/invitado/pedidos/resumen", signal)
  const resumen: ResumenInvitadoCliente = {
    ambito: typeof crudo.ambito === "string" ? crudo.ambito : null,
    hayPedidos: crudo.hayPedidos === true,
    activos: typeof crudo.activos === "number" ? crudo.activos : 0,
    novedadesTotal: typeof crudo.novedadesTotal === "number" ? crudo.novedadesTotal : 0,
    novedades: Array.isArray(crudo.novedades) ? crudo.novedades.filter((x): x is string => typeof x === "string") : [],
    novedadesCompletas: crudo.novedadesCompletas === true,
    solicitadoEn,
  }
  const datos = aplicarIdentidad(queryClient, generacion, ["resumen"], resumen.ambito, resumen)
  if (!datos.hayPedidos) {
    // Acceso confirmado vacío: no quedan listas ni detalles de esta identidad en memoria.
    const vigente = useIdentidadInvitado.getState().generacion
    queryClient.removeQueries({ queryKey: [RAIZ_INVITADO, vigente, "listado"] })
    queryClient.removeQueries({ queryKey: [RAIZ_INVITADO, vigente, "detalle"] })
  }
  return datos
}

export async function consultarPrimeraPaginaInvitado(queryClient: QueryClient, generacion: number, signal?: AbortSignal): Promise<PrimeraPaginaInvitado> {
  const crudo = await pedirJson("/api/invitado/pedidos", signal) as unknown as PrimeraPaginaInvitado
  return aplicarIdentidad(queryClient, generacion, ["listado", "inicio"], crudo.ambito ?? null, crudo)
}

export async function consultarPaginaSeccionInvitado(
  queryClient: QueryClient, generacion: number, seccion: "activos" | "recientes", cursor: string, signal?: AbortSignal,
): Promise<PaginaSeccionInvitado> {
  const crudo = await pedirJson(`/api/invitado/pedidos?${seccion}=${encodeURIComponent(cursor)}`, signal)
  const ambito = typeof crudo.ambito === "string" ? crudo.ambito : null
  const pagina: PaginaSeccionInvitado = {
    ambito,
    pedidos: (crudo[seccion] as PedidoListadoInvitado[] | undefined) ?? [],
    siguiente: (crudo[seccion === "activos" ? "siguienteActivos" : "siguienteRecientes"] as string | null | undefined) ?? null,
  }
  // Una página siguiente que revela otra identidad invalida todo; sus datos no se reutilizan.
  const resolucion = resolverAmbito(useIdentidadInvitado.getState(), generacion, ambito)
  if (resolucion.tipo === "descartar") throw new RespuestaDescartadaInvitado()
  if (resolucion.tipo !== "vigente") {
    aplicarIdentidad(queryClient, generacion, ["listado", "pagina-descartada"], ambito, null)
    throw new RespuestaDescartadaInvitado()
  }
  return pagina
}

export async function consultarDetalleInvitado(queryClient: QueryClient, generacion: number, id: string, signal?: AbortSignal): Promise<DetalleInvitadoCliente> {
  try {
    const crudo = await pedirJson(`/api/invitado/pedidos/${encodeURIComponent(id)}`, signal) as unknown as DetalleInvitadoCliente
    return aplicarIdentidad(queryClient, generacion, ["detalle", id], crudo.ambito ?? null, crudo)
  } catch (error) {
    if (error instanceof ErrorConsultaInvitado && error.status === 404) olvidarPedidoInvitado(queryClient, generacion, id)
    throw error
  }
}

/** Pérdida confirmada de acceso a un pedido: se quita de detalles y de todas las páginas en caché. */
export function olvidarPedidoInvitado(queryClient: QueryClient, generacion: number, id: string) {
  queryClient.setQueriesData<PrimeraPaginaInvitado>({ queryKey: [RAIZ_INVITADO, generacion, "listado", "inicio"] }, (previo) =>
    previo ? { ...previo, activos: previo.activos.filter((x) => x.id !== id), recientes: previo.recientes.filter((x) => x.id !== id) } : previo)
  queryClient.setQueriesData<{ pages: PaginaSeccionInvitado[]; pageParams: unknown[] }>({ queryKey: [RAIZ_INVITADO, generacion, "listado", "mas"] }, (previo) =>
    previo ? { ...previo, pages: previo.pages.map((pagina) => ({ ...pagina, pedidos: pagina.pedidos.filter((x) => x.id !== id) })) } : previo)
}

export type ResultadoRevisado = "revisado" | "desactualizado" | "no_disponible" | "error"

export async function marcarRevisadoInvitado(id: string, estado: string): Promise<ResultadoRevisado> {
  try {
    const response = await fetch(`/api/invitado/pedidos/${encodeURIComponent(id)}/revisado`, {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ estado }),
    })
    if (response.status === 204) return "revisado"
    if (response.status === 409) return "desactualizado"
    if (response.status === 404) return "no_disponible"
    return "error"
  } catch {
    return "error"
  }
}

/** Refresco local (sin cambiar identidad): la próxima respuesta decide si la identidad cambió. */
export function refrescarPedidosInvitado(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: [RAIZ_INVITADO] })
}

/** Refresco local más señal sin datos para las demás pestañas (compra, recibo confirmado, revisión). */
export function avisarCambioPedidosInvitado(queryClient: QueryClient) {
  refrescarPedidosInvitado(queryClient)
  try {
    localStorage.setItem(SENAL_PEDIDOS_INVITADO, crypto.randomUUID())
  } catch {
    // Sin almacenamiento: las demás pestañas se actualizan por foco o sondeo.
  }
}

export function escucharSenalPedidosInvitado(queryClient: QueryClient): () => void {
  const alCambiar = (evento: StorageEvent) => {
    if (evento.key === SENAL_PEDIDOS_INVITADO) refrescarPedidosInvitado(queryClient)
  }
  window.addEventListener("storage", alCambiar)
  return () => window.removeEventListener("storage", alCambiar)
}
