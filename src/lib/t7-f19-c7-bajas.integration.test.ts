/// <reference types="bun-types" />
// T7-F19-C7 etapa 2: baja de cuenta con registro exigido y su reintento automático (D-C7-21), sobre PostgreSQL real.
//   B1 inmediata · B2 duplicadas · B3 dos trabajadores · B4 cancelar contra borrar · B5 pedidos en curso · B6 cortes en cada paso
//   B7 reintentos y límites · B8 lo que la base impide · B9 rutas: una pendiente nunca se anuncia como completada
//   B10 vincular y retener con registro · B11 trabajo de fondo y alertas
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { DELETE } from "@/app/api/cliente/cuenta/route"
import { GET, POST } from "@/app/api/cliente/cuenta/baja/route"
import { crearRetencion, renovarRetencion } from "@/lib/adjuntos-chat/retencion"
import { cancelarBaja, confirmarBaja, ESPERAS_MIN, estadoDeBaja, INTENTOS_ANTES_DE_REVISION, intentarBaja, procesarSolicitudesDeBaja, solicitarBaja } from "@/lib/baja-cuenta"
import { usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { levantarBloqueo } from "@/lib/registro-decisiones/integridad"
import { claveDecision, claveIntencion, prefijoIntenciones } from "@/lib/registro-decisiones/formato"
import { conAnuncio, RegistroNoDisponibleError } from "@/lib/registro-decisiones/operacion"
import { usarIntencion } from "@/lib/registro-decisiones/registro"
import { evaluarApertura } from "@/lib/registro-decisiones/restauracion"
import { avisarAlertas, trabajarRegistro } from "@/lib/registro-decisiones/trabajador"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"
import {
  abrir, borrarBasesDePrueba, buscarEnTodaLaBase, codigo, copiarBase, crearPlantilla, cuenta, DIA, esperarBloqueadas, iniciarRegistro, negocio, pausa,
  pedidoInvitado, RegistroDePrueba, sincronizarRegistro, sql, vincular, type Tx,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

let plantilla: string
let base: string
let db: PrismaClient
let otra: PrismaClient // segundo proceso sobre la misma base
let neg: string
let s: RegistroDePrueba
let numero = 0

async function abrirNueva() {
  base = await copiarBase(plantilla, `b${++numero}`)
  db = abrir(base)
  otra = abrir(base)
  usarBase(db)
  s = new RegistroDePrueba()
  await iniciarRegistro(db, "local")
  await db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } })
  await sincronizarRegistro(db, s)
  neg = await negocio(db)
  usarRegistroParaPruebas({ exigido: true, contexto: s })
}
beforeAll(async () => { plantilla = await crearPlantilla(); await abrirNueva() })
afterAll(async () => { usarRegistroParaPruebas(null); await borrarBasesDePrueba() })
beforeEach(() => { s.caido = false; s.fallaProxima = null })

const existe = async (id: string) => (await db.cliente.count({ where: { id } })) > 0
const fila = (clienteId: string) => db.solicitudBajaCuenta.findFirstOrThrow({ where: { clienteId }, orderBy: { solicitadaEn: "desc" }, include: { intencion: true } })
const vencer = (clienteId: string) => sql(db, `UPDATE "solicitudes_baja_cuenta" SET "proximoIntentoEn" = now() - interval '1 second', "leaseToken" = NULL, "leaseHasta" = NULL WHERE "clienteId" = $1`, clienteId)
const externas = async (id: string) => (await s.listar(prefijoIntenciones("local"))).filter((k) => k === claveIntencion("local", id)).length
const pedidoDe = (clienteId: string, estado: string) => db.pedido.create({
  data: { negocioId: neg, negocioSlug: "s", negocioNombre: "n", clienteId, clienteNombre: "ZANAZ", clienteTelefono: "11", direccion: "ZCALLEZ", total: 10, totalProductos: 10, metodoEntrega: "delivery", estado, entregadoFecha: estado === "entregado" ? new Date() : null },
})
const pedida = async () => { const id = await cuenta(db); const x = await solicitarBaja(db, id); return { id, solicitud: x.id } }

function abierta(c: PrismaClient, fn: (tx: Tx) => Promise<unknown>) {
  let soltar!: () => void
  const espera = new Promise<void>((r) => { soltar = r })
  let listo!: () => void
  const hecho = new Promise<void>((r) => { listo = r })
  const fin = codigo(c.$transaction(async (tx) => { await fn(tx); listo(); await espera }, { maxWait: 10_000, timeout: 60_000 }))
  return { hecho, soltar: () => { soltar(); return fin } }
}

test("B1 · con el registro disponible, la baja se ejecuta en el momento: datos, sesiones, decisión y solicitud", async () => {
  const { id, solicitud } = await pedida()
  await pedidoDe(id, "entregado")
  await db.sesion.create({ data: { userId: id, userType: "cliente", token: crypto.randomUUID(), expiresAt: new Date(Date.now() + DIA) } })
  expect(await intentarBaja(db, s, solicitud)).toBe("ejecutada")
  expect([await existe(id), await db.sesion.count({ where: { userId: id } }), await buscarEnTodaLaBase(db, "ZCALLEZ")]).toEqual([false, 0, []])
  const f = await fila(id)
  expect([f.estado, f.cerradaEn !== null, f.intencion.resultado]).toEqual(["EJECUTADA", true, "ejecutada"])
  const d = await db.registroDecision.findFirstOrThrow({ where: { sujetoId: id } })
  expect([d.tipo, d.intencionId, d.exportadaEn !== null]).toEqual(["cuenta_eliminada", f.intencionId, true])
  expect(await intentarBaja(db, s, solicitud)).toBe("nada") // repetir un intento ya ejecutado no hace nada
})

test("B2 · solicitudes duplicadas: una sola activa y una sola intención, también pedidas a la vez", async () => {
  const id = await cuenta(db)
  const ids = (await Promise.all([db, otra, db, otra, db].map((c) => solicitarBaja(c, id)))).map((x) => x.id)
  expect(new Set(ids).size).toBe(1)
  expect(await db.solicitudBajaCuenta.count({ where: { clienteId: id } })).toBe(1)
  expect(await db.intencionDecision.count({ where: { sujetoId: id } })).toBe(1) // las que perdieron no dejan nada
  expect((await solicitarBaja(db, id)).id).toBe(ids[0])
  expect(await cancelarBaja(db, s, id)).toBe("cancelada")
  expect((await solicitarBaja(db, id)).id).not.toBe(ids[0]) // cancelada, se puede volver a pedir
  await cancelarBaja(db, s, id)
})

test("B3 · dos trabajadores: cada solicitud la procesa uno solo, y todas se completan una vez", async () => {
  const cuentas = await Promise.all(Array.from({ length: 6 }, pedida))
  const resumenes = await Promise.all([procesarSolicitudesDeBaja(db, s), procesarSolicitudesDeBaja(otra, s)])
  // El que llegó cuando el otro tenía las últimas puede terminar antes: lo que importa es el resultado final.
  await procesarSolicitudesDeBaja(db, s)
  expect(resumenes.reduce((n, r) => n + (r.ejecutada ?? 0), 0)).toBeLessThanOrEqual(6)
  for (const { id } of cuentas) {
    expect(await existe(id)).toBe(false)
    expect(await db.registroDecision.count({ where: { sujetoId: id } })).toBe(1)
    expect((await fila(id)).intentos).toBe(1)
  }
  // La misma, a la vez y pedida por identificador.
  const x = await pedida()
  const r = await Promise.all([db, otra, db, otra].map((c) => intentarBaja(c, s, x.solicitud)))
  expect(r.sort()).toEqual(["ejecutada", "nada", "nada", "nada"])
})

test("B4 · cancelar y borrar a la vez: vale lo que confirma primero, y nunca las dos cosas", async () => {
  // Cancela primero: el borrado, que ya había exportado, encuentra la solicitud cancelada.
  const a = await pedida()
  const crear = s.crear.bind(s)
  s.crear = async (k, c) => { const r = await crear(k, c); if (k.includes("/intenciones/")) expect(await cancelarBaja(otra, s, a.id)).toBe("cancelada"); return r }
  expect(await intentarBaja(db, s, a.solicitud)).toBe("nada")
  s.crear = crear
  expect([await existe(a.id), (await fila(a.id)).estado, (await fila(a.id)).intencion.resultado]).toEqual([true, "CANCELADA", "anulada"])
  expect(await estadoDeBaja(db, a.id)).toBeNull()

  // El borrado ya está en curso, detenido por un bloqueo: la cancelación espera y después dice la verdad.
  const b = await pedida()
  const tope = abierta(otra, (tx) => sql(tx, `SELECT 1 FROM "clientes" WHERE "id" = $1 FOR UPDATE`, b.id))
  await tope.hecho
  const baja = intentarBaja(db, s, b.solicitud)
  await esperarBloqueadas(otra, 1)
  const cancela = cancelarBaja(otra, s, b.id)
  await esperarBloqueadas(db, 2)
  await tope.soltar()
  expect([await baja, await cancela, await existe(b.id)]).toEqual(["ejecutada", "sin_solicitud", false])

  // En carrera libre, muchas veces: el resultado siempre es coherente.
  for (let i = 0; i < 8; i++) {
    const c = await pedida()
    const [r, k] = await Promise.all([intentarBaja(db, s, c.solicitud), (i % 2 ? pausa(i * 3) : Promise.resolve()).then(() => cancelarBaja(otra, s, c.id))])
    const sigue = await existe(c.id)
    expect([r === "ejecutada", k === "cancelada", (await fila(c.id)).estado]).toEqual([!sigue, sigue, sigue ? "CANCELADA" : "EJECUTADA"])
  }
  expect((await verificarM85(db)).invariantes.solicitud_de_baja_incoherente).toBe(0)
})

test("B5 · pedidos en curso: espera sin anunciar nada; uno que aparece después de anunciar pide confirmar de nuevo", async () => {
  const a = await pedida()
  const p = await pedidoDe(a.id, "preparando")
  expect(await intentarBaja(db, s, a.solicitud)).toBe("en_espera")
  expect(await externas((await fila(a.id)).intencionId)).toBe(0) // horas de espera no dejan una intención abierta afuera
  expect(await estadoDeBaja(db, a.id)).toMatchObject({ estado: "EN_ESPERA", enCurso: true })
  await db.pedido.update({ where: { id: p.id }, data: { estado: "entregado", entregadoFecha: new Date() } })
  await vencer(a.id)
  expect(await procesarSolicitudesDeBaja(db, s)).toMatchObject({ ejecutada: 1 })

  const b = await pedida()
  const crear = s.crear.bind(s)
  s.crear = async (k, c) => { const r = await crear(k, c); if (k.includes("/intenciones/")) await pedidoDe(b.id, "recibido"); return r }
  expect(await intentarBaja(db, s, b.solicitud)).toBe("a_confirmar")
  s.crear = crear
  const f = await fila(b.id)
  expect([await existe(b.id), f.ultimoMotivo, f.intencion.motivoAnulacion]).toEqual([true, "pedido_en_curso", "no_ejecutada"])
  await vencer(b.id)
  expect(await procesarSolicitudesDeBaja(db, s)).toEqual({}) // no vuelve sola a la cola
})

test("B6 · cortes en cada paso, del proceso y de PostgreSQL: se retoma o se aparta, y nunca se borra de más ni dos veces", async () => {
  // a) El proceso muere después de tomarla: el candado vence y la toma otro.
  const a = await pedida()
  await sql(db, `UPDATE "solicitudes_baja_cuenta" SET "leaseToken" = 'muerto', "leaseHasta" = now() + interval '2 minutes', "intentos" = 1 WHERE "clienteId" = $1`, a.id)
  expect(await intentarBaja(db, s, a.solicitud)).toBe("nada")
  await sql(db, `UPDATE "solicitudes_baja_cuenta" SET "leaseHasta" = now() - interval '1 second' WHERE "clienteId" = $1`, a.id)
  expect(await intentarBaja(db, s, a.solicitud)).toBe("ejecutada")
  // b) Muere durante la exportación, con la respuesta perdida: el reintento usa la misma intención y no la duplica.
  const b = await pedida()
  s.fallaProxima = "despues_de_guardar"
  expect(await intentarBaja(db, s, b.solicitud)).toBe("pendiente")
  const intencion = (await fila(b.id)).intencionId
  await vencer(b.id)
  expect(await intentarBaja(db, s, b.solicitud)).toBe("ejecutada")
  expect([(await fila(b.id)).intencionId, await externas(intencion)]).toEqual([intencion, 1])
  // c) Muere con la transacción del borrado abierta: PostgreSQL la deshace entera.
  const c = await pedida()
  const tope = abierta(otra, (tx) => sql(tx, `SELECT 1 FROM "clientes" WHERE "id" = $1 FOR UPDATE`, c.id))
  await tope.hecho
  const baja = intentarBaja(db, s, c.solicitud)
  await esperarBloqueadas(otra, 1)
  const [{ pid }] = await otra.$queryRaw<Array<{ pid: number }>>`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' LIMIT 1`
  await otra.$executeRaw`SELECT pg_terminate_backend(${pid}::int)`
  expect(await baja).toBe("pendiente")
  await tope.soltar()
  expect([await existe(c.id), (await fila(c.id)).intencion.cerradaEn]).toEqual([true, null])
  await vencer(c.id)
  expect(await intentarBaja(db, s, c.solicitud)).toBe("ejecutada")
  // d) Muere después del commit y antes de exportar la decisión: la siguiente vuelta la exporta, sin volver a borrar.
  const d = await pedida()
  const crear = s.crear.bind(s)
  s.crear = async (k, x) => { if (k.includes("/decisiones/")) throw new Error("corte"); return crear(k, x) }
  expect(await intentarBaja(db, s, d.solicitud)).toBe("ejecutada")
  s.crear = crear
  expect((await db.registroDecision.findFirstOrThrow({ where: { sujetoId: d.id } })).exportadaEn).toBeNull()
  await trabajarRegistro(s)
  expect((await db.registroDecision.findFirstOrThrow({ where: { sujetoId: d.id } })).exportadaEn).not.toBeNull()
  // e) Dos ejecuciones con el mismo candado vencido a mitad de camino: la primera pierde el candado y no borra.
  const e = await pedida()
  s.crear = async (k, x) => { const r = await crear(k, x); if (k.includes("/intenciones/")) await sql(otra, `UPDATE "solicitudes_baja_cuenta" SET "leaseToken" = 'otro' WHERE "clienteId" = $1`, e.id); return r }
  expect(await intentarBaja(db, s, e.solicitud)).toBe("nada")
  s.crear = crear
  expect(await existe(e.id)).toBe(true)
  await cancelarBaja(db, s, e.id)
  // f) PostgreSQL se reinicia con solicitudes esperando: ver N1 a N3 en t7-f19-c7-apertura (la persona vuelve a confirmar).
})

test("B7 · almacenamiento caído: mismo identificador, espaciado creciente, y al tope pasa a revisión sin perderse", async () => {
  const { id, solicitud } = await pedida()
  const { intencionId } = await fila(id)
  s.caido = true
  for (let i = 1; i <= INTENTOS_ANTES_DE_REVISION; i++) {
    const antes = Date.now()
    const r = await intentarBaja(db, s, solicitud)
    const f = await fila(id)
    expect([i, r, f.intencionId, f.intentos]).toEqual([i, i < INTENTOS_ANTES_DE_REVISION ? "pendiente" : "en_revision", intencionId, i])
    if (i < INTENTOS_ANTES_DE_REVISION) {
      const minutos = (f.proximoIntentoEn.getTime() - antes) / 60_000
      expect([i, Math.round(minutos)]).toEqual([i, ESPERAS_MIN[i - 1] ?? 60])
      expect(await intentarBaja(db, s)).toBe("nada") // antes de hora no se toca
    }
  }
  expect([await existe(id), (await estadoDeBaja(db, id))?.estado]).toEqual([true, "EN_REVISION"])
  // El plazo máximo no tiene valor: no vence. Con uno de prueba, sí, y tampoco borra.
  expect((await db.registroControl.findUniqueOrThrow({ where: { id: 1 } })).plazoMaximoBajaHoras).toBeNull()
  s.caido = false
  const v = await pedida()
  await db.registroControl.update({ where: { id: 1 }, data: { plazoMaximoBajaHoras: 1 } })
  await sql(db, `ALTER TABLE "solicitudes_baja_cuenta" DISABLE TRIGGER "sb_solicitud"`)
  await sql(db, `UPDATE "solicitudes_baja_cuenta" SET "confirmadaEn" = now() - interval '61 minutes' WHERE "clienteId" = $1`, v.id)
  await sql(db, `ALTER TABLE "solicitudes_baja_cuenta" ENABLE TRIGGER "sb_solicitud"`)
  expect(await intentarBaja(db, s, v.solicitud)).toBe("en_revision")
  expect([await existe(v.id), await externas((await fila(v.id)).intencionId)]).toEqual([true, 0])
  await db.registroControl.update({ where: { id: 1 }, data: { plazoMaximoBajaHoras: null } })
})

test("B8 · la base impide por su cuenta ejecutar, reabrir o dar por hecha una solicitud que no corresponde", async () => {
  const { id } = await pedida()
  const f = await fila(id)
  const { exportarIntencion } = await import("@/lib/registro-decisiones/registro")
  await exportarIntencion(db, s, f.intencionId)
  await sql(db, `UPDATE "solicitudes_baja_cuenta" SET "estado" = 'A_CONFIRMAR' WHERE "id" = $1`, f.id)
  // Cualquier código que intente usar esa intención, aunque no conozca las solicitudes.
  const borrar = () => codigo(db.$transaction(async (tx) => { await usarIntencion(tx, f.intencionId); await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, id) }))
  expect(await borrar()).toBe("DELIGO_SB_SOLICITUD_NO_ACTIVA")
  const poner = (q: string) => codigo(sql(db, `UPDATE "solicitudes_baja_cuenta" SET ${q} WHERE "id" = $1`, f.id))
  expect(await poner(`"estado" = 'PENDIENTE'`)).toBe("DELIGO_SB_FALTA_CONFIRMACION")
  expect(await poner(`"estado" = 'EJECUTADA', "cerradaEn" = now()`)).toBe("DELIGO_SB_NO_EJECUTADA")
  expect(await poner(`"estado" = 'CANCELADA', "cerradaEn" = now()`)).toBe("DELIGO_SB_INTENCION_SIN_ANULAR")
  expect(await poner(`"clienteId" = 'otra'`)).toBe("DELIGO_SB_INTENCION_DISTINTA")
  expect(await poner(`"confirmadaEn" = now()`)).toBe("DELIGO_SB_INMUTABLE")
  expect(await codigo(sql(db, `DELETE FROM "solicitudes_baja_cuenta"`))).toBe("DELIGO_RD_PERMANENTE")
  // Confirmada otra vez, corre con otra intención; la vieja quedó anulada.
  expect(await confirmarBaja(db, s, id)).toBe("confirmada")
  expect((await fila(id)).intencionId).not.toBe(f.intencionId)
  expect(await borrar()).toBe("DELIGO_RD_INTENCION_CERRADA")
  expect(await confirmarBaja(db, s, id)).toBe("sin_cambios")
  expect(await procesarSolicitudesDeBaja(db, s)).toMatchObject({ ejecutada: 1 })
  expect(await poner(`"estado" = 'PENDIENTE', "cerradaEn" = NULL`)).toBe("DELIGO_SB_INMUTABLE")
})

test("B9 · rutas: pendiente responde 202 y nunca «eliminada»; la sesión sigue abierta, se puede cancelar y volver a confirmar", async () => {
  const id = await cuenta(db)
  const token = crypto.randomUUID()
  await db.sesion.create({ data: { userId: id, userType: "cliente", token, expiresAt: new Date(Date.now() + DIA) } })
  const pedir = (ruta: string, method: string, body?: object, t = token) => new NextRequest(`http://localhost${ruta}`, { method, headers: { cookie: `deligo_session=${t}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) })
  const leer = async (r: Response) => ({ status: r.status, cuerpo: await r.json() })
  const baja = () => DELETE(pedir("/api/cliente/cuenta", "DELETE", { confirmacion: "ELIMINAR" })).then(leer)
  s.caido = true
  const r = await baja()
  expect(r).toEqual({ status: 202, cuerpo: { ok: false, code: "BAJA_PENDIENTE", baja: { estado: "PENDIENTE", solicitadaEn: expect.any(String), enCurso: false } } })
  expect(JSON.stringify(r)).not.toMatch(/eliminada|permanentemente/i)
  expect([await existe(id), await db.sesion.count({ where: { userId: id } })]).toEqual([true, 1])
  expect((await leer(await GET(pedir("/api/cliente/cuenta/baja", "GET")))).cuerpo.baja.estado).toBe("PENDIENTE")
  expect((await baja()).status).toBe(202)
  expect(await db.solicitudBajaCuenta.count({ where: { clienteId: id } })).toBe(1)
  const accion = async (body: object, t?: string) => leer(await POST(pedir("/api/cliente/cuenta/baja", "POST", body, t)))
  expect((await accion({ accion: "cancelar" }, crypto.randomUUID())).status).toBe(401)
  expect(await accion({ accion: "cancelar" })).toMatchObject({ status: 200, cuerpo: { resultado: "cancelada", baja: null } })
  expect((await accion({ accion: "cancelar" })).status).toBe(404)
  // A confirmar: hace falta escribir ELIMINAR otra vez.
  await baja()
  await sql(db, `UPDATE "solicitudes_baja_cuenta" SET "estado" = 'A_CONFIRMAR' WHERE "clienteId" = $1 AND "estado" = 'PENDIENTE'`, id)
  expect((await accion({ accion: "confirmar", confirmacion: "si" })).status).toBe(400)
  expect((await accion({ accion: "confirmar", confirmacion: "ELIMINAR" })).cuerpo.baja.estado).toBe("PENDIENTE")
  s.caido = false
  const fin = await baja()
  expect([fin.status, fin.cuerpo.ok, await existe(id)]).toEqual([200, true, false])
  // Con el registro apagado, la ruta es la de siempre.
  usarRegistroParaPruebas({ exigido: false })
  await db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: false } })
  const vieja = await cuenta(db)
  const t2 = crypto.randomUUID()
  await db.sesion.create({ data: { userId: vieja, userType: "cliente", token: t2, expiresAt: new Date(Date.now() + DIA) } })
  expect((await DELETE(pedir("/api/cliente/cuenta", "DELETE", { confirmacion: "ELIMINAR" }, t2))).status).toBe(200)
  expect([await existe(vieja), await db.solicitudBajaCuenta.count({ where: { clienteId: vieja } })]).toEqual([false, 0])
  await db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } })
  usarRegistroParaPruebas({ exigido: true, contexto: s })
})

test("B10 · vincular y retener: con el registro caído no cambian nada ni se reintentan; con él, quedan anunciadas y registradas", async () => {
  const p = await pedidoInvitado(db, neg)
  const c = await cuenta(db)
  const vinculacion = () => conAnuncio(db, "vinculacion", p.id, (i) => db.$transaction(async (tx) => { if (i) await usarIntencion(tx, i); await vincular(tx, p, c) }))
  s.caido = true
  await expect(vinculacion()).rejects.toBeInstanceOf(RegistroNoDisponibleError)
  const retener = () => crearRetencion({ pedidoId: p.id, motivo: "reclamo", alcance: "pedido", dias: 5, adminId: "admin" })
  await expect(retener()).rejects.toBeInstanceOf(RegistroNoDisponibleError)
  expect([(await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p.id } })).vinculadoEn, await db.retencionPedido.count({ where: { pedidoId: p.id } })]).toEqual([null, 0])
  s.caido = false
  await trabajarRegistro(s)
  expect(await db.retencionPedido.count({ where: { pedidoId: p.id } })).toBe(0) // volvió el registro y nadie las repitió
  await vinculacion()
  const r = await retener()
  if (!r.ok) throw new Error(r.codigo)
  expect(await renovarRetencion({ retencionId: r.retencionId, dias: 5, adminId: "admin" })).toMatchObject({ ok: true })
  expect(await crearRetencion({ pedidoId: "no-existe", motivo: "reclamo", alcance: "pedido", dias: 5, adminId: "admin" })).toMatchObject({ ok: false })
  const d = await db.registroDecision.findMany({ where: { sujetoId: p.id, tipo: { not: "intencion_anulada" } }, orderBy: { id: "asc" } })
  expect(d.map((x) => [x.tipo, x.intencionId !== null, x.exportadaEn !== null])).toEqual([["vinculacion", true, true], ["retencion_creada", true, true], ["retencion_resuelta", false, true], ["retencion_creada", true, true]])
  expect(await db.intencionDecision.count({ where: { cerradaEn: null, tipo: { not: "cuenta_eliminada" } } })).toBe(0) // ninguna queda abierta
})

test("B11 · trabajo de fondo: exporta, late y avisa una vez por hora, sin identificadores; al final todo es coherente", async () => {
  const admin = await db.superAdmin.create({ data: { email: `sa-${crypto.randomUUID()}@example.test` } })
  const x = await pedida()
  await trabajarRegistro(s)
  expect(await existe(x.id)).toBe(false)
  const t = Date.now()
  expect(await avisarAlertas(["BAJAS_DEMORADAS"], { bajas: 1 }, t)).toEqual(["BAJAS_DEMORADAS"])
  expect(await avisarAlertas(["BAJAS_DEMORADAS"], { bajas: 1 }, t + 59 * 60_000)).toEqual([])
  expect(await avisarAlertas(["BAJAS_DEMORADAS"], { bajas: 1 }, t + 61 * 60_000)).toEqual(["BAJAS_DEMORADAS"])
  const avisos = await db.notificacion.findMany({ where: { userId: admin.id, titulo: "Registro de decisiones", cuerpo: { contains: "bajas de cuenta pendientes" } } })
  expect(avisos).toHaveLength(2)
  expect(JSON.stringify(avisos.map((a) => a.datos))).not.toMatch(/cli-/)
  // La relectura diaria encuentra lo que el arranque, que lee sólo lo nuevo, no mira.
  const clave = claveDecision("local", 2)
  const [sano, alterada] = [s.objetos.get(clave)!, () => db.notificacion.count({ where: { userId: admin.id, cuerpo: { contains: "alterado" } } })]
  s.objetos.set(clave, sano.replace("local", "loca1"))
  const r1 = await evaluarApertura(db, s)
  expect([r1.abrir, await alterada()]).toEqual([true, 0])
  const y = await pedida()
  await trabajarRegistro(s, new Date(t + 25 * 3_600_000))
  expect([await alterada(), await existe(y.id)]).toEqual([1, true]) // primero comprueba: la baja pendiente no se ejecuta
  s.objetos.set(clave, sano)
  expect((await levantarBloqueo(db, s, "ana")).estado).toBe("integro")
  await sincronizarRegistro(db, s)
  expect((await verificarM85(db)).invariantes).toEqual(Object.fromEntries(Object.keys((await verificarM85(db)).invariantes).map((k) => [k, 0])))
  const r = await evaluarApertura(db, s, { completa: true })
  expect(r.abrir || r.motivos).toBe(true)
})
