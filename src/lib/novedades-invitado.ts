import { createHash } from "crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import type { NextRequest } from "next/server"
import { TERMINAL_ESTADOS } from "@/lib/order-transitions"
import { pedidoAccesibleInvitado, pedidoConNovedadInvitado, sesionDeCredencialInvitado } from "@/lib/sesion-invitado"

// T7-F19-C2: resumen privado del invitado para la burbuja y los avisos.
//
// - Contadores con `count` sobre TODOS los pedidos autorizados (predicado de C1), nunca sobre una
//   página del listado.
// - Claves de novedad opacas: SHA-256 del id de sesión, el pedido y el estado, truncado. Estables
//   entre pestañas y recargas, distintas por sesión y por estado; sin el id de sesión (que el
//   cliente no conoce) no revelan pedido ni estado. NO son credenciales: ninguna ruta las acepta.
// - `ambito`: identificador opaco de la sesión invitada para que el cliente distinga un cambio
//   efectivo de identidad de una simple señal de refresco.
// - Las claves devueltas están acotadas; `novedadesCompletas` indica si representan el universo
//   completo. El cliente sólo depura o emite avisos con un conjunto completo.

export const LIMITE_CLAVES_NOVEDAD = 200

function digest(...partes: string[]): string {
  return createHash("sha256").update(partes.join("\u0000")).digest("base64url")
}

export function ambitoInvitado(sesionId: string): string {
  return digest("deligo:ambito:v1", sesionId).slice(0, 16)
}

export function claveNovedadInvitado(sesionId: string, pedidoId: string, estado: string): string {
  return digest("deligo:novedad:v1", sesionId, pedidoId, estado).slice(0, 22)
}

export interface ResumenInvitado {
  ambito: string | null
  hayPedidos: boolean
  activos: number
  novedadesTotal: number
  novedades: string[]
  novedadesCompletas: boolean
  /** T7-F19-C3-C: mensajes del negocio o del repartidor sin leer en los pedidos autorizados no terminados. */
  chatNoLeidos: number
}

export const RESUMEN_INVITADO_VACIO: ResumenInvitado = {
  ambito: null, hayPedidos: false, activos: 0, novedadesTotal: 0, novedades: [], novedadesCompletas: true, chatNoLeidos: 0,
}

/** T7-F19-C3-C: remitentes cuyos mensajes cuentan como no leídos para el comprador (igual que la cuenta). */
const REMITENTES_NO_LEIDOS = ["vendedor", "repartidor"]

/**
 * T7-F19-C3-C: mensajes sin leer por pedido, entre los ids dados y dentro del predicado del llamador (en su misma
 * transacción). Sólo pedidos no terminados: un chat cerrado no pide atención.
 */
export async function chatNoLeidosPorPedidoInvitado(
  tx: Pick<Prisma.TransactionClient, "chatMensaje">, filtro: Prisma.PedidoWhereInput, ids: string[],
): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const grupos = await tx.chatMensaje.groupBy({
    by: ["pedidoId"],
    where: {
      pedidoId: { in: ids }, remitente: { in: REMITENTES_NO_LEIDOS }, leido: false,
      pedido: { AND: [filtro, { estado: { notIn: [...TERMINAL_ESTADOS] } }] },
    },
    _count: { _all: true },
  })
  return new Map(grupos.map((g) => [g.pedidoId, g._count._all]))
}

const LECTURA_CONSISTENTE = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 10000,
} as const

/** Resumen sobre una sola instantánea de sólo lectura. Sin cookie válida no consulta la base. */
export async function leerResumenInvitado(
  db: Pick<PrismaClient, "$transaction">, req: NextRequest, ahora = new Date(),
): Promise<ResumenInvitado> {
  const filtro = pedidoAccesibleInvitado(req, ahora)
  const novedad = pedidoConNovedadInvitado(req)
  if (!filtro || !novedad) return RESUMEN_INVITADO_VACIO
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")
    const sesion = await sesionDeCredencialInvitado(tx, req)
    if (!sesion) return RESUMEN_INVITADO_VACIO
    const conNovedad = { AND: [filtro, novedad] }
    const [total, activos, novedadesTotal, filas, chatNoLeidos] = [
      await tx.pedido.count({ where: filtro }),
      await tx.pedido.count({ where: { AND: [filtro, { estado: { notIn: [...TERMINAL_ESTADOS] } }] } }),
      await tx.pedido.count({ where: conNovedad }),
      await tx.pedido.findMany({
        where: conNovedad, select: { id: true, estado: true },
        orderBy: [{ fecha: "desc" }, { id: "desc" }], take: LIMITE_CLAVES_NOVEDAD,
      }),
      // T7-F19-C3-C: en la misma instantánea y con el mismo predicado; sin consulta nueva del cliente.
      await tx.chatMensaje.count({
        where: {
          remitente: { in: REMITENTES_NO_LEIDOS }, leido: false,
          pedido: { AND: [filtro, { estado: { notIn: [...TERMINAL_ESTADOS] } }] },
        },
      }),
    ]
    return {
      ambito: ambitoInvitado(sesion.id),
      hayPedidos: total > 0,
      activos,
      novedadesTotal,
      novedades: filas.map((fila) => claveNovedadInvitado(sesion.id, fila.id, fila.estado)),
      novedadesCompletas: novedadesTotal <= filas.length,
      chatNoLeidos,
    }
  }, LECTURA_CONSISTENTE)
}

/** Ids, entre los dados, con novedad pendiente para la credencial (dentro de la transacción del llamador). */
export async function idsConNovedadInvitado(
  tx: Pick<Prisma.TransactionClient, "pedido">, req: NextRequest, filtro: Prisma.PedidoWhereInput, ids: string[],
): Promise<Set<string>> {
  const novedad = pedidoConNovedadInvitado(req)
  if (!novedad || ids.length === 0) return new Set()
  const filas = await tx.pedido.findMany({ where: { AND: [{ id: { in: ids } }, filtro, novedad] }, select: { id: true } })
  return new Set(filas.map((fila) => fila.id))
}
