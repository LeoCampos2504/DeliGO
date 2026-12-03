import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getUserFromToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { auditLog } from "@/lib/audit"
import { validateOptionalImageUrl } from "@/lib/resource-url"
import { desactivarSalonSiPermitido } from "@/lib/negocio-salon"
import { mensajeBloqueoDesactivacionSalon } from "@/lib/negocio-salon-contract"
import { tieneAlMenosUnCanalDePedido, SIN_CANALES_PEDIDO_ERROR } from "@/lib/negocio-canales-pedido"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { getClientIp } from "@/lib/rate-limit"
import { calibrarUbicacionNegocio, CoberturaServicioError, leerAccionCobertura } from "@/lib/cobertura-servicio"
import {
  traeCamposDelivery,
  validarConfigDelivery,
  type ResultadoValidacionDelivery,
} from "@/lib/delivery-config-validation"

// Seguridad-6B: respuesta de config de negocio nunca debe quedar en caché
// (propia del navegador o de un proxy intermedio) — contiene datos privados
// del local (alias bancario, horarios, deuda vía otros campos, etc).
function noStoreJson<T>(data: T, init?: ResponseInit) {
  const response = NextResponse.json(data, init)
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

// Helper to parse JSON fields safely
function safeParseJSON(value: unknown, fallback: unknown = []) {
  if (!value) return fallback
  if (typeof value === "string") {
    try {
      return JSON.parse(value)
    } catch {
      return fallback
    }
  }
  return value
}

// T20-DK1: única fuente de verdad de "¿este cambio dejaría al negocio sin
// ningún canal para recibir pedidos?" — compara el estado actual en DB con
// los campos que efectivamente vienen en el body (los que no vienen
// conservan su valor actual). Reutilizada por PUT y PATCH para que ninguno
// de los dos pueda dejar salonActivo/ofreceDelivery/ofreceRetiro en false
// simultáneamente.
async function quedariaSinCanalesDePedido(
  negocioId: string,
  cambios: { salonActivo?: unknown; ofreceDelivery?: unknown; ofreceRetiro?: unknown }
): Promise<boolean> {
  const current = await db.negocio.findUnique({
    where: { id: negocioId },
    select: { salonActivo: true, ofreceDelivery: true, ofreceRetiro: true },
  })
  if (!current) return false // 404 se maneja en el resto del handler, no acá

  const next = {
    salonActivo: cambios.salonActivo !== undefined ? cambios.salonActivo === true : current.salonActivo,
    ofreceDelivery: cambios.ofreceDelivery !== undefined ? cambios.ofreceDelivery === true : current.ofreceDelivery,
    ofreceRetiro: cambios.ofreceRetiro !== undefined ? cambios.ofreceRetiro === true : current.ofreceRetiro,
  }
  return !tieneAlMenosUnCanalDePedido(next)
}

// T7-F18-A (F-T7-20): lee la configuración de delivery guardada sólo cuando el
// body trae algún campo de delivery, y la valida con
// `validarConfigDelivery` (sólo lectura). Reutilizada por PUT y PATCH.
async function validarCamposDeliveryDelBody(
  negocioId: string,
  body: Record<string, unknown>
): Promise<ResultadoValidacionDelivery> {
  if (!traeCamposDelivery(body)) return { ok: true }
  const guardada = await db.negocio.findUnique({
    where: { id: negocioId },
    select: {
      zonasDelivery: true,
      deliveryMode: true,
      precioDelivery: true,
      precioDeliveryDefault: true,
      zonaDeliveryActiva: true,
    },
  })
  return validarConfigDelivery(body, guardada)
}

// GET - Get negocio config
export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
    if (!token) {
      return noStoreJson({ error: "No autenticado" }, { status: 401 })
    }

    const user = await getUserFromToken(token)
    if (!user || user.type !== "negocio") {
      return noStoreJson({ error: "Acceso denegado" }, { status: 403 })
    }

    const negocioId = user.id

    const negocio = await db.negocio.findUnique({
      where: { id: negocioId },
      include: {
        secciones: {
          orderBy: { orden: "asc" },
          include: {
            productos: {
              include: {
                producto: {
                  select: { id: true, nombre: true, imagenUrl: true },
                },
              },
              orderBy: { orden: "asc" },
            },
          },
        },
      },
    })

    if (!negocio) {
      return noStoreJson({ error: "Negocio no encontrado" }, { status: 404 })
    }

    // Parse JSON fields
    const parsed = {
      ...negocio,
      categorias: safeParseJSON(negocio.categorias, []),
      agregadosCategorias: safeParseJSON(negocio.agregadosCategorias, []),
      ingredientesCategorias: safeParseJSON(negocio.ingredientesCategorias, []),
      seccionesCatalogo: safeParseJSON(negocio.seccionesCatalogo, []),
      horarios: safeParseJSON(negocio.horarios, {}),
      zonasDelivery: safeParseJSON(negocio.zonasDelivery, []),
      zonasSalon: safeParseJSON(negocio.zonasSalon, []),
      secciones: negocio.secciones.map((s) => ({
        ...s,
      })),
    }

    // Remove sensitive fields — este endpoint no tiene ningún motivo para
    // devolver los tokens compartidos legacy (Seguridad-5F): ningún consumidor
    // real los lee de esta respuesta (usan /api/negocio/access-tokens para eso).
    const { password: _, pushSubscription: __, tokenEmpleados: ___, tokenSalon: ____, ...safeData } = parsed

    return noStoreJson(safeData)
  } catch (error) {
    console.error("Error getting config:", safeErrorForLog(error))
    return noStoreJson(
      { error: "Error al obtener configuración" },
      { status: 500 }
    )
  }
}

// PUT - Update negocio config
export async function PUT(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
    if (!token) {
      return noStoreJson({ error: "No autenticado" }, { status: 401 })
    }

    const user = await getUserFromToken(token)
    if (!user || user.type !== "negocio") {
      return noStoreJson({ error: "Acceso denegado" }, { status: 403 })
    }

    const negocioId = user.id
    const body = await req.json()

    const {
      nombre,
      whatsapp,
      mensajeBienvenida,
      colorPrincipal,
      ofreceDelivery,
      seguimientoDeliveryActivo,
      aceptaTransferencia,
      aliasBancario,
      toleranciaCancelacion,
      tiempoEntrega,
      horarios,
      zonasDelivery,
      categorias,
      agregadosCategorias,
      ingredientesCategorias,
      instagram,
      facebook,
      logoUrl,
      bannerUrl,
    } = body

    // Validate whatsapp format (digits, spaces, dashes, plus, optional)
    if (whatsapp !== undefined && whatsapp && !/^[\d\s\-+()]+$/.test(whatsapp)) {
      return noStoreJson(
        { error: "Formato de WhatsApp inválido" },
        { status: 400 }
      )
    }

    // Validate color hex format
    if (colorPrincipal !== undefined && colorPrincipal && !/^#[0-9a-fA-F]{6}$/.test(colorPrincipal)) {
      return noStoreJson(
        { error: "Formato de color inválido (debe ser #RRGGBB)" },
        { status: 400 }
      )
    }

    // T20-DK1: booleano real, nunca coercionar "true"/"false" (string).
    if (body.ofreceRetiro !== undefined && typeof body.ofreceRetiro !== "boolean") {
      return noStoreJson({ error: "ofreceRetiro debe ser true o false" }, { status: 400 })
    }

    // T7-F18-A (F-T7-20): validación de servidor de zonas, modo, precios y
    // zonaDeliveryActiva ANTES de cualquier escritura — si algo es inválido no
    // se guarda ningún campo. Los valores idénticos a los ya guardados se
    // aceptan siempre (compatibilidad con configuraciones históricas).
    const validacionDelivery = await validarCamposDeliveryDelBody(negocioId, body)
    if (!validacionDelivery.ok) {
      return noStoreJson({ error: validacionDelivery.error }, { status: 400 })
    }

    if (body.ofreceDelivery !== undefined || body.ofreceRetiro !== undefined) {
      const sinCanales = await quedariaSinCanalesDePedido(negocioId, {
        ofreceDelivery: body.ofreceDelivery,
        ofreceRetiro: body.ofreceRetiro,
      })
      if (sinCanales) {
        return noStoreJson({ error: SIN_CANALES_PEDIDO_ERROR }, { status: 400 })
      }
    }

    // Build update data
    const updateData: Record<string, unknown> = {}

    if (nombre !== undefined) {
      const trimmed = nombre.trim()
      const existing = await db.negocio.findUnique({ where: { nombre: trimmed } })
      if (existing && existing.id !== negocioId) {
        return noStoreJson(
          { error: "Ya existe un local con ese nombre" },
          { status: 409 }
        )
      }
      updateData.nombre = trimmed
    }
    if (whatsapp !== undefined) updateData.whatsapp = whatsapp
    if (mensajeBienvenida !== undefined) updateData.mensajeBienvenida = mensajeBienvenida
    if (colorPrincipal !== undefined) updateData.colorPrincipal = colorPrincipal
    if (ofreceDelivery !== undefined) updateData.ofreceDelivery = ofreceDelivery
    if (body.ofreceRetiro !== undefined) updateData.ofreceRetiro = body.ofreceRetiro
    if (seguimientoDeliveryActivo !== undefined) updateData.seguimientoDeliveryActivo = seguimientoDeliveryActivo
    if (aceptaTransferencia !== undefined) updateData.aceptaTransferencia = aceptaTransferencia
    if (aliasBancario !== undefined) updateData.aliasBancario = aliasBancario
    if (toleranciaCancelacion !== undefined) updateData.toleranciaCancelacion = toleranciaCancelacion
    if (tiempoEntrega !== undefined) updateData.tiempoEntrega = tiempoEntrega
    if (horarios !== undefined) updateData.horarios = JSON.stringify(horarios)
    if (zonasDelivery !== undefined) updateData.zonasDelivery = JSON.stringify(zonasDelivery)
    if (body.deliveryMode !== undefined) updateData.deliveryMode = body.deliveryMode
    if (body.precioDelivery !== undefined) updateData.precioDelivery = body.precioDelivery
    if (body.precioDeliveryDefault !== undefined) updateData.precioDeliveryDefault = body.precioDeliveryDefault
    if (body.zonaDeliveryActiva !== undefined) updateData.zonaDeliveryActiva = body.zonaDeliveryActiva
    if (categorias !== undefined) updateData.categorias = JSON.stringify(categorias)
    if (agregadosCategorias !== undefined) updateData.agregadosCategorias = JSON.stringify(agregadosCategorias)
    if (ingredientesCategorias !== undefined) updateData.ingredientesCategorias = JSON.stringify(ingredientesCategorias)
    if (instagram !== undefined) updateData.instagram = instagram
    if (facebook !== undefined) updateData.facebook = facebook
    if (logoUrl !== undefined) {
      const validLogoUrl = validateOptionalImageUrl(logoUrl)
      if (!validLogoUrl.ok) return noStoreJson({ error: validLogoUrl.error }, { status: 400 })
      updateData.logoUrl = validLogoUrl.value
    }
    if (bannerUrl !== undefined) {
      const validBannerUrl = validateOptionalImageUrl(bannerUrl)
      if (!validBannerUrl.ok) return noStoreJson({ error: validBannerUrl.error }, { status: 400 })
      updateData.bannerUrl = validBannerUrl.value
    }

    const updated = await db.negocio.update({
      where: { id: negocioId },
      data: updateData,
    })

    // Parse JSON fields for response
    const parsed = {
      ...updated,
      categorias: safeParseJSON(updated.categorias, []),
      agregadosCategorias: safeParseJSON(updated.agregadosCategorias, []),
      ingredientesCategorias: safeParseJSON(updated.ingredientesCategorias, []),
      seccionesCatalogo: safeParseJSON(updated.seccionesCatalogo, []),
      horarios: safeParseJSON(updated.horarios, {}),
      zonasDelivery: safeParseJSON(updated.zonasDelivery, []),
      zonasSalon: safeParseJSON(updated.zonasSalon, []),
    }

    // Remove sensitive fields — este endpoint no tiene ningún motivo para
    // devolver los tokens compartidos legacy (Seguridad-5F): ningún consumidor
    // real los lee de esta respuesta (usan /api/negocio/access-tokens para eso).
    const { password: _, pushSubscription: __, tokenEmpleados: ___, tokenSalon: ____, ...safeData } = parsed

    return noStoreJson(safeData)
  } catch (error) {
    console.error("Error updating config:", safeErrorForLog(error))
    return noStoreJson(
      { error: "Error al actualizar configuración" },
      { status: 500 }
    )
  }
}

// PATCH - Partial update of negocio config (for image uploads etc)
export async function PATCH(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
    if (!token) {
      return noStoreJson({ error: "No autenticado" }, { status: 401 })
    }

    const user = await getUserFromToken(token)
    if (!user || user.type !== "negocio") {
      return noStoreJson({ error: "Acceso denegado" }, { status: 403 })
    }

    const negocioId = user.id
    const body = await req.json()

    // T20-DK1: booleano real, nunca coercionar "true"/"false" (string).
    if (body.ofreceRetiro !== undefined && typeof body.ofreceRetiro !== "boolean") {
      return noStoreJson({ error: "ofreceRetiro debe ser true o false" }, { status: 400 })
    }

    // T7-F18-A (F-T7-20): validación de servidor de zonas, modo, precios y
    // zonaDeliveryActiva ANTES de cualquier escritura — si algo es inválido no
    // se guarda ningún campo. Los valores idénticos a los ya guardados se
    // aceptan siempre (compatibilidad con configuraciones históricas).
    const validacionDelivery = await validarCamposDeliveryDelBody(negocioId, body)
    if (!validacionDelivery.ok) {
      return noStoreJson({ error: validacionDelivery.error }, { status: 400 })
    }

    // T20-DK1: ningún cambio de canal (Salón/Delivery/Retiro) puede dejar al
    // negocio sin ninguno de los tres habilitado — chequeo temprano, antes de
    // cualquier escritura (incluida la desactivación de Salón más abajo).
    if (body.salonActivo !== undefined || body.ofreceDelivery !== undefined || body.ofreceRetiro !== undefined) {
      const sinCanales = await quedariaSinCanalesDePedido(negocioId, {
        salonActivo: body.salonActivo,
        ofreceDelivery: body.ofreceDelivery,
        ofreceRetiro: body.ofreceRetiro,
      })
      if (sinCanales) {
        return noStoreJson({ error: SIN_CANALES_PEDIDO_ERROR }, { status: 400 })
      }
    }

    // P0-B: calibración explícita de la ubicación del negocio — rama aislada,
    // separada por completo del guardado genérico de campos de abajo. Es la
    // ÚNICA vía de este endpoint que escribe "lat"/"lng"/"ubicacionCalibradaEn";
    // el guardado genérico de PATCH no tiene (y esta etapa no le agrega) un
    // caso para lat/lng, así que nunca puede pisar una calibración como
    // efecto secundario de guardar otra sección. Nunca acepta radio,
    // precisión ni ninguna otra configuración de geocerca desde el cliente —
    // esos conceptos no existen todavía (quedan para una etapa posterior).
    if (body.calibrarUbicacion === true) {
      const latValue = Number(body.lat)
      const lngValue = Number(body.lng)

      if (!Number.isFinite(latValue) || latValue < -90 || latValue > 90) {
        return noStoreJson({ error: "Latitud inválida" }, { status: 400 })
      }
      if (!Number.isFinite(lngValue) || lngValue < -180 || lngValue > 180) {
        return noStoreJson({ error: "Longitud inválida" }, { status: 400 })
      }

      // T7-F18-B/C/D (P2): calibración transaccional — FOR UPDATE sobre la
      // fila del negocio, clasificación (inicial / corrección ≤ 500 m
      // acumulados / cambio ordinario, 3 por ventana de 30 días), cobertura
      // personalizada resuelta en la MISMA transacción (conservar si sigue
      // válida; si no, 409 salvo restablecer/personalizar explícito), registro
      // estructurado, auditoría transaccional sin coordenadas y alertas a
      // SuperAdmin. Una re-confirmación < 1 m no escribe nada.
      const accionCobertura = leerAccionCobertura(body.cobertura)
      if (accionCobertura === "invalida") {
        return noStoreJson({ error: "cobertura.accion debe ser conservar, restablecer o personalizar" }, { status: 400 })
      }
      // Las sesiones abiertas con el cliente anterior todavía pueden omitir
      // la versión. El cliente actual envía la que vio al iniciar la edición.
      if (body.version !== undefined && body.version !== null && (typeof body.version !== "string" || body.version.length > 100)) {
        return noStoreJson({ error: "Versión inválida" }, { status: 400 })
      }
      let calibracion
      try {
        calibracion = await calibrarUbicacionNegocio(db, {
          negocioId,
          lat: latValue,
          lng: lngValue,
          version: typeof body.version === "string" ? body.version : null,
          cobertura: accionCobertura,
          ip: getClientIp(req),
        })
      } catch (calibracionError) {
        if (calibracionError instanceof CoberturaServicioError) {
          return noStoreJson(
            { error: calibracionError.message, code: calibracionError.code, ...calibracionError.extra },
            { status: calibracionError.status }
          )
        }
        throw calibracionError
      }

      const calibrado = await db.negocio.findUnique({ where: { id: negocioId } })
      if (!calibrado) {
        return noStoreJson({ error: "Negocio no encontrado" }, { status: 404 })
      }

      const parsedCalibrado = {
        ...calibrado,
        categorias: safeParseJSON(calibrado.categorias, []),
        agregadosCategorias: safeParseJSON(calibrado.agregadosCategorias, []),
        ingredientesCategorias: safeParseJSON(calibrado.ingredientesCategorias, []),
        seccionesCatalogo: safeParseJSON(calibrado.seccionesCatalogo, []),
        horarios: safeParseJSON(calibrado.horarios, {}),
        zonasDelivery: safeParseJSON(calibrado.zonasDelivery, []),
        zonasSalon: safeParseJSON(calibrado.zonasSalon, []),
      }
      const { password: _cp, pushSubscription: _cpu, tokenEmpleados: _cte, tokenSalon: _cts, ...safeCalibrado } =
        parsedCalibrado

      return noStoreJson({
        ...safeCalibrado,
        calibracion: {
          sinCambios: calibracion.sinCambios,
          tipo: calibracion.tipo,
          distanciaMetros: calibracion.distanciaMetros,
          coberturaAccion: calibracion.coberturaAccion,
          alertas: calibracion.alertas,
        },
      })
    }

    // Tarea 20 (Dark Kitchen): apagar Salón (true -> false) es la ÚNICA
    // transición que puede quedar bloqueada — rama aislada, igual que
    // `calibrarUbicacion` arriba, para que nunca se mezcle con el guardado
    // genérico del resto del body ni se aplique parcialmente. Reactivar
    // (`salonActivo: true`) nunca tiene reglas de bloqueo (sección 12 de la
    // tarea) y sigue el camino genérico de abajo sin cambios. Si el body
    // trae además otros campos junto a `salonActivo: false`, se resuelve
    // primero la desactivación (todo o nada) y luego, si no fue bloqueada,
    // el resto de los campos se aplica normalmente más abajo.
    if (body.salonActivo === false) {
      const resultado = await desactivarSalonSiPermitido(negocioId)
      if (!resultado.ok) {
        return noStoreJson(
          { error: mensajeBloqueoDesactivacionSalon(resultado.code), code: resultado.code },
          { status: 409 }
        )
      }
      await auditLog({
        userId: negocioId,
        userType: "negocio",
        accion: "negocio.salon_desactivado",
        recurso: "negocio",
        recursoId: negocioId,
        detalle: {},
      })
    }

    const updateData: Record<string, unknown> = {}

    // Support all updatable fields in PATCH
    if (body.nombre !== undefined) {
      const trimmed = body.nombre.trim()
      const existing = await db.negocio.findUnique({ where: { nombre: trimmed } })
      if (existing && existing.id !== negocioId) {
        return noStoreJson(
          { error: "Ya existe un local con ese nombre" },
          { status: 409 }
        )
      }
      updateData.nombre = trimmed
    }
    if (body.whatsapp !== undefined) updateData.whatsapp = body.whatsapp
    if (body.mensajeBienvenida !== undefined) updateData.mensajeBienvenida = body.mensajeBienvenida
    if (body.colorPrincipal !== undefined) updateData.colorPrincipal = body.colorPrincipal
    if (body.ofreceDelivery !== undefined) updateData.ofreceDelivery = body.ofreceDelivery
    if (body.ofreceRetiro !== undefined) updateData.ofreceRetiro = body.ofreceRetiro
    if (body.seguimientoDeliveryActivo !== undefined) updateData.seguimientoDeliveryActivo = body.seguimientoDeliveryActivo
    if (body.aceptaTransferencia !== undefined) updateData.aceptaTransferencia = body.aceptaTransferencia
    if (body.aliasBancario !== undefined) updateData.aliasBancario = body.aliasBancario
    if (body.toleranciaCancelacion !== undefined) updateData.toleranciaCancelacion = body.toleranciaCancelacion
    if (body.tiempoEntrega !== undefined) updateData.tiempoEntrega = body.tiempoEntrega
    if (body.horarios !== undefined) updateData.horarios = JSON.stringify(body.horarios)
    if (body.zonasDelivery !== undefined) updateData.zonasDelivery = JSON.stringify(body.zonasDelivery)
    if (body.deliveryMode !== undefined) updateData.deliveryMode = body.deliveryMode
    if (body.precioDelivery !== undefined) updateData.precioDelivery = body.precioDelivery
    if (body.precioDeliveryDefault !== undefined) updateData.precioDeliveryDefault = body.precioDeliveryDefault
    if (body.zonaDeliveryActiva !== undefined) updateData.zonaDeliveryActiva = body.zonaDeliveryActiva
    if (body.categorias !== undefined) updateData.categorias = JSON.stringify(body.categorias)
    if (body.agregadosCategorias !== undefined) updateData.agregadosCategorias = JSON.stringify(body.agregadosCategorias)
    if (body.ingredientesCategorias !== undefined) updateData.ingredientesCategorias = JSON.stringify(body.ingredientesCategorias)
    if (body.instagram !== undefined) updateData.instagram = body.instagram
    if (body.facebook !== undefined) updateData.facebook = body.facebook
    if (body.logoUrl !== undefined) {
      const validLogoUrl = validateOptionalImageUrl(body.logoUrl)
      if (!validLogoUrl.ok) return noStoreJson({ error: validLogoUrl.error }, { status: 400 })
      updateData.logoUrl = validLogoUrl.value
    }
    if (body.bannerUrl !== undefined) {
      const validBannerUrl = validateOptionalImageUrl(body.bannerUrl)
      if (!validBannerUrl.ok) return noStoreJson({ error: validBannerUrl.error }, { status: 400 })
      updateData.bannerUrl = validBannerUrl.value
    }
    if (body.repartidorCodigo !== undefined) {
      // If the code is being changed, invalidate all existing repartidor associations
      // that used the old code so they can no longer access this negocio's orders
      const currentNegocio = await db.negocio.findUnique({
        where: { id: negocioId },
        select: { repartidorCodigo: true },
      })
      const oldCode = currentNegocio?.repartidorCodigo
      if (oldCode && oldCode !== body.repartidorCodigo) {
        // Delete all repartidor associations for this negocio
        // They will need to re-associate with the new code
        await db.repartidorNegocio.deleteMany({
          where: { negocioId },
        })
      }
      updateData.repartidorCodigo = body.repartidorCodigo
    }
    if (body.salonActivo !== undefined) updateData.salonActivo = body.salonActivo
    if (body.empleadosActivos !== undefined) updateData.empleadosActivos = body.empleadosActivos
    if (body.zonasSalon !== undefined) updateData.zonasSalon = JSON.stringify(body.zonasSalon)
    if (body.panelMode !== undefined) updateData.panelMode = body.panelMode
    if (body.mostrarVentas !== undefined) updateData.mostrarVentas = body.mostrarVentas
    if (body.horarioMode !== undefined) updateData.horarioMode = body.horarioMode
    if (body.abiertoManual !== undefined) updateData.abiertoManual = body.abiertoManual
    if (body.deliveryMode !== undefined) updateData.deliveryMode = body.deliveryMode
    if (body.precioDelivery !== undefined) updateData.precioDelivery = body.precioDelivery
    if (body.precioDeliveryDefault !== undefined) updateData.precioDeliveryDefault = body.precioDeliveryDefault
    if (body.zonaDeliveryActiva !== undefined) updateData.zonaDeliveryActiva = body.zonaDeliveryActiva

    // Auto-generate repartidorCodigo when delivery is enabled and no code exists
    if (body.ofreceDelivery === true) {
      const current = await db.negocio.findUnique({
        where: { id: negocioId },
        select: { repartidorCodigo: true },
      })
      if (!current?.repartidorCodigo && !body.repartidorCodigo) {
        updateData.repartidorCodigo = `NF-${Math.random().toString(36).substring(2, 8).toUpperCase()}`
      }
    }

    // When delivery is disabled, remove all repartidor associations
    if (body.ofreceDelivery === false) {
      await db.repartidorNegocio.deleteMany({
        where: { negocioId },
      })
    }

    const updated = await db.negocio.update({
      where: { id: negocioId },
      data: updateData,
    })

    // Audit log
    // GLOBAL-LOGS-PII-1: nunca persistir el body crudo — puede incluir
    // `repartidorCodigo` (código operativo de acceso) u otros valores que no
    // deben quedar en un registro de auditoría de largo plazo. Sólo se
    // guarda QUÉ campos cambiaron, nunca los valores.
    await auditLog({ userId: negocioId, userType: "negocio", accion: "negocio.config_cambiada", recurso: "negocio", recursoId: negocioId, detalle: { camposActualizados: Object.keys(updateData) } })

    // Parse JSON fields for response
    const parsed = {
      ...updated,
      categorias: safeParseJSON(updated.categorias, []),
      agregadosCategorias: safeParseJSON(updated.agregadosCategorias, []),
      ingredientesCategorias: safeParseJSON(updated.ingredientesCategorias, []),
      seccionesCatalogo: safeParseJSON(updated.seccionesCatalogo, []),
      horarios: safeParseJSON(updated.horarios, {}),
      zonasDelivery: safeParseJSON(updated.zonasDelivery, []),
      zonasSalon: safeParseJSON(updated.zonasSalon, []),
    }

    // Remove sensitive fields — este endpoint no tiene ningún motivo para
    // devolver los tokens compartidos legacy (Seguridad-5F): ningún consumidor
    // real los lee de esta respuesta (usan /api/negocio/access-tokens para eso).
    const { password: _, pushSubscription: __, tokenEmpleados: ___, tokenSalon: ____, ...safeData } = parsed

    return noStoreJson(safeData)
  } catch (error) {
    console.error("Error patching config:", safeErrorForLog(error))
    return noStoreJson(
      { error: "Error al actualizar configuración" },
      { status: 500 }
    )
  }
}
