// ============================================
// T7-F19-C3-A0 — Verificador de M80 (SOLO LECTURA)
// ============================================
// Comprueba, sin escribir nada, que M80 quedó completa (tablas, triggers habilitados, restricciones validadas) y que
// los datos cumplen las invariantes que las restricciones no pueden expresar solas. Se usa en el test de integración
// y está pensado para correr después de aplicar M80 en una base persistente (TESTING), antes de habilitar A1.
// Incluye el endurecimiento del outbox privado de M81 (C3-A1, F-C3-05), que se publica junto con M80.
// Cada invariante es una consulta que debe devolver 0 filas; los conteos por estado son informativos.

export interface LectorSql {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
}

export const TABLAS_M80 = [
  "adjuntos_chat",
  "limites_actor",
  "operaciones_adjunto_chat",
  "retenciones_pedido",
  "retenciones_elementos",
] as const

export const TRIGGERS_M80 = [
  ["adjuntos_chat", "c3_adjunto_insertar"],
  ["adjuntos_chat", "c3_adjunto_actualizar"],
  ["adjuntos_chat", "c3_adjunto_eliminar_fila"],
  ["chat_mensajes", "c3_mensaje_pedido_inmutable"],
  ["chat_mensajes", "c3_mensaje_proteger_contenido"],
  ["chat_mensajes", "c3_mensaje_proteger_borrado"],
  ["retenciones_pedido", "c3_retencion_insertar"],
  ["retenciones_pedido", "c3_retencion_actualizar"],
  ["retenciones_pedido", "c3_retencion_eliminar_fila"],
  ["retenciones_elementos", "c3_retencion_elemento_insertar"],
  ["retenciones_elementos", "c3_retencion_elemento_inmutable"],
  ["retenciones_elementos", "c3_retencion_elemento_eliminar_fila"],
  ["chat_attachment_deletion_jobs", "c3_job_actualizar"],
  ["chat_attachment_deletion_jobs", "c3_job_eliminar_fila"],
  // M81
  ["chat_attachment_deletion_jobs", "c3_job_insertar"],
  ["adjuntos_chat", "c3_adjunto_borrado_clave"],
] as const

/** Invariantes de datos: cada consulta devuelve las filas que las violan (deben ser 0). */
export const INVARIANTES_M80: ReadonlyArray<{ nombre: string; sql: string }> = [
  {
    nombre: "adjunto_vinculado_a_mensaje_de_otro_pedido",
    sql: `SELECT a."id" FROM "adjuntos_chat" a JOIN "chat_mensajes" m ON m."id" = a."mensajeId"
          WHERE m."pedidoId" <> a."pedidoId"`,
  },
  {
    nombre: "heredado_de_mensaje_de_otro_pedido",
    sql: `SELECT a."id" FROM "adjuntos_chat" a JOIN "chat_mensajes" m ON m."id" = a."mensajeOrigenId"
          WHERE m."pedidoId" <> a."pedidoId"`,
  },
  {
    nombre: "elemento_retenido_de_otro_pedido",
    sql: `SELECT e."id" FROM "retenciones_elementos" e
          LEFT JOIN "chat_mensajes" m ON m."id" = e."mensajeId"
          LEFT JOIN "adjuntos_chat" a ON a."id" = e."adjuntoId"
          JOIN "retenciones_pedido" r ON r."id" = e."retencionId"
          WHERE r."pedidoId" <> e."pedidoId"
             OR (m."id" IS NOT NULL AND m."pedidoId" <> e."pedidoId")
             OR (a."id" IS NOT NULL AND a."pedidoId" <> e."pedidoId")`,
  },
  {
    nombre: "retencion_mayor_a_90_dias",
    sql: `SELECT r."id" FROM "retenciones_pedido" r WHERE r."hasta" > r."desde" + INTERVAL '90 days'`,
  },
  {
    nombre: "token_presentado_en_reposo",
    sql: `SELECT a."id" FROM "adjuntos_chat" a WHERE a."leaseTokenPresentado" IS NOT NULL`,
  },
  {
    nombre: "eliminado_sin_reclamo_de_borrado",
    sql: `SELECT a."id" FROM "adjuntos_chat" a WHERE a."estado" = 'eliminado' AND NOT EXISTS (
            SELECT 1 FROM "chat_attachment_deletion_jobs" j WHERE j."adjuntoId" = a."id" AND j."reclamadoEn" IS NOT NULL)`,
  },
  {
    nombre: "borrado_reclamado_de_adjunto_no_borrable",
    sql: `SELECT j."id" FROM "chat_attachment_deletion_jobs" j JOIN "adjuntos_chat" a ON a."id" = j."adjuntoId"
          WHERE j."reclamadoEn" IS NOT NULL AND a."estado" NOT IN ('eliminando', 'descartado', 'eliminado')`,
  },
  {
    nombre: "job_privado_con_proveedor_publico",
    sql: `SELECT j."id" FROM "chat_attachment_deletion_jobs" j
          WHERE j."adjuntoId" IS NOT NULL AND j."provider" <> 'cloudinary_privado'`,
  },
  // M81: identidad exacta del job privado y un único job por adjunto.
  {
    nombre: "job_privado_con_clave_distinta_del_adjunto",
    sql: `SELECT j."id" FROM "chat_attachment_deletion_jobs" j JOIN "adjuntos_chat" a ON a."id" = j."adjuntoId"
          WHERE j."identifier" IS DISTINCT FROM a."storageKey" OR j."resourceType" <> 'raw'`,
  },
  {
    nombre: "job_huerfano_con_clave_de_adjunto",
    sql: `SELECT j."id" FROM "chat_attachment_deletion_jobs" j
          WHERE j."provider" = 'cloudinary_privado' AND j."adjuntoId" IS NULL
            AND EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."storageKey" = j."identifier")`,
  },
  {
    nombre: "adjunto_con_mas_de_un_job",
    sql: `SELECT j."adjuntoId" FROM "chat_attachment_deletion_jobs" j WHERE j."adjuntoId" IS NOT NULL
          GROUP BY j."adjuntoId" HAVING COUNT(*) > 1`,
  },
]

export interface ResultadoVerificacionM80 {
  ok: boolean
  tablasFaltantes: string[]
  triggersFaltantesODeshabilitados: string[]
  restriccionesSinValidar: string[]
  invariantes: Record<string, number>
  adjuntosPorEstado: Record<string, number>
}

export async function verificarM80(lector: LectorSql): Promise<ResultadoVerificacionM80> {
  const tablas = await lector.$queryRawUnsafe<Array<{ tabla: string }>>(
    `SELECT c."relname" AS tabla FROM pg_class c JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND c."relkind" = 'r' AND c."relname" = ANY($1::text[])`,
    [...TABLAS_M80],
  )
  const presentes = new Set(tablas.map((t) => t.tabla))
  const tablasFaltantes = TABLAS_M80.filter((t) => !presentes.has(t))

  const triggers = await lector.$queryRawUnsafe<Array<{ tabla: string; nombre: string; habilitado: string }>>(
    `SELECT c."relname" AS tabla, t."tgname" AS nombre, t."tgenabled"::text AS habilitado
     FROM pg_trigger t JOIN pg_class c ON c."oid" = t."tgrelid" JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND NOT t."tgisinternal" AND t."tgname" LIKE 'c3\\_%'`,
  )
  const activos = new Set(triggers.filter((t) => t.habilitado === "O").map((t) => `${t.tabla}.${t.nombre}`))
  const triggersFaltantesODeshabilitados = TRIGGERS_M80.map(([tabla, nombre]) => `${tabla}.${nombre}`).filter(
    (clave) => !activos.has(clave),
  )

  const restricciones = await lector.$queryRawUnsafe<Array<{ nombre: string }>>(
    `SELECT con."conname" AS nombre FROM pg_constraint con
     JOIN pg_class c ON c."oid" = con."conrelid" JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND NOT con."convalidated"
       AND (c."relname" = ANY($1::text[]) OR con."conname" LIKE 'chat_attachment_deletion_jobs_%')`,
    [...TABLAS_M80],
  )
  const restriccionesSinValidar = restricciones.map((r) => r.nombre)

  const invariantes: Record<string, number> = {}
  const adjuntosPorEstado: Record<string, number> = {}
  if (tablasFaltantes.length === 0) {
    for (const { nombre, sql } of INVARIANTES_M80) {
      const filas = await lector.$queryRawUnsafe<unknown[]>(sql)
      invariantes[nombre] = filas.length
    }
    const estados = await lector.$queryRawUnsafe<Array<{ estado: string; total: number }>>(
      `SELECT "estado", COUNT(*)::int AS total FROM "adjuntos_chat" GROUP BY "estado"`,
    )
    for (const fila of estados) adjuntosPorEstado[fila.estado] = Number(fila.total)
  }

  const ok =
    tablasFaltantes.length === 0 &&
    triggersFaltantesODeshabilitados.length === 0 &&
    restriccionesSinValidar.length === 0 &&
    Object.values(invariantes).every((n) => n === 0)
  return { ok, tablasFaltantes, triggersFaltantesODeshabilitados, restriccionesSinValidar, invariantes, adjuntosPorEstado }
}
