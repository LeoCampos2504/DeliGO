// T7-F19-C3-C: núcleo de mensajes de texto del chat (diseño C3 §5.3).
// Una transacción corta con el orden de bloqueo de C3: pedidos FOR UPDATE → autoridad del actor (revalidada bajo el
// bloqueo) → limites_actor FOR UPDATE → idempotencia → inserción con chatRevision + 1. La misma autoridad que usan los
// adjuntos (actores.ts), así que una revocación (cierre de sesión invitada, permiso revocado, pedido fuera de la
// ventana) espera a la transacción en curso o la hace fallar.
// - Idempotencia: misma clave y misma huella → el mismo mensaje (con la autorización revalidada); misma clave y otra
//   huella → conflicto. Huella = SHA-256 de campos con longitud ("deligo:texto:v1", autor, pedido, texto saneado NFC).
// - Límites por actor (sólo para quien los declara, hoy el invitado): contados bajo la fila de limites_actor sobre los
//   mensajes del mismo autor.
// Lo usan el texto invitado y, desde T7-F19-C3-D, el texto de la cuenta (cliente y dueño), de la Terminal y del personal
// PyR, cada uno con su autoridad, sin clave ni límites del núcleo (conservan sus límites y contratos HTTP).
import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { TERMINAL_ESTADOS } from "@/lib/order-transitions"
import type { AutoridadSubida, PedidoBloqueado, Tx } from "./actores"
import { bloquearLimites, bloquearPedido } from "./autoridad"

/** Pilotos de §3.9.2 (F19-D los calibra). El máximo de caracteres se valida antes, sobre el texto recibido. */
export const LIMITES_TEXTO_INVITADO = { minutoPorPedido: 10, diaPorActor: 100 } as const
export type LimitesTexto = { minutoPorPedido: number; diaPorActor: number }

export type ResultadoMensaje =
  | { tipo: "ok"; mensajeId: string; nuevo: boolean; pedido: PedidoBloqueado }
  | { tipo: "sin_acceso" }
  | { tipo: "cerrado" }
  | { tipo: "conflicto" }
  | { tipo: "limite" }

/** huella = SHA-256 de campos con longitud fija como separador (u32 BE + bytes), igual que la de los adjuntos. */
export function huellaTexto(p: { autorTipo: string; autorRef: string; pedidoId: string; texto: string }): string {
  const h = createHash("sha256")
  const campo = (b: Buffer) => {
    const l = Buffer.alloc(4)
    l.writeUInt32BE(b.length)
    h.update(l)
    h.update(b)
  }
  campo(Buffer.from("deligo:texto:v1"))
  campo(Buffer.from(p.autorTipo))
  campo(Buffer.from(p.autorRef))
  campo(Buffer.from(p.pedidoId))
  campo(Buffer.from(p.texto.normalize("NFC"), "utf8"))
  return h.digest("hex")
}

const esTerminal = (estado: string) => (TERMINAL_ESTADOS as readonly string[]).includes(estado)

async function dentroDeLimites(tx: Tx, autoridad: AutoridadSubida, pedidoId: string, limites: LimitesTexto): Promise<boolean> {
  const [f] = await tx.$queryRaw<Array<{ minuto: bigint; dia: bigint }>>(Prisma.sql`
    SELECT
      count(*) FILTER (WHERE "pedidoId" = ${pedidoId} AND "fecha" > "fn_c3_ahora_utc"() - INTERVAL '1 minute') AS "minuto",
      count(*) AS "dia"
    FROM "chat_mensajes"
    WHERE "autorTipo" = ${autoridad.autorTipo} AND "autorRef" = ${autoridad.autorRef}
      AND "fecha" > "fn_c3_ahora_utc"() - INTERVAL '1 day'`)
  return Number(f.minuto) < limites.minutoPorPedido && Number(f.dia) < limites.diaPorActor
}

/**
 * Crea (o devuelve, ante un reintento con la misma clave) un mensaje de texto ya saneado.
 * `clave`: UUID de idempotencia o null. `limites`: null para quien conserva sus límites propios.
 */
export async function crearMensajeChat(p: {
  autoridad: AutoridadSubida
  pedidoId: string
  texto: string
  clave: string | null
  limites: LimitesTexto | null
}): Promise<ResultadoMensaje> {
  const { autoridad, pedidoId, texto, clave, limites } = p
  const huella = huellaTexto({ autorTipo: autoridad.autorTipo, autorRef: autoridad.autorRef, pedidoId, texto })
  return db.$transaction(async (tx) => {
    const pedido = await bloquearPedido(tx, pedidoId)
    if (!pedido) return { tipo: "sin_acceso" } as const
    if (!(await autoridad.revalidar(tx, pedido))) {
      // Sólo quien todavía puede leer el pedido se entera de que el chat está cerrado.
      if (esTerminal(pedido.estado) && autoridad.revalidarLectura && (await autoridad.revalidarLectura(tx, pedido))) {
        return { tipo: "cerrado" } as const
      }
      return { tipo: "sin_acceso" } as const
    }
    await bloquearLimites(tx, autoridad)
    if (clave) {
      const previas = await tx.$queryRaw<Array<{ id: string; huella: string }>>(Prisma.sql`
        SELECT "id", trim("huellaIdempotencia") AS "huella" FROM "chat_mensajes"
        WHERE "pedidoId" = ${pedidoId} AND "autorTipo" = ${autoridad.autorTipo} AND "autorRef" = ${autoridad.autorRef}
          AND "claveIdempotencia" = ${clave}::uuid`)
      if (previas[0]) {
        return previas[0].huella === huella
          ? ({ tipo: "ok", mensajeId: previas[0].id, nuevo: false, pedido } as const)
          : ({ tipo: "conflicto" } as const)
      }
    }
    if (limites && !(await dentroDeLimites(tx, autoridad, pedidoId, limites))) return { tipo: "limite" } as const
    const mensajeId = randomUUID()
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "chat_mensajes" ("id", "pedidoId", "remitente", "texto", "leido", "fecha", "clienteId",
        "autorInvitado", "autorTipo", "autorRef", "claveIdempotencia", "huellaIdempotencia")
      VALUES (${mensajeId}, ${pedidoId}, ${autoridad.remitente}, ${texto}, false, "fn_c3_ahora_utc"(),
        ${autoridad.autorTipo === "cliente" ? autoridad.autorRef : null},
        ${autoridad.autorTipo === "invitado"}, ${autoridad.autorTipo}, ${autoridad.autorRef},
        ${clave}::uuid, ${clave ? huella : null})`)
    await tx.$executeRaw(Prisma.sql`UPDATE "pedidos" SET "chatRevision" = "chatRevision" + 1 WHERE "id" = ${pedidoId}`)
    return { tipo: "ok", mensajeId, nuevo: true, pedido } as const
  })
}
