// T7-F19-C3-A1: migración durable de adjuntos heredados (URL públicas) retenidos a privado (diseño §3.10, H4).
// Paso 1 (en la transacción de la retención, retencion.ts): fila `heredado` en pendiente; el mensaje conserva su URL.
// Paso 2 (acá, fuera de transacción): toma del lease (versión + 1, como una sucesora), descarga del objeto público
//   con el validador de URL existente, sin redirecciones y con tope; SHA-256; put privado SIN recodificar (es
//   evidencia) con overwrite:false; descarga de verificación y comparación del SHA-256.
// Paso 3 (transacción corta con el pedido bloqueado): CAS pendiente → vinculado con el token, vínculo al mensaje de
//   origen, limpieza de las URL del mensaje (M80 lo permite sólo en este caso) y job del objeto público.
// Paso 4: el outbox público borra el objeto (processPendingChatAttachmentDeletions), sólo después del paso 3.
// Si la retención termina antes de completar la migración, la fila pasa a descartado (job de la copia privada) y el
// mensaje vuelve a la regla de 10 días. La versión del lease cuenta los intentos: a los 20 se deja de intentar.
import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveAdjuntoBytes } from "@/lib/chat-adjunto-stream"
import { queueChatAttachmentDeletionJobs, resolveChatAttachmentDeletionTargets } from "@/lib/chat-attachment-deletion"
import { validateChatImageUrl, validateChatPdfUrl } from "@/lib/resource-url"
import type { AlmacenAdjuntos } from "./almacen"
import { descartarEn } from "./autoridad"
import { retencionCubre, retencionEnEfecto } from "./destino"
import { ahoraTx, bloquearPedidos, cargarRetenciones, invalidarRevision } from "./evidencia"

export const HEREDADO_INTENTOS_MAX = 20
const LEASE_HEREDADO_SEGUNDOS = 300

type FilaHeredado = { id: string; pedidoId: string; mensajeOrigenId: string; storageKey: string; tipo: string }

function mimePorFirma(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png"
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("latin1") === "WEBP") return "image/webp"
  if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-") return "application/pdf"
  return null
}

function nombrePdf(nombre: string | null): string {
  const limpio = (nombre ?? "").replace(/[\u0000-\u001f\u007f<>"/\\]/g, "").trim().slice(0, 100)
  return limpio || "Comprobante"
}

/** ¿El heredado sigue cubierto por una retención en efecto? (bajo el bloqueo del pedido) */
async function cubierto(tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], f: FilaHeredado): Promise<boolean> {
  const ahora = await ahoraTx(tx)
  const retenciones = (await cargarRetenciones(tx, [f.pedidoId])).get(f.pedidoId) ?? []
  const elemento = { adjuntoIds: [f.id], mensajeIds: [f.mensajeOrigenId] }
  return retenciones.some((r) => retencionEnEfecto(r, ahora) && retencionCubre(r, elemento))
}

export type ResultadoHeredados = { migrados: number; descartados: number; fallidos: number }

export async function migrarHeredados(almacen: AlmacenAdjuntos, limite = 20): Promise<ResultadoHeredados> {
  const r: ResultadoHeredados = { migrados: 0, descartados: 0, fallidos: 0 }
  const filas = await db.$queryRaw<FilaHeredado[]>(Prisma.sql`
    SELECT "id", "pedidoId", "mensajeOrigenId", "storageKey", "tipo" FROM "adjuntos_chat"
    WHERE "origen" = 'heredado' AND "estado" = 'pendiente' AND "subidaLeaseVersion" < ${HEREDADO_INTENTOS_MAX}
      AND ("subidaLeaseHasta" IS NULL OR "subidaLeaseHasta" <= "fn_c3_ahora_utc"())
    ORDER BY "creadoEn" ASC LIMIT ${limite}`)

  for (const f of filas) {
    // Paso 2a: bajo el bloqueo del pedido, retención todavía en efecto y toma del lease.
    const token = randomUUID()
    const inicio = await db.$transaction(async (tx) => {
      await bloquearPedidos(tx, [f.pedidoId])
      const [fila] = await tx.$queryRaw<Array<{ estado: string; vigente: boolean }>>(Prisma.sql`
        SELECT "estado", ("subidaLeaseHasta" IS NOT NULL AND "subidaLeaseHasta" > "fn_c3_ahora_utc"()) AS "vigente"
        FROM "adjuntos_chat" WHERE "id" = ${f.id} FOR UPDATE`)
      if (fila?.estado !== "pendiente" || fila.vigente) return null
      if (!(await cubierto(tx, f))) {
        await descartarEn(tx, f.id, null)
        return "descartado" as const
      }
      await tx.$executeRaw(Prisma.sql`
        UPDATE "adjuntos_chat" SET "subidaLeaseToken" = ${token}::uuid,
          "subidaLeaseHasta" = "fn_c3_ahora_utc"() + make_interval(secs => ${LEASE_HEREDADO_SEGUNDOS}::int),
          "subidaLeaseVersion" = "subidaLeaseVersion" + 1
        WHERE "id" = ${f.id}`)
      const [m] = await tx.$queryRaw<Array<{ imagenUrl: string | null; archivoUrl: string | null; archivoTipo: string | null; archivoNombre: string | null }>>(Prisma.sql`
        SELECT "imagenUrl", "archivoUrl", "archivoTipo", "archivoNombre" FROM "chat_mensajes" WHERE "id" = ${f.mensajeOrigenId}`)
      return m ?? null
    })
    if (inicio === "descartado") {
      r.descartados++
      continue
    }
    if (!inicio) continue

    // Paso 2b: copia privada verificada, sin recodificar.
    const esPdf = f.tipo === "pdf"
    const url = esPdf ? inicio.archivoUrl : inicio.imagenUrl
    const valida = url ? (esPdf ? validateChatPdfUrl(url, f.pedidoId) : validateChatImageUrl(url, f.pedidoId)) : null
    let bytes: Uint8Array | null = null
    if (valida?.ok) {
      const obtenido = await resolveAdjuntoBytes({ url: valida.value, kind: esPdf ? "pdf" : "imagen", nombreDescarga: "evidencia" }).catch(() => null)
      bytes = obtenido?.bytes ?? null
    }
    const mime = bytes && bytes.length > 0 ? mimePorFirma(bytes) : null
    if (!bytes || !mime || (mime === "application/pdf") !== esPdf) {
      r.fallidos++
      await liberar(f.id, token)
      continue
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    let copiado = false
    try {
      await almacen.put({ storageKey: f.storageKey, bytes, mimeType: mime }).catch(() => undefined)
      await almacen.get({ storageKey: f.storageKey, sha256, maxBytes: bytes.length })
      copiado = true
    } catch {
      copiado = false
    }
    if (!copiado) {
      r.fallidos++
      await liberar(f.id, token)
      continue
    }

    // Paso 3: vínculo, limpieza de las URL del mensaje y job del objeto público, en una transacción.
    const ok = await db.$transaction(async (tx) => {
      await bloquearPedidos(tx, [f.pedidoId])
      const n = await tx.$executeRaw(Prisma.sql`
        UPDATE "adjuntos_chat" SET "estado" = 'vinculado', "sha256" = ${sha256}, "bytes" = ${bytes.length},
          "bytesReservados" = ${bytes.length}, "mimeType" = ${mime}, "subidoEn" = "fn_c3_ahora_utc"(),
          "mensajeId" = "mensajeOrigenId", "vinculadoEn" = "fn_c3_ahora_utc"(),
          "nombrePresentacion" = ${esPdf ? nombrePdf(inicio.archivoNombre) : null},
          "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL, "leaseTokenPresentado" = ${token}::uuid
        WHERE "id" = ${f.id} AND "estado" = 'pendiente' AND "subidaLeaseToken" = ${token}::uuid
          AND "subidaLeaseHasta" > "fn_c3_ahora_utc"()`)
      if (n !== 1) return false
      const [m] = await tx.$queryRaw<Array<{ pedidoId: string; imagenUrl: string | null; archivoUrl: string | null }>>(Prisma.sql`
        SELECT "pedidoId", "imagenUrl", "archivoUrl" FROM "chat_mensajes" WHERE "id" = ${f.mensajeOrigenId} FOR UPDATE`)
      if (m) await queueChatAttachmentDeletionJobs(tx, resolveChatAttachmentDeletionTargets(m))
      await tx.$executeRaw(Prisma.sql`
        UPDATE "chat_mensajes" SET "imagenUrl" = NULL, "archivoUrl" = NULL, "archivoNombre" = NULL, "archivoTipo" = NULL
        WHERE "id" = ${f.mensajeOrigenId}`)
      await invalidarRevision(tx, [f.pedidoId])
      return true
    })
    if (ok) r.migrados++
    else r.fallidos++
  }
  return r
}

async function liberar(adjuntoId: string, token: string): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    UPDATE "adjuntos_chat" SET "subidaLeaseToken" = NULL, "subidaLeaseHasta" = NULL, "leaseTokenPresentado" = ${token}::uuid
    WHERE "id" = ${adjuntoId} AND "subidaLeaseToken" = ${token}::uuid`).catch(() => undefined)
}

/** Heredados pendientes cuya retención ya no está en efecto (incluidos los que agotaron intentos): descartado + job. */
export async function descartarHeredadosSinRetencion(limite = 100): Promise<number> {
  const filas = await db.$queryRaw<FilaHeredado[]>(Prisma.sql`
    SELECT "id", "pedidoId", "mensajeOrigenId", "storageKey", "tipo" FROM "adjuntos_chat"
    WHERE "origen" = 'heredado' AND "estado" = 'pendiente'
      AND ("subidaLeaseHasta" IS NULL OR "subidaLeaseHasta" <= "fn_c3_ahora_utc"())
      AND NOT "fn_c3_cubierto"("pedidoId", "mensajeOrigenId", "id")
    ORDER BY "creadoEn" LIMIT ${limite}`)
  let n = 0
  for (const f of filas) {
    await db.$transaction(async (tx) => {
      await bloquearPedidos(tx, [f.pedidoId])
      const [fila] = await tx.$queryRaw<Array<{ estado: string }>>(Prisma.sql`SELECT "estado" FROM "adjuntos_chat" WHERE "id" = ${f.id} FOR UPDATE`)
      if (fila?.estado !== "pendiente" || (await cubierto(tx, f))) return
      await descartarEn(tx, f.id, null)
      n++
    })
  }
  return n
}
