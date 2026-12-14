/// <reference types="bun-types" />
// ============================================
// T7-F19-C3-A1 — M81 contra PostgreSQL REAL efímero (regresiones de F-C3-05)
// ============================================
// Las tres reproducciones de la viabilidad (§13.5 del diseño), ahora como pruebas permanentes:
// - G-1: identidad exacta del job privado (clave del adjunto, uno por adjunto, inmutable, huérfanos);
// - G-2: reclamo frente a reversión eliminando → vinculado, con dos transacciones reales en los dos órdenes;
// - G-3: purga sólo con borrado verificado y verificación sólo después del plazo diferido.
// Sólo corre contra la base efímera del CI (o un clúster local efímero con las mismas variables).

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"

setDefaultTimeout(120_000)

const testDatabaseUrl = process.env.DELIGO_TEST_DATABASE_URL
const integracion = Boolean(
  testDatabaseUrl &&
    process.env.DATABASE_URL === testDatabaseUrl &&
    process.env.DELIGO_EPHEMERAL_TEST_DB === "1" &&
    (process.env.DELIGO_ENVIRONMENT ?? "").toUpperCase() === "TESTING" &&
    /@(127\.0\.0\.1|localhost)(:\d+)?\//.test(testDatabaseUrl),
)
const it = integracion ? test : test.skip

const P = `c3a1-${randomUUID().slice(0, 8)}-`
const MIN = 60_000
const HORA = 60 * MIN
const hex = (c: string) => c.repeat(64)
const clave = () => `chat-adjuntos/${randomUUID().replace(/-/g, "")}`

let negocioId = ""
let pedidoA = ""

afterAll(async () => {
  if (integracion) await db.$disconnect()
})

async function crearPedido(sufijo: string) {
  const pedido = await db.pedido.create({
    data: {
      negocioId,
      negocioSlug: `${P}negocio`,
      negocioNombre: `${P}negocio`,
      clienteNombre: `${P}cliente${sufijo}`,
      total: 100,
      totalProductos: 100,
      metodoEntrega: "retiro",
      estado: "recibido",
    },
  })
  return pedido.id
}

async function mensaje(pedidoId: string) {
  const m = await db.chatMensaje.create({ data: { pedidoId, remitente: "cliente", texto: "hola", fecha: new Date(), leido: false } })
  return m.id
}

async function admitido(pedidoId: string) {
  const token = randomUUID()
  const a = await db.adjuntoChat.create({
    data: {
      pedidoId,
      origen: "subida",
      autorTipo: "cliente",
      autorRef: `${P}cli`,
      idempotencyKey: randomUUID(),
      estado: "admitido",
      bytesReservados: 4096,
      subidaLeaseToken: token,
      subidaLeaseHasta: new Date(Date.now() + 5 * MIN),
      subidaLeaseVersion: 1,
    },
  })
  return { id: a.id, token }
}

const contenido = (storageKey = clave()) => ({
  huella: hex("a"),
  sha256: hex("b"),
  storageKey,
  tipo: "imagen",
  mimeType: "image/webp",
  bytes: 2048,
  ancho: 10,
  alto: 10,
})

/** admitido → pendiente (con el objeto subido). */
async function pendiente(pedidoId: string, storageKey = clave()) {
  const { id, token } = await admitido(pedidoId)
  await db.adjuntoChat.update({ where: { id }, data: { ...contenido(storageKey), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: token } })
  return { id, token, storageKey }
}

/** pendiente → descartado (abandono de la titular): el objeto pudo existir, conserva su clave. */
async function descartado(pedidoId: string) {
  const p = await pendiente(pedidoId)
  await db.adjuntoChat.update({
    where: { id: p.id },
    data: { estado: "descartado", descartadoEn: new Date(), subidaLeaseToken: null, subidaLeaseHasta: null, leaseTokenPresentado: p.token },
  })
  return { id: p.id, storageKey: p.storageKey }
}

/** pendiente → vinculado a un mensaje del mismo pedido. */
async function vinculado(pedidoId: string) {
  const p = await pendiente(pedidoId)
  await db.adjuntoChat.update({
    where: { id: p.id },
    data: {
      estado: "vinculado",
      mensajeId: await mensaje(pedidoId),
      vinculadoEn: new Date(),
      subidaLeaseToken: null,
      subidaLeaseHasta: null,
      leaseTokenPresentado: p.token,
    },
  })
  return { id: p.id, storageKey: p.storageKey }
}

async function crearJob(identifier: string, adjuntoId: string | null, extra: Record<string, unknown> = {}) {
  const job = await db.chatAttachmentDeletionJob.create({
    data: { provider: "cloudinary_privado", resourceType: "raw", identifier, adjuntoId, ...extra },
  })
  return job.id
}

const reclamar = (id: string) => db.chatAttachmentDeletionJob.update({ where: { id }, data: { reclamadoEn: new Date() } })

/**
 * Simula que pasaron 25 h desde el reclamo y el completado, sólo en la base efímera: dentro de una transacción
 * (ALTER TABLE bloquea la tabla hasta el COMMIT, así que ninguna otra sesión ve el trigger deshabilitado) y respetando
 * las restricciones CHECK, que siguen activas.
 */
async function simularPlazoCumplido(jobId: string) {
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`ALTER TABLE "chat_attachment_deletion_jobs" DISABLE TRIGGER "c3_job_actualizar"`)
    await tx.$executeRawUnsafe(
      `UPDATE "chat_attachment_deletion_jobs"
       SET "reclamadoEn" = "reclamadoEn" - INTERVAL '25 hours', "completadoEn" = "completadoEn" - INTERVAL '25 hours',
           "verificarDespuesDe" = "verificarDespuesDe" - INTERVAL '25 hours'
       WHERE "id" = $1`,
      jobId,
    )
    await tx.$executeRawUnsafe(`ALTER TABLE "chat_attachment_deletion_jobs" ENABLE TRIGGER "c3_job_actualizar"`)
  })
}

async function falla(promesa: Promise<unknown>, codigo: string) {
  let error: unknown = null
  try {
    await promesa
  } catch (e) {
    error = e
  }
  expect(error).not.toBeNull()
  expect(String((error as Error)?.message ?? error)).toContain(codigo)
}

/** Ejecuta la primera escritura en una transacción abierta y la segunda en paralelo; devuelve si la segunda esperó. */
async function carrera(primera: (tx: Prisma.TransactionClient) => Promise<unknown>, segunda: () => Promise<unknown>) {
  let liberar: () => void = () => {}
  const puerta = new Promise<void>((resolve) => (liberar = resolve))
  let tomada: () => void = () => {}
  const tomadaP = new Promise<void>((resolve) => (tomada = resolve))
  const tx1 = db.$transaction(
    async (tx) => {
      await primera(tx)
      tomada()
      await puerta
    },
    { timeout: 30_000, maxWait: 10_000 },
  )
  await tomadaP
  let resuelta = false
  const tx2 = segunda()
    .then(
      () => ({ ok: true as const, mensaje: "" }),
      (e: unknown) => ({ ok: false as const, mensaje: String((e as Error)?.message ?? e) }),
    )
    .finally(() => {
      resuelta = true
    })
  await new Promise((r) => setTimeout(r, 750))
  const espero = !resuelta
  liberar()
  await tx1
  return { espero, resultado: await tx2 }
}

beforeAll(async () => {
  if (!integracion) return
  const negocio = await db.negocio.create({
    data: {
      nombre: `${P}negocio`,
      slug: `${P}negocio`,
      usuario: `${P}negocio`,
      email: `${P}negocio@example.test`,
      password: "fixture",
      aprobado: true,
      suspendido: false,
    },
  })
  negocioId = negocio.id
  pedidoA = await crearPedido("a")
})

describe("M81 — G-1 identidad del job privado", () => {
  it("el job nace sólo para la clave exacta de su adjunto en borrado, sin reclamar y uno por adjunto", async () => {
    const x = await descartado(pedidoA)
    const y = await descartado(pedidoA)
    const v = await vinculado(pedidoA)
    await falla(crearJob(y.storageKey, x.id), "DELIGO_C3_JOB_CLAVE_DISTINTA")
    await falla(crearJob(clave(), x.id), "DELIGO_C3_JOB_CLAVE_DISTINTA")
    await falla(crearJob(v.storageKey, v.id), "DELIGO_C3_JOB_ADJUNTO_NO_BORRABLE")
    await falla(crearJob(x.storageKey, x.id, { reclamadoEn: new Date() }), "DELIGO_C3_JOB_ESTADO_INICIAL_INVALIDO")
    await falla(crearJob(x.storageKey, x.id, { attempts: 3 }), "DELIGO_C3_JOB_ESTADO_INICIAL_INVALIDO")
    await crearJob(x.storageKey, x.id)
    await falla(crearJob(x.storageKey, x.id), "Unique constraint")
    // Proveedor, tipo de recurso y prefijo van juntos.
    const z = await descartado(pedidoA)
    await falla(
      db.chatAttachmentDeletionJob.create({ data: { provider: "cloudinary_privado", resourceType: "image", identifier: z.storageKey, adjuntoId: z.id } }),
      "chat_attachment_deletion_jobs_identidad_privada_check",
    )
    await falla(
      db.chatAttachmentDeletionJob.create({ data: { provider: "cloudinary", resourceType: "raw", identifier: clave() } }),
      "chat_attachment_deletion_jobs_identidad_privada_check",
    )
    await falla(crearJob(`${P}fuera-del-prefijo`, null), "chat_attachment_deletion_jobs_identidad_privada_check")
  })

  it("identidad inmutable: proveedor, tipo e identificador no cambian (privados y públicos)", async () => {
    const x = await descartado(pedidoA)
    const job = await crearJob(x.storageKey, x.id)
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { identifier: clave() } }), "DELIGO_C3_JOB_IDENTIDAD_INMUTABLE")
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { resourceType: "image" } }), "DELIGO_C3_JOB_IDENTIDAD_INMUTABLE")
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { provider: "cloudinary" } }), "DELIGO_C3_JOB_IDENTIDAD_INMUTABLE")
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { adjuntoId: null } }), "DELIGO_C3_JOB_ADJUNTO_INMUTABLE")
    const publico = await db.chatAttachmentDeletionJob.create({ data: { provider: "cloudinary", resourceType: "image", identifier: `${P}publico-${randomUUID()}` } })
    await db.chatAttachmentDeletionJob.update({ where: { id: publico.id }, data: { attempts: { increment: 1 }, lastAttemptAt: new Date() } })
    await falla(
      db.chatAttachmentDeletionJob.update({ where: { id: publico.id }, data: { identifier: `${P}otro-${randomUUID()}` } }),
      "DELIGO_C3_JOB_IDENTIDAD_INMUTABLE",
    )
    await db.chatAttachmentDeletionJob.delete({ where: { id: publico.id } })
  })

  it("huérfanos: sólo claves que ningún adjunto tiene; una clave con borrado no se asigna a un adjunto", async () => {
    const v = await vinculado(pedidoA)
    await falla(crearJob(v.storageKey, null), "DELIGO_C3_JOB_CLAVE_DE_ADJUNTO")
    const huerfana = clave()
    const job = await crearJob(huerfana, null)
    const a = await admitido(pedidoA)
    await falla(
      db.adjuntoChat.update({ where: { id: a.id }, data: { ...contenido(huerfana), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: a.token } }),
      "DELIGO_C3_CLAVE_CON_BORRADO",
    )
    // El huérfano se reclama y no se borra reclamado sin verificar.
    await reclamar(job)
    await falla(db.chatAttachmentDeletionJob.delete({ where: { id: job } }), "DELIGO_C3_JOB_SIN_VERIFICAR")
  })
})

describe("M81 — G-2 reclamo frente a reversión (dos transacciones reales)", () => {
  it("reclamo primero: la reversión espera el bloqueo del adjunto y se rechaza; queda en borrado reclamado", async () => {
    const a = await vinculado(await crearPedido("g2a"))
    await db.adjuntoChat.update({ where: { id: a.id }, data: { estado: "eliminando" } })
    const job = await crearJob(a.storageKey, a.id)
    const { espero, resultado } = await carrera(
      (tx) => tx.chatAttachmentDeletionJob.update({ where: { id: job }, data: { reclamadoEn: new Date() } }),
      () => db.adjuntoChat.update({ where: { id: a.id }, data: { estado: "vinculado" } }),
    )
    expect(espero).toBe(true)
    expect(resultado.ok).toBe(false)
    expect(resultado.mensaje).toContain("DELIGO_C3_BORRADO_YA_RECLAMADO")
    expect((await db.adjuntoChat.findUniqueOrThrow({ where: { id: a.id } })).estado).toBe("eliminando")
    expect((await db.chatAttachmentDeletionJob.findUniqueOrThrow({ where: { id: job } })).reclamadoEn).not.toBeNull()
  })

  it("reversión primero: el reclamo espera el bloqueo del adjunto y se rechaza; queda vinculado sin reclamar", async () => {
    const a = await vinculado(await crearPedido("g2b"))
    await db.adjuntoChat.update({ where: { id: a.id }, data: { estado: "eliminando" } })
    const job = await crearJob(a.storageKey, a.id)
    const { espero, resultado } = await carrera(
      (tx) => tx.adjuntoChat.update({ where: { id: a.id }, data: { estado: "vinculado" } }),
      () => reclamar(job),
    )
    expect(espero).toBe(true)
    expect(resultado.ok).toBe(false)
    expect(resultado.mensaje).toContain("DELIGO_C3_RECLAMO_ESTADO_INVALIDO")
    expect((await db.adjuntoChat.findUniqueOrThrow({ where: { id: a.id } })).estado).toBe("vinculado")
    expect((await db.chatAttachmentDeletionJob.findUniqueOrThrow({ where: { id: job } })).reclamadoEn).toBeNull()
  })
})

describe("M81 — G-3 purga y verificación diferida", () => {
  it("un descartado no se purga; un eliminado sólo con el borrado verificado; el job pendiente no se borra", async () => {
    const d = await descartado(pedidoA)
    await falla(db.adjuntoChat.delete({ where: { id: d.id } }), "DELIGO_C3_BORRADO_SIN_VERIFICAR")
    const job = await crearJob(d.storageKey, d.id)
    await falla(db.chatAttachmentDeletionJob.delete({ where: { id: job } }), "DELIGO_C3_JOB_PENDIENTE_DE_BORRADO")
    await reclamar(job)
    await db.adjuntoChat.update({ where: { id: d.id }, data: { estado: "eliminado", eliminadoEn: new Date() } })
    await falla(db.adjuntoChat.delete({ where: { id: d.id } }), "DELIGO_C3_BORRADO_SIN_VERIFICAR")
    await falla(db.adjuntoChat.update({ where: { id: d.id }, data: { borradoVerificadoEn: new Date() } }), "DELIGO_C3_BORRADO_SIN_VERIFICAR")
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { verificarDespuesDe: new Date() } }), "DELIGO_C3_JOB_SIN_COMPLETAR")
  })

  it("verificación diferida: la base fija las marcas, rechaza antes de 24 h y completa el ciclo después", async () => {
    const d = await descartado(pedidoA)
    const job = await crearJob(d.storageKey, d.id)
    // Las marcas las pone la base aunque la aplicación mande otras.
    await db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { reclamadoEn: new Date(Date.now() + 48 * HORA) } })
    await db.adjuntoChat.update({ where: { id: d.id }, data: { estado: "eliminado", eliminadoEn: new Date() } })
    await db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { completadoEn: new Date("2000-01-01T00:00:00Z") } })
    const completado = await db.chatAttachmentDeletionJob.findUniqueOrThrow({ where: { id: job } })
    const ahora = Date.now()
    expect(Math.abs((completado.reclamadoEn?.getTime() ?? 0) - ahora)).toBeLessThan(5 * MIN)
    expect(Math.abs((completado.completadoEn?.getTime() ?? 0) - ahora)).toBeLessThan(5 * MIN)
    expect((completado.verificarDespuesDe?.getTime() ?? 0) - (completado.completadoEn?.getTime() ?? 0)).toBe(24 * HORA)
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { verificadoEn: new Date() } }), "DELIGO_C3_VERIFICACION_PREMATURA")
    // Valores claramente distintos: reescribir una marca con el mismo valor no es un cambio (en el CI, `new Date()` puede
    // caer en el mismo milisegundo que la marca de la base).
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { completadoEn: new Date(Date.now() + 72 * HORA) } }), "DELIGO_C3_JOB_MARCA_INMUTABLE")
    // Pasado el plazo: verificación, borrado verificado del adjunto (fijo), baja del job y purga de la fila.
    await simularPlazoCumplido(job)
    await db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { verificadoEn: new Date(0) } })
    const verificado = await db.chatAttachmentDeletionJob.findUniqueOrThrow({ where: { id: job } })
    expect(Math.abs((verificado.verificadoEn?.getTime() ?? 0) - Date.now())).toBeLessThan(5 * MIN)
    await falla(db.adjuntoChat.delete({ where: { id: d.id } }), "DELIGO_C3_BORRADO_SIN_VERIFICAR")
    await db.adjuntoChat.update({ where: { id: d.id }, data: { borradoVerificadoEn: new Date(0) } })
    await falla(db.adjuntoChat.update({ where: { id: d.id }, data: { borradoVerificadoEn: new Date(Date.now() + 72 * HORA) } }), "DELIGO_C3_BORRADO_VERIFICADO_INMUTABLE")
    await falla(db.adjuntoChat.delete({ where: { id: d.id } }), "chat_attachment_deletion_jobs_adjuntoId_fkey")
    await db.chatAttachmentDeletionJob.delete({ where: { id: job } })
    await db.adjuntoChat.delete({ where: { id: d.id } })
    expect(await db.adjuntoChat.findUnique({ where: { id: d.id } })).toBeNull()
  })
})
