-- ============================================================================================================
-- T7-F19-C7 etapa 2 (M88): ninguna operación irreversible se confirma después de un bloqueo del registro
-- (T7_F19_C7_REGISTRO_DECISIONES.md §18.2).
--
-- M87 rechazaba la decisión si el bloqueo ya estaba confirmado, pero una baja en curso podía haberlo mirado un instante antes y
-- confirmar después. Se agrega un candado de aviso y se reemplazan dos funciones de M87; el resto de cada cuerpo es idéntico.
-- No modifica filas ni columnas y no enciende nada.
--
-- Orden global de bloqueos, sin cambios: candado de C7 (7185,1) → pedidos → pedidos_invitado → clientes → …; este candado se suma
-- después de esas filas, en el trigger que escribe la decisión. Quien bloquea sólo tiene la fila de control y lo pide en exclusivo;
-- ninguna operación irreversible espera esa fila (sólo la leen), así que quien bloquea nunca forma parte de un ciclo.
-- ============================================================================================================

CREATE FUNCTION "fn_rd_candado_irreversible"(p_exclusivo BOOLEAN) RETURNS void LANGUAGE plpgsql VOLATILE AS $$
BEGIN
    IF p_exclusivo THEN
        PERFORM pg_advisory_xact_lock(7185, 3);
    ELSE
        PERFORM pg_advisory_xact_lock_shared(7185, 3);
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION "fn_rd_registrar"(p_tipo TEXT, p_sujeto TEXT, p_datos JSONB, p_exige BOOLEAN) RETURNS void
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    v_reaplica TEXT := NULLIF(current_setting('deligo.reaplica', true), '');
    v_intencion TEXT := NULLIF(current_setting('deligo.intencion', true), '');
    v_control "registro_control";
    v_fila "intenciones_decision";
BEGIN
    -- M88: antes de mirar si hay un bloqueo, y hasta el commit. Quien quiera bloquear espera a esta transacción; si el bloqueo
    -- empezó primero, espera ésta y lo ve en la lectura siguiente.
    IF v_reaplica IS NULL AND p_tipo IN ('cuenta_eliminada', 'vinculacion', 'fase_a', 'fase_b', 'fase_c') THEN
        PERFORM "fn_rd_candado_irreversible"(false);
    END IF;
    SELECT * INTO v_control FROM "registro_control" WHERE "id" = 1;
    IF v_reaplica IS NOT NULL THEN
        -- Recuperación: el cambio repite una decisión importada. No crea otra: marca aquélla.
        IF v_control."estado" <> 'RESTAURACION' THEN
            RAISE EXCEPTION 'DELIGO_RD_REAPLICA_FUERA_DE_RESTAURACION';
        END IF;
        UPDATE "registro_decisiones" SET "reaplicadaEn" = "fn_c3_ahora_utc"(), "resultadoReaplicacion" = CASE
            WHEN p_tipo = 'vinculacion' AND p_datos ->> 'clienteId' IS NULL THEN 'sin_titular' ELSE 'aplicada' END
        WHERE "decisionId" = v_reaplica AND "tipo" = p_tipo AND "sujetoId" = p_sujeto
          AND "importadaEn" IS NOT NULL AND "reaplicadaEn" IS NULL;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DELIGO_RD_REAPLICA_DISTINTA';
        END IF;
        RETURN;
    END IF;

    -- M87: con una alteración confirmada o un conflicto, ninguna decisión irreversible se confirma, la pida quien la pida.
    IF (v_control."alteracionEn" IS NOT NULL OR v_control."conflictoEn" IS NOT NULL)
       AND p_tipo IN ('cuenta_eliminada', 'vinculacion', 'fase_a', 'fase_b', 'fase_c') THEN
        RAISE EXCEPTION 'DELIGO_RD_REGISTRO_BLOQUEADO';
    END IF;
    -- En otro aislamiento, la lectura de arriba podría ser anterior a un bloqueo ya confirmado.
    IF v_control."iniciadoEn" IS NOT NULL AND current_setting('transaction_isolation') <> 'read committed'
       AND p_tipo IN ('cuenta_eliminada', 'vinculacion', 'fase_a', 'fase_b', 'fase_c') THEN
        RAISE EXCEPTION 'DELIGO_RD_AISLAMIENTO';
    END IF;

    IF v_intencion IS NOT NULL THEN
        SELECT * INTO v_fila FROM "intenciones_decision"
        WHERE "id" = v_intencion AND "tipo" = p_tipo AND "sujetoId" = p_sujeto FOR UPDATE;
        IF NOT FOUND THEN
            v_intencion := NULL; -- la intención es de otra decisión de esta transacción
        ELSIF v_fila."exportadaEn" IS NULL THEN
            RAISE EXCEPTION 'DELIGO_RD_INTENCION_SIN_EXPORTAR';
        ELSIF v_fila."cerradaEn" IS NOT NULL THEN
            RAISE EXCEPTION 'DELIGO_RD_INTENCION_CERRADA';
        ELSIF v_fila."instancia" IS DISTINCT FROM "fn_rd_instancia"() AND v_fila."resueltaPor" IS NULL THEN
            RAISE EXCEPTION 'DELIGO_RD_RESULTADO_INCIERTO'; -- pudo haberse ejecutado antes de restaurar: la confirma una persona
        ELSIF v_fila."resueltaPor" IS NULL AND EXISTS (SELECT 1 FROM "solicitudes_baja_cuenta"
            WHERE "intencionId" = v_intencion AND "estado" NOT IN ('PENDIENTE', 'EN_ESPERA')) THEN
            -- M86: cancelada, en revisión o a confirmar. Ningún proceso la ejecuta sin una confirmación nueva.
            RAISE EXCEPTION 'DELIGO_SB_SOLICITUD_NO_ACTIVA';
        ELSE
            UPDATE "intenciones_decision" SET "cerradaEn" = "fn_c3_ahora_utc"(), "resultado" = 'ejecutada' WHERE "id" = v_intencion;
        END IF;
    END IF;
    IF v_intencion IS NULL AND (p_exige OR (v_control."exigirIntencion"
        AND p_tipo IN ('cuenta_eliminada', 'retencion_creada', 'retencion_ampliada', 'vinculacion'))) THEN
        RAISE EXCEPTION 'DELIGO_RD_SIN_INTENCION';
    END IF;
    INSERT INTO "registro_decisiones" ("tipo", "sujetoId", "datos", "intencionId") VALUES (p_tipo, p_sujeto, p_datos, v_intencion);
END;
$$;

CREATE OR REPLACE FUNCTION "fn_rd_control"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (OLD."iniciadoEn" IS NOT NULL AND (NEW."iniciadoEn" IS DISTINCT FROM OLD."iniciadoEn" OR NEW."entorno" IS DISTINCT FROM OLD."entorno"))
       OR NEW."ultimaSecuencia" NOT IN (OLD."ultimaSecuencia", OLD."ultimaSecuencia" + 1)
       OR (NEW."ultimaSecuencia" = OLD."ultimaSecuencia" AND NEW."ultimoHash" IS DISTINCT FROM OLD."ultimoHash") THEN
        RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
    END IF;
    -- Un conflicto (dos bases escribiendo el mismo registro) sólo se levanta recuperando.
    IF OLD."conflictoEn" IS NOT NULL AND NEW."conflictoEn" IS NULL AND OLD."estado" <> 'RESTAURACION' THEN
        RAISE EXCEPTION 'DELIGO_RD_CONFLICTO';
    END IF;
    -- M88: bloquear (por una alteración o por un conflicto) espera a las operaciones irreversibles en curso.
    IF (OLD."alteracionEn" IS NULL AND NEW."alteracionEn" IS NOT NULL) OR (OLD."conflictoEn" IS NULL AND NEW."conflictoEn" IS NOT NULL) THEN
        PERFORM "fn_rd_candado_irreversible"(true);
    END IF;
    -- M87: una alteración la levanta una persona, que queda registrada. Mientras dure, no cambian ni la fecha ni los motivos.
    IF OLD."alteracionEn" IS NOT NULL THEN
        IF NEW."alteracionEn" IS NULL THEN
            IF NEW."alteracionResueltaPor" IS NULL THEN
                RAISE EXCEPTION 'DELIGO_RD_ALTERACION_SIN_RESOLVER';
            END IF;
        ELSIF NEW."alteracionEn" IS DISTINCT FROM OLD."alteracionEn" OR NEW."alteracionMotivos" IS DISTINCT FROM OLD."alteracionMotivos" THEN
            RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
        END IF;
    ELSIF NEW."alteracionEn" IS NOT NULL THEN
        NEW."alteracionResueltaPor" := NULL;
    END IF;
    IF NEW."estado" IS DISTINCT FROM OLD."estado" THEN
        PERFORM "fn_c7_candado"(true);
        IF NEW."estado" = 'RESTAURACION' THEN
            NEW."accesosCerradosEn" := NULL;
            -- El respaldo trae el modo y los plazos de entonces: C7 queda apagada hasta que alguien vuelva a encenderla.
            UPDATE "retencion_invitados_control" SET "modo" = 'APAGADO' WHERE "modo" <> 'APAGADO';
        ELSIF NEW."accesosCerradosEn" IS NULL OR NEW."conflictoEn" IS NOT NULL OR NEW."alteracionEn" IS NOT NULL
           OR EXISTS (SELECT 1 FROM "registro_decisiones" WHERE "importadaEn" IS NOT NULL AND "reaplicadaEn" IS NULL)
           OR EXISTS (SELECT 1 FROM "registro_decisiones" WHERE "exportadaEn" IS NULL)
           OR EXISTS (SELECT 1 FROM "intenciones_decision" WHERE "cerradaEn" IS NULL)
           OR "fn_rd_sin_titular"() > 0
           OR EXISTS (SELECT 1 FROM "registro_decisiones" WHERE NOT "fn_rd_efecto"("tipo", "sujetoId", "datos", true)) THEN
            RAISE EXCEPTION 'DELIGO_RD_RESTAURACION_INCOMPLETA';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
