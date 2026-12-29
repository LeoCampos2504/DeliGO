-- DeliGO — H-C6-16: zona horaria de la base (SOLO LECTURA).
--
-- Para TESTING y Production, cuando el operador lo autorice. No cambia nada: corre en una transacción de sólo lectura que se
-- deshace al final. No muestra datos de personas, claves ni la dirección del servidor.
-- El límite de intentos de contraseña por cuenta sólo funciona si la zona de la sesión es UTC.
\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

-- 1. Zona efectiva de esta sesión y de dónde sale. Esperado: UTC (o Etc/UTC).
SELECT "setting" AS "zona", "source" AS "origen", "reset_val" AS "zona_por_defecto" FROM pg_settings WHERE "name" = 'TimeZone';

-- 2. Zonas fijadas para una base o un usuario en particular. Esperado: ninguna fila.
SELECT COALESCE(d."datname", '(todas)') AS "base", CASE WHEN s."setrole" = 0 THEN '(todos)' ELSE 'un usuario' END AS "alcance", c AS "ajuste"
FROM pg_db_role_setting s LEFT JOIN pg_database d ON d."oid" = s."setdatabase", unnest(s."setconfig") c WHERE c ILIKE 'timezone=%';

-- 3. Diferencia entre la hora de la sesión y UTC. Esperado: 0.
SELECT round(extract(epoch FROM (LOCALTIMESTAMP - (now() AT TIME ZONE 'UTC'))) / 3600, 1) AS "horas_de_diferencia";

ROLLBACK;
