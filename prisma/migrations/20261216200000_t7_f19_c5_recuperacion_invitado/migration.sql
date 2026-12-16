-- ============================================================================================================
-- T7-F19-C5 (M83): clave privada de recuperación de pedidos invitados (diseño T7_F19_C5_DISENO_TECNICO.md §2).
--
-- Exclusivamente aditiva: tres tablas nuevas y una columna nula en accesos_pedido_invitado. Sin backfill y sin
-- tocar filas existentes; el código anterior no lee ni escribe nada de esto. Las tablas nacen vacías, así que sus
-- índices y restricciones se crean directamente. La única restricción sobre una tabla existente se agrega NOT VALID
-- y se valida después (todas las filas existentes tienen la columna nueva en NULL).
-- ============================================================================================================

-- Una fila por clave emitida. Nunca se guarda la clave: sólo su derivado HMAC (digest) y la huella corta del
-- secreto con que se emitió.
CREATE TABLE "claves_recuperacion_invitado" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "versionSecreto" CHAR(16) NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'ACTIVA',
    "emitidaPorSesionId" TEXT NOT NULL,
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumidaEn" TIMESTAMP(3),
    "consumidaPorSesionId" TEXT,
    "revocadaEn" TIMESTAMP(3),
    "motivoRevocacion" TEXT,
    CONSTRAINT "claves_recuperacion_invitado_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "claves_recuperacion_invitado_pedidoId_fkey" FOREIGN KEY ("pedidoId")
        REFERENCES "pedidos_invitado"("pedidoId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "claves_recuperacion_invitado_digest_check" CHECK ("digest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "claves_recuperacion_invitado_version_check" CHECK ("versionSecreto" ~ '^[0-9a-f]{16}$'),
    CONSTRAINT "claves_recuperacion_invitado_motivo_check"
        CHECK ("motivoRevocacion" IS NULL OR "motivoRevocacion" IN ('regenerada', 'vinculacion', 'retencion')),
    -- Coherencia estado ↔ columnas: ACTIVA sin consumo ni revocación; CONSUMIDA con momento y sesión;
    -- REVOCADA con momento y motivo.
    CONSTRAINT "claves_recuperacion_invitado_estado_check" CHECK (
        ("estado" = 'ACTIVA' AND "consumidaEn" IS NULL AND "consumidaPorSesionId" IS NULL
            AND "revocadaEn" IS NULL AND "motivoRevocacion" IS NULL)
        OR ("estado" = 'CONSUMIDA' AND "consumidaEn" IS NOT NULL AND "consumidaPorSesionId" IS NOT NULL
            AND "revocadaEn" IS NULL AND "motivoRevocacion" IS NULL)
        OR ("estado" = 'REVOCADA' AND "revocadaEn" IS NOT NULL AND "motivoRevocacion" IS NOT NULL
            AND "consumidaEn" IS NULL AND "consumidaPorSesionId" IS NULL)
    )
);

CREATE UNIQUE INDEX "claves_recuperacion_invitado_digest_key" ON "claves_recuperacion_invitado"("digest");
-- Una sola clave ACTIVA por pedido.
CREATE UNIQUE INDEX "claves_recuperacion_invitado_un_activa"
    ON "claves_recuperacion_invitado"("pedidoId") WHERE "estado" = 'ACTIVA';

-- Reserva de canje: una por clave y sesión, con renovación acotada por topeEn.
CREATE TABLE "reservas_canje_invitado" (
    "claveId" TEXT NOT NULL,
    "sesionId" TEXT NOT NULL,
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "venceEn" TIMESTAMP(3) NOT NULL,
    "topeEn" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "reservas_canje_invitado_pkey" PRIMARY KEY ("claveId", "sesionId"),
    CONSTRAINT "reservas_canje_invitado_claveId_fkey" FOREIGN KEY ("claveId")
        REFERENCES "claves_recuperacion_invitado"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "reservas_canje_invitado_sesionId_fkey" FOREIGN KEY ("sesionId")
        REFERENCES "sesiones_invitado"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "reservas_canje_invitado_vence_check" CHECK ("venceEn" <= "topeEn" AND "creadaEn" <= "topeEn")
);

CREATE INDEX "reservas_canje_invitado_venceEn_idx" ON "reservas_canje_invitado"("venceEn");
CREATE INDEX "reservas_canje_invitado_sesionId_idx" ON "reservas_canje_invitado"("sesionId");

-- Contadores de operaciones reales por ámbito, clave y ventana fija (se incrementan con un único UPSERT atómico).
CREATE TABLE "presupuesto_canje_invitado" (
    "ambito" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "ventanaInicio" TIMESTAMP(3) NOT NULL,
    "usados" INTEGER NOT NULL,
    "limite" INTEGER NOT NULL,
    CONSTRAINT "presupuesto_canje_invitado_pkey" PRIMARY KEY ("ambito", "clave", "ventanaInicio"),
    CONSTRAINT "presupuesto_canje_invitado_ambito_check"
        CHECK ("ambito" IN ('invalidas_min', 'invalidas_dia', 'reserva', 'emision', 'confirmacion_invalida')),
    CONSTRAINT "presupuesto_canje_invitado_usados_check" CHECK ("usados" >= 1 AND "usados" <= "limite" AND "limite" >= 1)
);

CREATE INDEX "presupuesto_canje_invitado_ventanaInicio_idx" ON "presupuesto_canje_invitado"("ventanaInicio");

-- Motivo de una revocación individual de permiso (canje en C5; vinculación en C6; retención en C7).
ALTER TABLE "accesos_pedido_invitado" ADD COLUMN "motivoRevocacion" TEXT;
ALTER TABLE "accesos_pedido_invitado" ADD CONSTRAINT "accesos_pedido_invitado_motivoRevocacion_check"
    CHECK ("motivoRevocacion" IS NULL OR ("revocadoEn" IS NOT NULL AND "motivoRevocacion" IN ('canje', 'vinculacion', 'retencion'))) NOT VALID;
ALTER TABLE "accesos_pedido_invitado" VALIDATE CONSTRAINT "accesos_pedido_invitado_motivoRevocacion_check";
