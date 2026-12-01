-- T7-F4 — Catálogo de empleados: permiso «Cargar stock inicial», idempotencia de altas y cargas iniciales
-- (operador, 2026-12-01). Diseño: codex-reports/T7_F4_CATALOGO_EMPLEADOS_DISENO.md, sección 6.
-- ADITIVA: una columna nueva con DEFAULT false (ningún empleado existente recibe el permiso) y dos tablas nuevas y
-- vacías. Sin DROP, sin backfill, sin cambios en existencias ni movimientos anteriores, sin movimientos ficticios.

-- AlterTable
ALTER TABLE "empleados" ADD COLUMN "catalogoStockInicial" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "altas_catalogo_empleado" (
    "id" TEXT NOT NULL,
    "negocioId" TEXT NOT NULL,
    "empleadoId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "operacion" TEXT NOT NULL,
    "huella" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "resultado" TEXT NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "altas_catalogo_empleado_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "altas_catalogo_empleado_operacion_check" CHECK ("operacion" IN ('ALTA_PRODUCTO', 'ALTA_VARIANTES')),
    CONSTRAINT "altas_catalogo_empleado_clave_check" CHECK (length("idempotencyKey") BETWEEN 8 AND 128 AND length("huella") = 64)
);

-- CreateTable
CREATE TABLE "cargas_stock_inicial" (
    "id" TEXT NOT NULL,
    "negocioId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "productoVarianteId" TEXT,
    "clave" TEXT NOT NULL,
    "empleadoId" TEXT NOT NULL,
    "altaId" TEXT NOT NULL,
    "cantidad" DOUBLE PRECISION NOT NULL,
    "stockMinimo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "movimientoInventarioId" TEXT,
    "origen" TEXT NOT NULL,
    "terminalOperativaId" TEXT,
    "identificacionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cargas_stock_inicial_pkey" PRIMARY KEY ("id"),
    -- Cantidades válidas (nunca negativas ni infinitas).
    CONSTRAINT "cargas_stock_inicial_cantidades_check" CHECK ("cantidad" >= 0 AND "cantidad" < 1000000000 AND "stockMinimo" >= 0 AND "stockMinimo" < 1000000000),
    -- La clave nunca es NULL y siempre corresponde al producto o a la variante: con UNIQUE(negocioId, clave) un
    -- producto sin variantes tampoco puede tener dos cargas (un UNIQUE sobre productoVarianteId NULL no lo impediría).
    CONSTRAINT "cargas_stock_inicial_clave_check" CHECK (
        ("productoVarianteId" IS NULL AND "clave" = "productoId")
        OR ("productoVarianteId" IS NOT NULL AND "clave" = "productoId" || ':' || "productoVarianteId")
    ),
    CONSTRAINT "cargas_stock_inicial_origen_check" CHECK (
        ("origen" = 'PERSONAL' AND "terminalOperativaId" IS NULL AND "identificacionId" IS NULL)
        OR ("origen" = 'TERMINAL' AND "terminalOperativaId" IS NOT NULL AND "identificacionId" IS NOT NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "altas_catalogo_empleado_negocioId_idempotencyKey_key" ON "altas_catalogo_empleado"("negocioId", "idempotencyKey");
CREATE INDEX "altas_catalogo_empleado_productoId_idx" ON "altas_catalogo_empleado"("productoId");
CREATE UNIQUE INDEX "cargas_stock_inicial_movimientoInventarioId_key" ON "cargas_stock_inicial"("movimientoInventarioId");
CREATE UNIQUE INDEX "cargas_stock_inicial_negocioId_clave_key" ON "cargas_stock_inicial"("negocioId", "clave");
CREATE INDEX "cargas_stock_inicial_productoId_idx" ON "cargas_stock_inicial"("productoId");
CREATE INDEX "cargas_stock_inicial_productoVarianteId_idx" ON "cargas_stock_inicial"("productoVarianteId");
CREATE INDEX "cargas_stock_inicial_altaId_idx" ON "cargas_stock_inicial"("altaId");

-- AddForeignKey
-- Evidencia histórica: productoId, productoVarianteId y empleadoId NO tienen FK, para que la baja (lógica) o la
-- eliminación física de un producto, una variante o un empleado nunca borre el registro de la carga inicial ni la
-- huella de idempotencia. Las filas sólo las inserta el servidor en la MISMA transacción que crea el producto/variante,
-- así que la referencia es válida al insertarse. Sólo la baja del negocio completo (superadmin) las elimina en cascada.
ALTER TABLE "altas_catalogo_empleado" ADD CONSTRAINT "altas_catalogo_empleado_negocioId_fkey" FOREIGN KEY ("negocioId") REFERENCES "negocios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cargas_stock_inicial" ADD CONSTRAINT "cargas_stock_inicial_negocioId_fkey" FOREIGN KEY ("negocioId") REFERENCES "negocios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Una carga pertenece a su alta (ambas son evidencia): no se puede borrar un alta con cargas. NO ACTION (verificado al
-- final de la sentencia) permite que la baja del negocio elimine ambas en la misma cascada.
ALTER TABLE "cargas_stock_inicial" ADD CONSTRAINT "cargas_stock_inicial_altaId_fkey" FOREIGN KEY ("altaId") REFERENCES "altas_catalogo_empleado"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "cargas_stock_inicial" ADD CONSTRAINT "cargas_stock_inicial_movimientoInventarioId_fkey" FOREIGN KEY ("movimientoInventarioId") REFERENCES "movimientos_inventario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
