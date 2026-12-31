-- ============================================================================================================
-- T7-F19-C7 (M89): sobres firmados originales, copias externas y reposición de objetos perdidos (D-C7-22)
-- (T7_F19_C7_REPOSICION_OBJETOS.md y T7_F19_C7_REGISTRO_DECISIONES.md §19).
--
-- Aditiva: cuatro tablas, un tipo de decisión y triggers. Reemplaza cuatro funciones de M86 a M88; el resto de cada cuerpo es idéntico.
-- No modifica filas y no enciende nada.
--
-- Exige que el registro NO esté iniciado: cambia el formato externo (v3), y todo objeto que salga debe tener su sobre guardado
-- desde el primero. No está iniciado en ningún entorno.
-- ============================================================================================================

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "registro_control" WHERE "iniciadoEn" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_RD_M89_REGISTRO_YA_INICIADO';
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 1. Sobres originales
-- ---------------------------------------------------------------------------------------------------------

-- Los bytes exactos que salen, guardados ANTES de salir. No contiene claves privadas ni datos que la base no tuviera ya.
CREATE TABLE "registro_sobres" (
    "ruta" TEXT NOT NULL,
    "contenido" BYTEA NOT NULL,
    "hash" CHAR(64) NOT NULL,
    "guardadoEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "importadoEn" TIMESTAMP(3),
    CONSTRAINT "registro_sobres_pkey" PRIMARY KEY ("ruta"),
    CONSTRAINT "registro_sobres_hash_check" CHECK ("hash" = encode(sha256("contenido"), 'hex'))
);

CREATE FUNCTION "fn_rd_ruta"(p_entorno TEXT, p_clase TEXT, p_id TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT 'registro/v3/' || p_entorno || '/' || p_clase || '/' || CASE WHEN p_clase = 'decisiones' THEN lpad(p_id, 12, '0') ELSE p_id END || '.json'
$$;

-- El cuerpo firmado que lleva adentro un sobre.
CREATE FUNCTION "fn_rd_cuerpo_de"(p_contenido BYTEA) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT convert_from(p_contenido, 'UTF8')::jsonb ->> 'cuerpo'
$$;

-- La base no puede verificar la firma: eso lo hace quien exporta y quien repone. Acá se comprueba que el sobre sea de una
-- decisión sellada o de una intención todavía abierta de ESTA base, en la ruta que le toca.
CREATE FUNCTION "fn_rd_sobre"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_control "registro_control";
    v_texto TEXT;
    v_cuerpo JSONB;
    v_intencion "intenciones_decision";
    v_propio TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
    END IF;
    SELECT * INTO v_control FROM "registro_control" WHERE "id" = 1;
    IF NEW."importadoEn" IS NOT NULL AND v_control."estado" <> 'RESTAURACION' THEN
        RAISE EXCEPTION 'DELIGO_RD_IMPORTACION';
    END IF;
    v_texto := "fn_rd_cuerpo_de"(NEW."contenido");
    v_cuerpo := v_texto::jsonb;
    IF NEW."ruta" = "fn_rd_ruta"(v_control."entorno", 'decisiones', v_cuerpo ->> 'secuencia') THEN
        SELECT "cuerpo" INTO v_propio FROM "registro_decisiones" WHERE "secuencia" = (v_cuerpo ->> 'secuencia')::bigint;
        IF v_propio IS DISTINCT FROM v_texto AND (v_propio IS NOT NULL OR NEW."importadoEn" IS NULL) THEN
            RAISE EXCEPTION 'DELIGO_RD_SOBRE_DISTINTO';
        END IF;
    ELSIF NEW."ruta" = "fn_rd_ruta"(v_control."entorno", 'intenciones', v_cuerpo ->> 'id') THEN
        -- Con la fila tomada: quien la cierre espera, y al sellar su decisión ya ve este sobre.
        SELECT * INTO v_intencion FROM "intenciones_decision" WHERE "id" = v_cuerpo ->> 'id' FOR SHARE;
        IF FOUND THEN
            IF NEW."importadoEn" IS NULL AND v_intencion."cerradaEn" IS NOT NULL THEN
                RAISE EXCEPTION 'DELIGO_RD_INTENCION_CERRADA';
            END IF;
            IF v_cuerpo ->> 'tipo' IS DISTINCT FROM v_intencion."tipo" OR v_cuerpo ->> 'sujetoId' IS DISTINCT FROM v_intencion."sujetoId"
               OR v_cuerpo ->> 'creadaEn' IS DISTINCT FROM "fn_rd_iso"(v_intencion."creadaEn") THEN
                RAISE EXCEPTION 'DELIGO_RD_SOBRE_DISTINTO';
            END IF;
        ELSIF NEW."importadoEn" IS NULL THEN
            RAISE EXCEPTION 'DELIGO_RD_SOBRE_DISTINTO';
        END IF;
    ELSE
        RAISE EXCEPTION 'DELIGO_RD_SOBRE_DISTINTO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "rd_sobre" BEFORE INSERT OR UPDATE ON "registro_sobres" FOR EACH ROW EXECUTE FUNCTION "fn_rd_sobre"();
CREATE TRIGGER "rd_sobre_permanente" BEFORE DELETE OR TRUNCATE ON "registro_sobres"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();

-- ---------------------------------------------------------------------------------------------------------
-- 2. Copias cifradas fuera de línea: sólo la constancia de cuándo se tomaron y hasta dónde llegan
-- ---------------------------------------------------------------------------------------------------------

CREATE TABLE "registro_copias" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "motivo" TEXT NOT NULL,
    "tomadaEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "ultimaSecuencia" BIGINT NOT NULL,
    "objetos" INTEGER NOT NULL,
    "integro" BOOLEAN NOT NULL,
    "hashArchivo" CHAR(64) NOT NULL,
    CONSTRAINT "registro_copias_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "registro_copias_check" CHECK ("motivo" IN ('diaria', 'migracion') AND "hashArchivo" ~ '^[0-9a-f]{64}$')
);
CREATE INDEX "registro_copias_tomadaEn_idx" ON "registro_copias"("tomadaEn");
CREATE TRIGGER "rd_copia_permanente" BEFORE UPDATE OR DELETE OR TRUNCATE ON "registro_copias"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();

-- ---------------------------------------------------------------------------------------------------------
-- 3. Reposición de objetos perdidos
-- ---------------------------------------------------------------------------------------------------------

-- Se escribe ANTES de tocar el almacenamiento. «persona» no sale de la base.
CREATE TABLE "registro_reposiciones" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "plan" CHAR(64) NOT NULL,
    "persona" TEXT,
    "causa" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'AUTORIZADA',
    "autorizadaEn" TIMESTAMP(3) NOT NULL DEFAULT "fn_c3_ahora_utc"(),
    "verificadaEn" TIMESTAMP(3),
    "importadaEn" TIMESTAMP(3),
    CONSTRAINT "registro_reposiciones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "registro_reposiciones_causa_check" CHECK ("causa" IN ('regla_mal_configurada', 'borrado_administrativo', 'falla_del_proveedor')),
    CONSTRAINT "registro_reposiciones_estado_check" CHECK ("estado" IN ('AUTORIZADA', 'VERIFICADA', 'REEMPLAZADA')
        AND ("estado" = 'VERIFICADA') = ("verificadaEn" IS NOT NULL)),
    -- Sin persona sólo la que se conoce por su acta externa.
    CONSTRAINT "registro_reposiciones_persona_check" CHECK (("persona" IS NULL) = ("importadaEn" IS NOT NULL) AND "plan" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "registro_reposiciones_abierta_key" ON "registro_reposiciones"("estado") WHERE "estado" = 'AUTORIZADA';

CREATE TABLE "registro_reposiciones_objetos" (
    "reposicionId" TEXT NOT NULL,
    "ruta" TEXT NOT NULL,
    "hash" CHAR(64) NOT NULL,
    "fuente" TEXT NOT NULL,
    "ancla" TEXT NOT NULL,
    "intentadoEn" TIMESTAMP(3),
    "resultado" TEXT,
    "resueltoEn" TIMESTAMP(3),
    "asentadoEn" TIMESTAMP(3),
    CONSTRAINT "registro_reposiciones_objetos_pkey" PRIMARY KEY ("reposicionId", "ruta"),
    CONSTRAINT "registro_reposiciones_objetos_reposicionId_fkey" FOREIGN KEY ("reposicionId") REFERENCES "registro_reposiciones"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "registro_reposiciones_objetos_check" CHECK ("fuente" IN ('base', 'copia') AND "hash" ~ '^[0-9a-f]{64}$'
        AND ("resultado" IS NULL) = ("resueltoEn" IS NULL)
        AND ("resultado" IS NULL OR "resultado" IN ('creado', 'ya_estaba', 'no_creado', 'distinto'))
        AND ("resultado" IS NULL OR "resultado" IN ('ya_estaba', 'distinto') OR "intentadoEn" IS NOT NULL)
        AND ("asentadoEn" IS NULL OR ("intentadoEn" IS NOT NULL AND "resultado" IN ('creado', 'ya_estaba'))))
);

CREATE FUNCTION "fn_rd_reposicion"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_control "registro_control";
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT * INTO v_control FROM "registro_control" WHERE "id" = 1;
        IF NEW."importadaEn" IS NOT NULL THEN
            IF v_control."estado" <> 'RESTAURACION' OR NEW."estado" <> 'VERIFICADA' THEN
                RAISE EXCEPTION 'DELIGO_RD_IMPORTACION';
            END IF;
            RETURN NEW;
        END IF;
        IF v_control."alteracionEn" IS NULL THEN
            RAISE EXCEPTION 'DELIGO_RD_REPOSICION_SIN_BLOQUEO';
        END IF;
        IF NEW."estado" <> 'AUTORIZADA' THEN
            RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
        END IF;
        NEW."autorizadaEn" := "fn_c3_ahora_utc"(); -- la espera se cuenta con la hora de la base
        RETURN NEW;
    END IF;
    IF OLD."estado" <> 'AUTORIZADA' OR NEW."id" IS DISTINCT FROM OLD."id" OR NEW."plan" IS DISTINCT FROM OLD."plan"
       OR NEW."persona" IS DISTINCT FROM OLD."persona" OR NEW."causa" IS DISTINCT FROM OLD."causa"
       OR NEW."autorizadaEn" IS DISTINCT FROM OLD."autorizadaEn" OR NEW."importadaEn" IS DISTINCT FROM OLD."importadaEn" THEN
        RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
    END IF;
    IF NEW."estado" = 'VERIFICADA' AND EXISTS (SELECT 1 FROM "registro_reposiciones_objetos"
        WHERE "reposicionId" = NEW."id" AND ("resultado" IS NULL OR "resultado" NOT IN ('creado', 'ya_estaba'))) THEN
        RAISE EXCEPTION 'DELIGO_RD_REPOSICION_INCOMPLETA';
    END IF;
    -- Un intento sin resultado conocido se resuelve leyendo, nunca olvidándolo.
    IF NEW."estado" = 'REEMPLAZADA' AND EXISTS (SELECT 1 FROM "registro_reposiciones_objetos"
        WHERE "reposicionId" = NEW."id" AND "intentadoEn" IS NOT NULL AND "resultado" IS NULL) THEN
        RAISE EXCEPTION 'DELIGO_RD_REPOSICION_INCOMPLETA';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "rd_reposicion" BEFORE INSERT OR UPDATE ON "registro_reposiciones" FOR EACH ROW EXECUTE FUNCTION "fn_rd_reposicion"();
CREATE TRIGGER "rd_reposicion_permanente" BEFORE DELETE OR TRUNCATE ON "registro_reposiciones"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();

CREATE FUNCTION "fn_rd_reposicion_objeto"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_reposicion "registro_reposiciones";
BEGIN
    SELECT * INTO v_reposicion FROM "registro_reposiciones" WHERE "id" = NEW."reposicionId" FOR SHARE;
    IF TG_OP = 'INSERT' THEN
        IF v_reposicion."importadaEn" IS NULL AND (v_reposicion."estado" <> 'AUTORIZADA' OR NEW."intentadoEn" IS NOT NULL OR NEW."resultado" IS NOT NULL
           OR EXISTS (SELECT 1 FROM "registro_reposiciones_objetos" WHERE "reposicionId" = NEW."reposicionId" AND ("intentadoEn" IS NOT NULL OR "resultado" IS NOT NULL))) THEN
            RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW."reposicionId" IS DISTINCT FROM OLD."reposicionId" OR NEW."ruta" IS DISTINCT FROM OLD."ruta" OR NEW."hash" IS DISTINCT FROM OLD."hash"
       OR NEW."fuente" IS DISTINCT FROM OLD."fuente" OR NEW."ancla" IS DISTINCT FROM OLD."ancla"
       OR (OLD."intentadoEn" IS NOT NULL AND NEW."intentadoEn" IS DISTINCT FROM OLD."intentadoEn")
       OR (OLD."resultado" IS NOT NULL AND (NEW."resultado" IS DISTINCT FROM OLD."resultado" OR NEW."resueltoEn" IS DISTINCT FROM OLD."resueltoEn"))
       OR (OLD."asentadoEn" IS NOT NULL AND NEW."asentadoEn" IS DISTINCT FROM OLD."asentadoEn")
       OR (v_reposicion."estado" <> 'AUTORIZADA' AND (NEW."intentadoEn" IS DISTINCT FROM OLD."intentadoEn" OR NEW."resultado" IS DISTINCT FROM OLD."resultado")) THEN
        RAISE EXCEPTION 'DELIGO_RD_INMUTABLE';
    END IF;
    -- Entre autorizar, con la ausencia comprobada, y escribir afuera pasan al menos 10 minutos (valor provisorio).
    IF OLD."intentadoEn" IS NULL AND NEW."intentadoEn" IS NOT NULL AND "fn_c3_ahora_utc"() < v_reposicion."autorizadaEn" + INTERVAL '10 minutes' THEN
        RAISE EXCEPTION 'DELIGO_RD_REPOSICION_PRONTO';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "rd_reposicion_objeto" BEFORE INSERT OR UPDATE ON "registro_reposiciones_objetos"
    FOR EACH ROW EXECUTE FUNCTION "fn_rd_reposicion_objeto"();
CREATE TRIGGER "rd_reposicion_objeto_permanente" BEFORE DELETE OR TRUNCATE ON "registro_reposiciones_objetos"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_rd_permanente"();

ALTER TABLE "registro_decisiones" DROP CONSTRAINT "registro_decisiones_tipo_check";
ALTER TABLE "registro_decisiones" ADD CONSTRAINT "registro_decisiones_tipo_check" CHECK ("tipo" IN (
    'inicio_registro', 'control', 'rotacion_clave', 'intencion_anulada', 'objeto_repuesto', 'cuenta_eliminada', 'retencion_creada',
    'retencion_ampliada', 'retencion_resuelta', 'vinculacion', 'fase_a', 'fase_b', 'fase_c'));

-- Una decisión por objeto que esta herramienta intentó reponer y que está afuera. Sin el nombre de la persona.
CREATE FUNCTION "fn_rd_asentar_reposiciones"() RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    v RECORD;
BEGIN
    FOR v IN SELECT o.*, r."plan", r."causa", r."importadaEn" IS NOT NULL AS por_acta
        FROM "registro_reposiciones_objetos" o JOIN "registro_reposiciones" r ON r."id" = o."reposicionId"
        WHERE o."asentadoEn" IS NULL AND o."intentadoEn" IS NOT NULL AND o."resultado" IN ('creado', 'ya_estaba')
        ORDER BY r."autorizadaEn", o."ruta"
    LOOP
        PERFORM "fn_rd_registrar"('objeto_repuesto', 'registro', jsonb_build_object('reposicion', v."reposicionId", 'plan', v."plan", 'causa', v."causa",
            'ruta', v."ruta", 'hash', v."hash", 'fuente', v."fuente", 'resultado', v."resultado", 'porActa', v.por_acta), false);
        UPDATE "registro_reposiciones_objetos" SET "asentadoEn" = "fn_c3_ahora_utc"() WHERE "reposicionId" = v."reposicionId" AND "ruta" = v."ruta";
    END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Funciones existentes, con lo que suma M89
-- ---------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "fn_rd_decision"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_control "registro_control";
    v_cuerpo JSONB;
    v_sella BOOLEAN;
    v_sobre TEXT;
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
                   WHEN 'omitida' THEN NEW."tipo" NOT IN ('inicio_registro', 'control', 'rotacion_clave', 'intencion_anulada', 'objeto_repuesto')
                   WHEN 'sin_titular' THEN NEW."tipo" <> 'vinculacion'
                       OR NOT EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = NEW."sujetoId" AND "vinculadoClienteId" IS NULL)
                   WHEN 'aplicada_sin_cuenta' THEN NEW."tipo" <> 'cuenta_eliminada'
                       OR NOT EXISTS (SELECT 1 FROM "fn_rd_vinculos_de"(NEW."sujetoId"))
                   ELSE NEW."tipo" IN ('inicio_registro', 'control', 'rotacion_clave', 'intencion_anulada', 'objeto_repuesto') END)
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
        -- M89: la decisión fija el sobre exacto de su intención. Sólo una anulación importada puede nombrar uno que nunca salió de la
        -- base que la escribió, y que por eso ésta no tiene.
        v_sobre := (SELECT s."hash"::text FROM "registro_sobres" s WHERE s."ruta" = "fn_rd_ruta"(v_control."entorno", 'intenciones', NEW."intencionId"));
        IF v_cuerpo ->> 'intencionSobre' IS DISTINCT FROM v_sobre AND NOT (NEW."importadaEn" IS NOT NULL AND v_sobre IS NULL
           AND NEW."tipo" = 'intencion_anulada' AND NEW."datos" ->> 'exportada' = 'false') THEN
            RAISE EXCEPTION 'DELIGO_RD_INTENCION_DISTINTA';
        END IF;
        IF v_control."iniciadoEn" IS NULL OR v_control."ultimaSecuencia" <> NEW."secuencia" - 1
           OR v_control."ultimoHash" IS DISTINCT FROM (v_cuerpo ->> 'hashAnterior')::char(64)
           OR (NEW."secuencia" = 1) <> (NEW."tipo" = 'inicio_registro') THEN
            RAISE EXCEPTION 'DELIGO_RD_SECUENCIA';
        END IF;
        UPDATE "registro_control" SET "ultimaSecuencia" = NEW."secuencia", "ultimoHash" = NEW."hash" WHERE "id" = 1;
    END IF;
    -- M89: nada consta como exportado sin su sobre original guardado.
    IF NEW."exportadaEn" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."exportadaEn" IS NULL) AND NOT EXISTS (
        SELECT 1 FROM "registro_sobres" s, "registro_control" c WHERE c."id" = 1
          AND s."ruta" = "fn_rd_ruta"(c."entorno", 'decisiones', NEW."secuencia"::text) AND "fn_rd_cuerpo_de"(s."contenido") = NEW."cuerpo") THEN
        RAISE EXCEPTION 'DELIGO_RD_SIN_SOBRE';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "fn_rd_intencion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- M89: nada consta como exportado sin su sobre original guardado.
    IF NEW."exportadaEn" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."exportadaEn" IS NULL) AND NOT EXISTS (
        SELECT 1 FROM "registro_sobres" s, "registro_control" c WHERE c."id" = 1 AND s."ruta" = "fn_rd_ruta"(c."entorno", 'intenciones', NEW."id")) THEN
        RAISE EXCEPTION 'DELIGO_RD_SIN_SOBRE';
    END IF;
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
            -- M89: con una reposición a medio hacer no se levanta nada.
            IF EXISTS (SELECT 1 FROM "registro_reposiciones" r JOIN "registro_reposiciones_objetos" o ON o."reposicionId" = r."id"
                WHERE r."estado" = 'AUTORIZADA' AND o."intentadoEn" IS NOT NULL) THEN
                RAISE EXCEPTION 'DELIGO_RD_REPOSICION_INCOMPLETA';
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

CREATE OR REPLACE FUNCTION "fn_rd_control_cambios"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- M89: lo repuesto queda en la cadena en la MISMA transacción que levanta el bloqueo o termina la recuperación.
    IF (OLD."alteracionEn" IS NOT NULL AND NEW."alteracionEn" IS NULL) OR (OLD."estado" = 'RESTAURACION' AND NEW."estado" = 'NORMAL') THEN
        PERFORM "fn_rd_asentar_reposiciones"();
    END IF;
    IF NEW."estado" IS DISTINCT FROM OLD."estado" THEN
        PERFORM "fn_rd_registrar"('control', 'registro', jsonb_build_object('campo', 'estado', 'valor', NEW."estado"), false);
    END IF;
    IF NEW."exigirIntencion" IS DISTINCT FROM OLD."exigirIntencion" THEN
        PERFORM "fn_rd_registrar"('control', 'registro', jsonb_build_object('campo', 'exigirIntencion', 'valor', NEW."exigirIntencion"), false);
    END IF;
    IF (NEW."alteracionEn" IS NULL) IS DISTINCT FROM (OLD."alteracionEn" IS NULL) THEN
        PERFORM "fn_rd_registrar"('control', 'registro', jsonb_build_object('campo', 'alteracion', 'valor', NEW."alteracionEn" IS NOT NULL), false);
    END IF;
    RETURN NULL;
END;
$$;
