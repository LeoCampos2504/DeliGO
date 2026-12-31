// ============================================
// T7-F19-C7 — ¿Una transacción confirmada sobrevive a un corte? (H-C7-29, sólo lectura)
// ============================================
// Todo el registro se apoya en eso: si PostgreSQL puede perder lo que ya confirmó, una baja ejecutada o su sobre desaparecen en
// silencio. Se comprueba antes de iniciar, y mientras funciona avisa. Contrato §19.6.
import { Prisma, type PrismaClient } from "@prisma/client"

export type FaltaDeDurabilidad = "FSYNC" | "SYNCHRONOUS_COMMIT" | "FULL_PAGE_WRITES" | "TABLAS_SIN_WAL"

export class SinDurabilidadError extends Error {
  constructor(readonly faltas: FaltaDeDurabilidad[]) { super(`REGISTRO_BASE_SIN_DURABILIDAD: ${faltas.join(", ")}`) }
}

export async function faltasDeDurabilidad(db: PrismaClient): Promise<FaltaDeDurabilidad[]> {
  const [r] = await db.$queryRaw<Array<{ fsync: boolean; commit: boolean; paginas: boolean; tablas: boolean }>>(Prisma.sql`
    SELECT current_setting('fsync') = 'on' AS "fsync", current_setting('full_page_writes') = 'on' AS "paginas",
      -- El valor de esta conexión, y cualquier otro fijado para esta base o para un usuario: el servidor puede entrar con otro.
      current_setting('synchronous_commit') <> 'off' AND NOT EXISTS (
        SELECT 1 FROM pg_db_role_setting s, unnest(s."setconfig") c
        WHERE s."setdatabase" IN (0, (SELECT "oid" FROM pg_database WHERE "datname" = current_database()))
          AND c ~* '^synchronous_commit=' AND c !~* '=(on|true|yes|1|local|remote_write|remote_apply)$') AS "commit",
      NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n."oid" = c."relnamespace"
        WHERE n."nspname" = current_schema() AND c."relkind" = 'r' AND c."relpersistence" <> 'p') AS "tablas"`)
  return [...(r.fsync ? [] : ["FSYNC" as const]), ...(r.commit ? [] : ["SYNCHRONOUS_COMMIT" as const]),
    ...(r.paginas ? [] : ["FULL_PAGE_WRITES" as const]), ...(r.tablas ? [] : ["TABLAS_SIN_WAL" as const])]
}

export async function exigirDurabilidad(db: PrismaClient): Promise<void> {
  const faltas = await faltasDeDurabilidad(db)
  if (faltas.length > 0) throw new SinDurabilidadError(faltas)
}
