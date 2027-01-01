// ============================================
// T7-F19-C7 — Plazos e interruptor de la retención de pedidos invitados
// ============================================
// Nace APAGADO y sin plazos. Sólo lo usa el panel de SuperAdmin (src/app/api/superadmin/retencion-invitados).
// Las condiciones las impone la base (M85, M90 y M91): plazos sólo fuera de ACTIVO; ACTIVO sólo desde SIMULACION, con una simulación de menos
// de 24 horas hecha con esa misma versión de la configuración y el registro iniciado; y nunca en Production hasta que otra migración lo habilite.
import { Prisma, type PrismaClient } from "@prisma/client"

export const MODOS = ["APAGADO", "SIMULACION", "ACTIVO"] as const
export type Modo = (typeof MODOS)[number]

/** Días desde el cierre del pedido; `diasAuditoria`, desde la última revocación de un acceso. null: sin definir. */
export interface Plazos {
  diasAcceso: number | null
  diasDatos: number | null
  diasVinculos: number | null
  diasAuditoria: number | null
  /** Qué hacer con los mensajes del negocio y de PyR al retirar los datos (D-C7-6). */
  enmascararNegocio: boolean | null
}

type Db = PrismaClient | Prisma.TransactionClient
export const leerControl = (db: Db) => db.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })
export type Control = Awaited<ReturnType<typeof leerControl>>

/** Otra persona cambió la configuración o el modo después de que esta los vio. */
export class RetencionCambiadaError extends Error {
  constructor() { super("RETENCION_CAMBIADA") }
}

interface Opciones { motivo?: string; ip?: string }

async function cambiar(db: PrismaClient, persona: string, accion: string, o: Opciones, data: Prisma.RetencionInvitadosControlUpdateInput, vigente: (c: Control) => boolean) {
  if (!persona.trim()) throw new Error("RETENCION_SIN_PERSONA")
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT 1 FROM "retencion_invitados_control" WHERE "id" = 1 FOR UPDATE`)
    const antes = await leerControl(tx)
    if (!vigente(antes)) throw new RetencionCambiadaError()
    // El trigger toma el candado exclusivo: espera al pedido en curso. Cuando esto vuelve, ya no corre ninguna fase con el valor anterior.
    const despues = await tx.retencionInvitadosControl.update({ where: { id: 1 }, data: { ...data, actualizadoPor: persona } })
    const previo = Object.fromEntries(Object.keys(data).map((k) => [k, antes[k as keyof Control]]))
    await tx.auditLog.create({
      data: {
        userId: persona, userType: "superadmin", accion, recurso: "retencion_invitados", recursoId: "1", ip: o.ip ?? "",
        detalle: JSON.stringify({ ...data, antes: previo, version: despues.version, motivo: o.motivo ?? null }),
      },
    })
  }, { timeout: 20_000 })
}

/** Cambiar cualquier valor descarta la última simulación. `version`: la que vio quien los cambia. */
export const configurarPlazos = (db: PrismaClient, p: Plazos, persona: string, o: Opciones & { version?: number } = {}) =>
  cambiar(db, persona, "retencion_invitados.plazos", o, { ...p }, (c) => o.version === undefined || c.version === o.version)

/**
 * Al volver de APAGADO, no queda ninguna fase en curso ni puede empezar otra. Lo ya confirmado no se deshace.
 * `desde` y `version`: lo que vio quien lo cambia. Apagar no los mira: nunca se rechaza por llegar tarde.
 */
export const cambiarModo = (db: PrismaClient, modo: Modo, persona: string, o: Opciones & { desde?: Modo; version?: number } = {}) =>
  cambiar(db, persona, "retencion_invitados.modo", o, { modo },
    (c) => modo === "APAGADO" || ((o.desde === undefined || c.modo === o.desde) && (o.version === undefined || c.version === o.version)))
