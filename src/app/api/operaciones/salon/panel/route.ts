import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOperacionesScope, hasTerminalScope } from "@/lib/operaciones-terminal-access"
import { getIngredientesQuitadosNombres } from "@/lib/pedido-item-personalizacion"
import { conNombresHistoricosVisibles, EMPLEADO_NOMBRE_SELECT, nombreVisibleEmpleado } from "@/lib/empleado-identidad"
import { qrMesasDisponible, rutaEnlaceMesa } from "@/lib/mesa-enlace"

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" }

// Estados activos de pedidos de mesa (mismos que usa el Salón actual).
const ESTADOS_ACTIVOS_MESA = ["recibido", "preparando", "listo_para_retirar"] as const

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

// GET — Datos operativos de Salón para una Terminal Operativa con `salon.ver`.
// El negocio sale EXCLUSIVAMENTE del contexto seguro de la terminal (cookie).
export async function GET(req: NextRequest) {
  try {
    // 401 sin sesión válida de terminal · 403 sin scope `salon.ver`.
    const auth = await requireOperacionesScope(req, "salon.ver")
    if (!auth.ok) return auth.response

    // El negocio se deriva del contexto seguro: nunca del cliente.
    const negocioId = auth.context.negocio.id

    // Capacidades de mesa derivadas SOLO en servidor (nunca se devuelven scopes crudos).
    const puedeReasignarMesa = hasTerminalScope(auth.context, "salon.mesas.reasignar")
    const puedeLiberarMesa = hasTerminalScope(auth.context, "salon.mesas.liberar")

    const [mesas, pedidosFilas, mozosFilas, ubicacionLocal] = await Promise.all([
      db.mesa.findMany({
        where: { negocioId, activa: true },
        orderBy: { numero: "asc" },
        select: {
          id: true,
          numero: true,
          nombre: true,
          zona: true,
          capacidad: true,
          // Nombre visible del mozo asignado (necesario para operar). El `id` solo se
          // expone más abajo a terminales con reasignación (para preseleccionar el mozo).
          empleado: { select: { id: true, ...EMPLEADO_NOMBRE_SELECT } },
        },
      }),
      db.pedido.findMany({
        where: {
          negocioId,
          metodoEntrega: "mesa",
          estado: { in: [...ESTADOS_ACTIVOS_MESA] },
        },
        // Orden estable (P1-B): se conserva la dirección existente (más recientes
        // primero) y se agrega `id` como desempate determinista — mismo patrón que
        // ya usan los historiales de Salón/PyR para `fecha desc`. Sin este desempate,
        // dos pedidos con `fecha` idéntica podían intercambiar posición entre polls.
        orderBy: [{ fecha: "desc" }, { id: "desc" }],
        select: {
          id: true,
          mesaNumero: true,
          estado: true,
          total: true,
          fecha: true,
          clienteNombre: true,
          empleadoId: true,
          empleadoNombre: true,
          items: {
            select: {
              id: true,
              nombre: true,
              cantidad: true,
              precio: true,
              agregados: true,
              secciones: true,
              seccionesPrecios: true,
              ingredientes: true,
              ingredientesQuitados: true,
              talle: true,
              color: true,
              // P2-T56-R3A-P0-F1: snapshot de la variante para el detalle de mesa.
              varianteNombre: true,
            },
          },
        },
      }),
      // Mozos elegibles para atender mesas, con la MISMA regla real del Salón existente
      // (mozo activo no eliminado del negocio). Solo se consulta/expone a terminales con
      // `salon.mesas.reasignar`; el resto recibe lista vacía. Datos mínimos: id + nombre.
      puedeReasignarMesa
        ? db.empleado.findMany({
            where: { negocioId, rol: "mozo", activo: true, eliminado: false },
            select: { id: true, ...EMPLEADO_NOMBRE_SELECT },
          })
        : Promise.resolve([]),
      // T7-F5: sólo para decidir (P0-B) si hay enlace/QR de mesa; las coordenadas nunca salen de acá.
      db.negocio.findUnique({
        where: { id: negocioId },
        select: { lat: true, lng: true, ubicacionCalibradaEn: true },
      }),
    ])
    // T7-F5: enlace de mesa (formato del dueño) con el slug del contexto seguro de la terminal, nunca del cliente.
    // Sin ubicación calibrada (P0-B) no se entrega ningún enlace: ni QR, ni copia, ni compartir.
    const qrDisponible = qrMesasDisponible(ubicacionLocal)
    // BUG-001: identidad visible (regla única) para mozos, mesas y fotos históricas de pedidos.
    const mozosAsignables = mozosFilas
      .map((m) => ({ id: m.id, nombre: nombreVisibleEmpleado(m) }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es") || a.id.localeCompare(b.id))
    const pedidos = await conNombresHistoricosVisibles(db, negocioId, pedidosFilas)

    const pedidosOut = pedidos.map((p) => ({
      id: p.id,
      mesaNumero: p.mesaNumero,
      estado: p.estado,
      total: p.total,
      fecha: p.fecha,
      clienteNombre: p.clienteNombre,
      empleadoNombre: p.empleadoNombre,
      // true = se muestra el nombre actual porque la foto guardada era «Pendiente de vinculación» (el dato histórico no cambia).
      empleadoNombreResuelto: p.empleadoNombreResuelto,
      items: p.items.map((item) => ({
        id: item.id,
        nombre: item.nombre,
        cantidad: item.cantidad,
        precio: item.precio,
        agregados: safeParseJSON(item.agregados, []),
        secciones: safeParseJSON(item.secciones, {}),
        seccionesPrecios: safeParseJSON(item.seccionesPrecios, {}),
        ingredientes: safeParseJSON(item.ingredientes, []),
        // P1-A.2A-ii: contrato plano estable — la Terminal Operativa de Salón
        // (src/app/operaciones/salon/page.tsx) ya normaliza con getIngredientesQuitadosNombres,
        // así que este endpoint entrega directamente ese mismo string[] normalizado,
        // nunca un objeto crudo.
        ingredientesQuitados: getIngredientesQuitadosNombres(item.ingredientesQuitados),
        talle: item.talle,
        color: item.color,
        varianteNombre: item.varianteNombre,
      })),
    }))

    return NextResponse.json(
      {
        ok: true,
        // Capacidades booleanas derivadas SOLO en servidor desde el contexto seguro
        // (nunca se devuelven los scopes crudos).
        capacidades: {
          puedeCambiarEstadoPedido: hasTerminalScope(auth.context, "salon.pedidos.cambiar_estado"),
          puedeMarcarPedidoEntregado: hasTerminalScope(auth.context, "salon.pedidos.marcar_entregado"),
          puedeReasignarMesa,
          puedeLiberarMesa,
          puedeVerHistorial: hasTerminalScope(auth.context, "salon.historial.ver"),
          puedeVerEstadisticas: hasTerminalScope(auth.context, "salon.estadisticas.ver"),
        },
        // Datos seguros del encabezado (sin IDs internos, scopes crudos ni tokens).
        terminal: { nombre: auth.context.terminal.nombre },
        negocio: {
          nombre: auth.context.negocio.nombre,
          colorPrincipal: auth.context.negocio.colorPrincipal,
        },
        mesas: mesas.map((m) => ({
          id: m.id,
          numero: m.numero,
          nombre: m.nombre,
          zona: m.zona,
          capacidad: m.capacidad,
          enlace: qrDisponible ? rutaEnlaceMesa(auth.context.negocio.slug, m.numero) : null,
          // El `id` del mozo asignado solo se expone a terminales que pueden reasignar
          // (para preseleccionarlo en el selector). El resto solo ve el nombre.
          empleado: m.empleado
            ? puedeReasignarMesa
              ? { id: m.empleado.id, nombre: nombreVisibleEmpleado(m.empleado) }
              : { nombre: nombreVisibleEmpleado(m.empleado) }
            : null,
        })),
        // T7-F5: sólo el booleano de disponibilidad (nunca coordenadas ni fecha de calibración).
        enlacesMesa: { disponible: qrDisponible },
        // Solo con `salon.mesas.reasignar`; en caso contrario, lista vacía (forma consistente).
        mozosAsignables: puedeReasignarMesa ? mozosAsignables : [],
        pedidos: pedidosOut,
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch {
    console.error("[OperacionesSalon] Falló la carga del panel de salón")
    return NextResponse.json(
      { ok: false, error: "Error del servidor" },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
