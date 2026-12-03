-- T7-F18-B/C/D — Cobertura comercial integrada (operador, 2026-12-03).
-- Diseño: codex-reports/T7_F18_BCD_DISENO_TECNICO.md (§4, §5) + revisión independiente (§2.1).
-- ADITIVA y atómica: dos columnas nulas en "negocios", dos columnas en "config_plataforma" (modo OFF por
-- defecto, inicio de adaptación nulo) y dos tablas nuevas y vacías. Sin UPDATE, sin DELETE, sin DROP, sin
-- backfill: ninguna coordenada histórica cambia ni se marca como confirmada y la fila "platform" existente
-- toma OFF (comportamiento histórico). El código anterior (4361ac67) ignora todo lo agregado, así que un
-- rollback de código no necesita tocar la base. Los parámetros de cobertura (10 km, 20 km, 32 vértices,
-- GPS 200 m) NO son columnas: son política fija en el código y no pueden relajarse desde una interfaz.
BEGIN;

-- AlterTable
ALTER TABLE "negocios" ADD COLUMN "coberturaPoligono" TEXT;
ALTER TABLE "negocios" ADD COLUMN "coberturaActualizadaEn" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "config_plataforma" ADD COLUMN "coberturaModo" TEXT NOT NULL DEFAULT 'OFF';
ALTER TABLE "config_plataforma" ADD COLUMN "coberturaAdaptacionInicio" TIMESTAMP(3);
ALTER TABLE "config_plataforma" ADD CONSTRAINT "config_plataforma_coberturaModo_check"
    CHECK ("coberturaModo" IN ('OFF', 'OBSERVE', 'ENFORCE'));
-- Fuera de OFF siempre existe un inicio de adaptación (se fija en la primera activación de OBSERVE).
ALTER TABLE "config_plataforma" ADD CONSTRAINT "config_plataforma_coberturaAdaptacion_check"
    CHECK ("coberturaModo" = 'OFF' OR "coberturaAdaptacionInicio" IS NOT NULL);

-- CreateTable
CREATE TABLE "cambios_ubicacion_negocio" (
    "id" TEXT NOT NULL,
    "negocioId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tipo" TEXT NOT NULL,
    "distanciaMetros" INTEGER,
    "coberturaAccion" TEXT,
    "alerta" BOOLEAN NOT NULL DEFAULT false,
    "superAdminId" TEXT,
    "motivo" TEXT,

    CONSTRAINT "cambios_ubicacion_negocio_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cambios_ubicacion_negocio_tipo_check" CHECK (
        "tipo" IN ('calibracion_inicial', 'correccion', 'cambio', 'excepcion_superadmin')
    ),
    CONSTRAINT "cambios_ubicacion_negocio_accion_check" CHECK (
        "coberturaAccion" IS NULL OR "coberturaAccion" IN ('conservada', 'restablecida', 'personalizada_nueva')
    ),
    -- Correcciones y cambios registran su paso (≥ 1 m); la calibración inicial y la excepción no.
    CONSTRAINT "cambios_ubicacion_negocio_distancia_check" CHECK (
        ("tipo" IN ('correccion', 'cambio') AND "distanciaMetros" IS NOT NULL AND "distanciaMetros" >= 1)
        OR ("tipo" IN ('calibracion_inicial', 'excepcion_superadmin') AND "distanciaMetros" IS NULL)
    ),
    -- Correcciones: 500 m como máximo por paso (el total de la ventana lo controla la transacción).
    CONSTRAINT "cambios_ubicacion_negocio_correccion_check" CHECK (
        "tipo" <> 'correccion' OR "distanciaMetros" <= 500
    ),
    -- La excepción siempre tiene SuperAdmin y motivo (10..500); ningún otro tipo los tiene.
    CONSTRAINT "cambios_ubicacion_negocio_excepcion_check" CHECK (
        ("tipo" = 'excepcion_superadmin' AND "superAdminId" IS NOT NULL AND "motivo" IS NOT NULL
            AND length("motivo") BETWEEN 10 AND 500 AND "coberturaAccion" IS NULL)
        OR ("tipo" <> 'excepcion_superadmin' AND "superAdminId" IS NULL AND "motivo" IS NULL)
    )
);

-- CreateTable
CREATE TABLE "evaluaciones_cobertura" (
    "id" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "negocioId" TEXT NOT NULL,
    "modo" TEXT NOT NULL,
    "metodo" TEXT NOT NULL,
    "resultado" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "lectura" TEXT NOT NULL,
    "precisionMetros" INTEGER,
    "distanciaBordeMetros" INTEGER,
    "negocioConfigurado" BOOLEAN NOT NULL,
    "pedidoId" TEXT,
    "grupoIntento" TEXT,

    CONSTRAINT "evaluaciones_cobertura_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "evaluaciones_cobertura_modo_check" CHECK ("modo" IN ('OBSERVE', 'ENFORCE')),
    CONSTRAINT "evaluaciones_cobertura_metodo_check" CHECK ("metodo" IN ('retiro', 'domicilio')),
    CONSTRAINT "evaluaciones_cobertura_resultado_check" CHECK (
        "resultado" IN ('permitido', 'habria_rechazado', 'rechazado', 'rechazado_historico', 'replay')
    ),
    CONSTRAINT "evaluaciones_cobertura_motivo_check" CHECK ("motivo" IN (
        'ok', 'en_plazo', 'negocio_sin_adaptar', 'cobertura_invalida', 'cliente_fuera', 'destino_fuera_cobertura',
        'destino_fuera_zona', 'replay', 'gps_denegado', 'gps_timeout', 'gps_no_disponible', 'gps_no_soportado',
        'gps_ausente', 'gps_invalida', 'gps_vencida', 'gps_imprecisa'
    )),
    CONSTRAINT "evaluaciones_cobertura_lectura_check" CHECK ("lectura" IN (
        'valida', 'denegado', 'timeout', 'no_disponible', 'no_soportado', 'ausente', 'invalida', 'vencida', 'imprecisa'
    )),
    -- Un pedido efectivo sólo existe en intentos permitidos, "habría rechazado" (OBSERVE) o replay.
    CONSTRAINT "evaluaciones_cobertura_pedido_check" CHECK (
        "pedidoId" IS NULL OR "resultado" IN ('permitido', 'habria_rechazado', 'replay')
    ),
    CONSTRAINT "evaluaciones_cobertura_redondeo_check" CHECK (
        ("precisionMetros" IS NULL OR "precisionMetros" >= 0)
        AND ("distanciaBordeMetros" IS NULL OR "distanciaBordeMetros" >= 0)
        AND ("grupoIntento" IS NULL OR length("grupoIntento") = 16)
    )
);

-- CreateIndex
CREATE INDEX "cambios_ubicacion_negocio_negocioId_fecha_idx" ON "cambios_ubicacion_negocio"("negocioId", "fecha");
CREATE INDEX "evaluaciones_cobertura_fecha_idx" ON "evaluaciones_cobertura"("fecha");
CREATE INDEX "evaluaciones_cobertura_negocioId_fecha_idx" ON "evaluaciones_cobertura"("negocioId", "fecha");

-- AddForeignKey
ALTER TABLE "cambios_ubicacion_negocio" ADD CONSTRAINT "cambios_ubicacion_negocio_negocioId_fkey"
    FOREIGN KEY ("negocioId") REFERENCES "negocios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
