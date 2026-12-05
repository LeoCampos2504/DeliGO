// ============================================
// DeliGO — Cobertura comercial: persistencia y transacciones (T7-F18-B/C/D)
// ============================================
// Capa de base de datos de la cobertura comercial. Toda la política vive en
// `cobertura-comercial.ts` (pura); acá sólo se lee, se bloquea y se escribe.
//
// Bloqueos (revisión independiente §2.2):
// - Escritores de la configuración comercial de un negocio (calibración,
//   cobertura, excepción de SuperAdmin) toman `FOR UPDATE` sobre su fila de
//   `negocios`; el cambio de modo toma `FOR UPDATE` sobre la fila "platform".
// - La creación de pedidos toma `FOR SHARE` sobre la fila "platform" y, fuera
//   de OFF, sobre la fila del negocio (ver `leerCoberturaParaPedido`). FOR SHARE
//   es compatible entre pedidos concurrentes (no se serializan entre sí), pero
//   bloquea a cualquier escritor de esas filas hasta el commit del pedido: el
//   pedido decide con una vista coherente de modo + ubicación + cobertura +
//   delivery que no puede cambiar hasta que se confirma o se revierte.

import type { Prisma, PrismaClient } from "@prisma/client"
import { notifySuperadmins } from "@/lib/superadmin-notifications"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"
import { haversineDistanceMeters } from "@/lib/geo"
import { safeErrorForLog } from "@/lib/log-safe-error"
import {
  CAMBIOS_UBICACION_MAX,
  COBERTURA_DISTANCIA_MAX_METROS,
  COBERTURA_PRECISION_MAX_METROS,
  COBERTURA_RADIO_METROS,
  COBERTURA_VERTICES_AUTOMATICOS,
  CORRECCION_MAX_METROS,
  OBSERVE_DIAS_MINIMOS_ENFORCE,
  VENTANA_CAMBIOS_DIAS,
  RETENCION_EVALUACIONES_DIAS,
  clasificarCambioUbicacion,
  diasEfectivosObserve,
  esModoCobertura,
  estadoAdaptacion,
  inicioVentanaCambios,
  mensajeCoberturaInvalida,
  motivoValido,
  resolverCobertura,
  tieneUbicacionConfirmada,
  transicionPermitida,
  validarCoberturaPersonalizada,
  type AlertaUbicacion,
  type ModoCobertura,
} from "@/lib/cobertura-comercial"

type Tx = Prisma.TransactionClient
type Db = PrismaClient

const DIA_MS = 24 * 60 * 60 * 1000
export const ACCION_MODO_COBERTURA = "platform.cobertura_modo_cambiado"

// Auditoría transaccional (mismo formato que `auditLogWithClient`): escrita con
// el cliente de la transacción, así falla y se revierte junto con el cambio.
async function auditar(
  tx: Tx,
  params: { userId: string; userType: string; accion: string; recurso: string; recursoId: string; detalle: Record<string, unknown>; ip?: string; fecha?: Date }
) {
  await tx.auditLog.create({
    data: {
      userId: params.userId,
      userType: params.userType,
      accion: params.accion,
      recurso: params.recurso,
      recursoId: params.recursoId,
      detalle: JSON.stringify(params.detalle),
      ip: params.ip ?? "",
      ...(params.fecha ? { fecha: params.fecha } : {}),
    },
  })
}

export class CoberturaServicioError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = "CoberturaServicioError"
  }
}

export class CoberturaConfigInvalidaError extends Error {
  readonly code = "COBERTURA_CONFIG_INVALIDA"
  constructor() {
    super("La configuración de cobertura comercial no es válida")
    this.name = "CoberturaConfigInvalidaError"
  }
}

// --- Configuración de plataforma --------------------------------------------
export interface ConfigCobertura {
  modo: ModoCobertura
  adaptacionInicio: Date | null
}

function aConfig(fila: { coberturaModo: string; coberturaAdaptacionInicio: Date | null } | undefined | null): ConfigCobertura {
  // Sin fila "platform" no hay cobertura comercial: comportamiento histórico.
  if (!fila) return { modo: "OFF", adaptacionInicio: null }
  if (!esModoCobertura(fila.coberturaModo)) throw new CoberturaConfigInvalidaError()
  return { modo: fila.coberturaModo, adaptacionInicio: fila.coberturaAdaptacionInicio }
}

// Lectura simple (sin bloqueo): descubrimiento, panel del dueño, resúmenes.
export async function leerConfigCobertura(reader: Pick<Tx, "configPlataforma">): Promise<ConfigCobertura> {
  const fila = await reader.configPlataforma.findUnique({
    where: { clave: PLATFORM_CONFIG_KEY },
    select: { coberturaModo: true, coberturaAdaptacionInicio: true },
  })
  return aConfig(fila)
}

export function versionCobertura(negocio: { coberturaActualizadaEn: Date | null; ubicacionCalibradaEn: Date | null }): string {
  return `${negocio.coberturaActualizadaEn?.toISOString() ?? "-"}|${negocio.ubicacionCalibradaEn?.toISOString() ?? "-"}`
}

// Las fechas de las dos partes forman la versión. Cada escritura avanza su
// parte incluso si dos transacciones toman el mismo milisegundo del reloj.
function avanzarFechaVersion(ahora: Date, anterior: Date | null): Date {
  return anterior && anterior >= ahora ? new Date(anterior.getTime() + 1) : ahora
}

// --- Lectura transaccional para la creación de pedidos (§2.2) ----------------
export interface NegocioCoberturaPedido {
  lat: number | null
  lng: number | null
  ubicacionCalibradaEn: Date | null
  coberturaPoligono: string | null
  createdAt: Date
  coberturaAltaEnEnforce: boolean
  ofreceRetiro: boolean
  ofreceDelivery: boolean
  deliveryMode: string
  precioDelivery: number
  precioDeliveryDefault: number
  zonaDeliveryActiva: boolean
  zonasDelivery: string
}

// Alta y pedido comparten el bloqueo que se coordina con el FOR UPDATE del modo.
// El alta requiere una fila real para decidir la cohorte.
export async function leerConfigCoberturaConBloqueo(tx: Tx, { requerida = false } = {}): Promise<ConfigCobertura> {
  const filas = await tx.$queryRaw<Array<{ coberturaModo: string; coberturaAdaptacionInicio: Date | null }>>`
    SELECT "coberturaModo", "coberturaAdaptacionInicio"
    FROM "config_plataforma"
    WHERE "clave" = ${PLATFORM_CONFIG_KEY}
    FOR SHARE
  `
  if (requerida && !filas[0]) throw new CoberturaConfigInvalidaError()
  return aConfig(filas[0])
}

// Orden de bloqueo del pedido: plataforma en todos los modos, negocio sólo
// fuera de OFF. Los pedidos concurrentes comparten el bloqueo.
export async function leerCoberturaParaPedido(
  tx: Tx,
  negocioId: string,
  revisarCanalEnOff = false,
): Promise<{ config: ConfigCobertura; negocio: NegocioCoberturaPedido | null }> {
  const config = await leerConfigCoberturaConBloqueo(tx)
  if (config.modo === "OFF" && !revisarCanalEnOff) return { config, negocio: null }
  const negocios = await tx.$queryRaw<NegocioCoberturaPedido[]>`
    SELECT "lat", "lng", "ubicacionCalibradaEn", "coberturaPoligono", "createdAt", "coberturaAltaEnEnforce",
           "ofreceRetiro", "ofreceDelivery", "deliveryMode",
           "precioDelivery", "precioDeliveryDefault", "zonaDeliveryActiva", "zonasDelivery"
    FROM "negocios"
    WHERE "id" = ${negocioId}
    FOR SHARE
  `
  return { config, negocio: negocios[0] ?? null }
}

// --- Bloqueo de escritura del negocio ---------------------------------------
interface NegocioBloqueado {
  id: string
  lat: number | null
  lng: number | null
  ubicacionCalibradaEn: Date | null
  coberturaPoligono: string | null
  coberturaActualizadaEn: Date | null
}

async function bloquearNegocio(tx: Tx, negocioId: string): Promise<NegocioBloqueado> {
  const filas = await tx.$queryRaw<NegocioBloqueado[]>`
    SELECT "id", "lat", "lng", "ubicacionCalibradaEn", "coberturaPoligono", "coberturaActualizadaEn"
    FROM "negocios"
    WHERE "id" = ${negocioId}
    FOR UPDATE
  `
  if (!filas[0]) throw new CoberturaServicioError(404, "NEGOCIO_NO_ENCONTRADO", "Negocio no encontrado")
  return filas[0]
}

function registrosVentana(tx: Tx, negocioId: string, ahora: Date) {
  return tx.cambioUbicacionNegocio.findMany({
    where: { negocioId, fecha: { gt: inicioVentanaCambios(ahora) } },
    select: { tipo: true, distanciaMetros: true },
  })
}

// --- Calibración de la ubicación (P2, §13) -----------------------------------
export type AccionCoberturaCalibracion =
  | { accion: "conservar" }
  | { accion: "restablecer" }
  | { accion: "personalizar"; poligono: unknown }

export interface ResultadoCalibracion {
  sinCambios: boolean
  tipo: "sin_cambio" | "calibracion_inicial" | "correccion" | "cambio"
  distanciaMetros: number | null
  coberturaAccion: "conservada" | "restablecida" | "personalizada_nueva" | null
  alertas: AlertaUbicacion[]
  negocio: { lat: number | null; lng: number | null; ubicacionCalibradaEn: Date | null; coberturaPoligono: string | null; coberturaActualizadaEn: Date | null }
}

export function leerAccionCobertura(value: unknown): AccionCoberturaCalibracion | null | "invalida" {
  if (value === undefined || value === null) return null
  if (typeof value !== "object" || Array.isArray(value)) return "invalida"
  const { accion, poligono } = value as Record<string, unknown>
  if (accion === "conservar" || accion === "restablecer") return { accion }
  if (accion === "personalizar") return { accion, poligono }
  return "invalida"
}

export async function calibrarUbicacionNegocio(
  db: Db,
  input: {
    negocioId: string
    lat: number
    lng: number
    version?: string | null
    cobertura?: AccionCoberturaCalibracion | null
    ip?: string
    ahora?: () => Date
  }
): Promise<ResultadoCalibracion> {
  return db.$transaction(async (tx) => {
    const ahora = input.ahora ? input.ahora() : new Date()
    const negocio = await bloquearNegocio(tx, input.negocioId)
    if (input.version != null && input.version !== versionCobertura(negocio)) {
      throw new CoberturaServicioError(409, "CONFIGURACION_DESACTUALIZADA", "La ubicación o la cobertura cambiaron. Recargá e intentá de nuevo.")
    }

    const previa = tieneUbicacionConfirmada(negocio)
    const distancia = previa
      ? haversineDistanceMeters(negocio.lat as number, negocio.lng as number, input.lat, input.lng)
      : 0
    const clasificacion = clasificarCambioUbicacion({
      tieneUbicacionPrevia: previa,
      distanciaMetros: distancia,
      registrosVentana: await registrosVentana(tx, input.negocioId, ahora),
    })

    if (clasificacion.tipo === "sin_cambio") {
      // Re-confirmación sin cambio efectivo (< 1 m): nada se escribe.
      if (input.cobertura?.accion === "personalizar" || input.cobertura?.accion === "restablecer") {
        throw new CoberturaServicioError(400, "USAR_EDITOR_COBERTURA", "La ubicación no cambió: editá la cobertura desde su sección.")
      }
      return { sinCambios: true, tipo: "sin_cambio", distanciaMetros: null, coberturaAccion: null, alertas: [], negocio }
    }
    if (clasificacion.tipo === "limite_alcanzado") {
      throw new CoberturaServicioError(
        429,
        "UBICACION_LIMITE_CAMBIOS",
        "Alcanzaste el límite de cambios de ubicación de los últimos 30 días. Comunicate con soporte.",
        { cambiosEnVentana: clasificacion.cambiosEnVentana, permitidos: clasificacion.permitidos }
      )
    }

    // Cobertura asociada, resuelta en esta MISMA transacción (P2): nunca queda
    // la ubicación nueva con una cobertura inválida ni se reemplaza en silencio.
    const centro = { lat: input.lat, lng: input.lng }
    let nuevoPoligono: string | null = negocio.coberturaPoligono
    let coberturaAccion: ResultadoCalibracion["coberturaAccion"] = null
    const accion = input.cobertura ?? null
    if (accion?.accion === "personalizar") {
      const validacion = validarCoberturaPersonalizada(accion.poligono, centro)
      if (!validacion.ok) {
        throw new CoberturaServicioError(400, "COBERTURA_INVALIDA", mensajeCoberturaInvalida(validacion.motivo), {
          motivo: validacion.motivo,
          indice: validacion.indice,
        })
      }
      nuevoPoligono = JSON.stringify(validacion.poligono)
      coberturaAccion = "personalizada_nueva"
    } else if (accion?.accion === "restablecer") {
      coberturaAccion = negocio.coberturaPoligono == null ? null : "restablecida"
      nuevoPoligono = null
    } else if (negocio.coberturaPoligono != null) {
      const guardado = (() => {
        try {
          return JSON.parse(negocio.coberturaPoligono as string) as unknown
        } catch {
          return null
        }
      })()
      const validacion = validarCoberturaPersonalizada(guardado, centro)
      if (!validacion.ok) {
        throw new CoberturaServicioError(
          409,
          "COBERTURA_INVALIDA_CON_NUEVA_UBICACION",
          "Tu cobertura personalizada deja de ser válida con la nueva ubicación. Elegí restablecer la automática o corregirla.",
          { motivo: validacion.motivo, indice: validacion.indice }
        )
      }
      coberturaAccion = "conservada"
    }

    const actualizado = await tx.negocio.update({
      where: { id: input.negocioId },
      data: {
        lat: input.lat,
        lng: input.lng,
        ubicacionCalibradaEn: avanzarFechaVersion(ahora, negocio.ubicacionCalibradaEn),
        ...(nuevoPoligono !== negocio.coberturaPoligono ? {
          coberturaPoligono: nuevoPoligono,
          coberturaActualizadaEn: avanzarFechaVersion(ahora, negocio.coberturaActualizadaEn),
        } : {}),
      },
      select: { lat: true, lng: true, ubicacionCalibradaEn: true, coberturaPoligono: true, coberturaActualizadaEn: true },
    })

    await tx.cambioUbicacionNegocio.create({
      data: {
        negocioId: input.negocioId,
        fecha: ahora,
        tipo: clasificacion.tipo,
        distanciaMetros: clasificacion.distanciaMetros,
        coberturaAccion,
        alerta: clasificacion.alertas.length > 0,
      },
    })

    const accionAuditoria =
      clasificacion.tipo === "calibracion_inicial"
        ? negocio.ubicacionCalibradaEn
          ? "negocio.ubicacion_recalibrada"
          : "negocio.ubicacion_calibrada"
        : clasificacion.tipo === "correccion"
          ? "negocio.ubicacion_corregida"
          : "negocio.ubicacion_cambiada"
    await auditar(tx, {
      userId: input.negocioId,
      userType: "negocio",
      accion: accionAuditoria,
      recurso: "negocio",
      recursoId: input.negocioId,
      // Nunca coordenadas: sólo tipo, distancia redondeada y acción.
      detalle: {
        teniaCalibracionPrevia: !!negocio.ubicacionCalibradaEn,
        tipo: clasificacion.tipo,
        distanciaMetros: clasificacion.distanciaMetros,
        coberturaAccion,
        alertas: clasificacion.alertas,
      },
      ip: input.ip,
    })

    if (clasificacion.alertas.length > 0) {
      await notifySuperadmins(tx, {
        tipo: "cobertura_ubicacion_alerta",
        titulo: "Cambio de ubicación de un negocio",
        cuerpo: `Un negocio registró un ${clasificacion.tipo === "correccion" ? "ajuste" : "cambio"} de ubicación de ${clasificacion.distanciaMetros} m (${clasificacion.alertas.join(", ")}).`,
        datos: { negocioId: input.negocioId, tipo: clasificacion.tipo, distanciaMetros: clasificacion.distanciaMetros, alertas: clasificacion.alertas },
      })
    }

    return {
      sinCambios: false,
      tipo: clasificacion.tipo,
      distanciaMetros: clasificacion.distanciaMetros,
      coberturaAccion,
      alertas: clasificacion.alertas,
      negocio: actualizado,
    }
  })
}

// --- Edición de la cobertura personalizada (dueño) ---------------------------
export async function guardarCoberturaNegocio(
  db: Db,
  input: { negocioId: string; accion: "personalizar" | "restablecer"; poligono?: unknown; version: string; ip?: string; ahora?: () => Date }
) {
  return db.$transaction(async (tx) => {
    const ahora = input.ahora ? input.ahora() : new Date()
    const negocio = await bloquearNegocio(tx, input.negocioId)
    if (input.version !== versionCobertura(negocio)) {
      throw new CoberturaServicioError(409, "CONFIGURACION_DESACTUALIZADA", "La cobertura cambió desde otra sesión. Recargá e intentá de nuevo.")
    }
    if (!tieneUbicacionConfirmada(negocio)) {
      throw new CoberturaServicioError(409, "SIN_UBICACION_CONFIRMADA", "Primero confirmá la ubicación del negocio.")
    }
    let nuevoPoligono: string | null = null
    if (input.accion === "personalizar") {
      const validacion = validarCoberturaPersonalizada(input.poligono, { lat: negocio.lat as number, lng: negocio.lng as number })
      if (!validacion.ok) {
        throw new CoberturaServicioError(400, "COBERTURA_INVALIDA", mensajeCoberturaInvalida(validacion.motivo), {
          motivo: validacion.motivo,
          indice: validacion.indice,
          distanciaMetros: validacion.distanciaMetros,
        })
      }
      nuevoPoligono = JSON.stringify(validacion.poligono)
    }
    if (nuevoPoligono === negocio.coberturaPoligono) {
      return { cambio: false, negocio }
    }
    const actualizado = await tx.negocio.update({
      where: { id: input.negocioId },
      data: { coberturaPoligono: nuevoPoligono, coberturaActualizadaEn: avanzarFechaVersion(ahora, negocio.coberturaActualizadaEn) },
      select: { id: true, lat: true, lng: true, ubicacionCalibradaEn: true, coberturaPoligono: true, coberturaActualizadaEn: true },
    })
    await auditar(tx, {
      userId: input.negocioId,
      userType: "negocio",
      accion: input.accion === "personalizar" ? "negocio.cobertura_personalizada" : "negocio.cobertura_restablecida",
      recurso: "negocio",
      recursoId: input.negocioId,
      detalle: { vertices: nuevoPoligono ? (JSON.parse(nuevoPoligono) as unknown[]).length : null },
      ip: input.ip,
    })
    return { cambio: true, negocio: actualizado }
  })
}

// --- Excepción de SuperAdmin (P2) --------------------------------------------
export async function concederExcepcionUbicacion(
  db: Db,
  input: { negocioId: string; superAdminId: string; motivo: unknown; ip?: string; ahora?: () => Date }
) {
  if (!motivoValido(input.motivo)) {
    throw new CoberturaServicioError(400, "MOTIVO_INVALIDO", "El motivo debe tener entre 10 y 500 caracteres.")
  }
  const motivo = (input.motivo as string).trim()
  return db.$transaction(async (tx) => {
    const ahora = input.ahora ? input.ahora() : new Date()
    await bloquearNegocio(tx, input.negocioId)
    const registro = await tx.cambioUbicacionNegocio.create({
      data: { negocioId: input.negocioId, fecha: ahora, tipo: "excepcion_superadmin", superAdminId: input.superAdminId, motivo },
      select: { id: true, fecha: true },
    })
    await auditar(tx, {
      userId: input.superAdminId,
      userType: "superadmin",
      accion: "negocio.ubicacion_excepcion_concedida",
      recurso: "negocio",
      recursoId: input.negocioId,
      detalle: { motivo, efecto: "un_cambio_adicional_en_la_ventana" },
      ip: input.ip,
    })
    await tx.notificacion.create({
      data: {
        userId: input.negocioId,
        userType: "negocio",
        tipo: "cobertura_excepcion",
        titulo: "Cambio de ubicación habilitado",
        cuerpo: "Soporte habilitó un cambio adicional de ubicación para tu negocio.",
        negocioId: input.negocioId,
      },
    })
    return registro
  })
}

// --- Cambio de modo (P3) -----------------------------------------------------
export async function historialModos(reader: Pick<Tx, "auditLog">): Promise<Array<{ fecha: Date; desde: ModoCobertura; hasta: ModoCobertura }>> {
  const filas = await reader.auditLog.findMany({
    where: { accion: ACCION_MODO_COBERTURA },
    orderBy: { fecha: "asc" },
    select: { fecha: true, detalle: true },
  })
  const historial: Array<{ fecha: Date; desde: ModoCobertura; hasta: ModoCobertura }> = []
  for (const fila of filas) {
    try {
      const d = JSON.parse(fila.detalle) as { desde?: unknown; hasta?: unknown }
      if (esModoCobertura(d.desde) && esModoCobertura(d.hasta)) historial.push({ fecha: fila.fecha, desde: d.desde, hasta: d.hasta })
    } catch {
      // Un detalle ilegible no se cuenta (nunca suma días de OBSERVE).
    }
  }
  return historial
}

export async function cambiarModoCobertura(
  db: Db,
  input: {
    superAdminId: string
    desde: unknown
    hasta: unknown
    motivo: unknown
    confirmaPrecondiciones?: unknown
    ip?: string
    ahora?: () => Date
  }
) {
  if (!esModoCobertura(input.desde) || !esModoCobertura(input.hasta)) {
    throw new CoberturaServicioError(400, "MODO_INVALIDO", "Modo inválido")
  }
  const desde = input.desde
  const hasta = input.hasta
  if (!transicionPermitida(desde, hasta)) {
    throw new CoberturaServicioError(400, "TRANSICION_NO_PERMITIDA", `No se puede pasar de ${desde} a ${hasta}.`)
  }
  if (!motivoValido(input.motivo)) {
    throw new CoberturaServicioError(400, "MOTIVO_INVALIDO", "El motivo debe tener entre 10 y 500 caracteres.")
  }
  if (hasta === "ENFORCE" && input.confirmaPrecondiciones !== true) {
    throw new CoberturaServicioError(400, "PRECONDICIONES_NO_CONFIRMADAS", "Confirmá las precondiciones operativas de ENFORCE.")
  }
  const motivo = (input.motivo as string).trim()
  return db.$transaction(async (tx) => {
    const ahora = input.ahora ? input.ahora() : new Date()
    const filas = await tx.$queryRaw<Array<{ id: string; coberturaModo: string; coberturaAdaptacionInicio: Date | null }>>`
      SELECT "id", "coberturaModo", "coberturaAdaptacionInicio" FROM "config_plataforma"
      WHERE "clave" = ${PLATFORM_CONFIG_KEY}
      FOR UPDATE
    `
    if (!filas[0]) throw new CoberturaServicioError(503, "CONFIG_NO_DISPONIBLE", "Configuración de plataforma no disponible")
    const actual = aConfig(filas[0])
    if (actual.modo !== desde) {
      throw new CoberturaServicioError(409, "MODO_DESACTUALIZADO", `El modo actual es ${actual.modo}. Recargá e intentá de nuevo.`, { modoActual: actual.modo })
    }
    let diasObserve: number | null = null
    if (hasta === "ENFORCE") {
      diasObserve = diasEfectivosObserve(await historialModos(tx), ahora)
      if (diasObserve < OBSERVE_DIAS_MINIMOS_ENFORCE) {
        throw new CoberturaServicioError(409, "OBSERVE_INSUFICIENTE", `ENFORCE requiere al menos ${OBSERVE_DIAS_MINIMOS_ENFORCE} días efectivos de OBSERVE.`, {
          diasObserve: Math.floor(diasObserve * 100) / 100,
        })
      }
    }
    const fijaInicio = hasta === "OBSERVE" && actual.adaptacionInicio == null
    const inicio = fijaInicio ? ahora : actual.adaptacionInicio
    await tx.configPlataforma.update({
      where: { clave: PLATFORM_CONFIG_KEY },
      data: { coberturaModo: hasta, ...(fijaInicio ? { coberturaAdaptacionInicio: ahora } : {}) },
    })
    // Fecha de auditoría = momento de la transición (base de los días efectivos).
    await tx.auditLog.create({
      data: {
        userId: input.superAdminId,
        userType: "superadmin",
        accion: ACCION_MODO_COBERTURA,
        recurso: "config_plataforma",
        recursoId: filas[0].id,
        detalle: JSON.stringify({ desde, hasta, motivo, fijaInicioAdaptacion: fijaInicio, diasObserve, origen: "superadmin" }),
        ip: input.ip ?? "",
        fecha: ahora,
      },
    })
    if (fijaInicio) {
      // P1: aviso a los negocios aprobados sin ubicación confirmada (sólo al
      // iniciar el plazo; sin cron de recordatorios). Notificación interna.
      const pendientes = await tx.negocio.findMany({
        where: { aprobado: true, ubicacionCalibradaEn: null },
        select: { id: true },
      })
      if (pendientes.length > 0) {
        await tx.notificacion.createMany({
          data: pendientes.map((n) => ({
            userId: n.id,
            userType: "negocio",
            tipo: "cobertura_adaptacion",
            titulo: "Confirmá la ubicación de tu negocio",
            cuerpo: "Tenés 14 días para confirmar la ubicación de tu negocio y seguir recibiendo pedidos online de retiro y delivery.",
            negocioId: n.id,
          })),
        })
      }
    }
    return { modo: hasta, adaptacionInicio: inicio, fijaInicioAdaptacion: fijaInicio, diasObserve }
  })
}

// --- Métrica de intentos (P3, §16) ------------------------------------------
export interface EvaluacionCoberturaInput {
  negocioId: string
  modo: "OBSERVE" | "ENFORCE"
  metodo: "retiro" | "domicilio"
  resultado: "permitido" | "habria_rechazado" | "rechazado" | "rechazado_historico" | "replay"
  motivo: string
  lectura: string
  precisionMetros: number | null
  distanciaBordeMetros: number | null
  negocioConfigurado: boolean
  pedidoId: string | null
  grupoIntento: string | null
}

// 1 de cada 200 inserciones purga hasta 1000 filas vencidas. La retención es
// APROXIMADA (≥ 180 días): sin tráfico no hay purga oportunista; el cleanup
// periódico existente (`/api/chat/cleanup`) también la ejecuta si está activo.
const PURGA_PROBABILIDAD = 1 / 200
const PURGA_LIMITE = 1000

export async function purgarEvaluacionesVencidas(db: Db, ahora: Date = new Date(), limite = PURGA_LIMITE): Promise<number> {
  const corte = new Date(ahora.getTime() - RETENCION_EVALUACIONES_DIAS * DIA_MS)
  return db.$executeRaw`
    DELETE FROM "evaluaciones_cobertura"
    WHERE "id" IN (SELECT "id" FROM "evaluaciones_cobertura" WHERE "fecha" < ${corte} ORDER BY "fecha" LIMIT ${limite})
  `
}

// Best-effort, FUERA de la transacción del pedido: nunca bloquea ni revierte.
export async function registrarEvaluacionCobertura(db: Db, data: EvaluacionCoberturaInput, aleatorio: () => number = Math.random): Promise<void> {
  try {
    await db.evaluacionCobertura.create({ data })
    if (aleatorio() < PURGA_PROBABILIDAD) await purgarEvaluacionesVencidas(db)
  } catch (error) {
    console.error("[Cobertura] No se pudo registrar la evaluación:", safeErrorForLog(error))
  }
}

// --- Resumen agregado para SuperAdmin ----------------------------------------
export async function resumenCobertura(db: Db, input: { dias: number; ahora?: Date }) {
  const ahora = input.ahora ?? new Date()
  const desde = new Date(ahora.getTime() - input.dias * DIA_MS)
  const [config, historial, porResultado, porMotivo, porLectura, porNegocio, negociosSinConfirmar] = await Promise.all([
    leerConfigCobertura(db),
    historialModos(db),
    db.evaluacionCobertura.groupBy({ by: ["modo", "resultado"], where: { fecha: { gte: desde } }, _count: { _all: true, pedidoId: true } }),
    db.evaluacionCobertura.groupBy({ by: ["resultado", "motivo"], where: { fecha: { gte: desde } }, _count: { _all: true } }),
    db.evaluacionCobertura.groupBy({ by: ["lectura"], where: { fecha: { gte: desde } }, _count: { _all: true } }),
    db.evaluacionCobertura.groupBy({ by: ["negocioId", "resultado"], where: { fecha: { gte: desde } }, _count: { _all: true } }),
    db.negocio.count({ where: { aprobado: true, suspendido: false, ubicacionCalibradaEn: null } }),
  ])
  const ids = [...new Set(porNegocio.map((f) => f.negocioId))]
  const nombres = ids.length
    ? await db.negocio.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } })
    : []
  const nombrePorId = new Map(nombres.map((n) => [n.id, n.nombre]))
  const contar = (resultado: EvaluacionCoberturaInput["resultado"]) => porResultado
    .filter((f) => f.resultado === resultado)
    .reduce((s, f) => s + f._count._all, 0)
  const creaciones = porResultado.filter((f) => f.resultado === "permitido" || f.resultado === "habria_rechazado")
  const creacionesObserve = creaciones.filter((f) => f.modo === "OBSERVE")
  const pedidosHabriaRechazadoObserve = creacionesObserve.find((f) => f.resultado === "habria_rechazado")?._count.pedidoId ?? 0
  const pedidosNuevosObserve = creacionesObserve.reduce((s, f) => s + f._count.pedidoId, 0)
  return {
    modo: config.modo,
    adaptacionInicio: config.adaptacionInicio?.toISOString() ?? null,
    diasObserveEfectivos: Math.floor(diasEfectivosObserve(historial, ahora) * 100) / 100,
    observeDiasMinimosEnforce: OBSERVE_DIAS_MINIMOS_ENFORCE,
    negociosAprobadosSinUbicacionConfirmada: negociosSinConfirmar,
    ventanaDias: input.dias,
    intentos: porResultado.reduce((s, f) => s + f._count._all, 0),
    pedidosEfectivos: creaciones.reduce((s, f) => s + f._count.pedidoId, 0),
    replays: contar("replay"),
    rechazosComerciales: contar("rechazado"),
    rechazosHistoricos: contar("rechazado_historico"),
    pedidosNuevosObserve,
    pedidosHabriaRechazadoObserve,
    // Indicador informativo (P3): nunca un umbral ni una activación automática.
    porcentajeHabriaRechazado: pedidosNuevosObserve > 0
      ? Math.round((pedidosHabriaRechazadoObserve / pedidosNuevosObserve) * 1000) / 10
      : null,
    porModoResultado: porResultado.map((f) => ({ modo: f.modo, resultado: f.resultado, cantidad: f._count._all })),
    porMotivo: porMotivo.map((f) => ({ resultado: f.resultado, motivo: f.motivo, cantidad: f._count._all })),
    porLectura: porLectura.map((f) => ({ lectura: f.lectura, cantidad: f._count._all })),
    porNegocio: porNegocio.flatMap((f) => {
      const negocio = nombrePorId.get(f.negocioId)
      return negocio === undefined ? [] : [{ negocioId: f.negocioId, negocio, resultado: f.resultado, cantidad: f._count._all }]
    }),
    historialModos: historial.map((h) => ({ fecha: h.fecha.toISOString(), desde: h.desde, hasta: h.hasta })),
  }
}

// --- Estado para el panel del dueño -----------------------------------------
export async function estadoCoberturaDueno(db: Db, negocioId: string, ahora: Date = new Date()) {
  const [config, negocio, ventana] = await Promise.all([
    leerConfigCobertura(db),
    db.negocio.findUnique({
      where: { id: negocioId },
      select: { lat: true, lng: true, ubicacionCalibradaEn: true, coberturaPoligono: true, coberturaActualizadaEn: true, createdAt: true, coberturaAltaEnEnforce: true },
    }),
    db.cambioUbicacionNegocio.findMany({
      where: { negocioId, fecha: { gt: inicioVentanaCambios(ahora) } },
      select: { tipo: true, distanciaMetros: true },
    }),
  ])
  if (!negocio) throw new CoberturaServicioError(404, "NEGOCIO_NO_ENCONTRADO", "Negocio no encontrado")
  const cobertura = resolverCobertura(negocio)
  const adaptacion = estadoAdaptacion({
    inicio: config.adaptacionInicio,
    negocioCreadoEn: negocio.createdAt,
    altaEnEnforce: negocio.coberturaAltaEnEnforce,
    ahora,
  })
  const excepciones = ventana.filter((r) => r.tipo === "excepcion_superadmin").length
  return {
    modo: config.modo,
    confirmada: tieneUbicacionConfirmada(negocio),
    ubicacion: tieneUbicacionConfirmada(negocio) ? { lat: negocio.lat, lng: negocio.lng } : null,
    tipo: cobertura.configurada ? cobertura.tipo : null,
    invalida: cobertura.configurada ? cobertura.invalida === true : false,
    poligono: cobertura.configurada ? cobertura.poligono : null,
    version: versionCobertura(negocio),
    parametros: {
      radioMetros: COBERTURA_RADIO_METROS,
      distanciaMaxMetros: COBERTURA_DISTANCIA_MAX_METROS,
      vertices: COBERTURA_VERTICES_AUTOMATICOS,
      precisionMaxMetros: COBERTURA_PRECISION_MAX_METROS,
    },
    adaptacion: { ...adaptacion, vence: adaptacion.vence?.toISOString() ?? null },
    cambios: {
      usados: ventana.filter((r) => r.tipo === "cambio").length,
      permitidos: CAMBIOS_UBICACION_MAX + excepciones,
      correccionesMetros: ventana.filter((r) => r.tipo === "correccion").reduce((s, r) => s + (r.distanciaMetros ?? 0), 0),
      correccionMaxMetros: CORRECCION_MAX_METROS,
      ventanaDias: VENTANA_CAMBIOS_DIAS,
    },
  }
}
