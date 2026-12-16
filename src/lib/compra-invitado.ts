import type { Prisma } from "@prisma/client"
import type { NextRequest } from "next/server"
import { FAMILY_SESSION_COOKIE_NAMES, SESSION_COOKIE_NAME } from "@/lib/auth"
import { RECHAZO_COMPRA_INVITADA_HEADER } from "@/lib/compra-invitado-contrato"
import { INVITADO_NO_STORE, invitadoJson } from "@/lib/invitado-http"
import { resolverAccesoPedidoInvitado } from "@/lib/sesion-invitado"

export const SUJETO_INVITADO_PATRON = /^[a-zA-Z0-9_-]{1,64}$/
export const RECIBO_INVITADO_SELECT = { id: true, metodoEntrega: true, total: true } as const

export function hayCookieDeCuenta(req: NextRequest): boolean {
  return req.cookies.has(SESSION_COOKIE_NAME) || req.cookies.has(FAMILY_SESSION_COOKIE_NAMES.cliente)
}

export async function buscarCompraInvitada(
  tx: Prisma.TransactionClient,
  req: NextRequest,
  params: { negocioId: string; idempotencyKey: string; sesionId: string; fingerprint?: string }
) {
  const pedido = await tx.pedido.findUnique({
    where: { negocioId_idempotencyKey: { negocioId: params.negocioId, idempotencyKey: params.idempotencyKey } },
    select: { ...RECIBO_INVITADO_SELECT, idempotencyFingerprint: true, pedidoInvitado: { select: { sesionOrigenId: true } } },
  })
  if (!pedido) return { estado: "ausente" } as const
  if (pedido.pedidoInvitado?.sesionOrigenId !== params.sesionId ||
      (params.fingerprint !== undefined && pedido.idempotencyFingerprint !== params.fingerprint) ||
      (await resolverAccesoPedidoInvitado(tx, req, pedido.id))?.sesionId !== params.sesionId) {
    return { estado: "conflicto" } as const
  }
  const { id, metodoEntrega, total } = pedido
  return { estado: "propio", pedido: { id, metodoEntrega, total } } as const
}

// T7-F19-C5 (D-C5-1): el recibo incluye el id del pedido para ofrecer la clave de recuperación desde ahí (el invitado
// ya tiene permiso sobre ese pedido; las listas de C2 exponen el mismo id).
export function reciboCompraInvitada(pedido: { id: string; metodoEntrega: string; total: number }, status = 200) {
  return invitadoJson({ codigo: pedido.id.slice(-6), pedidoId: pedido.id, metodoEntrega: pedido.metodoEntrega, total: pedido.total }, status)
}

export const erroresCompraInvitada = {
  sesion: { status: 401, code: "SESION_INVITADO_NO_VIGENTE", error: "La sesión invitada cambió o ya no está vigente." },
  cuenta: { status: 409, code: "COMPRA_INVITADA_CON_CUENTA", error: "Usá tu cuenta o cerrá la sesión para continuar como invitado." },
  off: { status: 403, code: "COMPRAS_INVITADO_DESHABILITADAS", error: "Las compras como invitado están deshabilitadas." },
  limite: { status: 429, code: "COMPRAS_INVITADO_LIMITADAS", error: "Estás haciendo muchos pedidos. Esperá un momento." },
  intento: { status: 409, code: "INTENTO_INVITADO_NO_DISPONIBLE", error: "No pudimos habilitar ese envío. Resolvé el intento pendiente antes de volver a comprar." },
  gps: { status: 422, code: "COMPRA_INVITADA_GPS_REQUERIDO", error: "Obtené una ubicación actual válida para continuar como invitado." },
  destino: { status: 422, code: "COMPRA_INVITADA_DESTINO_INVALIDO", error: "El destino debe coincidir con la ubicación del dispositivo." },
  cotizacion: { status: 422, code: "COMPRA_INVITADA_COTIZACION_CAMBIO", error: "Cambió el delivery. Revisá el importe actualizado antes de confirmar." },
} as const

export class CompraInvitadaError extends Error {
  constructor(public readonly reason: keyof typeof erroresCompraInvitada) {
    super(erroresCompraInvitada[reason].code)
  }
}

export function respuestaErrorCompraInvitada(reason: keyof typeof erroresCompraInvitada) {
  const { status, ...body } = erroresCompraInvitada[reason]
  const respuesta = invitadoJson(body, status)
  respuesta.headers.set(RECHAZO_COMPRA_INVITADA_HEADER, "1")
  return respuesta
}

export function protegerRespuestaCompraInvitada(response: Response) {
  response.headers.set("Cache-Control", INVITADO_NO_STORE["Cache-Control"])
  // Estos estados salen antes de crear un pedido o después de un rollback.
  // Un conflicto o un error de servidor puede ocultar un pedido ya existente.
  if ([400, 401, 403, 422, 429].includes(response.status)) {
    response.headers.set(RECHAZO_COMPRA_INVITADA_HEADER, "1")
  }
  return response
}
