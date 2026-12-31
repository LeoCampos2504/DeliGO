-- DeliGO — H-C7-29: ¿la base puede perder algo que ya confirmó? (SOLO LECTURA).
--
-- Para TESTING y Production, cuando el operador lo autorice. No cambia nada: corre en una transacción de sólo lectura que se
-- deshace al final. No muestra datos de personas, claves ni la dirección del servidor.
-- Es obligatoria antes de iniciar el registro de decisiones en cualquier entorno. El comando «preflight» de
-- scripts/registro/operador.ts comprueba lo mismo, y «iniciar» se niega a seguir si algo falta (contrato §19.6).
\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

-- 1. Valores efectivos y de dónde salen. Esperado: «on» en los tres (synchronous_commit admite además local, remote_write y remote_apply).
SELECT "name" AS "ajuste", "setting" AS "valor", "source" AS "origen" FROM pg_settings
WHERE "name" IN ('fsync', 'full_page_writes', 'synchronous_commit') ORDER BY 1;

-- 2. synchronous_commit fijado para una base o un usuario en particular. Esperado: ninguna fila con «off».
SELECT COALESCE(d."datname", '(todas)') AS "base", CASE WHEN s."setrole" = 0 THEN '(todos)' ELSE 'un usuario' END AS "alcance", c AS "ajuste"
FROM pg_db_role_setting s LEFT JOIN pg_database d ON d."oid" = s."setdatabase", unnest(s."setconfig") c WHERE c ILIKE 'synchronous_commit=%';

-- 3. Tablas que se vacían después de un corte (UNLOGGED). Esperado: ninguna fila.
SELECT c."relname" AS "tabla" FROM pg_class c JOIN pg_namespace n ON n."oid" = c."relnamespace"
WHERE n."nspname" = current_schema() AND c."relkind" = 'r' AND c."relpersistence" <> 'p' ORDER BY 1;

ROLLBACK;
