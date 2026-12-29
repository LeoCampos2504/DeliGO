-- ============================================================================================================
-- T7-F19-C7 (M85): retención de datos invitados en tres fases y registro de decisiones irreversibles
-- (T7_F19_C7_DISENO_TECNICO.md §5 y T7_F19_C7_REGISTRO_DECISIONES.md).
--
-- NO elimina ni modifica ningún dato existente. Agrega cuatro columnas nulas a pedidos_invitado, cuatro tablas y
-- triggers. Todo nace apagado: modo APAGADO, plazos sin valor, exigirIntencion apagado y registro sin iniciar.
-- Pasar a ACTIVO exige los plazos, el registro iniciado y una simulación reciente; hoy nada escribe esas condiciones.
--
-- Reemplaza TRES funciones de seguridad existentes. Cada una conserva todas sus reglas y suma una excepción,
-- que sólo vale dentro de una fase autorizada por fn_c7_motivo_rechazo:
--   · fn_c3_mensaje_autoria_inmutable (M82): vaciar la idempotencia (B) o reemplazar autorRef (C);
--   · fn_c3_adjunto_actualizar (M80): vaciar nombre y huellas de un adjunto ya borrado (B) o reemplazar autorRef (C);
--   · fn_c6_pedido_invitado_transicion (M84): reemplazar sesionOrigenId junto con la marca de C. Suma una segunda, que sólo vale
--     en RESTAURACION: volver a vincular un pedido cuya cuenta el respaldo no tiene, sin titular.
--
-- El registro de decisiones NO depende de C7 (H-C7-11): lo escriben triggers en la misma transacción que el cambio,
-- así que una versión anterior del código tampoco puede omitirlo.
-- ============================================================================================================

-- ---------------------------------------------------------------------------------------------------------
-- 1. Registro de decisiones
-- ---------------------------------------------------------------------------------------------------------

CREATE TABLE "registro_control" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "entorno" TEXT,
    "iniciadoEn" TIMESTAMP(3),
    "estado" TEXT NOT NULL DEFAULT 'NORMAL',
    "exigirIntencion" BOOLEAN NOT NULL DEFAULT false,
    "ultimaSecuencia" BIGINT NOT NULL DEFAULT 0,
    "ultimoHash" CHAR(64) NOT NULL DEFAULT repeat('0', 64),
    "conflictoEn" TIMESTAMP(3),
    "accesosCerradosEn" TIMESTAMP(3),
    CONSTRAINT "registro_control_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "registro_control_fila_unica_check" CHECK ("id" = 1),
    CONSTRAINT "registro_control_entorno_check" CHECK ("entorno" IS NULL OR "entorno" IN ('production', 'testing', 'local')),
    CONSTRAINT "registro_control_estado_check" CHECK ("estado" IN ('NORMAL', 'RESTAURACION')),
    CONSTRAINT "registro_control_inicio_check" CHECK (
        ("iniciadoEn" IS NULL) = ("entorno" IS NULL)
        AND ("iniciadoEn" IS NOT NULL OR ("ultimaSecuencia" = 0 AND "estado" = 'NORMAL' AND NOT "exigirIntencion"))),
    CONSTRAINT "registro_control_hash_check" CHECK ("ultimaSecuencia" >= 0 AND "ultimoHash" ~ '^[0-9a-f]{64}$')
);
INSERT INTO "registro_control" ("id") VALUES (1);

-- Identifica al servidor que está corriendo sobre ESTA tabla: base, tabla y arranque de PostgreSQL. Si no cambió desde que
-- se guardó una intención, no hubo restauración en el medio y la base sabe con certeza si se ejecutó. Restaurar un
-- respaldo, lógico o físico, siempre lo cambia; un reinicio común también, y por eso ante la duda decide una persona.
CREATE FUNCTION "fn_rd_instancia"() RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT concat_ws(':', (SELECT "oid" FROM pg_database WHERE "datname" = current_database()),
        to_regclass('intenciones_decision')::oid, extract(epoch FROM pg_postmaster_start_time()))
$$;

-- Intención: se guarda y se exporta ANTES de ejecutar. Sin decisión ni anulación, su resultado es incierto.
CREATE TABLE "intenciones_decision" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "sujetoId" TEXT NOT NULL,
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "exportadaEn" TIMESTAMP(3),
    "importadaEn" TIMESTAMP(3),
    "cerradaEn" TIMESTAMP(3),
    "resultado" TEXT,
    "instancia" TEXT,
    "motivoAnulacion" TEXT,
    "resueltaPor" TEXT,
    CONSTRAINT "intenciones_decision_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "intenciones_decision_id_check" CHECK ("id" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    CONSTRAINT "intenciones_decision_tipo_check" CHECK (
        "tipo" IN ('cuenta_eliminada', 'retencion_creada', 'retencion_ampliada', 'vinculacion', 'fase_a', 'fase_b', 'fase_c')),
    CONSTRAINT "intenciones_decision_cierre_check" CHECK (
        ("cerradaEn" IS NULL) = ("resultado" IS NULL) AND ("resultado" IS NULL OR "resultado" IN ('ejecutada', 'anulada'))),
    -- «importada»: la anulación ya constaba en el registro externo.
    CONSTRAINT "intenciones_decision_anulacion_check" CHECK (
        ("motivoAnulacion" IS NOT NULL) = ("resultado" IS NOT DISTINCT FROM 'anulada')
        AND ("motivoAnulacion" IS NULL OR "motivoAnulacion" IN ('no_ejecutada', 'resolucion_manual', 'importada'))
        AND ("motivoAnulacion" IS DISTINCT FROM 'resolucion_manual' OR "resueltaPor" IS NOT NULL))
);
CREATE INDEX "intenciones_decision_abiertas_idx" ON "intenciones_decision"("creadaEn") WHERE "cerradaEn" IS NULL;

CREATE TABLE "registro_decisiones" (
    "id" BIGSERIAL NOT NULL,
    "decisionId" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "tipo" TEXT NOT NULL,
    "sujetoId" TEXT NOT NULL,
    "datos" JSONB NOT NULL DEFAULT '{}',
    "decididaEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "intencionId" TEXT,
    "secuencia" BIGINT,
    "cuerpo" TEXT,
    "hash" CHAR(64),
    "selladaEn" TIMESTAMP(3),
    "exportadaEn" TIMESTAMP(3),
    "importadaEn" TIMESTAMP(3),
    "reaplicadaEn" TIMESTAMP(3),
    "resultadoReaplicacion" TEXT,
    "revisadaEn" TIMESTAMP(3),
    "revisadaPor" TEXT,
    CONSTRAINT "registro_decisiones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "registro_decisiones_tipo_check" CHECK ("tipo" IN (
        'inicio_registro', 'control', 'latido', 'intencion_anulada', 'cuenta_eliminada', 'retencion_creada',
        'retencion_ampliada', 'retencion_resuelta', 'vinculacion', 'fase_a', 'fase_b', 'fase_c')),
    CONSTRAINT "registro_decisiones_sello_check" CHECK (
        ("secuencia" IS NULL) = ("cuerpo" IS NULL) AND ("secuencia" IS NULL) = ("hash" IS NULL)
        AND ("secuencia" IS NULL) = ("selladaEn" IS NULL) AND ("exportadaEn" IS NULL OR "secuencia" IS NOT NULL)),
    CONSTRAINT "registro_decisiones_reaplicacion_check" CHECK (
        ("reaplicadaEn" IS NULL) = ("resultadoReaplicacion" IS NULL)
        AND ("reaplicadaEn" IS NULL OR "importadaEn" IS NOT NULL)
        AND ("resultadoReaplicacion" IS NULL
            OR "resultadoReaplicacion" IN ('aplicada', 'sin_efecto', 'omitida', 'ya_presente', 'sin_titular', 'aplicada_sin_cuenta'))),
    CONSTRAINT "registro_decisiones_revision_check" CHECK (
        ("revisadaEn" IS NULL) = ("revisadaPor" IS NULL)
        AND ("revisadaEn" IS NULL OR "resultadoReaplicacion" = 'sin_titular'))
);
CREATE UNIQUE INDEX "registro_decisiones_decisionId_key" ON "registro_decisiones"("decisionId");
CREATE UNIQUE INDEX "registro_decisiones_secuencia_key" ON "registro_decisiones"("secuencia");
CREATE UNIQUE INDEX "registro_decisiones_intencionId_key" ON "registro_decisiones"("intencionId");
CREATE INDEX "registro_decisiones_sujetoId_tipo_idx" ON "registro_decisiones"("sujetoId", "tipo");
CREATE INDEX "registro_decisiones_sin_exportar_idx" ON "registro_decisiones"("id") WHERE "exportadaEn" IS NULL;
CREATE INDEX "registro_decisiones_sin_reaplicar_idx" ON "registro_decisiones"("secuencia")
    WHERE "importadaEn" IS NOT NULL AND "reaplicadaEn" IS NULL;
CREATE INDEX "registro_decisiones_vinculos_idx" ON "registro_decisiones"(("datos" ->> 'clienteId')) WHERE "tipo" = 'vinculacion';

-- ---------------------------------------------------------------------------------------------------------
-- 2. Retención de invitados: control y marcas
-- ---------------------------------------------------------------------------------------------------------

-- Plazos en días desde el cierre del pedido, sin valor: los aprueba el operador (D-C7-4 a D-C7-6, D-C7-14).
CREATE TABLE "retencion_invitados_control" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "modo" TEXT NOT NULL DEFAULT 'APAGADO',
    "diasAcceso" INTEGER,
    "diasDatos" INTEGER,
    "diasVinculos" INTEGER,
    "diasAuditoria" INTEGER,
    "enmascararNegocio" BOOLEAN,
    "ultimaSimulacionEn" TIMESTAMP(3),
    "actualizadoEn" TIMESTAMP(3),
    "actualizadoPor" TEXT,
    CONSTRAINT "retencion_invitados_control_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "retencion_invitados_control_fila_unica_check" CHECK ("id" = 1),
    CONSTRAINT "retencion_invitados_control_modo_check" CHECK ("modo" IN ('APAGADO', 'SIMULACION', 'ACTIVO')),
    -- El acceso invitado dura 30 días desde el cierre: la fase A no puede adelantarse.
    CONSTRAINT "retencion_invitados_control_plazos_check" CHECK (
        ("diasAcceso" IS NULL OR "diasAcceso" >= 30) AND ("diasDatos" IS NULL OR "diasDatos" >= 1)
        AND ("diasVinculos" IS NULL OR "diasVinculos" >= 1) AND ("diasAuditoria" IS NULL OR "diasAuditoria" >= 0)),
    CONSTRAINT "retencion_invitados_control_activo_check" CHECK ("modo" <> 'ACTIVO' OR (
        "diasAcceso" IS NOT NULL AND "diasDatos" IS NOT NULL AND "diasVinculos" IS NOT NULL
        AND "diasAuditoria" IS NOT NULL AND "enmascararNegocio" IS NOT NULL))
);
INSERT INTO "retencion_invitados_control" ("id") VALUES (1);

ALTER TABLE "pedidos_invitado" ADD COLUMN "accesoCerradoEn" TIMESTAMP(3);
ALTER TABLE "pedidos_invitado" ADD COLUMN "ultimaRevocacionEn" TIMESTAMP(3);
ALTER TABLE "pedidos_invitado" ADD COLUMN "sanitizadoEn" TIMESTAMP(3);
ALTER TABLE "pedidos_invitado" ADD COLUMN "desvinculadoEn" TIMESTAMP(3);
ALTER TABLE "pedidos_invitado" ADD CONSTRAINT "pedidos_invitado_fases_check" CHECK (
    ("ultimaRevocacionEn" IS NULL OR "accesoCerradoEn" IS NOT NULL)
    AND ("sanitizadoEn" IS NULL OR ("accesoCerradoEn" IS NOT NULL AND "sanitizadoEn" >= "accesoCerradoEn"))
    AND ("desvinculadoEn" IS NULL OR ("sanitizadoEn" IS NOT NULL AND "desvinculadoEn" >= "sanitizadoEn"))) NOT VALID;
ALTER TABLE "pedidos_invitado" VALIDATE CONSTRAINT "pedidos_invitado_fases_check";
CREATE INDEX "pedidos_invitado_fases_pendientes_idx" ON "pedidos_invitado"("pedidoId") WHERE "desvinculadoEn" IS NULL;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Registro: funciones y triggers
-- ---------------------------------------------------------------------------------------------------------

-- Candado de aviso de C7. Cada fase lo toma compartido y todo cambio de control lo toma exclusivo: al confirmarse un
-- apagado no queda ninguna fase en curso y las que esperan ya leen el modo nuevo (H-C7-12).
CREATE FUNCTION "fn_c7_candado"(p_exclusivo BOOLEAN) RETURNS void LANGUAGE plpgsql VOLATILE AS $$
BEGIN
    IF p_exclusivo THEN
        PERFORM pg_advisory_xact_lock(7185, 1);
    ELSE
        PERFORM pg_advisory_xact_lock_shared(7185, 1);
    END IF;
END;
$$;

-- Escribe la decisión en la transacción que la ejecuta. Los parámetros de sesión sólo identifican la intención o la
-- decisión que se vuelve a aplicar; su validez la comprueba la base.
CREATE FUNCTION "fn_rd_registrar"(p_tipo TEXT, p_sujeto TEXT, p_datos JSONB, p_exige BOOLEAN) RETURNS void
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

CREATE FUNCTION "fn_rd_iso"(p_fecha TIMESTAMP(3)) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT to_char(p_fecha, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

-- Textos neutros que deja el borrado de cuenta en los avisos (NEUTRAL_NOTIFICATION_COPY; las pruebas comparan los dos).
CREATE FUNCTION "fn_rd_aviso_neutro"(p_tipo TEXT, p_titulo TEXT, p_cuerpo TEXT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
    SELECT (p_tipo, p_titulo, p_cuerpo) IN (
        ('new_order', 'Pedido recibido', 'Los datos del cliente ya no están disponibles.'),
        ('salon_new_order', 'Pedido recibido', 'Los datos del cliente ya no están disponibles.'),
        ('operaciones_salon_new_order', 'Pedido recibido', 'Los datos del cliente ya no están disponibles.'),
        ('order_update', 'Pedido actualizado', 'Los datos del cliente ya no están disponibles.'),
        ('new_delivery', 'Entrega', 'Los datos de entrega del cliente ya no están disponibles.'),
        ('review', 'Reseña', 'Los datos del cliente ya no están disponibles.'),
        ('chat', 'Mensaje no disponible', 'El contenido del mensaje ya no está disponible.'))
$$;

-- Pedidos de esta base que una cuenta había vinculado, según el registro, y los mensajes que se borran con ella.
CREATE FUNCTION "fn_rd_vinculos_de"(p_cliente TEXT) RETURNS TABLE("pedidoId" TEXT, "mensajes" JSONB) LANGUAGE sql STABLE AS $$
    SELECT d."sujetoId", d."datos" -> 'mensajes' FROM "registro_decisiones" d JOIN "pedidos_invitado" i ON i."pedidoId" = d."sujetoId"
    WHERE d."tipo" = 'vinculacion' AND d."datos" ->> 'clienteId' = p_cliente AND (d."importadaEn" IS NULL OR d."reaplicadaEn" IS NOT NULL)
$$;

-- Lo que la baja de una cuenta todavía no retiró de los pedidos que había vinculado, por categoría. No mira si la cuenta
-- existe: su ausencia no prueba que sus datos se hayan ido. Lo protegido por una retención se conserva, enmascarado.
-- p_final (apertura): el contenido de un pedido que tuvo una retención lo termina de borrar el mantenimiento, sin plazo acá.
CREATE FUNCTION "fn_rd_baja_pendiente"(p_cliente TEXT, p_final BOOLEAN) RETURNS TEXT[] LANGUAGE sql VOLATILE AS $$
    WITH vinculos AS (SELECT * FROM "fn_rd_vinculos_de"(p_cliente)),
    mensajes AS (
        SELECT m.*, a."id" AS "adjuntoId", a."estado" AS "adjuntoEstado", CASE WHEN p_final
                THEN EXISTS (SELECT 1 FROM "retenciones_pedido" r WHERE r."pedidoId" = m."pedidoId")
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

-- ¿El estado de la base corresponde a lo que dice la decisión? Un sujeto que la base no tiene no contradice nada.
-- p_final: comprobación de apertura; admite retenciones que ya terminaron y se pudieron depurar.
CREATE FUNCTION "fn_rd_efecto"(p_tipo TEXT, p_sujeto TEXT, p_datos JSONB, p_final BOOLEAN) RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    v_retencion "retenciones_pedido";
BEGIN
    IF p_tipo = 'cuenta_eliminada' THEN
        RETURN NOT EXISTS (SELECT 1 FROM "clientes" WHERE "id" = p_sujeto) AND cardinality("fn_rd_baja_pendiente"(p_sujeto, p_final)) = 0;
    ELSIF p_tipo = 'vinculacion' THEN
        -- Con la cuenta de la decisión o, si esa cuenta ya no existe, vinculado y sin titular: nunca otra vez invitado.
        RETURN NOT EXISTS (
            SELECT 1 FROM "pedidos_invitado" i JOIN "pedidos" p ON p."id" = i."pedidoId" WHERE i."pedidoId" = p_sujeto AND (
                i."vinculadoEn" IS NULL OR p."clienteId" IS DISTINCT FROM i."vinculadoClienteId"
                OR i."vinculadoClienteId" IS DISTINCT FROM (SELECT "id" FROM "clientes" WHERE "id" = p_datos ->> 'clienteId')));
    ELSIF p_tipo IN ('fase_a', 'fase_b', 'fase_c') THEN
        RETURN NOT EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = p_sujeto AND CASE p_tipo
            WHEN 'fase_a' THEN "accesoCerradoEn" WHEN 'fase_b' THEN "sanitizadoEn" ELSE "desvinculadoEn" END IS NULL);
    ELSIF p_tipo IN ('retencion_creada', 'retencion_ampliada', 'retencion_resuelta') THEN
        IF NOT EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = p_sujeto) THEN
            RETURN TRUE;
        END IF;
        SELECT * INTO v_retencion FROM "retenciones_pedido" WHERE "id" = p_datos ->> 'retencionId' AND "pedidoId" = p_sujeto;
        IF NOT FOUND THEN
            RETURN p_final AND (p_tipo <> 'retencion_creada'
                OR (p_datos ->> 'hasta')::timestamp(3) + INTERVAL '30 days' <= "fn_c3_ahora_utc"());
        END IF;
        IF p_tipo = 'retencion_resuelta' THEN
            RETURN "fn_rd_iso"(v_retencion."resueltaEn") IS NOT DISTINCT FROM p_datos ->> 'resueltaEn'
                AND v_retencion."estadoFinal" IS NOT DISTINCT FROM p_datos ->> 'estadoFinal';
        END IF;
        IF p_tipo = 'retencion_creada' AND (v_retencion."motivo" IS DISTINCT FROM p_datos ->> 'motivo'
           OR "fn_rd_iso"(v_retencion."desde") IS DISTINCT FROM p_datos ->> 'desde'
           OR "fn_rd_iso"(v_retencion."hasta") IS DISTINCT FROM p_datos ->> 'hasta') THEN
            RETURN FALSE;
        END IF;
        RETURN v_retencion."alcance" = 'pedido' OR (p_datos ->> 'alcance' IS DISTINCT FROM 'pedido' AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(p_datos -> 'elementos') e WHERE NOT EXISTS (
                SELECT 1 FROM "retenciones_elementos" x WHERE x."id" = e ->> 'id' AND x."retencionId" = v_retencion."id")));
    END IF;
    RETURN TRUE;
END;
$$;

-- Vinculaciones recuperadas cuya cuenta no estaba en el respaldo y que nadie revisó. Si la cuenta además se borró después,
-- no hay nada que revisar: el pedido queda igual que en la historia original.
CREATE FUNCTION "fn_rd_sin_titular"() RETURNS BIGINT LANGUAGE sql STABLE AS $$
    SELECT count(*) FROM "registro_decisiones" d WHERE d."resultadoReaplicacion" = 'sin_titular' AND d."revisadaEn" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "registro_decisiones" b WHERE b."tipo" = 'cuenta_eliminada' AND b."sujetoId" = d."datos" ->> 'clienteId')
$$;

-- Filas del registro: nada se borra ni se reescribe. Sellar asigna el número siguiente y encadena con el anterior.
CREATE FUNCTION "fn_rd_decision"() RETURNS trigger LANGUAGE plpgsql AS $$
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
                   WHEN 'omitida' THEN NEW."tipo" NOT IN ('inicio_registro', 'control', 'latido', 'intencion_anulada')
                   WHEN 'sin_titular' THEN NEW."tipo" <> 'vinculacion'
                       OR NOT EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."sujetoId" AND "vinculadoClienteId" IS NULL)
                   WHEN 'aplicada_sin_cuenta' THEN NEW."tipo" <> 'cuenta_eliminada'
                       OR NOT EXISTS (SELECT 1 FROM "fn_rd_vinculos_de"(NEW."sujetoId"))
                   ELSE NEW."tipo" IN ('inicio_registro', 'control', 'latido', 'intencion_anulada') END)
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
CREATE TRIGGER "rd_decision" BEFORE INSERT OR UPDATE ON "registro_decisiones"
    FOR EACH ROW EXECUTE FUNCTION "fn_rd_decision"();

CREATE FUNCTION "fn_rd_intencion"() RETURNS trigger LANGUAGE plpgsql AS $$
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
    IF NEW."motivoAnulacion" = 'importada' AND NOT EXISTS (SELECT 1 FROM "registro_decisiones"
        WHERE "intencionId" = NEW."id" AND "tipo" = 'intencion_anulada' AND "importadaEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_RD_IMPORTACION';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "rd_intencion" BEFORE INSERT OR UPDATE ON "intenciones_decision"
    FOR EACH ROW EXECUTE FUNCTION "fn_rd_intencion"();

-- Una anulación deja constancia de que lo anunciado no se ejecutó. Al importar un registro, la constancia ya existe.
CREATE FUNCTION "fn_rd_intencion_anulada"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "registro_decisiones" WHERE "intencionId" = NEW."id") THEN
        INSERT INTO "registro_decisiones" ("tipo", "sujetoId", "datos", "intencionId")
        VALUES ('intencion_anulada', NEW."sujetoId", jsonb_build_object('tipoAnulado', NEW."tipo",
            'motivo', NEW."motivoAnulacion", 'exportada', NEW."exportadaEn" IS NOT NULL), NEW."id");
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER "rd_intencion_anulada" AFTER UPDATE OF "cerradaEn" ON "intenciones_decision"
    FOR EACH ROW WHEN (NEW."resultado" = 'anulada' AND OLD."resultado" IS NULL)
    EXECUTE FUNCTION "fn_rd_intencion_anulada"();

CREATE FUNCTION "fn_rd_permanente"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'DELIGO_RD_PERMANENTE';
END;
$$;
CREATE TRIGGER "rd_decision_permanente" BEFORE DELETE OR TRUNCATE ON "registro_decisiones"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();
CREATE TRIGGER "rd_intencion_permanente" BEFORE DELETE OR TRUNCATE ON "intenciones_decision"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();
CREATE TRIGGER "rd_control_permanente" BEFORE DELETE OR TRUNCATE ON "registro_control"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();
CREATE TRIGGER "c7_control_permanente" BEFORE DELETE OR TRUNCATE ON "retencion_invitados_control"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();

CREATE FUNCTION "fn_rd_control"() RETURNS trigger LANGUAGE plpgsql AS $$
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
    IF NEW."estado" IS DISTINCT FROM OLD."estado" THEN
        PERFORM "fn_c7_candado"(true);
        IF NEW."estado" = 'RESTAURACION' THEN
            NEW."accesosCerradosEn" := NULL;
            -- El respaldo trae el modo y los plazos de entonces: C7 queda apagada hasta que alguien vuelva a encenderla.
            UPDATE "retencion_invitados_control" SET "modo" = 'APAGADO' WHERE "modo" <> 'APAGADO';
        ELSIF NEW."accesosCerradosEn" IS NULL OR NEW."conflictoEn" IS NOT NULL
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
CREATE TRIGGER "rd_control" BEFORE UPDATE ON "registro_control" FOR EACH ROW EXECUTE FUNCTION "fn_rd_control"();

CREATE FUNCTION "fn_rd_control_cambios"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."estado" IS DISTINCT FROM OLD."estado" THEN
        PERFORM "fn_rd_registrar"('control', 'registro', jsonb_build_object('campo', 'estado', 'valor', NEW."estado"), false);
    END IF;
    IF NEW."exigirIntencion" IS DISTINCT FROM OLD."exigirIntencion" THEN
        PERFORM "fn_rd_registrar"('control', 'registro', jsonb_build_object('campo', 'exigirIntencion', 'valor', NEW."exigirIntencion"), false);
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER "rd_control_cambios" AFTER UPDATE OF "estado", "exigirIntencion" ON "registro_control"
    FOR EACH ROW EXECUTE FUNCTION "fn_rd_control_cambios"();

-- Decisiones sobre cuentas, retenciones y vínculos.
CREATE FUNCTION "fn_rd_cuenta_baja"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM "fn_rd_registrar"('cuenta_eliminada', OLD."id", '{}'::jsonb, false);
    RETURN NULL;
END;
$$;
CREATE TRIGGER "rd_cuenta_baja" AFTER DELETE ON "clientes" FOR EACH ROW EXECUTE FUNCTION "fn_rd_cuenta_baja"();

-- Al commit, para incluir los elementos que se cargan después de la retención en la misma transacción.
CREATE FUNCTION "fn_rd_retencion_alta"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM "fn_rd_registrar"('retencion_creada', NEW."pedidoId", jsonb_build_object(
        'retencionId', NEW."id", 'motivo', NEW."motivo", 'alcance', NEW."alcance",
        'desde', "fn_rd_iso"(NEW."desde"), 'hasta', "fn_rd_iso"(NEW."hasta"),
        'elementos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e."id", 'adjuntoId', e."adjuntoId", 'mensajeId', e."mensajeId") ORDER BY e."id")
            FROM "retenciones_elementos" e WHERE e."retencionId" = NEW."id"), '[]'::jsonb)), false);
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "rd_retencion_alta" AFTER INSERT ON "retenciones_pedido"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "fn_rd_retencion_alta"();

CREATE FUNCTION "fn_rd_retencion_elemento"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "registro_decisiones" d WHERE d."sujetoId" = NEW."pedidoId" AND d."tipo" IN ('retencion_creada', 'retencion_ampliada')
          AND d."datos" -> 'elementos' @> jsonb_build_array(jsonb_build_object('id', NEW."id"))) THEN
        PERFORM "fn_rd_registrar"('retencion_ampliada', NEW."pedidoId", jsonb_build_object('retencionId', NEW."retencionId",
            'elementos', jsonb_build_array(jsonb_build_object('id', NEW."id", 'adjuntoId', NEW."adjuntoId", 'mensajeId', NEW."mensajeId"))), false);
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "rd_retencion_elemento" AFTER INSERT ON "retenciones_elementos"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "fn_rd_retencion_elemento"();

CREATE FUNCTION "fn_rd_retencion_resuelta"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM "fn_rd_registrar"('retencion_resuelta', NEW."pedidoId", jsonb_build_object(
        'retencionId', NEW."id", 'resueltaEn', "fn_rd_iso"(NEW."resueltaEn"), 'estadoFinal', NEW."estadoFinal"), false);
    RETURN NULL;
END;
$$;
CREATE TRIGGER "rd_retencion_resuelta" AFTER UPDATE OF "resueltaEn" ON "retenciones_pedido"
    FOR EACH ROW WHEN (OLD."resueltaEn" IS NULL AND NEW."resueltaEn" IS NOT NULL)
    EXECUTE FUNCTION "fn_rd_retencion_resuelta"();

CREATE FUNCTION "fn_rd_pedido_invitado"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."accesoCerradoEn" IS NULL AND NEW."accesoCerradoEn" IS NOT NULL THEN
        PERFORM "fn_rd_registrar"('fase_a', NEW."pedidoId", '{}'::jsonb, true);
    END IF;
    IF OLD."sanitizadoEn" IS NULL AND NEW."sanitizadoEn" IS NOT NULL THEN
        -- La política con que se ejecutó: al recuperar vale ésta, no la que tenga el respaldo.
        PERFORM "fn_rd_registrar"('fase_b', NEW."pedidoId", (SELECT jsonb_build_object('enmascararNegocio', "enmascararNegocio")
            FROM "retencion_invitados_control" WHERE "id" = 1), true);
    END IF;
    IF OLD."desvinculadoEn" IS NULL AND NEW."desvinculadoEn" IS NOT NULL THEN
        PERFORM "fn_rd_registrar"('fase_c', NEW."pedidoId", '{}'::jsonb, true);
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER "rd_pedido_invitado" AFTER UPDATE ON "pedidos_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_rd_pedido_invitado"();

-- Al commit, para incluir los mensajes que la vinculación asocia a la cuenta en la misma transacción (C6 §5).
CREATE FUNCTION "fn_rd_vinculacion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM "fn_rd_registrar"('vinculacion', NEW."pedidoId", jsonb_build_object(
        'clienteId', NEW."vinculadoClienteId", 'vinculadoEn', "fn_rd_iso"(NEW."vinculadoEn"),
        'mensajes', COALESCE((SELECT jsonb_agg(m."id" ORDER BY m."id") FROM "chat_mensajes" m
            WHERE m."pedidoId" = NEW."pedidoId" AND m."borradoConClienteId" = NEW."vinculadoClienteId"), '[]'::jsonb)), false);
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "rd_vinculacion" AFTER UPDATE ON "pedidos_invitado"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."vinculadoEn" IS NULL AND NEW."vinculadoEn" IS NOT NULL)
    EXECUTE FUNCTION "fn_rd_vinculacion"();

-- ---------------------------------------------------------------------------------------------------------
-- 4. Fases A → B → C
-- ---------------------------------------------------------------------------------------------------------

CREATE FUNCTION "fn_c7_control"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM "fn_c7_candado"(true);
    IF NEW."modo" = 'ACTIVO' THEN
        IF OLD."modo" = 'ACTIVO' THEN
            IF ROW(NEW."diasAcceso", NEW."diasDatos", NEW."diasVinculos", NEW."diasAuditoria", NEW."enmascararNegocio")
               IS DISTINCT FROM ROW(OLD."diasAcceso", OLD."diasDatos", OLD."diasVinculos", OLD."diasAuditoria", OLD."enmascararNegocio") THEN
                RAISE EXCEPTION 'DELIGO_C7_PLAZOS_EN_ACTIVO'; -- se cambian apagado y con una simulación nueva
            END IF;
        ELSIF OLD."modo" <> 'SIMULACION' OR NEW."ultimaSimulacionEn" IS NULL
           OR NEW."ultimaSimulacionEn" < "fn_c3_ahora_utc"() - INTERVAL '24 hours' THEN
            RAISE EXCEPTION 'DELIGO_C7_SIN_SIMULACION';
        ELSIF NOT EXISTS (SELECT 1 FROM "registro_control" WHERE "iniciadoEn" IS NOT NULL AND "estado" = 'NORMAL' AND "conflictoEn" IS NULL) THEN
            RAISE EXCEPTION 'DELIGO_C7_SIN_REGISTRO';
        END IF;
    END IF;
    NEW."actualizadoEn" := "fn_c3_ahora_utc"();
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c7_control" BEFORE UPDATE ON "retencion_invitados_control" FOR EACH ROW EXECUTE FUNCTION "fn_c7_control"();

CREATE FUNCTION "fn_c7_control_cambios"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM "fn_rd_registrar"('control', 'retencion_invitados', jsonb_build_object('campo', 'modo', 'valor', NEW."modo",
        'diasAcceso', NEW."diasAcceso", 'diasDatos', NEW."diasDatos", 'diasVinculos', NEW."diasVinculos",
        'diasAuditoria', NEW."diasAuditoria", 'enmascararNegocio', NEW."enmascararNegocio"), false);
    RETURN NULL;
END;
$$;
CREATE TRIGGER "c7_control_cambios" AFTER UPDATE ON "retencion_invitados_control"
    FOR EACH ROW WHEN (OLD."modo" IS DISTINCT FROM NEW."modo") EXECUTE FUNCTION "fn_c7_control_cambios"();

-- ÚNICO lugar donde se decide si algo frena una fase. F19-D reemplaza esta función para sumar sus restricciones.
-- Cualquier retención vigente o en gracia, de cualquier alcance, frena B y C para el pedido entero.
CREATE FUNCTION "fn_c7_impedimento"(p_pedido TEXT, p_fase TEXT) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
BEGIN
    IF p_fase IN ('fase_b', 'fase_c') AND EXISTS (
        SELECT 1 FROM "retenciones_pedido" r WHERE r."pedidoId" = p_pedido
          AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > "fn_c3_ahora_utc"()) THEN
        RETURN 'DELIGO_C3_EVIDENCIA_RETENIDA';
    END IF;
    RETURN NULL;
END;
$$;

-- NULL si la transacción está autorizada a ejecutar esta fase sobre este pedido; si no, el código de rechazo.
CREATE FUNCTION "fn_c7_motivo_rechazo"(p_pedido TEXT, p_fase TEXT) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    v_control "registro_control";
    v_modo TEXT;
BEGIN
    -- En otro aislamiento la lectura del modo podría ser anterior a un apagado ya confirmado.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RETURN 'DELIGO_C7_AISLAMIENTO';
    END IF;
    PERFORM "fn_c7_candado"(false);
    SELECT * INTO v_control FROM "registro_control" WHERE "id" = 1;
    IF v_control."estado" = 'RESTAURACION' THEN
        IF EXISTS (SELECT 1 FROM "registro_decisiones" WHERE "decisionId" = NULLIF(current_setting('deligo.reaplica', true), '')
            AND "tipo" = p_fase AND "sujetoId" = p_pedido AND "importadaEn" IS NOT NULL AND "reaplicadaEn" IS NULL) THEN
            RETURN NULL;
        END IF;
        RETURN 'DELIGO_C7_APAGADO';
    END IF;
    SELECT "modo" INTO v_modo FROM "retencion_invitados_control" WHERE "id" = 1;
    IF v_modo IS DISTINCT FROM 'ACTIVO' OR v_control."conflictoEn" IS NOT NULL THEN
        RETURN 'DELIGO_C7_APAGADO';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "intenciones_decision" WHERE "id" = NULLIF(current_setting('deligo.intencion', true), '')
        AND "tipo" = p_fase AND "sujetoId" = p_pedido AND "exportadaEn" IS NOT NULL AND "cerradaEn" IS NULL) THEN
        RETURN 'DELIGO_RD_SIN_INTENCION';
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION "fn_c7_alta_sin_marcas"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'DELIGO_C7_ORDEN';
END;
$$;
CREATE TRIGGER "c7_alta_sin_marcas" BEFORE INSERT ON "pedidos_invitado"
    FOR EACH ROW WHEN (NEW."accesoCerradoEn" IS NOT NULL OR NEW."ultimaRevocacionEn" IS NOT NULL
        OR NEW."sanitizadoEn" IS NOT NULL OR NEW."desvinculadoEn" IS NOT NULL)
    EXECUTE FUNCTION "fn_c7_alta_sin_marcas"();

-- Datos personales que la fase B todavía no retiró de un pedido (diseño §5.6), por categoría. Lista vacía: completa.
-- p_negocio: política sobre los mensajes del negocio y de PyR (D-C7-6). Lo que no se reconoce cuenta como pendiente.
CREATE FUNCTION "fn_c7_datos_pendientes"(p_pedido TEXT, p_negocio BOOLEAN) RETURNS TEXT[] LANGUAGE sql VOLATILE AS $$
    SELECT COALESCE(array_agg(x.dato ORDER BY x.dato), '{}'::text[]) FROM (
        SELECT 'pedido' AS dato WHERE EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = p_pedido AND (
            "clienteNombre" NOT IN ('Invitado', 'Usuario eliminado') OR COALESCE("clienteTelefono", '') <> ''
            OR "direccion" IS NOT NULL OR "referencia" IS NOT NULL OR "notas" IS NOT NULL
            OR "lat" IS NOT NULL OR "lng" IS NOT NULL OR "idempotencyFingerprint" IS NOT NULL))
        UNION ALL SELECT 'motivo_cancelacion' WHERE EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = p_pedido
            AND COALESCE("canceladoMotivo", '') NOT IN ('', 'Motivo no disponible'))
        UNION ALL SELECT 'eventos' WHERE EXISTS (SELECT 1 FROM "pedido_eventos" WHERE "pedidoId" = p_pedido
            AND "nota" NOT IN ('', 'Motivo no disponible'))
        UNION ALL SELECT 'auditoria' WHERE EXISTS (SELECT 1 FROM "audit_logs" WHERE "recurso" = 'pedido' AND "recursoId" = p_pedido
            AND "detalle" ~ '"nota"\s*:(?!\s*(null|""|"Motivo no disponible"))')
        UNION ALL SELECT 'mensajes' WHERE EXISTS (SELECT 1 FROM "chat_mensajes" m WHERE m."pedidoId" = p_pedido
            AND (m."autorInvitado" OR (p_negocio IS TRUE AND m."remitente" <> 'cliente'))
            AND (m."enmascaradoEn" IS NULL OR m."texto" <> 'Mensaje no disponible' OR m."huellaIdempotencia" IS NOT NULL
                 OR m."claveIdempotencia" IS NOT NULL OR m."archivoNombre" IS NOT NULL OR m."imagenUrl" IS NOT NULL
                 OR m."archivoUrl" IS NOT NULL))
        UNION ALL SELECT 'adjuntos' WHERE EXISTS (SELECT 1 FROM "adjuntos_chat" WHERE "pedidoId" = p_pedido
            AND ("nombrePresentacion" IS NOT NULL OR "huella" <> repeat('0', 64) OR "sha256" <> repeat('0', 64)))
        UNION ALL SELECT 'avisos' WHERE EXISTS (SELECT 1 FROM "notificaciones" n WHERE n."pedidoId" = p_pedido
            AND n."userType" <> 'cliente' -- los de la cuenta vinculada son de la propia persona
            AND n."tipo" NOT IN ('account_update', 'mesa_order_ready', 'review_request', 'general')
            AND NOT "fn_rd_aviso_neutro"(n."tipo", n."titulo", n."cuerpo"))
        UNION ALL SELECT 'cobertura' WHERE EXISTS (SELECT 1 FROM "evaluaciones_cobertura" WHERE "pedidoId" = p_pedido
            AND ("precisionMetros" IS NOT NULL OR "distanciaBordeMetros" IS NOT NULL OR "grupoIntento" IS NOT NULL))
        UNION ALL SELECT 'intento_compra' WHERE EXISTS (SELECT 1 FROM "pedidos" p JOIN "intentos_compra_invitado" i
            ON i."negocioId" = p."negocioId" AND i."idempotencyKey"::text = p."idempotencyKey" WHERE p."id" = p_pedido)
    ) x
$$;

-- Cada marca se escribe una vez, en orden, con la hora de la base y sólo si la fase quedó completa.
CREATE FUNCTION "fn_c7_marcas"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_ahora TIMESTAMP(3);
    v_control "retencion_invitados_control";
    v_restaura BOOLEAN;
    v_fase TEXT;
    v_motivo TEXT;
    v_cierre TIMESTAMP(3);
    v_negocio BOOLEAN;
    v_pendientes TEXT[];
BEGIN
    IF (OLD."accesoCerradoEn" IS NOT NULL AND (NEW."accesoCerradoEn" IS DISTINCT FROM OLD."accesoCerradoEn"
            OR NEW."ultimaRevocacionEn" IS DISTINCT FROM OLD."ultimaRevocacionEn"))
       OR (OLD."sanitizadoEn" IS NOT NULL AND NEW."sanitizadoEn" IS DISTINCT FROM OLD."sanitizadoEn")
       OR (OLD."desvinculadoEn" IS NOT NULL AND NEW."desvinculadoEn" IS DISTINCT FROM OLD."desvinculadoEn") THEN
        RAISE EXCEPTION 'DELIGO_C7_MARCA_INMUTABLE';
    END IF;

    IF OLD."accesoCerradoEn" IS NULL THEN
        IF NEW."sanitizadoEn" IS NOT NULL OR NEW."desvinculadoEn" IS NOT NULL THEN
            RAISE EXCEPTION 'DELIGO_C7_ORDEN';
        END IF;
        IF NEW."accesoCerradoEn" IS NOT NULL THEN
            v_fase := 'fase_a';
        END IF;
    ELSIF OLD."sanitizadoEn" IS NULL THEN
        IF NEW."desvinculadoEn" IS NOT NULL THEN
            RAISE EXCEPTION 'DELIGO_C7_ORDEN';
        END IF;
        IF NEW."sanitizadoEn" IS NOT NULL THEN
            v_fase := 'fase_b';
        END IF;
    ELSIF OLD."desvinculadoEn" IS NULL AND NEW."desvinculadoEn" IS NOT NULL THEN
        v_fase := 'fase_c';
    END IF;
    IF v_fase IS NULL THEN
        IF NEW."ultimaRevocacionEn" IS DISTINCT FROM OLD."ultimaRevocacionEn" THEN
            RAISE EXCEPTION 'DELIGO_C7_MARCA_INMUTABLE';
        END IF;
        RETURN NEW; -- la vinculación de C6 u otro cambio sin marcas
    END IF;

    v_motivo := "fn_c7_motivo_rechazo"(NEW."pedidoId", v_fase);
    IF v_motivo IS NOT NULL THEN
        RAISE EXCEPTION '%', v_motivo;
    END IF;
    -- Espera a una retención, una baja de cuenta o un mensaje en curso sobre el pedido, y después los ve.
    PERFORM 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" FOR UPDATE;
    -- Y a un acceso, una clave o una reserva en curso, que tienen FOR KEY SHARE sobre esta fila.
    PERFORM 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."pedidoId" FOR UPDATE;
    v_ahora := "fn_c3_ahora_utc"();
    SELECT CASE "estado" WHEN 'entregado' THEN "entregadoFecha" WHEN 'cancelado' THEN "canceladoFecha" END
        INTO v_cierre FROM "pedidos" WHERE "id" = NEW."pedidoId";
    IF v_cierre IS NULL THEN
        RAISE EXCEPTION 'DELIGO_C7_PEDIDO_SIN_CIERRE';
    END IF;
    v_motivo := "fn_c7_impedimento"(NEW."pedidoId", v_fase);
    IF v_motivo IS NOT NULL THEN
        RAISE EXCEPTION '%', v_motivo;
    END IF;
    SELECT * INTO v_control FROM "retencion_invitados_control" WHERE "id" = 1;
    -- Al recuperar, el plazo ya se había cumplido cuando la decisión se tomó.
    v_restaura := EXISTS (SELECT 1 FROM "registro_control" WHERE "estado" = 'RESTAURACION');

    IF v_fase = 'fase_a' THEN
        IF NOT v_restaura AND v_cierre + make_interval(days => v_control."diasAcceso") > v_ahora THEN
            RAISE EXCEPTION 'DELIGO_C7_PLAZO';
        END IF;
        IF EXISTS (SELECT 1 FROM "accesos_pedido_invitado" WHERE "pedidoId" = NEW."pedidoId" AND "revocadoEn" IS NULL)
           OR EXISTS (SELECT 1 FROM "claves_recuperacion_invitado" WHERE "pedidoId" = NEW."pedidoId" AND "estado" = 'ACTIVA')
           OR EXISTS (SELECT 1 FROM "reservas_canje_invitado" r JOIN "claves_recuperacion_invitado" c ON c."id" = r."claveId"
                      WHERE c."pedidoId" = NEW."pedidoId") THEN
            RAISE EXCEPTION 'DELIGO_C7_INCOMPLETA';
        END IF;
        NEW."accesoCerradoEn" := v_ahora;
        NEW."ultimaRevocacionEn" := GREATEST(
            (SELECT max("revocadoEn") FROM "accesos_pedido_invitado" WHERE "pedidoId" = NEW."pedidoId"),
            (SELECT max(GREATEST("revocadaEn", "consumidaEn")) FROM "claves_recuperacion_invitado" WHERE "pedidoId" = NEW."pedidoId"));
    ELSIF v_fase = 'fase_b' THEN
        IF NOT v_restaura AND v_cierre + make_interval(days => v_control."diasDatos") > v_ahora THEN
            RAISE EXCEPTION 'DELIGO_C7_PLAZO';
        END IF;
        IF EXISTS (SELECT 1 FROM "adjuntos_chat" WHERE "pedidoId" = NEW."pedidoId" AND "estado" NOT IN ('rechazado', 'eliminado')) THEN
            RAISE EXCEPTION 'DELIGO_C7_ADJUNTO_PENDIENTE';
        END IF;
        -- Al recuperar vale la política con que se ejecutó la decisión original, no la del respaldo.
        v_negocio := v_control."enmascararNegocio";
        IF v_restaura THEN
            SELECT ("datos" ->> 'enmascararNegocio')::boolean INTO v_negocio FROM "registro_decisiones"
                WHERE "decisionId" = current_setting('deligo.reaplica', true);
            IF v_negocio IS NULL THEN
                RAISE EXCEPTION 'DELIGO_C7_POLITICA_DESCONOCIDA';
            END IF;
        END IF;
        v_pendientes := "fn_c7_datos_pendientes"(NEW."pedidoId", v_negocio);
        IF cardinality(v_pendientes) > 0 THEN
            RAISE EXCEPTION 'DELIGO_C7_INCOMPLETA' USING DETAIL = array_to_string(v_pendientes, ', ');
        END IF;
        -- Ni de más: lo que la política conserva no se enmascara en esta misma transacción.
        IF EXISTS (SELECT 1 FROM "chat_mensajes" m WHERE m."pedidoId" = NEW."pedidoId" AND NOT m."autorInvitado"
               AND (m."remitente" = 'cliente' OR v_negocio IS NOT TRUE) AND m."enmascaradoEn" >= "fn_c3_inicio_tx_utc"()) THEN
            RAISE EXCEPTION 'DELIGO_C7_EXCESO';
        END IF;
        NEW."sanitizadoEn" := v_ahora;
    ELSE
        IF NOT v_restaura AND GREATEST(v_cierre + make_interval(days => v_control."diasVinculos"),
               OLD."ultimaRevocacionEn" + make_interval(days => v_control."diasAuditoria")) > v_ahora THEN
            RAISE EXCEPTION 'DELIGO_C7_PLAZO';
        END IF;
        IF NEW."sesionOrigenId" = OLD."sesionOrigenId"
           OR NEW."sesionOrigenId" !~ '^anon-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR EXISTS (SELECT 1 FROM "accesos_pedido_invitado" WHERE "pedidoId" = NEW."pedidoId")
           OR EXISTS (SELECT 1 FROM "claves_recuperacion_invitado" WHERE "pedidoId" = NEW."pedidoId")
           OR EXISTS (SELECT 1 FROM "chat_mensajes" WHERE "pedidoId" = NEW."pedidoId" AND "autorTipo" = 'invitado' AND "autorRef" NOT LIKE 'anon-%')
           OR EXISTS (SELECT 1 FROM "adjuntos_chat" WHERE "pedidoId" = NEW."pedidoId" AND "autorTipo" = 'invitado' AND "autorRef" NOT LIKE 'anon-%')
           OR EXISTS (SELECT 1 FROM "operaciones_adjunto_chat" WHERE "pedidoId" = NEW."pedidoId" AND "actorTipo" = 'invitado' AND "actorRef" NOT LIKE 'anon-%')
           OR EXISTS (SELECT 1 FROM "audit_logs" WHERE "recurso" = 'pedido' AND "recursoId" = NEW."pedidoId"
               AND "detalle" ~ '"sesionInvitadaId"\s*:\s*"(?!anon-)') THEN
            RAISE EXCEPTION 'DELIGO_C7_INCOMPLETA';
        END IF;
        NEW."desvinculadoEn" := v_ahora;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c7_marcas" BEFORE UPDATE ON "pedidos_invitado" FOR EACH ROW EXECUTE FUNCTION "fn_c7_marcas"();

-- Nada se vuelve a abrir después de A ni a llenar después de B. El FOR KEY SHARE es el mismo que toma la FK sobre la misma
-- fila (pedidos_invitado para accesos y claves, pedidos para mensajes): no bloquea a una vinculación, sólo espera a una
-- fase en curso, y la lectura siguiente ya ve su marca.
CREATE FUNCTION "fn_c7_acceso_cerrado"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_pedido TEXT;
BEGIN
    IF TG_TABLE_NAME = 'reservas_canje_invitado' THEN
        SELECT "pedidoId" INTO v_pedido FROM "claves_recuperacion_invitado" WHERE "id" = NEW."claveId";
    ELSE
        v_pedido := NEW."pedidoId";
    END IF;
    PERFORM 1 FROM "pedidos_invitado" WHERE "pedidoId" = v_pedido FOR KEY SHARE;
    IF EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = v_pedido AND "accesoCerradoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C7_ACCESO_CERRADO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c7_acceso_cerrado" BEFORE INSERT OR UPDATE ON "accesos_pedido_invitado"
    FOR EACH ROW WHEN (NEW."revocadoEn" IS NULL) EXECUTE FUNCTION "fn_c7_acceso_cerrado"();
CREATE TRIGGER "c7_clave_cerrada" BEFORE INSERT OR UPDATE ON "claves_recuperacion_invitado"
    FOR EACH ROW WHEN (NEW."estado" = 'ACTIVA') EXECUTE FUNCTION "fn_c7_acceso_cerrado"();
CREATE TRIGGER "c7_reserva_cerrada" BEFORE INSERT ON "reservas_canje_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_c7_acceso_cerrado"();

CREATE FUNCTION "fn_c7_sin_repoblar"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW."clienteNombre" IN ('Invitado', 'Usuario eliminado') AND COALESCE(NEW."clienteTelefono", '') = '' AND NEW."direccion" IS NULL
        AND NEW."referencia" IS NULL AND NEW."notas" IS NULL AND NEW."lat" IS NULL AND NEW."lng" IS NULL
        AND NEW."idempotencyFingerprint" IS NULL AND COALESCE(NEW."canceladoMotivo", '') IN ('', 'Motivo no disponible')) THEN
        RETURN NEW;
    END IF;
    IF EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."id" AND "sanitizadoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C7_SANITIZADO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c7_sin_repoblar" BEFORE UPDATE OF "clienteNombre", "clienteTelefono", "direccion", "referencia", "notas",
    "lat", "lng", "idempotencyFingerprint", "canceladoMotivo" ON "pedidos"
    FOR EACH ROW EXECUTE FUNCTION "fn_c7_sin_repoblar"();

CREATE FUNCTION "fn_c7_mensaje_sanitizado"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."pedidoId") THEN
        RETURN NEW; -- pedido de cuenta o de mesa: sin cambios de comportamiento
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW."texto" IS NOT DISTINCT FROM OLD."texto" OR NEW."texto" = 'Mensaje no disponible') THEN
        RETURN NEW; -- enmascarar siempre se puede
    END IF;
    PERFORM 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" FOR KEY SHARE;
    IF EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."pedidoId" AND "sanitizadoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C7_SANITIZADO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c7_mensaje_sanitizado" BEFORE INSERT OR UPDATE OF "texto" ON "chat_mensajes"
    FOR EACH ROW EXECUTE FUNCTION "fn_c7_mensaje_sanitizado"();

-- ---------------------------------------------------------------------------------------------------------
-- 5. Funciones existentes con su única excepción. El resto del cuerpo es idéntico al de su migración.
-- ---------------------------------------------------------------------------------------------------------

-- M82.
CREATE OR REPLACE FUNCTION "fn_c3_mensaje_autoria_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."autorInvitado" IS DISTINCT FROM OLD."autorInvitado" OR NEW."autorTipo" IS DISTINCT FROM OLD."autorTipo"
       OR NEW."autorRef" IS DISTINCT FROM OLD."autorRef"
       OR NEW."claveIdempotencia" IS DISTINCT FROM OLD."claveIdempotencia"
       OR NEW."huellaIdempotencia" IS DISTINCT FROM OLD."huellaIdempotencia" THEN
        -- C7 (M85): dentro de la fase B se vacía la idempotencia de un mensaje enmascarado; dentro de la C se reemplaza
        -- la sesión invitada por un valor propio del pedido. Nada más cambia en la misma escritura de autoría.
        IF NEW."autorInvitado" IS NOT DISTINCT FROM OLD."autorInvitado" AND NEW."autorTipo" IS NOT DISTINCT FROM OLD."autorTipo"
           AND (OLD."enmascaradoEn" IS NULL OR NEW."enmascaradoEn" IS NOT DISTINCT FROM OLD."enmascaradoEn") THEN
            IF NEW."autorRef" IS NOT DISTINCT FROM OLD."autorRef" AND NEW."claveIdempotencia" IS NULL
               AND NEW."huellaIdempotencia" IS NULL AND NEW."enmascaradoEn" IS NOT NULL
               AND "fn_c7_motivo_rechazo"(OLD."pedidoId", 'fase_b') IS NULL THEN
                RETURN NEW;
            END IF;
            IF OLD."autorTipo" = 'invitado' AND NEW."autorRef" LIKE 'anon-%'
               AND NEW."claveIdempotencia" IS NOT DISTINCT FROM OLD."claveIdempotencia"
               AND NEW."huellaIdempotencia" IS NOT DISTINCT FROM OLD."huellaIdempotencia"
               AND "fn_c7_motivo_rechazo"(OLD."pedidoId", 'fase_c') IS NULL THEN
                RETURN NEW;
            END IF;
        END IF;
        RAISE EXCEPTION 'DELIGO_C3_AUTORIA_INMUTABLE';
    END IF;
    IF OLD."enmascaradoEn" IS NOT NULL AND NEW."enmascaradoEn" IS DISTINCT FROM OLD."enmascaradoEn" THEN
        RAISE EXCEPTION 'DELIGO_C3_ENMASCARADO_INMUTABLE';
    END IF;
    RETURN NEW;
END;
$$;

-- M80.
CREATE OR REPLACE FUNCTION "fn_c3_adjunto_actualizar"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    ahora TIMESTAMP(3) := "fn_c3_ahora_utc"();
    vigente BOOLEAN;
    titular BOOLEAN;
    cambio_contenido BOOLEAN;
BEGIN
    -- C7 (M85): sobre un adjunto ya borrado o rechazado, la fase B vacía el nombre y las huellas del archivo (constante
    -- donde un CHECK exige valor) y la C reemplaza la sesión invitada. Ninguna otra columna puede cambiar.
    IF OLD."estado" IN ('eliminado', 'rechazado') THEN
        IF (NEW."nombrePresentacion", NEW."huella", NEW."sha256") IS DISTINCT FROM (OLD."nombrePresentacion", OLD."huella", OLD."sha256")
           AND to_jsonb(NEW) - 'nombrePresentacion' - 'huella' - 'sha256' = to_jsonb(OLD) - 'nombrePresentacion' - 'huella' - 'sha256'
           AND NEW."nombrePresentacion" IS NULL AND (NEW."huella" IS NULL OR NEW."huella" = repeat('0', 64))
           AND (NEW."sha256" IS NULL OR NEW."sha256" = repeat('0', 64))
           AND "fn_c7_motivo_rechazo"(OLD."pedidoId", 'fase_b') IS NULL THEN
            RETURN NEW;
        END IF;
        IF NEW."autorRef" IS DISTINCT FROM OLD."autorRef" AND to_jsonb(NEW) - 'autorRef' = to_jsonb(OLD) - 'autorRef'
           AND OLD."autorTipo" = 'invitado' AND NEW."autorRef" LIKE 'anon-%'
           AND "fn_c7_motivo_rechazo"(OLD."pedidoId", 'fase_c') IS NULL THEN
            RETURN NEW;
        END IF;
    END IF;

    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId"
       OR NEW."origen" IS DISTINCT FROM OLD."origen" OR NEW."autorTipo" IS DISTINCT FROM OLD."autorTipo"
       OR NEW."autorRef" IS DISTINCT FROM OLD."autorRef" OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
       OR NEW."mensajeOrigenId" IS DISTINCT FROM OLD."mensajeOrigenId" OR NEW."creadoEn" IS DISTINCT FROM OLD."creadoEn" THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_IDENTIDAD_INMUTABLE';
    END IF;

    IF NEW."estado" IS DISTINCT FROM OLD."estado" AND NOT (
        (OLD."estado" = 'admitido' AND NEW."estado" IN ('rechazado', 'pendiente'))
        OR (OLD."estado" = 'pendiente' AND NEW."estado" IN ('vinculado', 'descartado'))
        OR (OLD."estado" = 'vinculado' AND NEW."estado" = 'eliminando')
        OR (OLD."estado" = 'eliminando' AND NEW."estado" IN ('vinculado', 'eliminado'))
        OR (OLD."estado" = 'descartado' AND NEW."estado" = 'eliminado')) THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_TRANSICION_INVALIDA';
    END IF;

    cambio_contenido := NEW."huella" IS DISTINCT FROM OLD."huella" OR NEW."sha256" IS DISTINCT FROM OLD."sha256"
        OR NEW."storageKey" IS DISTINCT FROM OLD."storageKey" OR NEW."tipo" IS DISTINCT FROM OLD."tipo"
        OR NEW."mimeType" IS DISTINCT FROM OLD."mimeType" OR NEW."bytes" IS DISTINCT FROM OLD."bytes"
        OR NEW."bytesReservados" IS DISTINCT FROM OLD."bytesReservados"
        OR NEW."ancho" IS DISTINCT FROM OLD."ancho" OR NEW."alto" IS DISTINCT FROM OLD."alto"
        OR NEW."paginas" IS DISTINCT FROM OLD."paginas" OR NEW."nombrePresentacion" IS DISTINCT FROM OLD."nombrePresentacion"
        OR NEW."subidoEn" IS DISTINCT FROM OLD."subidoEn" OR NEW."mensajeId" IS DISTINCT FROM OLD."mensajeId"
        OR NEW."vinculadoEn" IS DISTINCT FROM OLD."vinculadoEn" OR NEW."motivoRechazo" IS DISTINCT FROM OLD."motivoRechazo";

    -- Fuera de admitido/pendiente el contenido ya no cambia: sólo avanza el estado (y sus marcas de tiempo).
    IF OLD."estado" NOT IN ('admitido', 'pendiente') AND cambio_contenido THEN
        RAISE EXCEPTION 'DELIGO_C3_ADJUNTO_CONTENIDO_INMUTABLE';
    END IF;

    -- Fencing del lease (condición 4): quien confirma debe presentar el token vigente; una solicitud con el lease
    -- vencido no confirma, y no puede tocar la fila de su sucesora porque el token cambió.
    IF OLD."estado" IN ('admitido', 'pendiente') THEN
        vigente := OLD."subidaLeaseToken" IS NOT NULL AND OLD."subidaLeaseHasta" > ahora;
        titular := vigente AND NEW."leaseTokenPresentado" IS NOT NULL
            AND NEW."leaseTokenPresentado" = OLD."subidaLeaseToken";

        IF NEW."subidaLeaseToken" IS NOT NULL AND NEW."subidaLeaseToken" IS DISTINCT FROM OLD."subidaLeaseToken" THEN
            -- Toma del lease por una sucesora: sólo vencido, versión +1 y sin ningún otro cambio en la misma escritura.
            IF vigente THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_VIGENTE';
            END IF;
            IF NEW."subidaLeaseVersion" <> OLD."subidaLeaseVersion" + 1 THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_VERSION';
            END IF;
            IF cambio_contenido OR NEW."estado" IS DISTINCT FROM OLD."estado"
               OR NEW."descartadoEn" IS DISTINCT FROM OLD."descartadoEn" THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_TOMA_CON_CAMBIOS';
            END IF;
        ELSE
            IF NEW."subidaLeaseVersion" <> OLD."subidaLeaseVersion" THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_VERSION';
            END IF;
            -- Renovación (mismo token, otro vencimiento): sólo la titular vigente.
            IF NEW."subidaLeaseToken" IS NOT NULL AND NEW."subidaLeaseHasta" IS DISTINCT FROM OLD."subidaLeaseHasta"
               AND NOT titular THEN
                RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
            END IF;
            IF NEW."estado" IN ('rechazado', 'descartado') AND NEW."estado" IS DISTINCT FROM OLD."estado" THEN
                -- Abandono: la titular vigente o, con el lease vencido o ausente, el barrido o el fin de una retención.
                -- Sólo cambia el estado (y su motivo o fecha): el objeto y sus datos quedan como estaban.
                IF vigente AND NOT titular THEN
                    RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
                END IF;
                IF cambio_contenido AND (
                    NEW."motivoRechazo" IS NOT DISTINCT FROM OLD."motivoRechazo"
                    OR (to_jsonb(NEW) - 'motivoRechazo' - 'estado' - 'descartadoEn' - 'subidaLeaseToken'
                        - 'subidaLeaseHasta' - 'leaseTokenPresentado')
                       IS DISTINCT FROM (to_jsonb(OLD) - 'motivoRechazo' - 'estado' - 'descartadoEn'
                        - 'subidaLeaseToken' - 'subidaLeaseHasta' - 'leaseTokenPresentado')) THEN
                    RAISE EXCEPTION 'DELIGO_C3_ABANDONO_CON_CAMBIOS';
                END IF;
            ELSIF cambio_contenido OR NEW."estado" IS DISTINCT FROM OLD."estado" THEN
                -- Confirmación (pendiente, subidoEn, vinculado) o cualquier cambio de contenido: sólo la titular vigente.
                IF NOT titular THEN
                    RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
                END IF;
            ELSIF NEW."subidaLeaseToken" IS NULL AND OLD."subidaLeaseToken" IS NOT NULL AND vigente AND NOT titular THEN
                -- Liberación del lease sin cambio de estado: sólo la titular, o cuando ya venció.
                RAISE EXCEPTION 'DELIGO_C3_LEASE_NO_TITULAR';
            END IF;
        END IF;
    END IF;
    NEW."leaseTokenPresentado" := NULL;

    -- Pertenencia (condición 2): el mensaje vinculado es del mismo pedido que el adjunto.
    IF NEW."mensajeId" IS NOT NULL AND NEW."mensajeId" IS DISTINCT FROM OLD."mensajeId" AND NOT EXISTS (
        SELECT 1 FROM "chat_mensajes" m WHERE m."id" = NEW."mensajeId" AND m."pedidoId" = NEW."pedidoId") THEN
        RAISE EXCEPTION 'DELIGO_C3_MENSAJE_DE_OTRO_PEDIDO';
    END IF;

    -- Retención frente a borrado (condición 8). Bloqueo compartido del pedido: espera a una retención en curso, que
    -- toma el pedido FOR UPDATE, y después la ve.
    IF OLD."estado" = 'vinculado' AND NEW."estado" = 'eliminando' THEN
        PERFORM 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" FOR KEY SHARE;
        IF "fn_c3_cubierto"(NEW."pedidoId", NEW."mensajeId", NEW."id") THEN
            RAISE EXCEPTION 'DELIGO_C3_EVIDENCIA_RETENIDA';
        END IF;
    END IF;
    -- La reversión por retención sólo vale antes del reclamo del worker (punto irreversible).
    IF OLD."estado" = 'eliminando' AND NEW."estado" = 'vinculado' AND EXISTS (
        SELECT 1 FROM "chat_attachment_deletion_jobs" j WHERE j."adjuntoId" = NEW."id" AND j."reclamadoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C3_BORRADO_YA_RECLAMADO';
    END IF;
    -- Eliminado sólo tras un borrado reclamado por el worker.
    IF NEW."estado" = 'eliminado' AND OLD."estado" <> 'eliminado' AND NOT EXISTS (
        SELECT 1 FROM "chat_attachment_deletion_jobs" j WHERE j."adjuntoId" = NEW."id" AND j."reclamadoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C3_BORRADO_SIN_RECLAMO';
    END IF;
    RETURN NEW;
END;
$$;

-- M84. Las condiciones de la marca las comprueba c7_marcas, que se ejecuta después sobre la misma fila.
CREATE OR REPLACE FUNCTION "fn_c6_pedido_invitado_transicion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- Claves e identidad de origen: nunca cambian (incluye el ON UPDATE CASCADE desde pedidos.id).
    IF NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId" OR (NEW."sesionOrigenId" IS DISTINCT FROM OLD."sesionOrigenId"
        AND NOT (OLD."desvinculadoEn" IS NULL AND NEW."desvinculadoEn" IS NOT NULL)) THEN
        RAISE EXCEPTION 'DELIGO_C6_FILA_INVITADA_INMUTABLE';
    END IF;

    IF OLD."vinculadoEn" IS NULL THEN
        IF NEW."vinculadoEn" IS NULL THEN
            RETURN NEW; -- sin vincular (el CHECK impide una cuenta sin fecha)
        END IF;
        -- Primera vinculación: con cuenta, la misma que ya tiene el pedido (paso 2 de §2.4.4 antes que éste),
        -- y en READ COMMITTED, para que la verificación al commit lea lo confirmado por otras transacciones.
        -- C7 (M85): al recuperar una vinculación cuya cuenta no estaba en el respaldo, el pedido queda como si esa cuenta se
        -- hubiera borrado: vinculado y sin titular. Nunca vuelve a ser invitado.
        IF NEW."vinculadoClienteId" IS NULL AND NOT EXISTS (
            SELECT 1 FROM "registro_decisiones" d JOIN "registro_control" c ON c."estado" = 'RESTAURACION'
            WHERE d."decisionId" = NULLIF(current_setting('deligo.reaplica', true), '') AND d."tipo" = 'vinculacion'
              AND d."sujetoId" = NEW."pedidoId" AND d."importadaEn" IS NOT NULL AND d."reaplicadaEn" IS NULL
              AND NOT EXISTS (SELECT 1 FROM "clientes" WHERE "id" = d."datos" ->> 'clienteId')) THEN
            RAISE EXCEPTION 'DELIGO_C6_PRIMERA_VINCULACION';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" AND "clienteId" IS NOT DISTINCT FROM NEW."vinculadoClienteId") THEN
            RAISE EXCEPTION 'DELIGO_C6_PRIMERA_VINCULACION';
        END IF;
        IF current_setting('transaction_isolation') <> 'read committed' THEN
            RAISE EXCEPTION 'DELIGO_C6_VINCULACION_AISLAMIENTO';
        END IF;
        RETURN NEW;
    END IF;

    -- Ya vinculado: la fecha no cambia ni vuelve a nulo.
    IF NEW."vinculadoEn" IS DISTINCT FROM OLD."vinculadoEn" THEN
        RAISE EXCEPTION 'DELIGO_C6_VINCULO_INMUTABLE';
    END IF;
    IF NEW."vinculadoClienteId" IS NOT DISTINCT FROM OLD."vinculadoClienteId" THEN
        RETURN NEW;
    END IF;
    -- Sólo se admite pasar de una cuenta a NULL cuando la cuenta ya no existe (el SET NULL de la FK al borrarla).
    IF OLD."vinculadoClienteId" IS NOT NULL AND NEW."vinculadoClienteId" IS NULL THEN
        IF EXISTS (SELECT 1 FROM "clientes" WHERE "id" = OLD."vinculadoClienteId") THEN
            RAISE EXCEPTION 'DELIGO_C6_VINCULO_SIN_BORRADO';
        END IF;
        RETURN NEW;
    END IF;
    -- De una cuenta a otra, o volver a vincular después del borrado.
    RAISE EXCEPTION 'DELIGO_C6_VINCULO_INMUTABLE';
END;
$$;
