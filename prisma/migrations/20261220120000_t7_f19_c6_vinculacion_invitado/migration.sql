-- ============================================================================================================
-- T7-F19-C6 (M84): vinculación de un pedido invitado a una cuenta (diseño T7_F19_C6_DISENO_TECNICO.md §2).
--
-- Exclusivamente aditiva: columnas nulas en pedidos_invitado y chat_mensajes, una tabla nueva
-- (autenticaciones_recientes) y triggers. Sin backfill y sin tocar filas existentes: todas las filas existentes
-- quedan sin vincular y sin asociación, que es el estado que los triggers admiten. El código anterior no lee ni
-- escribe ninguna columna nueva.
--
-- Reglas (§2.4.2): un vínculo o una asociación sólo desaparece por un borrado real (la fila del pedido o de la
-- cuenta ya no existe en la base). Dos capas: transiciones inmediatas (BEFORE) y verificación de las relaciones
-- entre tablas al commit (triggers de restricción diferidos, serializados con el bloqueo del pedido, §2.4.3).
-- Las FK nuevas son ON UPDATE RESTRICT: cambiar la clave de una cuenta referenciada se rechaza.
-- ============================================================================================================

-- ---------------------------------------------------------------------------------------------------------
-- 1. Columnas, restricciones e índices
-- ---------------------------------------------------------------------------------------------------------

ALTER TABLE "pedidos_invitado" ADD COLUMN "vinculadoClienteId" TEXT;
ALTER TABLE "pedidos_invitado" ADD COLUMN "vinculadoEn" TIMESTAMP(3);
ALTER TABLE "pedidos_invitado" ADD CONSTRAINT "pedidos_invitado_vinculadoClienteId_fkey" FOREIGN KEY ("vinculadoClienteId")
    REFERENCES "clientes"("id") ON DELETE SET NULL ON UPDATE RESTRICT NOT VALID;
ALTER TABLE "pedidos_invitado" VALIDATE CONSTRAINT "pedidos_invitado_vinculadoClienteId_fkey";
ALTER TABLE "pedidos_invitado" ADD CONSTRAINT "pedidos_invitado_vinculo_check"
    CHECK ("vinculadoClienteId" IS NULL OR "vinculadoEn" IS NOT NULL) NOT VALID;
ALTER TABLE "pedidos_invitado" VALIDATE CONSTRAINT "pedidos_invitado_vinculo_check";
CREATE INDEX "pedidos_invitado_vinculadoClienteId_idx" ON "pedidos_invitado"("vinculadoClienteId")
    WHERE "vinculadoClienteId" IS NOT NULL;

-- Alcance de borrado de un mensaje invitado asociado a la cuenta que vinculó el pedido. No es autoría (§5).
ALTER TABLE "chat_mensajes" ADD COLUMN "borradoConClienteId" TEXT;
ALTER TABLE "chat_mensajes" ADD CONSTRAINT "chat_mensajes_borradoConClienteId_fkey" FOREIGN KEY ("borradoConClienteId")
    REFERENCES "clientes"("id") ON DELETE SET NULL ON UPDATE RESTRICT NOT VALID;
ALTER TABLE "chat_mensajes" VALIDATE CONSTRAINT "chat_mensajes_borradoConClienteId_fkey";
ALTER TABLE "chat_mensajes" ADD CONSTRAINT "chat_mensajes_borrado_con_check"
    CHECK ("borradoConClienteId" IS NULL OR ("autorInvitado" AND "remitente" = 'cliente' AND "clienteId" IS NULL)) NOT VALID;
ALTER TABLE "chat_mensajes" VALIDATE CONSTRAINT "chat_mensajes_borrado_con_check";
CREATE INDEX "chat_mensajes_borradoConClienteId_idx" ON "chat_mensajes"("borradoConClienteId")
    WHERE "borradoConClienteId" IS NOT NULL;

-- Evidencia de autenticación real reciente (§2.2). createdAt de la sesión e iat nunca sirven como instante.
CREATE TABLE "autenticaciones_recientes" (
    "id" TEXT NOT NULL,
    "sesionId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "metodo" TEXT NOT NULL,
    "autenticadaEn" TIMESTAMP(3) NOT NULL,
    "registradaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "autenticaciones_recientes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "autenticaciones_recientes_sesionId_fkey" FOREIGN KEY ("sesionId")
        REFERENCES "sesiones"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "autenticaciones_recientes_clienteId_fkey" FOREIGN KEY ("clienteId")
        REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "autenticaciones_recientes_metodo_check" CHECK ("metodo" IN ('password', 'google')),
    CONSTRAINT "autenticaciones_recientes_futuro_check" CHECK ("autenticadaEn" <= "registradaEn" + interval '1 minute')
);
CREATE INDEX "autenticaciones_recientes_sesionId_autenticadaEn_idx"
    ON "autenticaciones_recientes"("sesionId", "autenticadaEn" DESC);

-- ---------------------------------------------------------------------------------------------------------
-- 2. pedidos_invitado: la fila es permanente mientras exista el pedido y el vínculo es irreversible
-- ---------------------------------------------------------------------------------------------------------

-- Nace sin vincular, para un pedido sin cuenta.
CREATE FUNCTION "fn_c6_pedido_invitado_alta"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."vinculadoEn" IS NOT NULL OR NEW."vinculadoClienteId" IS NOT NULL THEN
        RAISE EXCEPTION 'DELIGO_C6_ALTA_VINCULADA';
    END IF;
    IF EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" AND "clienteId" IS NOT NULL) THEN
        RAISE EXCEPTION 'DELIGO_C6_ALTA_CON_CUENTA';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c6_pedido_invitado_alta" BEFORE INSERT ON "pedidos_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_c6_pedido_invitado_alta"();

-- Transiciones de la fila (§2.4 trigger 1 y §2.4.2).
CREATE FUNCTION "fn_c6_pedido_invitado_transicion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- Claves e identidad de origen: nunca cambian (incluye el ON UPDATE CASCADE desde pedidos.id).
    IF NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId" OR NEW."sesionOrigenId" IS DISTINCT FROM OLD."sesionOrigenId" THEN
        RAISE EXCEPTION 'DELIGO_C6_FILA_INVITADA_INMUTABLE';
    END IF;

    IF OLD."vinculadoEn" IS NULL THEN
        IF NEW."vinculadoEn" IS NULL THEN
            RETURN NEW; -- sin vincular (el CHECK impide una cuenta sin fecha)
        END IF;
        -- Primera vinculación: con cuenta, la misma que ya tiene el pedido (paso 2 de §2.4.4 antes que éste),
        -- y en READ COMMITTED, para que la verificación al commit lea lo confirmado por otras transacciones.
        IF NEW."vinculadoClienteId" IS NULL THEN
            RAISE EXCEPTION 'DELIGO_C6_PRIMERA_VINCULACION';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = NEW."pedidoId" AND "clienteId" = NEW."vinculadoClienteId") THEN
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
CREATE TRIGGER "c6_pedido_invitado_transicion" BEFORE UPDATE ON "pedidos_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_c6_pedido_invitado_transicion"();

-- No se borra mientras exista el pedido: sólo pasa la cascada desde pedidos (la fila del pedido ya no existe).
CREATE FUNCTION "fn_c6_pedido_invitado_baja"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = OLD."pedidoId") THEN
        RAISE EXCEPTION 'DELIGO_C6_FILA_INVITADA_PERMANENTE';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c6_pedido_invitado_baja" BEFORE DELETE ON "pedidos_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_c6_pedido_invitado_baja"();

-- TRUNCATE no dispara triggers por fila: se rechaza si la tabla tiene filas.
CREATE FUNCTION "fn_c6_pedido_invitado_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "pedidos_invitado") THEN
        RAISE EXCEPTION 'DELIGO_C6_FILA_INVITADA_PERMANENTE';
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER "c6_pedido_invitado_truncate" BEFORE TRUNCATE ON "pedidos_invitado"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_c6_pedido_invitado_truncate"();

-- ---------------------------------------------------------------------------------------------------------
-- 3. pedidos.clienteId de un pedido invitado (§2.4 trigger 2)
-- ---------------------------------------------------------------------------------------------------------

CREATE FUNCTION "fn_c6_pedido_titularidad"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_vinculado_en TIMESTAMP(3);
BEGIN
    SELECT "vinculadoEn" INTO v_vinculado_en FROM "pedidos_invitado" WHERE "pedidoId" = NEW."id";
    IF NOT FOUND THEN
        RETURN NEW; -- pedido de cuenta o de mesa: sin cambios de comportamiento
    END IF;
    IF OLD."clienteId" IS NOT NULL AND NEW."clienteId" IS NOT NULL THEN
        RAISE EXCEPTION 'DELIGO_C6_TITULARIDAD_INVITADA'; -- de una cuenta a otra
    END IF;
    IF OLD."clienteId" IS NULL AND v_vinculado_en IS NOT NULL THEN
        RAISE EXCEPTION 'DELIGO_C6_TITULARIDAD_INVITADA'; -- reasignar un pedido ya vinculado (cuenta borrada)
    END IF;
    -- NULL → cuenta (primera vinculación) y cuenta → NULL (borrado de la cuenta): lo completa la verificación al commit.
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c6_pedido_titularidad" BEFORE UPDATE OF "clienteId" ON "pedidos"
    FOR EACH ROW WHEN (OLD."clienteId" IS DISTINCT FROM NEW."clienteId")
    EXECUTE FUNCTION "fn_c6_pedido_titularidad"();

-- ---------------------------------------------------------------------------------------------------------
-- 4. chat_mensajes.borradoConClienteId: asociación permanente (§2.4.2)
-- ---------------------------------------------------------------------------------------------------------

CREATE FUNCTION "fn_c6_mensaje_asociacion_alta"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_PERMANENTE'; -- un mensaje nace sin asociación
END;
$$;
CREATE TRIGGER "c6_mensaje_asociacion_alta" BEFORE INSERT ON "chat_mensajes"
    FOR EACH ROW WHEN (NEW."borradoConClienteId" IS NOT NULL)
    EXECUTE FUNCTION "fn_c6_mensaje_asociacion_alta"();

CREATE FUNCTION "fn_c6_mensaje_asociacion_transicion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."borradoConClienteId" IS NOT NULL AND NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId" THEN
        RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_PERMANENTE'; -- un mensaje asociado no cambia de pedido
    END IF;
    IF NEW."borradoConClienteId" IS NOT DISTINCT FROM OLD."borradoConClienteId" THEN
        RETURN NEW;
    END IF;
    IF OLD."borradoConClienteId" IS NULL THEN
        -- Asociar: sólo a la cuenta a la que el pedido ya está vinculado (paso 5 después del 3 de §2.4.4).
        IF NOT EXISTS (
            SELECT 1 FROM "pedidos_invitado"
            WHERE "pedidoId" = NEW."pedidoId" AND "vinculadoEn" IS NOT NULL AND "vinculadoClienteId" = NEW."borradoConClienteId"
        ) THEN
            RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_PERMANENTE';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW."borradoConClienteId" IS NULL THEN
        -- Desasociar: sólo por el SET NULL de la FK, cuando la cuenta ya no existe.
        IF EXISTS (SELECT 1 FROM "clientes" WHERE "id" = OLD."borradoConClienteId") THEN
            RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_PERMANENTE';
        END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_PERMANENTE'; -- de una cuenta a otra
END;
$$;
CREATE TRIGGER "c6_mensaje_asociacion_transicion" BEFORE UPDATE ON "chat_mensajes"
    FOR EACH ROW WHEN (OLD."borradoConClienteId" IS DISTINCT FROM NEW."borradoConClienteId"
        OR (OLD."borradoConClienteId" IS NOT NULL AND OLD."pedidoId" IS DISTINCT FROM NEW."pedidoId"))
    EXECUTE FUNCTION "fn_c6_mensaje_asociacion_transicion"();

-- Un mensaje asociado y sin enmascarar no se borra mientras exista el pedido (además de la protección de C3).
CREATE FUNCTION "fn_c6_mensaje_asociacion_baja"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "pedidos" WHERE "id" = OLD."pedidoId") THEN
        RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_SIN_ENMASCARAR';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c6_mensaje_asociacion_baja" BEFORE DELETE ON "chat_mensajes"
    FOR EACH ROW WHEN (OLD."borradoConClienteId" IS NOT NULL AND OLD."enmascaradoEn" IS NULL)
    EXECUTE FUNCTION "fn_c6_mensaje_asociacion_baja"();

CREATE FUNCTION "fn_c6_mensaje_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "chat_mensajes" WHERE "borradoConClienteId" IS NOT NULL AND "enmascaradoEn" IS NULL) THEN
        RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_SIN_ENMASCARAR';
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER "c6_mensaje_truncate" BEFORE TRUNCATE ON "chat_mensajes"
    FOR EACH STATEMENT EXECUTE FUNCTION "fn_c6_mensaje_truncate"();

-- ---------------------------------------------------------------------------------------------------------
-- 5. Piso de rollback (§2.4.1): una cuenta no se borra con mensajes asociados sin enmascarar
-- ---------------------------------------------------------------------------------------------------------

CREATE FUNCTION "fn_c6_cliente_baja"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "chat_mensajes" WHERE "borradoConClienteId" = OLD."id" AND "enmascaradoEn" IS NULL) THEN
        RAISE EXCEPTION 'DELIGO_C6_ASOCIACION_SIN_ENMASCARAR';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER "c6_cliente_baja" BEFORE DELETE ON "clientes"
    FOR EACH ROW EXECUTE FUNCTION "fn_c6_cliente_baja"();

-- ---------------------------------------------------------------------------------------------------------
-- 6. Verificación al commit (§2.4 y §2.4.3)
-- ---------------------------------------------------------------------------------------------------------

-- Primero toma el pedido FOR NO KEY UPDATE: serializa las verificaciones del mismo pedido (todo escritor que
-- modifica la fila del pedido también lo toma), sin esperar los FOR KEY SHARE que toman las FK de otras tablas.
-- En READ COMMITTED cada sentencia siguiente lee lo confirmado hasta ese momento.
CREATE FUNCTION "fn_c6_verificar_pedido"(p_pedido TEXT) RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    v_cliente TEXT;
    v_vinculado_en TIMESTAMP(3);
    v_vinculado_cliente TEXT;
BEGIN
    SELECT "clienteId" INTO v_cliente FROM "pedidos" WHERE "id" = p_pedido FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RETURN; -- el pedido se borró en esta transacción: la cascada se lleva todo
    END IF;
    SELECT "vinculadoEn", "vinculadoClienteId" INTO v_vinculado_en, v_vinculado_cliente
        FROM "pedidos_invitado" WHERE "pedidoId" = p_pedido;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM "chat_mensajes" WHERE "pedidoId" = p_pedido AND "borradoConClienteId" IS NOT NULL) THEN
            RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: asociacion fuera de un pedido invitado';
        END IF;
        RETURN;
    END IF;

    IF v_vinculado_en IS NULL THEN
        IF v_cliente IS NOT NULL THEN
            RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: pedido invitado con cuenta sin vincular';
        END IF;
        IF EXISTS (SELECT 1 FROM "chat_mensajes" WHERE "pedidoId" = p_pedido AND "borradoConClienteId" IS NOT NULL) THEN
            RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: asociacion en un pedido sin vincular';
        END IF;
        RETURN;
    END IF;

    -- Vinculado: titularidad igual al vínculo (ambos nulos sólo juntos, después del borrado de la cuenta).
    IF v_cliente IS DISTINCT FROM v_vinculado_cliente THEN
        RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: titularidad distinta del vinculo';
    END IF;
    IF EXISTS (SELECT 1 FROM "accesos_pedido_invitado" WHERE "pedidoId" = p_pedido AND "revocadoEn" IS NULL) THEN
        RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: acceso invitado vigente en un pedido vinculado';
    END IF;
    IF EXISTS (SELECT 1 FROM "claves_recuperacion_invitado" WHERE "pedidoId" = p_pedido AND "estado" = 'ACTIVA') THEN
        RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: clave activa en un pedido vinculado';
    END IF;
    IF EXISTS (
        SELECT 1 FROM "reservas_canje_invitado" r JOIN "claves_recuperacion_invitado" c ON c."id" = r."claveId"
        WHERE c."pedidoId" = p_pedido
    ) THEN
        RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: reserva de canje en un pedido vinculado';
    END IF;
    IF EXISTS (
        SELECT 1 FROM "chat_mensajes" WHERE "pedidoId" = p_pedido AND "borradoConClienteId" IS NOT NULL
            AND "borradoConClienteId" IS DISTINCT FROM v_vinculado_cliente
    ) THEN
        RAISE EXCEPTION 'DELIGO_C6_INCONSISTENTE: asociacion a otra cuenta';
    END IF;
END;
$$;

CREATE FUNCTION "fn_c6_verificar_por_pedido"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'pedidos' THEN
        PERFORM "fn_c6_verificar_pedido"(NEW."id");
    ELSE
        PERFORM "fn_c6_verificar_pedido"(NEW."pedidoId");
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION "fn_c6_verificar_por_reserva"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_pedido TEXT;
BEGIN
    SELECT "pedidoId" INTO v_pedido FROM "claves_recuperacion_invitado" WHERE "id" = NEW."claveId";
    IF FOUND THEN
        PERFORM "fn_c6_verificar_pedido"(v_pedido);
    END IF;
    RETURN NULL;
END;
$$;

-- Sólo las escrituras que pueden crear una inconsistencia disparan la verificación. Los DELETE (purga de sesiones
-- y sus cascadas) y las revocaciones no la disparan: no pueden dejar un pedido inconsistente.
CREATE CONSTRAINT TRIGGER "c6_verificar_pedidos" AFTER UPDATE OF "clienteId" ON "pedidos"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    WHEN (OLD."clienteId" IS DISTINCT FROM NEW."clienteId")
    EXECUTE FUNCTION "fn_c6_verificar_por_pedido"();
CREATE CONSTRAINT TRIGGER "c6_verificar_pedidos_invitado" AFTER INSERT OR UPDATE ON "pedidos_invitado"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    EXECUTE FUNCTION "fn_c6_verificar_por_pedido"();
CREATE CONSTRAINT TRIGGER "c6_verificar_accesos" AFTER INSERT OR UPDATE ON "accesos_pedido_invitado"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    WHEN (NEW."revocadoEn" IS NULL)
    EXECUTE FUNCTION "fn_c6_verificar_por_pedido"();
CREATE CONSTRAINT TRIGGER "c6_verificar_claves" AFTER INSERT OR UPDATE ON "claves_recuperacion_invitado"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    WHEN (NEW."estado" = 'ACTIVA')
    EXECUTE FUNCTION "fn_c6_verificar_por_pedido"();
CREATE CONSTRAINT TRIGGER "c6_verificar_reservas" AFTER INSERT OR UPDATE ON "reservas_canje_invitado"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    EXECUTE FUNCTION "fn_c6_verificar_por_reserva"();
CREATE CONSTRAINT TRIGGER "c6_verificar_mensajes" AFTER INSERT OR UPDATE ON "chat_mensajes"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    WHEN (NEW."borradoConClienteId" IS NOT NULL)
    EXECUTE FUNCTION "fn_c6_verificar_por_pedido"();

-- ---------------------------------------------------------------------------------------------------------
-- 7. Referencias inmutables (revisión independiente de M84): el pedido de una clave o de un acceso y la clave de una
--    reserva no cambian. La verificación diferida mira el pedido de la fila escrita y sólo se dispara cuando la fila
--    puede crear una inconsistencia (acceso vigente, clave ACTIVA); sin esto, mover una clave REVOCADA o CONSUMIDA que
--    conserva una reserva a un pedido vinculado dejaría la reserva en ese pedido sin disparar ninguna verificación (I5).
--    Ninguna operación de la aplicación los reasigna; también rechaza la cascada de un cambio de clave del padre.
-- ---------------------------------------------------------------------------------------------------------
CREATE FUNCTION "fn_c6_referencia_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF to_jsonb(NEW) ->> TG_ARGV[0] IS DISTINCT FROM to_jsonb(OLD) ->> TG_ARGV[0] THEN
        RAISE EXCEPTION '%', TG_ARGV[1];
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c6_clave_pedido_inmutable" BEFORE UPDATE OF "pedidoId" ON "claves_recuperacion_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_c6_referencia_inmutable"('pedidoId', 'DELIGO_C6_CLAVE_PEDIDO_INMUTABLE');
CREATE TRIGGER "c6_acceso_pedido_inmutable" BEFORE UPDATE OF "pedidoId" ON "accesos_pedido_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_c6_referencia_inmutable"('pedidoId', 'DELIGO_C6_ACCESO_PEDIDO_INMUTABLE');
CREATE TRIGGER "c6_reserva_clave_inmutable" BEFORE UPDATE OF "claveId" ON "reservas_canje_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_c6_referencia_inmutable"('claveId', 'DELIGO_C6_RESERVA_CLAVE_INMUTABLE');
