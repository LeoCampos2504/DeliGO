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

/**
 * T7-F19-C2: cada resumen del listado indica si su estado vigente todavía no fue revisado por la sesión.
 * T7-F19-C3-C: y cuántos mensajes del negocio o del repartidor tiene sin leer (0 en pedidos terminados).
 */
export type ResumenListadoInvitado = ResumenPedidoInvitado & { cambioSinRevisar: boolean; chatNoLeidos: number }

export type RespuestaListadoInvitado =
  | { activos: ResumenListadoInvitado[]; siguienteActivos: string | null; recientes: ResumenListadoInvitado[]; siguienteRecientes: string | null }
  | { activos: ResumenListadoInvitado[]; siguienteActivos: string | null }
  | { recientes: ResumenListadoInvitado[]; siguienteRecientes: string | null }

/** Devuelve, dentro de la misma transacción, los ids con novedad pendiente. */
export type MarcadorNovedades = (tx: Pick<Prisma.TransactionClient, "pedido">, ids: string[]) => Promise<Set<string>>

/** T7-F19-C3-C: devuelve, dentro de la misma transacción, los mensajes sin leer por pedido. */
export type ContadorNoLeidos = (tx: Prisma.TransactionClient, ids: string[]) => Promise<Map<string, number>>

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

/** Devuelve, dentro de la misma transacción, el ámbito de la sesión vigente o null. */
export type LectorAmbito = (tx: Prisma.TransactionClient) => Promise<string | null>

export interface OpcionesListadoInvitado {
  /** Sólo para pruebas: se ejecuta entre las dos consultas de la primera página. */
  entreConsultas?: () => Promise<void>
  /** Sólo para pruebas: se ejecuta después de leer el ámbito y antes de leer los pedidos. */
  trasAmbito?: () => Promise<void>
  marcarNovedades?: MarcadorNovedades
  contarNoLeidos?: ContadorNoLeidos
  leerAmbito?: LectorAmbito
}

// T7-F19-C2: también las páginas siguientes se leen dentro de una transacción `REPEATABLE READ` de
// sólo lectura. El ámbito, los pedidos y sus marcas de novedad salen de la MISMA instantánea (el
// ámbito es la primera lectura, que fija la instantánea): una revocación o un cambio de sesión
// concurrente nunca etiqueta pedidos leídos con otra identidad. Sin sesión vigente en esa instantánea
// la respuesta es vacía con ámbito null (el filtro tampoco habría devuelto pedidos).
export async function leerListadoInvitado(
  db: Pick<PrismaClient, "$transaction" | "pedido">,
  filtro: Prisma.PedidoWhereInput,
  solicitud: SolicitudListadoInvitado,
  opciones: OpcionesListadoInvitado = {},
): Promise<RespuestaListadoInvitado & { ambito?: string | null }> {
  const { entreConsultas, trasAmbito, marcarNovedades, contarNoLeidos, leerAmbito } = opciones
  return db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")
      const conAmbito = <T extends RespuestaListadoInvitado>(respuesta: T) =>
        (leerAmbito ? { ...respuesta, ambito } : respuesta) as T & { ambito?: string | null }
      const ambito = leerAmbito ? await leerAmbito(tx) : undefined
      await trasAmbito?.()
      if (leerAmbito && ambito === null) {
        if (solicitud.seccion === "activos") return conAmbito({ activos: [], siguienteActivos: null })
        if (solicitud.seccion === "recientes") return conAmbito({ recientes: [], siguienteRecientes: null })
        return conAmbito({ ...LISTADO_INVITADO_VACIO, activos: [], recientes: [] })
      }
      const conMarca = async (...paginas: PaginaSeccion[]) => {
        const ids = paginas.flatMap((pagina) => pagina.pedidos.map((pedido) => pedido.id))
        const pendientes = marcarNovedades ? await marcarNovedades(tx, ids) : new Set<string>()
        const noLeidos = contarNoLeidos ? await contarNoLeidos(tx, ids) : new Map<string, number>()
        return paginas.map((pagina) => pagina.pedidos.map((pedido) => ({
          ...pedido, cambioSinRevisar: pendientes.has(pedido.id), chatNoLeidos: noLeidos.get(pedido.id) ?? 0,
        })))
      }
      if (solicitud.seccion === "activos") {
        const pagina = await leerSeccion(tx, filtro, "activos", solicitud.cursor)
        const [activos] = await conMarca(pagina)
        return conAmbito({ activos, siguienteActivos: pagina.siguiente })
      }
      if (solicitud.seccion === "recientes") {
        const pagina = await leerSeccion(tx, filtro, "recientes", solicitud.cursor)
        const [recientes] = await conMarca(pagina)
        return conAmbito({ recientes, siguienteRecientes: pagina.siguiente })
      }
      const activos = await leerSeccion(tx, filtro, "activos", null)
      await entreConsultas?.()
      const recientes = await leerSeccion(tx, filtro, "recientes", null)
      const [activosMarcados, recientesMarcados] = await conMarca(activos, recientes)
      return conAmbito({
        activos: activosMarcados,
        siguienteActivos: activos.siguiente,
        recientes: recientesMarcados,
        siguienteRecientes: recientes.siguiente,
      })
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 10000 },
  )
}
