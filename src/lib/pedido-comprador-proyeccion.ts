import type { Prisma } from "@prisma/client"
import { TERMINAL_ESTADOS } from "@/lib/order-transitions"
import {
  getIngredientesQuitadosNombres, parsePedidoItemAgregados, parsePedidoItemSecciones, type PedidoItemSeccionSeleccion,
} from "@/lib/pedido-item-personalizacion"
import { isTrackingCoreEligible } from "@/lib/realtime-policy"
import { VENTANA_ACCESO_INVITADO_MS } from "@/lib/sesion-invitado"

// T7-F19-C1: proyecciones privadas del lado comprador.
//
// Las respuestas invitadas usan listas EXPLÍCITAS de campos (select de Prisma y objeto de salida
// armado campo por campo). Nunca se esparce la fila del pedido: quedan fuera ids internos
// (negocio, cliente, mesa, empleado, repartidor), claves de idempotencia, teléfono, coordenadas del
// destino, notas, revisiones, deuda y cualquier dato contable del negocio. El tracking vive en
// `tracking-comprador.ts`, compartido con la cuenta con la misma regla de elegibilidad.

/** Código público corto del pedido. Sirve para coordinar con el negocio; nunca autoriza nada. */
export function codigoPublicoPedido(pedidoId: string): string {
  return pedidoId.slice(-6)
}

function esTerminal(estado: string): boolean {
  return (TERMINAL_ESTADOS as readonly string[]).includes(estado)
}

// ---------------------------------------------------------------------------
// Listado invitado
// ---------------------------------------------------------------------------

export const RESUMEN_PEDIDO_INVITADO_SELECT = {
  id: true,
  negocioNombre: true,
  negocioSlug: true,
  metodoEntrega: true,
  estado: true,
  total: true,
  fecha: true,
  negocio: { select: { logoUrl: true, colorPrincipal: true } },
} satisfies Prisma.PedidoSelect

export type FilaResumenPedidoInvitado = Prisma.PedidoGetPayload<{ select: typeof RESUMEN_PEDIDO_INVITADO_SELECT }>

export interface ResumenPedidoInvitado {
  id: string
  codigo: string
  negocioNombre: string
  negocioSlug: string
  logoUrl: string | null
  colorPrincipal: string | null
  metodoEntrega: string
  estado: string
  activo: boolean
  total: number
  fecha: string
}

export function proyectarResumenInvitado(fila: FilaResumenPedidoInvitado): ResumenPedidoInvitado {
  return {
    id: fila.id,
    codigo: codigoPublicoPedido(fila.id),
    negocioNombre: fila.negocioNombre,
    negocioSlug: fila.negocioSlug,
    logoUrl: fila.negocio.logoUrl ?? null,
    colorPrincipal: fila.negocio.colorPrincipal ?? null,
    metodoEntrega: fila.metodoEntrega,
    estado: fila.estado,
    activo: !esTerminal(fila.estado),
    total: fila.total,
    fecha: fila.fecha.toISOString(),
  }
}

/** Tamaño de página de cada sección del listado invitado (activos y recientes). */
export const PAGINA_PEDIDOS_INVITADO = 20

export type SeccionListadoInvitado = "activos" | "recientes"
export interface CursorListadoInvitado { seccion: SeccionListadoInvitado; fecha: Date; id: string }

// Cursor opaco por sección: sección + fecha + id del último pedido devuelto (orden fecha desc, id
// desc; el id desempata). Sólo marca una posición: se decodifica sin consultar la base y la lectura
// siempre vuelve a aplicar el filtro de acceso, así que un cursor ajeno o inventado no autoriza nada
// ni revela la existencia de ningún pedido.
const CURSOR_ID = /^[A-Za-z0-9_-]{1,128}$/
const CURSOR_MAX = 300
const SECCION_A_CODIGO = { activos: "a", recientes: "r" } as const

export function codificarCursorListado(seccion: SeccionListadoInvitado, fila: { fecha: Date; id: string }): string {
  return Buffer.from(JSON.stringify({ s: SECCION_A_CODIGO[seccion], f: fila.fecha.toISOString(), i: fila.id })).toString("base64url")
}

export function decodificarCursorListado(raw: string): CursorListadoInvitado | null {
  if (raw.length === 0 || raw.length > CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(raw)) return null
  try {
    const valor: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))
    if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null
    const { s: codigo, f, i } = valor as { s?: unknown; f?: unknown; i?: unknown }
    const seccion = codigo === "a" ? "activos" : codigo === "r" ? "recientes" : null
    if (!seccion || typeof f !== "string" || typeof i !== "string" || !CURSOR_ID.test(i)) return null
    const fecha = new Date(f)
    if (Number.isNaN(fecha.getTime()) || fecha.toISOString() !== f) return null
    return { seccion, fecha, id: i }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Detalle invitado
// ---------------------------------------------------------------------------

const ITEM_COMPRADOR_SELECT = {
  nombre: true,
  varianteNombre: true,
  precio: true,
  cantidad: true,
  agregados: true,
  secciones: true,
  ingredientesQuitados: true,
  talle: true,
  color: true,
} satisfies Prisma.PedidoItemSelect

export const DETALLE_PEDIDO_INVITADO_SELECT = {
  id: true,
  negocioNombre: true,
  negocioSlug: true,
  metodoEntrega: true,
  metodoPago: true,
  estado: true,
  fecha: true,
  totalProductos: true,
  precioDelivery: true,
  tarifaServicio: true,
  total: true,
  clienteNombre: true,
  direccion: true,
  referencia: true,
  canceladoPor: true,
  canceladoMotivo: true,
  canceladoFecha: true,
  entregadoFecha: true,
  clienteConfirmaRecibido: true,
  seguimientoDeliveryHabilitado: true,
  items: { select: ITEM_COMPRADOR_SELECT, orderBy: { id: "asc" } },
  negocio: {
    select: { logoUrl: true, colorPrincipal: true, lat: true, lng: true, aprobado: true, suspendido: true, seguimientoDeliveryActivo: true },
  },
} satisfies Prisma.PedidoSelect

export type FilaDetallePedidoInvitado = Prisma.PedidoGetPayload<{ select: typeof DETALLE_PEDIDO_INVITADO_SELECT }>

/** Ítem proyectado: los JSON persistidos se parsean y sólo se copian nombres, precios y cantidades. */
export interface ItemPedidoComprador {
  nombre: string
  varianteNombre: string | null
  precio: number
  cantidad: number
  agregados: Array<{ nombre: string; precio: number }>
  secciones: Record<string, PedidoItemSeccionSeleccion>
  ingredientesQuitados: string[]
  talle: string
  color: string
}

export interface DetallePedidoInvitado extends ResumenPedidoInvitado {
  metodoPago: string
  /** Alias que el propio invitado indicó al comprar. */
  alias: string
  totalProductos: number
  precioDelivery: number
  tarifaServicio: number
  /** Sólo en domicilio: el destino que el propio invitado confirmó. Sin coordenadas. */
  direccion: string | null
  referencia: string | null
  items: ItemPedidoComprador[]
  canceladoPor: string | null
  canceladoMotivo: string | null
  canceladoFecha: string | null
  entregadoFecha: string | null
  clienteConfirmaRecibido: boolean
  /** Misma regla que la cuenta (`isTrackingCoreEligible`). */
  seguimientoDisponible: boolean
  /**
   * Ubicación del local sólo para retiro listo para retirar y sólo mientras el negocio la publica:
   * misma compuerta que el perfil público (`aprobado` y no `suspendido`), con sus coordenadas
   * actuales. Nunca el snapshot del pedido de un negocio que dejó de ser público.
   */
  ubicacionLocal: { lat: number; lng: number } | null
  /** Fin de la ventana de acceso invitado (D6); null mientras el pedido está activo. */
  accesoHasta: string | null
}

function proyectarItemComprador(item: FilaDetallePedidoInvitado["items"][number]): ItemPedidoComprador {
  return {
    nombre: item.nombre,
    varianteNombre: item.varianteNombre ?? null,
    precio: item.precio,
    cantidad: item.cantidad,
    // Los parsers compartidos descartan entradas inválidas; de cada agregado sólo salen nombre y precio.
    agregados: parsePedidoItemAgregados(item.agregados).map(({ nombre, precio }) => ({ nombre, precio })),
    secciones: parsePedidoItemSecciones(item.secciones),
    ingredientesQuitados: getIngredientesQuitadosNombres(item.ingredientesQuitados),
    talle: item.talle,
    color: item.color,
  }
}

function ubicacionPublicaLocal(negocio: FilaDetallePedidoInvitado["negocio"]): { lat: number; lng: number } | null {
  if (!negocio.aprobado || negocio.suspendido) return null
  const { lat, lng } = negocio
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}

function finDeVentana(fila: FilaDetallePedidoInvitado): string | null {
  const cierre = fila.estado === "cancelado" ? fila.canceladoFecha : fila.estado === "entregado" ? fila.entregadoFecha : null
  return cierre ? new Date(cierre.getTime() + VENTANA_ACCESO_INVITADO_MS).toISOString() : null
}

export function proyectarDetalleInvitado(fila: FilaDetallePedidoInvitado): DetallePedidoInvitado {
  const domicilio = fila.metodoEntrega === "domicilio"
  const retiroListo = fila.metodoEntrega === "retiro" && fila.estado === "listo_para_retirar"
  return {
    ...proyectarResumenInvitado(fila),
    metodoPago: fila.metodoPago,
    alias: fila.clienteNombre,
    totalProductos: fila.totalProductos,
    precioDelivery: fila.precioDelivery,
    tarifaServicio: fila.tarifaServicio,
    direccion: domicilio ? fila.direccion ?? null : null,
    referencia: domicilio ? fila.referencia ?? null : null,
    items: fila.items.map(proyectarItemComprador),
    canceladoPor: fila.estado === "cancelado" ? fila.canceladoPor ?? null : null,
    canceladoMotivo: fila.estado === "cancelado" ? fila.canceladoMotivo ?? null : null,
    canceladoFecha: fila.estado === "cancelado" ? fila.canceladoFecha?.toISOString() ?? null : null,
    entregadoFecha: fila.estado === "entregado" ? fila.entregadoFecha?.toISOString() ?? null : null,
    clienteConfirmaRecibido: fila.clienteConfirmaRecibido,
    seguimientoDisponible: isTrackingCoreEligible(
      { estado: fila.estado, metodoEntrega: fila.metodoEntrega, seguimientoDeliveryHabilitado: fila.seguimientoDeliveryHabilitado },
      { seguimientoDeliveryActivo: fila.negocio.seguimientoDeliveryActivo === true },
    ),
    ubicacionLocal: retiroListo ? ubicacionPublicaLocal(fila.negocio) : null,
    accesoHasta: finDeVentana(fila),
  }
}
