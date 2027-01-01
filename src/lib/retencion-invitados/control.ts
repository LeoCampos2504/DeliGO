// ============================================
// T7-F19-C7 — Plazos e interruptor de la retención de pedidos invitados
// ============================================
// Nace APAGADO y sin plazos. Nada de la aplicación llama todavía a estas funciones: las va a usar el panel de SuperAdmin (etapa 3).
// Las condiciones las impone la base (M85 y M90): plazos sólo fuera de ACTIVO; ACTIVO sólo desde SIMULACION, con una simulación de menos
// de 24 horas hecha con esos mismos plazos y el registro iniciado; y nunca en Production hasta que otra migración lo habilite.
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

export const leerControl = (db: PrismaClient | Prisma.TransactionClient) => db.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })

async function cambiar(db: PrismaClient, persona: string, accion: string, data: Prisma.RetencionInvitadosControlUpdateInput) {
  if (!persona.trim()) throw new Error("RETENCION_SIN_PERSONA")
  await db.$transaction(async (tx) => {
    // El trigger toma el candado exclusivo: espera al pedido en curso. Cuando esto vuelve, ya no corre ninguna fase con el valor anterior.
    await tx.retencionInvitadosControl.update({ where: { id: 1 }, data: { ...data, actualizadoPor: persona } })
    await tx.auditLog.create({ data: { userId: persona, userType: "superadmin", accion, recurso: "retencion_invitados", recursoId: "1", detalle: JSON.stringify(data) } })
  }, { timeout: 20_000 })
}

/** Cambiar cualquier valor descarta la última simulación. */
export const configurarPlazos = (db: PrismaClient, p: Plazos, persona: string) => cambiar(db, persona, "retencion_invitados.plazos", { ...p })

/** Al volver de APAGADO, no queda ninguna fase en curso ni puede empezar otra. Lo ya confirmado no se deshace. */
export const cambiarModo = (db: PrismaClient, modo: Modo, persona: string) => cambiar(db, persona, "retencion_invitados.modo", { modo })
