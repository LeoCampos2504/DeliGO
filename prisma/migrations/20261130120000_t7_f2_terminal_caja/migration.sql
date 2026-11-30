-- T7-F2 — Terminal de Caja: PIN personal e identificación del responsable (operador, 2026-11-30).
-- Diseño: codex-reports/T7_F2_TERMINAL_CAJA_DISENO.md.
-- ADITIVA: dos tablas nuevas y vacías. Sin columnas nuevas en tablas existentes, sin backfill, sin DROP,
-- sin cambios en datos existentes. NO se genera ningún PIN para empleados existentes y no se otorga ningún
-- permiso: cada empleado obtiene su PIN desde su propia cuenta operativa.
-- El PIN nunca se guarda en texto plano: "pinHash" (PBKDF2, para verificar) y "pinCifrado" (AES-256-GCM con
-- una clave que vive fuera del repositorio y de la base, para que su titular lo vuelva a ver). Al regenerar o
-- revocar, ambos se borran.

-- CreateTable
CREATE TABLE "pines_caja_empleado" (
    "id" TEXT NOT NULL,
    "negocioId" TEXT NOT NULL,
    "empleadoId" TEXT NOT NULL,
    "cuentaOperativaId" TEXT NOT NULL,
    "pinHash" TEXT,
    "pinCifrado" TEXT,
    "claveVersion" INTEGER NOT NULL,
    "generadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revocadoEn" TIMESTAMP(3),
    "motivoRevocacion" TEXT,

    CONSTRAINT "pines_caja_empleado_pkey" PRIMARY KEY ("id"),
    -- Un PIN vigente siempre tiene hash y cifrado; uno revocado no conserva ninguno de los dos.
    CONSTRAINT "pines_caja_empleado_secretos_check" CHECK (
        ("revocadoEn" IS NULL AND "pinHash" IS NOT NULL AND "pinCifrado" IS NOT NULL)
        OR ("revocadoEn" IS NOT NULL AND "pinHash" IS NULL AND "pinCifrado" IS NULL)
    )
);

-- CreateTable
CREATE TABLE "identificaciones_caja_terminal" (
    "id" TEXT NOT NULL,
    "negocioId" TEXT NOT NULL,
    "terminalOperativaId" TEXT NOT NULL,
    "sesionTerminalId" TEXT,
    "empleadoId" TEXT NOT NULL,
    "pinCajaId" TEXT NOT NULL,
    "iniciadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimaActividadEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmacionContexto" TEXT,
    "confirmacionVigenteHasta" TIMESTAMP(3),
    "finalizadaEn" TIMESTAMP(3),
    "motivoFin" TEXT,

    CONSTRAINT "identificaciones_caja_terminal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "identificaciones_caja_terminal_fin_check" CHECK (("finalizadaEn" IS NULL) = ("motivoFin" IS NULL))
);

-- CreateIndex
CREATE INDEX "pines_caja_empleado_empleadoId_revocadoEn_idx" ON "pines_caja_empleado"("empleadoId", "revocadoEn");
CREATE INDEX "pines_caja_empleado_negocioId_idx" ON "pines_caja_empleado"("negocioId");
-- Un solo PIN vigente por empleado.
CREATE UNIQUE INDEX "pines_caja_empleado_vigente_key" ON "pines_caja_empleado"("empleadoId") WHERE "revocadoEn" IS NULL;

CREATE INDEX "identificaciones_caja_terminal_terminalOperativaId_iniciada_idx" ON "identificaciones_caja_terminal"("terminalOperativaId", "iniciadaEn");
CREATE INDEX "identificaciones_caja_terminal_empleadoId_finalizadaEn_idx" ON "identificaciones_caja_terminal"("empleadoId", "finalizadaEn");
CREATE INDEX "identificaciones_caja_terminal_negocioId_iniciadaEn_idx" ON "identificaciones_caja_terminal"("negocioId", "iniciadaEn");
CREATE INDEX "identificaciones_caja_terminal_pinCajaId_idx" ON "identificaciones_caja_terminal"("pinCajaId");
-- Una sola identificación activa por sesión de terminal.
CREATE UNIQUE INDEX "identificaciones_caja_terminal_activa_sesion_key" ON "identificaciones_caja_terminal"("sesionTerminalId") WHERE "finalizadaEn" IS NULL;

-- AddForeignKey
ALTER TABLE "pines_caja_empleado" ADD CONSTRAINT "pines_caja_empleado_negocioId_fkey" FOREIGN KEY ("negocioId") REFERENCES "negocios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pines_caja_empleado" ADD CONSTRAINT "pines_caja_empleado_empleadoId_fkey" FOREIGN KEY ("empleadoId") REFERENCES "empleados"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "pines_caja_empleado" ADD CONSTRAINT "pines_caja_empleado_cuentaOperativaId_fkey" FOREIGN KEY ("cuentaOperativaId") REFERENCES "cuentas_operativas"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "identificaciones_caja_terminal" ADD CONSTRAINT "identificaciones_caja_terminal_negocioId_fkey" FOREIGN KEY ("negocioId") REFERENCES "negocios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "identificaciones_caja_terminal" ADD CONSTRAINT "identificaciones_caja_terminal_terminalOperativaId_fkey" FOREIGN KEY ("terminalOperativaId") REFERENCES "terminales_salon"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "identificaciones_caja_terminal" ADD CONSTRAINT "identificaciones_caja_terminal_sesionTerminalId_fkey" FOREIGN KEY ("sesionTerminalId") REFERENCES "sesiones_terminal_salon"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "identificaciones_caja_terminal" ADD CONSTRAINT "identificaciones_caja_terminal_empleadoId_fkey" FOREIGN KEY ("empleadoId") REFERENCES "empleados"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "identificaciones_caja_terminal" ADD CONSTRAINT "identificaciones_caja_terminal_pinCajaId_fkey" FOREIGN KEY ("pinCajaId") REFERENCES "pines_caja_empleado"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
