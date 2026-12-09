import { Prisma, type PrismaClient } from "@prisma/client"
import { TERMINAL_ESTADOS } from "@/lib/order-transitions"
import {
  codificarCursorListado, PAGINA_PEDIDOS_INVITADO, proyectarResumenInvitado, RESUMEN_PEDIDO_INVITADO_SELECT,
  type CursorListadoInvitado, type ResumenPedidoInvitado, type SeccionListadoInvitado,
} from "@/lib/pedido-comprador-proyeccion"

// T7-F19-C1: lectura del listado invitado.
//
// - Dos secciones con paginación propia: `activos` (no terminales) y `recientes` (cerrados dentro
//   de la ventana). Orden estable `fecha desc, id desc` (el id desempata) y páginas acotadas con
//   cursores separados, así que todo pedido autorizado es alcanzable recorriendo su sección.
// - La primera página lee ambas secciones en UNA transacción `REPEATABLE READ` de sólo lectura:
//   las dos consultas ven la misma instantánea de PostgreSQL, por lo que un cambio de estado
//   concurrente no duplica ni pierde un pedido dentro de la respuesta. Sin bloqueos explícitos
//   (sólo los compartidos de cualquier lectura) ni efecto sobre el orden de locks de F19-A/B.
// - Una página siguiente lee una sola sección con una sola consulta (atómica por sí misma). Entre
//   páginas sí pueden verse cambios legítimos: un pedido que se cierra pasa de sección.

type PaginaSeccion = { pedidos: ResumenPedidoInvitado[]; siguiente: string | null }

export type SolicitudListadoInvitado = { seccion: "inicio" } | { seccion: SeccionListadoInvitado; cursor: CursorListadoInvitado }

export type RespuestaListadoInvitado =
  | { activos: ResumenPedidoInvitado[]; siguienteActivos: string | null; recientes: ResumenPedidoInvitado[]; siguienteRecientes: string | null }
  | { activos: ResumenPedidoInvitado[]; siguienteActivos: string | null }
  | { recientes: ResumenPedidoInvitado[]; siguienteRecientes: string | null }

type LectorPedidos = Pick<Prisma.TransactionClient, "pedido">

const TERMINALES = [...TERMINAL_ESTADOS]

async function leerSeccion(
  db: LectorPedidos,
  filtro: Prisma.PedidoWhereInput,
  seccion: SeccionListadoInvitado,
  cursor: CursorListadoInvitado | null,
): Promise<PaginaSeccion> {
  const estado = seccion === "activos" ? { notIn: TERMINALES } : { in: TERMINALES }
  const posicion = cursor ? [{ OR: [{ fecha: { lt: cursor.fecha } }, { fecha: cursor.fecha, id: { lt: cursor.id } }] }] : []
  const filas = await db.pedido.findMany({
    where: { AND: [filtro, { estado }, ...posicion] },
    select: RESUMEN_PEDIDO_INVITADO_SELECT,
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take: PAGINA_PEDIDOS_INVITADO + 1,
  })
  const pagina = filas.slice(0, PAGINA_PEDIDOS_INVITADO)
  const ultima = pagina.at(-1)
  return {
    pedidos: pagina.map(proyectarResumenInvitado),
    siguiente: filas.length > PAGINA_PEDIDOS_INVITADO && ultima ? codificarCursorListado(seccion, ultima) : null,
  }
}

export const LISTADO_INVITADO_VACIO = { activos: [], siguienteActivos: null, recientes: [], siguienteRecientes: null } as const

export async function leerListadoInvitado(
  db: Pick<PrismaClient, "$transaction" | "pedido">,
  filtro: Prisma.PedidoWhereInput,
  solicitud: SolicitudListadoInvitado,
  /** Sólo para pruebas: se ejecuta entre las dos consultas de la primera página. */
  entreConsultas?: () => Promise<void>,
): Promise<RespuestaListadoInvitado> {
  if (solicitud.seccion === "activos") {
    const { pedidos, siguiente } = await leerSeccion(db, filtro, "activos", solicitud.cursor)
    return { activos: pedidos, siguienteActivos: siguiente }
  }
  if (solicitud.seccion === "recientes") {
    const { pedidos, siguiente } = await leerSeccion(db, filtro, "recientes", solicitud.cursor)
    return { recientes: pedidos, siguienteRecientes: siguiente }
  }
  return db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")
      const activos = await leerSeccion(tx, filtro, "activos", null)
      await entreConsultas?.()
      const recientes = await leerSeccion(tx, filtro, "recientes", null)
      return {
        activos: activos.pedidos,
        siguienteActivos: activos.siguiente,
        recientes: recientes.pedidos,
        siguienteRecientes: recientes.siguiente,
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 10000 },
  )
}
