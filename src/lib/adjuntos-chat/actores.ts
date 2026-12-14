// T7-F19-C3-A1: autoridad de cada familia de actores, revalidada DENTRO de cada transacción de la subida (§3.9.1).
// Orden de bloqueo: pedidos FOR UPDATE (lo toma autoridad.ts antes de llamar) → negocios FOR SHARE (actores del
// negocio) → filas de autoridad del actor FOR SHARE → limites_actor FOR UPDATE (autoridad.ts) → adjuntos.
// Las revocaciones escriben esas filas (cierre de sesión: DELETE de sesiones; revocación de terminal o de su sesión:
// UPDATE revokedAt; baja de cuenta operativa o empleado: UPDATE activo/eliminado; cambio de área: UPDATE del
// empleado; suspensión del negocio: UPDATE de negocios), así que esperan a la transacción en curso o la hacen fallar.
import { Prisma } from "@prisma/client"
import { hashSessionToken, OPERATIONAL_SESSION_USER_TYPE } from "@/lib/auth"
import { resolveAreaOperativaEfectiva } from "@/lib/area-operativa"
import { parseStoredGrant } from "@/lib/operaciones-terminal-permissions"
import { PYR_ACTIVE_ESTADOS_NO_MESA } from "@/lib/order-transitions"

export type Tx = Prisma.TransactionClient
export type AutorTipoSubida = "cliente" | "negocio" | "pyr_terminal" | "pyr_personal"

export type PedidoBloqueado = {
  id: string
  negocioId: string
  clienteId: string | null
  estado: string
  metodoEntrega: string
  negocioNombre: string
  clienteNombre: string | null
}

export type AutoridadSubida = {
  autorTipo: AutorTipoSubida
  autorRef: string
  /** Negocio del actor (familias del negocio); el límite diario de 200 es por negocio. */
  negocioId: string | null
  remitente: "cliente" | "vendedor"
  /** Bloquea y comprueba las filas de autoridad; false si el acceso ya no existe. */
  revalidar(tx: Tx, pedido: PedidoBloqueado): Promise<boolean>
}

const ESTADOS_PYR = new Set<string>(PYR_ACTIVE_ESTADOS_NO_MESA)

async function existe(tx: Tx, consulta: Prisma.Sql): Promise<boolean> {
  const filas = await tx.$queryRaw<Array<{ ok: number }>>(consulta)
  return filas.length > 0
}

async function sesionCuenta(tx: Tx, token: string, userId: string, userType: string): Promise<boolean> {
  const hash = hashSessionToken(token)
  return existe(tx, Prisma.sql`
    SELECT 1 AS ok FROM "sesiones"
    WHERE "token" IN (${hash}, ${token}) AND "userId" = ${userId} AND "userType" = ${userType}
      AND "expiresAt" > (now() AT TIME ZONE 'UTC')
    FOR SHARE`)
}

async function negocioCompartido(tx: Tx, negocioId: string, extra: "ninguno" | "terminal" | "personal"): Promise<boolean> {
  if (extra === "ninguno") return existe(tx, Prisma.sql`SELECT 1 AS ok FROM "negocios" WHERE "id" = ${negocioId} FOR SHARE`)
  if (extra === "terminal") {
    return existe(tx, Prisma.sql`
      SELECT 1 AS ok FROM "negocios" WHERE "id" = ${negocioId} AND "aprobado" = true AND "suspendido" = false FOR SHARE`)
  }
  return existe(tx, Prisma.sql`
    SELECT 1 AS ok FROM "negocios"
    WHERE "id" = ${negocioId} AND "aprobado" = true AND "suspendido" = false AND "empleadosActivos" = true FOR SHARE`)
}

function chatCuentaEscribible(p: PedidoBloqueado): boolean {
  return p.metodoEntrega !== "mesa" && p.estado !== "entregado" && p.estado !== "cancelado"
}

function chatPyrEscribible(p: PedidoBloqueado, negocioId: string): boolean {
  return p.negocioId === negocioId && p.metodoEntrega !== "mesa" && ESTADOS_PYR.has(p.estado)
}

/** Cliente o dueño con sesión de cuenta (misma regla que verifyChatAccess y el POST de texto). */
export function autoridadCuenta(p: { token: string; userId: string; userType: "cliente" | "negocio" }): AutoridadSubida {
  if (p.userType === "cliente") {
    return {
      autorTipo: "cliente",
      autorRef: p.userId,
      negocioId: null,
      remitente: "cliente",
      async revalidar(tx, pedido) {
        if (!chatCuentaEscribible(pedido) || pedido.clienteId !== p.userId) return false
        if (!(await sesionCuenta(tx, p.token, p.userId, "cliente"))) return false
        return existe(tx, Prisma.sql`SELECT 1 AS ok FROM "clientes" WHERE "id" = ${p.userId} FOR SHARE`)
      },
    }
  }
  return {
    autorTipo: "negocio",
    autorRef: p.userId,
    negocioId: p.userId,
    remitente: "vendedor",
    async revalidar(tx, pedido) {
      if (!chatCuentaEscribible(pedido) || pedido.negocioId !== p.userId) return false
      if (!(await negocioCompartido(tx, p.userId, "ninguno"))) return false
      return sesionCuenta(tx, p.token, p.userId, "negocio")
    },
  }
}

/** Terminal Operativa con scope pyr.mensajes.responder (misma regla que resolveTerminalSession). */
export function autoridadTerminal(p: { tokenHash: string; terminalId: string; negocioId: string }): AutoridadSubida {
  return {
    autorTipo: "pyr_terminal",
    autorRef: p.terminalId,
    negocioId: p.negocioId,
    remitente: "vendedor",
    async revalidar(tx, pedido) {
      if (!chatPyrEscribible(pedido, p.negocioId)) return false
      if (!(await negocioCompartido(tx, p.negocioId, "terminal"))) return false
      const terminal = await tx.$queryRaw<Array<{ areas: string; scopes: string }>>(Prisma.sql`
        SELECT "areas", "scopes" FROM "terminales_salon"
        WHERE "id" = ${p.terminalId} AND "negocioId" = ${p.negocioId} AND "revokedAt" IS NULL AND "estado" = 'activo'
        FOR SHARE`)
      if (terminal.length !== 1) return false
      const grant = parseStoredGrant(terminal[0].areas, terminal[0].scopes)
      if (!grant.areas.includes("pyr") || !grant.scopes.includes("pyr.mensajes.responder")) return false
      return existe(tx, Prisma.sql`
        SELECT 1 AS ok FROM "sesiones_terminal_salon"
        WHERE "tokenHash" = ${p.tokenHash} AND "terminalSalonId" = ${p.terminalId} AND "revokedAt" IS NULL
          AND "expiresAt" > (now() AT TIME ZONE 'UTC')
        FOR SHARE`)
    },
  }
}

/** Cuenta operativa personal con área efectiva PyR (misma regla que resolveOperativoAreaForSlug(…, "pyr")). */
export function autoridadPersonal(p: { token: string; cuentaId: string; empleadoId: string; negocioId: string }): AutoridadSubida {
  return {
    autorTipo: "pyr_personal",
    autorRef: p.cuentaId,
    negocioId: p.negocioId,
    remitente: "vendedor",
    async revalidar(tx, pedido) {
      if (!chatPyrEscribible(pedido, p.negocioId)) return false
      if (!(await negocioCompartido(tx, p.negocioId, "personal"))) return false
      if (!(await sesionCuenta(tx, p.token, p.cuentaId, OPERATIONAL_SESSION_USER_TYPE))) return false
      const cuenta = await existe(tx, Prisma.sql`
        SELECT 1 AS ok FROM "cuentas_operativas" WHERE "id" = ${p.cuentaId} AND "activo" = true AND "eliminado" = false
        FOR SHARE`)
      if (!cuenta) return false
      const empleado = await tx.$queryRaw<Array<{ areaOperativa: string | null; rol: string | null }>>(Prisma.sql`
        SELECT "areaOperativa", "rol" FROM "empleados"
        WHERE "id" = ${p.empleadoId} AND "cuentaOperativaId" = ${p.cuentaId} AND "negocioId" = ${p.negocioId}
          AND "activo" = true AND "eliminado" = false
        FOR SHARE`)
      if (empleado.length !== 1) return false
      return resolveAreaOperativaEfectiva({ areaOperativa: empleado[0].areaOperativa, rol: empleado[0].rol }) === "pyr"
    },
  }
}
