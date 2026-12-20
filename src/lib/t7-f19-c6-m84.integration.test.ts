// ============================================================================================================
// T7-F19-C6 etapa 3 — M84 sobre PostgreSQL real, con SQL directo (diseño C6 §2.4.2–§2.4.5)
// ============================================================================================================
// Cada caso escribe con SQL directo, sin pasar por la aplicación, y comprueba el trigger inmediato («error») o la
// verificación diferida al commit («commit»). Cubre la permanencia de la fila de pedidos_invitado (L), las
// anulaciones sólo por borrado real de la cuenta (N), la asociación de mensajes (B), las relaciones al commit (I),
// la concurrencia con dos conexiones y en los dos órdenes (C), las cascadas legítimas (K), cambios de claves y
// TRUNCATE (X) y el rollback (R). La vinculación de las pruebas sigue el orden obligatorio de §2.4.4.
//
// Sólo contra la base efímera (mismas guardas que las demás integraciones).
// ============================================================================================================

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { createHash, randomUUID } from "crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"

const connection = process.env.DELIGO_TEST_DATABASE_URL
if (process.env.DELIGO_EPHEMERAL_TEST_DB !== "1" || !connection || connection !== process.env.DATABASE_URL ||
  !/^postgres(?:ql)?:\/\/[^@]*@(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(connection)) {
  throw new Error("Integración M84: requiere la base efímera local (DELIGO_EPHEMERAL_TEST_DB=1)")
}

setDefaultTimeout(60_000)

type Tx = Prisma.TransactionClient
const prefijo = `test-f19c6m84-${randomUUID()}`
const negocioId = `${prefijo}-negocio`
const slug = `${prefijo}-slug`
let contador = 0
let interbloqueosAlInicio = 0

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms))
const sql = (t: Tx | typeof db, texto: string, ...valores: unknown[]) => t.$executeRawUnsafe(texto, ...valores)

async function cliente(): Promise<string> {
  const id = `${prefijo}-cli-${++contador}`
  await db.cliente.create({ data: { id, nombre: id, email: `${id}@example.test`, telefono: "" } })
  return id
}

async function sesionInvitada(): Promise<string> {
  const id = `${prefijo}-ses-${++contador}`
  await sql(db, `INSERT INTO "sesiones_invitado" ("id", "tokenHash", "expiraSinPedidosEn") VALUES ($1, $2, now() + interval '1 day')`,
    id, createHash("sha256").update(id).digest("hex"))
  return id
}

/** Pedido invitado sin vincular con su fila, su sesión de origen y un acceso vigente. */
async function invitado(): Promise<{ pedidoId: string; sesionId: string }> {
  const pedidoId = `${prefijo}-ped-${String(++contador).padStart(4, "0")}`
  await db.pedido.create({
    data: {
      id: pedidoId, negocioId, negocioSlug: slug, negocioNombre: "negocio", clienteId: null, clienteNombre: "invitado",
      total: 100, totalProductos: 100, metodoEntrega: "retiro", estado: "entregado", entregadoFecha: new Date(),
    },
  })
  const sesionId = await sesionInvitada()
  await sql(db, `INSERT INTO "pedidos_invitado" ("pedidoId", "sesionOrigenId") VALUES ($1, $2)`, pedidoId, sesionId)
  await acceso(db, pedidoId, sesionId)
  return { pedidoId, sesionId }
}

/** Revoca el acceso original: el índice accesos_pedido_invitado_un_activo admite un solo acceso vigente por pedido. */
async function sinAccesoVigente(pedidoId: string) {
  await sql(db, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = now(), "motivoRevocacion" = 'canje' WHERE "pedidoId" = $1 AND "revocadoEn" IS NULL`, pedidoId)
}

function acceso(t: Tx | typeof db, pedidoId: string, sesionId: string) {
  return sql(t, `INSERT INTO "accesos_pedido_invitado" ("pedidoId", "sesionId") VALUES ($1, $2)`, pedidoId, sesionId)
}

async function mensajeInvitado(t: Tx | typeof db, pedidoId: string, sesionId: string): Promise<string> {
  const id = `${prefijo}-msg-${++contador}`
  await sql(t, `INSERT INTO "chat_mensajes" ("id", "pedidoId", "remitente", "texto", "autorInvitado", "autorTipo", "autorRef")
    VALUES ($1, $2, 'cliente', 'hola', true, 'invitado', $3)`, id, pedidoId, sesionId)
  return id
}

async function clave(t: Tx | typeof db, pedidoId: string, sesionId: string, estado: "ACTIVA" | "REVOCADA" = "ACTIVA"): Promise<string> {
  const id = `${prefijo}-clave-${++contador}`
  await sql(t, `INSERT INTO "claves_recuperacion_invitado" ("id", "pedidoId", "digest", "versionSecreto", "estado", "emitidaPorSesionId",
      "revocadaEn", "motivoRevocacion") VALUES ($1, $2, $3, '0123456789abcdef', $4, $5, $6, $7)`,
    id, pedidoId, createHash("sha256").update(id).digest("hex"), estado, sesionId,
    estado === "REVOCADA" ? new Date() : null, estado === "REVOCADA" ? "regenerada" : null)
  return id
}

/** Bloqueos del orden global de §4 (revisión 3): pedido FOR UPDATE, fila invitada FOR NO KEY UPDATE, cuenta FOR SHARE. */
async function bloquearParaVincular(t: Tx, pedidoId: string, clienteId: string) {
  await t.$queryRawUnsafe(`SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, pedidoId)
  await t.$queryRawUnsafe(`SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = $1 FOR NO KEY UPDATE`, pedidoId)
  await t.$queryRawUnsafe(`SELECT 1 FROM "clientes" WHERE "id" = $1 FOR SHARE`, clienteId)
}

/** Efectos de la vinculación en el orden obligatorio de §2.4.4 (pasos 2 a 5). */
async function efectosVincular(t: Tx, pedidoId: string, clienteId: string, sesionVinculante?: string) {
  await sql(t, `UPDATE "pedidos" SET "clienteId" = $2 WHERE "id" = $1 AND "clienteId" IS NULL`, pedidoId, clienteId)
  await sql(t, `UPDATE "pedidos_invitado" SET "vinculadoClienteId" = $2, "vinculadoEn" = clock_timestamp() WHERE "pedidoId" = $1`, pedidoId, clienteId)
  await sql(t, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = now(), "motivoRevocacion" = 'vinculacion'
    WHERE "pedidoId" = $1 AND "revocadoEn" IS NULL`, pedidoId)
  await sql(t, `DELETE FROM "reservas_canje_invitado" WHERE "claveId" IN (SELECT "id" FROM "claves_recuperacion_invitado" WHERE "pedidoId" = $1)`, pedidoId)
  await sql(t, `UPDATE "claves_recuperacion_invitado" SET "estado" = 'REVOCADA', "revocadaEn" = now(), "motivoRevocacion" = 'vinculacion'
    WHERE "pedidoId" = $1 AND "estado" = 'ACTIVA'`, pedidoId)
  if (sesionVinculante) {
    await sql(t, `UPDATE "chat_mensajes" SET "borradoConClienteId" = $2 WHERE "pedidoId" = $1 AND "autorTipo" = 'invitado'
      AND "autorRef" = $3 AND "enmascaradoEn" IS NULL`, pedidoId, clienteId, sesionVinculante)
  }
}

async function vincular(pedidoId: string, clienteId: string, sesionVinculante?: string) {
  await db.$transaction(async (t) => {
    await bloquearParaVincular(t, pedidoId, clienteId)
    await efectosVincular(t, pedidoId, clienteId, sesionVinculante)
  })
}

/** Borrado legítimo de la cuenta (orden de §2.4.4): enmascarar asociados, anular titularidad, borrar la fila. */
async function borrarCuenta(t: Tx, clienteId: string, enmascarar = true) {
  if (enmascarar) {
    await sql(t, `UPDATE "chat_mensajes" SET "enmascaradoEn" = now() WHERE "borradoConClienteId" = $1 AND "enmascaradoEn" IS NULL`, clienteId)
  }
  await sql(t, `UPDATE "pedidos" SET "clienteId" = NULL WHERE "clienteId" = $1`, clienteId)
  await sql(t, `DELETE FROM "clientes" WHERE "id" = $1`, clienteId)
}

function textoError(e: unknown): string {
  const x = e as { message?: unknown; meta?: unknown; code?: unknown }
  return `${String(x?.message ?? e)} ${JSON.stringify(x?.meta ?? {})} ${String(x?.code ?? "")}`
}

/** Ejecuta `fn` en una transacción propia y exige que falle (en una sentencia o al commit) con `codigo`. */
async function fallaCon(codigo: string | RegExp, fn: (t: Tx) => Promise<unknown>, opciones?: { isolationLevel?: Prisma.TransactionIsolationLevel }) {
  let error: unknown = null
  try {
    await db.$transaction(async (t) => { await fn(t) }, { maxWait: 10_000, timeout: 30_000, ...opciones })
  } catch (e) { error = e }
  expect(error).not.toBeNull()
  const texto = textoError(error)
  if (typeof codigo === "string") expect(texto).toContain(codigo)
  else expect(texto).toMatch(codigo)
}

/** Transacción que hace `antes`, avisa y queda abierta hasta que se la suelta. */
function abierta(antes: (t: Tx) => Promise<unknown>, opciones?: { isolationLevel?: Prisma.TransactionIsolationLevel }) {
  let listo!: () => void
  const hecho = new Promise<void>((r) => { listo = r })
  let soltar!: () => void
  const barrera = new Promise<void>((r) => { soltar = r })
  const tx = db.$transaction(async (t) => { await antes(t); listo(); await barrera }, { maxWait: 10_000, timeout: 60_000, ...opciones })
  const resultado = tx.then(() => null, (e: unknown) => e)
  void resultado.then(() => listo()) // una transacción que falla antes de la barrera no deja la espera colgada
  return { hecho, soltar: async () => { soltar(); return resultado }, resultado }
}

async function esperando(n = 1): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const filas = await db.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*)::bigint AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`
    if (Number(filas[0].n) >= n) return
    await pausa(25)
  }
  throw new Error(`no hubo ${n} backend(s) esperando un bloqueo`)
}

async function sinEsperas(ms = 300): Promise<void> {
  await pausa(ms)
  const filas = await db.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*)::bigint AS n FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`
  expect(Number(filas[0].n)).toBe(0)
}

async function contarInterbloqueos(): Promise<number> {
  const filas = await db.$queryRaw<Array<{ n: bigint }>>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`
  return Number(filas[0].n)
}

async function estado(pedidoId: string) {
  const [fila] = await db.$queryRawUnsafe<Array<{ clienteId: string | null; vinculadoClienteId: string | null; vinculadoEn: Date | null }>>(
    `SELECT p."clienteId", pi."vinculadoClienteId", pi."vinculadoEn" FROM "pedidos" p
     JOIN "pedidos_invitado" pi ON pi."pedidoId" = p."id" WHERE p."id" = $1`, pedidoId)
  const [{ vigentes }] = await db.$queryRawUnsafe<Array<{ vigentes: bigint }>>(
    `SELECT count(*)::bigint AS vigentes FROM "accesos_pedido_invitado" WHERE "pedidoId" = $1 AND "revocadoEn" IS NULL`, pedidoId)
  return { ...fila, accesosVigentes: Number(vigentes) }
}

async function borradoCon(mensajeId: string): Promise<string | null> {
  const [fila] = await db.$queryRawUnsafe<Array<{ b: string | null }>>(`SELECT "borradoConClienteId" AS b FROM "chat_mensajes" WHERE "id" = $1`, mensajeId)
  return fila.b
}

beforeAll(async () => {
  interbloqueosAlInicio = await contarInterbloqueos()
  await db.negocio.create({
    data: { id: negocioId, nombre: negocioId, slug, usuario: negocioId, email: `${negocioId}@example.test`, password: "fixture", aprobado: true, suspendido: false },
  })
})

afterAll(async () => {
  // Limpieza por prefijo: borrar el pedido es el borrado real que M84 admite (arrastra su fila invitada, accesos,
  // claves, reservas y mensajes); después las sesiones, las cuentas (ya sin mensajes asociados) y el negocio.
  const like = `${prefijo}-%`
  await sql(db, `DELETE FROM "pedidos" WHERE "id" LIKE $1`, like)
  await sql(db, `DELETE FROM "sesiones_invitado" WHERE "id" LIKE $1`, like)
  await sql(db, `DELETE FROM "clientes" WHERE "id" LIKE $1`, like)
  await sql(db, `DELETE FROM "negocios" WHERE "id" = $1`, negocioId)
  await db.$disconnect()
})

// ---------------------------------------------------------------------------------------------------------
// L — la fila de pedidos_invitado es permanente mientras exista el pedido
// ---------------------------------------------------------------------------------------------------------

test("L1: no se borra la fila de un pedido vinculado (y no se puede recrear sin marca)", async () => {
  const { pedidoId, sesionId } = await invitado()
  await vincular(pedidoId, await cliente())
  await fallaCon("DELIGO_C6_FILA_INVITADA_PERMANENTE", (t) => sql(t, `DELETE FROM "pedidos_invitado" WHERE "pedidoId" = $1`, pedidoId))
  // Recrearla exige borrarla primero; además el alta rechaza una fila para un pedido con cuenta.
  await fallaCon(/DELIGO_C6_ALTA_CON_CUENTA|pedidos_invitado_pkey|duplicate key/, (t) =>
    sql(t, `INSERT INTO "pedidos_invitado" ("pedidoId", "sesionOrigenId") VALUES ($1, $2)`, pedidoId, sesionId))
  expect((await estado(pedidoId)).vinculadoEn).not.toBeNull()
})

test("L2: tampoco se borra la fila de un pedido sin vincular", async () => {
  const { pedidoId } = await invitado()
  await fallaCon("DELIGO_C6_FILA_INVITADA_PERMANENTE", (t) => sql(t, `DELETE FROM "pedidos_invitado" WHERE "pedidoId" = $1`, pedidoId))
})

test("L3: TRUNCATE de pedidos_invitado se rechaza", async () => {
  await invitado()
  await fallaCon("DELIGO_C6_FILA_INVITADA_PERMANENTE", async (t) => { await sql(t, `TRUNCATE "pedidos_invitado" CASCADE`); throw new Error("NO_FALLO") })
})

test("L4: borrar el pedido pasa y la cascada se lleva la fila invitada, el acceso y el mensaje asociado", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, cuenta, sesionId)
  expect(await borradoCon(msg)).toBe(cuenta)
  await db.$transaction(async (t) => { await sql(t, `DELETE FROM "pedidos" WHERE "id" = $1`, pedidoId) })
  const [{ n }] = await db.$queryRawUnsafe<Array<{ n: bigint }>>(
    `SELECT (SELECT count(*) FROM "pedidos_invitado" WHERE "pedidoId" = $1) + (SELECT count(*) FROM "accesos_pedido_invitado" WHERE "pedidoId" = $1)
      + (SELECT count(*) FROM "chat_mensajes" WHERE "pedidoId" = $1) AS n`, pedidoId)
  expect(Number(n)).toBe(0)
})

test("L5: la fila nace sin vincular y para un pedido sin cuenta", async () => {
  const cuenta = await cliente()
  const sesion = await sesionInvitada()
  const alta = async (clienteId: string | null) => {
    const id = `${prefijo}-ped-${String(++contador).padStart(4, "0")}`
    await db.pedido.create({ data: { id, negocioId, negocioSlug: slug, negocioNombre: "n", clienteId, clienteNombre: "x", total: 1, totalProductos: 1, metodoEntrega: "retiro", estado: "recibido" } })
    return id
  }
  const sinCuenta = await alta(null)
  await fallaCon("DELIGO_C6_ALTA_VINCULADA", (t) => sql(t,
    `INSERT INTO "pedidos_invitado" ("pedidoId", "sesionOrigenId", "vinculadoEn") VALUES ($1, $2, now())`, sinCuenta, sesion))
  await fallaCon("DELIGO_C6_ALTA_VINCULADA", (t) => sql(t,
    `INSERT INTO "pedidos_invitado" ("pedidoId", "sesionOrigenId", "vinculadoClienteId", "vinculadoEn") VALUES ($1, $2, $3, now())`, sinCuenta, sesion, cuenta))
  await fallaCon("DELIGO_C6_ALTA_CON_CUENTA", async (t) => sql(t,
    `INSERT INTO "pedidos_invitado" ("pedidoId", "sesionOrigenId") VALUES ($1, $2)`, await alta(cuenta), sesion))
})

// ---------------------------------------------------------------------------------------------------------
// N — vínculo y titularidad sólo vuelven a nulo por el borrado real de la cuenta
// ---------------------------------------------------------------------------------------------------------

test("N1: anular vinculadoClienteId con la cuenta viva se rechaza", async () => {
  const { pedidoId } = await invitado()
  await vincular(pedidoId, await cliente())
  await fallaCon("DELIGO_C6_VINCULO_SIN_BORRADO", (t) => sql(t, `UPDATE "pedidos_invitado" SET "vinculadoClienteId" = NULL WHERE "pedidoId" = $1`, pedidoId))
})

test("N2: anular sólo pedidos.clienteId sin borrar la cuenta falla al commit", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  await vincular(pedidoId, cuenta)
  await fallaCon("titularidad distinta del vinculo", (t) => sql(t, `UPDATE "pedidos" SET "clienteId" = NULL WHERE "id" = $1`, pedidoId))
  expect((await estado(pedidoId)).clienteId).toBe(cuenta)
})

test("N3: anular las dos a la vez se rechaza en la anulación del vínculo", async () => {
  const { pedidoId } = await invitado()
  await vincular(pedidoId, await cliente())
  await fallaCon("DELIGO_C6_VINCULO_SIN_BORRADO", async (t) => {
    await sql(t, `UPDATE "pedidos" SET "clienteId" = NULL WHERE "id" = $1`, pedidoId)
    await sql(t, `UPDATE "pedidos_invitado" SET "vinculadoClienteId" = NULL WHERE "pedidoId" = $1`, pedidoId)
  })
})

test("N4: borrado legítimo de la cuenta pasa; vinculadoEn intacto, vínculo y titularidad nulos", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, cuenta, sesionId)
  const antes = (await estado(pedidoId)).vinculadoEn
  await db.$transaction((t) => borrarCuenta(t, cuenta))
  const despues = await estado(pedidoId)
  expect(despues.vinculadoEn?.toISOString()).toBe(antes?.toISOString())
  expect(despues.vinculadoClienteId).toBeNull()
  expect(despues.clienteId).toBeNull()
  expect(await borradoCon(msg)).toBeNull()
})

test("N5: después del borrado no se puede reasignar ni volver a vincular", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  const otra = await cliente()
  await vincular(pedidoId, cuenta)
  await db.$transaction((t) => borrarCuenta(t, cuenta))
  await fallaCon("DELIGO_C6_TITULARIDAD_INVITADA", (t) => sql(t, `UPDATE "pedidos" SET "clienteId" = $2 WHERE "id" = $1`, pedidoId, otra))
  await fallaCon("DELIGO_C6_VINCULO_INMUTABLE", (t) => sql(t, `UPDATE "pedidos_invitado" SET "vinculadoClienteId" = $2 WHERE "pedidoId" = $1`, pedidoId, otra))
})

test("N6: vinculadoEn no cambia ni vuelve a nulo, y sesionOrigenId no cambia", async () => {
  const { pedidoId } = await invitado()
  await vincular(pedidoId, await cliente())
  const otraSesion = await sesionInvitada()
  await fallaCon("DELIGO_C6_VINCULO_INMUTABLE", (t) => sql(t, `UPDATE "pedidos_invitado" SET "vinculadoEn" = "vinculadoEn" + interval '1 second' WHERE "pedidoId" = $1`, pedidoId))
  await fallaCon("DELIGO_C6_VINCULO_INMUTABLE", (t) => sql(t, `UPDATE "pedidos_invitado" SET "vinculadoEn" = NULL, "vinculadoClienteId" = NULL WHERE "pedidoId" = $1`, pedidoId))
  await fallaCon("DELIGO_C6_FILA_INVITADA_INMUTABLE", (t) => sql(t, `UPDATE "pedidos_invitado" SET "sesionOrigenId" = $2 WHERE "pedidoId" = $1`, pedidoId, otraSesion))
})

// ---------------------------------------------------------------------------------------------------------
// B — asociación de mensajes para el borrado
// ---------------------------------------------------------------------------------------------------------

test("B1: desasociar un mensaje con la cuenta viva se rechaza", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, cuenta, sesionId)
  await fallaCon("DELIGO_C6_ASOCIACION_PERMANENTE", (t) => sql(t, `UPDATE "chat_mensajes" SET "borradoConClienteId" = NULL WHERE "id" = $1`, msg))
  expect(await borradoCon(msg)).toBe(cuenta)
})

test("B2: una cuenta con un mensaje asociado sin enmascarar no se borra (piso de rollback)", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, cuenta, sesionId)
  await fallaCon("DELIGO_C6_ASOCIACION_SIN_ENMASCARAR", (t) => borrarCuenta(t, cuenta, false))
  expect((await estado(pedidoId)).clienteId).toBe(cuenta)
})

test("B3: enmascarar y después borrar la cuenta pasa; el SET NULL anula la asociación", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, cuenta, sesionId)
  await db.$transaction((t) => borrarCuenta(t, cuenta))
  const [fila] = await db.$queryRawUnsafe<Array<{ b: string | null; e: Date | null; autorRef: string | null }>>(
    `SELECT "borradoConClienteId" AS b, "enmascaradoEn" AS e, "autorRef" FROM "chat_mensajes" WHERE "id" = $1`, msg)
  expect(fila.b).toBeNull()
  expect(fila.e).not.toBeNull()
  expect(fila.autorRef).toBe(sesionId) // la autoría histórica no cambia
})

test("B4: un mensaje no nace asociado", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  await vincular(pedidoId, cuenta)
  await fallaCon("DELIGO_C6_ASOCIACION_PERMANENTE", (t) => sql(t,
    `INSERT INTO "chat_mensajes" ("id", "pedidoId", "remitente", "texto", "autorInvitado", "autorTipo", "autorRef", "borradoConClienteId")
     VALUES ($1, $2, 'cliente', 'x', true, 'invitado', $3, $4)`, `${prefijo}-msg-${++contador}`, pedidoId, sesionId, cuenta))
})

test("B5: no se asocia a otra cuenta ni en un pedido sin vincular, y no pasa de una cuenta a otra", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const otra = await cliente()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  // Sin vincular todavía.
  await fallaCon("DELIGO_C6_ASOCIACION_PERMANENTE", (t) => sql(t, `UPDATE "chat_mensajes" SET "borradoConClienteId" = $2 WHERE "id" = $1`, msg, cuenta))
  await vincular(pedidoId, cuenta)
  // Hacia una cuenta que no es la vinculada.
  await fallaCon("DELIGO_C6_ASOCIACION_PERMANENTE", (t) => sql(t, `UPDATE "chat_mensajes" SET "borradoConClienteId" = $2 WHERE "id" = $1`, msg, otra))
  await db.$transaction(async (t) => { await sql(t, `UPDATE "chat_mensajes" SET "borradoConClienteId" = $2 WHERE "id" = $1`, msg, cuenta) })
  // De una cuenta a otra.
  await fallaCon("DELIGO_C6_ASOCIACION_PERMANENTE", (t) => sql(t, `UPDATE "chat_mensajes" SET "borradoConClienteId" = $2 WHERE "id" = $1`, msg, otra))
})

test("B6: un mensaje asociado sin enmascarar no se borra", async () => {
  const { pedidoId, sesionId } = await invitado()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, await cliente(), sesionId)
  await fallaCon("DELIGO_C6_ASOCIACION_SIN_ENMASCARAR", (t) => sql(t, `DELETE FROM "chat_mensajes" WHERE "id" = $1`, msg))
})

// ---------------------------------------------------------------------------------------------------------
// I — relaciones entre tablas al commit
// ---------------------------------------------------------------------------------------------------------

test("I1: un pedido vinculado no admite un acceso vigente, una clave ACTIVA ni una reserva", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const claveRevocada = await clave(db, pedidoId, sesionId, "REVOCADA")
  await vincular(pedidoId, cuenta)
  const otraSesion = await sesionInvitada()
  await fallaCon("acceso invitado vigente en un pedido vinculado", (t) => acceso(t, pedidoId, otraSesion))
  await fallaCon("acceso invitado vigente en un pedido vinculado", (t) => sql(t,
    `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = NULL, "motivoRevocacion" = NULL WHERE "pedidoId" = $1`, pedidoId))
  await fallaCon("clave activa en un pedido vinculado", (t) => clave(t, pedidoId, sesionId))
  await fallaCon("reserva de canje en un pedido vinculado", (t) => sql(t,
    `INSERT INTO "reservas_canje_invitado" ("claveId", "sesionId", "venceEn", "topeEn") VALUES ($1, $2, now() + interval '5 minutes', now() + interval '10 minutes')`,
    claveRevocada, otraSesion))
  // Sin vincular, todo eso sigue permitido.
  const libre = await invitado()
  await sinAccesoVigente(libre.pedidoId)
  await db.$transaction(async (t) => { await acceso(t, libre.pedidoId, otraSesion); await clave(t, libre.pedidoId, libre.sesionId) })
})

test("I2: vincular sin el UPDATE de pedidos se rechaza en el acto (paso 3 sin el 2)", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  await fallaCon("DELIGO_C6_PRIMERA_VINCULACION", (t) => sql(t,
    `UPDATE "pedidos_invitado" SET "vinculadoClienteId" = $2, "vinculadoEn" = now() WHERE "pedidoId" = $1`, pedidoId, cuenta))
  // Y el paso 2 solo, sin el 3, falla al commit.
  await fallaCon("pedido invitado con cuenta sin vincular", (t) => sql(t, `UPDATE "pedidos" SET "clienteId" = $2 WHERE "id" = $1`, pedidoId, cuenta))
  expect(await estado(pedidoId)).toMatchObject({ clienteId: null, vinculadoEn: null, accesosVigentes: 1 })
})

// ---------------------------------------------------------------------------------------------------------
// C — concurrencia real, dos conexiones
// ---------------------------------------------------------------------------------------------------------

test("C1: vinculación abierta contra un acceso directo: el acceso espera el pedido al commit y falla", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  const otraSesion = await sesionInvitada()
  await sinAccesoVigente(pedidoId)
  const t1 = abierta(async (t) => { await bloquearParaVincular(t, pedidoId, cuenta); await efectosVincular(t, pedidoId, cuenta) })
  await t1.hecho
  const t2 = db.$transaction(async (t) => { await acceso(t, pedidoId, otraSesion) }, { maxWait: 10_000, timeout: 30_000 }).then(() => null, (e: unknown) => e)
  await esperando(1) // T2 llegó al commit y espera el pedido
  expect(await t1.soltar()).toBeNull()
  expect(textoError(await t2)).toContain("acceso invitado vigente en un pedido vinculado")
  expect(await estado(pedidoId)).toMatchObject({ clienteId: cuenta, accesosVigentes: 0 })
})

test("C2: acceso con el pedido bloqueado primero: la vinculación espera y después lo revoca", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  const otraSesion = await sesionInvitada()
  await sinAccesoVigente(pedidoId)
  const t2 = abierta(async (t) => {
    await t.$queryRawUnsafe(`SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, pedidoId)
    await acceso(t, pedidoId, otraSesion)
  })
  await t2.hecho
  const t1 = vincular(pedidoId, cuenta).then(() => null, (e: unknown) => e)
  await esperando(1)
  expect(await t2.soltar()).toBeNull()
  expect(await t1).toBeNull()
  const [{ motivo }] = await db.$queryRawUnsafe<Array<{ motivo: string | null }>>(
    `SELECT "motivoRevocacion" AS motivo FROM "accesos_pedido_invitado" WHERE "pedidoId" = $1 AND "sesionId" = $2`, pedidoId, otraSesion)
  expect(motivo).toBe("vinculacion")
  expect(await estado(pedidoId)).toMatchObject({ clienteId: cuenta, vinculadoClienteId: cuenta, accesosVigentes: 0 })
})

test("C3: dos vinculaciones del mismo pedido a cuentas distintas: la segunda falla", async () => {
  const { pedidoId } = await invitado()
  const a = await cliente()
  const b = await cliente()
  const t1 = abierta(async (t) => { await bloquearParaVincular(t, pedidoId, a); await efectosVincular(t, pedidoId, a) })
  await t1.hecho
  const t2 = vincular(pedidoId, b).then(() => null, (e: unknown) => e)
  await esperando(1)
  expect(await t1.soltar()).toBeNull()
  // El UPDATE de pedidos de T2 (WHERE "clienteId" IS NULL) ya no encuentra la fila; su vinculación se rechaza.
  expect(textoError(await t2)).toContain("DELIGO_C6_VINCULO_INMUTABLE")
  // Sin el WHERE, reasignar el pedido a la otra cuenta se rechaza en el acto.
  await fallaCon("DELIGO_C6_TITULARIDAD_INVITADA", (t) => sql(t, `UPDATE "pedidos" SET "clienteId" = $2 WHERE "id" = $1`, pedidoId, b))
  expect(await estado(pedidoId)).toMatchObject({ clienteId: a, vinculadoClienteId: a })
})

test("C4: como C1 con el acceso en REPEATABLE READ: falla con error de serialización", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  const otraSesion = await sesionInvitada()
  await sinAccesoVigente(pedidoId)
  const t1 = abierta(async (t) => { await bloquearParaVincular(t, pedidoId, cuenta); await efectosVincular(t, pedidoId, cuenta) })
  await t1.hecho
  const t2 = db.$transaction(async (t) => { await acceso(t, pedidoId, otraSesion) },
    { maxWait: 10_000, timeout: 30_000, isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }).then(() => null, (e: unknown) => e)
  await esperando(1)
  expect(await t1.soltar()).toBeNull()
  expect(textoError(await t2)).toMatch(/could not serialize|40001|P2034/)
  expect((await estado(pedidoId)).accesosVigentes).toBe(0)
})

test("C5: vincular dos pedidos en orden ascendente contra accesos en los mismos pedidos: sin interbloqueos", async () => {
  const p = [await invitado(), await invitado()].sort((x, y) => x.pedidoId.localeCompare(y.pedidoId))
  const cuenta = await cliente()
  const s = await sesionInvitada()
  for (const x of p) await sinAccesoVigente(x.pedidoId)
  const antes = await contarInterbloqueos()
  const t1 = abierta(async (t) => {
    for (const x of p) await bloquearParaVincular(t, x.pedidoId, cuenta)
    for (const x of p) await efectosVincular(t, x.pedidoId, cuenta)
  })
  await t1.hecho
  // T2 escribe en los dos pedidos sin bloquearlos y en orden inverso: su verificación los pide al commit.
  const t2 = db.$transaction(async (t) => { await acceso(t, p[1].pedidoId, s); await acceso(t, p[0].pedidoId, s) },
    { maxWait: 10_000, timeout: 30_000 }).then(() => null, (e: unknown) => e)
  await esperando(1)
  expect(await t1.soltar()).toBeNull()
  expect(textoError(await t2)).toContain("acceso invitado vigente en un pedido vinculado")
  expect(await contarInterbloqueos()).toBe(antes)
  for (const x of p) expect(await estado(x.pedidoId)).toMatchObject({ clienteId: cuenta, accesosVigentes: 0 })
})

test("C6: el bloqueo implícito de la FK de un acceso directo no detiene a la vinculación (fila invitada FOR NO KEY UPDATE)", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  const otraSesion = await sesionInvitada()
  await sinAccesoVigente(pedidoId)
  // T2 inserta el acceso sin bloquear el pedido: tiene FOR KEY SHARE sobre la fila invitada por la FK.
  const t2 = abierta((t) => acceso(t, pedidoId, otraSesion))
  await t2.hecho
  await vincular(pedidoId, cuenta) // no espera a T2 y confirma (todavía no ve el acceso de T2)
  expect(textoError(await t2.soltar())).toContain("acceso invitado vigente en un pedido vinculado")
  expect(await estado(pedidoId)).toMatchObject({ clienteId: cuenta, accesosVigentes: 0 })
})

test("C6b: control — con la fila invitada FOR UPDATE se forma un interbloqueo que PostgreSQL detecta; nada queda inconsistente", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  const otraSesion = await sesionInvitada()
  await sinAccesoVigente(pedidoId)
  const antes = await contarInterbloqueos()
  const t2 = abierta((t) => acceso(t, pedidoId, otraSesion))
  await t2.hecho
  const t1 = db.$transaction(async (t) => {
    await t.$queryRawUnsafe(`SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, pedidoId)
    await t.$queryRawUnsafe(`SELECT 1 FROM "pedidos_invitado" WHERE "pedidoId" = $1 FOR UPDATE`, pedidoId) // espera la KEY SHARE de T2
    await efectosVincular(t, pedidoId, cuenta)
  }, { maxWait: 10_000, timeout: 30_000 }).then(() => null, (e: unknown) => e)
  await esperando(1)
  const r2 = await t2.soltar() // al commit T2 pide el pedido, que tiene T1
  const r1 = await t1
  expect([r1, r2].filter((r) => r !== null)).toHaveLength(1)
  expect(textoError(r1 ?? r2)).toMatch(/deadlock|40P01|P2034/)
  expect(await contarInterbloqueos()).toBe(antes + 1)
  const final = await estado(pedidoId)
  if (final.vinculadoEn) expect(final.accesosVigentes).toBe(0)
  else expect(final.clienteId).toBeNull()
})

test("C7: la primera vinculación sólo se admite en READ COMMITTED", async () => {
  const { pedidoId } = await invitado()
  const cuenta = await cliente()
  for (const nivel of [Prisma.TransactionIsolationLevel.RepeatableRead, Prisma.TransactionIsolationLevel.Serializable]) {
    await fallaCon("DELIGO_C6_VINCULACION_AISLAMIENTO", (t) => efectosVincular(t, pedidoId, cuenta), { isolationLevel: nivel })
  }
  expect((await estado(pedidoId)).vinculadoEn).toBeNull()
})

// ---------------------------------------------------------------------------------------------------------
// K — cascadas legítimas
// ---------------------------------------------------------------------------------------------------------

test("K1: purgar una sesión invitada con accesos, clave y reserva pasa sin pedir el pedido", async () => {
  const { pedidoId, sesionId } = await invitado()
  const otra = await sesionInvitada()
  const c = await clave(db, pedidoId, sesionId)
  await sql(db, `INSERT INTO "reservas_canje_invitado" ("claveId", "sesionId", "venceEn", "topeEn") VALUES ($1, $2, now() + interval '5 minutes', now() + interval '10 minutes')`, c, otra)
  const retencion = abierta((t) => t.$queryRawUnsafe(`SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, pedidoId))
  await retencion.hecho
  await db.$transaction(async (t) => {
    await sql(t, `DELETE FROM "sesiones_invitado" WHERE "id" = $1`, otra)
    await sql(t, `DELETE FROM "sesiones_invitado" WHERE "id" = $1`, sesionId)
  }, { maxWait: 10_000, timeout: 5_000 })
  expect(await retencion.soltar()).toBeNull()
  expect((await estado(pedidoId)).accesosVigentes).toBe(0)
})

test("K2: borrar una cuenta sin pedidos vinculados ni mensajes asociados pasa igual que antes", async () => {
  const cuenta = await cliente()
  const id = `${prefijo}-ped-${String(++contador).padStart(4, "0")}`
  await db.pedido.create({ data: { id, negocioId, negocioSlug: slug, negocioNombre: "n", clienteId: cuenta, clienteNombre: "x", total: 1, totalProductos: 1, metodoEntrega: "retiro", estado: "entregado", entregadoFecha: new Date() } })
  await db.$transaction((t) => borrarCuenta(t, cuenta))
  const [{ clienteId }] = await db.$queryRawUnsafe<Array<{ clienteId: string | null }>>(`SELECT "clienteId" FROM "pedidos" WHERE "id" = $1`, id)
  expect(clienteId).toBeNull()
})

// ---------------------------------------------------------------------------------------------------------
// X — cambios de claves y TRUNCATE
// ---------------------------------------------------------------------------------------------------------

test("X1: cambiar el id de un pedido invitado se rechaza (la cascada no puede mover la fila invitada)", async () => {
  const { pedidoId } = await invitado()
  await vincular(pedidoId, await cliente())
  await fallaCon("DELIGO_C6_FILA_INVITADA_INMUTABLE", (t) => sql(t, `UPDATE "pedidos" SET "id" = $2 WHERE "id" = $1`, pedidoId, `${pedidoId}-x`))
})

test("X2: cambiar el id de una cuenta vinculada o con mensajes asociados se rechaza (ON UPDATE RESTRICT)", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, cuenta, sesionId)
  await fallaCon(/vinculadoClienteId_fkey|borradoConClienteId_fkey|DELIGO_C6_TITULARIDAD_INVITADA|Foreign key/, (t) =>
    sql(t, `UPDATE "clientes" SET "id" = $2 WHERE "id" = $1`, cuenta, `${cuenta}-x`))
  expect((await estado(pedidoId)).vinculadoClienteId).toBe(cuenta)
})

test("X3: TRUNCATE de chat_mensajes o de clientes con asociaciones sin enmascarar se rechaza", async () => {
  const { pedidoId, sesionId } = await invitado()
  await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, await cliente(), sesionId)
  await fallaCon(/DELIGO_C6_ASOCIACION_SIN_ENMASCARAR|DELIGO_C6_FILA_INVITADA_PERMANENTE/, async (t) => { await sql(t, `TRUNCATE "chat_mensajes" CASCADE`); throw new Error("NO_FALLO") })
  await fallaCon(/DELIGO_C6_ASOCIACION_SIN_ENMASCARAR|DELIGO_C6_FILA_INVITADA_PERMANENTE/, async (t) => { await sql(t, `TRUNCATE "clientes" CASCADE`); throw new Error("NO_FALLO") })
})

// ---------------------------------------------------------------------------------------------------------
// Y — referencias inmutables (revisión independiente de M84): ninguna fila hija cambia de pedido o de clave
// ---------------------------------------------------------------------------------------------------------

async function reservasEnPedidosVinculados(pedidoId: string): Promise<number> {
  const [fila] = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM "reservas_canje_invitado" r
    JOIN "claves_recuperacion_invitado" k ON k."id" = r."claveId" JOIN "pedidos_invitado" i ON i."pedidoId" = k."pedidoId"
    WHERE i."pedidoId" = $1 AND i."vinculadoEn" IS NOT NULL`, pedidoId)
  return Number(fila.n)
}

test("Y1: una clave REVOCADA o CONSUMIDA con reserva no se mueve a un pedido vinculado (I5)", async () => {
  const origen = await invitado()
  for (const estadoClave of ["REVOCADA", "CONSUMIDA"] as const) {
    const k = await clave(db, origen.pedidoId, origen.sesionId, "REVOCADA")
    if (estadoClave === "CONSUMIDA") {
      await sql(db, `UPDATE "claves_recuperacion_invitado" SET "estado" = 'CONSUMIDA', "consumidaEn" = now(), "consumidaPorSesionId" = $2,
        "revocadaEn" = NULL, "motivoRevocacion" = NULL WHERE "id" = $1`, k, origen.sesionId)
    }
    await sql(db, `INSERT INTO "reservas_canje_invitado" ("claveId", "sesionId", "venceEn", "topeEn") VALUES ($1, $2, now() + interval '5 minutes', now() + interval '10 minutes')`,
      k, origen.sesionId)
    const destino = await invitado()
    await vincular(destino.pedidoId, await cliente())
    await fallaCon("DELIGO_C6_CLAVE_PEDIDO_INMUTABLE", (t) => sql(t, `UPDATE "claves_recuperacion_invitado" SET "pedidoId" = $2 WHERE "id" = $1`, k, destino.pedidoId))
    expect(await reservasEnPedidosVinculados(destino.pedidoId)).toBe(0)
  }
})

test("Y2: un acceso (vigente o revocado) no cambia de pedido", async () => {
  const origen = await invitado()
  const destino = await invitado()
  await sinAccesoVigente(destino.pedidoId)
  await fallaCon("DELIGO_C6_ACCESO_PEDIDO_INMUTABLE", (t) => sql(t,
    `UPDATE "accesos_pedido_invitado" SET "pedidoId" = $2 WHERE "pedidoId" = $1 AND "revocadoEn" IS NULL`, origen.pedidoId, destino.pedidoId))
  await vincular(destino.pedidoId, await cliente())
  await sinAccesoVigente(origen.pedidoId)
  await fallaCon("DELIGO_C6_ACCESO_PEDIDO_INMUTABLE", (t) => sql(t,
    `UPDATE "accesos_pedido_invitado" SET "pedidoId" = $2 WHERE "pedidoId" = $1`, origen.pedidoId, destino.pedidoId))
})

test("Y3: una reserva no cambia de clave, tampoco por la cascada de un cambio de id de la clave", async () => {
  const p = await invitado()
  const k1 = await clave(db, p.pedidoId, p.sesionId, "REVOCADA")
  const k2 = await clave(db, p.pedidoId, p.sesionId, "REVOCADA")
  await sql(db, `INSERT INTO "reservas_canje_invitado" ("claveId", "sesionId", "venceEn", "topeEn") VALUES ($1, $2, now() + interval '5 minutes', now() + interval '10 minutes')`,
    k1, p.sesionId)
  await fallaCon("DELIGO_C6_RESERVA_CLAVE_INMUTABLE", (t) => sql(t, `UPDATE "reservas_canje_invitado" SET "claveId" = $2 WHERE "claveId" = $1`, k1, k2))
  await fallaCon("DELIGO_C6_RESERVA_CLAVE_INMUTABLE", (t) => sql(t, `UPDATE "claves_recuperacion_invitado" SET "id" = $2 WHERE "id" = $1`, k1, `${k1}-x`))
})

test("Y4: un mensaje no cambia de pedido (protección de C3, también para los asociados)", async () => {
  const origen = await invitado()
  const destino = await invitado()
  const msg = await mensajeInvitado(db, origen.pedidoId, origen.sesionId)
  await fallaCon("DELIGO_C3_MENSAJE_PEDIDO_INMUTABLE", (t) => sql(t, `UPDATE "chat_mensajes" SET "pedidoId" = $2 WHERE "id" = $1`, msg, destino.pedidoId))
})

// ---------------------------------------------------------------------------------------------------------
// R — rollback
// ---------------------------------------------------------------------------------------------------------

test("R1: un borrado de cuenta de una versión anterior (sin enmascarar asociados) falla cerrado y no cambia nada", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  await vincular(pedidoId, cuenta, sesionId)
  // El borrado anterior a la etapa 6 sólo conoce chat_mensajes.clienteId: no toca el mensaje asociado.
  await fallaCon("DELIGO_C6_ASOCIACION_SIN_ENMASCARAR", async (t) => {
    await sql(t, `UPDATE "chat_mensajes" SET "enmascaradoEn" = now() WHERE "clienteId" = $1 AND "enmascaradoEn" IS NULL`, cuenta)
    await sql(t, `UPDATE "pedidos" SET "clienteId" = NULL WHERE "clienteId" = $1`, cuenta)
    await sql(t, `DELETE FROM "clientes" WHERE "id" = $1`, cuenta)
  })
  expect(await estado(pedidoId)).toMatchObject({ clienteId: cuenta, vinculadoClienteId: cuenta })
  expect(await borradoCon(msg)).toBe(cuenta)
})

test("R2: una vinculación revertida (ROLLBACK) no deja rastro", async () => {
  const { pedidoId, sesionId } = await invitado()
  const cuenta = await cliente()
  const msg = await mensajeInvitado(db, pedidoId, sesionId)
  await fallaCon("ROLLBACK_PRUEBA", async (t) => {
    await bloquearParaVincular(t, pedidoId, cuenta)
    await efectosVincular(t, pedidoId, cuenta, sesionId)
    throw new Error("ROLLBACK_PRUEBA")
  })
  expect(await estado(pedidoId)).toMatchObject({ clienteId: null, vinculadoClienteId: null, vinculadoEn: null, accesosVigentes: 1 })
  expect(await borradoCon(msg)).toBeNull()
})

test("sin interbloqueos fuera del control C6b en todo el archivo", async () => {
  await sinEsperas()
  expect(await contarInterbloqueos()).toBe(interbloqueosAlInicio + 1)
})
