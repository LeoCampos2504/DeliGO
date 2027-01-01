-- ============================================================================================================
-- T7-F19-C7 etapa 2C (M90): cuándo NO se puede encender la retención de pedidos invitados
-- y qué pedido denunciado no se toca (T7_F19_C7_REGISTRO_DECISIONES.md §20.4). Agrega una función, un trigger y un índice, y reemplaza
-- "fn_c7_impedimento" (M85) sumándole un caso. No modifica filas ni columnas, y no enciende nada.
--
-- 1. En Production no se enciende. Falta certificar F19-D y aprobar los plazos legales; cuando estén, lo habilita OTRA migración, que
--    pasa por su propia revisión. No depende de una variable ni de un permiso.
-- 2. Una simulación vale sólo para los plazos con los que se hizo: cambiarlos la descarta.
-- 3. Un pedido con una denuncia que nunca tuvo retención conserva sus datos. Hoy denunciar no crea una retención (lo hará F19-D); cuando
--    exista, manda la retención, que sí vence: no queda una excepción permanente.
--
-- El trigger corre después de "c7_control" (M85), que ya exige venir de SIMULACION, una simulación de menos de 24 horas y el registro iniciado.
-- ============================================================================================================

CREATE FUNCTION "fn_c7_activacion"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_cambian BOOLEAN := ROW(NEW."diasAcceso", NEW."diasDatos", NEW."diasVinculos", NEW."diasAuditoria", NEW."enmascararNegocio")
        IS DISTINCT FROM ROW(OLD."diasAcceso", OLD."diasDatos", OLD."diasVinculos", OLD."diasAuditoria", OLD."enmascararNegocio");
BEGIN
    IF v_cambian AND NEW."ultimaSimulacionEn" IS NOT DISTINCT FROM OLD."ultimaSimulacionEn" THEN
        NEW."ultimaSimulacionEn" := NULL;
    END IF;
    IF NEW."modo" = 'ACTIVO' THEN
        -- El entorno se escribe una sola vez, al iniciar el registro, y sin registro iniciado no hay ACTIVO.
        IF EXISTS (SELECT 1 FROM "registro_control" WHERE "entorno" = 'production') THEN
            RAISE EXCEPTION 'DELIGO_C7_PRODUCTION_SIN_HABILITAR';
        END IF;
        IF NEW."ultimaSimulacionEn" IS NULL OR v_cambian THEN
            RAISE EXCEPTION 'DELIGO_C7_SIN_SIMULACION';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c7_control_activacion" BEFORE UPDATE ON "retencion_invitados_control"
    FOR EACH ROW EXECUTE FUNCTION "fn_c7_activacion"();

CREATE INDEX "denuncias_pedidoId_idx" ON "denuncias"("pedidoId");

CREATE OR REPLACE FUNCTION "fn_c7_impedimento"(p_pedido TEXT, p_fase TEXT) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
BEGIN
    IF p_fase IN ('fase_b', 'fase_c') THEN
        IF EXISTS (
            SELECT 1 FROM "retenciones_pedido" r WHERE r."pedidoId" = p_pedido
              AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > "fn_c3_ahora_utc"()) THEN
            RETURN 'DELIGO_C3_EVIDENCIA_RETENIDA';
        END IF;
        IF EXISTS (SELECT 1 FROM "denuncias" d WHERE d."pedidoId" = p_pedido)
           AND NOT EXISTS (SELECT 1 FROM "retenciones_pedido" r WHERE r."pedidoId" = p_pedido) THEN
            RETURN 'DELIGO_C7_DENUNCIA_SIN_RETENCION';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;
