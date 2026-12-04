BEGIN;

ALTER TABLE "sesiones_invitado"
    ADD COLUMN "tokenRenovadoEn" TIMESTAMP(3),
    ADD COLUMN "tokenPendienteHash" TEXT,
    ADD COLUMN "tokenPendienteEn" TIMESTAMP(3),
    ADD CONSTRAINT "sesiones_invitado_token_pendiente_completo"
        CHECK (("tokenPendienteHash" IS NULL) = ("tokenPendienteEn" IS NULL));
CREATE UNIQUE INDEX "sesiones_invitado_tokenPendienteHash_key" ON "sesiones_invitado"("tokenPendienteHash");
CREATE INDEX "sesiones_invitado_expiraSinPedidosEn_id_idx" ON "sesiones_invitado"("expiraSinPedidosEn", "id");

CREATE TABLE "presupuesto_sesiones_invitado" (
    "id" INTEGER NOT NULL PRIMARY KEY CHECK ("id" = 1),
    "minuto" TIMESTAMP(3) NOT NULL,
    "emitidasMinuto" INTEGER NOT NULL CHECK ("emitidasMinuto" >= 0),
    "dia" TIMESTAMP(3) NOT NULL,
    "emitidasDia" INTEGER NOT NULL CHECK ("emitidasDia" >= 0)
);
INSERT INTO "presupuesto_sesiones_invitado" VALUES (1, TIMESTAMP '1970-01-01', 0, TIMESTAMP '1970-01-01', 0);

COMMIT;
