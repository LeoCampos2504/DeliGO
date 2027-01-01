// T7-F19-C3-A1: regla única de destino de la evidencia del chat (diseño §3.11 y §3.13). Función pura: todos los caminos
// de borrado (cleanup de privados y de heredados, borrado de cuenta, fin de una retención) deciden con ella, siempre
// bajo el bloqueo FOR UPDATE del pedido y con las retenciones leídas en esa misma transacción. La base (M80/M81)
// vuelve a comprobar la cobertura con fn_c3_cubierto: si el código se equivocara, la escritura falla y se revierte.
// Este módulo no decide plazos legales (pendiente legal registrado en §3.13).

const DIA_MS = 24 * 60 * 60 * 1000

export const GRACIA_RETENCION_DIAS = 30
export const RETENCION_MAX_DIAS = 90
export const PLAZO_VINCULADO_DIAS = 30
export const PLAZO_CIERRE_DIAS = 10
export const PLAZO_HEREDADO_DIAS = 10

export type RetencionDestino = {
  alcance: string
  hasta: Date
  resueltaEn: Date | null
  elementos: ReadonlyArray<{ adjuntoId: string | null; mensajeId: string | null }>
}

/**
 * Un adjunto privado (con su mensaje y, si es un heredado migrado, su mensaje de origen) o un mensaje heredado con URL
 * pública. `adjuntoIds` y `mensajeIds` llevan todo lo que identifica al elemento: la selección de cualquiera de ellos
 * en una retención cubre al conjunto (igual que fn_c3_cubierto).
 */
export type ElementoDestino =
  | { clase: "privado"; adjuntoIds: string[]; mensajeIds: string[]; vinculadoEn: Date }
  | { clase: "heredado"; adjuntoIds: string[]; mensajeIds: string[]; fechaMensaje: Date }
  | { clase: "mensaje_retenido"; adjuntoIds: string[]; mensajeIds: string[] }

export type PedidoDestino = { entregadoFecha: Date | null; canceladoFecha: Date | null }

/** «fase_b» (T7-F19-C7): el pedido ya cumplió el plazo de retiro de datos. Como «cuenta», no espera ningún otro plazo. */
export type MotivoDestino = "cleanup" | "cuenta" | "fase_b"

export type Destino =
  | { destino: "conservar"; hastaGracia: Date }
  | { destino: "eliminar_ahora" }
  | { destino: "eliminar_en"; fecha: Date }

const sumarDias = (fecha: Date, dias: number) => new Date(fecha.getTime() + dias * DIA_MS)

/** Fin de la retención: su resolución si ocurrió antes de `hasta`; si no, `hasta`. */
export function finRetencion(r: Pick<RetencionDestino, "hasta" | "resueltaEn">): Date {
  return r.resueltaEn && r.resueltaEn < r.hasta ? r.resueltaEn : r.hasta
}

/** Vigente o en gracia (30 días después del fin): mientras tanto, la retención impide todo borrado. */
export function retencionEnEfecto(r: Pick<RetencionDestino, "hasta" | "resueltaEn">, ahora: Date): boolean {
  return sumarDias(finRetencion(r), GRACIA_RETENCION_DIAS) > ahora
}

export function retencionCubre(r: RetencionDestino, e: Pick<ElementoDestino, "adjuntoIds" | "mensajeIds">): boolean {
  if (r.alcance === "pedido") return true
  return r.elementos.some(
    (x) => (x.adjuntoId !== null && e.adjuntoIds.includes(x.adjuntoId)) || (x.mensajeId !== null && e.mensajeIds.includes(x.mensajeId)),
  )
}

export function decidirDestinoEvidencia(p: {
  elemento: ElementoDestino
  pedido: PedidoDestino
  retenciones: readonly RetencionDestino[]
  motivo: MotivoDestino
  ahora: Date
}): Destino {
  const { elemento, pedido, retenciones, motivo, ahora } = p
  const cubren = retenciones.filter((r) => retencionCubre(r, elemento))

  // 1. Primero la retención: ningún plazo ni camino la supera.
  const enEfecto = cubren.filter((r) => retencionEnEfecto(r, ahora))
  if (enEfecto.length > 0) {
    const hastaGracia = enEfecto.map((r) => sumarDias(finRetencion(r), GRACIA_RETENCION_DIAS)).sort((a, b) => b.getTime() - a.getTime())[0]
    return { destino: "conservar", hastaGracia }
  }

  // El borrado de cuenta y el fin de la retención de una cuenta eliminada no esperan plazo.
  if (motivo !== "cleanup" || elemento.clase === "mensaje_retenido") return { destino: "eliminar_ahora" }

  // 2. Sin cobertura: el plazo normal.
  let plazo: Date
  if (elemento.clase === "heredado") {
    plazo = sumarDias(elemento.fechaMensaje, PLAZO_HEREDADO_DIAS)
  } else {
    plazo = sumarDias(elemento.vinculadoEn, PLAZO_VINCULADO_DIAS)
    const cierre = pedido.entregadoFecha ?? pedido.canceladoFecha
    if (cierre) {
      const porCierre = sumarDias(cierre, PLAZO_CIERRE_DIAS)
      if (porCierre < plazo) plazo = porCierre
    }
  }

  // 3. Tras una retención que lo cubría: no antes del fin de esa retención más 30 días.
  for (const r of cubren) {
    const tras = sumarDias(finRetencion(r), GRACIA_RETENCION_DIAS)
    if (tras > plazo) plazo = tras
  }

  return plazo <= ahora ? { destino: "eliminar_ahora" } : { destino: "eliminar_en", fecha: plazo }
}
