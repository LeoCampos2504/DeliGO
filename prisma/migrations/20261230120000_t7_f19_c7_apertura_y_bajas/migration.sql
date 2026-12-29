-- ============================================================================================================
-- T7-F19-C7 etapa 2 (M86): intenciones que nunca se exportaron, rotación de claves de firma, solicitudes de baja de cuenta y
-- límite de la protección de una retención terminada (T7_F19_C7_REGISTRO_DECISIONES.md §15 y §16).
--
-- Aditiva respecto de los datos: no modifica ni borra ninguna fila existente. Agrega una tabla, una columna nula y triggers, y
-- reemplaza cuatro funciones creadas por M85; el resto de cada cuerpo es idéntico. Nada se enciende: el registro sigue sin
-- iniciar, C7 apagada y el plazo máximo de una baja sin valor.
-- ============================================================================================================

-- ---------------------------------------------------------------------------------------------------------
-- 1. Registro: rotación de claves. El latido deja de ser una decisión de la cadena (va en su propio objeto).
-- ---------------------------------------------------------------------------------------------------------

ALTER TABLE "registro_decisiones" DROP CONSTRAINT "registro_decisiones_tipo_check";
ALTER TABLE "registro_decisiones" ADD CONSTRAINT "registro_decisiones_tipo_check" CHECK ("tipo" IN (
    'inicio_registro', 'control', 'rotacion_clave', 'intencion_anulada', 'cuenta_eliminada', 'retencion_creada',
    'retencion_ampliada', 'retencion_resuelta', 'vinculacion', 'fase_a', 'fase_b', 'fase_c'));

CREATE OR REPLACE FUNCTION "fn_rd_decision"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_control "registro_control";
    v_cuerpo JSONB;
    v_sella BOOLEAN;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."decisionId" IS DISTINCT FROM OLD."decisionId"
           OR NEW."tipo" IS DISTINCT FROM OLD."tipo" OR NEW."sujetoId" IS DISTINCT FROM OLD."sujetoId"
           OR NEW."datos" IS DISTINCT FROM OLD."datos" OR NEW."decididaEn" IS DISTINCT FROM OLD."decididaEn"
           OR NEW."intencionId" IS DISTINCT FROM OLD."intencionId"
           OR (OLD."secuencia" IS NOT NULL AND (NEW."secuencia" IS DISTINCT FROM OLD."secuencia"
               OR NEW."cuerpo" IS DISTINCT FROM OLD."cuerpo" OR NEW."hash" IS DISTINCT FROM OLD."hash"
               OR NEW."selladaEn" IS DISTINCT FROM OLD."selladaEn" OR NEW."importadaEn" IS DISTINCT FROM OLD."importadaEn"))
           OR (OLD."exportadaEn" IS NOT NULL AND NEW."exportadaEn" IS DISTINCT FROM OLD."exportadaEn")
           OR (OLD."reaplicadaEn" IS NOT NULL AND (NEW."reaplicadaEn" IS DISTINCT FROM OLD."reaplicadaEn"
               OR NEW."resultadoReaplicacion" IS DISTINCT FROM OLD."resultadoReaplicacion"))
           OR (OLD."revisadaEn" IS NOT NULL AND (NEW."revisadaEn" IS DISTINCT FROM OLD."revisadaEn"
               OR NEW."revisadaPor" IS DISTINCT FROM OLD."revisadaPor")) THEN
            RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
        END IF;
        -- El resultado de una reaplicación sólo se acepta si coincide con lo que quedó en la base.
        IF OLD."reaplicadaEn" IS NULL AND NEW."reaplicadaEn" IS NOT NULL THEN
            IF (CASE NEW."resultadoReaplicacion"
                   WHEN 'ya_presente' THEN OLD."importadaEn" IS NOT NULL
                   WHEN 'omitida' THEN NEW."tipo" NOT IN ('inicio_registro', 'control', 'rotacion_clave', 'intencion_anulada')
                   WHEN 'sin_titular' THEN NEW."tipo" <> 'vinculacion'
                       OR NOT EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."sujetoId" AND "vinculadoClienteId" IS NULL)
                   WHEN 'aplicada_sin_cuenta' THEN NEW."tipo" <> 'cuenta_eliminada'
                       OR NOT EXISTS (SELECT 1 FROM "fn_rd_vinculos_de"(NEW."sujetoId"))
                   ELSE NEW."tipo" IN ('inicio_registro', 'control', 'rotacion_clave', 'intencion_anulada') END)
               -- Una cuenta ausente que había vinculado pedidos de esta base tenía algo para retirar.
               OR (NEW."tipo" = 'cuenta_eliminada' AND NEW."resultadoReaplicacion" = 'sin_efecto'
                   AND EXISTS (SELECT 1 FROM "fn_rd_vinculos_de"(NEW."sujetoId")))
               OR (NEW."tipo" = 'vinculacion' AND NEW."resultadoReaplicacion" = 'aplicada'
                   AND EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."sujetoId" AND "vinculadoClienteId" IS NULL))
               OR NOT "fn_rd_efecto"(NEW."tipo", NEW."sujetoId", NEW."datos", false) THEN
                RAISE EXCEPTION 'DELIGO_RD_EFECTO_DISTINTO';
            END IF;
        END IF;
        v_sella := OLD."secuencia" IS NULL AND NEW."secuencia" IS NOT NULL;
    ELSE
        v_sella := NEW."secuencia" IS NOT NULL;
        IF (v_sella AND NEW."importadaEn" IS NULL) OR NEW."reaplicadaEn" IS NOT NULL THEN
            RAISE EXCEPTION 'DELIGO_RD_INMUTABLE'; -- una decisión propia nace sin sellar, y ninguna nace aplicada
        END IF;
        IF EXISTS (SELECT 1 FROM "intenciones_decision" i WHERE i."id" = NEW."intencionId" AND (i."sujetoId" <> NEW."sujetoId"
            OR i."tipo" <> CASE NEW."tipo" WHEN 'intencion_anulada' THEN NEW."datos" ->> 'tipoAnulado' ELSE NEW."tipo" END)) THEN
            RAISE EXCEPTION 'DELIGO_RD_INTENCION_DISTINTA';
        END IF;
    END IF;

    IF v_sella OR (TG_OP = 'INSERT' AND NEW."importadaEn" IS NOT NULL) THEN
        SELECT * INTO v_control FROM "registro_control" WHERE "id" = 1 FOR UPDATE;
        IF NEW."importadaEn" IS NOT NULL AND (v_control."estado" <> 'RESTAURACION' OR NOT v_sella) THEN
            RAISE EXCEPTION 'DELIGO_RD_IMPORTACION';
        END IF;
        -- Lo propio de la base restaurada se numera recién cuando todo lo importado ya se aplicó.
        IF NEW."importadaEn" IS NULL AND EXISTS (
            SELECT 1 FROM "registro_decisiones" WHERE "importadaEn" IS NOT NULL AND "reaplicadaEn" IS NULL) THEN
            RAISE EXCEPTION 'DELIGO_RD_SIN_REAPLICAR';
        END IF;
        IF NEW."hash" <> encode(sha256(convert_to(NEW."cuerpo", 'UTF8')), 'hex') THEN
            RAISE EXCEPTION 'DELIGO_RD_HASH';
        END IF;
        v_cuerpo := NEW."cuerpo"::jsonb;
        IF v_cuerpo ->> 'decisionId' IS DISTINCT FROM NEW."decisionId" OR v_cuerpo ->> 'tipo' IS DISTINCT FROM NEW."tipo"
           OR v_cuerpo ->> 'sujetoId' IS DISTINCT FROM NEW."sujetoId" OR v_cuerpo -> 'datos' IS DISTINCT FROM NEW."datos"
           OR v_cuerpo ->> 'decididaEn' IS DISTINCT FROM "fn_rd_iso"(NEW."decididaEn")
           OR v_cuerpo ->> 'intencionId' IS DISTINCT FROM NEW."intencionId"
           OR v_cuerpo ->> 'entorno' IS DISTINCT FROM v_control."entorno"
           OR (v_cuerpo ->> 'secuencia')::bigint IS DISTINCT FROM NEW."secuencia" THEN
            RAISE EXCEPTION 'DELIGO_RD_CUERPO';
        END IF;
        IF v_control."iniciadoEn" IS NULL OR v_control."ultimaSecuencia" <> NEW."secuencia" - 1
           OR v_control."ultimoHash" IS DISTINCT FROM (v_cuerpo ->> 'hashAnterior')::char(64)
           OR (NEW."secuencia" = 1) <> (NEW."tipo" = 'inicio_registro') THEN
            RAISE EXCEPTION 'DELIGO_RD_SECUENCIA';
        END IF;
        UPDATE "registro_control" SET "ultimaSecuencia" = NEW."secuencia", "ultimoHash" = NEW."hash" WHERE "id" = 1;
    END IF;
    RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Intenciones que nunca se exportaron (H-C7-18)
-- ---------------------------------------------------------------------------------------------------------

ALTER TABLE "intenciones_decision" DROP CONSTRAINT "intenciones_decision_anulacion_check";
ALTER TABLE "intenciones_decision" ADD CONSTRAINT "intenciones_decision_anulacion_check" CHECK (
    ("motivoAnulacion" IS NOT NULL) = ("resultado" IS NOT DISTINCT FROM 'anulada')
    AND ("motivoAnulacion" IS NULL OR "motivoAnulacion" IN ('no_ejecutada', 'nunca_exportada', 'resolucion_manual', 'importada'))
    AND ("motivoAnulacion" IS DISTINCT FROM 'resolucion_manual' OR "resueltaPor" IS NOT NULL));

CREATE OR REPLACE FUNCTION "fn_rd_intencion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."cerradaEn" IS NOT NULL THEN
            RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
        END IF;
        IF NEW."importadaEn" IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM "registro_control" WHERE "estado" = 'RESTAURACION') THEN
            RAISE EXCEPTION 'DELIGO_RD_IMPORTACION';
        END IF;
        -- Una importada no es de esta instancia: su resultado es incierto desde que llega.
        NEW."instancia" := CASE WHEN NEW."importadaEn" IS NULL THEN "fn_rd_instancia"() END;
        RETURN NEW;
    END IF;
    IF NEW."instancia" IS DISTINCT FROM OLD."instancia"
       OR (OLD."resueltaPor" IS NOT NULL AND NEW."resueltaPor" IS DISTINCT FROM OLD."resueltaPor")
       OR NEW."id" IS DISTINCT FROM OLD."id" OR NEW."tipo" IS DISTINCT FROM OLD."tipo"
       OR NEW."sujetoId" IS DISTINCT FROM OLD."sujetoId" OR NEW."creadaEn" IS DISTINCT FROM OLD."creadaEn"
       OR NEW."importadaEn" IS DISTINCT FROM OLD."importadaEn"
       OR (OLD."exportadaEn" IS NOT NULL AND NEW."exportadaEn" IS DISTINCT FROM OLD."exportadaEn")
       OR OLD."cerradaEn" IS NOT NULL THEN
        RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
    END IF;
    -- «No se ejecutó» sólo puede afirmarlo la misma instancia que la guardó. Después de un reinicio o de una restauración
    -- la anula una persona, que queda registrada; o consta anulada en el registro externo importado.
    IF NEW."motivoAnulacion" = 'no_ejecutada' AND OLD."instancia" IS DISTINCT FROM "fn_rd_instancia"() THEN
        RAISE EXCEPTION 'DELIGO_RD_RESULTADO_INCIERTO';
    END IF;
    -- M86: nunca salió de esta base, así que nadie pudo ejecutarla (ejecutar exige exportadaEn). Quien anula debe haber
    -- comprobado además que afuera no existe: la base sola no puede saberlo.
    IF NEW."motivoAnulacion" = 'nunca_exportada' AND (OLD."exportadaEn" IS NOT NULL OR NEW."exportadaEn" IS NOT NULL OR OLD."importadaEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_RD_RESULTADO_INCIERTO';
    END IF;
    IF NEW."motivoAnulacion" = 'importada' AND NOT EXISTS (SELECT 1 FROM "registro_decisiones"
        WHERE "intencionId" = NEW."id" AND "tipo" = 'intencion_anulada' AND "importadaEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_RD_IMPORTACION';
    END IF;
    RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Solicitudes de baja de cuenta (D-C7-21)
-- ---------------------------------------------------------------------------------------------------------

-- Sin valor hasta la validación legal. Mientras sea nulo, ninguna solicitud vence por tiempo.
ALTER TABLE "registro_control" ADD COLUMN "plazoMaximoBajaHoras" INTEGER;
ALTER TABLE "registro_control" ADD CONSTRAINT "registro_control_plazo_baja_check" CHECK ("plazoMaximoBajaHoras" IS NULL OR "plazoMaximoBajaHoras" > 0);

-- Sin clave foránea a clientes: la fila sobrevive a la baja para saber que se cumplió. No guarda nombre, correo ni texto.
CREATE TABLE "solicitudes_baja_cuenta" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "clienteId" TEXT NOT NULL,
    "intencionId" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "versionTexto" TEXT NOT NULL,
    "solicitadaEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "confirmadaEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "ultimoIntentoEn" TIMESTAMP(3),
    "proximoIntentoEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "ultimoMotivo" TEXT,
    "leaseToken" TEXT,
    "leaseHasta" TIMESTAMP(3),
    "cerradaEn" TIMESTAMP(3),
    "instancia" TEXT,
    CONSTRAINT "solicitudes_baja_cuenta_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "solicitudes_baja_cuenta_intencionId_fkey" FOREIGN KEY ("intencionId") REFERENCES "intenciones_decision"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "solicitudes_baja_cuenta_estado_check" CHECK (
        "estado" IN ('PENDIENTE', 'EN_ESPERA', 'A_CONFIRMAR', 'EN_REVISION', 'CANCELADA', 'EJECUTADA')),
    CONSTRAINT "solicitudes_baja_cuenta_motivo_check" CHECK ("ultimoMotivo" IS NULL OR "ultimoMotivo" IN (
        'registro_inaccesible', 'pedido_en_curso', 'conflicto', 'error', 'reinicio', 'restauracion', 'incierta', 'intentos', 'plazo', 'sin_cuenta')),
    CONSTRAINT "solicitudes_baja_cuenta_cierre_check" CHECK (("cerradaEn" IS NOT NULL) = ("estado" IN ('CANCELADA', 'EJECUTADA'))),
    CONSTRAINT "solicitudes_baja_cuenta_lease_check" CHECK (("leaseToken" IS NULL) = ("leaseHasta" IS NULL) AND "intentos" >= 0)
);
CREATE UNIQUE INDEX "solicitudes_baja_cuenta_intencionId_key" ON "solicitudes_baja_cuenta"("intencionId");
CREATE UNIQUE INDEX "solicitudes_baja_cuenta_activa_key" ON "solicitudes_baja_cuenta"("clienteId")
    WHERE "estado" NOT IN ('CANCELADA', 'EJECUTADA');
CREATE INDEX "solicitudes_baja_cuenta_proximas_idx" ON "solicitudes_baja_cuenta"("proximoIntentoEn")
    WHERE "estado" IN ('PENDIENTE', 'EN_ESPERA');

CREATE FUNCTION "fn_sb_solicitud"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_intencion "intenciones_decision";
    v_anterior TEXT;
BEGIN
    SELECT * INTO v_intencion FROM "intenciones_decision" WHERE "id" = NEW."intencionId";
    IF NOT FOUND OR v_intencion."tipo" <> 'cuenta_eliminada' OR v_intencion."sujetoId" <> NEW."clienteId" THEN
        RAISE EXCEPTION 'DELIGO_SB_INTENCION_DISTINTA';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW."estado" <> 'PENDIENTE' OR v_intencion."cerradaEn" IS NOT NULL OR NOT EXISTS (SELECT 1 FROM "clientes" WHERE "id" = NEW."clienteId") THEN
            RAISE EXCEPTION 'DELIGO_SB_ALTA_INVALIDA';
        END IF;
        NEW."instancia" := "fn_rd_instancia"();
        RETURN NEW;
    END IF;
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."clienteId" IS DISTINCT FROM OLD."clienteId" OR NEW."solicitadaEn" IS DISTINCT FROM OLD."solicitadaEn"
       OR OLD."estado" IN ('CANCELADA', 'EJECUTADA') THEN
        RAISE EXCEPTION 'DELIGO_SB_INMUTABLE';
    END IF;
    IF NEW."intencionId" IS DISTINCT FROM OLD."intencionId" THEN
        -- Confirmación nueva: otra intención, abierta, después de haber anulado la anterior. Nunca se reutiliza ni se cambia
        -- durante los reintentos de una misma autorización.
        SELECT "resultado" INTO v_anterior FROM "intenciones_decision" WHERE "id" = OLD."intencionId";
        IF OLD."estado" <> 'A_CONFIRMAR' OR NEW."estado" <> 'PENDIENTE' OR v_anterior IS DISTINCT FROM 'anulada' OR v_intencion."cerradaEn" IS NOT NULL THEN
            RAISE EXCEPTION 'DELIGO_SB_INTENCION_FIJA';
        END IF;
        NEW."instancia" := "fn_rd_instancia"();
        NEW."confirmadaEn" := "fn_c3_ahora_utc"();
        RETURN NEW;
    END IF;
    IF NEW."instancia" IS DISTINCT FROM OLD."instancia" OR NEW."confirmadaEn" IS DISTINCT FROM OLD."confirmadaEn" THEN
        RAISE EXCEPTION 'DELIGO_SB_INMUTABLE';
    END IF;
    IF NEW."estado" = OLD."estado" THEN
        RETURN NEW;
    END IF;
    IF OLD."estado" = 'A_CONFIRMAR' AND NEW."estado" NOT IN ('CANCELADA', 'EJECUTADA') THEN
        RAISE EXCEPTION 'DELIGO_SB_FALTA_CONFIRMACION'; -- sólo la persona, con una intención nueva (arriba)
    END IF;
    IF NEW."estado" = 'EJECUTADA' AND (v_intencion."resultado" IS DISTINCT FROM 'ejecutada'
       OR EXISTS (SELECT 1 FROM "clientes" WHERE "id" = NEW."clienteId")) THEN
        RAISE EXCEPTION 'DELIGO_SB_NO_EJECUTADA';
    END IF;
    IF NEW."estado" = 'CANCELADA' AND v_intencion."resultado" IS DISTINCT FROM 'anulada' THEN
        RAISE EXCEPTION 'DELIGO_SB_INTENCION_SIN_ANULAR';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "sb_solicitud" BEFORE INSERT OR UPDATE ON "solicitudes_baja_cuenta" FOR EACH ROW EXECUTE FUNCTION "fn_sb_solicitud"();
CREATE TRIGGER "sb_solicitud_permanente" BEFORE DELETE OR TRUNCATE ON "solicitudes_baja_cuenta"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();

-- Una cancelación posterior al respaldo no consta afuera: al recuperar, toda solicitud vuelve a necesitar a la persona.
CREATE FUNCTION "fn_sb_restauracion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE "solicitudes_baja_cuenta" SET "estado" = 'A_CONFIRMAR', "ultimoMotivo" = 'restauracion', "leaseToken" = NULL, "leaseHasta" = NULL
    WHERE "estado" IN ('PENDIENTE', 'EN_ESPERA', 'EN_REVISION');
    RETURN NULL;
END;
$$;
CREATE TRIGGER "sb_restauracion" AFTER UPDATE OF "estado" ON "registro_control"
    FOR EACH ROW WHEN (OLD."estado" = 'NORMAL' AND NEW."estado" = 'RESTAURACION') EXECUTE FUNCTION "fn_sb_restauracion"();

CREATE OR REPLACE FUNCTION "fn_rd_registrar"(p_tipo TEXT, p_sujeto TEXT, p_datos JSONB, p_exige BOOLEAN) RETURNS void
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    v_reaplica TEXT := NULLIF(current_setting('deligo.reaplica', true), '');
    v_intencion TEXT := NULLIF(current_setting('deligo.intencion', true), '');
    v_control "registro_control";
    v_fila "intenciones_decision";
BEGIN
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

-- ---------------------------------------------------------------------------------------------------------
-- 4. Una retención terminada no protege para siempre
-- ---------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "fn_rd_baja_pendiente"(p_cliente TEXT, p_final BOOLEAN) RETURNS TEXT[] LANGUAGE sql VOLATILE AS $$
    WITH vinculos AS (SELECT * FROM "fn_rd_vinculos_de"(p_cliente)),
    baja AS (SELECT max("decididaEn") AS en FROM "registro_decisiones" WHERE "tipo" = 'cuenta_eliminada' AND "sujetoId" = p_cliente),
    mensajes AS (
        SELECT m.*, a."id" AS "adjuntoId", a."estado" AS "adjuntoEstado", CASE WHEN p_final
                THEN "fn_c3_cubierto"(m."pedidoId", m."id", a."id") OR EXISTS (
                    -- Estaba protegido cuando se decidió la baja. Vencida la gracia lo borra el mantenimiento, y
                    -- fn_rd_evidencia_vencida avisa si no lo hizo.
                    SELECT 1 FROM "retenciones_pedido" r, baja WHERE r."pedidoId" = m."pedidoId" AND r."desde" <= baja.en
                      AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > baja.en
                      AND (r."alcance" = 'pedido' OR EXISTS (SELECT 1 FROM "retenciones_elementos" e WHERE e."retencionId" = r."id"
                          AND (e."mensajeId" = m."id" OR e."adjuntoId" = a."id"))))
                ELSE "fn_c3_cubierto"(m."pedidoId", m."id", a."id") END AS protegido
        FROM vinculos v JOIN "chat_mensajes" m ON m."pedidoId" = v."pedidoId" AND v."mensajes" ? m."id"
        LEFT JOIN "adjuntos_chat" a ON a."mensajeId" = m."id" OR a."mensajeOrigenId" = m."id")
    SELECT COALESCE(array_agg(x.dato ORDER BY x.dato), '{}'::text[]) FROM (
        SELECT 'pedido' AS dato WHERE EXISTS (SELECT 1 FROM vinculos v JOIN "pedidos" p ON p."id" = v."pedidoId" WHERE
            p."clienteId" IS NOT NULL OR p."clienteNombre" <> 'Usuario eliminado' OR COALESCE(p."clienteTelefono", '') <> ''
            OR p."direccion" IS NOT NULL OR p."referencia" IS NOT NULL OR p."notas" IS NOT NULL OR p."lat" IS NOT NULL OR p."lng" IS NOT NULL)
        UNION ALL SELECT 'mensajes' WHERE EXISTS (SELECT 1 FROM mensajes m WHERE m."enmascaradoEn" IS NULL OR (NOT m.protegido
            AND (m."texto" <> 'Mensaje no disponible' OR m."imagenUrl" IS NOT NULL OR m."archivoUrl" IS NOT NULL OR m."archivoNombre" IS NOT NULL)))
        UNION ALL SELECT 'adjuntos' WHERE EXISTS (SELECT 1 FROM mensajes m WHERE (m."adjuntoEstado" = 'vinculado' AND NOT m.protegido)
            OR (m."adjuntoEstado" = 'eliminando' AND NOT EXISTS (SELECT 1 FROM "chat_attachment_deletion_jobs" j WHERE j."adjuntoId" = m."adjuntoId")))
        UNION ALL SELECT 'avisos' WHERE NOT p_final AND EXISTS (SELECT 1 FROM vinculos v JOIN "notificaciones" n ON n."pedidoId" = v."pedidoId"
            WHERE n."tipo" IN ('new_order', 'salon_new_order', 'operaciones_salon_new_order', 'order_update', 'new_delivery', 'review', 'chat')
              AND NOT "fn_rd_aviso_neutro"(n."tipo", n."titulo", n."cuerpo"))
    ) x
$$;

-- Contenido de mensajes ya enmascarados que ninguna retención protege desde hace más de p_margen: el mantenimiento
-- debió borrarlo. No se ve en ninguna pantalla, así que avisa; no cierra el servicio.
CREATE FUNCTION "fn_rd_evidencia_vencida"(p_margen INTERVAL) RETURNS BIGINT LANGUAGE sql VOLATILE AS $$
    SELECT count(*) FROM "chat_mensajes" m WHERE m."remitente" = 'cliente' AND m."clienteId" IS NULL
      AND m."enmascaradoEn" < "fn_c3_ahora_utc"() - p_margen
      AND (m."texto" <> 'Mensaje no disponible' OR m."imagenUrl" IS NOT NULL OR m."archivoUrl" IS NOT NULL
           OR EXISTS (SELECT 1 FROM "adjuntos_chat" a WHERE (a."mensajeId" = m."id" OR a."mensajeOrigenId" = m."id") AND a."estado" = 'vinculado'))
      AND NOT "fn_c3_cubierto"(m."pedidoId", m."id", NULL)
      AND NOT EXISTS (SELECT 1 FROM "retenciones_pedido" r WHERE r."pedidoId" = m."pedidoId"
          AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > "fn_c3_ahora_utc"() - p_margen)
$$;
