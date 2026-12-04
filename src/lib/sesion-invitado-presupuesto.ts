import type { Prisma } from "@prisma/client"

export const LIMITE_SESIONES_MINUTO = 30
export const LIMITE_SESIONES_DIA = 1200
const MINUTO_MS = 60_000
const DIA_MS = 24 * 60 * MINUTO_MS

type Presupuesto = {
  minuto: Date
  emitidasMinuto: number
  dia: Date
  emitidasDia: number
}

// El lock serializa las réplicas. La reserva sólo cuenta si la sesión se confirma en la misma transacción.
export async function reservarEmisionInvitado(tx: Prisma.TransactionClient) {
  const [fila] = await tx.$queryRaw<Presupuesto[]>`
    SELECT "minuto", "emitidasMinuto", "dia", "emitidasDia"
    FROM "presupuesto_sesiones_invitado" WHERE "id" = 1 FOR UPDATE
  `
  if (!fila) throw new Error("Falta el presupuesto de sesiones de invitado")
  const [{ ahora }] = await tx.$queryRaw<Array<{ ahora: Date }>>`SELECT clock_timestamp() AS ahora`
  const ms = ahora.getTime()
  const minuto = Math.max(fila.minuto.getTime(), Math.floor(ms / MINUTO_MS) * MINUTO_MS)
  const dia = Math.max(fila.dia.getTime(), Math.floor(ms / DIA_MS) * DIA_MS)
  const emitidasMinuto = minuto === fila.minuto.getTime() ? fila.emitidasMinuto : 0
  const emitidasDia = dia === fila.dia.getTime() ? fila.emitidasDia : 0
  const esperaHasta = Math.max(
    emitidasMinuto >= LIMITE_SESIONES_MINUTO ? minuto + MINUTO_MS : 0,
    emitidasDia >= LIMITE_SESIONES_DIA ? dia + DIA_MS : 0,
  )
  if (esperaHasta > ms) return { ok: false, esperaSegundos: Math.ceil((esperaHasta - ms) / 1000) } as const

  await tx.presupuestoSesionInvitado.update({
    where: { id: 1 },
    data: { minuto: new Date(minuto), emitidasMinuto: emitidasMinuto + 1, dia: new Date(dia), emitidasDia: emitidasDia + 1 },
    select: { id: true },
  })
  return { ok: true, ahora, purgar: emitidasMinuto === 0 } as const
}
