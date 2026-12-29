import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  DELETED_CLIENT_CHAT_MESSAGE_TEXT,
  processPendingChatAttachmentDeletions,
  queueChatAttachmentDeletionJobs,
  resolveChatAttachmentDeletionTargets,
} from "@/lib/chat-attachment-deletion"
import { descartarEn, encolarBorradoEn } from "@/lib/adjuntos-chat/autoridad"
import { decidirDestinoEvidencia } from "@/lib/adjuntos-chat/destino"
import { ahoraTx, bloquearPedidos, cargarRetenciones } from "@/lib/adjuntos-chat/evidencia"
import {
  NEUTRAL_NOTIFICATION_COPY,
  NOTIFICATION_TYPES_WITH_CLIENT_PII,
} from "@/lib/notification-account-deletion"

export const ANONYMIZED_REVIEW_CLIENT_NAME = "Usuario eliminado"
export const CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS = 3

// Único criterio de terminalidad: el estado del Pedido, sin importar
// metodoEntrega. Se comprueba pertenencia al conjunto TERMINAL (no al de
// "activos") para que cualquier estado futuro/desconocido bloquee por
// defecto la eliminación en lugar de dejarla pasar en silencio.
export const CLIENT_ACCOUNT_DELETION_TERMINAL_STATES = ["entregado", "cancelado"] as const

export function isPedidoTerminalForClientAccountDeletion(estado: string): boolean {
  return (CLIENT_ACCOUNT_DELETION_TERMINAL_STATES as readonly string[]).includes(estado)
}

export class ClientAccountDeletionConflictError extends Error {}
export class ClientHasActiveOrdersError extends Error {}
/**
 * T7-F19-C6 etapa 2 (H-C6-06): entre la primera lectura de los pedidos de la cuenta y el bloqueo de la fila Cliente
 * se confirmó un pedido nuevo de esa cuenta. El intento se descarta sin escribir nada y se repite: el siguiente lo
 * bloquea en orden junto con los demás.
 */
export class ClientAccountDeletionNewOrderError extends Error {}

export function isClientAccountDeletionSerializationConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2034"
  )
}

export function isClientAccountAlreadyDeletedError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2025"
  )
}

export async function retryClientAccountDeletion<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS; attempt++) {
    try {
      return await operation()
    } catch (error) {
      const reintentable = isClientAccountDeletionSerializationConflict(error) || error instanceof ClientAccountDeletionNewOrderError
      if (reintentable && attempt < CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS - 1) {
        continue
      }
      if (reintentable) {
        throw new ClientAccountDeletionConflictError()
      }
      throw error
    }
  }

  throw new ClientAccountDeletionConflictError()
}

/**
 * Pedidos ajenos a la titularidad de la cuenta que el borrado igual toca: los de un mensaje con `clienteId` de la
 * cuenta o de una subida suya en curso, aunque el pedido figure con otro titular o sin titular (inconsistencia
 * histórica), y los de un mensaje asociado a la cuenta por la vinculación de un pedido invitado (`borradoConClienteId`,
 * C6 §5; el pedido vinculado ya es de la cuenta, se incluye por defensa). Se bloquean junto con los propios para que ningún mensaje se escriba sin el bloqueo de su pedido y para
 * que la regla de retención vea las retenciones de esos pedidos.
 */
async function pedidosAsociadosALaCuenta(tx: Prisma.TransactionClient, clienteId: string): Promise<string[]> {
  const filas = await tx.$queryRaw<Array<{ pedidoId: string }>>(Prisma.sql`
    SELECT "pedidoId" FROM "chat_mensajes" WHERE "clienteId" = ${clienteId} OR "borradoConClienteId" = ${clienteId}
    UNION
    SELECT "pedidoId" FROM "adjuntos_chat"
    WHERE "autorTipo" = 'cliente' AND "autorRef" = ${clienteId} AND "estado" IN ('admitido', 'pendiente')`)
  return filas.map((f) => f.pedidoId)
}

// --- Pasos del borrado que también usa la recuperación de una base cuando la cuenta ya no existe (T7-F19-C7) ---------------

/** PII estructurada de los pedidos alcanzados. No toca ítems, importes, estado, fechas ni negocio. */
async function sanearPedidosDeCuenta(tx: Prisma.TransactionClient, where: Prisma.PedidoWhereInput) {
  await tx.pedido.updateMany({
    where,
    data: {
      clienteId: null,
      clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME,
      clienteTelefono: "",
      direccion: null,
      referencia: null,
      lat: null,
      lng: null,
      notas: null,
    },
  })
}

interface SeleccionDeMensajes { idsABorrar: string[]; retenidos: Set<string>; ahora: Date }

/**
 * Separa los mensajes alcanzados en retenidos y a borrar, y encola el borrado físico de los segundos. `condicion` decide de
 * quién son (alias `m`); sólo se miran mensajes con remitente «cliente».
 */
async function encolarBorradoDeMensajes(
  tx: Prisma.TransactionClient,
  condicion: Prisma.Sql,
  pedidosConRetencion: string[],
): Promise<SeleccionDeMensajes> {
  const mensajesDelCliente = await tx.$queryRaw<
    Array<{ id: string; pedidoId: string; adjuntoId: string | null; adjuntoEstado: string | null }>
  >(Prisma.sql`
    SELECT m."id", m."pedidoId", a."id" AS "adjuntoId", a."estado" AS "adjuntoEstado"
    FROM "chat_mensajes" m LEFT JOIN "adjuntos_chat" a ON a."mensajeId" = m."id" OR a."mensajeOrigenId" = m."id"
    WHERE ${condicion}
      AND m."remitente" = 'cliente'
    ORDER BY m."id"`)
  const ahora = await ahoraTx(tx)
  const retencionesPorPedido = await cargarRetenciones(tx, pedidosConRetencion)
  const retenidos = new Set(
    mensajesDelCliente
      .filter(
        (m) =>
          decidirDestinoEvidencia({
            elemento: { clase: "mensaje_retenido", adjuntoIds: m.adjuntoId ? [m.adjuntoId] : [], mensajeIds: [m.id] },
            pedido: { entregadoFecha: null, canceladoFecha: null },
            retenciones: retencionesPorPedido.get(m.pedidoId) ?? [],
            motivo: "cuenta",
            ahora,
          }).destino === "conservar",
      )
      .map((m) => m.id),
  )
  const idsABorrar = mensajesDelCliente.filter((m) => !retenidos.has(m.id)).map((m) => m.id)

  const mensajesConAdjuntoDelCliente = await tx.chatMensaje.findMany({
    where: {
      id: { in: idsABorrar },
      OR: [{ imagenUrl: { not: null } }, { archivoUrl: { not: null } }],
    },
    select: { pedidoId: true, imagenUrl: true, archivoUrl: true },
  })
  const attachmentTargets = mensajesConAdjuntoDelCliente.flatMap(resolveChatAttachmentDeletionTargets)
  await queueChatAttachmentDeletionJobs(tx, attachmentTargets)

  for (const m of mensajesDelCliente) {
    if (retenidos.has(m.id) || !m.adjuntoId || m.adjuntoEstado !== "vinculado") continue
    await tx.$executeRaw(Prisma.sql`UPDATE "adjuntos_chat" SET "estado" = 'eliminando' WHERE "id" = ${m.adjuntoId} AND "estado" = 'vinculado'`)
    await encolarBorradoEn(tx, m.adjuntoId)
  }
  return { idsABorrar, retenidos, ahora }
}

/** Retira el contenido no retenido, enmascara todo lo seleccionado e invalida la revisión de los pedidos que cambiaron. */
async function enmascararMensajesDeCuenta(
  tx: Prisma.TransactionClient,
  { idsABorrar, retenidos, ahora }: SeleccionDeMensajes,
  propios: Prisma.ChatMensajeWhereInput[],
) {
  const sanitizedClientMessages = await tx.chatMensaje.updateManyAndReturn({
    where: { id: { in: idsABorrar }, remitente: "cliente", OR: propios },
    data: {
      clienteId: null,
      texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT,
      imagenUrl: null,
      archivoUrl: null,
      archivoNombre: null,
      archivoTipo: null,
      // T7-F19-C3-C (M82, §5.2): marca explícita; enmascara también un mensaje con autoría invitada vinculado.
      enmascaradoEn: ahora,
    },
    select: { pedidoId: true },
  })
  // Retenidos: sólo el enmascarado (la autoría deja de apuntar al Cliente); texto y adjunto se conservan.
  const maskedRetainedMessages = await tx.chatMensaje.updateManyAndReturn({
    where: { id: { in: [...retenidos] }, remitente: "cliente", OR: propios },
    data: { clienteId: null, enmascaradoEn: ahora },
    select: { pedidoId: true },
  })

  // Invalida chatRevision de cada pedido cuyo historial visible cambió por
  // el saneamiento de arriba — nunca de más (no se bumpea un pedido sin
  // filas realmente saneadas), nunca de menos (con los pedidos y la fila
  // Cliente bloqueados, ningún mensaje del Cliente puede escapar de este conjunto).
  // Orden determinístico (ascendente) para reducir el riesgo de deadlock
  // por lock-order inverso frente a otras transactions que también
  // bumpeen múltiples pedidos.
  const affectedPedidoIds = [...new Set([...sanitizedClientMessages, ...maskedRetainedMessages].map((m) => m.pedidoId))].sort()
  for (const affectedPedidoId of affectedPedidoIds) {
    await tx.pedido.update({
      where: { id: affectedPedidoId },
      data: { chatRevision: { increment: 1 } },
    })
  }
}

/** Copy neutral en los avisos de terceros que pueden embeber datos de la cuenta. */
async function neutralizarAvisosDeCuenta(tx: Prisma.TransactionClient, pedidoIds: string[], clienteId: string) {
  for (const tipo of NOTIFICATION_TYPES_WITH_CLIENT_PII) {
    const copy = NEUTRAL_NOTIFICATION_COPY[tipo]
    await tx.notificacion.updateMany({
      where: {
        tipo,
        OR: [
          { pedidoId: { in: pedidoIds } },
          { sourceClienteId: clienteId },
        ],
      },
      data: {
        titulo: copy.titulo,
        cuerpo: copy.cuerpo,
        sourceClienteId: null,
      },
    })
  }
}

/**
 * T7-F19-C7 (H3): efectos del borrado sobre pedidos invitados que la cuenta había vinculado, cuando la cuenta NO existe en la
 * base. Pasa al recuperar un respaldo anterior a su creación: no hay fila Cliente que borrar, pero el pedido y los mensajes
 * que incorporó siguen con sus datos. No recrea la cuenta. Usa los mismos pasos que el borrado —retenciones, borrado físico,
 * enmascarado y avisos— y las mismas condiciones: pedidos bloqueados en orden y todos terminales. `mensajes` es la lista que
 * guardó la decisión de vincular; los de otras sesiones invitadas no están en ella y no se tocan.
 */
export async function sanearVinculosDeCuentaInexistente(
  tx: Prisma.TransactionClient,
  clienteId: string,
  vinculos: ReadonlyArray<{ pedidoId: string; mensajes: string[] }>,
): Promise<void> {
  const pedidoIds = vinculos.map((v) => v.pedidoId)
  await bloquearPedidos(tx, pedidoIds)
  if (await tx.cliente.findUnique({ where: { id: clienteId }, select: { id: true } })) throw new Error("CUENTA_EXISTENTE")
  const pedidoActivo = await tx.pedido.findFirst({
    where: { id: { in: pedidoIds }, estado: { notIn: [...CLIENT_ACCOUNT_DELETION_TERMINAL_STATES] } },
    select: { id: true },
  })
  if (pedidoActivo) throw new ClientHasActiveOrdersError("PEDIDO_EN_CURSO")

  // Sólo pedidos vinculados que quedaron sin titular: nunca el de otra cuenta.
  await sanearPedidosDeCuenta(tx, { id: { in: pedidoIds }, clienteId: null, pedidoInvitado: { vinculadoEn: { not: null }, vinculadoClienteId: null } })
  const mensajes = vinculos.flatMap((v) => v.mensajes)
  const seleccion = await encolarBorradoDeMensajes(
    tx,
    Prisma.sql`m."id" = ANY(${mensajes}::text[]) AND m."pedidoId" = ANY(${pedidoIds}::text[]) AND m."autorInvitado" AND m."enmascaradoEn" IS NULL`,
    pedidoIds,
  )
  await enmascararMensajesDeCuenta(tx, seleccion, [{ autorInvitado: true, clienteId: null, pedidoId: { in: pedidoIds } }])
  await neutralizarAvisosDeCuenta(tx, pedidoIds, clienteId)
}

export async function deleteClientAccountInTransaction(
  tx: Prisma.TransactionClient,
  clienteId: string,
) {
  // T7-F19-C6 etapa 2 (H-C6-06, F-C3-17): orden global de bloqueos — pedidos en orden ascendente de id → fila
  // Cliente → mensajes → adjuntos —, el mismo que usan la autoridad de cuenta del chat (pedido → Cliente FOR SHARE),
  // la limpieza, el marcado de leídos y la vinculación de C6. Antes este borrado tomaba primero la fila Cliente y
  // después los pedidos (con el updateMany), al revés que las operaciones sobre un pedido: podían bloquearse
  // mutuamente.
  //
  // 1. Pedidos de la cuenta y pedidos asociados a ella por mensajes o subidas (pedidosAsociadosALaCuenta), leídos sin
  //    bloqueo y bloqueados FOR UPDATE en orden ascendente de id. Con eso ningún escritor puede cambiar su estado ni
  //    agregarles mensajes (todo INSERT de un mensaje toma FOR KEY SHARE sobre su pedido).
  const pedidosAlInicio = await tx.pedido.findMany({ where: { clienteId }, select: { id: true } })
  const asociadosAlInicio = await pedidosAsociadosALaCuenta(tx, clienteId)
  const pedidosBloqueados = new Set([...pedidosAlInicio.map((p) => p.id), ...asociadosAlInicio])
  await bloquearPedidos(tx, [...pedidosBloqueados])

  // 2. P2-T04 MODEL_S1: lock explícito sobre la fila Cliente, antes de cualquier escritura y de leer mensajes. Es la
  //    barrera contra filas nuevas que referencian a la cuenta: todo INSERT (o UPDATE de la FK) de un Pedido, un
  //    ChatMensaje, una Resena u otra tabla con FK a Cliente toma FOR KEY SHARE sobre esta fila, que conflictúa con
  //    este FOR UPDATE. Un alta que ya la tenía termina antes de que este SELECT avance; una posterior espera a que
  //    esta transacción confirme y falla por la FK. Nunca `$queryRawUnsafe`: tagged template parametrizado.
  await tx.$queryRaw`SELECT id FROM clientes WHERE id = ${clienteId} FOR UPDATE`

  // 3. Relectura después de la barrera. La transacción corre en READ COMMITTED (deleteClientAccount): cada sentencia
  //    ve lo confirmado hasta ese momento, así que esta lectura sí ve un pedido confirmado mientras se esperaba la
  //    fila Cliente (bajo SERIALIZABLE seguiría con la instantánea del primer SELECT y no lo vería). Si aparece uno
  //    que no se bloqueó en el paso 1, el intento se descarta sin escribir nada y se repite.
  //    Lo mismo para un mensaje nuevo de la cuenta en un pedido que no estaba en el conjunto.
  const clientPedidos = await tx.pedido.findMany({ where: { clienteId }, select: { id: true } })
  const asociados = await pedidosAsociadosALaCuenta(tx, clienteId)
  if (clientPedidos.some((p) => !pedidosBloqueados.has(p.id)) || asociados.some((id) => !pedidosBloqueados.has(id))) {
    throw new ClientAccountDeletionNewOrderError()
  }

  // Bloquea la eliminación mientras exista al menos un pedido no terminal.
  const pedidoActivo = await tx.pedido.findFirst({
    where: {
      clienteId,
      estado: { notIn: [...CLIENT_ACCOUNT_DELETION_TERMINAL_STATES] },
    },
    select: { id: true },
  })
  if (pedidoActivo) {
    throw new ClientHasActiveOrdersError()
  }

  // 19-B0.2E1: los ids de TODOS los Pedidos del Cliente (la relectura del paso 3, ya bloqueados) se capturan ANTES
  // de que el `pedido.updateMany` de más abajo nulifique `Pedido.clienteId` — es el único puente determinista para
  // localizar Notificacion de terceros (Negocio/Repartidor) que embeben datos de este Cliente. Sólo ids, sin PII.
  const clientPedidoIds = clientPedidos.map((p) => p.id)

  // No se borra la reseña: conserva rating, contenido y expediente, pero no identidad.
  await tx.resena.updateMany({
    where: { clienteId },
    data: {
      clienteId: null,
      clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME,
    },
  })

  // Pedido no se borra: conserva historial operativo/financiero completo
  // (items, totales, estado, timestamps, negocioId, deudaAcumulada), pero
  // desvincula y sanitiza la PII estructurada que identificaba al Cliente.
  // Sólo llega hasta acá si el guard de arriba confirmó que TODOS los
  // pedidos del Cliente son terminales — nunca sanitiza un pedido activo.
  //
  // T7-F19-C6: un pedido invitado vinculado también es de la cuenta. Sus datos (alias, teléfono, dirección y notas) los
  // cargó la compra invitada que la cuenta incorporó de forma irreversible, así que se sanean igual; `vinculadoEn` queda.
  //
  // `notas` se incluye acá (19-B0.2D1) porque el invariante de creación lo
  // permite sin condición adicional: el único flujo que crea Pedidos SIN
  // Cliente real asociado (Mozo/Operaciones asistiendo una mesa,
  // `operativo/mozo/panel/[slug]/pedidos`) siempre escribe `clienteId: null`
  // en la creación y nunca lo actualiza después — no existe ningún "reclamo"
  // posterior de un pedido de mesa por un Cliente. Por lo tanto, cualquier
  // fila que este `where: { clienteId }` alcance SIEMPRE fue creada con una
  // sesión de Cliente real autenticada, o es un pedido invitado que esa cuenta
  // vinculó: `notas` es, sin excepción, contenido de la compra de ese Cliente.
  await sanearPedidosDeCuenta(tx, { clienteId })

  // Chat: la autoría real vive en `remitente`, no en `clienteId` (única
  // marca confiable incluso después de que `clienteId` se anule — auditoría
  // 19-B0.2D0). Antes de perder los punteros de adjunto, se resuelven y
  // encolan los jobs de borrado físico durable DENTRO de esta misma
  // transacción: si el account delete hace rollback, ni el Chat cambia ni
  // los jobs llegan a existir.
  //
  // T7-F19-C3-A1 (§3.13, DP-3): la regla única de destino decide primero la retención. Los pedidos del Cliente y los
  // asociados a él ya están bloqueados desde el paso 1. Un mensaje cubierto por una retención vigente o en gracia se
  // enmascara igual (clienteId = null) pero conserva texto, punteros y adjunto; el cleanup lo termina de borrar
  // cuando vence la gracia. Lo no cubierto se borra como siempre, y su adjunto privado pasa a eliminando con su job
  // en esta misma transacción.
  //
  // T7-F19-C6 (§5): también los mensajes asociados a la cuenta al vincular un pedido invitado (`borradoConClienteId`), que
  // conservan su autoría invitada (`clienteId` nulo). Los de otras sesiones invitadas del mismo pedido no se tocan. M84
  // rechaza el borrado de la fila Cliente si queda alguno asociado sin enmascarar (piso de rollback, §9.2).
  const seleccion = await encolarBorradoDeMensajes(
    tx,
    Prisma.sql`(m."clienteId" = ${clienteId} OR (m."borradoConClienteId" = ${clienteId} AND m."enmascaradoEn" IS NULL))`,
    // Retenciones de todos los pedidos bloqueados, incluidos los asociados con otro titular.
    [...new Set([...clientPedidoIds, ...asociados])],
  )

  // Subidas del Cliente en curso sin lease vigente: se cierran ya (las que tienen lease vigente las cierra su propia
  // revalidación, que no encontrará la sesión ni el Cliente).
  await tx.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "estado" = 'rechazado', "motivoRechazo" = 'acceso_revocado', "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL
    WHERE "autorTipo" = 'cliente' AND "autorRef" = ${clienteId} AND "estado" = 'admitido'
      AND ("subidaLeaseHasta" IS NULL OR "subidaLeaseHasta" <= "fn_c3_ahora_utc"())`)
  const pendientesDelCliente = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "adjuntos_chat"
    WHERE "autorTipo" = 'cliente' AND "autorRef" = ${clienteId} AND "estado" = 'pendiente'
      AND ("subidaLeaseHasta" IS NULL OR "subidaLeaseHasta" <= "fn_c3_ahora_utc"())
    ORDER BY "id" FOR UPDATE`)
  for (const p of pendientesDelCliente) await descartarEn(tx, p.id, null)

  // Sanitiza contenido SÓLO de mensajes del propio Cliente (remitente
  // "cliente" — nunca "vendedor", que pertenece a Negocio/PyR y no se toca
  // jamás por esta eliminación). La fila se preserva siempre: nunca
  // `deleteMany`, para no romper cronología/hilos del lado Negocio.
  // updateManyAndReturn (en vez de updateMany + un preselect separado):
  // el conjunto de `pedidoId` afectados para el bump de revision de abajo
  // sale EXACTAMENTE de las filas que esta sentencia realmente mutó, nunca
  // de una lectura previa que podría divergir bajo concurrencia.
  await enmascararMensajesDeCuenta(tx, seleccion, [{ clienteId }, { borradoConClienteId: clienteId }])

  // Red de seguridad: desvincula `clienteId` de cualquier fila legacy
  // inconsistente que lo tuviera sin `remitente="cliente"` (nunca debería
  // existir según los escritores actuales, auditado en 19-B0.2D0), sin
  // tocar su contenido — nunca se borra texto/adjuntos de otro actor.
  await tx.chatMensaje.updateMany({
    where: { clienteId, NOT: { remitente: "cliente" } },
    data: { clienteId: null },
  })

  // Notificacion propias del Cliente: se borran (nunca alcanzables por
  // ninguna sesión futura una vez eliminada la cuenta, sin valor operativo
  // para nadie más). No depende de `sourceClienteId` — `userId`/`userType`
  // ya identifican al destinatario con certeza estructural.
  await tx.notificacion.deleteMany({
    where: { userId: clienteId, userType: "cliente" },
  })

  // Notificacion de terceros (Negocio/Repartidor/Empleado) cuyo contenido
  // puede embeber datos de este Cliente: se sanitiza con un copy neutral fijo
  // por tipo — nunca regex/replace/LIKE sobre nombre/dirección/texto. Los
  // targets se identifican de forma determinista por `pedidoId` (Pedidos de
  // este Cliente, capturados arriba ANTES de nulificar `Pedido.clienteId`) o
  // por `sourceClienteId` (provenance estructurada de filas nuevas). Se
  // agrupa por tipo (un único `updateMany` por tipo, no por fila) — una fila
  // que matchee por ambos criterios sólo se actualiza una vez. Notificacion
  // legacy sin `pedidoId` seguro y sin `sourceClienteId` (provenance
  // ambigua) queda deliberadamente sin tocar.
  await neutralizarAvisosDeCuenta(tx, clientPedidoIds, clienteId)

  // Acotado a userType "cliente": nunca borra tokens de Negocio, Repartidor
  // ni CuentaOperativa que casualmente compartan el mismo userId.
  await tx.passwordResetToken.deleteMany({ where: { userId: clienteId, userType: "cliente" } })

  // No se borra la Denuncia: conserva el expediente de abuso completo
  // (negocio denunciante, motivo, pedido vinculado, timestamps), pero
  // desvincula y pseudonimiza al autor denunciado. El FK (onDelete: SetNull)
  // por sí solo ya impediría que la fila se borre, pero no pseudonimizaría
  // clienteNombre — por eso el core lo hace explícitamente acá, antes de
  // borrar Cliente.
  await tx.denuncia.updateMany({
    where: { clienteId },
    data: {
      clienteId: null,
      clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME,
    },
  })

  // ClienteBloqueado (19-B0.2E1): la fila NUNCA se borra ni se desvincula —
  // `ip`/`fingerprint`/`clienteId`/`fecha` son el dato de seguridad central
  // del bloqueo (anti-evasión) y se preservan exactamente. Sólo se
  // pseudonimiza el nombre de display, que no participa en ningún matching
  // de enforcement real (auditado en 19-B0.2E0).
  await tx.clienteBloqueado.updateMany({
    where: { clienteId },
    data: { clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME },
  })

  await tx.favorito.deleteMany({ where: { clienteId } })
  await tx.direccion.deleteMany({ where: { clienteId } })
  try {
    await tx.cliente.delete({ where: { id: clienteId } })
  } catch (error) {
    // Solo este delete puede observar una cuenta eliminada por el request concurrente.
    if (isClientAccountAlreadyDeletedError(error)) {
      throw new ClientAccountDeletionConflictError()
    }
    throw error
  }
}

export async function deleteClientAccount(clienteId: string) {
  const result = await retryClientAccountDeletion(() =>
    db.$transaction(
      (tx) => deleteClientAccountInTransaction(tx, clienteId),
      {
        // T7-F19-C6 etapa 2 (H-C6-06): READ COMMITTED con bloqueos explícitos en el orden global. La exclusión la
        // dan los FOR UPDATE de los pedidos y de la fila Cliente; la relectura después de la barrera necesita ver lo
        // confirmado mientras se esperaba (bajo SERIALIZABLE conservaría la instantánea del primer SELECT). Un
        // interbloqueo o un pedido nuevo se reintentan con retryClientAccountDeletion.
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: 15_000,
      },
    ),
  )

  // Best-effort, DESPUÉS del commit: la cuenta ya está borrada en DB en
  // este punto, así que un fallo acá nunca puede revertir ni bloquear la
  // eliminación — los jobs durables creados en la transacción (o de
  // corridas anteriores) quedan disponibles para el reintento del cleanup
  // existente (`/api/chat/cleanup`) sin importar el resultado de este
  // intento inmediato. La limpieza de sesión (en la ruta HTTP) nunca
  // depende de este paso: corre después, sin importar si esto tuvo éxito.
  try {
    await processPendingChatAttachmentDeletions()
  } catch {
    // Nunca propagar: un fallo del proveedor de storage no debe convertirse
    // en un error de la eliminación de cuenta, que ya se completó.
  }

  return result
}
