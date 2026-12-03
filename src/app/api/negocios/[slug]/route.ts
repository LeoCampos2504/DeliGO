import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getPlatformServiceFee } from "@/lib/platform-settings"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { getBusinessHoursState } from "@/lib/business-hours"
import { estadoPublicoCobertura } from "@/lib/cobertura-comercial"
import { leerConfigCobertura } from "@/lib/cobertura-servicio"
import { normalizeOwnSectionOptions, type OwnSectionOption } from "@/lib/product-own-sections"
import {
  isGenericBusinessStockScope,
  leerReservasActivasPorClave,
  resolvePublicProductAvailability,
  type PublicStockAvailability,
} from "@/lib/stock-lifecycle"

const productPublicSelect = {
  id: true,
  nombre: true,
  precio: true,
  categoria: true,
  imagenUrl: true,
  imagenesExtra: true,
  stock: true,
  // P2-T56-R3A-I4: server-only — se usan para calcular `stockDisponible`
  // (negocio genérico); nunca se devuelven tal cual al cliente.
  controlStock: true,
  stockCantidad: true,
  descuentoActivo: true,
  tipoDescuento: true,
  valorDescuento: true,
  descripcion: true,
  secciones: true,
  recomendados: true,
  opcionesCompartidasIds: true,
  talles: true,
  colores: true,
  material: true,
  genero: true,
  agregados: {
    select: {
      agregado: {
        select: {
          id: true,
          nombre: true,
          precio: true,
          categoria: true,
          imagenUrl: true,
        },
      },
    },
  },
  ingredientes: {
    select: {
      ingrediente: {
        select: {
          id: true,
          nombre: true,
          categoria: true,
          imagenUrl: true,
        },
      },
    },
  },
  // P2-T56-R2C-F2: se traen TODAS (activas e inactivas) — nunca filtradas
  // por `where` acá — porque `tieneVariantes` (ver buildPublicProduct) debe
  // reflejar si el producto fue configurado alguna vez con variantes,
  // incluso si hoy no queda ninguna activa (nunca debe caer de vuelta al
  // precio/stock "dormido" del Producto base en ese caso). Solo las
  // variantes activas se exponen después en el array `variantes`.
  variantes: {
    select: {
      id: true,
      nombre: true,
      precio: true,
      activo: true,
      controlStock: true,
      stockCantidad: true,
    },
  },
} as const

type ProductRecord = {
  id: string
  nombre: string
  precio: number
  categoria: string
  imagenUrl: string | null
  imagenesExtra: unknown
  stock: boolean
  controlStock: boolean
  stockCantidad: number
  descuentoActivo: boolean
  tipoDescuento: string
  valorDescuento: number
  descripcion: string | null
  secciones: unknown
  recomendados: unknown
  opcionesCompartidasIds: unknown
  talles: unknown
  colores: unknown
  material: string
  genero: string
  agregados: Array<{
    agregado: {
      id: string
      nombre: string
      precio: number
      categoria: string
      imagenUrl: string | null
    }
  }>
  ingredientes: Array<{
    ingrediente: {
      id: string
      nombre: string
      categoria: string
      imagenUrl: string | null
    }
  }>
  variantes: Array<{
    id: string
    nombre: string
    precio: number
    activo: boolean
    controlStock: boolean
    stockCantidad: number
  }>
}

type ProductSection = {
  nombre: string
  opciones: OwnSectionOption[]
  obligatorio: boolean
  maximo: number
}

type SharedOption = {
  nombre: string
  precio: number
}

// Helper to normalize opcionesCompartidasIds (old: string[], new: {id, obligatorio, maximo}[])
function normalizeOpcionesCompartidasIds(raw: unknown): Array<{ id: string; obligatorio: boolean; maximo: number }> {
  const parsed = safeParseJSON(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed
    .map((item: unknown) => {
      if (typeof item === "string") return { id: item, obligatorio: false, maximo: 0 }
      if (typeof item !== "object" || item === null) return null
      const obj = item as Record<string, unknown>
      const id = typeof obj.id === "string" ? obj.id : ""
      if (!id) return null
      return {
        id,
        obligatorio: typeof obj.obligatorio === "boolean" ? obj.obligatorio : false,
        maximo: typeof obj.maximo === "number" ? obj.maximo : 0,
      }
    })
    .filter((item): item is { id: string; obligatorio: boolean; maximo: number } => item !== null)
}

// Helper to parse JSON fields safely
function safeParseJSON(value: unknown, fallback: unknown = []) {
  if (!value) return fallback
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed) || (typeof parsed === "object" && parsed !== null)) {
        return parsed
      }
      return fallback
    } catch {
      return fallback
    }
  }
  if (Array.isArray(value) || (typeof value === "object" && value !== null)) {
    return value
  }
  return fallback
}

function normalizeStringArray(raw: unknown): string[] {
  const parsed = safeParseJSON(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed.filter((item): item is string => typeof item === "string")
}

function normalizeProductSections(raw: unknown): ProductSection[] {
  const parsed = safeParseJSON(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed
    .map((item: unknown) => {
      if (typeof item !== "object" || item === null) return null
      const section = item as Record<string, unknown>
      return {
        nombre: typeof section.nombre === "string" ? section.nombre : "",
        // OWN-PRODUCT-OPTION-PRICES-R1: legacy string[] options AND the
        // new {nombre, precio}[] shape both normalize correctly here —
        // this used to filter out anything that wasn't a plain string,
        // which would have silently dropped every priced option.
        opciones: normalizeOwnSectionOptions(section.opciones),
        obligatorio: typeof section.obligatorio === "boolean" ? section.obligatorio : false,
        maximo: typeof section.maximo === "number" ? section.maximo : 0,
      }
    })
    .filter((section): section is ProductSection => section !== null)
}

function normalizeSharedOptions(raw: unknown): SharedOption[] {
  const parsed = safeParseJSON(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed
    .map((item: unknown) => {
      if (typeof item === "string") return { nombre: item, precio: 0 }
      if (typeof item !== "object" || item === null) return null
      const option = item as Record<string, unknown>
      const nombre = typeof option.nombre === "string" ? option.nombre : ""
      if (!nombre) return null
      return {
        nombre,
        precio: typeof option.precio === "number" ? option.precio : 0,
      }
    })
    .filter((option): option is SharedOption => option !== null)
}

/**
 * @param availability P2-T56-R3A-I4: disponibilidad pública del producto
 *   (negocio genérico). `null` = rubro fuera del alcance de R3A → sin cambios
 *   de visibilidad y `stockDisponible: null` (sin límite informado).
 */
function buildPublicProduct(product: ProductRecord, availability: PublicStockAvailability | null) {
  const variantAvailability = new Map(
    (availability?.variantesVisibles ?? []).map((v) => [v.id, v.stockDisponible])
  )
  const precioPromo =
    product.descuentoActivo && product.valorDescuento > 0
      ? product.tipoDescuento === "porcentaje"
        ? Math.round(product.precio * (1 - product.valorDescuento / 100) * 100) / 100
        : Math.round((product.precio - product.valorDescuento) * 100) / 100
      : null

  const descuentoLabel =
    product.descuentoActivo && product.valorDescuento > 0
      ? product.tipoDescuento === "porcentaje"
        ? `${product.valorDescuento}% OFF`
        : `$${product.valorDescuento} OFF`
      : null

  return {
    id: product.id,
    nombre: product.nombre,
    precio: product.precio,
    categoria: product.categoria,
    imagenUrl: product.imagenUrl,
    imagenesExtra: normalizeStringArray(product.imagenesExtra),
    stock: product.stock,
    descuentoActivo: product.descuentoActivo,
    tipoDescuento: product.tipoDescuento,
    valorDescuento: product.valorDescuento,
    descripcion: product.descripcion,
    secciones: normalizeProductSections(product.secciones),
    recomendados: normalizeStringArray(product.recomendados),
    talles: normalizeStringArray(product.talles),
    colores: normalizeStringArray(product.colores),
    material: product.material,
    genero: product.genero,
    opcionesCompartidasIds: normalizeOpcionesCompartidasIds(product.opcionesCompartidasIds),
    agregados: product.agregados.map((item) => ({
      id: item.agregado.id,
      nombre: item.agregado.nombre,
      precio: item.agregado.precio,
      categoria: item.agregado.categoria,
      imagenUrl: item.agregado.imagenUrl,
    })),
    ingredientes: product.ingredientes.map((item) => ({
      id: item.ingrediente.id,
      nombre: item.ingrediente.nombre,
      categoria: item.ingrediente.categoria,
      imagenUrl: item.ingrediente.imagenUrl,
    })),
    precioPromo,
    descuentoLabel,
    // P2-T56-R2C-F2: `tieneVariantes` refleja si el producto fue configurado
    // con variantes alguna vez (activas o no) — solo las activas viajan en
    // `variantes`. No se exponen costo/sku/codigoBarras/auditoria de cada
    // variante, ni las inactivas (ver comentario en productPublicSelect).
    tieneVariantes: product.variantes.length > 0,
    // P2-T56-R3A-I4: disponible público (físico − reservas ACTIVA), null =
    // sin límite. En negocio genérico las variantes agotadas no viajan.
    stockDisponible: availability ? availability.stockDisponible : null,
    variantes: product.variantes
      .filter((v) => v.activo && (!availability || variantAvailability.has(v.id)))
      .map((v) => ({
        id: v.id,
        nombre: v.nombre,
        precio: v.precio,
        controlStock: v.controlStock,
        stockCantidad: v.stockCantidad,
        stockDisponible: availability ? (variantAvailability.get(v.id) ?? null) : null,
      })),
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params

    const negocio = await db.negocio.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        nombre: true,
        rubro: true,
        aprobado: true,
        suspendido: true,
        colorPrincipal: true,
        mensajeBienvenida: true,
        categorias: true,
        horarios: true,
        timezone: true,
        horarioMode: true,
        abiertoManual: true,
        whatsapp: true,
        instagram: true,
        facebook: true,
        logoUrl: true,
        bannerUrl: true,
        ofreceDelivery: true,
        // T20-DK1: server-only — nunca se devuelve directamente al cliente.
        // Solo se usa para calcular el booleano sanitizado retiroHabilitado.
        ofreceRetiro: true,
        precioDelivery: true,
        deliveryMode: true,
        tiempoEntrega: true,
        lat: true,
        lng: true,
        // P0-C.1: server-only — nunca se devuelven directamente al cliente.
        // Solo se usan para calcular el booleano sanitizado mesaGeofenceReady.
        salonActivo: true,
        ubicacionCalibradaEn: true,
        // T7-F18-B/C/D: server-only — sólo para el estado público de cobertura.
        createdAt: true,
        coberturaAltaEnEnforce: true,
        mostrarVentas: true,
        aceptaTransferencia: true,
        aliasBancario: true,
        puntuacionPromedio: true,
        totalResenas: true,
        productos: {
          where: { eliminado: false },
          orderBy: { orden: "asc" },
          select: productPublicSelect,
        },
        opcionesCompartidas: {
          select: {
            id: true,
            nombre: true,
            opciones: true,
            obligatorio: true,
            maximo: true,
          },
        },
        secciones: {
          orderBy: { orden: "asc" },
          select: {
            id: true,
            nombre: true,
            orientacion: true,
            orden: true,
            color: true,
            productos: {
              where: { producto: { eliminado: false } },
              orderBy: { orden: "asc" },
              select: {
                producto: {
                  select: productPublicSelect,
                },
              },
            },
          },
        },
        resenas: {
          where: { estadoModeracion: "PUBLICADA" },
          orderBy: { fecha: "desc" },
          take: 20,
          select: {
            id: true,
            clienteNombre: true,
            puntuacion: true,
            rapidez: true,
            calidad: true,
            precio: true,
            comentario: true,
            respuestaNegocio: true,
            fechaRespuesta: true,
            fecha: true,
          },
        },
        _count: {
          select: {
            pedidos: {
              where: { estado: "entregado" },
            },
          },
        },
      },
    })

    if (!negocio) {
      return NextResponse.json(
        { error: "Negocio no encontrado" },
        { status: 404 }
      )
    }

    if (!negocio.aprobado || negocio.suspendido) {
      return NextResponse.json(
        { error: "Negocio no disponible" },
        { status: 404 }
      )
    }

    // Public display only; POST /api/pedidos remains the financial authority.
    const tarifaServicio = await getPlatformServiceFee(db)

    // T7-F18-B/C/D: sólo booleanos (nunca polígono, fechas ni coordenadas
    // extra). Orienta la UI; la autoridad es la compuerta de POST /api/pedidos.
    // Acceso directo: un negocio oculto del listado en ENFORCE sigue visible
    // por su enlace, con los pedidos online suspendidos (P1).
    const configCobertura = await leerConfigCobertura(db)
    const cobertura = estadoPublicoCobertura({
      modo: configCobertura.modo,
      adaptacionInicio: configCobertura.adaptacionInicio,
      negocio,
      ahora: new Date(),
    })

    // P2-T56-R3A-I4: en negocio genérico se ocultan los productos agotados o
    // deshabilitados (y las variantes agotadas). Una sola lectura agrupada de
    // reservas ACTIVA por request. Restaurante/Ropa: sin cambios.
    const reservedByKey = isGenericBusinessStockScope(negocio.rubro)
      ? await leerReservasActivasPorClave(db, [negocio.id])
      : null
    const publish = (product: ProductRecord) => {
      if (!reservedByKey) return buildPublicProduct(product, null)
      const availability = resolvePublicProductAvailability(product, reservedByKey)
      return availability.visible ? buildPublicProduct(product, availability) : null
    }
    const isPublished = <T,>(value: T | null): value is T => value !== null

    const productos = negocio.productos.map(publish).filter(isPublished)

    const secciones = negocio.secciones.map((section) => ({
      id: section.id,
      nombre: section.nombre,
      orientacion: section.orientacion,
      orden: section.orden,
      color: section.color,
      productos: section.productos.map((item) => publish(item.producto)).filter(isPublished),
    }))

    const productosEnSecciones = new Set(
      negocio.secciones.flatMap((section) => section.productos.map((item) => item.producto.id))
    )

    const productosSinSeccion = productos.filter(
      (product) => !productosEnSecciones.has(product.id)
    )

    const resenas = negocio.resenas.map((review) => ({
      id: review.id,
      clienteNombre: review.clienteNombre,
      puntuacion: review.puntuacion,
      rapidez: review.rapidez,
      calidad: review.calidad,
      precio: review.precio,
      comentario: review.comentario,
      respuestaNegocio: review.respuestaNegocio,
      fechaRespuesta: review.fechaRespuesta ? review.fechaRespuesta.toISOString() : null,
      fecha: review.fecha.toISOString(),
    }))

    const hoursState = getBusinessHoursState({
      horarios: negocio.horarios,
      horarioMode: negocio.horarioMode,
      abiertoManual: negocio.abiertoManual,
      timezone: negocio.timezone,
    })

    return NextResponse.json({
      id: negocio.id,
      slug: negocio.slug,
      nombre: negocio.nombre,
      rubro: negocio.rubro,
      colorPrincipal: negocio.colorPrincipal,
      mensajeBienvenida: negocio.mensajeBienvenida,
      logoUrl: negocio.logoUrl,
      bannerUrl: negocio.bannerUrl,
      categorias: normalizeStringArray(negocio.categorias),
      horarios: safeParseJSON(negocio.horarios, {}),
      ...hoursState,
      horarioMode: negocio.horarioMode,
      abiertoManual: negocio.abiertoManual,
      whatsapp: negocio.whatsapp,
      instagram: negocio.instagram,
      facebook: negocio.facebook,
      ofreceDelivery: negocio.ofreceDelivery,
      precioDelivery: negocio.precioDelivery,
      deliveryMode: negocio.deliveryMode,
      tiempoEntrega: negocio.tiempoEntrega,
      lat: negocio.lat,
      lng: negocio.lng,
      // P0-C.1: booleano sanitizado — nunca se expone ubicacionCalibradaEn
      // (fecha de calibración) en esta respuesta pública.
      mesaGeofenceReady: !!(negocio.salonActivo && negocio.lat != null && negocio.lng != null && negocio.ubicacionCalibradaEn != null),
      // Tarea 20 (Dark Kitchen): a diferencia de `mesaGeofenceReady` (que
      // combina varias condiciones), este booleano expone EXCLUSIVAMENTE la
      // capacidad de Salón — la UI pública lo necesita para decidir si
      // `?mesa=N` activa el modo mesa en este negocio, o si debe degradar
      // silenciosamente al menú normal (nunca mostrar mesa/QR/cuenta si el
      // negocio no tiene Salón). No es información sensible: ya se puede
      // inferir indirectamente por el comportamiento observable de
      // mesa-geofence/mesa-cuenta/mesas-public, que ya lo usan como gate.
      salonHabilitado: negocio.salonActivo === true,
      // T20-DK1: mismo patrón que salonHabilitado — booleano sanitizado, el
      // Cliente lo necesita para saber si Retiro es una opción de checkout
      // (habilita/oculta la modalidad "solo delivery").
      retiroHabilitado: negocio.ofreceRetiro === true,
      mostrarVentas: negocio.mostrarVentas,
      aceptaTransferencia: negocio.aceptaTransferencia,
      aliasBancario: negocio.aliasBancario,
      puntuacionPromedio: negocio.puntuacionPromedio,
      totalResenas: negocio.totalResenas,
      opcionesCompartidas: negocio.opcionesCompartidas.map((option) => ({
        id: option.id,
        nombre: option.nombre,
        opciones: normalizeSharedOptions(option.opciones),
        obligatorio: option.obligatorio,
        maximo: option.maximo,
      })),
      productos,
      productosSinSeccion,
      secciones,
      resenas,
      totalVentas: negocio._count.pedidos,
      tarifaServicio,
      cobertura,
    })
  } catch (error) {
    console.error("Error fetching negocio:", safeErrorForLog(error))
    return NextResponse.json(
      { error: "Error al obtener el negocio" },
      { status: 500 }
    )
  }
}
