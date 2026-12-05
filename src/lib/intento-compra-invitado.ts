import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { Prisma, type IntentoCompraInvitado } from "@prisma/client"
import type { NextRequest } from "next/server"
import { buscarCompraInvitada, hayCookieDeCuenta } from "@/lib/compra-invitado"
import { bloquearConfigComprasInvitado } from "@/lib/pedidos-invitados-config"
import { bloquearSesionInvitadoParaCompra } from "@/lib/sesion-invitado"

const VIGENCIA_MS = 15 * 60_000
const DIA_MS = 86_400_000
const RETENCION_MS = 30 * DIA_MS
export const LIMITE_PREPARACIONES_INVITADO = 20
export const CAPACIDAD_INTENTOS_INVITADO = 50_000
type Tx = Prisma.TransactionClient
type Ambito = Pick<IntentoCompraInvitado, "negocioId" | "sesionId" | "idempotencyKey">
type Comprobante = Pick<IntentoCompraInvitado, "preparadoEn" | "venceEn" | "huella">

function secretoActivo() {
  const secreto = process.env.PEDIDO_INVITADO_INTENTO_SECRET?.trim()
  if (!secreto || secreto.length < 32) throw new Error("Falta la clave de firma de intentos invitados.")
  return secreto
}

function firmar(secreto: string, ambito: Ambito, payload: string) {
  return createHmac("sha256", secreto)
    .update(JSON.stringify(["deligo:intento-compra-invitado", ambito.sesionId, ambito.negocioId, ambito.idempotencyKey, payload]))
    .digest()
}

function emitirComprobante(intento: IntentoCompraInvitado, secreto: string) {
  const payload = `1.${intento.preparadoEn.getTime()}.${intento.venceEn.getTime()}.${intento.huella}`
  return `${payload}.${firmar(secreto, intento, payload).toString("hex")}`
}

export function leerComprobanteIntento(ambito: Ambito, token: string | null): Comprobante | null {
  const match = /^(1\.(\d{13})\.(\d{13})\.([0-9a-f]{64}))\.([0-9a-f]{64})$/.exec(token ?? "")
  if (!match || Number(match[3]) - Number(match[2]) !== VIGENCIA_MS) return null
  const actual = process.env.PEDIDO_INVITADO_INTENTO_SECRET?.trim()
  const anterior = process.env.PEDIDO_INVITADO_INTENTO_SECRET_ANTERIOR?.trim()
  const signature = Buffer.from(match[5], "hex")
  const valida = [actual, anterior].some(secreto => secreto && secreto.length >= 32 &&
    timingSafeEqual(signature, firmar(secreto, ambito, match[1])))
  if (!valida) return null
  return { preparadoEn: new Date(Number(match[2])), venceEn: new Date(Number(match[3])), huella: match[4] }
}

export async function bloquearClaveIntentoInvitado(tx: Tx, { negocioId, idempotencyKey }: Ambito) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`deligo:compra-invitada:${negocioId}:${idempotencyKey}`}, 0))`
}

async function bloquearFila(tx: Tx, { negocioId, idempotencyKey }: Ambito) {
  const [fila] = await tx.$queryRaw<IntentoCompraInvitado[]>`
    SELECT * FROM "intentos_compra_invitado"
    WHERE "negocioId" = ${negocioId} AND "idempotencyKey" = ${idempotencyKey}::uuid
    FOR UPDATE
  `
  return fila
}

async function relojDb(tx: Pick<Tx, "$queryRaw">): Promise<Date> {
  const [fila] = await tx.$queryRaw<Array<{ ahora: Date }>>`
    SELECT (clock_timestamp() AT TIME ZONE 'UTC')::timestamp(3) AS ahora
  `
  return fila.ahora
}

export async function purgarIntentosCompraInvitado(db: Pick<Tx, "$executeRaw" | "$queryRaw">, ahora?: Date) {
  const instante = ahora ?? await relojDb(db)
  return db.$executeRaw`
    DELETE FROM "intentos_compra_invitado" WHERE ("negocioId", "idempotencyKey") IN (
      SELECT "negocioId", "idempotencyKey" FROM "intentos_compra_invitado"
      WHERE "preparadoEn" <= (${new Date(instante.getTime() - RETENCION_MS)}::timestamptz AT TIME ZONE 'UTC')
        AND "venceEn" <= (${instante}::timestamptz AT TIME ZONE 'UTC')
      ORDER BY "preparadoEn" LIMIT 256 FOR UPDATE SKIP LOCKED
    )
  `
}

function mismoComprobante(fila: IntentoCompraInvitado, ambito: Ambito, comprobante: Comprobante) {
  return fila.sesionId === ambito.sesionId && fila.huella === comprobante.huella &&
    fila.preparadoEn.getTime() === comprobante.preparadoEn.getTime() && fila.venceEn.getTime() === comprobante.venceEn.getTime()
}

export async function intentoInvitadoPuedeCrear(tx: Tx, ambito: Ambito, token: string | null, huella: string) {
  const comprobante = leerComprobanteIntento(ambito, token)
  if (!comprobante || comprobante.huella !== huella) return false
  const fila = await bloquearFila(tx, ambito)
  return !!fila && fila.cerradoEn === null && mismoComprobante(fila, ambito, comprobante) && fila.venceEn > await relojDb(tx)
}

export async function prepararIntentoInvitado(
  tx: Tx, req: NextRequest, ambito: Omit<Ambito, "idempotencyKey">, preparacionId: string, huella: string,
) {
  if (hayCookieDeCuenta(req) || !(await bloquearSesionInvitadoParaCompra(tx, req, ambito.sesionId))) return { estado: "no_verificable" } as const
  const existente = await tx.intentoCompraInvitado.findUnique({
    where: { sesionId_negocioId_preparacionId: { ...ambito, preparacionId } },
  })
  if (existente) {
    if (existente.huella !== huella) return { estado: "conflicto" } as const
    return { estado: "preparado", clave: existente.idempotencyKey, comprobante: emitirComprobante(existente, secretoActivo()) } as const
  }
  // Sólo la preparación usa este lock global. Read Committed ve el cupo que dejó su predecesora.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('deligo:presupuesto-intentos-invitados', 0))`
  if (!(await bloquearConfigComprasInvitado(tx))) return { estado: "off" } as const
  if (!(await tx.negocio.findUnique({ where: { id: ambito.negocioId }, select: { id: true } }))) return { estado: "no_verificable" } as const
  const secreto = secretoActivo()
  const ahora = await relojDb(tx)
  const recientes = await tx.intentoCompraInvitado.count({
    where: { sesionId: ambito.sesionId, preparadoEn: { gt: new Date(ahora.getTime() - DIA_MS) } },
  })
  if (recientes >= LIMITE_PREPARACIONES_INVITADO) return { estado: "limite" } as const
  await purgarIntentosCompraInvitado(tx, ahora)
  if (await tx.intentoCompraInvitado.count() >= CAPACIDAD_INTENTOS_INVITADO) return { estado: "limite" } as const
  const intento = await tx.intentoCompraInvitado.create({ data: {
    ...ambito, idempotencyKey: randomUUID(), preparacionId, huella, preparadoEn: ahora, venceEn: new Date(ahora.getTime() + VIGENCIA_MS),
  } })
  return { estado: "preparado", clave: intento.idempotencyKey, comprobante: emitirComprobante(intento, secreto) } as const
}

export async function resolverIntentoInvitado(tx: Tx, req: NextRequest, ambito: Ambito, token: string | null) {
  if (!(await bloquearSesionInvitadoParaCompra(tx, req, ambito.sesionId))) return { estado: "no_verificable" } as const
  await bloquearClaveIntentoInvitado(tx, ambito)
  const fila = await bloquearFila(tx, ambito)
  const existente = await buscarCompraInvitada(tx, req, ambito)
  if (existente.estado === "propio") return { estado: "confirmado", pedido: existente.pedido } as const
  const comprobante = leerComprobanteIntento(ambito, token)
  if (existente.estado === "conflicto" || !comprobante || (fila && !mismoComprobante(fila, ambito, comprobante))) {
    return { estado: "no_verificable" } as const
  }
  if (!fila && comprobante.venceEn > await relojDb(tx)) return { estado: "no_verificable" } as const
  if (fila && !fila.cerradoEn) {
    const ahora = await relojDb(tx)
    await tx.intentoCompraInvitado.update({
      where: { negocioId_idempotencyKey: { negocioId: ambito.negocioId, idempotencyKey: ambito.idempotencyKey } },
      data: { cerradoEn: ahora < fila.preparadoEn ? fila.preparadoEn : ahora },
    })
  }
  return { estado: "cerrado_sin_pedido" } as const
}

export const AISLAMIENTO_INTENTO_INVITADO = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }
