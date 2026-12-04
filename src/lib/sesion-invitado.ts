import { randomBytes } from "crypto"
import type { Prisma } from "@prisma/client"
import type { NextRequest, NextResponse } from "next/server"
import { hashSessionToken } from "@/lib/auth"
import { TERMINAL_ESTADOS } from "@/lib/order-transitions"

export const INVITADO_COOKIE = "__Host-deligo_invitado"
const TOKEN_VALIDO = /^[A-Za-z0-9_-]{43}$/
const DIA_SEGUNDOS = 86_400
const VENTANA_ACCESO_MS = 30 * DIA_SEGUNDOS * 1000
const COOKIE = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const

type LectorSesion = Pick<Prisma.TransactionClient, "sesionInvitado">
type LectorAcceso = Pick<Prisma.TransactionClient, "accesoPedidoInvitado">

function hashCookie(req: NextRequest): string | null {
  const token = req.cookies.get(INVITADO_COOKIE)?.value
  return token && TOKEN_VALIDO.test(token) ? hashSessionToken(token) : null
}

function pedidoVigente(ahora: Date): Prisma.PedidoInvitadoWhereInput {
  const desde = new Date(ahora.getTime() - VENTANA_ACCESO_MS)
  const cierreVigente = { gt: desde, lte: ahora }
  return {
    pedido: {
      clienteId: null,
      metodoEntrega: { in: ["retiro", "domicilio"] },
      OR: [
        { estado: { notIn: [...TERMINAL_ESTADOS] } },
        { estado: "cancelado", canceladoFecha: cierreVigente },
        { estado: "entregado", entregadoFecha: cierreVigente },
      ],
    },
  }
}

export async function emitirSesionInvitado(db: LectorSesion, response: NextResponse, ahora = new Date()): Promise<void> {
  const token = randomBytes(32).toString("base64url")
  await db.sesionInvitado.create({
    data: { tokenHash: hashSessionToken(token), creadaEn: ahora, expiraSinPedidosEn: new Date(ahora.getTime() + VENTANA_ACCESO_MS) },
    select: { id: true },
  })
  // El servidor decide qué pedidos siguen accesibles, aunque la cookie siga en el navegador.
  response.cookies.set(INVITADO_COOKIE, token, { ...COOKIE, maxAge: 365 * DIA_SEGUNDOS })
}

export async function resolverSesionInvitado(db: LectorSesion, req: NextRequest, ahora = new Date()) {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  return db.sesionInvitado.findFirst({
    where: {
      tokenHash,
      revocadaEn: null,
      OR: [
        { expiraSinPedidosEn: { gt: ahora } },
        { accesos: { some: { revocadoEn: null, invitado: pedidoVigente(ahora) } } },
      ],
    },
    select: { id: true },
  })
}

export async function resolverAccesoPedidoInvitado(db: LectorAcceso, req: NextRequest, pedidoId: string, ahora = new Date()) {
  const tokenHash = hashCookie(req)
  if (!tokenHash) return null
  // Se comprueban en una consulta el vínculo explícito, el permiso, la sesión y la ventana del pedido.
  return db.accesoPedidoInvitado.findFirst({
    where: { pedidoId, revocadoEn: null, sesion: { tokenHash, revocadaEn: null }, invitado: pedidoVigente(ahora) },
    select: { pedidoId: true, sesionId: true },
  })
}

export async function revocarSesionInvitado(db: LectorSesion, req: NextRequest, response: NextResponse, ahora = new Date()) {
  const tokenHash = hashCookie(req)
  if (tokenHash) {
    await db.sesionInvitado.updateMany({ where: { tokenHash, revocadaEn: null }, data: { revocadaEn: ahora } })
  }
  response.cookies.set(INVITADO_COOKIE, "", { ...COOKIE, maxAge: 0 })
}
