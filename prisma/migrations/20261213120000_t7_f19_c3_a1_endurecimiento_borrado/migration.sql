-- T7-F19-C3-A1 (M81): endurecimiento del outbox privado de borrado (F-C3-05: G-1, G-2 y G-3).
-- Aditiva: no modifica el archivo de M80. Redefine tres funciones de trigger de M80 (CREATE OR REPLACE; los triggers
-- siguen siendo los mismos) y agrega restricciones, un índice único y dos triggers.
-- Ningún job privado existe antes de A1 (A0 no crea ninguno): las restricciones nuevas validan sin datos que corregir.
-- Los jobs públicos existentes (cloudinary, local) sólo ganan la identidad inmutable, que su procesador ya respeta
-- (sólo actualiza attempts y lastAttemptAt), y la regla de que su identificador nunca usa el prefijo privado.
-- Diseño: codex-reports/T7_F19_C3_DISENO_TECNICO.md §13.5 y §13.8.
BEGIN;

-- ============================================================================================================
-- Identidad del job privado: proveedor, tipo de recurso y prefijo van juntos; plazos de la verificación diferida.
-- ============================================================================================================
ALTER TABLE "chat_attachment_deletion_jobs" ADD CONSTRAINT "chat_attachment_deletion_jobs_identidad_privada_check" CHECK (
    ("provider" = 'cloudinary_privado') = ("identifier" LIKE 'chat-adjuntos/%')
    AND ("provider" <> 'cloudinary_privado' OR (
        "resourceType" = 'raw' AND "identifier" ~ '^chat-adjuntos/[A-Za-z0-9_-]{1,64}$'))
    AND ("completadoEn" IS NULL OR "completadoEn" >= "reclamadoEn")
    AND ("verificarDespuesDe" IS NULL OR "verificarDespuesDe" >= "completadoEn" + INTERVAL '24 hours')
    AND ("verificadoEn" IS NULL OR "verificadoEn" >= "verificarDespuesDe"));

-- Un único job por adjunto (los jobs sin adjunto, nulos, no compiten). El índice no único de M80 queda como estaba.
CREATE UNIQUE INDEX "chat_attachment_deletion_jobs_adjuntoId_key" ON "chat_attachment_deletion_jobs"("adjuntoId");

-- Serializa por clave de almacenamiento a quien crea o reclama un job privado y a quien asigna esa clave a un adjunto.
CREATE FUNCTION "fn_c3_bloquear_clave"(p_clave TEXT) RETURNS void LANGUAGE sql VOLATILE AS $$
    SELECT pg_advisory_xact_lock(hashtextextended('deligo-c3-clave:' || p_clave, 0))
$$;

-- ============================================================================================================
-- Alta del job (G-1). Un job privado nace sin reclamar y sólo para:
-- - el objeto de su adjunto (identifier = storageKey) mientras el adjunto está en eliminando o descartado;
-- - un objeto huérfano: una clave privada que ningún adjunto tiene (objetos tardíos de la reconciliación).
-- ============================================================================================================
CREATE FUNCTION "fn_c3_job_insertar"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    adjunto RECORD;
BEGIN
    IF NEW."provider" IS DISTINCT FROM 'cloudinary_privado' THEN
        RETURN NEW;
    END IF;
    IF NEW."reclamadoEn" IS NOT NULL OR NEW."completadoEn" IS NOT NULL OR NEW."verificarDespuesDe" IS NOT NULL
       OR NEW."verificadoEn" IS NOT NULL OR NEW."agotadoEn" IS NOT NULL OR NEW."attempts" <> 0
       OR NEW."lastAttemptAt" IS NOT NULL THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_ESTADO_INICIAL_INVALIDO';
    END IF;
    PERFORM "fn_c3_bloquear_clave"(NEW."identifier");
    IF NEW."adjuntoId" IS NOT NULL THEN
        SELECT a."estado", a."storageKey" INTO adjunto FROM "adjuntos_chat" a WHERE a."id" = NEW."adjuntoId" FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DELIGO_C3_JOB_ADJUNTO_INEXISTENTE';
        END IF;
        IF adjunto."storageKey" IS DISTINCT FROM NEW."identifier" THEN
            RAISE EXCEPTION 'DELIGO_C3_JOB_CLAVE_DISTINTA';
        END IF;
        IF adjunto."estado" NOT IN ('eliminando', 'descartado') THEN
            RAISE EXCEPTION 'DELIGO_C3_JOB_ADJUNTO_NO_BORRABLE';
        END IF;
    ELSIF EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."storageKey" = NEW."identifier") THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_CLAVE_DE_ADJUNTO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_job_insertar" BEFORE INSERT ON "chat_attachment_deletion_jobs"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_job_insertar"();

-- ============================================================================================================
-- Cambios del job (G-1, G-2 y G-3). Reemplaza la función de M80 conservando sus reglas:
-- - identidad inmutable en todos los jobs (también los públicos);
-- - reclamo irreversible; las marcas de completado y verificación se fijan una sola vez y las pone la base;
-- - el reclamo bloquea el adjunto (pedido → adjunto) y así se serializa con la reversión eliminando → vinculado;
-- - la verificación exige que haya pasado el plazo diferido (24 h desde el completado, por el reloj de la base).
-- ============================================================================================================
CREATE OR REPLACE FUNCTION "fn_c3_job_actualizar"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    ahora TIMESTAMP(3) := "fn_c3_ahora_utc"();
    pedido TEXT;
    adjunto RECORD;
BEGIN
    IF NEW."adjuntoId" IS DISTINCT FROM OLD."adjuntoId" THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_ADJUNTO_INMUTABLE';
    END IF;
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."provider" IS DISTINCT FROM OLD."provider"
       OR NEW."resourceType" IS DISTINCT FROM OLD."resourceType" OR NEW."identifier" IS DISTINCT FROM OLD."identifier"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_IDENTIDAD_INMUTABLE';
    END IF;
    IF OLD."reclamadoEn" IS NOT NULL AND NEW."reclamadoEn" IS DISTINCT FROM OLD."reclamadoEn" THEN
        RAISE EXCEPTION 'DELIGO_C3_RECLAMO_IRREVERSIBLE';
    END IF;
    IF OLD."provider" <> 'cloudinary_privado' THEN
        RETURN NEW;
    END IF;
    IF (OLD."completadoEn" IS NOT NULL AND NEW."completadoEn" IS DISTINCT FROM OLD."completadoEn")
       OR (OLD."verificarDespuesDe" IS NOT NULL AND NEW."verificarDespuesDe" IS DISTINCT FROM OLD."verificarDespuesDe")
       OR (OLD."verificadoEn" IS NOT NULL AND NEW."verificadoEn" IS DISTINCT FROM OLD."verificadoEn") THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_MARCA_INMUTABLE';
    END IF;

    -- Reclamo: punto irreversible. Orden de bloqueo pedido → adjunto (el job ya está bloqueado por este UPDATE).
    IF OLD."reclamadoEn" IS NULL AND NEW."reclamadoEn" IS NOT NULL THEN
        NEW."reclamadoEn" := ahora;
        IF NEW."adjuntoId" IS NOT NULL THEN
            SELECT a."pedidoId" INTO pedido FROM "adjuntos_chat" a WHERE a."id" = NEW."adjuntoId";
            PERFORM 1 FROM "pedidos" WHERE "id" = pedido FOR KEY SHARE;
            SELECT a."id", a."pedidoId", a."estado", a."mensajeId", a."storageKey" INTO adjunto
            FROM "adjuntos_chat" a WHERE a."id" = NEW."adjuntoId" FOR NO KEY UPDATE;
            IF adjunto."estado" NOT IN ('eliminando', 'descartado') THEN
                RAISE EXCEPTION 'DELIGO_C3_RECLAMO_ESTADO_INVALIDO';
            END IF;
            IF adjunto."storageKey" IS DISTINCT FROM NEW."identifier" THEN
                RAISE EXCEPTION 'DELIGO_C3_JOB_CLAVE_DISTINTA';
            END IF;
            IF adjunto."estado" = 'eliminando' AND "fn_c3_cubierto"(adjunto."pedidoId", adjunto."mensajeId", adjunto."id") THEN
                RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
            END IF;
        ELSE
            PERFORM "fn_c3_bloquear_clave"(NEW."identifier");
            IF EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE a."storageKey" = NEW."identifier") THEN
                RAISE EXCEPTION 'DELIGO_C3_JOB_CLAVE_DE_ADJUNTO';
            END IF;
        END IF;
    END IF;

    -- Completado: la base fija la marca y el plazo de la verificación diferida.
    IF OLD."completadoEn" IS NULL AND NEW."completadoEn" IS NOT NULL THEN
        IF NEW."reclamadoEn" IS NULL THEN
            RAISE EXCEPTION 'DELIGO_C3_JOB_SIN_RECLAMO';
        END IF;
        NEW."completadoEn" := ahora;
        NEW."verificarDespuesDe" := ahora + INTERVAL '24 hours';
    ELSIF OLD."completadoEn" IS NULL AND NEW."verificarDespuesDe" IS NOT NULL THEN
        RAISE EXCEPTION 'DELIGO_C3_JOB_SIN_COMPLETAR';
    END IF;

    -- Verificación diferida: sólo después del plazo.
    IF OLD."verificadoEn" IS NULL AND NEW."verificadoEn" IS NOT NULL THEN
        IF OLD."completadoEn" IS NULL OR ahora < OLD."verificarDespuesDe" THEN
            RAISE EXCEPTION 'DELIGO_C3_VERIFICACION_PREMATURA';
        END IF;
        NEW."verificadoEn" := ahora;
    END IF;
    RETURN NEW;
END;
$$;

-- ============================================================================================================
-- Baja del job: un job privado reclamado no se borra sin verificar (M80, ahora también los huérfanos) y uno sin
-- reclamar no se borra mientras su adjunto espera el borrado (eliminando o descartado).
-- ============================================================================================================
CREATE OR REPLACE FUNCTION "fn_c3_job_eliminar_fila"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."provider" = 'cloudinary_privado' THEN
        IF OLD."reclamadoEn" IS NOT NULL AND OLD."verificadoEn" IS NULL THEN
            RAISE EXCEPTION 'DELIGO_C3_JOB_SIN_VERIFICAR';
        END IF;
        IF OLD."reclamadoEn" IS NULL AND OLD."adjuntoId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "adjuntos_chat" a WHERE a."id" = OLD."adjuntoId" AND a."estado" IN ('eliminando', 'descartado')) THEN
            RAISE EXCEPTION 'DELIGO_C3_JOB_PENDIENTE_DE_BORRADO';
        END IF;
    END IF;
    RETURN OLD;
END;
$$;

-- ============================================================================================================
-- Purga de adjuntos (G-3). Reemplaza la función de M80: un rechazado (sin objeto) se purga como antes; un descartado
-- ya no se purga (pasa a eliminado por el reclamo); un eliminado sólo con el borrado verificado.
-- ============================================================================================================
CREATE OR REPLACE FUNCTION "fn_c3_adjunto_eliminar_fila"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."estado" = 'rechazado' THEN
        RETURN OLD;
    END IF;
    IF OLD."estado" = 'descartado' OR (OLD."estado" = 'eliminado' AND OLD."borradoVerificadoEn" IS NULL) THEN
        RAISE EXCEPTION 'DELIGO_C3_BORRADO_SIN_VERIFICAR';
    END IF;
    IF OLD."estado" <> 'eliminado' THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_NO_PURGABLE';
    END IF;
    PERFORM 1 FROM "pedidos" WHERE "id" = OLD."pedidoId" FOR KEY SHARE;
    IF "fn_c3_cubierto"(OLD."pedidoId", COALESCE(OLD."mensajeId", OLD."mensajeOrigenId"), OLD."id") THEN
        RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
    END IF;
    RETURN OLD;
END;
$$;

-- ============================================================================================================
-- Adjuntos: el borrado verificado exige el job verificado de su propio objeto y queda fijo; una clave de
-- almacenamiento nunca coincide con el job privado de otro (huérfano incluido).
-- ============================================================================================================
CREATE FUNCTION "fn_c3_adjunto_borrado_clave"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD."borradoVerificadoEn" IS NOT NULL AND NEW."borradoVerificadoEn" IS DISTINCT FROM OLD."borradoVerificadoEn" THEN
            RAISE EXCEPTION 'DELIGO_C3_BORRADO_VERIFICADO_INMUTABLE';
        END IF;
        IF OLD."borradoVerificadoEn" IS NULL AND NEW."borradoVerificadoEn" IS NOT NULL THEN
            IF NOT EXISTS (
                SELECT 1 FROM "chat_attachment_deletion_jobs" j
                WHERE j."adjuntoId" = NEW."id" AND j."provider" = 'cloudinary_privado'
                  AND j."identifier" = NEW."storageKey" AND j."verificadoEn" IS NOT NULL) THEN
                RAISE EXCEPTION 'DELIGO_C3_BORRADO_SIN_VERIFICAR';
            END IF;
            NEW."borradoVerificadoEn" := "fn_c3_ahora_utc"();
        END IF;
        IF NEW."storageKey" IS NOT DISTINCT FROM OLD."storageKey" THEN
            RETURN NEW;
        END IF;
    END IF;
    IF NEW."storageKey" IS NOT NULL THEN
        PERFORM "fn_c3_bloquear_clave"(NEW."storageKey");
        IF EXISTS (
            SELECT 1 FROM "chat_attachment_deletion_jobs" j
            WHERE j."provider" = 'cloudinary_privado' AND j."identifier" = NEW."storageKey"
              AND j."adjuntoId" IS DISTINCT FROM NEW."id") THEN
            RAISE EXCEPTION 'DELIGO_C3_CLAVE_CON_BORRADO';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_adjunto_borrado_clave" BEFORE INSERT OR UPDATE ON "adjuntos_chat"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_adjunto_borrado_clave"();

COMMIT;
