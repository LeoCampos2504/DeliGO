-- ============================================================================================================
-- T7-F19-C3-C (M82): autoría invitada, enmascarado explícito e idempotencia de los mensajes del chat
-- (diseño T7_F19_C3_DISENO_TECNICO.md §5.1–§5.3 y §6.2).
--
-- Aditiva: columnas con default constante (sólo metadatos en PostgreSQL >= 11) o nulas; el código anterior no las
-- lee ni las escribe. Las restricciones se agregan NOT VALID y se validan después, para no bloquear escrituras
-- durante el recorrido de la tabla. Los índices se crean dentro de la transacción de Prisma: antes de promover se
-- mide el volumen de chat_mensajes (conteo de sólo lectura) para decidir si hace falta CONCURRENTLY.
-- ============================================================================================================

ALTER TABLE "chat_mensajes" ADD COLUMN "autorInvitado" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "chat_mensajes" ADD COLUMN "enmascaradoEn" TIMESTAMP(3);
ALTER TABLE "chat_mensajes" ADD COLUMN "autorTipo" TEXT;
ALTER TABLE "chat_mensajes" ADD COLUMN "autorRef" TEXT;
ALTER TABLE "chat_mensajes" ADD COLUMN "claveIdempotencia" UUID;
ALTER TABLE "chat_mensajes" ADD COLUMN "huellaIdempotencia" CHAR(64);

-- La autoría invitada sólo existe en mensajes del comprador.
ALTER TABLE "chat_mensajes" ADD CONSTRAINT "chat_mensajes_autorInvitado_check"
    CHECK (NOT "autorInvitado" OR "remitente" = 'cliente') NOT VALID;
ALTER TABLE "chat_mensajes" VALIDATE CONSTRAINT "chat_mensajes_autorInvitado_check";

-- Mismos tipos de actor que adjuntos_chat (sin heredado: un mensaje heredado no tiene autor registrado).
ALTER TABLE "chat_mensajes" ADD CONSTRAINT "chat_mensajes_autorTipo_check"
    CHECK ("autorTipo" IS NULL OR "autorTipo" IN ('cliente', 'invitado', 'negocio', 'pyr_terminal', 'pyr_personal')) NOT VALID;
ALTER TABLE "chat_mensajes" VALIDATE CONSTRAINT "chat_mensajes_autorTipo_check";

-- autorTipo y autorRef van juntos; un autor invitado siempre lleva la marca histórica.
ALTER TABLE "chat_mensajes" ADD CONSTRAINT "chat_mensajes_autor_check"
    CHECK ((("autorTipo" IS NULL) = ("autorRef" IS NULL)) AND ("autorTipo" IS DISTINCT FROM 'invitado' OR "autorInvitado")) NOT VALID;
ALTER TABLE "chat_mensajes" VALIDATE CONSTRAINT "chat_mensajes_autor_check";

-- Una clave de idempotencia sólo con autor y huella.
ALTER TABLE "chat_mensajes" ADD CONSTRAINT "chat_mensajes_idempotencia_check"
    CHECK ("claveIdempotencia" IS NULL OR ("autorTipo" IS NOT NULL AND "huellaIdempotencia" IS NOT NULL)) NOT VALID;
ALTER TABLE "chat_mensajes" VALIDATE CONSTRAINT "chat_mensajes_idempotencia_check";

CREATE UNIQUE INDEX "chat_mensajes_idempotencia_key"
    ON "chat_mensajes"("pedidoId", "autorTipo", "autorRef", "claveIdempotencia")
    WHERE "claveIdempotencia" IS NOT NULL;
CREATE INDEX "chat_mensajes_autorTipo_autorRef_fecha_idx" ON "chat_mensajes"("autorTipo", "autorRef", "fecha");

-- Autoría histórica e inmutable; el enmascarado explícito no se revierte.
CREATE FUNCTION "fn_c3_mensaje_autoria_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."autorInvitado" IS DISTINCT FROM OLD."autorInvitado" OR NEW."autorTipo" IS DISTINCT FROM OLD."autorTipo"
       OR NEW."autorRef" IS DISTINCT FROM OLD."autorRef"
       OR NEW."claveIdempotencia" IS DISTINCT FROM OLD."claveIdempotencia"
       OR NEW."huellaIdempotencia" IS DISTINCT FROM OLD."huellaIdempotencia" THEN
        RAISE EXCEPTION 'DELIGO_C3_AUTORIA_INMUTABLE';
    END IF;
    IF OLD."enmascaradoEn" IS NOT NULL AND NEW."enmascaradoEn" IS DISTINCT FROM OLD."enmascaradoEn" THEN
        RAISE EXCEPTION 'DELIGO_C3_ENMASCARADO_INMUTABLE';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "c3_mensaje_autoria_inmutable"
    BEFORE UPDATE OF "autorInvitado", "autorTipo", "autorRef", "claveIdempotencia", "huellaIdempotencia", "enmascaradoEn"
    ON "chat_mensajes"
    FOR EACH ROW EXECUTE FUNCTION "fn_c3_mensaje_autoria_inmutable"();
