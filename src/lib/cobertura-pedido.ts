// ============================================
// DeliGO — Compuerta de cobertura comercial de pedidos (T7-F18-B/C/D)
// ============================================
// Única integración de la cobertura comercial con la creación de pedidos de
// retiro y delivery (`POST /api/pedidos`). Mesa, Caja, Terminal y Mozo nunca
// pasan por acá.
//
// Autoridad transaccional (revisión independiente §2.2):
// - NO hay evaluación temprana que rechace: la única decisión se toma DENTRO de
//   la transacción de creación, en la rama de creación (nunca en un replay),
//   antes de cualquier efecto de stock o pedido. Así un cambio concurrente de
//   modo nunca produce un rechazo basado en una lectura vieja.
// - `leerCoberturaParaPedido` lee el modo con FOR SHARE SIEMPRE (también en
//   OFF): una transición OFF → OBSERVE/ENFORCE espera a los pedidos en curso, y
//   ningún pedido posterior a la transición pudo haber leído OFF.
// - Fuera de OFF relee con FOR SHARE la fila del negocio y RECALCULA la
//   cotización de delivery con `resolveDeliveryQuoteConOrigen`; si difiere de la
//   que se usó para armar el pedido (disponibilidad o precio), aborta con 409
//   para que la decisión comercial y el importe cobrado sean coherentes.
// - Pedidos concurrentes del mismo negocio comparten el bloqueo (no se
//   serializan); los escritores de esas filas esperan al commit.

import { createHash } from "node:crypto"
import type { Prisma, PrismaClient } from "@prisma/client"
import { resolveDeliveryQuoteConOrigen, type OrigenDelivery } from "@/lib/delivery-coverage"
import {
  autorizarPedido,
  estadoAdaptacion,
  redondearDistanciaBorde,
  redondearPrecision,
  resolverCobertura,
  type DecisionCobertura,
  type ResultadoLecturaGps,
} from "@/lib/cobertura-comercial"
import { leerConfigCobertura, leerCoberturaParaPedido, registrarEvaluacionCobertura } from "@/lib/cobertura-servicio"
import { safeErrorForLog } from "@/lib/log-safe-error"

export class CoberturaRechazadaError extends Error {
  constructor(readonly decision: DecisionCobertura) {
    super("Pedido rechazado por cobertura comercial")
    this.name = "CoberturaRechazadaError"
  }
}

export class CoberturaConfiguracionCambioError extends Error {
  readonly code = "CONFIGURACION_NEGOCIO_CAMBIO"
  constructor() {
    super("La configuración del negocio cambió mientras se confirmaba el pedido")
    this.name = "CoberturaConfiguracionCambioError"
  }
}

export interface EntradaCoberturaPedido {
  negocioId: string
  metodo: "retiro" | "domicilio"
  lectura: ResultadoLecturaGps
  destino: { lat: number; lng: number } | null
  // Cotización con la que se armó el pedido (sólo domicilio).
  quotePrevio: { delivery: boolean; precioDelivery: number } | null
  revisarCanalEnOff?: boolean
  ahora?: () => Date
}

/**
 * Dentro de la transacción de creación. Devuelve `null` en OFF (comportamiento
 * histórico idéntico), la decisión si se permite (o "habría rechazado" en
 * OBSERVE), o lanza `CoberturaRechazadaError` (ENFORCE) /
 * `CoberturaConfiguracionCambioError` (rollback completo: sin pedido, sin
 * reservas, sin movimientos y sin consumir la clave de idempotencia).
 */
export async function evaluarCoberturaEnTransaccion(
  tx: Prisma.TransactionClient,
  entrada: EntradaCoberturaPedido
): Promise<DecisionCobertura | null> {
  const { config, negocio } = await leerCoberturaParaPedido(tx, entrada.negocioId, entrada.revisarCanalEnOff)
  if (config.modo === "OFF" && !entrada.revisarCanalEnOff) return null
  if (!negocio) throw new CoberturaConfiguracionCambioError()
  // La validación histórica anterior leyó retiro habilitado. Si cambió antes
  // de adquirir FOR SHARE, el pedido nuevo debe volver a revisar su método.
  if (entrada.metodo === "retiro" && !negocio.ofreceRetiro) throw new CoberturaConfiguracionCambioError()

  let origenDelivery: OrigenDelivery | null = null
  if (entrada.metodo === "domicilio") {
    if (!entrada.destino || !entrada.quotePrevio) throw new CoberturaConfiguracionCambioError()
    const { quote, origen } = resolveDeliveryQuoteConOrigen(negocio, entrada.destino.lat, entrada.destino.lng)
    if (quote.delivery !== entrada.quotePrevio.delivery || quote.precioDelivery !== entrada.quotePrevio.precioDelivery) {
      throw new CoberturaConfiguracionCambioError()
    }
    origenDelivery = origen
  }

  if (config.modo === "OFF") return null

  const ahora = entrada.ahora ? entrada.ahora() : new Date()
  const decision = autorizarPedido({
    modo: config.modo,
    metodo: entrada.metodo,
    cobertura: resolverCobertura(negocio),
    adaptacion: estadoAdaptacion({
      inicio: config.adaptacionInicio,
      negocioCreadoEn: negocio.createdAt,
      altaEnEnforce: negocio.coberturaAltaEnEnforce,
      ahora,
    }),
    lectura: entrada.lectura,
    destino: entrada.destino,
    origenDelivery,
  })
  if (!decision.aplica) return null
  if (decision.resultado === "rechazado") throw new CoberturaRechazadaError(decision)
  return decision
}

export function grupoIntento(negocioId: string, idempotencyKey: string | null): string | null {
  if (!idempotencyKey) return null
  return createHash("sha256").update(`${negocioId}:${idempotencyKey}`).digest("hex").slice(0, 16)
}

// Log sanitizado: nunca coordenadas del cliente ni del negocio, dirección, IP,
// cookie, sesión ni clave de idempotencia.
export function logCoberturaPedido(params: {
  negocioId: string
  metodo: string
  modo: string
  lectura: string
  motivo: string
  resultado: string
  precisionMetros: number | null
  distanciaBordeMetros: number | null
}) {
  console.info(
    "[Cobertura] order_check",
    JSON.stringify({
      negocio: params.negocioId.slice(0, 8),
      metodo: params.metodo,
      modo: params.modo,
      lectura: params.lectura,
      motivo: params.motivo,
      resultado: params.resultado,
      precisionM: redondearPrecision(params.precisionMetros),
      bordeM: redondearDistanciaBorde(params.distanciaBordeMetros),
    })
  )
}

// Registra UNA evaluación por intento (después del resultado final de la
// transacción, nunca dentro): best-effort, nunca bloquea ni revierte.
export async function registrarIntentoCobertura(
  db: PrismaClient,
  params: {
    negocioId: string
    metodo: "retiro" | "domicilio"
    resultado: "permitido" | "habria_rechazado" | "rechazado" | "rechazado_historico" | "replay"
    modo: "OBSERVE" | "ENFORCE"
    motivo: string
    lectura: string
    precisionMetros: number | null
    distanciaBordeMetros: number | null
    negocioConfigurado: boolean
    pedidoId: string | null
    idempotencyKey: string | null
  }
) {
  logCoberturaPedido(params)
  await registrarEvaluacionCobertura(db, {
    negocioId: params.negocioId,
    modo: params.modo,
    metodo: params.metodo,
    resultado: params.resultado,
    motivo: params.motivo,
    lectura: params.lectura,
    precisionMetros: redondearPrecision(params.precisionMetros),
    distanciaBordeMetros: redondearDistanciaBorde(params.distanciaBordeMetros),
    negocioConfigurado: params.negocioConfigurado,
    pedidoId: params.pedidoId,
    grupoIntento: grupoIntento(params.negocioId, params.idempotencyKey),
  })
}

// Para intentos que terminan fuera de la compuerta (replay, rechazo histórico
// de delivery): lectura simple del modo, sólo para decidir si se registra.
export async function modoParaMetrica(db: PrismaClient): Promise<"OBSERVE" | "ENFORCE" | null> {
  try {
    const { modo } = await leerConfigCobertura(db)
    return modo === "OFF" ? null : modo
  } catch (error) {
    console.error("[Cobertura] No se pudo leer el modo para la métrica:", safeErrorForLog(error))
    return null
  }
}
