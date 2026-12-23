/// <reference types="bun-types" />

import { Prisma } from "@prisma/client"
import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"
import {
  ANONYMIZED_REVIEW_CLIENT_NAME,
  CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS,
  CLIENT_ACCOUNT_DELETION_TERMINAL_STATES,
  ClientAccountDeletionConflictError,
  ClientAccountDeletionNewOrderError,
  ClientHasActiveOrdersError,
  deleteClientAccountInTransaction,
  isPedidoTerminalForClientAccountDeletion,
  retryClientAccountDeletion,
} from "./client-account-deletion"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "./chat-attachment-deletion"

type Call = { model: string; operation: string; args?: unknown }

// P2-T04 MODEL_S1: the early Cliente row lock is now the literal first
// operation of every transaction — tracked here as a top-level "cliente.
// $queryRaw" call, distinct from any model-namespaced operation. Every mock
// `tx` below must expose `$queryRaw` as a tagged-template function.
type MensajeDelCliente = { id: string; pedidoId: string; adjuntoId: string | null; adjuntoEstado: string | null }
// T7-F19-C6 etapa 2: pedidos asociados a la cuenta por mensajes o subidas (con otro titular); por defecto ninguno.
type OpcionesRaw = { mensajesDelCliente?: MensajeDelCliente[]; asociados?: (lectura: number) => string[] }

function queryRawMock(calls: Call[], opts: OpcionesRaw = {}) {
  return async (strings: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) => {
    if (esSentenciaPrisma(strings)) return consultaRawMock(calls, strings, opts)
    calls.push({ model: "cliente", operation: "$queryRaw", args: { strings: [...strings], values } })
    return [] as Array<{ id: string }>
  }
}

// F-C3-12: desde F19-C3-A1 el borrado también consulta con `Prisma.sql` (mensajes del Cliente con su adjunto, hora
// de evidencia, retenciones y subidas pendientes) y escribe con `$executeRaw` (subidas sin lease, adjuntos a
// eliminando y sus jobs). El mock reconoce cada sentencia por su tabla, la registra como "raw.<operación>" y responde
// lo mínimo que el código espera; cualquier sentencia desconocida falla en vez de pasar en silencio.
// `Prisma.Sql` es sólo un tipo en esta versión: se reconoce por su forma (texto y valores, no un arreglo de plantilla).
function esSentenciaPrisma(x: unknown): x is Prisma.Sql {
  return typeof x === "object" && x !== null && !Array.isArray(x) && typeof (x as { sql?: unknown }).sql === "string" && Array.isArray((x as { values?: unknown }).values)
}

function operacionRaw(sql: Prisma.Sql): string {
  const texto = sql.sql
  if (texto.includes("FROM \"pedidos\" WHERE \"id\" = ? FOR UPDATE")) return "pedidos.bloquear"
  // T7-F19-C6 etapa 2: pedidos asociados a la cuenta por mensajes o subidas, aunque tengan otro titular.
  if (texto.includes("SELECT \"pedidoId\" FROM \"chat_mensajes\" WHERE \"clienteId\" = ?")) return "pedidos.asociados"
  if (texto.includes("fn_c3_inicio_tx_utc")) return "evidencia.ahora"
  if (texto.includes("FROM \"chat_mensajes\" m")) return "chat_mensajes.delCliente"
  if (texto.includes("FROM \"retenciones_pedido\"")) return "retenciones_pedido.select"
  if (texto.includes("FROM \"retenciones_elementos\"")) return "retenciones_elementos.select"
  if (texto.includes("SELECT \"id\" FROM \"adjuntos_chat\"")) return "adjuntos_chat.pendientesDelCliente"
  if (texto.includes("SET \"estado\" = 'rechazado'")) return "adjuntos_chat.rechazarSinLease"
  if (texto.includes("SET \"estado\" = 'eliminando'")) return "adjuntos_chat.eliminando"
  if (texto.includes("SET \"estado\" = 'descartado'")) return "adjuntos_chat.descartar"
  if (texto.includes("INSERT INTO \"chat_attachment_deletion_jobs\"")) return "chat_attachment_deletion_jobs.encolar"
  throw new Error(`sentencia raw no prevista por el mock: ${texto.slice(0, 80)}`)
}

const AHORA_EVIDENCIA_MOCK = new Date("2026-12-16T00:00:00.000Z")

async function consultaRawMock(calls: Call[], sql: Prisma.Sql, opts: OpcionesRaw = {}): Promise<unknown[]> {
  const operation = operacionRaw(sql)
  calls.push({ model: "raw", operation, args: { sql: sql.sql, values: sql.values } })
  if (operation === "evidencia.ahora") return [{ ahora: AHORA_EVIDENCIA_MOCK }]
  if (operation === "pedidos.bloquear") return [{ entregadoFecha: null, canceladoFecha: null }]
  if (operation === "chat_mensajes.delCliente") return opts.mensajesDelCliente ?? []
  if (operation === "pedidos.asociados") {
    const lectura = calls.filter((c) => c.operation === "pedidos.asociados").length
    return (opts.asociados?.(lectura) ?? []).map((pedidoId) => ({ pedidoId }))
  }
  return []
}

function indiceConsultaDelCliente(calls: Call[]): number {
  return calls.findIndex((c) => c.model === "raw" && c.operation === "chat_mensajes.delCliente")
}

function executeRawMock(calls: Call[]) {
  return async (sql: unknown) => {
    if (!esSentenciaPrisma(sql)) throw new Error("$executeRaw sólo se usa con Prisma.sql")
    const operation = operacionRaw(sql)
    calls.push({ model: "raw", operation, args: { sql: sql.sql, values: sql.values } })
    return 0
  }
}

// Shared `pedido` mock: the guard (`findFirst`), the pedidoId capture
// (`findMany`), the PII sanitizer (`updateMany`), and — new in P2-T04 —
// `update`, used exactly once per distinct pedido whose Chat history was
// actually sanitized (chatRevision increment).
function pedidoMock(
  calls: Call[],
  opts: { findFirstResult?: { id: string } | null; findManyResult?: Array<{ id: string }> } = {},
) {
  return {
    findFirst: async (args?: unknown) => {
      calls.push({ model: "pedido", operation: "findFirst", args })
      return opts.findFirstResult ?? null
    },
    findMany: async (args?: unknown) => {
      calls.push({ model: "pedido", operation: "findMany", args })
      return opts.findManyResult ?? []
    },
    updateMany: async (args?: unknown) => {
      calls.push({ model: "pedido", operation: "updateMany", args })
      return { count: 1 }
    },
    update: async (args?: unknown) => {
      calls.push({ model: "pedido", operation: "update", args })
      return { id: (args as { where: { id: string } }).where.id }
    },
  }
}

// Mock base compartido de `tx` para los describe blocks B0/B0.2B0/B0.2B1/C/D1
// preexistentes: ninguno de esos tests ejercita mensajes con adjunto, así
// que `chatMensaje.findMany` siempre resuelve `[]` y
// `chatAttachmentDeletionJob.createMany` nunca llega a invocarse
// (`queueChatAttachmentDeletionJobs` corta antes si `targets.length === 0`).
// 19-B0.2E1: se agregan `notificacion.deleteMany`/`updateMany` (uno por cada
// tipo en NOTIFICATION_TYPES_WITH_CLIENT_PII) y `clienteBloqueado.updateMany`
// — ninguno de esos tests preexistentes verifica su contenido, sólo necesitan
// no lanzar. P2-T04: `chatMensaje.updateManyAndReturn` reemplaza el primer
// `updateMany` de contenido (el segundo, de "red de seguridad", sigue siendo
// `updateMany`) — por defecto resuelve `[]` (ningún mensaje sanitizado, por
// lo tanto cero bumps de `pedido.update`), configurable vía `sanitizedResult`.
function baseChatMocks(calls: Call[], opts: { sanitizedResult?: Array<{ id: string; pedidoId: string }> } = {}) {
  return {
    chatMensaje: {
      findMany: async (args?: unknown) => {
        calls.push({ model: "chatMensaje", operation: "findMany", args })
        return []
      },
      updateManyAndReturn: async (args?: unknown) => {
        calls.push({ model: "chatMensaje", operation: "updateManyAndReturn", args })
        return opts.sanitizedResult ?? []
      },
      updateMany: async (args?: unknown) => {
        calls.push({ model: "chatMensaje", operation: "updateMany", args })
        return { count: 0 }
      },
    },
    chatAttachmentDeletionJob: {
      createMany: async (args?: unknown) => {
        calls.push({ model: "chatAttachmentDeletionJob", operation: "createMany", args })
        return { count: 0 }
      },
    },
    notificacion: {
      deleteMany: async (args?: unknown) => {
        calls.push({ model: "notificacion", operation: "deleteMany", args })
        return { count: 0 }
      },
      updateMany: async (args?: unknown) => {
        calls.push({ model: "notificacion", operation: "updateMany", args })
        return { count: 0 }
      },
    },
    clienteBloqueado: {
      updateMany: async (args?: unknown) => {
        calls.push({ model: "clienteBloqueado", operation: "updateMany", args })
        return { count: 0 }
      },
    },
  }
}

const ROOT = process.cwd()
const read = (relativePath: string) =>
  readFileSync(join(ROOT, ...relativePath.split("/")), "utf8").replace(/\r\n/g, "\n")
const migrationPath = "prisma/migrations/20260807010000_preserve_reviews_on_client_deletion/migration.sql"

function serializationConflict() {
  return new Prisma.PrismaClientKnownRequestError("serializable test conflict", {
    code: "P2034",
    clientVersion: Prisma.prismaVersion.client,
  })
}

function clientAlreadyDeletedConflict() {
  return new Prisma.PrismaClientKnownRequestError("client already deleted test conflict", {
    code: "P2025",
    clientVersion: Prisma.prismaVersion.client,
  })
}

describe("19-B0.1 — schema y migración estáticos", () => {
  const schema = read("prisma/schema.prisma")
  const migration = read(migrationPath)

  test("Resena permite desvincular Cliente sin alterar pedido ni expediente", () => {
    expect(schema).toContain("clienteId        String?")
    expect(schema).toContain("cliente             Cliente?                   @relation(fields: [clienteId], references: [id], onDelete: SetNull)")
    expect(schema).toContain("pedidoId         String    @unique")
    expect(schema).toContain("@@unique([id, negocioId])")
    expect(schema).toContain("fields: [resenaId, negocioId], references: [id, negocioId], onDelete: Restrict")
  })

  test("la migración cambia solo la FK Cliente/Resena y la nulabilidad", () => {
    expect(migration).toContain('ALTER TABLE "resenas" DROP CONSTRAINT "resenas_clienteId_fkey"')
    expect(migration).toContain('ALTER TABLE "resenas" ALTER COLUMN "clienteId" DROP NOT NULL')
    expect(migration).toContain('FOREIGN KEY ("clienteId") REFERENCES "clientes"("id") ON DELETE SET NULL ON UPDATE CASCADE')
    expect(migration).not.toMatch(/DROP\s+TABLE/i)
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i)
    expect(migration).not.toMatch(/\bTRUNCATE\b/i)
    expect(migration).not.toContain("solicitudes_revision_resena_resenaId_negocioId_fkey")
    expect(migration).not.toContain("pedidoId")
    expect(migration).not.toContain("estadoModeracion")
  })

  test("P2-T04: chatRevision es aditivo (Int @default(0)) y el índice de historial existe", () => {
    expect(schema).toContain("chatRevision Int @default(0)")
    expect(schema).toContain("@@index([pedidoId, fecha])")
    const p2t04Migration = read(
      "prisma/migrations/20260823180000_add_chat_revision_and_history_index/migration.sql",
    )
    expect(p2t04Migration).toContain('ALTER TABLE "pedidos" ADD COLUMN     "chatRevision" INTEGER NOT NULL DEFAULT 0')
    expect(p2t04Migration).toContain('CREATE INDEX "chat_mensajes_pedidoId_fecha_idx" ON "chat_mensajes"("pedidoId", "fecha")')
    expect(p2t04Migration).not.toMatch(/DROP\s+TABLE/i)
    expect(p2t04Migration).not.toMatch(/\bDELETE\s+FROM\b/i)
    expect(p2t04Migration).not.toMatch(/\bTRUNCATE\b/i)
    expect(p2t04Migration).not.toMatch(/\bUPDATE\s+"/i)
  })
})

describe("19-B0.1 — core de eliminación de cuenta", () => {
  test("anonimiza reseñas antes de desvincular y borrar la cuenta", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    expect(calls.map(({ model, operation }) => `${model}.${operation}`)).toEqual([
      // T7-F19-C6 etapa 2 (H-C6-06): pedidos de la cuenta → fila Cliente → relectura → guard.
      "pedido.findMany",
      "raw.pedidos.asociados",
      "cliente.$queryRaw",
      "pedido.findMany",
      "raw.pedidos.asociados",
      "pedido.findFirst",
      "resena.updateMany",
      "pedido.updateMany",
      // F19-C3-A1: mensajes del Cliente con su adjunto y hora de evidencia para la regla de retención.
      "raw.chat_mensajes.delCliente",
      "raw.evidencia.ahora",
      "chatMensaje.findMany",
      // F19-C3-A1: subidas del Cliente sin lease vigente (cerradas) y pendientes (descartadas).
      "raw.adjuntos_chat.rechazarSinLease",
      "raw.adjuntos_chat.pendientesDelCliente",
      // Saneamiento de contenido y, aparte, enmascarado de los retenidos.
      "chatMensaje.updateManyAndReturn",
      "chatMensaje.updateManyAndReturn",
      "chatMensaje.updateMany",
      "notificacion.deleteMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "passwordResetToken.deleteMany",
      "denuncia.updateMany",
      "clienteBloqueado.updateMany",
      "favorito.deleteMany",
      "direccion.deleteMany",
      "cliente.delete",
    ])
    expect(calls[0].args).toEqual({ where: { clienteId: "cliente-test" }, select: { id: true } })
    expect(calls[3].args).toEqual({ where: { clienteId: "cliente-test" }, select: { id: true } })
    // Los dos pedidos.asociados van parametrizados: el clienteId nunca en el texto.
    for (const i of [1, 4]) {
      expect(calls[i].operation).toBe("pedidos.asociados")
      expect((calls[i].args as { values: unknown[] }).values).toEqual(["cliente-test", "cliente-test", "cliente-test"])
      expect((calls[i].args as { sql: string }).sql).not.toContain("cliente-test")
    }
    expect(calls[5].args).toEqual({
      where: { clienteId: "cliente-test", estado: { notIn: ["entregado", "cancelado"] } },
      select: { id: true },
    })
    expect(calls[6].args).toEqual({
      where: { clienteId: "cliente-test" },
      data: { clienteId: null, clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME },
    })
    expect(calls[7].args).toEqual({
      where: { clienteId: "cliente-test" },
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
    const passwordResetCall = calls.find((c) => c.model === "passwordResetToken")
    expect(passwordResetCall?.args).toEqual({
      where: { userId: "cliente-test", userType: "cliente" },
    })
    const denunciaCall = calls.find((c) => c.model === "denuncia")
    expect(denunciaCall?.args).toEqual({
      where: { clienteId: "cliente-test" },
      data: { clienteId: null, clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME },
    })
  })

  test("reintenta P2034 acotadamente y clasifica el agotamiento como conflicto", async () => {
    let attempts = 0
    await expect(
      retryClientAccountDeletion(async () => {
        attempts += 1
        if (attempts < CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS) throw serializationConflict()
        return "ok"
      }),
    ).resolves.toBe("ok")
    expect(attempts).toBe(CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS)

    attempts = 0
    await expect(
      retryClientAccountDeletion(async () => {
        attempts += 1
        throw serializationConflict()
      }),
    ).rejects.toBeInstanceOf(ClientAccountDeletionConflictError)
    expect(attempts).toBe(CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS)
  })

  test("clasifica P2025 solo en el delete final y no lo reintenta", async () => {
    const operation = async () => ({ count: 1 })
    const tx = {
      $queryRaw: queryRawMock([]),
      $executeRaw: executeRawMock([]),
      resena: { updateMany: operation },
      pedido: { findFirst: async () => null, findMany: async () => [], updateMany: operation, update: operation },
      chatMensaje: { findMany: async () => [], updateManyAndReturn: async () => [], updateMany: operation },
      chatAttachmentDeletionJob: { createMany: operation },
      notificacion: { deleteMany: operation, updateMany: operation },
      clienteBloqueado: { updateMany: operation },
      passwordResetToken: { deleteMany: operation },
      denuncia: { updateMany: operation },
      favorito: { deleteMany: operation },
      direccion: { deleteMany: operation },
      cliente: { delete: async () => { throw clientAlreadyDeletedConflict() } },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(
      ClientAccountDeletionConflictError,
    )

    let attempts = 0
    await expect(
      retryClientAccountDeletion(async () => {
        attempts += 1
        throw new ClientAccountDeletionConflictError()
      }),
    ).rejects.toBeInstanceOf(ClientAccountDeletionConflictError)
    expect(attempts).toBe(1)
  })

  test("la ruta usa el core y no borra físicamente reseñas", () => {
    const route = read("src/app/api/cliente/cuenta/route.ts")
    expect(route).toContain(
      'import {\n  ClientAccountDeletionConflictError,\n  ClientHasActiveOrdersError,\n  deleteClientAccount,\n} from "@/lib/client-account-deletion"',
    )
    expect(route).toContain("await deleteClientAccount(clienteId)")
    expect(route).not.toContain("resena.deleteMany")
    expect(route).toContain("ClientAccountDeletionConflictError")
    expect(route).toContain("status: 409")
  })
})

describe("19-B0.2B0 — terminalidad de Pedido para el guard de eliminación", () => {
  test("CLIENT_ACCOUNT_DELETION_TERMINAL_STATES es exactamente entregado y cancelado", () => {
    expect([...CLIENT_ACCOUNT_DELETION_TERMINAL_STATES]).toEqual(["entregado", "cancelado"])
  })

  test("entregado y cancelado son terminales", () => {
    expect(isPedidoTerminalForClientAccountDeletion("entregado")).toBe(true)
    expect(isPedidoTerminalForClientAccountDeletion("cancelado")).toBe(true)
  })

  test("todo estado no terminal (incluido uno desconocido/futuro) bloquea por defecto", () => {
    for (const estado of [
      "recibido",
      "preparando",
      "en_camino",
      "listo_para_retirar",
      "confirmado",
      "un-estado-futuro-desconocido",
    ]) {
      expect(isPedidoTerminalForClientAccountDeletion(estado)).toBe(false)
    }
  })

  test("la ruta mapea ClientHasActiveOrdersError a 409 con code CLIENT_HAS_ACTIVE_ORDERS y mensaje sin PII", () => {
    const route = read("src/app/api/cliente/cuenta/route.ts")
    expect(route).toContain("ClientHasActiveOrdersError")
    expect(route).toContain("CLIENT_HAS_ACTIVE_ORDERS")
    expect(route).toContain("Tenés un pedido en curso. Podrás eliminar tu cuenta cuando finalice.")
  })
})

describe("19-B0.2B0 — deleteClientAccountInTransaction: guard de pedidos activos (mock)", () => {
  function txWithPedidoLookup(findFirstResult: { id: string } | null) {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async () => {
      calls.push({ model, operation: name })
      return { count: 0 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: {
        findFirst: async () => {
          calls.push({ model: "pedido", operation: "findFirst" })
          return findFirstResult
        },
        findMany: async () => {
          calls.push({ model: "pedido", operation: "findMany" })
          return []
        },
        updateMany: operation("pedido", "updateMany"),
        update: operation("pedido", "update"),
      },
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient
    return { tx, calls }
  }

  test("si existe un pedido activo, rechaza con ClientHasActiveOrdersError después de adquirir el lock, sin escribir nada", async () => {
    const { tx, calls } = txWithPedidoLookup({ id: "pedido-activo" })
    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(
      ClientHasActiveOrdersError,
    )
    expect(calls).toEqual([
      { model: "pedido", operation: "findMany" },
      { model: "raw", operation: "pedidos.asociados", args: expect.anything() },
      { model: "cliente", operation: "$queryRaw", args: expect.anything() },
      { model: "pedido", operation: "findMany" },
      { model: "raw", operation: "pedidos.asociados", args: expect.anything() },
      { model: "pedido", operation: "findFirst" },
    ])
  })

  test("sin pedidos activos, procede con la secuencia completa de eliminación", async () => {
    const { tx, calls } = txWithPedidoLookup(null)
    await deleteClientAccountInTransaction(tx, "cliente-test")
    expect(calls.map(({ model, operation }) => `${model}.${operation}`)).toEqual([
      // T7-F19-C6 etapa 2 (H-C6-06): pedidos de la cuenta → fila Cliente → relectura → guard.
      "pedido.findMany",
      "raw.pedidos.asociados",
      "cliente.$queryRaw",
      "pedido.findMany",
      "raw.pedidos.asociados",
      "pedido.findFirst",
      "resena.updateMany",
      "pedido.updateMany",
      // F19-C3-A1: mensajes del Cliente con su adjunto y hora de evidencia para la regla de retención.
      "raw.chat_mensajes.delCliente",
      "raw.evidencia.ahora",
      "chatMensaje.findMany",
      // F19-C3-A1: subidas del Cliente sin lease vigente (cerradas) y pendientes (descartadas).
      "raw.adjuntos_chat.rechazarSinLease",
      "raw.adjuntos_chat.pendientesDelCliente",
      // Saneamiento de contenido y, aparte, enmascarado de los retenidos.
      "chatMensaje.updateManyAndReturn",
      "chatMensaje.updateManyAndReturn",
      "chatMensaje.updateMany",
      "notificacion.deleteMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "notificacion.updateMany",
      "passwordResetToken.deleteMany",
      "denuncia.updateMany",
      "clienteBloqueado.updateMany",
      "favorito.deleteMany",
      "direccion.deleteMany",
      "cliente.delete",
    ])
  })
})

describe("19-B0.2B1 — anonimización estructurada de Pedido + cleanup de PasswordResetToken (mock)", () => {
  test("pedido.updateMany sanitiza exactamente los campos estructurados de PII, preservando el resto", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    const pedidoUpdate = calls.find((c) => c.model === "pedido" && c.operation === "updateMany")
    expect(pedidoUpdate?.args).toEqual({
      where: { clienteId: "cliente-test" },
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
    // Campos financieros/operativos/de historial no aparecen en absoluto en
    // el payload — nunca se tocan. `notas` sí se toca deliberadamente
    // (19-B0.2D1) — se prueba en el describe dedicado más abajo.
    const dataKeys = Object.keys((pedidoUpdate?.args as { data: object }).data)
    for (const untouched of [
      "total",
      "totalProductos",
      "tarifaServicio",
      "precioDelivery",
      "metodoEntrega",
      "metodoPago",
      "estado",
      "negocioId",
      "deudaAcumulada",
      "canceladoMotivo",
      "items",
      "chatRevision",
    ]) {
      expect(dataKeys).not.toContain(untouched)
    }
  })

  test("passwordResetToken.deleteMany se acota a userId + userType cliente, ocurre después del guard y antes de cliente.delete", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: {
        findFirst: async (args?: unknown) => {
          calls.push({ model: "pedido", operation: "findFirst", args })
          return null
        },
        findMany: async () => [],
        updateMany: operation("pedido", "updateMany"),
        update: operation("pedido", "update"),
      },
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    const order = calls.map((c) => `${c.model}.${c.operation}`)
    expect(order.slice(0, 4)).toEqual(["raw.pedidos.asociados", "cliente.$queryRaw", "raw.pedidos.asociados", "pedido.findFirst"])
    // (Este mock no registra los findMany de los pedidos; el orden completo lo fija "orden global de bloqueos".)
    expect(order.indexOf("passwordResetToken.deleteMany")).toBeGreaterThan(order.indexOf("pedido.findFirst"))
    expect(order.indexOf("passwordResetToken.deleteMany")).toBeLessThan(order.indexOf("cliente.delete"))

    const tokenDelete = calls.find((c) => c.model === "passwordResetToken")
    expect(tokenDelete?.args).toEqual({ where: { userId: "cliente-test", userType: "cliente" } })
  })

  test("si el guard bloquea por pedido activo, ni pedido.updateMany ni passwordResetToken.deleteMany se ejecutan", async () => {
    const calls: string[] = []
    const operation = (label: string) => async () => {
      calls.push(label)
      return { count: 1 }
    }
    const tx = {
      $queryRaw: async (sql: unknown) => {
        calls.push(esSentenciaPrisma(sql) ? "raw.pedidos.asociados" : "cliente.$queryRaw")
        return []
      },
      resena: { updateMany: operation("resena.updateMany") },
      pedido: {
        findFirst: async () => ({ id: "pedido-activo" }),
        findMany: async () => {
          calls.push("pedido.findMany")
          return []
        },
        updateMany: operation("pedido.updateMany"),
        update: operation("pedido.update"),
      },
      chatMensaje: {
        findMany: operation("chatMensaje.findMany"),
        updateManyAndReturn: operation("chatMensaje.updateManyAndReturn"),
        updateMany: operation("chatMensaje.updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob.createMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken.deleteMany") },
      denuncia: { updateMany: operation("denuncia.updateMany") },
      favorito: { deleteMany: operation("favorito.deleteMany") },
      direccion: { deleteMany: operation("direccion.deleteMany") },
      cliente: { delete: operation("cliente.delete") },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(
      ClientHasActiveOrdersError,
    )
    // El lock temprano ya corrió (es la primera operación, antes del
    // guard) — pero nada más se ejecutó.
    expect(calls).toEqual(["pedido.findMany", "raw.pedidos.asociados", "cliente.$queryRaw", "pedido.findMany", "raw.pedidos.asociados"])
  })
})

describe("19-B0.2C — Denuncia: pseudonimización + FK SetNull (mock)", () => {
  test("denuncia.updateMany pseudonimiza clienteId/clienteNombre, después de passwordResetToken y antes de favorito/cliente.delete", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    const order = calls.map((c) => `${c.model}.${c.operation}`)
    expect(order.indexOf("denuncia.updateMany")).toBeGreaterThan(order.indexOf("passwordResetToken.deleteMany"))
    expect(order.indexOf("denuncia.updateMany")).toBeLessThan(order.indexOf("favorito.deleteMany"))
    expect(order.indexOf("denuncia.updateMany")).toBeLessThan(order.indexOf("cliente.delete"))

    const denunciaUpdate = calls.find((c) => c.model === "denuncia")
    expect(denunciaUpdate?.args).toEqual({
      where: { clienteId: "cliente-test" },
      data: { clienteId: null, clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME },
    })
  })

  test("si el guard bloquea por pedido activo, denuncia.updateMany tampoco se ejecuta", async () => {
    const calls: string[] = []
    const operation = (label: string) => async () => {
      calls.push(label)
      return { count: 1 }
    }
    const tx = {
      $queryRaw: async (sql: unknown) => {
        calls.push(esSentenciaPrisma(sql) ? "raw.pedidos.asociados" : "cliente.$queryRaw")
        return []
      },
      resena: { updateMany: operation("resena.updateMany") },
      pedido: {
        findFirst: async () => ({ id: "pedido-activo" }),
        findMany: async () => {
          calls.push("pedido.findMany")
          return []
        },
        updateMany: operation("pedido.updateMany"),
        update: operation("pedido.update"),
      },
      chatMensaje: {
        findMany: operation("chatMensaje.findMany"),
        updateManyAndReturn: operation("chatMensaje.updateManyAndReturn"),
        updateMany: operation("chatMensaje.updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob.createMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken.deleteMany") },
      denuncia: { updateMany: operation("denuncia.updateMany") },
      favorito: { deleteMany: operation("favorito.deleteMany") },
      direccion: { deleteMany: operation("direccion.deleteMany") },
      cliente: { delete: operation("cliente.delete") },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(
      ClientHasActiveOrdersError,
    )
    expect(calls).toEqual(["pedido.findMany", "raw.pedidos.asociados", "cliente.$queryRaw", "pedido.findMany", "raw.pedidos.asociados"])
  })

  test("schema y migración: FK de Denuncia pasa de Cascade a SetNull, columna nullable, sin tocar datos", () => {
    const schema = read("prisma/schema.prisma")
    const migration = read(
      "prisma/migrations/20260810000000_preserve_denuncia_on_client_delete/migration.sql",
    )

    expect(schema).toContain("clienteId     String?\n  negocioId     String\n")
    expect(schema).toContain("cliente Cliente? @relation(fields: [clienteId], references: [id], onDelete: SetNull)")

    expect(migration).toContain('ALTER TABLE "denuncias" DROP CONSTRAINT "denuncias_clienteId_fkey"')
    expect(migration).toContain('ALTER TABLE "denuncias" ALTER COLUMN "clienteId" DROP NOT NULL')
    expect(migration).toContain('FOREIGN KEY ("clienteId") REFERENCES "clientes"("id") ON DELETE SET NULL ON UPDATE CASCADE')
    expect(migration).not.toMatch(/DROP\s+TABLE/i)
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i)
    expect(migration).not.toMatch(/\bTRUNCATE\b/i)
    expect(migration).not.toMatch(/\bUPDATE\s+"denuncias"/i)
  })
})

describe("19-B0.2D1 — Chat + Pedido.notas + outbox de adjuntos (mock)", () => {
  test("pedido.updateMany incluye notas:null junto al resto de campos B1", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    const pedidoUpdate = calls.find((c) => c.model === "pedido" && c.operation === "updateMany")
    expect((pedidoUpdate?.args as { data: Record<string, unknown> }).data.notas).toBeNull()
  })

  test("chatMensaje.updateManyAndReturn de contenido se acota a clienteId + remitente='cliente', con el sentinel exacto y select pedidoId", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls, { mensajesDelCliente: [{ id: "m-cliente-1", pedidoId: "p-1", adjuntoId: null, adjuntoEstado: null }] }),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      chatMensaje: {
        findMany: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "findMany", args })
          return []
        },
        updateManyAndReturn: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "updateManyAndReturn", args })
          return []
        },
        updateMany: operation("chatMensaje", "updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob", "createMany") },
      notificacion: { deleteMany: operation("notificacion", "deleteMany"), updateMany: operation("notificacion", "updateMany") },
      clienteBloqueado: { updateMany: operation("clienteBloqueado", "updateMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    const [chatSanitize, chatMaskRetained] = calls.filter((c) => c.model === "chatMensaje" && c.operation === "updateManyAndReturn")
    const chatUpdates = calls.filter((c) => c.model === "chatMensaje" && c.operation === "updateMany")
    expect(chatUpdates).toHaveLength(1)

    // F19-C3-A1: los mensajes salen de una consulta acotada al Cliente y a remitente="cliente".
    const delCliente = calls.find((c) => c.model === "raw" && c.operation === "chat_mensajes.delCliente")
    const consulta = delCliente?.args as { sql: string; values: unknown[] }
    expect(consulta.sql).toContain("m.\"clienteId\" = ?")
    expect(consulta.sql).toContain("m.\"remitente\" = 'cliente'")
    expect(consulta.sql).toContain("m.\"borradoConClienteId\" = ? AND m.\"enmascaradoEn\" IS NULL")
    expect(consulta.values).toEqual(["cliente-test", "cliente-test"])

    // Sanitiza contenido, sólo remitente="cliente" y sólo los mensajes no retenidos — vía updateManyAndReturn —
    // con la marca explícita de enmascarado de C3-C (M82).
    expect(chatSanitize?.args).toEqual({
      where: { id: { in: ["m-cliente-1"] }, remitente: "cliente", OR: [{ clienteId: "cliente-test" }, { borradoConClienteId: "cliente-test" }] },
      data: {
        clienteId: null,
        texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT,
        imagenUrl: null,
        archivoUrl: null,
        archivoNombre: null,
        archivoTipo: null,
        enmascaradoEn: AHORA_EVIDENCIA_MOCK,
      },
      select: { pedidoId: true },
    })
    // Sin retención vigente, el conjunto de retenidos es vacío: el segundo paso no conserva ningún contenido.
    expect(chatMaskRetained?.args).toEqual({
      where: { id: { in: [] }, remitente: "cliente", OR: [{ clienteId: "cliente-test" }, { borradoConClienteId: "cliente-test" }] },
      data: { clienteId: null, enmascaradoEn: AHORA_EVIDENCIA_MOCK },
      select: { pedidoId: true },
    })
    expect(DELETED_CLIENT_CHAT_MESSAGE_TEXT).toBe("Mensaje no disponible")

    // El segundo updateMany (red de seguridad) sigue siendo updateMany
    // simple, nunca toca texto/adjuntos — filtro complementario.
    expect(chatUpdates[0].args).toEqual({
      where: { clienteId: "cliente-test", NOT: { remitente: "cliente" } },
      data: { clienteId: null },
    })
  })

  test("el findMany de attachments se filtra por clienteId + remitente='cliente' + algún adjunto no nulo, y ocurre antes de sanitizar", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls, { mensajesDelCliente: [{ id: "m-cliente-1", pedidoId: "p-1", adjuntoId: null, adjuntoEstado: null }] }),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      chatMensaje: {
        findMany: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "findMany", args })
          return []
        },
        updateManyAndReturn: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "updateManyAndReturn", args })
          return []
        },
        updateMany: operation("chatMensaje", "updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob", "createMany") },
      notificacion: { deleteMany: operation("notificacion", "deleteMany"), updateMany: operation("notificacion", "updateMany") },
      clienteBloqueado: { updateMany: operation("clienteBloqueado", "updateMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    const findMany = calls.find((c) => c.model === "chatMensaje" && c.operation === "findMany")
    // F19-C3-A1: el alcance clienteId + remitente="cliente" lo fija la consulta de mensajes del Cliente; el findMany
    // de adjuntos se limita a esos ids (menos los retenidos) con algún adjunto no nulo.
    const delCliente = calls.find((c) => c.model === "raw" && c.operation === "chat_mensajes.delCliente")
    const consulta = delCliente?.args as { sql: string; values: unknown[] }
    expect(consulta.sql).toContain("m.\"clienteId\" = ?")
    expect(consulta.sql).toContain("m.\"remitente\" = 'cliente'")
    expect(consulta.sql).toContain("m.\"borradoConClienteId\" = ? AND m.\"enmascaradoEn\" IS NULL")
    expect(consulta.values).toEqual(["cliente-test", "cliente-test"])
    expect(findMany?.args).toEqual({
      where: {
        id: { in: ["m-cliente-1"] },
        OR: [{ imagenUrl: { not: null } }, { archivoUrl: { not: null } }],
      },
      select: { pedidoId: true, imagenUrl: true, archivoUrl: true },
    })
    expect(indiceConsultaDelCliente(calls)).toBeLessThan(calls.findIndex((c) => c.model === "chatMensaje" && c.operation === "findMany"))

    const order = calls.map((c) => `${c.model}.${c.operation}`)
    const findManyIdx = order.indexOf("chatMensaje.findMany")
    const sanitizeIdx = order.indexOf("chatMensaje.updateManyAndReturn")
    expect(findManyIdx).toBeGreaterThanOrEqual(0)
    expect(findManyIdx).toBeLessThan(sanitizeIdx)
  })

  test("con mensajes de Cliente con adjunto, se encolan jobs en chatAttachmentDeletionJob.createMany dentro de la misma tx", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      chatMensaje: {
        findMany: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "findMany", args })
          const cloudName = process.env.CLOUDINARY_CLOUD_NAME || "demo"
          return [
            {
              pedidoId: "pedido-1",
              imagenUrl: `https://res.cloudinary.com/${cloudName}/image/upload/v1/chat/pedido-1/foto.jpg`,
              archivoUrl: null,
            },
          ]
        },
        updateManyAndReturn: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "updateManyAndReturn", args })
          return []
        },
        updateMany: operation("chatMensaje", "updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob", "createMany") },
      notificacion: { deleteMany: operation("notificacion", "deleteMany"), updateMany: operation("notificacion", "updateMany") },
      clienteBloqueado: { updateMany: operation("clienteBloqueado", "updateMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")

    const jobCreate = calls.find((c) => c.model === "chatAttachmentDeletionJob" && c.operation === "createMany")
    expect(jobCreate).toBeDefined()
    const args = jobCreate?.args as { data: Array<{ provider: string; resourceType: string; identifier: string }>; skipDuplicates: boolean }
    expect(args.skipDuplicates).toBe(true)
    expect(args.data).toEqual([{ provider: "cloudinary", resourceType: "image", identifier: "chat/pedido-1/foto" }])

    const order = calls.map((c) => `${c.model}.${c.operation}`)
    const jobIdx = order.indexOf("chatAttachmentDeletionJob.createMany")
    const sanitizeIdx = order.indexOf("chatMensaje.updateManyAndReturn")
    expect(jobIdx).toBeGreaterThan(order.indexOf("chatMensaje.findMany"))
    expect(jobIdx).toBeLessThan(sanitizeIdx)
  })

  test("si el guard bloquea por pedido activo, ni chatMensaje.findMany ni el outbox ni notas se ejecutan", async () => {
    const calls: string[] = []
    const operation = (label: string) => async () => {
      calls.push(label)
      return { count: 1 }
    }
    const tx = {
      $queryRaw: async (sql: unknown) => {
        calls.push(esSentenciaPrisma(sql) ? "raw.pedidos.asociados" : "cliente.$queryRaw")
        return []
      },
      resena: { updateMany: operation("resena.updateMany") },
      pedido: {
        findFirst: async () => ({ id: "pedido-activo" }),
        findMany: async () => {
          calls.push("pedido.findMany")
          return []
        },
        updateMany: operation("pedido.updateMany"),
        update: operation("pedido.update"),
      },
      chatMensaje: {
        findMany: operation("chatMensaje.findMany"),
        updateManyAndReturn: operation("chatMensaje.updateManyAndReturn"),
        updateMany: operation("chatMensaje.updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob.createMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken.deleteMany") },
      denuncia: { updateMany: operation("denuncia.updateMany") },
      favorito: { deleteMany: operation("favorito.deleteMany") },
      direccion: { deleteMany: operation("direccion.deleteMany") },
      cliente: { delete: operation("cliente.delete") },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(
      ClientHasActiveOrdersError,
    )
    expect(calls).toEqual(["pedido.findMany", "raw.pedidos.asociados", "cliente.$queryRaw", "pedido.findMany", "raw.pedidos.asociados"])
  })

  test("schema y migración: tabla outbox nueva, sin FK a Cliente/ChatMensaje, dedupe por provider+resourceType+identifier", () => {
    const schema = read("prisma/schema.prisma")
    const migration = read(
      "prisma/migrations/20260811000000_add_chat_attachment_deletion_outbox/migration.sql",
    )

    expect(schema).toContain("model ChatAttachmentDeletionJob {")
    const modelMatch = schema.match(/model ChatAttachmentDeletionJob \{[^}]*\}/)
    expect(modelMatch).not.toBeNull()
    const modelBody = modelMatch?.[0] ?? ""
    expect(modelBody).not.toContain("Cliente")
    expect(modelBody).not.toContain("ChatMensaje")

    expect(migration).toContain('CREATE TABLE "chat_attachment_deletion_jobs"')
    expect(migration).toContain(
      'CREATE UNIQUE INDEX "chat_attachment_deletion_jobs_provider_resourceType_identifier_key"',
    )
    expect(migration).not.toMatch(/DROP\s+TABLE/i)
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i)
    expect(migration).not.toMatch(/\bTRUNCATE\b/i)
    expect(migration).not.toMatch(/\bUPDATE\s+"/i)
    expect(migration).not.toMatch(/REFERENCES\s+"clientes"/i)
    expect(migration).not.toMatch(/REFERENCES\s+"chat_mensajes"/i)
  })
})

describe("19-B0.2E1 — Notificacion (propias + terceros) + ClienteBloqueado (mock)", () => {
  function fullMockTx(pedidoFindManyResult: Array<{ id: string }> = []) {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: {
        findFirst: async () => null,
        findMany: async (args?: unknown) => {
          calls.push({ model: "pedido", operation: "findMany", args })
          return pedidoFindManyResult
        },
        updateMany: operation("pedido", "updateMany"),
        update: operation("pedido", "update"),
      },
      chatMensaje: {
        findMany: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "findMany", args })
          return []
        },
        updateManyAndReturn: async (args?: unknown) => {
          calls.push({ model: "chatMensaje", operation: "updateManyAndReturn", args })
          return []
        },
        updateMany: operation("chatMensaje", "updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob", "createMany") },
      notificacion: {
        deleteMany: operation("notificacion", "deleteMany"),
        updateMany: operation("notificacion", "updateMany"),
      },
      clienteBloqueado: { updateMany: operation("clienteBloqueado", "updateMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient
    return { tx, calls }
  }

  test("captura pedidoIds del Cliente vía pedido.findMany, antes de pedido.updateMany", async () => {
    const { tx, calls } = fullMockTx([{ id: "pedido-a" }, { id: "pedido-b" }])
    await deleteClientAccountInTransaction(tx, "cliente-test")

    const pedidoFindMany = calls.find((c) => c.model === "pedido" && c.operation === "findMany")
    expect(pedidoFindMany?.args).toEqual({
      where: { clienteId: "cliente-test" },
      select: { id: true },
    })
    const order = calls.map((c) => `${c.model}.${c.operation}`)
    expect(order.indexOf("pedido.findMany")).toBeLessThan(order.indexOf("pedido.updateMany"))
  })

  test("notificacion.deleteMany borra exactamente las notificaciones propias (userId+userType=cliente)", async () => {
    const { tx, calls } = fullMockTx()
    await deleteClientAccountInTransaction(tx, "cliente-test")

    const ownDelete = calls.find((c) => c.model === "notificacion" && c.operation === "deleteMany")
    expect(ownDelete?.args).toEqual({
      where: { userId: "cliente-test", userType: "cliente" },
    })
  })

  test("notificacion.updateMany corre una vez por cada tipo con PII, con el copy neutral exacto y sourceClienteId:null", async () => {
    const { tx, calls } = fullMockTx([{ id: "pedido-a" }])
    await deleteClientAccountInTransaction(tx, "cliente-test")

    const sanitizeUpdates = calls.filter((c) => c.model === "notificacion" && c.operation === "updateMany")
    expect(sanitizeUpdates).toHaveLength(7)

    const byTipo = new Map(
      sanitizeUpdates.map((c) => {
        const args = c.args as { where: { tipo: string; OR: unknown[] }; data: { titulo: string; cuerpo: string; sourceClienteId: null } }
        return [args.where.tipo, args]
      }),
    )
    expect([...byTipo.keys()].sort()).toEqual(
      ["new_order", "salon_new_order", "operaciones_salon_new_order", "order_update", "new_delivery", "review", "chat"].sort(),
    )

    for (const args of byTipo.values()) {
      expect(args.where.OR).toEqual([
        { pedidoId: { in: ["pedido-a"] } },
        { sourceClienteId: "cliente-test" },
      ])
      expect(args.data.sourceClienteId).toBeNull()
    }

    expect(byTipo.get("new_order")).toMatchObject({ data: { titulo: "Pedido recibido", cuerpo: "Los datos del cliente ya no están disponibles." } })
    expect(byTipo.get("salon_new_order")).toMatchObject({ data: { titulo: "Pedido recibido", cuerpo: "Los datos del cliente ya no están disponibles." } })
    expect(byTipo.get("operaciones_salon_new_order")).toMatchObject({ data: { titulo: "Pedido recibido", cuerpo: "Los datos del cliente ya no están disponibles." } })
    expect(byTipo.get("order_update")).toMatchObject({ data: { titulo: "Pedido actualizado", cuerpo: "Los datos del cliente ya no están disponibles." } })
    expect(byTipo.get("new_delivery")).toMatchObject({ data: { titulo: "Entrega", cuerpo: "Los datos de entrega del cliente ya no están disponibles." } })
    expect(byTipo.get("review")).toMatchObject({ data: { titulo: "Reseña", cuerpo: "Los datos del cliente ya no están disponibles." } })
    expect(byTipo.get("chat")).toMatchObject({ data: { titulo: "Mensaje no disponible", cuerpo: "El contenido del mensaje ya no está disponible." } })

    // Ningún tipo sin PII (account_update, mesa_order_ready, review_request, general) se toca.
    for (const untouchedTipo of ["account_update", "mesa_order_ready", "review_request", "general"]) {
      expect(byTipo.has(untouchedTipo)).toBe(false)
    }
  })

  test("orden: notificaciones se borran/sanitizan después del Chat (D1) y antes de passwordResetToken", async () => {
    const { tx, calls } = fullMockTx()
    await deleteClientAccountInTransaction(tx, "cliente-test")

    const order = calls.map((c) => `${c.model}.${c.operation}`)
    const lastChatIdx = Math.max(...order.map((v, i) => (v === "chatMensaje.updateMany" ? i : -1)))
    expect(order.indexOf("notificacion.deleteMany")).toBeGreaterThan(lastChatIdx)
    expect(order.indexOf("notificacion.deleteMany")).toBeLessThan(order.indexOf("passwordResetToken.deleteMany"))
    const lastNotifUpdateIdx = Math.max(...order.map((v, i) => (v === "notificacion.updateMany" ? i : -1)))
    expect(lastNotifUpdateIdx).toBeLessThan(order.indexOf("passwordResetToken.deleteMany"))
  })

  test("clienteBloqueado.updateMany sólo pseudonimiza clienteNombre, después de denuncia y antes de favorito", async () => {
    const { tx, calls } = fullMockTx()
    await deleteClientAccountInTransaction(tx, "cliente-test")

    const blockUpdate = calls.find((c) => c.model === "clienteBloqueado" && c.operation === "updateMany")
    expect(blockUpdate?.args).toEqual({
      where: { clienteId: "cliente-test" },
      data: { clienteNombre: ANONYMIZED_REVIEW_CLIENT_NAME },
    })

    const order = calls.map((c) => `${c.model}.${c.operation}`)
    expect(order.indexOf("clienteBloqueado.updateMany")).toBeGreaterThan(order.indexOf("denuncia.updateMany"))
    expect(order.indexOf("clienteBloqueado.updateMany")).toBeLessThan(order.indexOf("favorito.deleteMany"))
  })

  test("si el guard bloquea por pedido activo, ni Notificacion ni ClienteBloqueado se tocan", async () => {
    const calls: string[] = []
    const operation = (label: string) => async () => {
      calls.push(label)
      return { count: 1 }
    }
    const tx = {
      $queryRaw: async (sql: unknown) => {
        calls.push(esSentenciaPrisma(sql) ? "raw.pedidos.asociados" : "cliente.$queryRaw")
        return []
      },
      resena: { updateMany: operation("resena.updateMany") },
      pedido: {
        findFirst: async () => ({ id: "pedido-activo" }),
        findMany: async () => {
          calls.push("pedido.findMany")
          return []
        },
        updateMany: operation("pedido.updateMany"),
        update: operation("pedido.update"),
      },
      chatMensaje: {
        findMany: operation("chatMensaje.findMany"),
        updateManyAndReturn: operation("chatMensaje.updateManyAndReturn"),
        updateMany: operation("chatMensaje.updateMany"),
      },
      chatAttachmentDeletionJob: { createMany: operation("chatAttachmentDeletionJob.createMany") },
      notificacion: { deleteMany: operation("notificacion.deleteMany"), updateMany: operation("notificacion.updateMany") },
      clienteBloqueado: { updateMany: operation("clienteBloqueado.updateMany") },
      passwordResetToken: { deleteMany: operation("passwordResetToken.deleteMany") },
      denuncia: { updateMany: operation("denuncia.updateMany") },
      favorito: { deleteMany: operation("favorito.deleteMany") },
      direccion: { deleteMany: operation("direccion.deleteMany") },
      cliente: { delete: operation("cliente.delete") },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(
      ClientHasActiveOrdersError,
    )
    expect(calls).toEqual(["pedido.findMany", "raw.pedidos.asociados", "cliente.$queryRaw", "pedido.findMany", "raw.pedidos.asociados"])
  })

  test("schema: sourceClienteId es String? sin FK, con índice propio", () => {
    const schema = read("prisma/schema.prisma")
    const modelMatch = schema.match(/model Notificacion \{[\s\S]*?\n\}/)
    expect(modelMatch).not.toBeNull()
    const modelBody = modelMatch?.[0] ?? ""
    expect(modelBody).toContain("sourceClienteId String?")
    expect(modelBody).not.toContain("@relation")
    expect(modelBody).toContain("@@index([sourceClienteId])")
  })

  test("migración: sólo ADD COLUMN + índice, sin backfill/UPDATE/DELETE/TRUNCATE", () => {
    const migration = read(
      "prisma/migrations/20260811010000_add_notification_source_client/migration.sql",
    )
    expect(migration).toContain('ALTER TABLE "notificaciones" ADD COLUMN "sourceClienteId" TEXT')
    expect(migration).toContain('CREATE INDEX "notificaciones_sourceClienteId_idx"')
    expect(migration).not.toMatch(/\bUPDATE\s+"notificaciones"/i)
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i)
    expect(migration).not.toMatch(/\bTRUNCATE\b/i)
    expect(migration).not.toMatch(/DROP\s+TABLE/i)
  })

  test("builder: createNotification persiste sourceClienteId cuando el caller lo pasa", () => {
    const push = read("src/lib/push.ts")
    expect(push).toContain("sourceClienteId?: string | null")
    expect(push).toContain("sourceClienteId: sourceClienteId || null,")
  })

  test("call-sites con PII de Cliente pasan sourceClienteId; no se infiere dentro del builder", () => {
    const push = read("src/lib/push.ts")
    // El builder nunca intenta derivar sourceClienteId de titulo/cuerpo/pedidoId — sólo lo persiste si el caller lo pasó explícito.
    expect(push).not.toMatch(/sourceClienteId\s*=\s*(titulo|cuerpo|pedidoId)/)

    const pedidosRoute = read("src/app/api/pedidos/route.ts")
    expect(pedidosRoute).toContain("sourceClienteId: clienteId || null,")

    const resenasRoute = read("src/app/api/cliente/resenas/route.ts")
    expect(resenasRoute).toContain("sourceClienteId: user.id,")

    const chatRoute = read("src/app/api/chat/mensajes/[pedidoId]/route.ts")
    expect(chatRoute).toContain("sourceClienteId: pedido.clienteId,")
  })

  test("chat vendedor→cliente NUNCA pasa sourceClienteId (el vendedor no es Cliente)", () => {
    const chatRoute = read("src/app/api/chat/mensajes/[pedidoId]/route.ts")
    const negocioToClienteBranch = chatRoute.slice(chatRoute.indexOf('userType === "negocio" && pedido.clienteId'))
    expect(negocioToClienteBranch.slice(0, 600)).not.toContain("sourceClienteId")
  })
})

// ============================================
// P2-T04 STAGE 2 — MODEL_S1: early Cliente lock + updateManyAndReturn +
// exact chatRevision bump. See CODEX_REPORT.md Stage 1D/1E/2 for the full
// design + PostgreSQL-certified rationale.
// ============================================
describe("P2-T04 MODEL_S1 — early Cliente lock", () => {
  // T7-F19-C6 etapa 2 (H-C6-06): el lock de la fila Cliente ya no es la primera operación — antes van los pedidos de
  // la cuenta, en orden ascendente —, pero sigue antes de cualquier escritura y de leer mensajes, y después de él se
  // relee la lista de pedidos.
  test("ACCOUNT_DELETION_GLOBAL_LOCK_ORDER: pedidos de la cuenta FOR UPDATE en orden ascendente → Cliente FOR UPDATE → relectura → guard, antes de cualquier escritura", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async () => {
      calls.push({ model, operation: name })
      return { count: 1 }
    }
    const tx = {
      // Un pedido de otro titular con un mensaje de la cuenta (inconsistencia histórica): también se bloquea, en orden.
      $queryRaw: queryRawMock(calls, { asociados: () => ["pedido-0"] }),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls, { findManyResult: [{ id: "pedido-b" }, { id: "pedido-a" }] }),
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await deleteClientAccountInTransaction(tx, "cliente-test")
    expect(calls.slice(0, 9).map((c) => `${c.model}.${c.operation}`)).toEqual([
      "pedido.findMany",
      "raw.pedidos.asociados",
      "raw.pedidos.bloquear",
      "raw.pedidos.bloquear",
      "raw.pedidos.bloquear",
      "cliente.$queryRaw",
      "pedido.findMany",
      "raw.pedidos.asociados",
      "pedido.findFirst",
    ])
    expect(calls.slice(2, 5).map((c) => (c.args as { values: unknown[] }).values)).toEqual([["pedido-0"], ["pedido-a"], ["pedido-b"]])
    // La regla de retención también carga las retenciones del pedido asociado.
    const retenciones = calls.find((c) => c.operation === "retenciones_pedido.select")
    expect((retenciones?.args as { values: unknown[] }).values).toEqual(expect.arrayContaining(["pedido-0"]))
    const indiceCliente = calls.findIndex((c) => c.model === "cliente" && c.operation === "$queryRaw")
    const primeraEscritura = calls.findIndex((c) => /update|delete|create|rechazar|eliminando|descartar|encolar/i.test(c.operation))
    const lecturaMensajes = calls.findIndex((c) => c.operation === "chat_mensajes.delCliente")
    expect(indiceCliente).toBeLessThan(primeraEscritura)
    expect(indiceCliente).toBeLessThan(lecturaMensajes)
    expect(calls.filter((c) => c.model === "cliente" && c.operation === "$queryRaw")).toHaveLength(1)
  })

  test("ACCOUNT_DELETION_NEW_ORDER_RETRY: un pedido confirmado mientras se esperaba la fila Cliente descarta el intento sin escribir nada", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async () => {
      calls.push({ model, operation: name })
      return { count: 1 }
    }
    let lecturas = 0
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: {
        ...pedidoMock(calls),
        findMany: async (args?: unknown) => {
          calls.push({ model: "pedido", operation: "findMany", args })
          lecturas += 1
          return lecturas === 1 ? [{ id: "pedido-a" }] : [{ id: "pedido-a" }, { id: "pedido-nuevo" }]
        },
      },
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(ClientAccountDeletionNewOrderError)
    expect(calls.map((c) => `${c.model}.${c.operation}`)).toEqual([
      "pedido.findMany",
      "raw.pedidos.asociados",
      "raw.pedidos.bloquear",
      "cliente.$queryRaw",
      "pedido.findMany",
      "raw.pedidos.asociados",
    ])
  })

  test("ACCOUNT_DELETION_NEW_ORDER_RETRY: un mensaje de la cuenta en un pedido no bloqueado, visto al releer, también descarta el intento", async () => {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async () => {
      calls.push({ model, operation: name })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls, { asociados: (lectura) => (lectura === 1 ? [] : ["pedido-otro-titular"]) }),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls, { findManyResult: [{ id: "pedido-a" }] }),
      ...baseChatMocks(calls),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, "cliente-test")).rejects.toBeInstanceOf(ClientAccountDeletionNewOrderError)
    expect(calls.map((c) => `${c.model}.${c.operation}`)).toEqual([
      "pedido.findMany",
      "raw.pedidos.asociados",
      "raw.pedidos.bloquear",
      "cliente.$queryRaw",
      "pedido.findMany",
      "raw.pedidos.asociados",
    ])
  })

  test("ACCOUNT_DELETION_NEW_ORDER_RETRY: el reintento acotado cubre el pedido nuevo y su agotamiento es un conflicto", async () => {
    let attempts = 0
    await expect(
      retryClientAccountDeletion(async () => {
        attempts += 1
        if (attempts === 1) throw new ClientAccountDeletionNewOrderError()
        return "ok"
      }),
    ).resolves.toBe("ok")
    expect(attempts).toBe(2)

    attempts = 0
    await expect(
      retryClientAccountDeletion(async () => {
        attempts += 1
        throw new ClientAccountDeletionNewOrderError()
      }),
    ).rejects.toBeInstanceOf(ClientAccountDeletionConflictError)
    expect(attempts).toBe(CLIENT_ACCOUNT_DELETION_MAX_ATTEMPTS)
  })

  test("ACCOUNT_DELETION_READ_COMMITTED: la transacción del producto corre en READ COMMITTED con reintento (la relectura ve lo confirmado)", () => {
    const fuente = read("src/lib/client-account-deletion.ts")
    expect(fuente).toContain("isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted")
    expect(fuente).not.toContain("TransactionIsolationLevel.Serializable")
    expect(fuente).toContain("retryClientAccountDeletion(() =>")
  })

  test("ACCOUNT_DELETION_EARLY_LOCK_QUERY_SAFE: tagged-template parametrized — the clienteId value never appears inlined in the SQL text", async () => {
    const calls: Array<{ strings: string[]; values: unknown[] }> = []
    const sentencias: Prisma.Sql[] = []
    const clienteId = "cliente-secret-id-xyz"
    const tx = {
      $queryRaw: async (strings: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) => {
        // T7-F19-C6 etapa 2: la consulta de pedidos asociados (Prisma.sql) se registra aparte.
        if (esSentenciaPrisma(strings)) {
          sentencias.push(strings)
          return []
        }
        calls.push({ strings: [...strings], values })
        return []
      },
      resena: { updateMany: async () => ({ count: 0 }) },
      pedido: { findFirst: async () => ({ id: "pedido-activo" }), findMany: async () => [], updateMany: async () => ({ count: 0 }), update: async () => ({}) },
      chatMensaje: { findMany: async () => [], updateManyAndReturn: async () => [], updateMany: async () => ({ count: 0 }) },
      chatAttachmentDeletionJob: { createMany: async () => ({ count: 0 }) },
      notificacion: { deleteMany: async () => ({ count: 0 }), updateMany: async () => ({ count: 0 }) },
      clienteBloqueado: { updateMany: async () => ({ count: 0 }) },
      passwordResetToken: { deleteMany: async () => ({ count: 0 }) },
      denuncia: { updateMany: async () => ({ count: 0 }) },
      favorito: { deleteMany: async () => ({ count: 0 }) },
      direccion: { deleteMany: async () => ({ count: 0 }) },
      cliente: { delete: async () => ({}) },
    } as unknown as Prisma.TransactionClient

    await expect(deleteClientAccountInTransaction(tx, clienteId)).rejects.toBeInstanceOf(ClientHasActiveOrdersError)
    expect(calls).toHaveLength(1)
    // The raw clienteId value travels as a bound parameter (`values`), never
    // concatenated into the SQL text fragments (`strings`) themselves.
    expect(calls[0].values).toEqual([clienteId])
    expect(calls[0].strings.join("")).not.toContain(clienteId)
    expect(calls[0].strings.join(" ")).toContain("FOR UPDATE")
    expect(calls[0].strings.join(" ")).toContain("SELECT")
    expect(sentencias).toHaveLength(2)
    for (const sentencia of sentencias) {
      expect(sentencia.values).toEqual([clienteId, clienteId, clienteId])
      expect(sentencia.sql).not.toContain(clienteId)
    }
  })
})

describe("P2-T04 MODEL_S1 — sanitizer set + exact chatRevision bump", () => {
  function txForRevisionBump(sanitizedResult: Array<{ id: string; pedidoId: string }>) {
    const calls: Call[] = []
    const operation = (model: string, name: string) => async (args?: unknown) => {
      calls.push({ model, operation: name, args })
      return { count: 1 }
    }
    const tx = {
      $queryRaw: queryRawMock(calls),
      $executeRaw: executeRawMock(calls),
      resena: { updateMany: operation("resena", "updateMany") },
      pedido: pedidoMock(calls),
      ...baseChatMocks(calls, { sanitizedResult }),
      passwordResetToken: { deleteMany: operation("passwordResetToken", "deleteMany") },
      denuncia: { updateMany: operation("denuncia", "updateMany") },
      favorito: { deleteMany: operation("favorito", "deleteMany") },
      direccion: { deleteMany: operation("direccion", "deleteMany") },
      cliente: { delete: operation("cliente", "delete") },
    } as unknown as Prisma.TransactionClient
    return { tx, calls }
  }

  test("ACCOUNT_DELETION_SANITIZER_USES_UPDATE_MANY_AND_RETURN + P2T04C-11: zero sanitized rows -> zero pedido.update revision bumps", async () => {
    const { tx, calls } = txForRevisionBump([])
    await deleteClientAccountInTransaction(tx, "cliente-test")
    const bumps = calls.filter((c) => c.model === "pedido" && c.operation === "update")
    expect(bumps).toHaveLength(0)
  })

  test("P2T04C-10 (single pedido): one sanitized row bumps its pedido's chatRevision by exactly 1", async () => {
    const { tx, calls } = txForRevisionBump([{ id: "msg-1", pedidoId: "pedido-a" }])
    await deleteClientAccountInTransaction(tx, "cliente-test")
    const bumps = calls.filter((c) => c.model === "pedido" && c.operation === "update")
    expect(bumps).toHaveLength(1)
    expect(bumps[0].args).toEqual({ where: { id: "pedido-a" }, data: { chatRevision: { increment: 1 } } })
  })

  test("ACCOUNT_DELETION_REVISION_SET_FROM_ACTUALLY_SANITIZED_ROWS: multiple sanitized rows in the SAME pedido dedupe to exactly ONE bump", async () => {
    const { tx, calls } = txForRevisionBump([
      { id: "msg-1", pedidoId: "pedido-a" },
      { id: "msg-2", pedidoId: "pedido-a" },
      { id: "msg-3", pedidoId: "pedido-a" },
    ])
    await deleteClientAccountInTransaction(tx, "cliente-test")
    const bumps = calls.filter((c) => c.model === "pedido" && c.operation === "update")
    expect(bumps).toHaveLength(1)
    expect(bumps[0].args).toEqual({ where: { id: "pedido-a" }, data: { chatRevision: { increment: 1 } } })
  })

  test("multiple distinct affected pedidos each get exactly one bump, in deterministic ascending order", async () => {
    const { tx, calls } = txForRevisionBump([
      { id: "msg-1", pedidoId: "pedido-c" },
      { id: "msg-2", pedidoId: "pedido-a" },
      { id: "msg-3", pedidoId: "pedido-b" },
      { id: "msg-4", pedidoId: "pedido-a" },
    ])
    await deleteClientAccountInTransaction(tx, "cliente-test")
    const bumps = calls.filter((c) => c.model === "pedido" && c.operation === "update")
    expect(bumps.map((b) => (b.args as { where: { id: string } }).where.id)).toEqual(["pedido-a", "pedido-b", "pedido-c"])
    for (const bump of bumps) {
      expect((bump.args as { data: unknown }).data).toEqual({ chatRevision: { increment: 1 } })
    }
  })

  test("revision bumps occur after the sanitizer and before the legacy safety-net updateMany", async () => {
    const { tx, calls } = txForRevisionBump([{ id: "msg-1", pedidoId: "pedido-a" }])
    await deleteClientAccountInTransaction(tx, "cliente-test")
    const order = calls.map((c) => `${c.model}.${c.operation}`)
    const sanitizeIdx = order.indexOf("chatMensaje.updateManyAndReturn")
    const bumpIdx = order.indexOf("pedido.update")
    const legacyIdx = order.indexOf("chatMensaje.updateMany")
    expect(sanitizeIdx).toBeLessThan(bumpIdx)
    expect(bumpIdx).toBeLessThan(legacyIdx)
  })
})
