-- ============================================================================================================
-- T7-F19-C7 (M91): qué simulación vale para encender la retención, y qué pasa con una denuncia que llega tarde
-- (T7_F19_C7_REGISTRO_DECISIONES.md §21). Agrega tres columnas a "retencion_invitados_control", una función y un trigger en "denuncias", y
-- reemplaza "fn_c7_activacion" y "fn_c7_impedimento" (M90). No modifica filas y no enciende nada.
--
-- 1. La configuración tiene una versión que sólo la base aumenta. Volver a los mismos plazos da OTRA versión: una simulación contada en el
--    medio no vale. Comparar valores no alcanzaba.
-- 2. Una simulación vale sólo si su constancia ya está en la auditoría, en la misma transacción. Un corte no deja una sin la otra.
-- 3. Una denuncia toma el pedido al crearse, como ya hace una retención: espera a la fase en curso, y una fase no avanza sobre un pedido que
--    alguien está denunciando. El orden no cambia: pedido → cuenta.
-- 4. Una retención cubre las denuncias anteriores a ella. Si después llega otra denuncia, el pedido vuelve a esperar una decisión.
-- 5. Al recuperar una base, una denuncia no frena una fase que ya se había ejecutado: la historia se repite como fue.
-- ============================================================================================================

ALTER TABLE "retencion_invitados_control"
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "simulacionVersion" INTEGER,
    ADD COLUMN "simulacionAuditoriaId" TEXT,
    ADD CONSTRAINT "retencion_invitados_control_simulacion_check" CHECK (
        ("ultimaSimulacionEn" IS NULL) = ("simulacionVersion" IS NULL) AND ("ultimaSimulacionEn" IS NULL) = ("simulacionAuditoriaId" IS NULL));

CREATE OR REPLACE FUNCTION "fn_c7_activacion"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_cambian BOOLEAN := ROW(NEW."diasAcceso", NEW."diasDatos", NEW."diasVinculos", NEW."diasAuditoria", NEW."enmascararNegocio")
        IS DISTINCT FROM ROW(OLD."diasAcceso", OLD."diasDatos", OLD."diasVinculos", OLD."diasAuditoria", OLD."enmascararNegocio");
BEGIN
    NEW."version" := OLD."version" + CASE WHEN v_cambian THEN 1 ELSE 0 END;
    IF v_cambian OR NEW."ultimaSimulacionEn" IS NULL THEN
        NEW."ultimaSimulacionEn" := NULL;
        NEW."simulacionVersion" := NULL;
        NEW."simulacionAuditoriaId" := NULL;
    ELSIF ROW(NEW."ultimaSimulacionEn", NEW."simulacionVersion", NEW."simulacionAuditoriaId")
          IS DISTINCT FROM ROW(OLD."ultimaSimulacionEn", OLD."simulacionVersion", OLD."simulacionAuditoriaId") THEN
        -- Se anota una simulación nueva: en SIMULACION, de esta versión y con su constancia, que no se reutiliza.
        IF OLD."modo" <> 'SIMULACION' OR NEW."modo" <> 'SIMULACION' OR NEW."simulacionVersion" IS DISTINCT FROM OLD."version"
           OR NEW."simulacionAuditoriaId" IS NOT DISTINCT FROM OLD."simulacionAuditoriaId"
           OR NOT EXISTS (SELECT 1 FROM "audit_logs" WHERE "id" = NEW."simulacionAuditoriaId" AND "accion" = 'retencion_invitados.simulacion'
                AND "fecha" > "fn_c3_ahora_utc"() - INTERVAL '10 minutes'
                AND "detalle"::jsonb ->> 'version' = OLD."version"::text AND "detalle"::jsonb ->> 'valida' = 'true') THEN
            RAISE EXCEPTION 'DELIGO_C7_SIMULACION_INVALIDA';
        END IF;
        NEW."ultimaSimulacionEn" := "fn_c3_ahora_utc"();
    END IF;
    IF NEW."modo" = 'ACTIVO' THEN
        -- El entorno se escribe una sola vez, al iniciar el registro, y sin registro iniciado no hay ACTIVO.
        IF EXISTS (SELECT 1 FROM "registro_control" WHERE "entorno" = 'production') THEN
            RAISE EXCEPTION 'DELIGO_C7_PRODUCTION_SIN_HABILITAR';
        END IF;
        IF NEW."simulacionVersion" IS DISTINCT FROM NEW."version" THEN
            RAISE EXCEPTION 'DELIGO_C7_SIN_SIMULACION';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- "pedidoId" no tiene clave foránea: sin esto, denunciar no tomaba el pedido. Es el mismo bloqueo que toma una clave foránea, y corre antes
-- que las de la cuenta y el negocio.
CREATE FUNCTION "fn_c7_denuncia"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" FOR KEY SHARE;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c7_denuncia" BEFORE INSERT OR UPDATE OF "pedidoId" ON "denuncias"
    FOR EACH ROW WHEN (NEW."pedidoId" IS NOT NULL) EXECUTE FUNCTION "fn_c7_denuncia"();

CREATE OR REPLACE FUNCTION "fn_c7_impedimento"(p_pedido TEXT, p_fase TEXT) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
BEGIN
    IF p_fase IN ('fase_b', 'fase_c') THEN
        IF EXISTS (
            SELECT 1 FROM "retenciones_pedido" r WHERE r."pedidoId" = p_pedido
              AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > "fn_c3_ahora_utc"()) THEN
            RETURN 'DELIGO_C3_EVIDENCIA_RETENIDA';
        END IF;
        IF EXISTS (SELECT 1 FROM "denuncias" d WHERE d."pedidoId" = p_pedido
                AND NOT EXISTS (SELECT 1 FROM "retenciones_pedido" r WHERE r."pedidoId" = p_pedido AND r."desde" >= d."fecha"))
           AND NOT EXISTS (SELECT 1 FROM "registro_control" WHERE "estado" = 'RESTAURACION') THEN
            RETURN 'DELIGO_C7_DENUNCIA_SIN_RETENCION';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;
