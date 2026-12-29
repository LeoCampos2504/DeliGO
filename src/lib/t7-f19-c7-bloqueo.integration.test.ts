/// <reference types="bun-types" />
// ============================================
// T7-F19-C7 — Qué impide una operación irreversible, en qué orden se bloquea y qué prueba el aislamiento (contrato §18)
// ============================================
// SÓLO contra PostgreSQL local y efímero. Reproduce las tres observaciones de la revisión de b64a6e20.
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { Prisma, type PrismaClient } from "@prisma/client"
import { estadoApertura } from "@/lib/apertura-estado"
import { intentarBaja, solicitarBaja } from "@/lib/baja-cuenta"
import { exigirAislamiento } from "@/lib/registro-decisiones/aislamiento"
import { decidirApertura, revisarApertura } from "@/lib/registro-decisiones/apertura"
import { usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { canonico, claveLatido, ranuraDe } from "@/lib/registro-decisiones/formato"
import { completarInicio } from "@/lib/registro-decisiones/inicio"
import { CLASE_DE_MOTIVO, clasificar, comprobarIntegridad, levantarBloqueo } from "@/lib/registro-decisiones/integridad"
import { emitirLatido } from "@/lib/registro-decisiones/latidos"
import { conAnuncio } from "@/lib/registro-decisiones/operacion"
import * as registro from "@/lib/registro-decisiones/registro"
import { evaluarApertura, importarRegistro, type MotivoCierre } from "@/lib/registro-decisiones/restauracion"
import { trabajarRegistro } from "@/lib/registro-decisiones/trabajador"
import { clienteOperador, correr } from "../../scripts/registro/operador"
import {
  abrir, borrarBasesDePrueba, CLAVE_A, CLAVE_B, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, cuerpoDe, negocio, pausa, pedidoInvitado,
  ponerFirmado, RegistroDePrueba, relleno, sql, urlDe, vincular,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

let plantilla: string
let numero = 0
beforeAll(async () => { plantilla = await crearPlantilla() })
afterAll(async () => { usarRegistroParaPruebas(null); await borrarBasesDePrueba() })
beforeEach(() => { const g = globalThis as unknown as Record<symbol, unknown>; delete g[Symbol.for("deligo.apertura")]; delete g[Symbol.for("deligo.apertura.instancia")] })

async function nueva() {
  const base = await copiarBase(plantilla, `b${++numero}`)
  const db = abrir(base)
  usarBase(db)
  const s = new RegistroDePrueba()
  await completarInicio(db, s)
  usarRegistroParaPruebas({ exigido: true, contexto: s })
  return { base, db, s }
}
async function copia(o: { base: string; db: PrismaClient }) {
  await o.db.$disconnect()
  const base = await copiarBase(o.base, `d${++numero}`)
  const db = abrir(base)
  usarBase(db)
  return { base, db }
}
const motivos = async (db: PrismaClient, s: RegistroDePrueba): Promise<MotivoCierre[]> => { const r = await evaluarApertura(db, s); return r.abrir ? [] : r.motivos }
const hay = (db: PrismaClient, id: string) => db.cliente.count({ where: { id } })
const HACE = (min: number) => new Date(Date.now() - min * 60_000)
const bloquear = (db: PrismaClient) => db.registroControl.update({ where: { id: 1 }, data: { alteracionEn: new Date(), alteracionMotivos: "REGISTRO_EXTERNO_INCOMPLETO" } })
/** Borra una cuenta, la anuncia, y la hace reaparecer: la decisión consta y la base no la refleja. */
async function efectoAusente(db: PrismaClient, s: RegistroDePrueba) {
  const x = await cuenta(db)
  await conIntencion(db, s, "cuenta_eliminada", x, (tx) => sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, x))
  await registro.sincronizarRegistro(db, s)
  await cuenta(db, x)
}

// ------------------------------------------------------------------------------------------------ G: qué impide

test("G1 · cada motivo tiene una clase; sólo la ausencia de motivos es íntegro, y los pasos de recuperación sólo valen en recuperación", () => {
  for (const m of Object.keys(CLASE_DE_MOTIVO) as MotivoCierre[]) for (const r of [true, false]) expect([m, clasificar([m], r).estado]).not.toEqual([m, "integro"])
  expect(clasificar([], false)).toEqual({ estado: "integro" })
  const pasos: MotivoCierre[] = ["DECISIONES_SIN_REAPLICAR", "INTENCIONES_ABIERTAS"]
  expect([clasificar(pasos, true).estado, clasificar(pasos, false).estado]).toEqual(["en_recuperacion", "incompatible"])
  for (const m of ["BASE_ATRASADA", "EFECTO_AUSENTE", "CONFLICTO", "RESPALDO_ANTERIOR_AL_REGISTRO"] as const) expect(clasificar([...pasos, m], true).estado).toBe("incompatible")
  expect(clasificar(["BASE_ATRASADA", "FIRMA_INVALIDA"], true)).toEqual({ estado: "alterado", motivos: ["FIRMA_INVALIDA"] })
  expect(clasificar(["BASE_ATRASADA", "REGISTRO_INACCESIBLE"], false).estado).toBe("sin_comprobar")
})

test("G2 · base atrasada: ni baja ni vinculación, y el servicio que estaba abierto cierra. No se confunde con una alteración", async () => {
  const o = await nueva()
  const id = await cuenta(o.db)
  const vieja = await copia(o)
  await relleno(o.db)
  await registro.sincronizarRegistro(o.db, o.s)
  expect(await motivos(vieja.db, o.s)).toEqual(["BASE_ATRASADA"])
  expect(await comprobarIntegridad(vieja.db, o.s)).toEqual({ estado: "incompatible", motivos: ["BASE_ATRASADA"] })
  const { id: pedida } = await solicitarBaja(vieja.db, id)
  const antes = o.s.objetos.size
  expect([await intentarBaja(vieja.db, o.s, pedida), await hay(vieja.db, id)]).toEqual(["pendiente", 1])
  let corrio = false
  expect(await codigo(conAnuncio(vieja.db, "vinculacion", "p", async () => { corrio = true }))).toBe("REGISTRO_NO_DISPONIBLE")
  expect([corrio, o.s.objetos.size]).toEqual([false, antes]) // no se anunció nada
  expect((await registro.controlRegistro(vieja.db)).alteracionEn).toBeNull()
})

test("G3 · efecto ausente: suspende, cierra el servicio abierto y no deja levantar un bloqueo; corregido, sí", async () => {
  const o = await nueva()
  expect(await revisarApertura(o.db)).toBe(true)
  await efectoAusente(o.db, o.s)
  const y = await cuenta(o.db)
  const { id: pedida } = await solicitarBaja(o.db, y)
  expect([await intentarBaja(o.db, o.s, pedida), await hay(o.db, y)]).toEqual(["pendiente", 1])
  await trabajarRegistro(o.s, new Date(Date.now() + 10 * 60_000))
  expect(estadoApertura()).toMatchObject({ abierto: false, motivos: ["EFECTO_AUSENTE"] })
  expect(await revisarApertura(o.db)).toBe(false)
  expect(await hay(o.db, y)).toBe(1)

  await bloquear(o.db)
  expect(await levantarBloqueo(o.db, o.s, "ana")).toEqual({ estado: "incompatible", motivos: ["EFECTO_AUSENTE"] })
  expect((await registro.controlRegistro(o.db)).alteracionEn).not.toBeNull()
  const cli = clienteOperador(urlDe(o.base))
  expect(await correr(["levantar-bloqueo", "--persona", "ana", "--ejecutar"], cli)).toMatchObject({ codigo: 1, datos: { levantado: false, estado: "incompatible" } })
  await cli.$disconnect()
})

test("G4 · bloqueo que venía en el respaldo: importar no lo levanta; una persona sí, ya en recuperación y con todo leído", async () => {
  const o = await nueva()
  const id = await cuenta(o.db)
  await registro.sincronizarRegistro(o.db, o.s)
  await bloquear(o.db)
  const vieja = await copia(o)
  await levantarBloqueo(o.db, o.s, "ana")
  await conIntencion(o.db, o.s, "cuenta_eliminada", id, (tx) => sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, id))
  await registro.sincronizarRegistro(o.db, o.s)
  expect((await levantarBloqueo(vieja.db, o.s, "ana")).estado).toBe("incompatible") // todavía atrasada
  expect(await codigo(importarRegistro(vieja.db, o.s))).toBe("ok")
  const c = await registro.controlRegistro(vieja.db)
  expect([c.estado, c.alteracionEn !== null]).toEqual(["RESTAURACION", true])
  expect((await levantarBloqueo(vieja.db, o.s, "ana")).estado).toBe("en_recuperacion")
  expect((await registro.controlRegistro(vieja.db)).alteracionEn).toBeNull()
  expect(await decidirApertura(vieja.db)).toEqual({ abrir: false, motivos: ["EN_RECUPERACION"] }) // levantar no abre
})

// ------------------------------------------------------------------------------------------------ K: concurrencia del bloqueo

/** Una baja detenida justo antes de confirmar. */
function bajaDetenida(db: PrismaClient, intencion: string, id: string) {
  let soltar!: () => void
  let avisar!: () => void
  const espera = new Promise<void>((r) => { soltar = r })
  const hecha = new Promise<void>((r) => { avisar = r })
  const fin = codigo(db.$transaction(async (tx) => {
    await registro.usarIntencion(tx, intencion)
    await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, id)
    avisar()
    await espera
  }, { timeout: 60_000 }))
  return { hecha, soltar, fin }
}
const estadoDe = (p: Promise<unknown>, ms = 1500) => Promise.race([p.then(() => "terminó"), pausa(ms).then(() => "espera")])

for (const campo of ["alteracionEn", "conflictoEn"] as const) {
  test(`K1 · ${campo}: la operación empezó primero → el bloqueo espera su final; el bloqueo primero → la operación se rechaza`, async () => {
    const o = await nueva()
    const otra = abrir(o.base)
    const [a, b] = [await cuenta(o.db), await cuenta(o.db)]
    const [ia, ib] = [await registro.anunciarDecision(o.db, o.s, "cuenta_eliminada", a), await registro.anunciarDecision(o.db, o.s, "cuenta_eliminada", b)]
    const datos = campo === "alteracionEn" ? { alteracionEn: new Date(), alteracionMotivos: "x" } : { conflictoEn: new Date() }

    const baja = bajaDetenida(o.db, ia, a)
    await baja.hecha
    const bloqueo = codigo(otra.registroControl.update({ where: { id: 1 }, data: datos }))
    expect(await estadoDe(bloqueo)).toBe("espera")
    baja.soltar()
    expect([await baja.fin, await bloqueo, await hay(o.db, a)]).toEqual(["ok", "ok", 0])
    expect(await codigo(o.db.$transaction(async (tx) => { await registro.usarIntencion(tx, ib); await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, b) }))).toBe("DELIGO_RD_REGISTRO_BLOQUEADO")
    expect(await hay(o.db, b)).toBe(1)
  })
}

test("K2 · el bloqueo empezó primero y todavía no confirmó: la operación lo espera y después se rechaza; si se revierte, sigue", async () => {
  const o = await nueva()
  const otra = abrir(o.base)
  for (const confirma of [false, true]) {
    const id = await cuenta(o.db)
    const i = await registro.anunciarDecision(o.db, o.s, "cuenta_eliminada", id)
    let soltar!: () => void
    let avisar!: () => void
    const espera = new Promise<void>((r) => { soltar = r })
    const tomado = new Promise<void>((r) => { avisar = r })
    const bloqueo = codigo(otra.$transaction(async (tx) => {
      await tx.registroControl.update({ where: { id: 1 }, data: { alteracionEn: new Date(), alteracionMotivos: "x" } })
      avisar()
      await espera
      if (!confirma) throw new Error("REVERTIDO")
    }, { timeout: 60_000 }))
    await tomado
    const baja = codigo(o.db.$transaction(async (tx) => { await registro.usarIntencion(tx, i); await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, id) }, { timeout: 60_000 }))
    expect(await estadoDe(baja)).toBe("espera")
    soltar()
    expect([await bloqueo, await baja, await hay(o.db, id)]).toEqual(confirma ? ["ok", "DELIGO_RD_REGISTRO_BLOQUEADO", 1] : ["REVERTIDO", "ok", 0])
  }
})

test("K3 · con una lectura fija de antes del bloqueo, la base no acepta la operación", async () => {
  const o = await nueva()
  const id = await cuenta(o.db)
  const i = await registro.anunciarDecision(o.db, o.s, "cuenta_eliminada", id)
  expect(await codigo(o.db.$transaction(async (tx) => { await registro.usarIntencion(tx, i); await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, id) },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }))).toBe("DELIGO_RD_AISLAMIENTO")
  expect(await hay(o.db, id)).toBe(1)
})

test("K4 · bajas y vinculaciones cruzadas con bloqueos: ningún interbloqueo y ninguna decisión irreversible posterior a un bloqueo", async () => {
  const o = await nueva()
  const otra = abrir(o.base)
  const neg = await negocio(o.db)
  const trabajos: Array<() => Promise<string>> = []
  for (let n = 0; n < 24; n++) {
    const c = await cuenta(o.db)
    const p = await pedidoInvitado(o.db, neg, { cerradoHaceMs: 86_400_000 })
    const [v, b] = [await registro.anunciarDecision(o.db, o.s, "vinculacion", p.id), await registro.anunciarDecision(o.db, o.s, "cuenta_eliminada", c)]
    // La misma cuenta se borra y recibe un pedido a la vez: compiten por las mismas filas.
    trabajos.push(() => codigo(o.db.$transaction(async (tx) => { await registro.usarIntencion(tx, v); await vincular(tx, p, c) }, { timeout: 60_000, maxWait: 60_000 })))
    trabajos.push(() => codigo(o.db.$transaction(async (tx) => { await registro.usarIntencion(tx, b); await sql(tx, `DELETE FROM "clientes" WHERE "id" = $1`, c) }, { timeout: 60_000, maxWait: 60_000 })))
  }
  const interbloqueos = async () => (await o.db.$queryRaw<Array<{ n: number }>>`SELECT "deadlocks"::int AS n FROM pg_stat_database WHERE "datname" = current_database()`)[0].n
  const previos = await interbloqueos()
  const pendientes = trabajos.map((t, i) => pausa(i * 15).then(t))
  const bloqueos: string[] = []
  for (let n = 0; n < 6; n++) {
    await pausa(60)
    bloqueos.push(await codigo(bloquear(otra)))
    await pausa(30)
    bloqueos.push(await codigo(otra.registroControl.update({ where: { id: 1 }, data: { alteracionEn: null, alteracionMotivos: null, alteracionResueltaPor: "ana" } })))
  }
  const resultados = await Promise.all(pendientes)
  expect(new Set(bloqueos)).toEqual(new Set(["ok"]))
  expect(resultados.filter((r) => /deadlock|40P01|P2034/i.test(r))).toEqual([])
  await pausa(1200) // las estadísticas de PostgreSQL se publican con demora
  expect(await interbloqueos()).toBe(previos)
  // El orden de los números es el de los candados: entre un bloqueo y su levantamiento no puede haber ninguna irreversible.
  const decisiones = await o.db.registroDecision.findMany({ orderBy: { id: "asc" }, select: { tipo: true, datos: true } })
  let bloqueado = false
  let irreversibles = 0
  for (const d of decisiones) {
    const datos = d.datos as { campo?: string; valor?: boolean }
    if (d.tipo === "control" && datos.campo === "alteracion") bloqueado = datos.valor === true
    else if (["cuenta_eliminada", "vinculacion"].includes(d.tipo)) { irreversibles++; expect([d.tipo, bloqueado]).toEqual([d.tipo, false]) }
  }
  expect(irreversibles).toBe(resultados.filter((r) => r === "ok").length)
  // El ensayo sólo vale si hubo de los dos: operaciones que pasaron y operaciones frenadas.
  expect(irreversibles).toBeGreaterThan(0)
  expect(resultados).toContain("DELIGO_RD_REGISTRO_BLOQUEADO")
})

test("K5 · el bloqueo llega entre la comprobación y el borrado: la baja sigue pendiente, sin cambios", async () => {
  const o = await nueva()
  const otra = abrir(o.base)
  const id = await cuenta(o.db)
  const { id: pedida } = await solicitarBaja(o.db, id)
  const crear = o.s.crear.bind(o.s)
  o.s.crear = async (k, v) => { const r = await crear(k, v); if (k.includes("/intenciones/")) await bloquear(otra); return r }
  expect([await intentarBaja(o.db, o.s, pedida), await hay(o.db, id)]).toEqual(["pendiente", 1])
  o.s.crear = crear
  expect(await o.db.registroDecision.count({ where: { tipo: "cuenta_eliminada" } })).toBe(0)
})

// ------------------------------------------------------------------------------------------------ S: qué prueba el aislamiento

test("S1 · sólo un latido válido, viejo y último prueba que el servidor anterior calló; la falta de evidencia no", async () => {
  const o = await nueva()
  await registro.sincronizarRegistro(o.db, o.s)
  const cli = clienteOperador(urlDe(o.base))
  await o.db.$disconnect()
  const ver = (s: RegistroDePrueba, falla = HACE(9)) => exigirAislamiento(cli, s, { falla, declarado: true }).then(() => "AISLADA", (e: { faltas?: string[] }) => e.faltas?.join() ?? String(e))
  const prefijo = "registro/v2/local/latidos/"
  for (const k of [...o.s.objetos.keys()]) if (k.startsWith(prefijo)) o.s.objetos.delete(k)
  expect(await ver(o.s)).toBe("SIN_LATIDOS")
  await emitirLatido(cli, o.s, HACE(10))
  const [viejo] = await o.s.listar(prefijo)
  expect(await ver(o.s)).toBe("AISLADA")

  const clave = claveLatido("local", ranuraDe(HACE(1)))
  const cuerpo = (min: number, cambios: object = {}) => canonico({ ...JSON.parse(cuerpoDe(o.s.objetos, viejo)), ranura: ranuraDe(HACE(min)), emitidoEn: HACE(min).toISOString(), ...cambios })
  // Uno reciente, en todas las formas en que podría no reconocerse. Con cualquiera, no hay aislamiento.
  for (const [contenido, falta] of [["", "LATIDO_NO_VERIFICABLE"], ["{", "LATIDO_NO_VERIFICABLE"], [o.s.objetos.get(viejo)!, "LATIDO_NO_VERIFICABLE"]]) {
    expect(await ver(o.s.con((m) => m.set(clave, contenido)))).toBe(falta)
  }
  expect(await ver(o.s.con((m) => ponerFirmado(m, clave, cuerpo(1))))).toBe("SERVIDOR_ANTERIOR_ACTIVO")
  const sinPublica = o.s.con((m) => ponerFirmado(m, clave, cuerpo(1), CLAVE_B))
  sinPublica.llavero = o.s.llavero.filter((k) => k.id === CLAVE_A.id)
  expect(await ver(sinPublica)).toBe("LATIDO_NO_VERIFICABLE")
  // Con fecha futura (reloj adelantado): su sola existencia frena.
  expect(await ver(o.s.con((m) => ponerFirmado(m, claveLatido("local", ranuraDe(HACE(-30))), cuerpo(-30))))).toBe("SERVIDOR_ANTERIOR_ACTIVO")

  // El latido viejo, que sería la prueba, tampoco vale si no es de quien debía.
  expect(await ver(o.s.con((m) => m.set(viejo, "x")))).toBe("LATIDO_NO_VERIFICABLE")
  expect(await ver(o.s.con((m) => ponerFirmado(m, viejo, cuerpoDe(o.s.objetos, viejo), CLAVE_B)))).toBe("LATIDO_NO_VERIFICABLE") // clave conocida, fuera de turno
  expect(await ver(o.s.con((m) => ponerFirmado(m, viejo, cuerpo(10, { hash: "0".repeat(64) }))))).toBe("LATIDO_NO_VERIFICABLE") // no es de esta cadena
  const revocada = o.s.con(() => {})
  revocada.llavero = o.s.llavero.map((k) => (k.id === CLAVE_A.id ? { ...k, revocadaDesde: 1 } : k))
  expect(await ver(revocada)).toBe("LATIDO_NO_VERIFICABLE")
  o.s.caido = true
  expect(await ver(o.s)).toBe("REGISTRO_INACCESIBLE")
  o.s.caido = false
  // Una falla de hace varios días: vale el último de entonces, si después no hubo ninguno.
  const dias = o.s.con((m) => { m.delete(viejo); ponerFirmado(m, claveLatido("local", ranuraDe(HACE(6 * 1440))), cuerpo(6 * 1440)) })
  expect([await ver(dias, HACE(6 * 1440 - 5)), await ver(dias)]).toEqual(["AISLADA", "SIN_LATIDOS"])
  await cli.$disconnect()
})
