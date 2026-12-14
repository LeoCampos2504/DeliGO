/// <reference types="bun-types" />
// ============================================
// T7-F19-C3-A0 — M80 contra PostgreSQL REAL efímero
// ============================================
// CHECK, transiciones, pertenencia al pedido, fencing del lease, retención coherente mensaje↔adjunto, punto
// irreversible del borrado, compatibilidad con los caminos existentes (versión anterior) y el verificador de sólo
// lectura. Incluye la carrera retención ↔ borrado con dos transacciones reales. Sólo corre contra la base efímera
// del CI (o un clúster local efímero con las mismas variables); nunca contra una base persistente.
// Corre con M81 aplicada (C3-A1): el job privado usa la storageKey de su adjunto y nace con el adjunto en borrado, y
// la verificación exige el plazo diferido. Las regresiones de M81 están en m81.integration.test.ts.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import { db } from "@/lib/db"
import { verificarM80 } from "./verificador-m80"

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

const P = `c3a0-${randomUUID().slice(0, 8)}-`
const MIN = 60_000
const DIA = 24 * 60 * MIN
const hex = (c: string) => c.repeat(64)

let negocioId = ""
let pedidoA = ""
let pedidoB = ""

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

async function mensaje(pedidoId: string, extra: Record<string, unknown> = {}) {
  const m = await db.chatMensaje.create({
    data: { pedidoId, remitente: "cliente", texto: "hola", fecha: new Date(), leido: false, ...extra },
  })
  return m.id
}

function enMinutos(n: number) {
  return new Date(Date.now() + n * MIN)
}

/** Adjunto de subida en admitido con un lease (token, vencimiento, versión 1). */
async function admitido(pedidoId: string, opciones: { token?: string; hasta?: Date } = {}) {
  const token = opciones.token ?? randomUUID()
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
      subidaLeaseHasta: opciones.hasta ?? enMinutos(5),
      subidaLeaseVersion: 1,
    },
  })
  return { id: a.id, token }
}

const CONTENIDO = () => ({
  huella: hex("a"),
  sha256: hex("b"),
  storageKey: `chat-adjuntos/${randomUUID().replace(/-/g, "")}`,
  tipo: "imagen",
  mimeType: "image/webp",
  bytes: 2048,
  ancho: 10,
  alto: 10,
  nombrePresentacion: "Comprobante",
})

/** admitido → pendiente (objeto subido) → vinculado al mensaje, presentando el token vigente. */
async function vinculado(pedidoId: string, mensajeId: string) {
  const { id, token } = await admitido(pedidoId)
  const ahora = new Date()
  await db.adjuntoChat.update({
    where: { id },
    data: { ...CONTENIDO(), estado: "pendiente", subidoEn: ahora, leaseTokenPresentado: token },
  })
  await db.adjuntoChat.update({
    where: { id },
    data: {
      estado: "vinculado",
      mensajeId,
      vinculadoEn: ahora,
      subidaLeaseToken: null,
      subidaLeaseHasta: null,
      leaseTokenPresentado: token,
    },
  })
  return id
}

/** Job privado del objeto del adjunto (M81: identifier = storageKey y adjunto en eliminando o descartado). */
async function jobPara(adjuntoId: string) {
  const { storageKey } = await db.adjuntoChat.findUniqueOrThrow({ where: { id: adjuntoId }, select: { storageKey: true } })
  const job = await db.chatAttachmentDeletionJob.create({
    data: { provider: "cloudinary_privado", resourceType: "raw", identifier: storageKey ?? "", adjuntoId },
  })
  return job.id
}

async function retencion(pedidoId: string, opciones: { alcance?: "pedido" | "seleccion"; desde?: Date; hasta?: Date } = {}) {
  const r = await db.retencionPedido.create({
    data: {
      pedidoId,
      motivo: "reclamo",
      alcance: opciones.alcance ?? "seleccion",
      desde: opciones.desde ?? new Date(),
      hasta: opciones.hasta ?? new Date(Date.now() + 10 * DIA),
      creadaPor: `${P}superadmin`,
    },
  })
  return r.id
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
  pedidoB = await crearPedido("b")
})

describe("M80 — estructura", () => {
  it("tablas, 16 triggers habilitados (M80 y M81) y restricciones validadas; verificador en verde sin datos nuevos", async () => {
    const r = await verificarM80(db)
    expect(r.tablasFaltantes).toEqual([])
    expect(r.triggersFaltantesODeshabilitados).toEqual([])
    expect(r.restriccionesSinValidar).toEqual([])
    expect(r.ok).toBe(true)
  })
})

describe("M80 — subida, pertenencia y transiciones", () => {
  it("flujo legítimo admitido → pendiente → vinculado; el token presentado nunca queda guardado", async () => {
    const m = await mensaje(pedidoA)
    const id = await vinculado(pedidoA, m)
    const fila = await db.adjuntoChat.findUniqueOrThrow({ where: { id } })
    expect([fila.estado, fila.mensajeId, fila.leaseTokenPresentado, fila.subidaLeaseToken]).toEqual(["vinculado", m, null, null])
  })

  it("estado inicial: una subida nace admitida; no puede nacer pendiente ni vinculada", async () => {
    await falla(
      db.adjuntoChat.create({
        data: { pedidoId: pedidoA, origen: "subida", autorTipo: "cliente", autorRef: "x", idempotencyKey: randomUUID(), estado: "pendiente", ...CONTENIDO() },
      }),
      "DELIGO_C3_ADJUNTO_ESTADO_INICIAL_INVALIDO",
    )
  })

  it("condición 2: no se vincula a un mensaje de otro pedido", async () => {
    const otro = await mensaje(pedidoB)
    const { id, token } = await admitido(pedidoA)
    await db.adjuntoChat.update({ where: { id }, data: { ...CONTENIDO(), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: token } })
    await falla(
      db.adjuntoChat.update({ where: { id }, data: { estado: "vinculado", mensajeId: otro, vinculadoEn: new Date(), leaseTokenPresentado: token } }),
      "DELIGO_C3_MENSAJE_DE_OTRO_PEDIDO",
    )
  })

  it("transiciones inválidas, identidad inmutable y contenido inmutable tras vincular", async () => {
    const m = await mensaje(pedidoA)
    const id = await vinculado(pedidoA, m)
    await falla(db.adjuntoChat.update({ where: { id }, data: { estado: "pendiente" } }), "DELIGO_C3_ADJUNTO_TRANSICION_INVALIDA")
    await falla(db.adjuntoChat.update({ where: { id }, data: { estado: "eliminado", eliminadoEn: new Date() } }), "DELIGO_C3_ADJUNTO_TRANSICION_INVALIDA")
    await falla(db.adjuntoChat.update({ where: { id }, data: { autorRef: "otro" } }), "DELIGO_C3_ADJUNTO_IDENTIDAD_INMUTABLE")
    await falla(db.adjuntoChat.update({ where: { id }, data: { pedidoId: pedidoB } }), "DELIGO_C3_ADJUNTO_IDENTIDAD_INMUTABLE")
    await falla(db.adjuntoChat.update({ where: { id }, data: { sha256: hex("c") } }), "DELIGO_C3_ADJUNTO_CONTENIDO_INMUTABLE")
    await falla(db.adjuntoChat.delete({ where: { id } }), "DELIGO_C3_ADJUNTO_NO_PURGABLE")
  })

  it("CHECK: PNG sólo para heredados, claves de almacenamiento opacas, admitido sin contenido", async () => {
    const { id, token } = await admitido(pedidoA)
    await falla(
      db.adjuntoChat.update({ where: { id }, data: { ...CONTENIDO(), mimeType: "image/png", estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: token } }),
      "adjuntos_chat_mime_check",
    )
    await falla(
      db.adjuntoChat.update({ where: { id }, data: { ...CONTENIDO(), storageKey: "https://res.cloudinary.com/x", estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: token } }),
      "adjuntos_chat_storageKey_check",
    )
    await falla(db.adjuntoChat.update({ where: { id }, data: { sha256: hex("d"), leaseTokenPresentado: token } }), "adjuntos_chat_admitido_check")
  })

  it("el pedidoId de un mensaje es inmutable", async () => {
    const m = await mensaje(pedidoA)
    await falla(db.chatMensaje.update({ where: { id: m }, data: { pedidoId: pedidoB } }), "DELIGO_C3_MENSAJE_PEDIDO_INMUTABLE")
  })
})

describe("M80 — fencing del lease (condición 4)", () => {
  it("sin el token vigente no se confirma; con lease vencido tampoco", async () => {
    const { id } = await admitido(pedidoA)
    await falla(
      db.adjuntoChat.update({ where: { id }, data: { ...CONTENIDO(), estado: "pendiente", subidoEn: new Date() } }),
      "DELIGO_C3_LEASE_NO_TITULAR",
    )
    await falla(
      db.adjuntoChat.update({ where: { id }, data: { ...CONTENIDO(), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: randomUUID() } }),
      "DELIGO_C3_LEASE_NO_TITULAR",
    )
    const vencido = await admitido(pedidoA, { hasta: enMinutos(-1) })
    await falla(
      db.adjuntoChat.update({ where: { id: vencido.id }, data: { ...CONTENIDO(), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: vencido.token } }),
      "DELIGO_C3_LEASE_NO_TITULAR",
    )
  })

  it("la sucesora toma un lease vencido (versión +1, sin otros cambios) y la anterior ya no puede confirmar ni tocarla", async () => {
    const vieja = await admitido(pedidoA, { hasta: enMinutos(-1) })
    const nuevo = randomUUID()
    await falla(
      db.adjuntoChat.update({ where: { id: vieja.id }, data: { subidaLeaseToken: nuevo, subidaLeaseHasta: enMinutos(5), subidaLeaseVersion: 3 } }),
      "DELIGO_C3_LEASE_VERSION",
    )
    await falla(
      db.adjuntoChat.update({ where: { id: vieja.id }, data: { subidaLeaseToken: nuevo, subidaLeaseHasta: enMinutos(5), subidaLeaseVersion: 2, bytesReservados: 1 } }),
      "DELIGO_C3_LEASE_TOMA_CON_CAMBIOS",
    )
    await db.adjuntoChat.update({ where: { id: vieja.id }, data: { subidaLeaseToken: nuevo, subidaLeaseHasta: enMinutos(5), subidaLeaseVersion: 2 } })
    // Lease vigente de la sucesora: nadie más lo toma ni lo renueva.
    await falla(
      db.adjuntoChat.update({ where: { id: vieja.id }, data: { subidaLeaseToken: randomUUID(), subidaLeaseHasta: enMinutos(5), subidaLeaseVersion: 3 } }),
      "DELIGO_C3_LEASE_VIGENTE",
    )
    await falla(
      db.adjuntoChat.update({ where: { id: vieja.id }, data: { subidaLeaseHasta: enMinutos(30), leaseTokenPresentado: vieja.token } }),
      "DELIGO_C3_LEASE_NO_TITULAR",
    )
    // La solicitud vieja no confirma ni abandona la fila de la sucesora.
    await falla(
      db.adjuntoChat.update({ where: { id: vieja.id }, data: { ...CONTENIDO(), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: vieja.token } }),
      "DELIGO_C3_LEASE_NO_TITULAR",
    )
    await falla(
      db.adjuntoChat.update({ where: { id: vieja.id }, data: { estado: "rechazado", motivoRechazo: "abandono", leaseTokenPresentado: vieja.token } }),
      "DELIGO_C3_LEASE_NO_TITULAR",
    )
    // La sucesora sí confirma y renueva.
    await db.adjuntoChat.update({ where: { id: vieja.id }, data: { subidaLeaseHasta: enMinutos(10), leaseTokenPresentado: nuevo } })
    await db.adjuntoChat.update({
      where: { id: vieja.id },
      data: { ...CONTENIDO(), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: nuevo },
    })
  })

  it("abandono: con lease vencido el barrido rechaza sin cambiar contenido; con cambios, no", async () => {
    const a = await admitido(pedidoA, { hasta: enMinutos(-1) })
    await falla(
      db.adjuntoChat.update({ where: { id: a.id }, data: { estado: "rechazado", motivoRechazo: "abandono", bytesReservados: 0 } }),
      "DELIGO_C3_ABANDONO_CON_CAMBIOS",
    )
    await db.adjuntoChat.update({
      where: { id: a.id },
      data: { estado: "rechazado", motivoRechazo: "abandono", subidaLeaseToken: null, subidaLeaseHasta: null },
    })
    // Un rechazado sin objeto se purga.
    await db.adjuntoChat.delete({ where: { id: a.id } })
  })
})

describe("M80 — descartado → eliminado sin mensaje (condición 1) y punto irreversible del borrado", () => {
  it("pendiente → descartado → (reclamo) → eliminado, sin mensaje, subidoEn ni vinculadoEn", async () => {
    const { id, token } = await admitido(pedidoA)
    await db.adjuntoChat.update({ where: { id }, data: { ...CONTENIDO(), estado: "pendiente", subidoEn: new Date(), leaseTokenPresentado: token } })
    await db.adjuntoChat.update({
      where: { id },
      data: { estado: "descartado", descartadoEn: new Date(), subidaLeaseToken: null, subidaLeaseHasta: null, leaseTokenPresentado: token },
    })
    await falla(db.adjuntoChat.update({ where: { id }, data: { estado: "eliminado", eliminadoEn: new Date() } }), "DELIGO_C3_BORRADO_SIN_RECLAMO")
    const job = await jobPara(id)
    await db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { reclamadoEn: new Date() } })
    await db.adjuntoChat.update({ where: { id }, data: { estado: "eliminado", eliminadoEn: new Date() } })
    const fila = await db.adjuntoChat.findUniqueOrThrow({ where: { id } })
    expect([fila.estado, fila.mensajeId, fila.vinculadoEn]).toEqual(["eliminado", null, null])
    // Un job privado reclamado no se borra antes de verificar. M81: tampoco se verifica antes del plazo diferido, ni
    // el adjunto marca el borrado verificado sin su job verificado (el ciclo completo, con el plazo, está en M81).
    await falla(db.chatAttachmentDeletionJob.delete({ where: { id: job } }), "DELIGO_C3_JOB_SIN_VERIFICAR")
    await db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { completadoEn: new Date() } })
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { verificadoEn: new Date() } }), "DELIGO_C3_VERIFICACION_PREMATURA")
    await falla(db.adjuntoChat.update({ where: { id }, data: { borradoVerificadoEn: new Date() } }), "DELIGO_C3_BORRADO_SIN_VERIFICAR")
    await falla(db.adjuntoChat.delete({ where: { id } }), "DELIGO_C3_BORRADO_SIN_VERIFICAR")
  })

  it("eliminando → vinculado sólo antes del reclamo; el reclamo es irreversible y exige estado borrable", async () => {
    const m = await mensaje(pedidoA)
    const id = await vinculado(pedidoA, m)
    // M81: el job nace sólo con el adjunto en borrado; si se revierte a vinculado queda sin reclamar y no se reclama.
    await falla(jobPara(id), "DELIGO_C3_JOB_ADJUNTO_NO_BORRABLE")
    await db.adjuntoChat.update({ where: { id }, data: { estado: "eliminando" } })
    const job = await jobPara(id)
    await db.adjuntoChat.update({ where: { id }, data: { estado: "vinculado" } })
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { reclamadoEn: new Date() } }), "DELIGO_C3_RECLAMO_ESTADO_INVALIDO")
    await db.adjuntoChat.update({ where: { id }, data: { estado: "eliminando" } })
    await db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { reclamadoEn: new Date() } })
    await falla(db.adjuntoChat.update({ where: { id }, data: { estado: "vinculado" } }), "DELIGO_C3_BORRADO_YA_RECLAMADO")
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { reclamadoEn: null } }), "DELIGO_C3_RECLAMO_IRREVERSIBLE")
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { adjuntoId: null } }), "DELIGO_C3_JOB_ADJUNTO_INMUTABLE")
    await db.adjuntoChat.update({ where: { id }, data: { estado: "eliminado", eliminadoEn: new Date() } })
  })
})

describe("M80 — heredados (condición 3)", () => {
  it("pendiente heredado sin sha/huella/bytes, vinculado sólo a su mensaje de origen; limpieza de URLs permitida", async () => {
    const pedidoH = await crearPedido("her")
    const m = await mensaje(pedidoH, { texto: "", imagenUrl: "https://res.cloudinary.com/demo/image/upload/v1/chat/x/foto.png" })
    const token = randomUUID()
    const base = {
      pedidoId: pedidoH,
      origen: "heredado",
      autorTipo: "heredado",
      autorRef: m,
      mensajeOrigenId: m,
      idempotencyKey: randomUUID(),
      estado: "pendiente",
      storageKey: `chat-adjuntos/${randomUUID().replace(/-/g, "")}`,
      tipo: "imagen",
      subidaLeaseToken: token,
      subidaLeaseHasta: enMinutos(5),
      subidaLeaseVersion: 1,
    }
    await falla(db.adjuntoChat.create({ data: { ...base, estado: "admitido", storageKey: null, tipo: null } }), "DELIGO_C3_ADJUNTO_ESTADO_INICIAL_INVALIDO")
    const otro = await mensaje(pedidoB)
    await falla(db.adjuntoChat.create({ data: { ...base, autorRef: otro, mensajeOrigenId: otro } }), "DELIGO_C3_MENSAJE_DE_OTRO_PEDIDO")
    const a = await db.adjuntoChat.create({ data: base })
    const otroMismoPedido = await mensaje(pedidoH)
    await falla(
      db.adjuntoChat.update({ where: { id: a.id }, data: { estado: "vinculado", mensajeId: otroMismoPedido, vinculadoEn: new Date(), leaseTokenPresentado: token } }),
      "adjuntos_chat_heredado_check",
    )
    // Vincular exige el objeto copiado e íntegro (subidoEn ⇒ sha256, bytes, mime).
    await falla(
      db.adjuntoChat.update({
        where: { id: a.id },
        data: { estado: "vinculado", mensajeId: m, vinculadoEn: new Date(), subidaLeaseToken: null, subidaLeaseHasta: null, leaseTokenPresentado: token },
      }),
      "adjuntos_chat_vinculado_check",
    )
    await db.adjuntoChat.update({
      where: { id: a.id },
      data: { sha256: hex("e"), bytes: 100, bytesReservados: 100, mimeType: "image/png", subidoEn: new Date(), leaseTokenPresentado: token },
    })
    await db.adjuntoChat.update({
      where: { id: a.id },
      data: { estado: "vinculado", mensajeId: m, vinculadoEn: new Date(), subidaLeaseToken: null, subidaLeaseHasta: null, leaseTokenPresentado: token },
    })
    // Incluso retenido, el mensaje puede soltar sus punteros públicos (el contenido queda en adjuntos_chat).
    await retencion(pedidoH, { alcance: "pedido" })
    await db.chatMensaje.update({ where: { id: m }, data: { imagenUrl: null } })
    await falla(db.chatMensaje.update({ where: { id: m }, data: { texto: "cambiado" } }), "DELIGO_C3_EVIDENCIA_RETENIDA")
  })
})

describe("M80 — retención coherente mensaje ↔ adjunto (condición 8)", () => {
  it("retener el mensaje protege su adjunto, y retener el adjunto protege su mensaje", async () => {
    const pedido = await crearPedido("ret1")
    const m1 = await mensaje(pedido)
    const a1 = await vinculado(pedido, m1)
    const m2 = await mensaje(pedido)
    const a2 = await vinculado(pedido, m2)
    const r = await retencion(pedido)
    await db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedido, mensajeId: m1 } })
    await db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedido, adjuntoId: a2 } })
    await falla(db.adjuntoChat.update({ where: { id: a1 }, data: { estado: "eliminando" } }), "DELIGO_C3_EVIDENCIA_RETENIDA")
    await falla(db.chatMensaje.delete({ where: { id: m2 } }), "DELIGO_C3_EVIDENCIA_RETENIDA")
    await falla(db.chatMensaje.update({ where: { id: m1 }, data: { texto: "otro" } }), "DELIGO_C3_EVIDENCIA_RETENIDA")
    await falla(db.adjuntoChat.update({ where: { id: a2 }, data: { estado: "eliminando" } }), "DELIGO_C3_EVIDENCIA_RETENIDA")
    // La marca de lectura y el enmascarado por cuenta eliminada (clienteId) siguen funcionando.
    await db.chatMensaje.update({ where: { id: m1 }, data: { leido: true, clienteId: null } })
    // Un mensaje no seleccionado del mismo pedido no está cubierto.
    const libre = await mensaje(pedido)
    await db.chatMensaje.delete({ where: { id: libre } })
  })

  it("la retención resuelta conserva 30 días de gracia; una vencida hace tiempo ya no cubre y se puede purgar", async () => {
    const pedido = await crearPedido("ret2")
    const m = await mensaje(pedido)
    const a = await vinculado(pedido, m)
    const vieja = await retencion(pedido, { alcance: "pedido", desde: new Date(Date.now() - 200 * DIA), hasta: new Date(Date.now() - 150 * DIA) })
    await db.adjuntoChat.update({ where: { id: a }, data: { estado: "eliminando" } })
    await db.adjuntoChat.update({ where: { id: a }, data: { estado: "vinculado" } })
    await db.retencionPedido.delete({ where: { id: vieja } })
    const r = await retencion(pedido, { alcance: "pedido" })
    await db.retencionPedido.update({ where: { id: r }, data: { resueltaEn: new Date(), estadoFinal: "resuelta", resueltaPor: `${P}superadmin` } })
    await falla(db.adjuntoChat.update({ where: { id: a }, data: { estado: "eliminando" } }), "DELIGO_C3_EVIDENCIA_RETENIDA")
    await falla(db.retencionPedido.delete({ where: { id: r } }), "DELIGO_C3_RETENCION_EN_EFECTO")
    await falla(
      db.retencionPedido.update({ where: { id: r }, data: { resueltaEn: new Date(), estadoFinal: "vencida" } }),
      "DELIGO_C3_RETENCION_INMUTABLE",
    )
    await falla(db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedido, mensajeId: m } }), "DELIGO_C3_RETENCION_NO_VIGENTE")
  })

  it("reglas de la retención: no nace resuelta, máximo 90 días, datos inmutables, elementos del mismo pedido", async () => {
    await falla(
      db.retencionPedido.create({
        data: { pedidoId: pedidoA, motivo: "reclamo", alcance: "pedido", hasta: new Date(Date.now() + DIA), creadaPor: "x", resueltaEn: new Date(), estadoFinal: "resuelta" },
      }),
      "DELIGO_C3_RETENCION_NACE_RESUELTA",
    )
    await falla(retencion(pedidoA, { hasta: new Date(Date.now() + 91 * DIA) }), "retenciones_pedido_plazo_check")
    const r = await retencion(pedidoA)
    await falla(db.retencionPedido.update({ where: { id: r }, data: { hasta: new Date(Date.now() + 20 * DIA) } }), "DELIGO_C3_RETENCION_INMUTABLE")
    const mB = await mensaje(pedidoB)
    await falla(db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedidoA, mensajeId: mB } }), "DELIGO_C3_MENSAJE_DE_OTRO_PEDIDO")
    const aB = await vinculado(pedidoB, await mensaje(pedidoB))
    await falla(db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedidoA, adjuntoId: aB } }), "retenciones_elementos_adjuntoId_pedidoId_fkey")
    // La retención de otro pedido no admite elementos de este (el trigger lo rechaza antes que la FK compuesta).
    await falla(db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedidoB, adjuntoId: aB } }), "DELIGO_C3_RETENCION_NO_VIGENTE")
    const e = await db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedidoA, mensajeId: await mensaje(pedidoA) } })
    await falla(db.retencionElemento.update({ where: { id: e.id }, data: { creadoEn: new Date() } }), "DELIGO_C3_RETENCION_INMUTABLE")
    await falla(db.retencionElemento.delete({ where: { id: e.id } }), "DELIGO_C3_RETENCION_EN_EFECTO")
  })

  it("el reclamo del worker sobre un adjunto en eliminando que quedó cubierto se rechaza", async () => {
    const pedido = await crearPedido("ret3")
    const m = await mensaje(pedido)
    const a = await vinculado(pedido, m)
    await db.adjuntoChat.update({ where: { id: a }, data: { estado: "eliminando" } })
    const job = await jobPara(a)
    const r = await retencion(pedido)
    await db.retencionElemento.create({ data: { retencionId: r, pedidoId: pedido, mensajeId: m } })
    await falla(db.chatAttachmentDeletionJob.update({ where: { id: job }, data: { reclamadoEn: new Date() } }), "DELIGO_C3_EVIDENCIA_RETENIDA")
    // Antes del reclamo, la reversión a vinculado sigue disponible.
    await db.adjuntoChat.update({ where: { id: a }, data: { estado: "vinculado" } })
  })

  it("carrera real: una retención en curso bloquea el paso a eliminando y, al confirmarse, lo rechaza", async () => {
    const pedido = await crearPedido("race")
    const m = await mensaje(pedido)
    const a = await vinculado(pedido, m)

    let liberar: () => void = () => {}
    const puerta = new Promise<void>((resolve) => (liberar = resolve))
    let retencionTomada: () => void = () => {}
    const tomada = new Promise<void>((resolve) => (retencionTomada = resolve))

    const tx1 = db.$transaction(
      async (tx) => {
        const r = await tx.retencionPedido.create({
          data: { pedidoId: pedido, motivo: "contracargo", alcance: "seleccion", hasta: new Date(Date.now() + 5 * DIA), creadaPor: `${P}superadmin` },
        })
        await tx.retencionElemento.create({ data: { retencionId: r.id, pedidoId: pedido, adjuntoId: a } })
        retencionTomada()
        await puerta
      },
      { timeout: 30_000, maxWait: 10_000 },
    )
    await tomada

    let resuelta = false
    const tx2 = db.adjuntoChat
      .update({ where: { id: a }, data: { estado: "eliminando" } })
      .then(
        () => ({ ok: true as const }),
        (e: unknown) => ({ ok: false as const, mensaje: String((e as Error)?.message ?? e) }),
      )
      .finally(() => {
        resuelta = true
      })
    await new Promise((r) => setTimeout(r, 750))
    expect(resuelta).toBe(false) // espera el bloqueo del pedido tomado por la retención
    liberar()
    await tx1
    const resultado = await tx2
    expect(resultado.ok).toBe(false)
    expect(resultado.ok === false && resultado.mensaje).toContain("DELIGO_C3_EVIDENCIA_RETENIDA")
    expect((await db.adjuntoChat.findUniqueOrThrow({ where: { id: a } })).estado).toBe("vinculado")
  })
})

describe("M80 — compatibilidad con la versión anterior", () => {
  it("caminos existentes sin retención: crear, leer, enmascarar, borrar mensajes y jobs públicos", async () => {
    const m = await mensaje(pedidoA, { imagenUrl: "https://res.cloudinary.com/demo/image/upload/v1/chat/x/y.png" })
    await db.chatMensaje.update({ where: { id: m }, data: { leido: true } })
    await db.chatMensaje.update({ where: { id: m }, data: { texto: "Mensaje no disponible", imagenUrl: null, clienteId: null } })
    const job = await db.chatAttachmentDeletionJob.create({
      data: { provider: "cloudinary", resourceType: "image", identifier: `${P}legacy-${randomUUID()}` },
    })
    await db.chatAttachmentDeletionJob.update({ where: { id: job.id }, data: { attempts: { increment: 1 }, lastAttemptAt: new Date() } })
    await db.chatAttachmentDeletionJob.delete({ where: { id: job.id } })
    await db.chatMensaje.delete({ where: { id: m } })
    // Un job privado no puede usar un proveedor público.
    const aId = await vinculado(pedidoA, await mensaje(pedidoA))
    await falla(
      db.chatAttachmentDeletionJob.create({ data: { provider: "cloudinary", resourceType: "raw", identifier: `${P}x-${aId}`, adjuntoId: aId } }),
      "chat_attachment_deletion_jobs_privado_check",
    )
  })

  it("las columnas nuevas del outbox son nulas para los jobs existentes (INSERT con la forma anterior)", async () => {
    const id = `${P}raw-${randomUUID()}`
    await db.$executeRawUnsafe(
      `INSERT INTO "chat_attachment_deletion_jobs" ("id", "provider", "resourceType", "identifier") VALUES ($1, 'local', 'file', $2)`,
      id,
      `uploads/chat/${id}.png`,
    )
    const fila = await db.chatAttachmentDeletionJob.findUniqueOrThrow({ where: { id } })
    expect([fila.adjuntoId, fila.reclamadoEn, fila.completadoEn, fila.verificadoEn, fila.agotadoEn]).toEqual([null, null, null, null, null])
    await db.chatAttachmentDeletionJob.delete({ where: { id } })
  })

  it("el verificador sigue en verde con todas las filas legítimas creadas por esta suite", async () => {
    const r = await verificarM80(db)
    expect(r.invariantes).toEqual({
      adjunto_vinculado_a_mensaje_de_otro_pedido: 0,
      heredado_de_mensaje_de_otro_pedido: 0,
      elemento_retenido_de_otro_pedido: 0,
      retencion_mayor_a_90_dias: 0,
      token_presentado_en_reposo: 0,
      eliminado_sin_reclamo_de_borrado: 0,
      borrado_reclamado_de_adjunto_no_borrable: 0,
      job_privado_con_proveedor_publico: 0,
      job_privado_con_clave_distinta_del_adjunto: 0,
      job_huerfano_con_clave_de_adjunto: 0,
      adjunto_con_mas_de_un_job: 0,
    })
    expect(r.ok).toBe(true)
    expect(r.adjuntosPorEstado.vinculado).toBeGreaterThan(0)
  })
})
