-- T7-F19-C2 (M79): estado del pedido que la sesión invitada ya revisó. Aditiva, nula, sin CHECK,
-- índice ni backfill: NULL equivale a "recibido". El código anterior funciona sobre este esquema.
ALTER TABLE "accesos_pedido_invitado" ADD COLUMN "estadoRevisado" TEXT;
