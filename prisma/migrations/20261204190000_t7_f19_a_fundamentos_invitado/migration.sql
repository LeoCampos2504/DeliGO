BEGIN;

ALTER TABLE "config_plataforma" ADD COLUMN "pedidosInvitadosHabilitados" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "sesiones_invitado" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraSinPedidosEn" TIMESTAMP(3) NOT NULL,
    "revocadaEn" TIMESTAMP(3),
    CONSTRAINT "sesiones_invitado_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sesiones_invitado_tokenHash_key" ON "sesiones_invitado"("tokenHash");

CREATE TABLE "pedidos_invitado" (
    "pedidoId" TEXT NOT NULL,
    "sesionOrigenId" TEXT NOT NULL,
    CONSTRAINT "pedidos_invitado_pkey" PRIMARY KEY ("pedidoId"),
    CONSTRAINT "pedidos_invitado_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "accesos_pedido_invitado" (
    "pedidoId" TEXT NOT NULL,
    "sesionId" TEXT NOT NULL,
    "concedidoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revocadoEn" TIMESTAMP(3),
    CONSTRAINT "accesos_pedido_invitado_pkey" PRIMARY KEY ("pedidoId", "sesionId"),
    CONSTRAINT "accesos_pedido_invitado_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos_invitado"("pedidoId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "accesos_pedido_invitado_sesionId_fkey" FOREIGN KEY ("sesionId") REFERENCES "sesiones_invitado"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "accesos_pedido_invitado_sesionId_revocadoEn_idx" ON "accesos_pedido_invitado"("sesionId", "revocadoEn");
-- Una recuperación posterior revoca el permiso anterior antes de conceder el siguiente.
CREATE UNIQUE INDEX "accesos_pedido_invitado_un_activo" ON "accesos_pedido_invitado"("pedidoId") WHERE "revocadoEn" IS NULL;

COMMIT;
