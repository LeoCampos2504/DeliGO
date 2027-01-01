// ============================================
// T7-F19-C7 — Qué le toca a cada pedido invitado y por qué todavía no
// ============================================
// Una sola consulta para la simulación, la selección y la comprobación bajo bloqueo: las tres responden lo mismo. Sólo lee.
// La hora es la de la base y el cálculo es el mismo que vuelve a hacer el trigger de M85 antes de aceptar la marca.
import { Prisma, type PrismaClient } from "@prisma/client"
import { leerControl, type Control } from "./control"
import type { Fase, Tx } from "./fases"

export type Motivo =
  | "lista"
  | "pedido_abierto" // sin cierre no hay desde cuándo contar: se informa, nunca se cierra solo (D-C7-7)
  | "sin_fecha_de_cierre"
  | "sin_plazo" // faltan los plazos o la política sobre los mensajes del negocio
  | "en_plazo"
  | "retenido" // una retención vigente o en gracia; con F19-D, también una restricción (fn_c7_impedimento)
  | "denunciado" // tiene una denuncia posterior a su última retención, o nunca tuvo una: nadie decidió todavía qué evidencia conservar
  | "adjunto_pendiente" // queda un archivo sin borrar: la fase B no se adelanta al almacén

export interface Situacion { pedidoId: string; fase: Fase; motivo: Motivo; modo: string; enmascararNegocio: boolean | null }

const consulta = (filtro: Prisma.Sql) => Prisma.sql`
  SELECT s."pedidoId", s."fase", s."modo", s."enmascararNegocio", s."cierre", CASE
    WHEN s."estado" NOT IN ('entregado', 'cancelado') THEN 'pedido_abierto'
    WHEN s."cierre" IS NULL THEN 'sin_fecha_de_cierre'
    WHEN s."vence" IS NULL THEN 'sin_plazo'
    WHEN s."vence" > "fn_c3_ahora_utc"() THEN 'en_plazo'
    WHEN "fn_c7_impedimento"(s."pedidoId", s."fase") = 'DELIGO_C7_DENUNCIA_SIN_RETENCION' THEN 'denunciado'
    WHEN "fn_c7_impedimento"(s."pedidoId", s."fase") IS NOT NULL THEN 'retenido'
    WHEN s."fase" = 'fase_b' AND (
      EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."pedidoId" = s."pedidoId" AND a."estado" NOT IN ('rechazado', 'eliminado'))
      OR EXISTS (SELECT 1 FROM "chat_mensajes" m WHERE m."pedidoId" = s."pedidoId" AND (m."imagenUrl" IS NOT NULL OR m."archivoUrl" IS NOT NULL)
        AND (m."autorInvitado" OR (s."enmascararNegocio" AND m."remitente" <> 'cliente')))) THEN 'adjunto_pendiente'
    ELSE 'lista' END AS "motivo"
  FROM (
    SELECT f.*, CASE f."fase"
      WHEN 'fase_a' THEN f."cierre" + make_interval(days => f."diasAcceso")
      WHEN 'fase_b' THEN CASE WHEN f."enmascararNegocio" IS NOT NULL THEN f."cierre" + make_interval(days => f."diasDatos") END
      ELSE CASE WHEN f."diasVinculos" IS NOT NULL AND f."diasAuditoria" IS NOT NULL THEN
        GREATEST(f."cierre" + make_interval(days => f."diasVinculos"), f."ultimaRevocacionEn" + make_interval(days => f."diasAuditoria")) END
      END AS "vence"
    FROM (
      SELECT i."pedidoId", i."ultimaRevocacionEn", p."estado",
        CASE p."estado" WHEN 'entregado' THEN p."entregadoFecha" WHEN 'cancelado' THEN p."canceladoFecha" END AS "cierre",
        CASE WHEN i."accesoCerradoEn" IS NULL THEN 'fase_a' WHEN i."sanitizadoEn" IS NULL THEN 'fase_b' ELSE 'fase_c' END AS "fase",
        c."modo", c."enmascararNegocio", c."diasAcceso", c."diasDatos", c."diasVinculos", c."diasAuditoria"
      FROM "pedidos_invitado" i JOIN "pedidos" p ON p."id" = i."pedidoId" JOIN "retencion_invitados_control" c ON c."id" = 1
      WHERE i."desvinculadoEn" IS NULL AND ${filtro}
    ) f
  ) s`

/** Situación de un pedido. null: no es invitado, no existe o ya terminó las tres fases. */
export async function situacionDe(cliente: PrismaClient | Tx, pedidoId: string): Promise<Situacion | null> {
  const [f] = await cliente.$queryRaw<Situacion[]>(consulta(Prisma.sql`i."pedidoId" = ${pedidoId}`))
  return f ?? null
}

/** Los próximos pedidos con una fase lista, del cierre más viejo al más nuevo. `menos`: los que esta corrida ya intentó sin éxito. */
export async function pedidosListos(db: PrismaClient, limite: number, menos: readonly string[] = []): Promise<Situacion[]> {
  return db.$queryRaw<Situacion[]>(Prisma.sql`
    SELECT * FROM (${consulta(Prisma.sql`NOT (i."pedidoId" = ANY(${[...menos]}::text[]))`)}) x
    WHERE x."motivo" = 'lista' ORDER BY x."cierre", x."pedidoId" LIMIT ${limite}::int`)
}

export type Conteo = Partial<Record<Fase, Partial<Record<Motivo, number>>>>

/**
 * Cuántos pedidos hay en cada fase y motivo, y con qué configuración se contaron: las dos lecturas ven la misma foto de la base. En una
 * transacción de sólo lectura: la base rechazaría cualquier escritura.
 */
export async function contarSituaciones(db: PrismaClient): Promise<{ control: Control; conteo: Conteo }> {
  const { control, filas } = await db.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`)
    const control = await leerControl(tx)
    const filas = await tx.$queryRaw<Array<{ fase: Fase; motivo: Motivo; n: number }>>(Prisma.sql`
      SELECT x."fase", x."motivo", count(*)::int AS "n" FROM (${consulta(Prisma.sql`true`)}) x GROUP BY 1, 2 ORDER BY 1, 2`)
    return { control, filas }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 })
  const conteo: Conteo = {}
  for (const f of filas) (conteo[f.fase] ??= {})[f.motivo] = f.n
  return { control, conteo }
}
