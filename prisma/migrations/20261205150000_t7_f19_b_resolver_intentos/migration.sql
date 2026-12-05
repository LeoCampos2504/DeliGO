BEGIN;

CREATE TABLE "intentos_compra_invitado" (
    "negocioId" TEXT NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "sesionId" TEXT NOT NULL REFERENCES "sesiones_invitado"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "preparacionId" UUID NOT NULL,
    "huella" CHAR(64) NOT NULL CHECK ("huella" ~ '^[0-9a-f]{64}$'),
    "preparadoEn" TIMESTAMP(3) NOT NULL,
    "venceEn" TIMESTAMP(3) NOT NULL CHECK ("venceEn" = "preparadoEn" + INTERVAL '15 minutes'),
    "cerradoEn" TIMESTAMP(3) CHECK ("cerradoEn" >= "preparadoEn"),
    PRIMARY KEY ("negocioId", "idempotencyKey")
);
CREATE UNIQUE INDEX "intento_compra_invitado_preparacion_key"
    ON "intentos_compra_invitado"("sesionId", "negocioId", "preparacionId");
CREATE INDEX "intento_compra_invitado_cupo_idx" ON "intentos_compra_invitado"("sesionId", "preparadoEn");
CREATE INDEX "intento_compra_invitado_purga_idx" ON "intentos_compra_invitado"("preparadoEn");

CREATE FUNCTION "fn_cerrar_intento_compra_invitado"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."cerradoEn" IS NOT NULL OR NEW."cerradoEn" IS NULL
       OR (to_jsonb(NEW) - 'cerradoEn') IS DISTINCT FROM (to_jsonb(OLD) - 'cerradoEn') THEN
        RAISE EXCEPTION 'El intento invitado sólo admite un cierre irreversible';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "cerrar_intento_compra_invitado"
    BEFORE UPDATE ON "intentos_compra_invitado"
    FOR EACH ROW EXECUTE FUNCTION "fn_cerrar_intento_compra_invitado"();

COMMIT;
