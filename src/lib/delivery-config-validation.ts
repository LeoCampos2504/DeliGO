// ============================================
// DeliGO — Validación de servidor de la configuración de delivery (T7-F18-A, F-T7-20)
// ============================================
// Antes de T7-F18-A, `PUT`/`PATCH /api/negocio/config` guardaban zonas, modo,
// precios y `zonaDeliveryActiva` tal como llegaban. Esta validación se aplica
// ANTES de cualquier escritura: si algo es inválido se rechaza todo el pedido
// de cambio (400) y no se guarda ningún campo.
//
// Compatibilidad con configuraciones históricas: un valor idéntico al que ya
// está guardado nunca se rechaza (el panel reenvía la configuración completa
// en cada guardado, así que una zona antigua imperfecta no puede impedir
// guardar otra cosa). Las zonas se comparan por ocurrencias (F-T7-24): una
// zona guardada puede reenviarse tantas veces como está guardada, no más. Lo
// nuevo, modificado o repetido de más sí debe ser válido. Las zonas con
// menos de 3 puntos se aceptan como borradores (el editor las guarda así
// mientras se dibujan y la autoridad de delivery las ignora), pero sus puntos
// deben ser coordenadas válidas.
//
// Independiente de la cobertura comercial: acá no se aplica ningún límite de
// distancia (10/20 km) — las zonas de delivery siguen siendo independientes.

import { validarPoligono, isFiniteCoordinate, type MotivoPoligonoInvalido } from "@/lib/geo"

export const MAX_ZONAS_DELIVERY = 50
export const MAX_VERTICES_ZONA_DELIVERY = 100
export const MAX_TEXTO_ZONA_DELIVERY = 100
export const DELIVERY_MODES_VALIDOS = ["", "simple", "expert"] as const

export interface ConfigDeliveryGuardada {
  zonasDelivery: string
  deliveryMode: string
  precioDelivery: number
  precioDeliveryDefault: number
  zonaDeliveryActiva: boolean
}

export type ResultadoValidacionDelivery = { ok: true } | { ok: false; error: string }

const CAMPOS_DELIVERY = ["zonasDelivery", "deliveryMode", "precioDelivery", "precioDeliveryDefault", "zonaDeliveryActiva"] as const

export function traeCamposDelivery(body: Record<string, unknown>): boolean {
  return CAMPOS_DELIVERY.some((campo) => body[campo] !== undefined)
}

// JSON canónico (claves ordenadas) para comparar con lo guardado sin depender
// del orden de las claves.
function canonico(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonico).join(",")}]`
  if (typeof value === "object" && value !== null) {
    const obj = value as Record<string, unknown>
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonico(obj[k])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

function parsearZonasGuardadas(raw: string | undefined): unknown {
  if (!raw) return []
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function esPrecioValido(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

const MENSAJE_POLIGONO: Record<MotivoPoligonoInvalido, string> = {
  no_es_lista: "los puntos deben ser una lista",
  vertices_insuficientes: "necesita al menos 3 puntos",
  demasiados_vertices: `admite como máximo ${MAX_VERTICES_ZONA_DELIVERY} puntos`,
  coordenada_invalida: "tiene un punto con coordenadas inválidas",
  degenerado: "no forma un área (puntos repetidos o en línea recta)",
  autointersectado: "tiene lados que se cruzan entre sí",
}

function etiquetaZona(zona: Record<string, unknown>, indice: number): string {
  return typeof zona.nombre === "string" && zona.nombre.trim() ? `La zona "${zona.nombre.trim()}"` : `La zona ${indice + 1}`
}

function validarZona(zona: unknown, indice: number): string | null {
  if (typeof zona !== "object" || zona === null || Array.isArray(zona)) {
    return `La zona ${indice + 1} no tiene un formato válido`
  }
  const z = zona as Record<string, unknown>
  const etiqueta = etiquetaZona(z, indice)
  for (const campo of ["id", "nombre", "color"] as const) {
    if (z[campo] !== undefined && (typeof z[campo] !== "string" || (z[campo] as string).length > MAX_TEXTO_ZONA_DELIVERY)) {
      return `${etiqueta} tiene un ${campo} inválido`
    }
  }
  if (z.precio !== undefined && z.precio !== null && !esPrecioValido(z.precio)) {
    return `${etiqueta} tiene un precio inválido (debe ser un número mayor o igual a 0)`
  }
  if (!Array.isArray(z.puntos)) return `${etiqueta}: los puntos deben ser una lista`
  if (z.puntos.length < 3) {
    // Borrador: se guarda, la autoridad de delivery lo ignora.
    const puntosValidos = z.puntos.every((p) => {
      if (typeof p !== "object" || p === null) return false
      const { lat, lng } = p as Record<string, unknown>
      return typeof lat === "number" && typeof lng === "number" && isFiniteCoordinate(lat, lng)
    })
    return puntosValidos ? null : `${etiqueta} ${MENSAJE_POLIGONO.coordenada_invalida}`
  }
  const geometria = validarPoligono(z.puntos, { maxVertices: MAX_VERTICES_ZONA_DELIVERY })
  return geometria.ok ? null : `${etiqueta} ${MENSAJE_POLIGONO[geometria.motivo]}`
}

/**
 * Valida los campos de delivery presentes en `body` contra la configuración
 * guardada. Sólo lectura: nunca escribe ni normaliza.
 */
export function validarConfigDelivery(
  body: Record<string, unknown>,
  guardada: ConfigDeliveryGuardada | null
): ResultadoValidacionDelivery {
  if (body.deliveryMode !== undefined && body.deliveryMode !== guardada?.deliveryMode) {
    if (typeof body.deliveryMode !== "string" || !(DELIVERY_MODES_VALIDOS as readonly string[]).includes(body.deliveryMode)) {
      return { ok: false, error: "Modo de delivery inválido" }
    }
  }

  for (const campo of ["precioDelivery", "precioDeliveryDefault"] as const) {
    if (body[campo] !== undefined && body[campo] !== guardada?.[campo] && !esPrecioValido(body[campo])) {
      return { ok: false, error: "El precio de delivery debe ser un número mayor o igual a 0" }
    }
  }

  if (
    body.zonaDeliveryActiva !== undefined &&
    body.zonaDeliveryActiva !== guardada?.zonaDeliveryActiva &&
    typeof body.zonaDeliveryActiva !== "boolean"
  ) {
    return { ok: false, error: "zonaDeliveryActiva debe ser true o false" }
  }

  if (body.zonasDelivery !== undefined) {
    const zonasGuardadas = parsearZonasGuardadas(guardada?.zonasDelivery)
    if (zonasGuardadas !== undefined && canonico(body.zonasDelivery) === canonico(zonasGuardadas)) {
      return { ok: true }
    }
    if (!Array.isArray(body.zonasDelivery)) {
      return { ok: false, error: "Las zonas de delivery deben ser una lista" }
    }
    // F-T7-24: la excepción histórica cuenta OCURRENCIAS (multiconjunto), no
    // sólo existencia. Cada zona guardada cubre a lo sumo tantas zonas
    // enviadas idénticas como veces está guardada; una copia adicional es
    // nueva y se valida completa. Así una zona histórica (válida o inválida)
    // puede conservarse pero no multiplicarse, y la excepción no sirve para
    // superar el máximo de zonas. Sólo se cuenta: el orden enviado se respeta
    // tal cual (la primera zona que coincide sigue fijando el precio).
    const disponibles = new Map<string, number>()
    if (Array.isArray(zonasGuardadas)) {
      for (const zona of zonasGuardadas) {
        const clave = canonico(zona)
        disponibles.set(clave, (disponibles.get(clave) ?? 0) + 1)
      }
    }
    const nuevas: number[] = []
    body.zonasDelivery.forEach((zona, i) => {
      const clave = canonico(zona)
      const restantes = disponibles.get(clave) ?? 0
      if (restantes > 0) disponibles.set(clave, restantes - 1) // idéntica a una ocurrencia guardada
      else nuevas.push(i)
    })
    // Por encima del máximo sólo se admite conservar o reducir una configuración
    // histórica que ya lo superaba: ninguna zona nueva ni ocurrencia adicional.
    if (body.zonasDelivery.length > MAX_ZONAS_DELIVERY && nuevas.length > 0) {
      return { ok: false, error: `Se admiten como máximo ${MAX_ZONAS_DELIVERY} zonas de delivery` }
    }
    for (const i of nuevas) {
      const error = validarZona(body.zonasDelivery[i], i)
      if (error) return { ok: false, error }
    }
  }

  return { ok: true }
}
