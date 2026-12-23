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
// Errores: un error de red/500 conserva los datos de la misma generación (TanStack).
//
// Pérdida de acceso confirmada (detalle 404 o resumen `hayPedidos:false`):
// - El detalle 404 reemplaza los datos en caché por `{ noDisponible: true }` (no quedan datos privados
//   reutilizables) y el pedido sale de todas las páginas en caché; el resumen vacío elimina listas y
//   detalles de la identidad.
// - Cada solicitud toma un número de secuencia al empezar y cada rechazo se marca con el número del
//   momento en que se procesó. Una respuesta cuya solicitud empezó ANTES del rechazo pudo leer una
//   instantánea anterior: no reinserta ese pedido (o ninguno, tras un resumen vacío) y un detalle así
//   se trata como no disponible. Una solicitud iniciada después lee una instantánea posterior y manda.
// - La ausencia de un pedido en una página nunca se interpreta como pérdida de acceso.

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
  /** T7-F19-C3-C: mensajes sin leer del negocio o del repartidor en pedidos activos (0 si no vino). */
  chatNoLeidos: number
  /** `Date.now()` al iniciar la solicitud (regla de depuración de avisos). */
  solicitadoEn: number
}

export type PedidoListadoInvitado = ResumenPedidoInvitado & { cambioSinRevisar: boolean; chatNoLeidos?: number }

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

export type DetalleInvitadoCliente = DetallePedidoInvitado & {
  cambioSinRevisar: boolean; ambito: string | null; chatNoLeidos?: number; noDisponible?: undefined
}

/** Detalle cuyo acceso se confirmó perdido: reemplaza en caché a los datos privados anteriores. */
export interface DetalleNoDisponibleInvitado { noDisponible: true; id: string }

export type RespuestaDetalleInvitado = DetalleInvitadoCliente | DetalleNoDisponibleInvitado

// Secuencia de solicitudes y rechazos confirmados, por generación (ver encabezado).
let secuencia = 0
const rechazos = new Map<number, { todos: number; pedidos: Map<string, number> }>()

/** Número de secuencia al iniciar una solicitud o al procesar un rechazo. */
export function marcaSecuenciaInvitado() {
  secuencia += 1
  return secuencia
}

function registrarRechazo(generacion: number, id: string | null) {
  for (const otra of rechazos.keys()) if (otra < generacion) rechazos.delete(otra)
  const registro = rechazos.get(generacion) ?? { todos: 0, pedidos: new Map<string, number>() }
  const marca = marcaSecuenciaInvitado()
  if (id === null) registro.todos = marca
  else registro.pedidos.set(id, marca)
  rechazos.set(generacion, registro)
}

/** ¿El acceso a `id` se rechazó después de que empezara la solicitud iniciada en `inicio`? */
export function rechazadoTrasInicio(generacion: number, id: string, inicio: number) {
  const registro = rechazos.get(generacion)
  return !!registro && (registro.todos > inicio || (registro.pedidos.get(id) ?? 0) > inicio)
}

const sinRechazados = <T extends { id: string }>(generacion: number, inicio: number, pedidos: T[]) =>
  pedidos.filter((pedido) => !rechazadoTrasInicio(generacion, pedido.id, inicio))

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
    chatNoLeidos: typeof crudo.chatNoLeidos === "number" && crudo.chatNoLeidos > 0 ? crudo.chatNoLeidos : 0,
    solicitadoEn,
  }
  const datos = aplicarIdentidad(queryClient, generacion, ["resumen"], resumen.ambito, resumen)
  if (!datos.hayPedidos) {
    // Acceso confirmado vacío: no quedan listas ni detalles de esta identidad en memoria, y ninguna
    // respuesta en vuelo iniciada antes de este punto puede reinsertarlos.
    const vigente = useIdentidadInvitado.getState().generacion
    registrarRechazo(vigente, null)
    queryClient.removeQueries({ queryKey: [RAIZ_INVITADO, vigente, "listado"] })
    queryClient.removeQueries({ queryKey: [RAIZ_INVITADO, vigente, "detalle"] })
  }
  return datos
}

export async function consultarPrimeraPaginaInvitado(queryClient: QueryClient, generacion: number, signal?: AbortSignal): Promise<PrimeraPaginaInvitado> {
  const inicio = marcaSecuenciaInvitado()
  const crudo = await pedirJson("/api/invitado/pedidos", signal) as unknown as PrimeraPaginaInvitado
  const pagina: PrimeraPaginaInvitado = {
    ...crudo,
    activos: sinRechazados(generacion, inicio, crudo.activos ?? []),
    recientes: sinRechazados(generacion, inicio, crudo.recientes ?? []),
  }
  return aplicarIdentidad(queryClient, generacion, ["listado", "inicio"], crudo.ambito ?? null, pagina)
}

export async function consultarPaginaSeccionInvitado(
  queryClient: QueryClient, generacion: number, seccion: "activos" | "recientes", cursor: string, signal?: AbortSignal,
): Promise<PaginaSeccionInvitado> {
  const inicio = marcaSecuenciaInvitado()
  const crudo = await pedirJson(`/api/invitado/pedidos?${seccion}=${encodeURIComponent(cursor)}`, signal)
  const ambito = typeof crudo.ambito === "string" ? crudo.ambito : null
  const pagina: PaginaSeccionInvitado = {
    ambito,
    pedidos: sinRechazados(generacion, inicio, (crudo[seccion] as PedidoListadoInvitado[] | undefined) ?? []),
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

export async function consultarDetalleInvitado(
  queryClient: QueryClient, generacion: number, id: string, signal?: AbortSignal,
): Promise<RespuestaDetalleInvitado> {
  const inicio = marcaSecuenciaInvitado()
  const noDisponible: DetalleNoDisponibleInvitado = { noDisponible: true, id }
  let crudo: DetalleInvitadoCliente
  try {
    crudo = await pedirJson(`/api/invitado/pedidos/${encodeURIComponent(id)}`, signal) as unknown as DetalleInvitadoCliente
  } catch (error) {
    if (!(error instanceof ErrorConsultaInvitado && error.status === 404)) throw error
    // Sin acceso confirmado: reemplaza los datos en caché (no quedan reutilizables) y sale de las listas.
    if (useIdentidadInvitado.getState().generacion !== generacion) throw new RespuestaDescartadaInvitado()
    olvidarPedidoInvitado(queryClient, generacion, id)
    return noDisponible
  }
  const datos = aplicarIdentidad(queryClient, generacion, ["detalle", id], crudo.ambito ?? null, crudo)
  // Solicitud anterior a un rechazo ya procesado: pudo leer una instantánea vieja.
  return rechazadoTrasInicio(useIdentidadInvitado.getState().generacion, id, inicio) ? noDisponible : datos
}

/** Pérdida confirmada de acceso a un pedido: se quita de detalles y de todas las páginas en caché. */
export function olvidarPedidoInvitado(queryClient: QueryClient, generacion: number, id: string) {
  registrarRechazo(generacion, id)
  queryClient.setQueriesData<PrimeraPaginaInvitado>({ queryKey: [RAIZ_INVITADO, generacion, "listado", "inicio"] }, (previo) =>
    previo ? { ...previo, activos: previo.activos.filter((x) => x.id !== id), recientes: previo.recientes.filter((x) => x.id !== id) } : previo)
  queryClient.setQueriesData<{ pages: PaginaSeccionInvitado[]; pageParams: unknown[] }>({ queryKey: [RAIZ_INVITADO, generacion, "listado", "mas"] }, (previo) =>
    previo ? { ...previo, pages: previo.pages.map((pagina) => ({ ...pagina, pedidos: pagina.pedidos.filter((x) => x.id !== id) })) } : previo)
}

export type ResultadoRevisado = "revisado" | "desactualizado" | "no_disponible" | "error"

/** Lo que el detalle sabe en el momento de decidir si informa la revisión. */
export interface EntradaRevisionInvitado {
  /** Pedido que el usuario abrió. */
  id: string
  /** Generación de la consulta del detalle. */
  generacion: number
  identidad: IdentidadInvitado
  /** Estado de la consulta (TanStack): "success" sólo si la última obtención fue exitosa. */
  estado: "pending" | "error" | "success"
  /** La consulta obtuvo datos desde que se montó el detalle (no sólo caché previa). */
  obtenidoTrasMontar: boolean
  datos: RespuestaDetalleInvitado | undefined
  /** `document.visibilityState === "visible"`. */
  visible: boolean
  /** El detalle está renderizado y conectado al documento. */
  mostrado: boolean
}

/**
 * Marca de la revisión a informar, o null si todavía no corresponde. Sólo con una consulta exitosa
 * del pedido abierto, obtenida tras montar, de la identidad vigente, con el detalle renderizado en
 * una pestaña visible y un cambio sin revisar. Nunca desde datos conservados tras un error.
 */
export function marcaRevisionInvitado(e: EntradaRevisionInvitado): string | null {
  if (e.estado !== "success" || !e.obtenidoTrasMontar || !e.visible || !e.mostrado) return null
  const datos = e.datos
  if (!datos || datos.noDisponible || datos.id !== e.id || !datos.cambioSinRevisar || datos.ambito === null) return null
  if (e.identidad.generacion !== e.generacion || e.identidad.ambito !== datos.ambito) return null
  return `${e.generacion}:${datos.ambito}:${datos.id}:${datos.estado}`
}

/** Intentos por marca: uno, y un reintento sólo tras un error de red (al próximo cambio o visibilidad). */
export const MAXIMO_INTENTOS_REVISION = 2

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
export function refrescarPedidosInvitado(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: [RAIZ_INVITADO] })
}

/**
 * Refresco local más señal sin datos para las demás pestañas (compra, recibo confirmado, revisión, vinculación).
 * Devuelve el fin del refresco local; quien no lo necesita lo ignora.
 */
export function avisarCambioPedidosInvitado(queryClient: QueryClient): Promise<void> {
  const refresco = refrescarPedidosInvitado(queryClient)
  try {
    localStorage.setItem(SENAL_PEDIDOS_INVITADO, crypto.randomUUID())
  } catch {
    // Sin almacenamiento: las demás pestañas se actualizan por foco o sondeo.
  }
  return refresco
}

export function escucharSenalPedidosInvitado(queryClient: QueryClient): () => void {
  const alCambiar = (evento: StorageEvent) => {
    if (evento.key === SENAL_PEDIDOS_INVITADO) void refrescarPedidosInvitado(queryClient)
  }
  window.addEventListener("storage", alCambiar)
  return () => window.removeEventListener("storage", alCambiar)
}

// ---------------------------------------------------------------------------
// T7-F19-C3-B: acciones del invitado sobre su pedido (cancelar y confirmar la recepción).
// Mismas condiciones visibles que el panel de la cuenta; la decisión final es del servidor.
// ---------------------------------------------------------------------------
export type AccionPedidoInvitado = "cancelar" | "confirmar"
export type ResultadoAccionInvitado = { ok: true } | { ok: false; noDisponible: boolean; mensaje: string }

const ESTADOS_CANCELABLES_INVITADO = ["recibido", "confirmado", "aceptado"]
const ESTADOS_CONFIRMABLES_INVITADO = ["listo_para_retirar", "en_camino"]

export function puedeCancelarInvitado(
  d: Pick<DetallePedidoInvitado, "estado" | "fecha" | "toleranciaCancelacion">, ahora = Date.now(),
): boolean {
  if (!ESTADOS_CANCELABLES_INVITADO.includes(d.estado)) return false
  if (d.toleranciaCancelacion <= 0) return false
  return ahora - new Date(d.fecha).getTime() <= d.toleranciaCancelacion * 60 * 1000
}

export function puedeConfirmarInvitado(d: Pick<DetallePedidoInvitado, "estado" | "clienteConfirmaRecibido">): boolean {
  return ESTADOS_CONFIRMABLES_INVITADO.includes(d.estado) && !d.clienteConfirmaRecibido
}

export async function accionPedidoInvitado(id: string, accion: AccionPedidoInvitado): Promise<ResultadoAccionInvitado> {
  const generico = accion === "cancelar" ? "No se pudo cancelar el pedido." : "No se pudo confirmar la recepción."
  try {
    const response = await fetch(`/api/invitado/pedidos/${encodeURIComponent(id)}/${accion}`, {
      method: "POST", credentials: "same-origin", cache: "no-store",
    })
    if (response.ok) return { ok: true }
    if (response.status === 404) return { ok: false, noDisponible: true, mensaje: "Este pedido ya no está disponible" }
    const cuerpo = await response.json().catch(() => null) as { error?: unknown } | null
    return { ok: false, noDisponible: false, mensaje: typeof cuerpo?.error === "string" ? cuerpo.error : generico }
  } catch {
    return { ok: false, noDisponible: false, mensaje: generico }
  }
}
