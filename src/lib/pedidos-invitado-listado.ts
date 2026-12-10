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
// - Una página siguiente lee una sola sección (desde C2, también en una transacción de lectura). Entre
//   páginas sí pueden verse cambios legítimos: un pedido que se cierra pasa de sección.

type PaginaSeccion = { pedidos: ResumenPedidoInvitado[]; siguiente: string | null }

export type SolicitudListadoInvitado = { seccion: "inicio" } | { seccion: SeccionListadoInvitado; cursor: CursorListadoInvitado }

/** T7-F19-C2: cada resumen del listado indica si su estado vigente todavía no fue revisado por la sesión. */
export type ResumenListadoInvitado = ResumenPedidoInvitado & { cambioSinRevisar: boolean }

export type RespuestaListadoInvitado =
  | { activos: ResumenListadoInvitado[]; siguienteActivos: string | null; recientes: ResumenListadoInvitado[]; siguienteRecientes: string | null }
  | { activos: ResumenListadoInvitado[]; siguienteActivos: string | null }
  | { recientes: ResumenListadoInvitado[]; siguienteRecientes: string | null }

/** Devuelve, dentro de la misma transacción, los ids con novedad pendiente. */
export type MarcadorNovedades = (tx: Pick<Prisma.TransactionClient, "pedido">, ids: string[]) => Promise<Set<string>>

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

// T7-F19-C2: también las páginas siguientes se leen dentro de una transacción `REPEATABLE READ` de
// sólo lectura, para que la página y su marca de novedad salgan de la misma instantánea.
export async function leerListadoInvitado(
  db: Pick<PrismaClient, "$transaction" | "pedido">,
  filtro: Prisma.PedidoWhereInput,
  solicitud: SolicitudListadoInvitado,
  /** Sólo para pruebas: se ejecuta entre las dos consultas de la primera página. */
  entreConsultas?: () => Promise<void>,
  marcarNovedades?: MarcadorNovedades,
): Promise<RespuestaListadoInvitado> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")
      const conMarca = async (...paginas: PaginaSeccion[]) => {
        const ids = paginas.flatMap((pagina) => pagina.pedidos.map((pedido) => pedido.id))
        const pendientes = marcarNovedades ? await marcarNovedades(tx, ids) : new Set<string>()
        return paginas.map((pagina) => pagina.pedidos.map((pedido) => ({ ...pedido, cambioSinRevisar: pendientes.has(pedido.id) })))
      }
      if (solicitud.seccion === "activos") {
        const pagina = await leerSeccion(tx, filtro, "activos", solicitud.cursor)
        const [activos] = await conMarca(pagina)
        return { activos, siguienteActivos: pagina.siguiente }
      }
      if (solicitud.seccion === "recientes") {
        const pagina = await leerSeccion(tx, filtro, "recientes", solicitud.cursor)
        const [recientes] = await conMarca(pagina)
        return { recientes, siguienteRecientes: pagina.siguiente }
      }
      const activos = await leerSeccion(tx, filtro, "activos", null)
      await entreConsultas?.()
      const recientes = await leerSeccion(tx, filtro, "recientes", null)
      const [activosMarcados, recientesMarcados] = await conMarca(activos, recientes)
      return {
        activos: activosMarcados,
        siguienteActivos: activos.siguiente,
        recientes: recientesMarcados,
        siguienteRecientes: recientes.siguiente,
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 10000 },
  )
}
