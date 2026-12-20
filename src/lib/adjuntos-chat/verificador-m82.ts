// ============================================
// T7-F19-C3-C — Verificador de M82 (SOLO LECTURA)
// ============================================
// Comprueba, sin escribir nada, que M82 quedó completa en chat_mensajes (columnas, restricciones validadas, índices,
// trigger habilitado) y que los datos cumplen las invariantes de autoría. Se usa en el test de integración y está
// pensado para correr después de aplicar M82 en una base persistente (TESTING), antes de habilitar el chat invitado.
// Cada invariante es una consulta que debe devolver 0 filas; los conteos son informativos.
import type { LectorSql } from "./verificador-m80"

export const COLUMNAS_M82 = [
  "autorInvitado",
  "enmascaradoEn",
  "autorTipo",
  "autorRef",
  "claveIdempotencia",
  "huellaIdempotencia",
] as const

export const RESTRICCIONES_M82 = [
  "chat_mensajes_autorInvitado_check",
  "chat_mensajes_autorTipo_check",
  "chat_mensajes_autor_check",
  "chat_mensajes_idempotencia_check",
] as const

export const INDICES_M82 = ["chat_mensajes_idempotencia_key", "chat_mensajes_autorTipo_autorRef_fecha_idx"] as const

export const TRIGGER_M82 = "c3_mensaje_autoria_inmutable"

/** Invariantes de datos: cada consulta devuelve las filas que las violan (deben ser 0). */
export const INVARIANTES_M82: ReadonlyArray<{ nombre: string; sql: string }> = [
  {
    nombre: "autoria_invitada_fuera_del_comprador",
    sql: `SELECT m."id" FROM "chat_mensajes" m WHERE m."autorInvitado" AND m."remitente" <> 'cliente'`,
  },
  {
    nombre: "autor_invitado_en_pedido_de_cuenta_no_vinculado",
    // Un mensaje invitado nace en un pedido sin cuenta; si el pedido tiene cuenta, sólo por la vinculación de C6, que
    // NO fija clienteId en el mensaje (la autoría invitada se conserva; M84 sólo asocia borradoConClienteId) y deja
    // pedidos_invitado.vinculadoClienteId igual a la cuenta del pedido. La columna se lee con to_jsonb para que el
    // verificador siga funcionando antes de M84: sin ella, todo mensaje así cuenta como violación (semántica de M82).
    sql: `SELECT m."id" FROM "chat_mensajes" m JOIN "pedidos" p ON p."id" = m."pedidoId"
          WHERE m."autorTipo" = 'invitado' AND p."clienteId" IS NOT NULL AND m."clienteId" IS NULL
            AND NOT EXISTS (SELECT 1 FROM "pedidos_invitado" i WHERE i."pedidoId" = p."id"
                            AND to_jsonb(i) ->> 'vinculadoClienteId' = p."clienteId")`,
  },
  {
    // Con la cuenta eliminada clienteId queda null (enmascarado); con clienteId, siempre la cuenta autora.
    nombre: "autor_cliente_distinto_de_clienteId",
    sql: `SELECT m."id" FROM "chat_mensajes" m
          WHERE m."autorTipo" = 'cliente' AND m."clienteId" IS NOT NULL AND m."clienteId" <> m."autorRef"`,
  },
  {
    nombre: "huella_mal_formada",
    sql: `SELECT m."id" FROM "chat_mensajes" m
          WHERE m."huellaIdempotencia" IS NOT NULL AND m."huellaIdempotencia" !~ '^[0-9a-f]{64}$'`,
  },
  {
    nombre: "enmascarado_con_contenido_de_cuenta_activa",
    sql: `SELECT m."id" FROM "chat_mensajes" m WHERE m."enmascaradoEn" IS NOT NULL AND m."clienteId" IS NOT NULL`,
  },
]

export interface ResultadoVerificacionM82 {
  ok: boolean
  columnasFaltantes: string[]
  restriccionesFaltantesOSinValidar: string[]
  indicesFaltantes: string[]
  triggerActivo: boolean
  invariantes: Record<string, number>
  mensajes: { total: number; invitados: number; enmascarados: number; conClave: number; compatibilidadSinMarca: number }
}

export async function verificarM82(lector: LectorSql): Promise<ResultadoVerificacionM82> {
  const columnas = await lector.$queryRawUnsafe<Array<{ nombre: string }>>(
    `SELECT "column_name" AS nombre FROM information_schema.columns
     WHERE "table_schema" = current_schema() AND "table_name" = 'chat_mensajes' AND "column_name" = ANY($1::text[])`,
    [...COLUMNAS_M82],
  )
  const presentes = new Set(columnas.map((c) => c.nombre))
  const columnasFaltantes = COLUMNAS_M82.filter((c) => !presentes.has(c))

  const restricciones = await lector.$queryRawUnsafe<Array<{ nombre: string }>>(
    `SELECT con."conname" AS nombre FROM pg_constraint con
     JOIN pg_class c ON c."oid" = con."conrelid" JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND c."relname" = 'chat_mensajes' AND con."convalidated"
       AND con."conname" = ANY($1::text[])`,
    [...RESTRICCIONES_M82],
  )
  const validadas = new Set(restricciones.map((r) => r.nombre))
  const restriccionesFaltantesOSinValidar = RESTRICCIONES_M82.filter((r) => !validadas.has(r))

  const indices = await lector.$queryRawUnsafe<Array<{ nombre: string }>>(
    `SELECT i."relname" AS nombre FROM pg_index x
     JOIN pg_class i ON i."oid" = x."indexrelid" JOIN pg_class t ON t."oid" = x."indrelid"
     JOIN pg_namespace n ON n."oid" = t."relnamespace"
     WHERE n."nspname" = current_schema() AND t."relname" = 'chat_mensajes' AND x."indisvalid"
       AND i."relname" = ANY($1::text[])`,
    [...INDICES_M82],
  )
  const indicesPresentes = new Set(indices.map((i) => i.nombre))
  const indicesFaltantes = INDICES_M82.filter((i) => !indicesPresentes.has(i))

  const triggers = await lector.$queryRawUnsafe<Array<{ habilitado: string }>>(
    `SELECT t."tgenabled"::text AS habilitado FROM pg_trigger t
     JOIN pg_class c ON c."oid" = t."tgrelid" JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND c."relname" = 'chat_mensajes' AND t."tgname" = $1`,
    TRIGGER_M82,
  )
  const triggerActivo = triggers.some((t) => t.habilitado === "O")

  const invariantes: Record<string, number> = {}
  const mensajes = { total: 0, invitados: 0, enmascarados: 0, conClave: 0, compatibilidadSinMarca: 0 }
  if (columnasFaltantes.length === 0) {
    for (const { nombre, sql } of INVARIANTES_M82) {
      const filas = await lector.$queryRawUnsafe<unknown[]>(sql)
      invariantes[nombre] = filas.length
    }
    const [c] = await lector.$queryRawUnsafe<Array<Record<keyof typeof mensajes, number>>>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE "autorInvitado")::int AS invitados,
              COUNT(*) FILTER (WHERE "enmascaradoEn" IS NOT NULL)::int AS enmascarados,
              COUNT(*) FILTER (WHERE "claveIdempotencia" IS NOT NULL)::int AS "conClave",
              COUNT(*) FILTER (WHERE "remitente" = 'cliente' AND "clienteId" IS NULL AND NOT "autorInvitado"
                                 AND "enmascaradoEn" IS NULL)::int AS "compatibilidadSinMarca"
       FROM "chat_mensajes"`,
    )
    for (const k of Object.keys(mensajes) as Array<keyof typeof mensajes>) mensajes[k] = Number(c?.[k] ?? 0)
  }

  const ok =
    columnasFaltantes.length === 0 &&
    restriccionesFaltantesOSinValidar.length === 0 &&
    indicesFaltantes.length === 0 &&
    triggerActivo &&
    Object.values(invariantes).every((n) => n === 0)
  return { ok, columnasFaltantes, restriccionesFaltantesOSinValidar, indicesFaltantes, triggerActivo, invariantes, mensajes }
}
