/// <reference types="bun-types" />
// T7-F19-C3-A1: worker privado, retención, migración de heredados, cleanup y borrado de cuenta contra PostgreSQL REAL
// efímero con M80 y M81. Almacén en memoria (sin red ni credenciales); datos ficticios con prefijo.
// El paso del tiempo se simula sólo en la base efímera, dentro de una transacción que deshabilita el trigger de la
// tabla afectada (ALTER TABLE la bloquea hasta el COMMIT) y respeta las restricciones CHECK, que siguen activas.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import sharp from "sharp"
import { db } from "@/lib/db"
import { hashSessionToken } from "@/lib/auth"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "@/lib/chat-attachment-deletion"
import { deleteClientAccount } from "@/lib/client-account-deletion"
import { autoridadCuenta } from "./actores"
import { usarAlmacenAdjuntosParaPruebas, type AlmacenAdjuntos } from "./almacen"
import { aplicarPlazosPrivados, barrerAbandonados, procesarBorradosPrivados, reconciliarAlmacen, verificarInvariantePlazos } from "./borrado"
import { descartarHeredadosSinRetencion, migrarHeredados } from "./heredados"
import { borrarMensajesVacios, finalizarMensajesDeCuentasEliminadas, limpiarHeredadosVencidos } from "./limpieza"
import { poolProcesador } from "./procesador/pool"
import { crearRetencion, descargarEvidencia, listarEvidencias, renovarRetencion, resolverRetencion } from "./retencion"
import { subirAdjuntoChat } from "./subida"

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
const P = `c3ret-${randomUUID().slice(0, 8)}-`
const DIA = 86_400_000
const ADMIN = `${P}admin`

// --- almacén en memoria con fecha de creación (reconciliación) ---------------------------------------------------
const objetos = new Map<string, { bytes: Uint8Array; creado: Date }>()
let falloDelete = false
const almacen: AlmacenAdjuntos = {
  async put({ storageKey, bytes }) {
    if (!objetos.has(storageKey)) objetos.set(storageKey, { bytes, creado: new Date() })
  },
  async get({ storageKey, sha256 }) {
    const o = objetos.get(storageKey)
    if (!o) throw new Error("404")
    if (sha256 && createHash("sha256").update(o.bytes).digest("hex") !== sha256) throw new Error("integridad")
    return o.bytes
  },
  async exists({ storageKey }) {
    return objetos.has(storageKey)
  },
  async delete({ storageKey }) {
    if (falloDelete) throw new Error("proveedor caído")
    objetos.delete(storageKey)
  },
  async list() {
    return { items: [...objetos.entries()].map(([storageKey, o]) => ({ storageKey, createdAt: o.creado })), cursor: null }
  },
}

// --- datos ficticios ---------------------------------------------------------------------------------------------
let negocioId = ""
let jpeg: Buffer
const directoriosLocales: string[] = []

async function nuevoCliente(): Promise<{ id: string; token: string }> {
  const c = await db.cliente.create({ data: { nombre: `${P}cliente`, email: `${P}${randomUUID().slice(0, 6)}@example.test` } })
  const token = randomUUID()
  await db.sesion.create({ data: { token: hashSessionToken(token), userId: c.id, userType: "cliente", expiresAt: new Date(Date.now() + 3_600_000) } })
  return { id: c.id, token }
}

async function pedido(clienteId: string | null): Promise<string> {
  const p = await db.pedido.create({
    data: {
      negocioId,
      clienteId,
      negocioSlug: `${P}negocio`,
      negocioNombre: `${P}negocio`,
      clienteNombre: `${P}cliente`,
      total: 100,
      totalProductos: 100,
      metodoEntrega: "retiro",
      estado: "recibido",
    },
  })
  return p.id
}

/** Subida privada real (procesador incluido) y vínculo; devuelve el adjunto. */
async function subir(pedidoId: string, cliente: { id: string; token: string }) {
  const form = new FormData()
  form.append("file", new File([jpeg as Uint8Array<ArrayBuffer>], "foto.jpg"))
  form.append("texto", "Comprobante")
  const req = new Request("http://local.test/x", { method: "POST", body: form, headers: { "idempotency-key": randomUUID() } })
  const r = await subirAdjuntoChat(req, { pedidoId, autoridad: autoridadCuenta({ token: cliente.token, userId: cliente.id, userType: "cliente" }) })
  if (!r.ok) throw new Error(`subida: ${r.codigo}`)
  return db.adjuntoChat.findFirstOrThrow({ where: { mensajeId: r.mensajeId } })
}

async function cerrar(pedidoId: string, haceDias: number) {
  await db.pedido.update({ where: { id: pedidoId }, data: { estado: "entregado", entregadoFecha: new Date(Date.now() - haceDias * DIA) } })
}

async function legado(pedidoId: string, opciones: { haceDias?: number; clienteId?: string | null; texto?: string } = {}) {
  const dir = join(process.cwd(), "public", "uploads", "chat", pedidoId)
  await mkdir(dir, { recursive: true })
  directoriosLocales.push(dir)
  const nombre = `${randomUUID().slice(0, 8)}.jpg`
  await writeFile(join(dir, nombre), jpeg)
  return db.chatMensaje.create({
    data: {
      pedidoId,
      remitente: opciones.clienteId ? "cliente" : "vendedor",
      clienteId: opciones.clienteId ?? null,
      texto: opciones.texto ?? "foto",
      imagenUrl: `/uploads/chat/${pedidoId}/${nombre}`,
      fecha: new Date(Date.now() - (opciones.haceDias ?? 0) * DIA),
    },
  })
}

/** Mueve una retención al pasado (días), sólo en la base efímera. */
async function envejecerRetencion(retencionId: string, dias: number) {
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`ALTER TABLE "retenciones_pedido" DISABLE TRIGGER "c3_retencion_actualizar"`)
    await tx.$executeRawUnsafe(
      `UPDATE "retenciones_pedido" SET "desde" = "desde" - make_interval(days => $2::int), "hasta" = "hasta" - make_interval(days => $2::int),
         "resueltaEn" = "resueltaEn" - make_interval(days => $2::int) WHERE "id" = $1`,
      retencionId,
      dias,
    )
    await tx.$executeRawUnsafe(`ALTER TABLE "retenciones_pedido" ENABLE TRIGGER "c3_retencion_actualizar"`)
  })
}

/** Simula que pasaron 25 h desde el completado del job (verificación diferida). */
async function cumplirVerificacion(adjuntoId: string) {
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`ALTER TABLE "chat_attachment_deletion_jobs" DISABLE TRIGGER "c3_job_actualizar"`)
    await tx.$executeRawUnsafe(
      `UPDATE "chat_attachment_deletion_jobs"
       SET "reclamadoEn" = "reclamadoEn" - INTERVAL '25 hours', "completadoEn" = "completadoEn" - INTERVAL '25 hours',
           "verificarDespuesDe" = "verificarDespuesDe" - INTERVAL '25 hours'
       WHERE "adjuntoId" = $1`,
      adjuntoId,
    )
    await tx.$executeRawUnsafe(`ALTER TABLE "chat_attachment_deletion_jobs" ENABLE TRIGGER "c3_job_actualizar"`)
  })
}

const job = (adjuntoId: string) => db.chatAttachmentDeletionJob.findUnique({ where: { adjuntoId } })
const adjunto = (id: string) => db.adjuntoChat.findUniqueOrThrow({ where: { id } })

beforeAll(async () => {
  if (!integracion) return
  usarAlmacenAdjuntosParaPruebas(almacen)
  const negocio = await db.negocio.create({
    data: { nombre: `${P}negocio`, slug: `${P}negocio`, usuario: `${P}negocio`, email: `${P}negocio@example.test`, password: "fixture", aprobado: true, suspendido: false, empleadosActivos: true },
  })
  negocioId = negocio.id
  jpeg = await sharp({ create: { width: 240, height: 160, channels: 3, background: "#36a" } }).jpeg().toBuffer()
})

afterAll(async () => {
  usarAlmacenAdjuntosParaPruebas(null)
  await poolProcesador().apagar()
  for (const dir of directoriosLocales) await rm(dir, { recursive: true, force: true })
  if (integracion) await db.$disconnect()
})

describe("worker privado y plazos", () => {
  it("plazo por cierre → eliminando + job; reclamo, borrado confirmado, completado y verificación diferida", async () => {
    const c = await nuevoCliente()
    const pedidoId = await pedido(c.id)
    const a = await subir(pedidoId, c)
    expect(objetos.has(a.storageKey!)).toBe(true)
    await cerrar(pedidoId, 11)

    const plazos = await aplicarPlazosPrivados()
    expect(plazos.aEliminar).toBeGreaterThanOrEqual(1)
    expect((await adjunto(a.id)).estado).toBe("eliminando")
    const j = await job(a.id)
    expect([j?.provider, j?.resourceType, j?.identifier, j?.reclamadoEn]).toEqual(["cloudinary_privado", "raw", a.storageKey, null])

    // Proveedor caído: el job queda con un intento y sin reclamo perdido.
    falloDelete = true
    await procesarBorradosPrivados(almacen, 500)
    falloDelete = false
    const fallido = await job(a.id)
    expect(fallido?.attempts).toBe(1)
    expect(fallido?.reclamadoEn).not.toBeNull()
    expect(fallido?.completadoEn).toBeNull()
    expect(objetos.has(a.storageKey!)).toBe(true)

    // Reintento tras la espera: borrado confirmado (exists == false) antes del completado.
    await db.$executeRawUnsafe(`UPDATE "chat_attachment_deletion_jobs" SET "lastAttemptAt" = "lastAttemptAt" - INTERVAL '1 hour' WHERE "adjuntoId" = $1`, a.id)
    await procesarBorradosPrivados(almacen, 500)
    expect(objetos.has(a.storageKey!)).toBe(false)
    const eliminado = await adjunto(a.id)
    expect([eliminado.estado, eliminado.borradoVerificadoEn]).toEqual(["eliminado", null])
    expect((await job(a.id))?.completadoEn).not.toBeNull()

    // Antes de las 24 h no verifica; después, repite el borrado y verifica.
    await procesarBorradosPrivados(almacen, 500)
    expect((await job(a.id))?.verificadoEn).toBeNull()
    await cumplirVerificacion(a.id)
    await procesarBorradosPrivados(almacen, 500)
    expect((await job(a.id))?.verificadoEn).not.toBeNull()
    expect((await adjunto(a.id)).borradoVerificadoEn).not.toBeNull()

    // Objeto tardío: reaparece después del borrado verificado → la reconciliación lo vuelve a borrar.
    objetos.set(a.storageKey!, { bytes: new Uint8Array([1, 2, 3]), creado: new Date(Date.now() - 2 * DIA) })
    const rec = await reconciliarAlmacen(almacen)
    expect(rec.tardiosBorrados).toBeGreaterThanOrEqual(1)
    expect(objetos.has(a.storageKey!)).toBe(false)
  })

  it("objeto huérfano en el prefijo privado: se encola, se borra; si reaparece tras verificar, se vuelve a encolar", async () => {
    const clave = `chat-adjuntos/${randomUUID().replace(/-/g, "")}`
    objetos.set(clave, { bytes: new Uint8Array([9]), creado: new Date(Date.now() - 2 * DIA) })
    // Reciente (< 24 h): todavía puede ser una subida en curso, no se toca.
    const reciente = `chat-adjuntos/${randomUUID().replace(/-/g, "")}`
    objetos.set(reciente, { bytes: new Uint8Array([9]), creado: new Date() })
    expect((await reconciliarAlmacen(almacen)).huerfanosEncolados).toBeGreaterThanOrEqual(1)
    const j = await db.chatAttachmentDeletionJob.findFirstOrThrow({ where: { identifier: clave } })
    expect([j.provider, j.resourceType, j.adjuntoId]).toEqual(["cloudinary_privado", "raw", null])
    expect(await db.chatAttachmentDeletionJob.count({ where: { identifier: reciente } })).toBe(0)
    await procesarBorradosPrivados(almacen, 500)
    expect(objetos.has(clave)).toBe(false)
    expect((await db.chatAttachmentDeletionJob.findFirstOrThrow({ where: { identifier: clave } })).completadoEn).not.toBeNull()

    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE "chat_attachment_deletion_jobs" DISABLE TRIGGER "c3_job_actualizar"`)
      await tx.$executeRawUnsafe(
        `UPDATE "chat_attachment_deletion_jobs" SET "reclamadoEn" = "reclamadoEn" - INTERVAL '25 hours',
           "completadoEn" = "completadoEn" - INTERVAL '25 hours', "verificarDespuesDe" = "verificarDespuesDe" - INTERVAL '25 hours'
         WHERE "identifier" = $1`,
        clave,
      )
      await tx.$executeRawUnsafe(`ALTER TABLE "chat_attachment_deletion_jobs" ENABLE TRIGGER "c3_job_actualizar"`)
    })
    await procesarBorradosPrivados(almacen, 500)
    const verificado = await db.chatAttachmentDeletionJob.findFirstOrThrow({ where: { identifier: clave } })
    expect(verificado.verificadoEn).not.toBeNull()

    objetos.set(clave, { bytes: new Uint8Array([9]), creado: new Date(Date.now() - 2 * DIA) })
    await reconciliarAlmacen(almacen)
    const nuevo = await db.chatAttachmentDeletionJob.findFirstOrThrow({ where: { identifier: clave } })
    expect(nuevo.id).not.toBe(verificado.id)
    expect(nuevo.reclamadoEn).toBeNull()
    await procesarBorradosPrivados(almacen, 500)
    expect(objetos.has(clave)).toBe(false)
    objetos.delete(reciente)
  })

  it("subidas abandonadas: admitido viejo sin lease → rechazado; el invariante de plazos no cuenta cubiertos", async () => {
    const c = await nuevoCliente()
    const pedidoId = await pedido(c.id)
    const id = randomUUID()
    await db.$executeRawUnsafe(
      `INSERT INTO "adjuntos_chat" ("id", "pedidoId", "origen", "autorTipo", "autorRef", "idempotencyKey", "bytesReservados", "estado", "creadoEn")
       VALUES ($1, $2, 'subida', 'cliente', $3, $4::uuid, 1024, 'admitido', "fn_c3_ahora_utc"() - INTERVAL '11 minutes')`,
      id,
      pedidoId,
      c.id,
      randomUUID(),
    )
    await barrerAbandonados()
    const a = await adjunto(id)
    expect([a.estado, a.motivoRechazo]).toEqual(["rechazado", "abandono"])
    expect(typeof (await verificarInvariantePlazos())).toBe("number")
  })
})

describe("retención por reclamos", () => {
  it("crear revierte lo no reclamado, informa lo ya reclamado y nada vence mientras está en efecto", async () => {
    const c = await nuevoCliente()
    const pedidoId = await pedido(c.id)
    const salvable = await subir(pedidoId, c)
    const perdido = await subir(pedidoId, c)
    await cerrar(pedidoId, 11)
    await aplicarPlazosPrivados()
    expect((await adjunto(salvable.id)).estado).toBe("eliminando")
    // El reclamo del segundo ya ocurrió: punto irreversible.
    await db.chatAttachmentDeletionJob.update({ where: { adjuntoId: perdido.id }, data: { reclamadoEn: new Date() } })
    const revisionAntes = (await db.pedido.findUniqueOrThrow({ where: { id: pedidoId } })).chatRevision

    const r = await crearRetencion({ pedidoId, motivo: "reclamo", alcance: "pedido", dias: 90, adminId: ADMIN })
    expect(r).toMatchObject({ ok: true, revertidos: 1, perdidos: 1 })
    if (!r.ok) return
    expect((await adjunto(salvable.id)).estado).toBe("vinculado")
    expect(await job(salvable.id)).toBeNull()
    expect((await db.pedido.findUniqueOrThrow({ where: { id: pedidoId } })).chatRevision).toBeGreaterThan(revisionAntes)
    const audit = await db.auditLog.findFirstOrThrow({ where: { recursoId: pedidoId, accion: "retencion.creada" } })
    expect(JSON.parse(audit.detalle ?? "{}")).toMatchObject({ retencionId: r.retencionId, revertidos: 1, perdidos: 1 })

    // Cubierto: ni los plazos ni el worker lo tocan; la base rechaza eliminando.
    await aplicarPlazosPrivados()
    expect((await adjunto(salvable.id)).estado).toBe("vinculado")
    let error = ""
    try {
      await db.adjuntoChat.update({ where: { id: salvable.id }, data: { estado: "eliminando" } })
    } catch (e) {
      error = String((e as Error).message)
    }
    expect(error).toContain("DELIGO_C3_EVIDENCIA_RETENIDA")

    // El reclamado sigue su curso.
    await procesarBorradosPrivados(almacen, 500)
    expect((await adjunto(perdido.id)).estado).toBe("eliminado")

    // Renovar y resolver; después de la gracia el plazo vuelve a aplicar.
    const renovada = await renovarRetencion({ retencionId: r.retencionId, dias: 30, adminId: ADMIN })
    expect(renovada.ok).toBe(true)
    if (!renovada.ok) return
    expect((await db.retencionPedido.findUniqueOrThrow({ where: { id: r.retencionId } })).estadoFinal).toBe("renovada")
    expect(await resolverRetencion({ retencionId: r.retencionId, adminId: ADMIN })).toEqual({ ok: false, codigo: "RETENCION_NO_VIGENTE" })
    const resuelta = await resolverRetencion({ retencionId: renovada.retencionId, adminId: ADMIN })
    expect(resuelta.ok).toBe(true)
    await aplicarPlazosPrivados()
    expect((await adjunto(salvable.id)).estado).toBe("vinculado") // en gracia
    await envejecerRetencion(r.retencionId, 31)
    await envejecerRetencion(renovada.retencionId, 31)
    await aplicarPlazosPrivados()
    expect((await adjunto(salvable.id)).estado).toBe("eliminando")
  })

  it("el worker revierte antes del reclamo si una retención entró después de encolar", async () => {
    const c = await nuevoCliente()
    const pedidoId = await pedido(c.id)
    const a = await subir(pedidoId, c)
    await cerrar(pedidoId, 11)
    await aplicarPlazosPrivados()
    expect((await adjunto(a.id)).estado).toBe("eliminando")
    // Retención insertada sin la reversión de crearRetencion (p. ej. otra réplica): el worker decide bajo el bloqueo.
    await db.$executeRawUnsafe(
      `INSERT INTO "retenciones_pedido" ("id", "pedidoId", "motivo", "alcance", "desde", "hasta", "creadaPor")
       SELECT $1, $2, 'reclamo', 'pedido', t.n, t.n + INTERVAL '10 days', $3 FROM (SELECT "fn_c3_ahora_utc"() AS n) t`,
      randomUUID(),
      pedidoId,
      ADMIN,
    )
    const r = await procesarBorradosPrivados(almacen, 500)
    expect(r.revertidosPorRetencion).toBeGreaterThanOrEqual(1)
    expect((await adjunto(a.id)).estado).toBe("vinculado")
    expect(await job(a.id)).toBeNull()
    expect(objetos.has(a.storageKey!)).toBe(true)
  })

  it("selección inválida o de otro pedido se rechaza sin crear nada", async () => {
    const pedidoId = await pedido(null)
    const otro = await pedido(null)
    const m = await db.chatMensaje.create({ data: { pedidoId: otro, remitente: "vendedor", texto: "x" } })
    expect(await crearRetencion({ pedidoId, motivo: "reclamo", alcance: "seleccion", dias: 10, mensajeIds: [m.id], adminId: ADMIN })).toEqual({ ok: false, codigo: "ELEMENTO_INVALIDO" })
    expect(await crearRetencion({ pedidoId, motivo: "reclamo", alcance: "pedido", dias: 91, adminId: ADMIN })).toEqual({ ok: false, codigo: "ELEMENTO_INVALIDO" })
    expect(await db.retencionPedido.count({ where: { pedidoId } })).toBe(0)
  })
})

describe("heredados retenidos y acceso auditado de SuperAdmin", () => {
  it("migración durable: paso 1 en la retención, copia privada verificada, vínculo y job del objeto público", async () => {
    const pedidoId = await pedido(null)
    const m = await legado(pedidoId, { haceDias: 11 })
    const libre = await legado(pedidoId, { haceDias: 11 })
    const r = await crearRetencion({ pedidoId, motivo: "contracargo", alcance: "seleccion", dias: 30, mensajeIds: [m.id], adminId: ADMIN })
    expect(r).toMatchObject({ ok: true, heredados: 1 })
    if (!r.ok) return
    const fila = await db.adjuntoChat.findUniqueOrThrow({ where: { mensajeOrigenId: m.id } })
    expect([fila.origen, fila.estado, fila.autorTipo, fila.autorRef, fila.tipo]).toEqual(["heredado", "pendiente", "heredado", m.id, "imagen"])

    // El cleanup de 10 días respeta la retención; el mensaje no retenido se limpia.
    await limpiarHeredadosVencidos()
    expect((await db.chatMensaje.findUniqueOrThrow({ where: { id: m.id } })).imagenUrl).not.toBeNull()
    expect((await db.chatMensaje.findUniqueOrThrow({ where: { id: libre.id } })).imagenUrl).toBeNull()

    const res = await migrarHeredados(almacen)
    expect(res.migrados).toBeGreaterThanOrEqual(1)
    const migrado = await adjunto(fila.id)
    expect([migrado.estado, migrado.mensajeId, migrado.mimeType, migrado.bytes]).toEqual(["vinculado", m.id, "image/jpeg", jpeg.length])
    expect(migrado.sha256?.trim()).toBe(createHash("sha256").update(jpeg).digest("hex"))
    expect(objetos.has(migrado.storageKey!)).toBe(true)
    const mensaje = await db.chatMensaje.findUniqueOrThrow({ where: { id: m.id } })
    expect([mensaje.imagenUrl, mensaje.texto]).toEqual([null, "foto"])
    expect(await db.chatAttachmentDeletionJob.count({ where: { provider: "local", identifier: { startsWith: `uploads/chat/${pedidoId}/` } } })).toBeGreaterThanOrEqual(1)

    // Lista y descarga: sólo SuperAdmin por estas funciones, con motivo, auditadas, siempre attachment.
    const lista = await listarEvidencias({ retencionId: r.retencionId, adminId: ADMIN, motivoAcceso: "reclamo 123" })
    expect(lista?.map((e) => e.mensajeId)).toEqual([m.id])
    expect(lista?.[0].adjunto).toMatchObject({ id: fila.id, tipo: "imagen", disponible: true })
    const d = await descargarEvidencia({ retencionId: r.retencionId, elementoId: fila.id, adminId: ADMIN, motivoAcceso: "reclamo 123" })
    expect(d.ok).toBe(true)
    if (d.ok) {
      expect(Buffer.from(d.adjunto.bytes).equals(jpeg)).toBe(true)
      expect(d.adjunto.headers["Content-Disposition"]).toStartWith("attachment")
      expect(d.adjunto.headers["Cache-Control"]).toBe("private, no-store")
    }
    expect(await descargarEvidencia({ retencionId: r.retencionId, elementoId: libre.id, adminId: ADMIN, motivoAcceso: "reclamo 123" })).toEqual({ ok: false, motivo: "no_encontrado" })
    const accesos = await db.auditLog.findMany({ where: { recursoId: pedidoId, userId: ADMIN }, select: { accion: true, detalle: true } })
    expect(accesos.map((a) => a.accion).sort()).toEqual(["retencion.creada", "retencion.evidencia_descargada", "retencion.evidencias_listadas"])
    expect(accesos.every((a) => !(a.detalle ?? "").includes("foto"))).toBe(true)

    // Después de la gracia: 404 aunque el borrado no haya corrido.
    await envejecerRetencion(r.retencionId, 61)
    expect(await listarEvidencias({ retencionId: r.retencionId, adminId: ADMIN, motivoAcceso: "reclamo 123" })).toBeNull()
  })

  it("heredado pendiente cuya retención terminó: descartado con job de la copia privada; el mensaje vuelve a 10 días", async () => {
    const pedidoId = await pedido(null)
    const m = await legado(pedidoId, { haceDias: 11 })
    const r = await crearRetencion({ pedidoId, motivo: "reclamo", alcance: "pedido", dias: 5, adminId: ADMIN })
    if (!r.ok) throw new Error("retención")
    await envejecerRetencion(r.retencionId, 40)
    expect(await descartarHeredadosSinRetencion()).toBeGreaterThanOrEqual(1)
    const fila = await db.adjuntoChat.findUniqueOrThrow({ where: { mensajeOrigenId: m.id } })
    expect(fila.estado).toBe("descartado")
    expect((await job(fila.id))?.identifier).toBe(fila.storageKey ?? "")
    await limpiarHeredadosVencidos()
    expect((await db.chatMensaje.findUniqueOrThrow({ where: { id: m.id } })).imagenUrl).toBeNull()
  })

  it("mensaje vacío: no se borra con un adjunto o una retención", async () => {
    const pedidoId = await pedido(null)
    const vacio = await db.chatMensaje.create({ data: { pedidoId, remitente: "vendedor", texto: "", fecha: new Date(Date.now() - 11 * DIA) } })
    const r = await crearRetencion({ pedidoId, motivo: "reclamo", alcance: "seleccion", dias: 5, mensajeIds: [vacio.id], adminId: ADMIN })
    expect(r.ok).toBe(true)
    await borrarMensajesVacios()
    expect(await db.chatMensaje.findUnique({ where: { id: vacio.id } })).not.toBeNull()
  })
})

describe("borrado de cuenta con la regla única", () => {
  it("cubierto: enmascarado sin perder contenido; no cubierto: borrado inmediato; al terminar la gracia, se completa", async () => {
    const c = await nuevoCliente()
    const retenido = await pedido(c.id)
    const libre = await pedido(c.id)
    const aRetenido = await subir(retenido, c)
    const aLibre = await subir(libre, c)
    const mLegado = await legado(retenido, { clienteId: c.id, texto: "texto del reclamo" })
    await cerrar(retenido, 1)
    await cerrar(libre, 1)
    const r = await crearRetencion({ pedidoId: retenido, motivo: "reclamo", alcance: "pedido", dias: 10, adminId: ADMIN })
    if (!r.ok) throw new Error("retención")

    await deleteClientAccount(c.id)

    const mRet = await db.chatMensaje.findUniqueOrThrow({ where: { id: aRetenido.mensajeId! } })
    expect([mRet.clienteId, mRet.texto, mRet.remitente]).toEqual([null, "Comprobante", "cliente"])
    expect((await adjunto(aRetenido.id)).estado).toBe("vinculado")
    const mLeg = await db.chatMensaje.findUniqueOrThrow({ where: { id: mLegado.id } })
    expect([mLeg.clienteId, mLeg.texto, mLeg.imagenUrl === null]).toEqual([null, "texto del reclamo", false])

    const mLibre = await db.chatMensaje.findUniqueOrThrow({ where: { id: aLibre.mensajeId! } })
    expect([mLibre.clienteId, mLibre.texto]).toEqual([null, DELETED_CLIENT_CHAT_MESSAGE_TEXT])
    expect((await adjunto(aLibre.id)).estado).toBe("eliminando")
    expect((await job(aLibre.id))?.identifier).toBe(aLibre.storageKey ?? "")

    // Mientras la retención está en efecto, la finalización no toca lo retenido.
    await finalizarMensajesDeCuentasEliminadas()
    expect((await db.chatMensaje.findUniqueOrThrow({ where: { id: mLegado.id } })).texto).toBe("texto del reclamo")

    await resolverRetencion({ retencionId: r.retencionId, adminId: ADMIN })
    await envejecerRetencion(r.retencionId, 31)
    // Mismo orden que el mantenimiento: primero se descarta el heredado pendiente (paso 1 de la retención), después
    // se finalizan los mensajes de la cuenta eliminada.
    expect(await descartarHeredadosSinRetencion()).toBeGreaterThanOrEqual(1)
    const fin = await finalizarMensajesDeCuentasEliminadas()
    expect(fin.mensajes).toBeGreaterThanOrEqual(2)
    const final = await db.chatMensaje.findMany({ where: { id: { in: [mLegado.id, aRetenido.mensajeId!] } } })
    expect(final.every((x) => x.texto === DELETED_CLIENT_CHAT_MESSAGE_TEXT && x.imagenUrl === null && x.clienteId === null)).toBe(true)
    expect((await adjunto(aRetenido.id)).estado).toBe("eliminando")
    expect(await db.chatAttachmentDeletionJob.count({ where: { provider: "local", identifier: { startsWith: `uploads/chat/${retenido}/` } } })).toBeGreaterThanOrEqual(1)
  })
})
