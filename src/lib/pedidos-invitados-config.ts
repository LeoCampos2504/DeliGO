import type { Prisma } from "@prisma/client"
import { PLATFORM_CONFIG_KEY } from "@/lib/platform-settings"

type Lector = Pick<Prisma.TransactionClient, "configPlataforma">

export async function pedidosInvitadosHabilitados(db: Lector): Promise<boolean> {
  const config = await db.configPlataforma.findUnique({
    where: { clave: PLATFORM_CONFIG_KEY },
    select: { pedidosInvitadosHabilitados: true },
  })
  return config?.pedidosInvitadosHabilitados === true
}

// La creación nueva debe consultar el flag dentro de su transacción, después de resolver el replay.
export async function bloquearConfigComprasInvitado(tx: Prisma.TransactionClient): Promise<boolean> {
  const [config] = await tx.$queryRaw<Array<{ habilitados: boolean }>>`
    SELECT "pedidosInvitadosHabilitados" AS habilitados
    FROM "config_plataforma" WHERE clave = ${PLATFORM_CONFIG_KEY} FOR SHARE
  `
  return config?.habilitados === true
}

export async function cambiarComprasInvitado(
  tx: Prisma.TransactionClient,
  input: { adminId: string; desde: boolean; hasta: boolean }
) {
  const [config] = await tx.$queryRaw<Array<{ id: string; habilitados: boolean }>>`
    SELECT id, "pedidosInvitadosHabilitados" AS habilitados
    FROM "config_plataforma" WHERE clave = ${PLATFORM_CONFIG_KEY} FOR UPDATE
  `
  if (!config) return { kind: "sin-configuracion" } as const
  if (config.habilitados !== input.desde) return { kind: "conflicto", habilitados: config.habilitados } as const
  if (input.desde === input.hasta) return { kind: "ok", habilitados: input.hasta, cambio: false } as const

  await tx.configPlataforma.update({
    where: { id: config.id },
    data: { pedidosInvitadosHabilitados: input.hasta },
    select: { id: true },
  })
  await tx.auditLog.create({
    data: {
      userId: input.adminId,
      userType: "superadmin",
      accion: "platform.pedidos_invitados_habilitacion_cambiada",
      recurso: "config_plataforma",
      recursoId: config.id,
      detalle: JSON.stringify({ desde: input.desde, hasta: input.hasta }),
    },
    select: { id: true },
  })
  return { kind: "ok", habilitados: input.hasta, cambio: true } as const
}
