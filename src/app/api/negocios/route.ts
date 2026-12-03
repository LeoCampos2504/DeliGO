import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { getBusinessHoursState } from "@/lib/business-hours"
import { estadoPublicoCobertura, tieneUbicacionConfirmada } from "@/lib/cobertura-comercial"
import { leerConfigCobertura, type ConfigCobertura } from "@/lib/cobertura-servicio"

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const rubro = searchParams.get("rubro")
    const search = searchParams.get("search")
    const sort = searchParams.get("sort") || "populares"

    const where: Record<string, unknown> = {
      aprobado: true,
      suspendido: false,
    }

    if (rubro && rubro !== "todos") {
      where.rubro = rubro
    }

    if (search) {
      where.nombre = { contains: search }
    }

    // Exclude businesses with debt >= limit
    const allNegocios = await db.negocio.findMany({
      where,
      include: {
        productos: {
          where: { descuentoActivo: true, stock: true },
          select: { id: true },
        },
        _count: {
          select: { pedidos: { where: { estado: "entregado" } } },
        },
      },
    })

    // T7-F18-B/C/D (P1): en ENFORCE se ocultan del listado general los
    // negocios sin ubicación confirmada con el plazo de adaptación vencido.
    // Si la configuración no se puede leer, el listado no se altera (la
    // compuerta de pedidos sigue siendo la autoridad y falla cerrada).
    let configCobertura: ConfigCobertura | null = null
    try {
      configCobertura = await leerConfigCobertura(db)
    } catch (error) {
      console.error("[Cobertura] Listado sin configuración de cobertura:", safeErrorForLog(error))
    }
    const ahora = new Date()

    // Filter out businesses that hit their debt limit
    const filtered = allNegocios.filter((n) => {
      const limite = n.limiteDeuda ?? 10000
      if (n.deudaTarifa >= limite) return false
      if (configCobertura?.modo === "ENFORCE") {
        const estado = estadoPublicoCobertura({
          modo: configCobertura.modo,
          adaptacionInicio: configCobertura.adaptacionInicio,
          negocio: n,
          ahora,
        })
        if (estado.pedidosOnlineSuspendidos) return false
      }
      return true
    })

    // Sort
    const sorted = [...filtered].sort((a, b) => {
      switch (sort) {
        case "calificados":
          return b.puntuacionPromedio - a.puntuacionPromedio
        case "delivery":
          // Delivery = fastest delivery time first, delivery-only
          if (a.ofreceDelivery && !b.ofreceDelivery) return -1
          if (!a.ofreceDelivery && b.ofreceDelivery) return 1
          return a.tiempoEntrega - b.tiempoEntrega
        case "populares":
        default:
          return b.totalResenas - a.totalResenas
      }
    })

    const result = sorted.map((n) => {
      const hoursState = getBusinessHoursState({
        horarios: n.horarios,
        horarioMode: n.horarioMode,
        abiertoManual: n.abiertoManual,
        timezone: n.timezone,
      })

      return {
      id: n.id,
      slug: n.slug,
      nombre: n.nombre,
      rubro: n.rubro,
      logoUrl: n.logoUrl,
      bannerUrl: n.bannerUrl,
      colorPrincipal: n.colorPrincipal,
      puntuacionPromedio: n.puntuacionPromedio,
      totalResenas: n.totalResenas,
      ofreceDelivery: n.ofreceDelivery,
      // T20-DK2A: booleano sanitizado (mismo patrón que negocios/[slug]) — la
      // UI lo necesita para saber qué negocios son "solo delivery" y así
      // aplicar la exclusión de cobertura sin coordenadas en la URL; nunca
      // se expone el campo interno `ofreceRetiro`.
      retiroHabilitado: n.ofreceRetiro === true,
      precioDelivery: n.precioDelivery,
      precioDeliveryDefault: n.precioDeliveryDefault,
      zonaDeliveryActiva: n.zonaDeliveryActiva,
      tiempoEntrega: n.tiempoEntrega,
      horarios: n.horarios,
      ...hoursState,
      horarioMode: n.horarioMode,
      abiertoManual: n.abiertoManual,
      totalPromociones: n.productos.length,
      mostrarVentas: n.mostrarVentas,
      totalVentas: n._count.pedidos,
      // T7-F18-B/C/D: booleano sanitizado — la UI lo usa para la etiqueta
      // "ubicación sin confirmar" en OBSERVE. Nunca fechas ni polígono.
      ubicacionConfirmada: tieneUbicacionConfirmada(n),
      }
    })

    return NextResponse.json(result)
  } catch (error) {
    console.error("Error fetching negocios:", safeErrorForLog(error))
    return NextResponse.json(
      { error: "Error al cargar negocios" },
      { status: 500 }
    )
  }
}
