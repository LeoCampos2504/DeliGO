-- ============================================
-- T7-F18-B/C/D — verificador de la migración 20261203120000_t7_f18_bcd_cobertura_comercial
-- ============================================
-- SOLO LECTURA: corre dentro de una transacción READ ONLY y termina con
-- ROLLBACK. No imprime coordenadas, direcciones ni datos personales: sólo
-- metadatos, conteos y una huella (md5) de las ubicaciones de los negocios.
--
-- Uso (operador, con la URL de la base objetivo; nunca imprimirla):
--   psql "$URL" -v ON_ERROR_STOP=1 -X -f scripts/qa/t7-f18-bcd-verificar-migracion.sql
--
-- La sección 0 (huella) se corre ANTES de aplicar la migración y DESPUÉS;
-- ambas huellas deben coincidir (ninguna coordenada ni confirmación cambió).
-- Las secciones 1..6 deben dar todas `ok = true` después de aplicarla.

BEGIN TRANSACTION READ ONLY;

-- 0) Huella de ubicaciones de negocios (antes == después).
SELECT 'huella_ubicaciones' AS control,
       count(*) AS negocios,
       count(*) FILTER (WHERE "ubicacionCalibradaEn" IS NOT NULL) AS confirmados,
       md5(coalesce(string_agg(concat_ws('|', "id", "lat"::text, "lng"::text, "ubicacionCalibradaEn"::text), ';' ORDER BY "id"), '')) AS md5
FROM "negocios";

-- 1) Columnas nuevas, tipos, nulabilidad y default.
SELECT 'columnas' AS control,
       count(*) = 4 AS ok,
       string_agg(concat(table_name, '.', column_name, ':', data_type, ':', is_nullable, ':', coalesce(column_default, '-')), ' | ' ORDER BY table_name, column_name) AS detalle
FROM information_schema.columns
WHERE table_schema = current_schema()
  AND ((table_name = 'negocios' AND column_name IN ('coberturaPoligono', 'coberturaActualizadaEn'))
    OR (table_name = 'config_plataforma' AND column_name IN ('coberturaModo', 'coberturaAdaptacionInicio')));

SELECT 'default_modo_off' AS control,
       (SELECT column_default FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'config_plataforma' AND column_name = 'coberturaModo') LIKE '''OFF''%' AS ok;

-- 2) Tablas nuevas.
SELECT 'tablas' AS control, count(*) = 2 AS ok
FROM information_schema.tables
WHERE table_schema = current_schema() AND table_name IN ('cambios_ubicacion_negocio', 'evaluaciones_cobertura');

-- 3) Restricciones CHECK y FK esperadas.
SELECT 'restricciones' AS control,
       count(*) = 14 AS ok,
       string_agg(conname, ', ' ORDER BY conname) AS detalle
FROM pg_constraint
WHERE conname IN (
  'config_plataforma_coberturaModo_check',
  'config_plataforma_coberturaAdaptacion_check',
  'cambios_ubicacion_negocio_tipo_check',
  'cambios_ubicacion_negocio_accion_check',
  'cambios_ubicacion_negocio_distancia_check',
  'cambios_ubicacion_negocio_correccion_check',
  'cambios_ubicacion_negocio_excepcion_check',
  'cambios_ubicacion_negocio_negocioId_fkey',
  'evaluaciones_cobertura_modo_check',
  'evaluaciones_cobertura_metodo_check',
  'evaluaciones_cobertura_resultado_check',
  'evaluaciones_cobertura_motivo_check',
  'evaluaciones_cobertura_lectura_check',
  'evaluaciones_cobertura_pedido_check'
);

SELECT 'restriccion_redondeo' AS control, count(*) = 1 AS ok
FROM pg_constraint WHERE conname = 'evaluaciones_cobertura_redondeo_check';

-- 4) Índices.
SELECT 'indices' AS control, count(*) = 3 AS ok
FROM pg_indexes
WHERE schemaname = current_schema()
  AND indexname IN ('cambios_ubicacion_negocio_negocioId_fecha_idx', 'evaluaciones_cobertura_fecha_idx', 'evaluaciones_cobertura_negocioId_fecha_idx');

-- 5) Estado inicial: OFF, sin inicio de adaptación, sin coberturas ni registros.
SELECT 'plataforma_off' AS control,
       bool_and("coberturaModo" = 'OFF' AND "coberturaAdaptacionInicio" IS NULL) AS ok,
       count(*) AS filas
FROM "config_plataforma";

SELECT 'sin_backfill' AS control,
       (SELECT count(*) FROM "negocios" WHERE "coberturaPoligono" IS NOT NULL OR "coberturaActualizadaEn" IS NOT NULL) = 0
       AND (SELECT count(*) FROM "cambios_ubicacion_negocio") = 0
       AND (SELECT count(*) FROM "evaluaciones_cobertura") = 0 AS ok;

-- 6) Registro de Prisma de la migración (aplicada y terminada).
SELECT '_prisma_migrations' AS control,
       count(*) = 1 AS ok
FROM "_prisma_migrations"
WHERE migration_name = '20261203120000_t7_f18_bcd_cobertura_comercial' AND finished_at IS NOT NULL AND rolled_back_at IS NULL;

ROLLBACK;
