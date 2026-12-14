// T7-F19-C3-A1: autoridad privada de adjuntos de chat (diseño §3.9, §3.9.1, §3.9.2 y §12.4).
// Transacciones cortas con el orden de bloqueo pedidos → negocios → autoridad del actor → limites_actor → adjuntos:
// - T0: revalidación, idempotencia (replay por estado), cuotas por operaciones reales (incluidos los replays que
//   vuelven a leer el cuerpo), reservas de almacenamiento e histórico del pedido y alta en «admitido» con lease.
// - T1: CAS admitido → pendiente con huella, sha256, metadatos, storageKey y renovación del lease.
// - T2: CAS pendiente → vinculado, mensaje nuevo, chatRevision + 1, liberación del lease.
// Toda escritura posterior a T0 presenta el token del lease (leaseTokenPresentado): los triggers de M80 rechazan a
// una solicitud cuyo lease venció o fue tomado por una sucesora (fencing). Las marcas de tiempo usan el reloj de la
// base (fn_c3_ahora_utc).
import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import type { AutoridadSubida, PedidoBloqueado, Tx } from "./actores"
import { claveAdjunto, PROVEEDOR_PRIVADO, RECURSO_PRIVADO } from "./almacen"

export const LEASE_SEGUNDOS = 90
export const ALMACEN_PEDIDO_MAX_BYTES = 50 * 1024 * 1024
export const HISTORICO_PEDIDO_MAX = 60
/** Reserva de T0: la mayor salida posible del procesador; en T1 se ajusta a los bytes reales. */
export const RESERVA_INICIAL_BYTES = 10 * 1024 * 1024

type Cuotas = { minutoPedido: number; diaPedido: number; diaActor: number | null; diaNegocio: number | null }
export const CUOTAS: Record<AutoridadSubida["autorTipo"], Cuotas> = {
  cliente: { minutoPedido: 5, diaPedido: 30, diaActor: 60, diaNegocio: null },
  // T7-F19-C3-C (§3.9.2): pilotos que F19-D calibra.
  invitado: { minutoPedido: 5, diaPedido: 20, diaActor: 40, diaNegocio: null },
  negocio: { minutoPedido: 10, diaPedido: 60, diaActor: null, diaNegocio: 200 },
  pyr_terminal: { minutoPedido: 10, diaPedido: 60, diaActor: null, diaNegocio: 200 },
  pyr_personal: { minutoPedido: 10, diaPedido: 60, diaActor: null, diaNegocio: 200 },
}

type FilaAdjunto = {
  id: string
  estado: string
  huella: string | null
  sha256: string | null
  storageKey: string | null
  mensajeId: string | null
  bytes: number | null
  mimeType: string | null
  leaseVigente: boolean
}

export type ResultadoT0 =
  | { tipo: "nuevo"; adjuntoId: string; token: string; operacionId: string }
  | { tipo: "reanudar"; adjuntoId: string; token: string; operacionId: string; fila: FilaAdjunto }
  | { tipo: "replay_vinculado"; operacionId: string; fila: FilaAdjunto }
  | { tipo: "en_curso" }
  | { tipo: "vencido" }
  | { tipo: "sin_acceso" }
  | { tipo: "cuota" }
  | { tipo: "limite_pedido" }

/** huella = SHA-256 de campos con longitud fija como separador (u32 BE + bytes). */
export function calcularHuella(p: { autorTipo: string; autorRef: string; pedidoId: string; sha256Original: string; texto: string }): string {
  const h = createHash("sha256")
  const campo = (b: Buffer) => {
    const l = Buffer.alloc(4)
    l.writeUInt32BE(b.length)
    h.update(l)
    h.update(b)
  }
  campo(Buffer.from("deligo:adjunto:v1"))
  campo(Buffer.from(p.autorTipo))
  campo(Buffer.from(p.autorRef))
  campo(Buffer.from(p.pedidoId))
  campo(Buffer.from(p.sha256Original, "hex"))
  campo(createHash("sha256").update(p.texto.normalize("NFC"), "utf8").digest())
  return h.digest("hex")
}

export async function bloquearPedido(tx: Tx, pedidoId: string): Promise<PedidoBloqueado | null> {
  const filas = await tx.$queryRaw<PedidoBloqueado[]>(Prisma.sql`
    SELECT "id", "negocioId", "clienteId", "estado", "metodoEntrega", "negocioNombre", "clienteNombre"
    FROM "pedidos" WHERE "id" = ${pedidoId} FOR UPDATE`)
  return filas[0] ?? null
}

export async function bloquearLimites(tx: Tx, autoridad: AutoridadSubida): Promise<void> {
  const filas: Array<[string, string]> = []
  if (autoridad.negocioId) filas.push(["negocio", autoridad.negocioId])
  if (!(autoridad.autorTipo === "negocio" && autoridad.autorRef === autoridad.negocioId)) filas.push([autoridad.autorTipo, autoridad.autorRef])
  for (const [tipo, ref] of filas) {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "limites_actor" ("actorTipo", "actorRef", "creadoEn") VALUES (${tipo}, ${ref}, "fn_c3_ahora_utc"())
      ON CONFLICT DO NOTHING`)
    await tx.$queryRaw(Prisma.sql`
      SELECT 1 FROM "limites_actor" WHERE "actorTipo" = ${tipo} AND "actorRef" = ${ref} FOR UPDATE`)
  }
}

async function dentroDeCuota(tx: Tx, autoridad: AutoridadSubida, pedidoId: string): Promise<boolean> {
  const c = CUOTAS[autoridad.autorTipo]
  const [f] = await tx.$queryRaw<Array<{ minuto: bigint; dia: bigint; actor: bigint }>>(Prisma.sql`
    SELECT
      count(*) FILTER (WHERE "pedidoId" = ${pedidoId} AND "creadoEn" > "fn_c3_ahora_utc"() - INTERVAL '1 minute') AS "minuto",
      count(*) FILTER (WHERE "pedidoId" = ${pedidoId}) AS "dia",
      count(*) AS "actor"
    FROM "operaciones_adjunto_chat"
    WHERE "actorTipo" = ${autoridad.autorTipo} AND "actorRef" = ${autoridad.autorRef}
      AND "creadoEn" > "fn_c3_ahora_utc"() - INTERVAL '1 day'`)
  if (Number(f.minuto) >= c.minutoPedido || Number(f.dia) >= c.diaPedido) return false
  if (c.diaActor !== null && Number(f.actor) >= c.diaActor) return false
  if (c.diaNegocio !== null && autoridad.negocioId) {
    const [n] = await tx.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
      SELECT count(*) AS "total" FROM "operaciones_adjunto_chat" o JOIN "pedidos" p ON p."id" = o."pedidoId"
      WHERE p."negocioId" = ${autoridad.negocioId} AND o."actorTipo" IN ('negocio', 'pyr_terminal', 'pyr_personal')
        AND o."creadoEn" > "fn_c3_ahora_utc"() - INTERVAL '1 day'`)
    if (Number(n.total) >= c.diaNegocio) return false
  }
  return true
}

async function registrarOperacion(tx: Tx, autoridad: AutoridadSubida, pedidoId: string, adjuntoId: string, clase: "admision" | "replay"): Promise<string> {
  const id = randomUUID()
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "operaciones_adjunto_chat" ("id", "actorTipo", "actorRef", "pedidoId", "adjuntoId", "clase", "creadoEn")
    VALUES (${id}, ${autoridad.autorTipo}, ${autoridad.autorRef}, ${pedidoId}, ${adjuntoId}, ${clase}, "fn_c3_ahora_utc"())`)
  return id
}

/** Bytes leídos de una operación (para auditoría de cuotas); no participa de ninguna decisión. */
export async function anotarBytesLeidos(operacionId: string, bytes: number): Promise<void> {
  await db.$executeRaw(Prisma.sql`UPDATE "operaciones_adjunto_chat" SET "bytesLeidos" = ${bytes} WHERE "id" = ${operacionId}`).catch(() => undefined)
}

async function leerFila(tx: Tx, where: Prisma.Sql): Promise<FilaAdjunto | null> {
  const filas = await tx.$queryRaw<FilaAdjunto[]>(Prisma.sql`
    SELECT "id", "estado", trim("huella") AS "huella", trim("sha256") AS "sha256", "storageKey", "mensajeId", "bytes", "mimeType",
      ("subidaLeaseToken" IS NOT NULL AND "subidaLeaseHasta" > "fn_c3_ahora_utc"()) AS "leaseVigente"
    FROM "adjuntos_chat" WHERE ${where} FOR UPDATE`)
  return filas[0] ?? null
}

/** T0: autoridad, idempotencia, cuotas, reservas y alta. */
export async function t0(p: { autoridad: AutoridadSubida; pedidoId: string; idempotencyKey: string }): Promise<ResultadoT0> {
  const { autoridad, pedidoId, idempotencyKey } = p
  return db.$transaction(async (tx) => {
    const pedido = await bloquearPedido(tx, pedidoId)
    if (!pedido || !(await autoridad.revalidar(tx, pedido))) return { tipo: "sin_acceso" } as const
    await bloquearLimites(tx, autoridad)
    const previa = await leerFila(tx, Prisma.sql`"pedidoId" = ${pedidoId} AND "autorTipo" = ${autoridad.autorTipo}
      AND "autorRef" = ${autoridad.autorRef} AND "idempotencyKey" = ${idempotencyKey}::uuid`)
    if (previa) {
      if (previa.estado === "vinculado") {
        if (!(await dentroDeCuota(tx, autoridad, pedidoId))) return { tipo: "cuota" } as const
        return { tipo: "replay_vinculado", operacionId: await registrarOperacion(tx, autoridad, pedidoId, previa.id, "replay"), fila: previa } as const
      }
      if (previa.estado !== "admitido" && previa.estado !== "pendiente") return { tipo: "vencido" } as const
      if (previa.leaseVigente) return { tipo: "en_curso" } as const
      if (!(await dentroDeCuota(tx, autoridad, pedidoId))) return { tipo: "cuota" } as const
      // Toma del lease vencido (o liberado): versión + 1 y ningún otro cambio en la misma escritura.
      const token = randomUUID()
      await tx.$executeRaw(Prisma.sql`
        UPDATE "adjuntos_chat" SET "subidaLeaseToken" = ${token}::uuid,
          "subidaLeaseHasta" = "fn_c3_ahora_utc"() + make_interval(secs => ${LEASE_SEGUNDOS}),
          "subidaLeaseVersion" = "subidaLeaseVersion" + 1
        WHERE "id" = ${previa.id}`)
      const operacionId = await registrarOperacion(tx, autoridad, pedidoId, previa.id, "replay")
      return { tipo: "reanudar", adjuntoId: previa.id, token, operacionId, fila: previa } as const
    }
    if (!(await dentroDeCuota(tx, autoridad, pedidoId))) return { tipo: "cuota" } as const
    // Reservas del pedido (§12.4 condición 3): almacenamiento hasta el borrado verificado e histórico de adjuntos.
    const [r] = await tx.$queryRaw<Array<{ reservado: bigint | null; historico: bigint }>>(Prisma.sql`
      SELECT
        sum("bytesReservados") FILTER (WHERE "estado" <> 'rechazado' AND "borradoVerificadoEn" IS NULL) AS "reservado",
        count(*) FILTER (WHERE "estado" NOT IN ('rechazado', 'descartado')) AS "historico"
      FROM "adjuntos_chat" WHERE "pedidoId" = ${pedidoId}`)
    if (Number(r.reservado ?? 0) + RESERVA_INICIAL_BYTES > ALMACEN_PEDIDO_MAX_BYTES || Number(r.historico) >= HISTORICO_PEDIDO_MAX) {
      return { tipo: "limite_pedido" } as const
    }
    const adjuntoId = randomUUID()
    const token = randomUUID()
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "adjuntos_chat" ("id", "pedidoId", "origen", "autorTipo", "autorRef", "idempotencyKey", "bytesReservados",
        "estado", "subidaLeaseToken", "subidaLeaseHasta", "subidaLeaseVersion", "creadoEn")
      VALUES (${adjuntoId}, ${pedidoId}, 'subida', ${autoridad.autorTipo}, ${autoridad.autorRef}, ${idempotencyKey}::uuid,
        ${RESERVA_INICIAL_BYTES}, 'admitido', ${token}::uuid,
        "fn_c3_ahora_utc"() + make_interval(secs => ${LEASE_SEGUNDOS}), 1, "fn_c3_ahora_utc"())`)
    const operacionId = await registrarOperacion(tx, autoridad, pedidoId, adjuntoId, "admision")
    return { tipo: "nuevo", adjuntoId, token, operacionId } as const
  })
}

export type MotivoRechazo = "cuerpo_excedido" | "multipart_invalido" | "formato_no_permitido" | "procesamiento_fallido" | "abandono" | "acceso_revocado"

async function rechazarEn(tx: Tx, adjuntoId: string, token: string, motivo: MotivoRechazo): Promise<void> {
  await tx.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "estado" = 'rechazado', "motivoRechazo" = ${motivo},
      "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL, "leaseTokenPresentado" = ${token}::uuid
    WHERE "id" = ${adjuntoId} AND "estado" = 'admitido'`)
}

/** admitido → rechazado (la titular del lease). Sin efecto si la fila ya no está en admitido. */
export async function rechazar(adjuntoId: string, token: string, motivo: MotivoRechazo): Promise<void> {
  await db.$transaction((tx) => rechazarEn(tx, adjuntoId, token, motivo))
}

/** pendiente → descartado con su job de borrado en la misma transacción (el objeto pudo haberse subido). */
export async function descartarEn(tx: Tx, adjuntoId: string, token: string | null): Promise<void> {
  const n = await tx.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "estado" = 'descartado', "descartadoEn" = "fn_c3_ahora_utc"(),
      "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL, "leaseTokenPresentado" = ${token}::uuid
    WHERE "id" = ${adjuntoId} AND "estado" = 'pendiente'`)
  if (n === 1) await encolarBorradoEn(tx, adjuntoId)
}

/** Job privado del objeto de un adjunto en eliminando o descartado (identidad exacta: storageKey). */
export async function encolarBorradoEn(tx: Tx, adjuntoId: string): Promise<void> {
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "chat_attachment_deletion_jobs" ("id", "provider", "resourceType", "identifier", "adjuntoId", "attempts", "createdAt")
    SELECT ${randomUUID()}, ${PROVEEDOR_PRIVADO}, ${RECURSO_PRIVADO}, a."storageKey", a."id", 0, "fn_c3_ahora_utc"()
    FROM "adjuntos_chat" a WHERE a."id" = ${adjuntoId}
    ON CONFLICT DO NOTHING`)
}

export async function descartar(adjuntoId: string, token: string | null): Promise<void> {
  await db.$transaction((tx) => descartarEn(tx, adjuntoId, token))
}

/** La titular libera el lease sin cambiar el estado: un reintento con la misma clave puede reanudar enseguida. */
export async function liberarLease(adjuntoId: string, token: string): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL, "leaseTokenPresentado" = ${token}::uuid
    WHERE "id" = ${adjuntoId} AND "subidaLeaseToken" = ${token}::uuid`).catch(() => undefined)
}

export type Procesado = {
  tipo: "imagen" | "pdf"
  mimeType: string
  bytes: number
  sha256: string
  ancho: number | null
  alto: number | null
  paginas: number | null
  nombre: string | null
}

export type ResultadoT1 = { tipo: "ok"; storageKey: string } | { tipo: "sin_acceso" } | { tipo: "lease_perdido" }

/** T1: admitido → pendiente (CAS con el token del lease) y renovación del lease. */
export async function t1(p: { autoridad: AutoridadSubida; pedidoId: string; adjuntoId: string; token: string; huella: string; procesado: Procesado }): Promise<ResultadoT1> {
  const { autoridad, pedidoId, adjuntoId, token, huella, procesado: r } = p
  return db.$transaction(async (tx) => {
    const pedido = await bloquearPedido(tx, pedidoId)
    if (!pedido || !(await autoridad.revalidar(tx, pedido))) {
      await rechazarEn(tx, adjuntoId, token, "acceso_revocado")
      return { tipo: "sin_acceso" } as const
    }
    const storageKey = claveAdjunto(adjuntoId)
    const n = await tx.$executeRaw(Prisma.sql`
      UPDATE "adjuntos_chat" SET "estado" = 'pendiente', "huella" = ${huella}, "sha256" = ${r.sha256}, "tipo" = ${r.tipo},
        "mimeType" = ${r.mimeType}, "bytes" = ${r.bytes}, "bytesReservados" = ${r.bytes}, "ancho" = ${r.ancho},
        "alto" = ${r.alto}, "paginas" = ${r.paginas}, "nombrePresentacion" = ${r.nombre}, "storageKey" = ${storageKey},
        "subidaLeaseHasta" = "fn_c3_ahora_utc"() + make_interval(secs => ${LEASE_SEGUNDOS}),
        "leaseTokenPresentado" = ${token}::uuid
      WHERE "id" = ${adjuntoId} AND "estado" = 'admitido' AND "subidaLeaseToken" = ${token}::uuid
        AND "subidaLeaseHasta" > "fn_c3_ahora_utc"()`)
    return n === 1 ? ({ tipo: "ok", storageKey } as const) : ({ tipo: "lease_perdido" } as const)
  })
}

/** Renueva el lease de un pendiente reanudado (la titular), antes de volver a subir o vincular. */
export async function renovarLease(adjuntoId: string, token: string): Promise<boolean> {
  const n = await db.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "subidaLeaseHasta" = "fn_c3_ahora_utc"() + make_interval(secs => ${LEASE_SEGUNDOS}),
      "leaseTokenPresentado" = ${token}::uuid
    WHERE "id" = ${adjuntoId} AND "subidaLeaseToken" = ${token}::uuid AND "subidaLeaseHasta" > "fn_c3_ahora_utc"()`)
  return n === 1
}

export type ResultadoT2 =
  | { tipo: "ok"; mensajeId: string; pedido: PedidoBloqueado }
  | { tipo: "sin_acceso" }
  | { tipo: "lease_perdido" }

/** T2: pendiente → vinculado con el mensaje nuevo y chatRevision + 1, en una transacción. */
export async function t2(p: { autoridad: AutoridadSubida; pedidoId: string; adjuntoId: string; token: string; texto: string }): Promise<ResultadoT2> {
  const { autoridad, pedidoId, adjuntoId, token, texto } = p
  return db.$transaction(async (tx) => {
    const pedido = await bloquearPedido(tx, pedidoId)
    if (!pedido || !(await autoridad.revalidar(tx, pedido))) {
      await descartarEn(tx, adjuntoId, token)
      return { tipo: "sin_acceso" } as const
    }
    const fila = await leerFila(tx, Prisma.sql`"id" = ${adjuntoId}`)
    if (!fila || fila.estado !== "pendiente" || !fila.leaseVigente) return { tipo: "lease_perdido" } as const
    const mensajeId = randomUUID()
    // T7-F19-C3-C (M82): autor real del mensaje y autoría invitada histórica.
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "chat_mensajes" ("id", "pedidoId", "remitente", "texto", "leido", "fecha", "clienteId",
        "autorInvitado", "autorTipo", "autorRef")
      VALUES (${mensajeId}, ${pedidoId}, ${autoridad.remitente}, ${texto}, false, "fn_c3_ahora_utc"(),
        ${autoridad.autorTipo === "cliente" ? autoridad.autorRef : null},
        ${autoridad.autorTipo === "invitado"}, ${autoridad.autorTipo}, ${autoridad.autorRef})`)
    const n = await tx.$executeRaw(Prisma.sql`
      UPDATE "adjuntos_chat" SET "estado" = 'vinculado', "mensajeId" = ${mensajeId}, "subidoEn" = "fn_c3_ahora_utc"(),
        "vinculadoEn" = "fn_c3_ahora_utc"(), "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL,
        "leaseTokenPresentado" = ${token}::uuid
      WHERE "id" = ${adjuntoId} AND "estado" = 'pendiente' AND "subidaLeaseToken" = ${token}::uuid`)
    if (n !== 1) throw new Error("lease_perdido_en_t2")
    await tx.$executeRaw(Prisma.sql`UPDATE "pedidos" SET "chatRevision" = "chatRevision" + 1 WHERE "id" = ${pedidoId}`)
    return { tipo: "ok", mensajeId, pedido } as const
  })
}
