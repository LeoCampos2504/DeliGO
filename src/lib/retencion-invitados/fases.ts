// ============================================
// T7-F19-C7 — Fases A, B y C sobre UN pedido invitado
// ============================================
// Diseño: codex-reports/T7_F19_C7_DISENO_TECNICO.md §2.5, §5 y §6.2. Es el único lugar que escribe las fases: lo usan el ejecutor y la
// recuperación de una base. Siempre dentro de una transacción que ya bloqueó el pedido. La base (M85) vuelve a comprobar todo antes de
// aceptar la marca: orden, plazo, retenciones, adjuntos y que no falte ni sobre nada.
//   A. Cierra el acceso.  B. Retira los datos personales directos.  C. Retira los vínculos técnicos entre pedidos de un navegador.
// Nunca toca importes, ítems, stock, caja, pagos, tarifas, fechas ni estados, y no cierra pedidos abiertos.
import { randomUUID } from "crypto"
import { Prisma } from "@prisma/client"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "@/lib/chat-attachment-deletion"
import { NEUTRAL_NOTIFICATION_COPY } from "@/lib/notification-account-deletion"

export type Tx = Prisma.TransactionClient
export const FASES = ["fase_a", "fase_b", "fase_c"] as const
export type Fase = (typeof FASES)[number]

/**
 * Bloquea el pedido y su vínculo invitado, en el orden global (candado de C7 → pedido → pedido invitado). No espera a nadie: si otra
 * operación los tiene, «ocupado». El candado compartido garantiza que, mientras dure la transacción, el modo no cambia.
 */
export async function bloquearPedidoInvitado(tx: Tx, pedidoId: string): Promise<"bloqueado" | "ocupado"> {
  await tx.$executeRaw(Prisma.sql`SELECT "fn_c7_candado"(false)`)
  const pedido = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT 1 FROM "pedidos" WHERE "id" = ${pedidoId} FOR UPDATE SKIP LOCKED`)
  if (pedido.length === 0) return "ocupado"
  const invitado = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = ${pedidoId} FOR UPDATE SKIP LOCKED`)
  return invitado.length === 0 ? "ocupado" : "bloqueado"
}

/** `enmascararNegocio`: qué hacer con los mensajes del negocio y de PyR. Al recuperar es la política de la decisión original. */
export async function aplicarFase(tx: Tx, pedidoId: string, fase: Fase, p: { enmascararNegocio: boolean }): Promise<void> {
  if (fase === "fase_a") return cerrarAcceso(tx, pedidoId)
  if (fase === "fase_b") return retirarDatos(tx, pedidoId, p.enmascararNegocio)
  return retirarVinculos(tx, pedidoId)
}

async function cerrarAcceso(tx: Tx, pedidoId: string) {
  await tx.$executeRaw(Prisma.sql`
    UPDATE "accesos_pedido_invitado" SET "revocadoEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'retencion'
    WHERE "pedidoId" = ${pedidoId} AND "revocadoEn" IS NULL`)
  await tx.$executeRaw(Prisma.sql`
    DELETE FROM "reservas_canje_invitado" WHERE "claveId" IN (SELECT "id" FROM "claves_recuperacion_invitado" WHERE "pedidoId" = ${pedidoId})`)
  await tx.$executeRaw(Prisma.sql`
    UPDATE "claves_recuperacion_invitado" SET "estado" = 'REVOCADA', "revocadaEn" = "fn_c3_ahora_utc"(), "motivoRevocacion" = 'retencion'
    WHERE "pedidoId" = ${pedidoId} AND "estado" = 'ACTIVA'`)
  await tx.$executeRaw(Prisma.sql`UPDATE "pedidos_invitado" SET "accesoCerradoEn" = "fn_c3_ahora_utc"() WHERE "pedidoId" = ${pedidoId}`)
}

async function retirarDatos(tx: Tx, pedidoId: string, enmascararNegocio: boolean) {
  // Una cuenta ya borrada conserva su propia constante: no se pierde que existió.
  await tx.$executeRaw(Prisma.sql`
    UPDATE "pedidos" SET "clienteNombre" = CASE WHEN "clienteNombre" = 'Usuario eliminado' THEN "clienteNombre" ELSE 'Invitado' END, "clienteTelefono" = '',
      "direccion" = NULL, "referencia" = NULL, "lat" = NULL, "lng" = NULL, "notas" = NULL, "idempotencyFingerprint" = NULL, "canceladoMotivo" = NULL,
      "chatRevision" = "chatRevision" + 1
    WHERE "id" = ${pedidoId}`)
  await tx.$executeRaw(Prisma.sql`UPDATE "pedido_eventos" SET "nota" = '' WHERE "pedidoId" = ${pedidoId} AND "nota" <> ''`)
  // Sólo la nota copiada en la auditoría; quién, cuándo y los estados quedan.
  await tx.$executeRaw(Prisma.sql`
    UPDATE "audit_logs" SET "detalle" = jsonb_set("detalle"::jsonb, '{nota}', '""')::text
    WHERE "recurso" = 'pedido' AND "recursoId" = ${pedidoId} AND "detalle" ~ '"nota"\\s*:'`)
  // Los avisos a la cuenta vinculada son de la propia persona.
  await tx.$executeRaw(Prisma.sql`
    UPDATE "notificaciones" n SET "titulo" = x.titulo, "cuerpo" = x.cuerpo
    FROM (VALUES ${Prisma.join(Object.entries(NEUTRAL_NOTIFICATION_COPY).map(([tipo, c]) => Prisma.sql`(${tipo}, ${c.titulo}, ${c.cuerpo})`))}) AS x(tipo, titulo, cuerpo)
    WHERE n."pedidoId" = ${pedidoId} AND n."userType" <> 'cliente' AND n."tipo" = x.tipo`)
  await tx.$executeRaw(Prisma.sql`
    UPDATE "evaluaciones_cobertura" SET "precisionMetros" = NULL, "distanciaBordeMetros" = NULL, "grupoIntento" = NULL WHERE "pedidoId" = ${pedidoId}`)
  await tx.$executeRaw(Prisma.sql`
    DELETE FROM "intentos_compra_invitado" i USING "pedidos" p
    WHERE p."id" = ${pedidoId} AND i."negocioId" = p."negocioId" AND i."idempotencyKey"::text = p."idempotencyKey"`)
  // Los mensajes escritos con la cuenta vinculada siguen la política de cuenta.
  await tx.$executeRaw(Prisma.sql`
    UPDATE "chat_mensajes" SET "texto" = ${DELETED_CLIENT_CHAT_MESSAGE_TEXT}, "archivoNombre" = NULL,
      "enmascaradoEn" = COALESCE("enmascaradoEn", "fn_c3_ahora_utc"()), "claveIdempotencia" = NULL, "huellaIdempotencia" = NULL
    WHERE "pedidoId" = ${pedidoId} AND ("autorInvitado" OR (${enmascararNegocio}::boolean AND "remitente" <> 'cliente'))`)
  await tx.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "nombrePresentacion" = NULL, "huella" = CASE WHEN "huella" IS NOT NULL THEN repeat('0', 64) END,
      "sha256" = CASE WHEN "sha256" IS NOT NULL THEN repeat('0', 64) END
    WHERE "pedidoId" = ${pedidoId} AND "estado" IN ('eliminado', 'rechazado')`)
  await tx.$executeRaw(Prisma.sql`UPDATE "pedidos_invitado" SET "sanitizadoEn" = "fn_c3_ahora_utc"() WHERE "pedidoId" = ${pedidoId}`)
}

async function retirarVinculos(tx: Tx, pedidoId: string) {
  const filas = await tx.$queryRaw<Array<{ sesionId: string; origen: boolean }>>(Prisma.sql`
    SELECT "sesionId", bool_or("origen") AS "origen" FROM (
      SELECT "sesionOrigenId" AS "sesionId", true AS "origen" FROM "pedidos_invitado" WHERE "pedidoId" = ${pedidoId}
      UNION ALL SELECT "sesionId", false FROM "accesos_pedido_invitado" WHERE "pedidoId" = ${pedidoId}
      UNION ALL SELECT x, false FROM "claves_recuperacion_invitado", unnest(ARRAY["emitidaPorSesionId", "consumidaPorSesionId"]) AS x WHERE "pedidoId" = ${pedidoId}
      UNION ALL SELECT "autorRef", false FROM "chat_mensajes" WHERE "pedidoId" = ${pedidoId} AND "autorTipo" = 'invitado'
      UNION ALL SELECT "autorRef", false FROM "adjuntos_chat" WHERE "pedidoId" = ${pedidoId} AND "autorTipo" = 'invitado'
      UNION ALL SELECT "actorRef", false FROM "operaciones_adjunto_chat" WHERE "pedidoId" = ${pedidoId} AND "actorTipo" = 'invitado'
      UNION ALL SELECT "detalle"::jsonb ->> 'sesionInvitadaId', false FROM "audit_logs"
        WHERE "recurso" = 'pedido' AND "recursoId" = ${pedidoId} AND "detalle" LIKE '%"sesionInvitadaId"%'
    ) s WHERE "sesionId" IS NOT NULL AND "sesionId" NOT LIKE 'anon-%' GROUP BY 1 ORDER BY 1`)
  const sesiones = filas.map((f) => f.sesionId)
  // Dos pedidos de la misma sesión a la vez: el segundo espera acá, y ve lo que hizo el primero. Así uno solo es «el último».
  await tx.$queryRaw(Prisma.sql`SELECT 1 FROM "sesiones_invitado" WHERE "id" = ANY(${sesiones}::text[]) ORDER BY "id" FOR UPDATE`)

  const claves = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "claves_recuperacion_invitado" WHERE "pedidoId" = ${pedidoId}`)
  await tx.$executeRaw(Prisma.sql`DELETE FROM "accesos_pedido_invitado" WHERE "pedidoId" = ${pedidoId}`)
  await tx.$executeRaw(Prisma.sql`DELETE FROM "claves_recuperacion_invitado" WHERE "pedidoId" = ${pedidoId}`)
  await tx.$executeRaw(Prisma.sql`DELETE FROM "presupuesto_canje_invitado" WHERE "clave" = ANY(${[pedidoId, ...claves.map((c) => c.id)]}::text[])`)

  // Un valor propio de este pedido por cada sesión: se sigue viendo que fueron distintas, pero no de cuál era cada una.
  const origen = `anon-${randomUUID()}`
  for (const f of filas) {
    const seudonimo = f.origen ? origen : `anon-${randomUUID()}`
    await tx.$executeRaw(Prisma.sql`UPDATE "chat_mensajes" SET "autorRef" = ${seudonimo} WHERE "pedidoId" = ${pedidoId} AND "autorTipo" = 'invitado' AND "autorRef" = ${f.sesionId}`)
    await tx.$executeRaw(Prisma.sql`UPDATE "adjuntos_chat" SET "autorRef" = ${seudonimo} WHERE "pedidoId" = ${pedidoId} AND "autorTipo" = 'invitado' AND "autorRef" = ${f.sesionId}`)
    await tx.$executeRaw(Prisma.sql`UPDATE "operaciones_adjunto_chat" SET "actorRef" = ${seudonimo} WHERE "pedidoId" = ${pedidoId} AND "actorTipo" = 'invitado' AND "actorRef" = ${f.sesionId}`)
    await tx.$executeRaw(Prisma.sql`
      UPDATE "audit_logs" SET "detalle" = jsonb_set("detalle"::jsonb, '{sesionInvitadaId}', to_jsonb(${seudonimo}::text))::text
      WHERE "recurso" = 'pedido' AND "recursoId" = ${pedidoId} AND "detalle" LIKE '%"sesionInvitadaId"%' AND "detalle"::jsonb ->> 'sesionInvitadaId' = ${f.sesionId}`)
  }
  await tx.$executeRaw(Prisma.sql`
    UPDATE "pedidos_invitado" SET "desvinculadoEn" = "fn_c3_ahora_utc"(), "sesionOrigenId" = ${origen} WHERE "pedidoId" = ${pedidoId}`)

  // Con el último pedido de una sesión se va lo que quede de ella. Si tiene una compra en curso, sigue viva: la borra su propio vencimiento.
  const terminadas = Prisma.sql`
    SELECT s FROM unnest(${sesiones}::text[]) AS s
    WHERE NOT EXISTS (SELECT 1 FROM "pedidos_invitado" WHERE "sesionOrigenId" = s) AND NOT EXISTS (SELECT 1 FROM "accesos_pedido_invitado" WHERE "sesionId" = s)
      AND NOT EXISTS (SELECT 1 FROM "claves_recuperacion_invitado" WHERE "emitidaPorSesionId" = s OR "consumidaPorSesionId" = s)
      AND NOT EXISTS (SELECT 1 FROM "reservas_canje_invitado" WHERE "sesionId" = s) AND NOT EXISTS (SELECT 1 FROM "intentos_compra_invitado" WHERE "sesionId" = s)`
  await tx.$executeRaw(Prisma.sql`DELETE FROM "presupuesto_canje_invitado" WHERE "clave" IN (${terminadas})`)
  await tx.$executeRaw(Prisma.sql`
    DELETE FROM "limites_actor" WHERE "actorTipo" = 'invitado' AND "actorRef" IN (
      SELECT "actorRef" FROM "limites_actor" WHERE "actorTipo" = 'invitado' AND "actorRef" IN (${terminadas}) FOR UPDATE SKIP LOCKED)`)
  await tx.$executeRaw(Prisma.sql`DELETE FROM "sesiones_invitado" WHERE "id" IN (${terminadas})`)
}
