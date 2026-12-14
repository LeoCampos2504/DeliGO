/// <reference types="bun-types" />
// ============================================
// T7-F19-C3-C — M82 contra PostgreSQL REAL efímero
// ============================================
// CHECK de autoría, índice único parcial de idempotencia, trigger de inmutabilidad de la autoría y del enmascarado,
// compatibilidad con las escrituras anteriores (insert sin columnas nuevas) y verificador de sólo lectura. Sólo corre
// contra la base efímera del CI; nunca contra una base persistente.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "crypto"
import { db } from "@/lib/db"
import { verificarM82 } from "./verificador-m82"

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

const P = `c3c-m82-${randomUUID().slice(0, 8)}-`
const H = "a".repeat(64)
let negocioId = ""
let pedidoId = ""

beforeAll(async () => {
  if (!integracion) return
  const negocio = await db.negocio.create({
    data: { nombre: `${P}negocio`, slug: `${P}negocio`, usuario: `${P}negocio`, email: `${P}negocio@example.test`, password: "fixture", aprobado: true },
  })
  negocioId = negocio.id
  pedidoId = (await db.pedido.create({
    data: { negocioId, negocioSlug: `${P}negocio`, negocioNombre: `${P}negocio`, clienteNombre: `${P}alias`, total: 100, totalProductos: 100, metodoEntrega: "retiro", estado: "recibido" },
  })).id
})

afterAll(async () => {
  if (integracion) await db.$disconnect()
})

// Funciones async: `expect(...).rejects` necesita una Promise nativa (no una PrismaPromise).
const insertar = async (columnas: Record<string, unknown>) =>
  db.chatMensaje.create({ data: { pedidoId, remitente: "cliente", texto: "hola", fecha: new Date(), leido: false, ...columnas } })
const actualizar = async (id: string, data: Record<string, unknown>) => db.chatMensaje.update({ where: { id }, data })

it("compatibilidad: un insert sin columnas nuevas (código anterior) queda con autoría vacía y sin marca", async () => {
  const id = randomUUID()
  await db.$executeRaw`INSERT INTO "chat_mensajes" ("id","pedidoId","remitente","texto","leido","fecha") VALUES (${id}, ${pedidoId}, 'cliente', 'previo', false, now())`
  const m = await db.chatMensaje.findUniqueOrThrow({ where: { id } })
  expect([m.autorInvitado, m.enmascaradoEn, m.autorTipo, m.autorRef, m.claveIdempotencia, m.huellaIdempotencia]).toEqual([false, null, null, null, null, null])
})

it("CHECK: autoría invitada sólo del comprador; tipos válidos; autor completo; clave con autor y huella", async () => {
  await expect(insertar({ remitente: "vendedor", autorInvitado: true })).rejects.toThrow()
  await expect(insertar({ autorTipo: "heredado", autorRef: "x" })).rejects.toThrow()
  await expect(insertar({ autorTipo: "cliente" })).rejects.toThrow()
  await expect(insertar({ autorRef: "x" })).rejects.toThrow()
  await expect(insertar({ autorTipo: "invitado", autorRef: "s1", autorInvitado: false })).rejects.toThrow()
  await expect(insertar({ claveIdempotencia: randomUUID() })).rejects.toThrow()
  await expect(insertar({ autorTipo: "invitado", autorRef: "s1", autorInvitado: true, claveIdempotencia: randomUUID() })).rejects.toThrow()
  const ok = await insertar({ autorTipo: "invitado", autorRef: "s1", autorInvitado: true, claveIdempotencia: randomUUID(), huellaIdempotencia: H })
  expect(ok.autorInvitado).toBe(true)
})

it("índice único parcial: la misma clave del mismo autor en el pedido una sola vez; sin clave no limita", async () => {
  const clave = randomUUID()
  await insertar({ autorTipo: "invitado", autorRef: "s2", autorInvitado: true, claveIdempotencia: clave, huellaIdempotencia: H })
  await expect(insertar({ autorTipo: "invitado", autorRef: "s2", autorInvitado: true, claveIdempotencia: clave, huellaIdempotencia: H })).rejects.toThrow()
  // Otro autor con la misma clave sí puede.
  await insertar({ autorTipo: "invitado", autorRef: "s3", autorInvitado: true, claveIdempotencia: clave, huellaIdempotencia: H })
  await insertar({ autorTipo: "invitado", autorRef: "s2", autorInvitado: true })
  await insertar({ autorTipo: "invitado", autorRef: "s2", autorInvitado: true })
})

it("trigger: la autoría y la idempotencia son inmutables; el enmascarado se fija una vez y no se revierte", async () => {
  const m = await insertar({ autorTipo: "invitado", autorRef: "s4", autorInvitado: true, claveIdempotencia: randomUUID(), huellaIdempotencia: H })
  for (const cambio of [{ autorInvitado: false, autorTipo: null, autorRef: null }, { autorRef: "otra" }, { claveIdempotencia: randomUUID() }, { huellaIdempotencia: "b".repeat(64) }]) {
    await expect(actualizar(m.id, cambio)).rejects.toThrow(/DELIGO_C3_AUTORIA_INMUTABLE/)
  }
  // Las columnas de siempre (leído) se siguen actualizando.
  await actualizar(m.id, { leido: true })
  const marca = new Date()
  await actualizar(m.id, { enmascaradoEn: marca })
  await expect(actualizar(m.id, { enmascaradoEn: null })).rejects.toThrow(/DELIGO_C3_ENMASCARADO_INMUTABLE/)
  await expect(actualizar(m.id, { enmascaradoEn: new Date(marca.getTime() + 1000) })).rejects.toThrow(/DELIGO_C3_ENMASCARADO_INMUTABLE/)
  // Repetir el mismo valor no cambia nada y se admite (escrituras idempotentes).
  await actualizar(m.id, { enmascaradoEn: marca })
})

it("verificador de sólo lectura: M82 completa e invariantes en 0", async () => {
  const r = await verificarM82(db)
  expect(r).toMatchObject({ ok: true, columnasFaltantes: [], restriccionesFaltantesOSinValidar: [], indicesFaltantes: [], triggerActivo: true })
  expect(r.mensajes.invitados).toBeGreaterThan(0)
  expect(Object.values(r.invariantes).every((n) => n === 0)).toBe(true)
})
