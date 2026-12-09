import type { Prisma } from "@prisma/client"
import type { NextRequest } from "next/server"
import { getAuthenticatedCliente } from "@/lib/cliente-auth"
import { pedidoAccesibleInvitado } from "@/lib/sesion-invitado"

// T7-F19-C1: autoridad común del lado comprador de un pedido.
//
// La familia la fija la RUTA, nunca el request:
// - "invitado" considera sólo la cookie invitada y el permiso por pedido; jamás la sesión de cuenta.
// - "cuenta" considera sólo la sesión de cuenta y `Pedido.clienteId`; jamás el permiso invitado.
// Ambas cookies pueden coexistir sin invalidarse. Una cuenta iniciada no oculta los pedidos
// invitados todavía no vinculados, porque la familia invitada ignora la cookie de cuenta.
//
// Devuelve el filtro que la ruta combina con su propia lectura en UNA consulta (autorización y
// datos sobre la misma instantánea), o null si el request no acredita esa familia. No escribe, no
// emite ni renueva sesiones. IP, alias, fingerprint y código público nunca intervienen.
export type FamiliaComprador = "cuenta" | "invitado"

export async function filtroPedidosComprador(
  req: NextRequest,
  familia: FamiliaComprador,
  ahora = new Date(),
): Promise<Prisma.PedidoWhereInput | null> {
  if (familia === "invitado") return pedidoAccesibleInvitado(req, ahora)
  const cliente = await getAuthenticatedCliente(req)
  return cliente ? { clienteId: cliente.id } : null
}

// Respuesta única para un pedido invitado que el request no puede leer: ajeno, inexistente, fuera
// de ventana, con permiso o sesión revocados, de mesa, de cuenta, de cuenta eliminada o con un id
// malformado. Mismo estado, cuerpo y encabezados en todos los casos.
export const PEDIDO_INVITADO_NO_DISPONIBLE = { status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } } as const

const ID_PEDIDO = /^[A-Za-z0-9_-]{1,128}$/

/** Filtra ids imposibles antes de consultar; el rechazo es la misma respuesta uniforme. */
export function idPedidoConsultable(id: string): boolean {
  return ID_PEDIDO.test(id)
}
