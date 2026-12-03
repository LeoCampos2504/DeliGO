BEGIN;

ALTER TABLE "negocios" ADD COLUMN "coberturaAltaEnEnforce" BOOLEAN NOT NULL DEFAULT false;

CREATE FUNCTION impedir_cambio_cohorte_cobertura_negocio() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'La cohorte de cobertura se fija al registrar el negocio'
        USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER negocios_cohorte_cobertura_inmutable
AFTER UPDATE ON "negocios"
FOR EACH ROW
WHEN (OLD."coberturaAltaEnEnforce" IS DISTINCT FROM NEW."coberturaAltaEnEnforce")
EXECUTE FUNCTION impedir_cambio_cohorte_cobertura_negocio();

COMMIT;
