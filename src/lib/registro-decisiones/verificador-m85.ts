// ============================================
// T7-F19-C7 — Verificador de M85 a M91 (SOLO LECTURA)
// ============================================
// Comprueba, sin escribir nada, que M85 a M91 quedaron completas (tablas, columnas, restricciones validadas, triggers habilitados y
// el cuerpo exacto de sus funciones, incluidas las tres que reemplaza de M80, M82 y M84), que nació apagada y que los
// datos cumplen las invariantes de las fases y del registro. Cada invariante debe devolver 0 filas.
import type { LectorSql } from "../adjuntos-chat/verificador-m80"

export const TABLAS_M85 = ["registro_control", "intenciones_decision", "registro_decisiones", "retencion_invitados_control", "solicitudes_baja_cuenta",
  "registro_sobres", "registro_copias", "registro_reposiciones", "registro_reposiciones_objetos"] as const
export const COLUMNAS_M85 = ["accesoCerradoEn", "ultimaRevocacionEn", "sanitizadoEn", "desvinculadoEn"] as const

export const TRIGGERS_M85 = [
  ["accesos_pedido_invitado", "c7_acceso_cerrado"],
  ["chat_mensajes", "c7_mensaje_sanitizado"],
  ["claves_recuperacion_invitado", "c7_clave_cerrada"],
  ["clientes", "rd_cuenta_baja"],
  ["denuncias", "c7_denuncia"],
  ["intenciones_decision", "rd_intencion"],
  ["intenciones_decision", "rd_intencion_anulada"],
  ["intenciones_decision", "rd_intencion_permanente"],
  ["pedidos", "c7_sin_repoblar"],
  ["pedidos_invitado", "c7_alta_sin_marcas"],
  ["pedidos_invitado", "c7_marcas"],
  ["pedidos_invitado", "rd_pedido_invitado"],
  ["pedidos_invitado", "rd_vinculacion"],
  ["registro_control", "rd_control"],
  ["registro_control", "rd_control_cambios"],
  ["registro_control", "rd_control_permanente"],
  ["registro_decisiones", "rd_decision"],
  ["registro_decisiones", "rd_decision_permanente"],
  ["registro_copias", "rd_copia_permanente"],
  ["registro_reposiciones", "rd_reposicion"],
  ["registro_reposiciones", "rd_reposicion_permanente"],
  ["registro_reposiciones_objetos", "rd_reposicion_objeto"],
  ["registro_reposiciones_objetos", "rd_reposicion_objeto_permanente"],
  ["registro_sobres", "rd_sobre"],
  ["registro_sobres", "rd_sobre_permanente"],
  ["reservas_canje_invitado", "c7_reserva_cerrada"],
  ["registro_control", "sb_restauracion"],
  ["solicitudes_baja_cuenta", "sb_solicitud"],
  ["solicitudes_baja_cuenta", "sb_solicitud_permanente"],
  ["retencion_invitados_control", "c7_control"],
  ["retencion_invitados_control", "c7_control_activacion"],
  ["retencion_invitados_control", "c7_control_cambios"],
  ["retencion_invitados_control", "c7_control_permanente"],
  ["retenciones_elementos", "rd_retencion_elemento"],
  ["retenciones_pedido", "rd_retencion_alta"],
  ["retenciones_pedido", "rd_retencion_resuelta"],
] as const

/** md5 del cuerpo, con saltos de línea normalizados. Un cambio en una migración posterior exige actualizarlo a conciencia. */
export const FUNCIONES_M85: Readonly<Record<string, string>> = {
  fn_c3_adjunto_actualizar: "e46d47e5d29582ac9aea214c3928f511",
  fn_c3_mensaje_autoria_inmutable: "7cd957e506c658bfdb594e043887e6df",
  fn_c6_pedido_invitado_transicion: "92a13b766393efb38d7d30252d7fc584",
  fn_c7_acceso_cerrado: "f042bb48f05c2d05b60905bc8c2f1472",
  fn_c7_activacion: "d6408af16e39b9e5676ec1bd1c7193df",
  fn_c7_alta_sin_marcas: "9466692a33f1034f93f83d0020a17d5b",
  fn_c7_candado: "f5adb56ed04aaa86a8636bd6c0a3a55c",
  fn_c7_control: "172d390c04c41a293e2063cf100a0cd9",
  fn_c7_control_cambios: "1b78d0e69578626c773332ece5a3d9d2",
  fn_c7_datos_pendientes: "1c89a0dd97f94f966a39f850a5db6f9b",
  fn_c7_denuncia: "92f08703ea565c9529a943e0852c763f",
  fn_c7_impedimento: "ea3a30316eb89efb7f0e5c1b7d8464e3",
  fn_c7_marcas: "b70d0ccecc93bd1536411108950c5526",
  fn_c7_mensaje_sanitizado: "691eb0db9b98cdf6b223fb6ee761cee4",
  fn_c7_motivo_rechazo: "001cc5b444d395ed9dfc7170fb46377a",
  fn_c7_sin_repoblar: "f7cfefcc7984b05c4d53cbce7b6cedac",
  fn_rd_asentar_reposiciones: "7233d277be965f4b83b6e8f4f046dc60",
  fn_rd_aviso_neutro: "21ead9e52b5be118e105f626e2a61d22",
  fn_rd_baja_pendiente: "22fb83d53f587f997fc12aa2bfa8f473",
  fn_rd_candado_irreversible: "8ffbd550da09ea7e04e3b41acecc8e6c",
  fn_rd_control: "021dc21552b67b91a5bb38eb260061d3",
  fn_rd_control_cambios: "b3faf10537c6680c3a5994b461bfae05",
  fn_rd_cuenta_baja: "bb60401b55aceef752c18a29f888f5b8",
  fn_rd_cuerpo_de: "23391591096e5a7d1de988d66d80d8d5",
  fn_rd_decision: "c66421aaf9b083218a5f2fa53d8fd585",
  fn_rd_efecto: "f060fc50d58c9c2602accff8ba44a487",
  fn_rd_evidencia_vencida: "5132e6a3e7749fde5a5bf37a8afad530",
  fn_rd_instancia: "0ffc53ea6c4b82738e8d028e1fecd9e6",
  fn_rd_intencion: "c55e0037dfd69e774e60f7a2f983ee23",
  fn_rd_intencion_anulada: "465ffcd00c6d37914aee690506c92d38",
  fn_rd_iso: "4342eb12cc72e8172386e3451c1d1373",
  fn_rd_pedido_invitado: "9cfbf789f3104b96d47d05e1046e0e6e",
  fn_rd_permanente: "15fc6a659f716d343e7afa489ed8aad2",
  fn_rd_registrar: "b37359cbf8ccd8e70c4ebcd7c6e3aa61",
  fn_rd_reposicion: "423e46a7eb4c78f3c188e90bc401b5b2",
  fn_rd_reposicion_objeto: "6000d7c191bcbd017a938ec6a2244bd5",
  fn_rd_retencion_alta: "133be14878eccef094c70264e8c58b6a",
  fn_rd_retencion_elemento: "a2e4f89c117326792ad7aa7a3fd4aea2",
  fn_rd_retencion_resuelta: "4bc7c0530115a5fcba036d63bc96a373",
  fn_rd_ruta: "4ac99d34e9edec6914f6084e5aa6153e",
  fn_rd_sin_titular: "d5e5c60fae7153cf7eba534a9341f6c2",
  fn_rd_sobre: "b4c036115eb89e61fffa33225bdd22ee",
  fn_rd_vinculacion: "875f27ae4704e789fcf83606801d2677",
  fn_rd_vinculos_de: "6524f3a5c1d735b604d2c8a8bfa3d831",
  fn_sb_restauracion: "ba28805aadfb4c2f88a21a0073d71e32",
  fn_sb_solicitud: "03a349a5c98e08b3ec1b70932ba7c661",
}

const IGUAL_SESION = `"sesionInvitadaId"\\s*:\\s*"(?!anon-)`

export const INVARIANTES_M85: ReadonlyArray<{ nombre: string; sql: string }> = [
  {
    nombre: "acceso_cerrado_con_acceso_o_clave_vigente",
    sql: `SELECT i."pedidoId" FROM "pedidos_invitado" i WHERE i."accesoCerradoEn" IS NOT NULL AND (
            EXISTS (SELECT 1 FROM "accesos_pedido_invitado" a WHERE a."pedidoId" = i."pedidoId" AND a."revocadoEn" IS NULL)
            OR EXISTS (SELECT 1 FROM "claves_recuperacion_invitado" c WHERE c."pedidoId" = i."pedidoId" AND c."estado" = 'ACTIVA'))`,
  },
  {
    nombre: "sanitizado_con_datos_personales",
    // Las mismas categorías que exige la base para marcar la fase B, con la política con que se ejecutó.
    sql: `SELECT i."pedidoId" FROM "pedidos_invitado" i WHERE i."sanitizadoEn" IS NOT NULL AND cardinality("fn_c7_datos_pendientes"(i."pedidoId",
            (SELECT (d."datos" ->> 'enmascararNegocio')::boolean FROM "registro_decisiones" d
             WHERE d."tipo" = 'fase_b' AND d."sujetoId" = i."pedidoId" LIMIT 1))) > 0`,
  },
  {
    nombre: "desvinculado_con_referencia_de_sesion",
    sql: `SELECT i."pedidoId" FROM "pedidos_invitado" i WHERE i."desvinculadoEn" IS NOT NULL AND (
            i."sesionOrigenId" NOT LIKE 'anon-%'
            OR EXISTS (SELECT 1 FROM "accesos_pedido_invitado" a WHERE a."pedidoId" = i."pedidoId")
            OR EXISTS (SELECT 1 FROM "claves_recuperacion_invitado" c WHERE c."pedidoId" = i."pedidoId")
            OR EXISTS (SELECT 1 FROM "chat_mensajes" m WHERE m."pedidoId" = i."pedidoId" AND m."autorTipo" = 'invitado' AND m."autorRef" NOT LIKE 'anon-%')
            OR EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."pedidoId" = i."pedidoId" AND a."autorTipo" = 'invitado' AND a."autorRef" NOT LIKE 'anon-%')
            OR EXISTS (SELECT 1 FROM "audit_logs" l WHERE l."recurso" = 'pedido' AND l."recursoId" = i."pedidoId" AND l."detalle" ~ '${IGUAL_SESION}'))`,
  },
  {
    nombre: "marca_sin_decision",
    sql: `SELECT i."pedidoId" FROM "pedidos_invitado" i CROSS JOIN LATERAL (VALUES ('fase_a', i."accesoCerradoEn"), ('fase_b', i."sanitizadoEn"),
            ('fase_c', i."desvinculadoEn")) f(tipo, en) WHERE f.en IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM "registro_decisiones" d WHERE d."sujetoId" = i."pedidoId" AND d."tipo" = f.tipo)`,
  },
  {
    // Incluye una cuenta eliminada que existe, un vínculo perdido, una fase sin marca o una retención que falta.
    nombre: "decision_sin_su_efecto",
    sql: `SELECT "id" FROM "registro_decisiones" WHERE ("importadaEn" IS NULL OR "reaplicadaEn" IS NOT NULL)
            AND NOT "fn_rd_efecto"("tipo", "sujetoId", "datos", true)`,
  },
  {
    nombre: "decision_con_intencion_de_otra_cosa",
    sql: `SELECT d."id" FROM "registro_decisiones" d JOIN "intenciones_decision" i ON i."id" = d."intencionId" WHERE i."sujetoId" <> d."sujetoId"
            OR i."tipo" <> CASE d."tipo" WHEN 'intencion_anulada' THEN d."datos" ->> 'tipoAnulado' ELSE d."tipo" END`,
  },
  {
    nombre: "solicitud_de_baja_incoherente",
    sql: `SELECT s."id" FROM "solicitudes_baja_cuenta" s JOIN "intenciones_decision" i ON i."id" = s."intencionId" WHERE
            (s."estado" = 'EJECUTADA' AND (i."resultado" IS DISTINCT FROM 'ejecutada' OR EXISTS (SELECT 1 FROM "clientes" c WHERE c."id" = s."clienteId")))
            OR (s."estado" = 'CANCELADA' AND i."resultado" IS DISTINCT FROM 'anulada')`,
  },
  {
    nombre: "cadena_interrumpida",
    sql: `SELECT x."id" FROM (SELECT "id", "secuencia", "cuerpo", "hash", lag("secuencia", 1, 0::bigint) OVER w AS previa,
              lag("hash", 1, repeat('0', 64)::char(64)) OVER w AS "hashPrevio"
            FROM "registro_decisiones" WHERE "secuencia" IS NOT NULL WINDOW w AS (ORDER BY "secuencia")) x
          WHERE x."secuencia" <> x.previa + 1 OR x."hash" <> encode(sha256(convert_to(x."cuerpo", 'UTF8')), 'hex')
             OR (x."cuerpo"::jsonb ->> 'hashAnterior') IS DISTINCT FROM x."hashPrevio"::text`,
  },
  {
    nombre: "cabeza_distinta_de_la_ultima_decision",
    sql: `SELECT c."id" FROM "registro_control" c WHERE c."ultimaSecuencia" <> COALESCE((SELECT max("secuencia") FROM "registro_decisiones"), 0)
            OR (c."ultimaSecuencia" > 0 AND NOT EXISTS (SELECT 1 FROM "registro_decisiones" d WHERE d."secuencia" = c."ultimaSecuencia" AND d."hash" = c."ultimoHash"))`,
  },
  {
    nombre: "exportada_con_hueco_anterior",
    sql: `SELECT d."id" FROM "registro_decisiones" d WHERE d."secuencia" IS NOT NULL AND d."exportadaEn" IS NULL
            AND d."secuencia" < (SELECT max("secuencia") FROM "registro_decisiones" WHERE "exportadaEn" IS NOT NULL)`,
  },
  {
    nombre: "intencion_ejecutada_sin_decision",
    sql: `SELECT i."id" FROM "intenciones_decision" i WHERE i."cerradaEn" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "registro_decisiones" d WHERE d."intencionId" = i."id")`,
  },
  {
    // M89: nada salió sin su original guardado, y el original es de lo que dice.
    nombre: "exportada_sin_su_sobre",
    sql: `SELECT d."decisionId" FROM "registro_decisiones" d CROSS JOIN "registro_control" c LEFT JOIN "registro_sobres" s ON s."ruta" = "fn_rd_ruta"(c."entorno", 'decisiones', d."secuencia"::text)
          WHERE d."exportadaEn" IS NOT NULL AND (s."ruta" IS NULL OR "fn_rd_cuerpo_de"(s."contenido") <> d."cuerpo")
          UNION ALL SELECT i."id" FROM "intenciones_decision" i CROSS JOIN "registro_control" c WHERE i."exportadaEn" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "registro_sobres" s WHERE s."ruta" = "fn_rd_ruta"(c."entorno", 'intenciones', i."id"))`,
  },
  {
    nombre: "reposicion_sin_asentar",
    sql: `SELECT o."ruta" FROM "registro_reposiciones_objetos" o CROSS JOIN "registro_control" c WHERE c."estado" = 'NORMAL' AND c."alteracionEn" IS NULL
            AND o."intentadoEn" IS NOT NULL AND o."resultado" IN ('creado', 'ya_estaba') AND o."asentadoEn" IS NULL`,
  },
]

export interface ResultadoVerificacionM85 {
  ok: boolean
  tablasFaltantes: string[]
  columnasFaltantes: string[]
  restriccionesSinValidar: string[]
  triggersFaltantesODeshabilitados: string[]
  funcionesDistintas: string[]
  invariantes: Record<string, number>
  /** Como nace: modo APAGADO, sin plazos, sin exigir intención y con el registro sin iniciar. */
  apagadoPorDefecto: boolean
  /** `evidenciaVencida`: contenido enmascarado que ninguna retención protege desde hace más de 48 h. */
  pendientes: { sinSellar: number; sinExportar: number; intencionesAbiertas: number; evidenciaVencida: number }
}

export async function verificarM85(lector: LectorSql): Promise<ResultadoVerificacionM85> {
  const lista = async (sql: string, ...v: unknown[]) => (await lector.$queryRawUnsafe<Array<{ x: string }>>(sql, ...v)).map((f) => f.x)
  const faltan = (esperados: readonly string[], presentes: string[]) => esperados.filter((e) => !presentes.includes(e))

  const tablasFaltantes = faltan(TABLAS_M85, await lista(
    `SELECT c."relname"::text AS x FROM pg_class c JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND c."relkind" = 'r' AND c."relname" = ANY($1::text[])`, [...TABLAS_M85]))
  const columnasFaltantes = faltan(COLUMNAS_M85, await lista(
    `SELECT "column_name"::text AS x FROM information_schema.columns
     WHERE "table_schema" = current_schema() AND "table_name" = 'pedidos_invitado' AND "column_name" = ANY($1::text[])`, [...COLUMNAS_M85]))
  const restriccionesSinValidar = await lista(
    `SELECT con."conname"::text AS x FROM pg_constraint con JOIN pg_class c ON c."oid" = con."conrelid" JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND NOT con."convalidated" AND c."relname" = ANY($1::text[])`, [...TABLAS_M85, "pedidos_invitado"])
  const triggersFaltantesODeshabilitados = faltan(TRIGGERS_M85.map((t) => t.join(".")), await lista(
    `SELECT c."relname" || '.' || t."tgname" AS x FROM pg_trigger t JOIN pg_class c ON c."oid" = t."tgrelid" JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = current_schema() AND t."tgenabled" = 'O' AND (t."tgname" LIKE 'c7\\_%' OR t."tgname" LIKE 'rd\\_%' OR t."tgname" LIKE 'sb\\_%')`))
  const cuerpos = await lista(
    `SELECT p."proname" || ':' || md5(replace(p."prosrc", chr(13), '')) AS x FROM pg_proc p JOIN pg_namespace n ON n."oid" = p."pronamespace"
     WHERE n."nspname" = current_schema() AND p."proname" = ANY($1::text[])`, Object.keys(FUNCIONES_M85))
  const funcionesDistintas = Object.entries(FUNCIONES_M85).filter(([f, md5]) => !cuerpos.includes(`${f}:${md5}`)).map(([f]) => f)

  const invariantes: Record<string, number> = {}
  let apagadoPorDefecto = false
  const pendientes = { sinSellar: 0, sinExportar: 0, intencionesAbiertas: 0, evidenciaVencida: 0 }
  if (tablasFaltantes.length === 0 && columnasFaltantes.length === 0) {
    for (const { nombre, sql } of INVARIANTES_M85) invariantes[nombre] = (await lector.$queryRawUnsafe<unknown[]>(sql)).length
    const [e] = await lector.$queryRawUnsafe<Array<{ apagado: boolean; sellar: number; exportar: number; abiertas: number; vencida: number }>>(
      `SELECT (r."modo" = 'APAGADO' AND r."diasAcceso" IS NULL AND r."diasDatos" IS NULL AND r."diasVinculos" IS NULL AND r."diasAuditoria" IS NULL
                AND r."enmascararNegocio" IS NULL AND NOT c."exigirIntencion" AND c."iniciadoEn" IS NULL AND c."estado" = 'NORMAL') AS apagado,
              (SELECT COUNT(*)::int FROM "registro_decisiones" WHERE "secuencia" IS NULL) AS sellar,
              (SELECT COUNT(*)::int FROM "registro_decisiones" WHERE "exportadaEn" IS NULL) AS exportar,
              (SELECT COUNT(*)::int FROM "intenciones_decision" WHERE "cerradaEn" IS NULL) AS abiertas,
              "fn_rd_evidencia_vencida"(INTERVAL '48 hours')::int AS vencida
       FROM "retencion_invitados_control" r, "registro_control" c`)
    apagadoPorDefecto = e?.apagado === true
    pendientes.sinSellar = Number(e?.sellar ?? 0)
    pendientes.sinExportar = Number(e?.exportar ?? 0)
    pendientes.intencionesAbiertas = Number(e?.abiertas ?? 0)
    pendientes.evidenciaVencida = Number(e?.vencida ?? 0)
  }
  const ok = [tablasFaltantes, columnasFaltantes, restriccionesSinValidar, triggersFaltantesODeshabilitados, funcionesDistintas].every((l) => l.length === 0)
    && Object.values(invariantes).every((n) => n === 0)
  return { ok, tablasFaltantes, columnasFaltantes, restriccionesSinValidar, triggersFaltantesODeshabilitados, funcionesDistintas, invariantes, apagadoPorDefecto, pendientes }
}
