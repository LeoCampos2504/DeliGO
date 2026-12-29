/// <reference types="bun-types" />
// T7-F19-C7 etapa 2, bloque D: lo que depende del tiempo.
//   T1 · fin de una retención: la gracia, el borrado pendiente, el aviso y la limpieza; una retención vieja no protege para siempre.
//   T2 · el registro y las bajas dan lo mismo con la base en UTC y en America/Argentina/Buenos_Aires.
//   T3 · H-C6-16: el límite de intentos de contraseña ya no depende de la zona de la base.
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { ACCOUNT_FAILURE_LIMIT, ACCOUNT_WINDOW_MS, checkLoginAccountThrottle, loginThrottleKey, recordLoginFailure } from "@/lib/auth-login-throttle"
import { intentarBaja, solicitarBaja } from "@/lib/baja-cuenta"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { saludRegistro } from "@/lib/registro-decisiones/estado"
import { evaluarApertura } from "@/lib/registro-decisiones/restauracion"
import { trabajarRegistro } from "@/lib/registro-decisiones/trabajador"
import {
  abrir, adjunto, borrarBasesDePrueba, conIntencion, copiarBase, crearPlantilla, cuenta, DIA, iniciarRegistro, negocio, pedidoInvitado, RegistroDePrueba, retencion,
  sincronizarRegistro, sql, TEXTOS, vincular,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

let plantilla: string
let numero = 0
beforeAll(async () => { plantilla = await crearPlantilla() })
afterAll(borrarBasesDePrueba)

async function nueva(zona?: string) {
  const base = await copiarBase(plantilla, `t${++numero}`)
  if (zona) await sql(abrir("postgres"), `ALTER DATABASE "${base}" SET timezone = '${zona}'`)
  const db = abrir(base)
  usarBase(db)
  await iniciarRegistro(db, "local")
  const s = new RegistroDePrueba()
  await sincronizarRegistro(db, s)
  return { db, s }
}
const pendiente = async (db: PrismaClient, id: string) => (await db.$queryRaw<Array<{ x: string[] }>>`SELECT "fn_rd_baja_pendiente"(${id}, true) AS x`)[0].x
const abre = async (db: PrismaClient, s: RegistroDePrueba) => { const r = await evaluarApertura(db, s); return r.abrir ? [] : r.motivos }

test("T1 · terminada la retención y su gracia, el contenido se avisa y se borra; ninguna retención protege para siempre", async () => {
  const { db, s } = await nueva()
  const neg = await negocio(db)
  const id = await cuenta(db)
  const pedido = async () => {
    const p = await pedidoInvitado(db, neg, { cerradoHaceMs: DIA })
    return { ...p, adjuntoId: await adjunto(db, p, "vinculado") }
  }
  const [vigente, terminadaAntes, seleccion] = [await pedido(), await pedido(), await pedido()]
  for (const p of [vigente, terminadaAntes, seleccion]) await db.$transaction((tx) => vincular(tx, p, id))
  const r = await retencion(db, vigente.id, { desde: -10, hasta: 5 })
  await retencion(db, terminadaAntes.id, { desde: -90, hasta: -31 }) // ya no protegía nada al momento de la baja
  // De alcance «selección», sobre un mensaje del negocio: no protege los de la cuenta.
  await db.$transaction(async (tx) => {
    const otro = await tx.chatMensaje.findFirstOrThrow({ where: { pedidoId: seleccion.id, remitente: "vendedor" } })
    const x = await retencion(tx, seleccion.id, { desde: -1, hasta: 5, alcance: "seleccion" })
    await sql(tx, `INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "mensajeId") VALUES (gen_random_uuid(), $1, $2, $3)`, x, seleccion.id, otro.id)
  })
  await conIntencion(db, s, "cuenta_eliminada", id, (tx) => deleteClientAccountInTransaction(tx, id))
  await sincronizarRegistro(db, s)
  const mensaje = (p: { mensajeId: string }) => db.chatMensaje.findUniqueOrThrow({ where: { id: p.mensajeId } })
  const estadoAdjunto = async (p: { adjuntoId: string }) => (await db.adjuntoChat.findUniqueOrThrow({ where: { id: p.adjuntoId } })).estado
  expect([(await mensaje(vigente)).texto, (await mensaje(terminadaAntes)).texto, (await mensaje(seleccion)).texto]).toEqual([TEXTOS.mensaje, "Mensaje no disponible", "Mensaje no disponible"])
  expect([await pendiente(db, id), await abre(db, s)]).toEqual([[], []])

  // Una retención histórica, o que cubre otra cosa, no disculpa contenido que quedó: antes de M86 sí lo hacía.
  for (const p of [terminadaAntes, seleccion]) {
    const poner = (t: string) => sql(db, `UPDATE "chat_mensajes" SET "texto" = $2 WHERE "id" = $1`, p.mensajeId, t)
    await poner("quedó")
    expect([await pendiente(db, id), await abre(db, s)]).toEqual([["mensajes"], ["EFECTO_AUSENTE"]])
    await poner("Mensaje no disponible")
  }

  /** Pasan los días: se corren todas las fechas hacia atrás. Los triggers no dejarían hacerlo, y está bien. */
  const pasanDias = (n: number) => db.$transaction(async (tx) => {
    await sql(tx, `SET LOCAL session_replication_role = replica`)
    const dias = `interval '${n} days'`
    await sql(tx, `UPDATE "retenciones_pedido" SET "desde" = "desde" - ${dias}, "hasta" = "hasta" - ${dias}`)
    await sql(tx, `UPDATE "chat_mensajes" SET "enmascaradoEn" = "enmascaradoEn" - ${dias}`)
    await sql(tx, `UPDATE "registro_decisiones" SET "decididaEn" = "decididaEn" - ${dias}`)
    await sql(tx, `UPDATE "registro_decisiones" d SET "datos" = d."datos" || jsonb_build_object('desde', "fn_rd_iso"(r."desde"), 'hasta', "fn_rd_iso"(r."hasta"))
      FROM "retenciones_pedido" r WHERE d."tipo" = 'retencion_creada' AND d."datos" ->> 'retencionId' = r."id"`)
  })
  const evidencia = async () => (await saludRegistro(db, s)).evidenciaVencida
  await pasanDias(34) // la gracia termina a los 35
  expect([(await mensaje(vigente)).texto, await evidencia()]).toEqual([TEXTOS.mensaje, 0])
  await trabajarRegistro(s)
  expect((await mensaje(vigente)).texto).toBe(TEXTOS.mensaje) // todavía protegido: nadie lo toca
  await pasanDias(2)
  expect([await evidencia(), await abre(db, s)]).toEqual([0, []]) // venció ayer: margen para el mantenimiento
  await pasanDias(2)
  // Nadie corrió el mantenimiento: avisa. No cierra el servicio, porque ya estaba enmascarado y no se ve en ningún lado.
  expect([await evidencia(), (await saludRegistro(db, s)).alertas, await abre(db, s)]).toEqual([1, ["EVIDENCIA_VENCIDA"], []])
  await trabajarRegistro(s) // el propio servidor la borra, sin depender de un programador externo
  expect([(await mensaje(vigente)).texto, await estadoAdjunto(vigente), await evidencia()]).toEqual(["Mensaje no disponible", "eliminando", 0])
  expect(await db.chatAttachmentDeletionJob.count({ where: { adjuntoId: vigente.adjuntoId } })).toBe(1)
  expect((await db.retencionPedido.findUniqueOrThrow({ where: { id: r } })).pedidoId).toBe(vigente.id) // la constancia de la retención queda
  expect([await pendiente(db, id), await abre(db, s)]).toEqual([[], []])
})

for (const zona of ["UTC", "America/Argentina/Buenos_Aires"]) {
  test(`T2 · registro, solicitudes, candados y alertas no dependen de la zona de la base (${zona})`, async () => {
    const { db, s } = await nueva(zona)
    expect((await db.$queryRaw<Array<{ TimeZone: string }>>`SHOW timezone`)[0].TimeZone).toBe(zona)
    const [a, b] = [await cuenta(db), await cuenta(db)]
    s.caido = true
    const { id } = await solicitarBaja(db, a)
    expect(await intentarBaja(db, s)).toBe("pendiente")
    const f = await db.solicitudBajaCuenta.findUniqueOrThrow({ where: { id } })
    expect(Math.abs(f.solicitadaEn.getTime() - Date.now())).toBeLessThan(30_000)
    expect(await intentarBaja(db, s)).toBe("nada") // ni antes de hora…
    s.caido = false
    await db.solicitudBajaCuenta.update({ where: { id }, data: { proximoIntentoEn: new Date(Date.now() - 1_000) } })
    expect(await intentarBaja(db, s)).toBe("ejecutada") // …ni horas después
    await sql(db, `DELETE FROM "clientes" WHERE "id" = $1`, b)
    const salud = await saludRegistro(db, s)
    expect([salud.sinExportar, salud.sinExportarHaceMs! < 30_000, salud.alertas]).toEqual([1, true, []])
    await sincronizarRegistro(db, s)
    const r = await evaluarApertura(db, s, { falla: { momento: new Date(), silencioMaximoMs: 15 * 60_000 } })
    expect(r.abrir || r.motivos).toBe(true)
  })
}

test("T3 · H-C6-16: el límite de intentos por cuenta actúa igual con la base en cualquier zona", async () => {
  for (const zona of ["UTC", "America/Argentina/Buenos_Aires", "Asia/Tokyo"]) {
    const { db } = await nueva(zona)
    const clave = loginThrottleKey("cliente", `${zona}@example.test`)
    const fila = () => db.loginThrottle.findUniqueOrThrow({ where: { throttleKey: clave } })
    const antes = Date.now()
    for (let i = 1; i < ACCOUNT_FAILURE_LIMIT; i++) await recordLoginFailure(clave)
    expect([zona, await checkLoginAccountThrottle(clave)]).toEqual([zona, { allowed: true, hadActiveFailures: true }])
    const inicial = (await fila()).resetAt
    expect([zona, Math.abs(inicial.getTime() - antes - ACCOUNT_WINDOW_MS) < 30_000]).toEqual([zona, true])
    expect((await recordLoginFailure(clave))?.throttled).toBe(true)
    const bloqueo = await checkLoginAccountThrottle(clave)
    expect([zona, bloqueo.allowed, bloqueo.retryAfterMs! > ACCOUNT_WINDOW_MS - 30_000 && bloqueo.retryAfterMs! <= ACCOUNT_WINDOW_MS]).toEqual([zona, false, true])
    expect((await fila()).resetAt).toEqual(inicial) // un fallo más no corre la ventana
    // Vencida la ventana, empieza de cero; un minuto antes, no.
    await db.loginThrottle.update({ where: { throttleKey: clave }, data: { resetAt: new Date(Date.now() + 60_000) } })
    expect((await recordLoginFailure(clave))?.count).toBe(ACCOUNT_FAILURE_LIMIT + 1)
    await db.loginThrottle.update({ where: { throttleKey: clave }, data: { resetAt: new Date(Date.now() - 1_000) } })
    expect([zona, (await checkLoginAccountThrottle(clave)).allowed, (await recordLoginFailure(clave))?.count]).toEqual([zona, true, 1])
  }
})
