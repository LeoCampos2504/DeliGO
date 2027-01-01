/// <reference types="bun-types" />
// ============================================
// T7-F19-C7 — Sobres originales, copia cifrada y reposición de objetos perdidos (D-C7-22, contrato §19)
// ============================================
// SÓLO contra PostgreSQL local y efímero, con almacenamiento y claves de prueba.
//   E · los sobres: guardados antes de salir, inmutables y subidos tal cual.   P · qué se acepta reponer y qué no.
//   C · cortes en cada escritura, y pérdida de la base después de reponer.     O · la herramienta del operador.
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { generateKeyPairSync } from "crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import type { PrismaClient } from "@prisma/client"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { descifrarCopia, reunirCopia } from "@/lib/registro-decisiones/copia"
import { saludRegistro } from "@/lib/registro-decisiones/estado"
import { canonico, claveActa, claveDecision, claveIntencion, hashSobre, type ObjetoRegistro } from "@/lib/registro-decisiones/formato"
import { completarInicio } from "@/lib/registro-decisiones/inicio"
import { comprobarIntegridad, levantarBloqueo } from "@/lib/registro-decisiones/integridad"
import { emitirLatido } from "@/lib/registro-decisiones/latidos"
import * as registro from "@/lib/registro-decisiones/registro"
import { planear, reponer, type ResultadoReposicion } from "@/lib/registro-decisiones/reposicion"
import { cerrarAccesos, evaluarApertura, importarRegistro, reaplicarDecisiones, terminarRestauracion, type Aplicador } from "@/lib/registro-decisiones/restauracion"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"
import { clienteOperador, correr } from "../../scripts/registro/operador"
import {
  abrir, borrarBasesDePrueba, CLAVE_A, CLAVE_B, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, cuerpoDe, ponerFirmado, RegistroDePrueba, relleno, sql, urlDe,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

type Base = { base: string; db: PrismaClient; s: RegistroDePrueba }
let plantilla: string
let numero = 0
const dir = mkdtempSync(join(tmpdir(), "c7-copia-"))
/** Base e historia preparadas una vez; cada prueba trabaja sobre copias. */
let H: { base: string; s: RegistroDePrueba; ia: string; ib: string; ic: string; abierta: string; antes: string }

const k = (n: number) => claveDecision("local", n)
const ki = (id: string) => claveIntencion("local", id)
const HACE = (min: number) => new Date(Date.now() - min * 60_000)
const baja = (db: PrismaClient, s: RegistroDePrueba, id: string) => conIntencion(db, s, "cuenta_eliminada", id, (tx) => deleteClientAccountInTransaction(tx, id))
/** El último latido que hay, por su nombre: la ranura es de cuando se emitió, no de cuando se mira. */
const ultimoDe = (s: RegistroDePrueba) => [...s.objetos.keys()].filter((x) => x.includes("/latidos/")).sort().at(-1)!
const sinLatidos = (s: RegistroDePrueba) => { for (const x of [...s.objetos.keys()]) if (x.includes("/latidos/")) s.objetos.delete(x) }
const copiarAlmacen = (s: RegistroDePrueba) => { const x = s.con(() => {}); x.firmantes = []; return x }
const sinEllos = (s: RegistroDePrueba, ...claves: string[]) => { const x = copiarAlmacen(s); for (const c of claves) { if (!x.objetos.has(c)) throw new Error(`no estaba: ${c}`); x.objetos.delete(c) } return x }
const como = (s: RegistroDePrueba) => [...s.objetos].map(([clave, contenido]) => ({ clave, contenido }))
const ordenados = (s: RegistroDePrueba) => [...s.objetos].filter(([c]) => !c.includes("/reposiciones/")).sort(([a], [b]) => (a < b ? -1 : 1))
const falla = () => new Date()
const problemas = async (db: PrismaClient, s: RegistroDePrueba, copia?: ObjetoRegistro[]) => {
  const p = await planear(db, s, { falla: falla(), copia })
  return p.plan === null ? [...new Set(p.problemas.map((x) => x.problema))] : ["se puede"]
}

beforeAll(async () => {
  plantilla = await crearPlantilla()
  // 1 inicio · 2 exigir · 3 baja (ia) · 4 control · 5 rotación A→B · 6 control · 7 baja (ib) · 8 baja (ic), y una intención abierta.
  const base = await copiarBase(plantilla, "historia")
  const db = abrir(base)
  const s = new RegistroDePrueba()
  await completarInicio(db, s)
  const [a, b, c, d] = [await cuenta(db), await cuenta(db), await cuenta(db), await cuenta(db)]
  await db.$disconnect()
  const antes = await copiarBase(base, "antes") // un respaldo de cuando sólo había dos decisiones
  const v = abrir(base)
  const ia = await baja(v, s, a)
  await relleno(v)
  await registro.rotarClave(v, s, CLAVE_B)
  await registro.sincronizarRegistro(v, s)
  s.firmantes = [CLAVE_B]
  await relleno(v)
  const ib = await baja(v, s, b)
  const ic = await baja(v, s, c)
  await registro.sincronizarRegistro(v, s)
  const abierta = await registro.anunciarDecision(v, s, "cuenta_eliminada", d)
  sinLatidos(s)
  await emitirLatido(v, s, HACE(20))
  await v.$disconnect()
  H = { base, s, ia, ib, ic, abierta, antes }
})
afterAll(async () => { usarRegistroParaPruebas(null); rmSync(dir, { recursive: true, force: true }); await borrarBasesDePrueba() })

async function historia(s: RegistroDePrueba = copiarAlmacen(H.s), origen = H.base): Promise<Base> {
  const base = await copiarBase(origen, `h${++numero}`)
  const db = abrir(base)
  usarBase(db)
  return { base, db, s }
}
/** Como si ya hubieran pasado los diez minutos: la fecha la pone la base y no se puede elegir. */
const adelantar = (db: PrismaClient) => db.$transaction(async (tx) => {
  await sql(tx, `SET LOCAL session_replication_role = replica`)
  await sql(tx, `UPDATE "registro_reposiciones" SET "autorizadaEn" = "autorizadaEn" - interval '11 minutes' WHERE "estado" = 'AUTORIZADA'`)
})
const pedir = async (o: Base, plan: string, copia?: ObjetoRegistro[], s = o.s): Promise<ResultadoReposicion> =>
  reponer(o.db, s, { plan, persona: "ana", causa: "borrado_administrativo", falla: falla(), copia, aislar: async () => {} })
async function autorizar(o: Base, copia?: ObjetoRegistro[]): Promise<string> {
  const { plan, problemas: p } = await planear(o.db, o.s, { falla: falla(), copia })
  if (!plan) throw new Error(JSON.stringify(p))
  expect((await pedir(o, plan, copia)).estado).toBe("ESPERAR")
  await adelantar(o.db)
  return plan
}
const repuestos = async (db: PrismaClient) => (await db.registroDecision.findMany({ where: { tipo: "objeto_repuesto" }, orderBy: { id: "asc" } })).map((d) => d.datos as Record<string, unknown>)

// ------------------------------------------------------------------------------------------------ E

test("E1 · cada sobre se guarda antes de salir, no cambia nunca, y afuera está ese mismo", async () => {
  const base = await copiarBase(plantilla, `e${++numero}`)
  const db = abrir(base)
  const s = new RegistroDePrueba()
  const sinGuardar: string[] = []
  const crear = s.crear.bind(s)
  s.crear = async (c, v) => {
    const f = c.includes("/latidos/") ? undefined : await db.registroSobre.findUnique({ where: { ruta: c } })
    if (f !== undefined && Buffer.from(f?.contenido ?? []).toString("utf8") !== v) sinGuardar.push(c)
    return crear(c, v)
  }
  await completarInicio(db, s)
  await baja(db, s, await cuenta(db))
  await registro.sincronizarRegistro(db, s)
  expect(sinGuardar).toEqual([])
  expect(await db.registroSobre.count()).toBe(4) // tres decisiones y una intención

  const ruta = k(1)
  expect(await codigo(sql(db, `UPDATE "registro_sobres" SET "guardadoEn" = now() WHERE "ruta" = $1`, ruta))).toBe("DELIGO_RD_INMUTABLE")
  expect(await codigo(sql(db, `DELETE FROM "registro_sobres" WHERE "ruta" = $1`, ruta))).toMatch(/^DELIGO_/)
  expect(await codigo(sql(db, `TRUNCATE "registro_sobres"`))).toMatch(/^DELIGO_/)
  // La base sólo guarda el sobre de una decisión sellada o de una intención abierta propias, en su ruta.
  const meter = (clave: string, contenido: string) => codigo(sql(db, `INSERT INTO "registro_sobres" ("ruta", "contenido", "hash") VALUES ($1, convert_to($2, 'UTF8'), $3)`, clave, contenido, hashSobre(contenido)))
  expect(await meter(k(9), s.objetos.get(k(1))!)).toBe("DELIGO_RD_SOBRE_DISTINTO")
  await relleno(db)
  await registro.sellarPendientes(db)
  const m = new Map<string, string>()
  ponerFirmado(m, k(4), canonico({ ...JSON.parse(cuerpoDe(s.objetos, k(1))), secuencia: 4 }))
  expect(await meter(k(4), m.get(k(4))!)).toBe("DELIGO_RD_SOBRE_DISTINTO")
  // Y no da nada por exportado sin su sobre.
  expect(await codigo(sql(db, `UPDATE "registro_decisiones" SET "exportadaEn" = now() WHERE "secuencia" = 4`))).toBe("DELIGO_RD_SIN_SOBRE")
  const suelta = await registro.guardarIntencion(db, "cuenta_eliminada", await cuenta(db))
  expect(await codigo(sql(db, `UPDATE "intenciones_decision" SET "exportadaEn" = now() WHERE "id" = $1`, suelta))).toBe("DELIGO_RD_SIN_SOBRE")
  await registro.anularIntencion(db, suelta)
  expect(await codigo(registro.exportarIntencion(db, s, suelta))).toBe("REGISTRO_INTENCION_NO_EXPORTABLE")
  const v = await verificarM85(db)
  expect([v.ok, v.invariantes.exportada_sin_su_sobre]).toEqual([true, 0])
})

test("E2 · reintentar sube el mismo sobre, sin la clave privada; con su clave revocada o fuera de turno, no sale", async () => {
  const base = await copiarBase(plantilla, `e${++numero}`)
  const db = abrir(base)
  const s = new RegistroDePrueba()
  await completarInicio(db, s)
  await relleno(db)
  s.fallaProxima = "antes_de_guardar"
  expect(await codigo(registro.sincronizarRegistro(db, s))).toBe("REGISTRO_INACCESIBLE")
  const guardado = Buffer.from((await db.registroSobre.findUniqueOrThrow({ where: { ruta: k(3) } })).contenido).toString("utf8")
  s.firmantes = []
  const llavero = s.llavero
  s.llavero = llavero.map((x) => (x.id === CLAVE_A.id ? { ...x, revocadaDesde: 3 } : { ...x, relevoDesde: 3 }))
  expect(await codigo(registro.sincronizarRegistro(db, s))).toBe("REGISTRO_SOBRE_FUERA_DE_TURNO")
  expect(s.objetos.has(k(3))).toBe(false)
  s.llavero = llavero
  await registro.sincronizarRegistro(db, s)
  expect(await s.leer(k(3))).toBe(guardado)
})

// ------------------------------------------------------------------------------------------------ P

test("P1 · primera, del medio, última, varias, rotación e intenciones: se reponen con su ancla, y el simulacro no escribe nada", async () => {
  const o = await historia()
  const latido = ultimoDe(H.s)
  const casos: Array<[string, string[], string[]]> = [
    ["primera", [k(1)], [k(2)]],
    ["del medio", [k(4)], [k(5)]],
    ["última", [k(8)], [latido]],
    ["varias seguidas", [k(3), k(4), k(5)], [k(6), k(6), k(6)]],
    ["rotación", [k(5)], [k(6)]],
    ["todas", [1, 2, 3, 4, 5, 6, 7, 8].map(k), Array(8).fill(latido)],
    ["intención cerrada", [ki(H.ia)], [k(3)]],
    ["intención abierta", [ki(H.abierta)], [latido]],
    ["intención y su decisión, la última", [k(8), ki(H.ic)], [latido, latido]],
  ]
  const total = async () => JSON.stringify([await o.db.registroReposicion.count(), await o.db.registroDecision.count(), (await registro.controlRegistro(o.db)).alteracionEn])
  const antes = await total()
  for (const [nombre, claves, anclas] of casos) {
    const s = sinEllos(H.s, ...claves)
    const objetos = s.objetos.size
    const p = await planear(o.db, s, { falla: falla() })
    expect([nombre, p.problemas, p.objetos.map((x) => x.ruta), p.objetos.map((x) => x.ancla), p.objetos.every((x) => x.fuente === "base")]).toEqual([nombre, [], claves, anclas, true])
    expect(p.objetos.map((x) => x.hash)).toEqual(claves.map((c) => hashSobre(H.s.objetos.get(c)!)))
    expect([p.plan?.length, s.objetos.size]).toEqual([64, objetos])
  }
  expect(await total()).toBe(antes)
  expect((await planear(o.db, copiarAlmacen(H.s), { falla: falla() })).objetos).toEqual([])
})

test("P2 · recorrido completo: autorizar, esperar, reponer, y recién después una persona levanta el bloqueo; queda en la cadena", async () => {
  const perdidos = [k(1), k(4), k(8), ki(H.ia)]
  const o = await historia(sinEllos(H.s, ...perdidos))
  const { plan } = await planear(o.db, o.s, { falla: falla() })
  expect((await pedir(o, "0".repeat(64))).estado).toBe("PLAN_DISTINTO")
  const primera = await pedir(o, plan!)
  expect(primera.estado).toBe("ESPERAR")
  expect((await registro.controlRegistro(o.db)).alteracionEn).not.toBeNull() // autorizar deja el bloqueo puesto
  expect([(await pedir(o, plan!)).estado, o.s.objetos.size]).toEqual(["ESPERAR", H.s.objetos.size - 4])
  // La espera la impone también la base, y nada de lo autorizado se puede cambiar ni borrar.
  expect(await codigo(sql(o.db, `UPDATE "registro_reposiciones_objetos" SET "intentadoEn" = now()`))).toBe("DELIGO_RD_REPOSICION_PRONTO")
  for (const q of [`UPDATE "registro_reposiciones" SET "autorizadaEn" = now() - interval '1 day'`, `UPDATE "registro_reposiciones" SET "persona" = 'otra'`, `UPDATE "registro_reposiciones_objetos" SET "hash" = repeat('0', 64)`]) expect(await codigo(sql(o.db, q))).toBe("DELIGO_RD_INMUTABLE")
  expect(await codigo(sql(o.db, `DELETE FROM "registro_reposiciones_objetos"`))).toMatch(/^DELIGO_/)
  await adelantar(o.db)
  o.s.firmantes = [CLAVE_B]
  expect(await codigo(pedir(o, plan!))).toBe("REGISTRO_CLAVE_PRIVADA_PRESENTE")
  o.s.firmantes = []

  const hecha = await pedir(o, plan!)
  expect(hecha).toMatchObject({ estado: "REPUESTO", objetos: 4 })
  expect(ordenados(o.s)).toEqual(ordenados(H.s)) // byte por byte, y nada más
  expect([(await registro.controlRegistro(o.db)).alteracionEn !== null, (await repuestos(o.db)).length]).toEqual([true, 0])
  expect((await pedir(o, plan!)).estado).toBe("PLAN_DISTINTO") // ya no falta nada: ese plan terminó

  // Levantar el bloqueo y dejar constancia en la cadena es UNA transacción: si se revierte, no queda ninguna de las dos cosas.
  await registro.anularIntencion(o.db, H.abierta, "ana")
  await o.db.$transaction(async (tx) => {
    await tx.registroControl.update({ where: { id: 1 }, data: { alteracionEn: null, alteracionMotivos: null, alteracionResueltaPor: "ana" } })
    expect(await tx.registroDecision.count({ where: { tipo: "objeto_repuesto" } })).toBe(4)
    throw new Error("corte")
  }).catch(() => {})
  expect([(await registro.controlRegistro(o.db)).alteracionEn !== null, (await repuestos(o.db)).length]).toEqual([true, 0])

  expect(await levantarBloqueo(o.db, o.s, "ana")).toEqual({ estado: "integro" })
  const datos = await repuestos(o.db)
  expect(datos.map((d) => [d.ruta, d.hash, d.causa, d.plan, d.porActa])).toEqual([...perdidos].sort().map((c) => [c, hashSobre(H.s.objetos.get(c)!), "borrado_administrativo", plan, false]))
  expect(JSON.stringify(datos)).not.toContain("ana")
  expect(await o.db.registroReposicion.findFirst()).toMatchObject({ estado: "VERIFICADA", persona: "ana" })
  o.s.firmantes = [CLAVE_B]
  await registro.sincronizarRegistro(o.db, o.s)
  expect(await evaluarApertura(o.db, o.s, { completa: true })).toMatchObject({ abrir: true })
  expect([await verificarM85(o.db)].map((v) => [v.ok, v.invariantes.reposicion_sin_asentar])).toEqual([[true, 0]])
})

test("P3 · sin copia, sin ancla, copia alterada, ajena, revocada o fuera de turno: sigue bloqueado", async () => {
  // Una base restaurada de antes: no tiene los sobres posteriores. Sólo sirve la copia.
  const o = await historia(undefined, H.antes)
  const s = sinEllos(H.s, k(4))
  const original = [{ clave: k(4), contenido: H.s.objetos.get(k(4))! }]
  const con = (f: (m: Map<string, string>) => void) => { const m = new Map([[k(4), original[0].contenido]]); f(m); return [...m].map(([clave, contenido]) => ({ clave, contenido })) }
  const editado = (cambio: object, quien = CLAVE_A) => con((m) => ponerFirmado(m, k(4), canonico({ ...JSON.parse(cuerpoDe(m, k(4))), ...cambio }), quien))
  expect(await problemas(o.db, s)).toEqual(["SIN_COPIA"])
  const bueno = await planear(o.db, s, { falla: falla(), copia: original })
  expect(bueno.objetos).toEqual([{ ruta: k(4), hash: hashSobre(original[0].contenido), fuente: "copia", ancla: k(5) }])
  const casos: Array<[string, ObjetoRegistro[], string]> = [
    ["un byte cambiado", con((m) => m.set(k(4), m.get(k(4))!.replace("prueba", "pruebA"))), "FIRMA_INVALIDA"],
    ["ilegible", con((m) => m.set(k(4), "{")), "FIRMA_INVALIDA"],
    ["de otra ruta", con((m) => m.set(k(4), H.s.objetos.get(k(6))!)), "FIRMA_INVALIDA"],
    ["otro contenido, bien firmado", editado({ sujetoId: "otro" }), "CADENA_ROTA"],
    ["de otro entorno, bien firmado", editado({ entorno: "testing" }), "OBJETO_INVALIDO"],
    ["mismo cuerpo, firmado por la que rige después", editado({}, CLAVE_B), "CLAVE_FUERA_DE_TURNO"],
    ["dos versiones en la copia", [...original, ...editado({ sujetoId: "otro" })], "COPIAS_DISTINTAS"],
  ]
  for (const [nombre, copia, esperado] of casos) expect([nombre, await problemas(o.db, s, copia)]).toEqual([nombre, [esperado]])
  const revocada = s.con(() => {})
  revocada.llavero = s.llavero.map((x) => (x.id === CLAVE_A.id ? { ...x, revocadaDesde: 4 } : x))
  expect(await problemas(o.db, revocada, original)).toEqual(["CLAVE_REVOCADA"])

  // Mismo identificador, misma cuenta y bien firmada, pero no es la que se anunció: antes bastaba con el identificador.
  for (const id of [H.ia, H.abierta]) {
    const m = new Map([[ki(id), H.s.objetos.get(ki(id))!]])
    ponerFirmado(m, ki(id), canonico({ ...JSON.parse(cuerpoDe(m, ki(id))), creadaEn: "2026-01-01T00:00:00.000Z" }))
    expect(await problemas(o.db, sinEllos(H.s, ki(id)), [{ clave: ki(id), contenido: m.get(ki(id))! }])).toEqual(["INTENCION_DISTINTA"])
    expect(await problemas(o.db, sinEllos(H.s, ki(id)), [{ clave: ki(id), contenido: H.s.objetos.get(ki(id))! }])).toEqual(["se puede"])
  }

  // Sin nada afuera que lo confirme, no alcanza con que la base lo tenga.
  const viva = await historia()
  const sinTestigo = sinEllos(H.s, k(8))
  sinLatidos(sinTestigo)
  expect(await problemas(viva.db, sinTestigo)).toEqual(["SIN_ANCLA"])
  const otraFirma = new Map([[k(4), original[0].contenido]])
  ponerFirmado(otraFirma, k(4), cuerpoDe(otraFirma, k(4)), CLAVE_B)
  expect(await problemas(viva.db, s, [{ clave: k(4), contenido: otraFirma.get(k(4))! }])).toEqual(["COPIAS_DISTINTAS"])
  // Que la copia tenga algo que nadie nombra se informa y no se repone.
  const p = await planear(o.db, sinTestigo, { falla: falla(), copia: como(H.s) })
  expect([p.objetos, p.soloEnCopia]).toEqual([[], [k(8)]])
})

test("P4 · dos bases escribieron la misma secuencia: sólo se acepta la que confirma lo que quedó afuera", async () => {
  const [x, y] = [await historia(undefined, H.antes), await historia(undefined, H.antes)]
  for (const o of [x, y]) {
    o.s = H.s.con((m) => { for (const c of [...m.keys()]) if (![k(1), k(2)].includes(c)) m.delete(c) })
    o.s.firmantes = [CLAVE_A]
    await relleno(o.db)
    await registro.sincronizarRegistro(o.db, o.s)
  }
  expect(x.s.objetos.get(k(3))).not.toBe(y.s.objetos.get(k(3)))
  await relleno(x.db)
  await registro.sincronizarRegistro(x.db, x.s)
  const perdida = sinEllos(x.s, k(3))
  expect(await problemas(x.db, perdida)).toEqual(["se puede"])
  expect(await problemas(y.db, perdida)).toEqual(["CADENA_ROTA"]) // la suya encadena en su base, pero no con lo que hay afuera
  expect(await problemas(y.db, perdida, como(x.s))).toEqual(["COPIAS_DISTINTAS"])
  const nueva = await historia(undefined, H.antes)
  expect([await problemas(nueva.db, perdida, como(y.s)), await problemas(nueva.db, perdida, como(x.s))]).toEqual([["CADENA_ROTA"], ["se puede"]])
  // La última: la confirma el latido, que también lleva el hash.
  await emitirLatido(y.db, y.s, HACE(5))
  const ultima = sinEllos(y.s, k(3))
  expect([await problemas(nueva.db, ultima, como(y.s)), await problemas(nueva.db, ultima, como(x.s).filter((c) => c.clave !== k(4)))]).toEqual([["se puede"], ["REGISTRO_DIVERGENTE"]])
})

test("P5 · un error, una demora o un permiso negado no son una ausencia; un objeto dañado o distinto, tampoco", async () => {
  const o = await historia()
  const s = () => sinEllos(H.s, k(4))
  const caido = s(); caido.caido = true
  expect(await problemas(o.db, caido)).toEqual(["REGISTRO_INACCESIBLE"])
  const negado = s(); const leer = negado.leer.bind(negado)
  negado.leer = async (c) => { if (c === k(4)) throw new Error("AccessDenied"); return leer(c) }
  expect(await problemas(o.db, negado)).toEqual(["REGISTRO_INACCESIBLE"])
  const lento = s(); const leerLento = lento.leer.bind(lento)
  lento.leer = (c) => (c === k(4) ? new Promise(() => {}) : leerLento(c))
  expect((await planear(o.db, lento, { falla: falla(), limiteMs: 300 })).problemas).toEqual([{ problema: "REGISTRO_INACCESIBLE" }])
  const oculto = copiarAlmacen(H.s); const listar = oculto.listar.bind(oculto)
  oculto.listar = async (p, d) => (await listar(p, d)).filter((c) => c !== k(4))
  expect(await problemas(o.db, oculto)).toEqual(["AUSENCIA_SIN_CONFIRMAR"])
  // Está, pero no es: no se propone tocarlo.
  const danado = copiarAlmacen(H.s); danado.objetos.set(k(4), "x")
  const distinto = H.s.con((m) => ponerFirmado(m, k(4), canonico({ ...JSON.parse(cuerpoDe(m, k(4))), sujetoId: "otro" })))
  for (const [a, m] of [[danado, "FIRMA_INVALIDA"], [distinto, "CADENA_ROTA"]] as const) {
    const p = await planear(o.db, a, { falla: falla(), copia: como(H.s) })
    expect([p.plan, p.objetos, p.problemas]).toEqual([null, [], [{ ruta: m === "CADENA_ROTA" ? k(5) : k(4), problema: m }]])
  }
  expect(await o.db.registroReposicion.count()).toBe(0)
})

test("P6 · entre autorizar y escribir: si reaparece no se escribe; si aparece otro se detiene sin tocarlo; si falta algo más, plan nuevo", async () => {
  const o = await historia(sinEllos(H.s, k(4), k(6)))
  let plan = await autorizar(o)
  o.s.objetos.set(k(4), H.s.objetos.get(k(4))!) // reapareció solo
  o.s.objetos.delete(k(7)) // y falta otro
  expect((await pedir(o, plan)).estado).toBe("PLAN_DISTINTO")
  plan = await autorizar(o)
  expect((await o.db.registroReposicion.findMany({ orderBy: { autorizadaEn: "asc" } })).map((r) => r.estado).sort()).toEqual(["AUTORIZADA", "REEMPLAZADA"])

  // Otro contenido aparece justo antes de crear: la creación condicional no lo pisa.
  const crear = o.s.crear.bind(o.s)
  const ajeno = new Map([[k(7), H.s.objetos.get(k(7))!]])
  ponerFirmado(ajeno, k(7), canonico({ ...JSON.parse(cuerpoDe(ajeno, k(7))), sujetoId: "otro" }), CLAVE_B)
  o.s.crear = async (c, v) => { if (c === k(7)) o.s.objetos.set(c, ajeno.get(c)!); return crear(c, v) }
  expect(await pedir(o, plan)).toMatchObject({ estado: "DETENIDO", ruta: k(7), motivo: "OBJETO_DISTINTO" })
  o.s.crear = crear
  expect([o.s.objetos.get(k(7)), o.s.objetos.get(k(6))]).toEqual([ajeno.get(k(7)), H.s.objetos.get(k(6))])
  expect((await levantarBloqueo(o.db, o.s, "ana")).estado).toBe("alterado")
  const levantar = () => codigo(o.db.registroControl.update({ where: { id: 1 }, data: { alteracionEn: null, alteracionMotivos: null, alteracionResueltaPor: "ana" } }))
  expect(await levantar()).toBe("DELIGO_RD_REPOSICION_INCOMPLETA") // aunque alguien se saltee la herramienta

  // Retirado el ajeno por fuera, hace falta un plan nuevo. Lo que sí se había repuesto también queda asentado.
  o.s.objetos.delete(k(7))
  plan = await autorizar(o)
  expect(await levantar()).toBe("ok") // sin nada intentado a medias la base sola no lo sabe: por eso levanta la herramienta, que relee todo
  await o.db.registroControl.update({ where: { id: 1 }, data: { alteracionEn: new Date(), alteracionMotivos: "SECUENCIA_INCOMPLETA" } })
  expect((await levantarBloqueo(o.db, o.s, "ana")).estado).toBe("alterado")
  expect(await pedir(o, plan)).toMatchObject({ estado: "REPUESTO", objetos: 1 })
  await registro.anularIntencion(o.db, H.abierta, "ana")
  expect((await levantarBloqueo(o.db, o.s, "ana")).estado).toBe("integro")
  expect((await repuestos(o.db)).map((d) => d.ruta)).toEqual([k(6), k(7)])
  expect(ordenados(o.s)).toEqual(ordenados(H.s))
})

// ------------------------------------------------------------------------------------------------ C

/** Lanza en la n-ésima llamada a ese método del modelo, antes o después de que la base la confirme. */
function conCorteEnBase(db: PrismaClient, modelo: "registroReposicion" | "registroReposicionObjeto", metodo: "update" | "updateMany", n: number, despues: boolean): PrismaClient {
  let veces = 0
  return new Proxy(db, { get: (t, p) => {
    const v = Reflect.get(t, p)
    if (p !== modelo) return typeof v === "function" ? v.bind(t) : v
    return new Proxy(v as object, { get: (m, q) => {
      const f = Reflect.get(m, q) as (a: unknown) => Promise<unknown>
      if (q !== metodo) return f
      return async (a: unknown) => { const toca = ++veces === n; if (toca && !despues) throw new Error("CORTE"); const r = await f.call(m, a); if (toca) throw new Error("CORTE"); return r }
    } })
  } }) as PrismaClient
}

for (const donde of ["afuera", "en la base"]) test(`C1 · cortes ${donde}, antes y después de cada escritura: repetir termina igual, sin duplicar ni perder constancia`, async () => {
  const perdidos = [k(4), ki(H.ib)]
  const o = await historia(sinEllos(H.s, ...perdidos))
  const plan = await autorizar(o)
  await o.db.$disconnect()
  type Corte = [string, (x: Base) => Promise<unknown>]
  const cortes: Corte[] = []
  if (donde === "afuera") for (const [i, que] of ["el acta", "el primero", "el segundo"].entries()) for (const despues of [false, true]) {
    cortes.push([`${despues ? "después" : "antes"} de crear ${que}`, async (x) => {
      const crear = x.s.crear.bind(x.s)
      const leer = x.s.leer.bind(x.s)
      let n = 0
      let cortado = false
      x.s.crear = async (c, v) => { if (n++ === i) { if (despues) await crear(c, v); cortado = true; throw new Error("CORTE") } return crear(c, v) }
      x.s.leer = async (c) => { if (cortado) throw new Error("CORTE"); return leer(c) } // el proceso murió: tampoco pudo leer
      const r = await pedir(x, plan).catch((e: Error) => e.message)
      x.s.crear = crear
      x.s.leer = leer
      return r
    }])
  }
  // Escrituras en la base: 1 intento A · 2 resultado A · 3 intento B · 4 resultado B, y la verificación final.
  else for (const n of [1, 2, 3, 4]) for (const despues of [false, true]) cortes.push([`${despues ? "después" : "antes"} de anotar ${n}`, (x) => pedir({ ...x, db: conCorteEnBase(x.db, "registroReposicionObjeto", "updateMany", n, despues) }, plan).catch((e: Error) => e.message)])
  if (donde === "en la base") for (const despues of [false, true]) cortes.push([`${despues ? "después" : "antes"} de darla por verificada`, (x) => pedir({ ...x, db: conCorteEnBase(x.db, "registroReposicion", "update", 1, despues) }, plan).catch((e: Error) => e.message)])

  const probar = async ([nombre, cortar]: Corte) => {
    const x = await historia(o.s.con(() => {}), o.base)
    x.s.firmantes = []
    const r = await cortar(x)
    expect([nombre, r === "CORTE" || (r as { motivo?: string }).motivo === "RESPUESTA_DESCONOCIDA"]).toEqual([nombre, true])
    // Lo que haya quedado afuera ya constaba en la base antes de escribirse.
    const escritos = perdidos.filter((c) => x.s.objetos.has(c))
    const constan = (await x.db.registroReposicionObjeto.findMany({ where: { intentadoEn: { not: null } } })).map((f) => f.ruta)
    expect([nombre, escritos.every((c) => constan.includes(c))]).toEqual([nombre, true])
    if (escritos.length > 0) expect([...x.s.objetos.keys()].some((c) => c.includes("/reposiciones/"))).toBe(true)
    const otra = await pedir(x, plan)
    expect([nombre, nombre === "después de darla por verificada" ? otra.estado === "PLAN_DISTINTO" : otra.estado === "REPUESTO"]).toEqual([nombre, true])
    await registro.anularIntencion(x.db, H.abierta, "ana")
    expect([nombre, (await levantarBloqueo(x.db, x.s, "ana")).estado]).toEqual([nombre, "integro"])
    expect([nombre, (await repuestos(x.db)).map((d) => d.ruta)]).toEqual([nombre, [...perdidos].sort()])
    expect(ordenados(x.s)).toEqual(ordenados(H.s))
    await x.db.$disconnect()
  }
  for (let i = 0; i < cortes.length; i += 5) await Promise.all(cortes.slice(i, i + 5).map(probar)) // cada uno en su propia base
})

const nada: Aplicador = async () => { throw new Error("sin fases") }
const recuperar = async (db: PrismaClient, s: RegistroDePrueba) => {
  const r = await importarRegistro(db, s)
  await reaplicarDecisiones(db, { fase_a: nada, fase_b: nada, fase_c: nada })
  await cerrarAccesos(db)
  return r
}
test("C2 · se repuso y después se perdió la base: la constancia sobrevive en el acta y entra a la cadena al recuperar", async () => {
  const o = await historia(sinEllos(H.s, k(4), ki(H.ia)))
  const plan = await autorizar(o)
  expect((await pedir(o, plan)).estado).toBe("REPUESTO") // sin levantar el bloqueo: la cadena todavía no lo dice
  const s = o.s
  const [acta] = [...s.objetos.keys()].filter((c) => c.includes("/reposiciones/"))
  expect(s.objetos.get(acta)).not.toContain("ana")
  s.objetos.set(claveActa("local", "rota"), "{")
  s.objetos.set(claveActa("local", "ajena"), s.objetos.get(acta)!)

  const r = await historia(s, H.antes)
  s.firmantes = [CLAVE_B]
  expect(await recuperar(r.db, s)).toMatchObject({ reposicionesPorActa: 1, actasSinUsar: 2 })
  expect((await importarRegistro(r.db, s)).reposicionesPorActa).toBe(0) // repetir no la duplica
  await registro.anularIntencion(r.db, H.abierta, "ana")
  await registro.sincronizarRegistro(r.db, s)
  await terminarRestauracion(r.db, s, { momento: HACE(18), silencioMaximoMs: 900_000 })
  expect((await repuestos(r.db)).map((d) => [d.ruta, d.plan, d.porActa])).toEqual([[k(4), plan, true], [ki(H.ia), plan, true]])
  await registro.sincronizarRegistro(r.db, s)
  expect(await evaluarApertura(r.db, s, { completa: true })).toMatchObject({ abrir: true })
  // Otra recuperación, con la constancia ya en la cadena, no la repite.
  const r2 = await historia(s, H.antes)
  expect(await recuperar(r2.db, s)).toMatchObject({ reposicionesPorActa: 0, actasSinUsar: 2 })
})

test("C3 · se perdieron la base y un objeto: la restaurada no se importa hasta reponerlo desde la copia, y después sí", async () => {
  const copia = como(H.s)
  const s = sinEllos(H.s, k(3), ki(H.ib))
  const o = await historia(s, H.antes)
  expect(await codigo(importarRegistro(o.db, s))).toContain("SECUENCIA_INCOMPLETA")
  expect(await problemas(o.db, s)).toEqual(["SIN_COPIA"])
  const plan = await autorizar(o, copia)
  expect(await pedir(o, plan, copia)).toMatchObject({ estado: "REPUESTO", objetos: 2 })
  expect((await levantarBloqueo(o.db, s, "ana")).estado).toBe("incompatible") // la base sigue atrasada: primero se recupera
  expect(await recuperar(o.db, s)).toMatchObject({ importadas: 6, reposicionesPorActa: 0 })
  expect((await levantarBloqueo(o.db, s, "ana")).estado).toBe("en_recuperacion")
  expect((await repuestos(o.db)).map((d) => d.fuente)).toEqual(["copia", "copia"])
})

/** Autoriza con esos objetos perdidos y devuelve además un respaldo tomado en ese momento, antes de ejecutar nada. */
async function autorizadaConRespaldo(perdidos: string[]) {
  const o = await historia(sinEllos(H.s, ...perdidos))
  const plan = await autorizar(o)
  await o.db.$disconnect()
  return { o: await historia(o.s, o.base), plan, respaldo: o.base }
}
const filas = async (db: PrismaClient) => (await db.registroReposicion.findMany({ include: { objetos: { orderBy: { ruta: "asc" } } } })).map((r) => [r.estado, r.persona, r.objetos.map((x) => [x.ruta, x.resultado, x.intentadoEn !== null, x.asentadoEn !== null])])
const terminar = async (db: PrismaClient, s: RegistroDePrueba) => {
  await registro.anularIntencion(db, H.abierta, "ana")
  s.firmantes = [CLAVE_B]
  if ((await registro.controlRegistro(db)).alteracionEn) expect(["integro", "en_recuperacion"]).toContain((await levantarBloqueo(db, s, "ana")).estado)
  await registro.sincronizarRegistro(db, s)
  await terminarRestauracion(db, s, { momento: HACE(18), silencioMaximoMs: 900_000 })
  await registro.sincronizarRegistro(db, s)
  expect(await evaluarApertura(db, s, { completa: true })).toMatchObject({ abrir: true })
  expect((await verificarM85(db)).ok).toBe(true)
}

/** Autorizada, respaldada, ejecutada, y se pierde la base antes de levantar el bloqueo. */
const preparada = (() => { let p: Promise<{ perdidos: string[]; plan: string; respaldo: string; s: RegistroDePrueba }> | undefined; return () => (p ??= (async () => {
  const perdidos = [k(4), ki(H.ia)].sort()
  const { o, plan, respaldo } = await autorizadaConRespaldo(perdidos)
  expect((await pedir(o, plan)).estado).toBe("REPUESTO")
  return { perdidos, plan, respaldo, s: o.s }
})()) })()
const caminos: Array<[string, (x: Base, plan: string, perdidos: string[]) => Promise<unknown>]> = [
    ["importar", async (x, _plan, perdidos) => {
      await recuperar(x.db, x.s)
      expect(await filas(x.db)).toEqual([["VERIFICADA", "ana", perdidos.map((c) => [c, "ya_estaba", true, false])]])
      await importarRegistro(x.db, x.s) // repetir no cambia nada
      await terminar(x.db, x.s)
    }],
    ["repetir el pedido", async (x, plan) => {
      expect(await pedir(x, plan)).toMatchObject({ estado: "REPUESTO", objetos: 2 })
      await registro.anularIntencion(x.db, H.abierta, "ana")
      expect((await levantarBloqueo(x.db, x.s, "ana")).estado).toBe("integro")
    }],
    ["levantar el bloqueo directamente", async (x) => {
      await registro.anularIntencion(x.db, H.abierta, "ana")
      expect((await levantarBloqueo(x.db, x.s, "ana")).estado).toBe("integro")
    }],
    ["otro plan, porque falta algo más", async (x, _plan, perdidos) => {
      x.s.objetos.delete(k(7))
      const otro = await autorizar(x)
      expect(await filas(x.db)).toContainEqual(["REEMPLAZADA", "ana", perdidos.map((c) => [c, "ya_estaba", true, false])])
      expect((await pedir(x, otro)).estado).toBe("REPUESTO")
      await registro.anularIntencion(x.db, H.abierta, "ana")
      expect((await levantarBloqueo(x.db, x.s, "ana")).estado).toBe("integro")
    }],
]
for (const [nombre, camino] of caminos) test(`C4 · respaldo entre autorizar y ejecutar: la autorización restaurada se concilia con el acta al ${nombre}`, async () => {
  const { perdidos, plan, respaldo, s } = await preparada()
  const x = await historia(s.con(() => {}), respaldo)
  x.s.firmantes = []
  await camino(x, plan, perdidos)
  expect((await repuestos(x.db)).filter((d) => d.plan === plan).map((d) => [d.ruta, d.hash, d.porActa])).toEqual(perdidos.map((ruta) => [ruta, hashSobre(H.s.objetos.get(ruta)!), false]))
})

test("C4 · sin acta no se inventa nada; con el acta dañada, no se pierde lo que la base había autorizado", async () => {
  const { perdidos, respaldo, s } = await preparada()
  // Sin acta no se ejecutó nada: la autorización sigue como estaba y no se inventa una constancia.
  const x = await historia(copiarAlmacen(H.s), respaldo)
  await recuperar(x.db, x.s)
  expect(await filas(x.db)).toEqual([["AUTORIZADA", "ana", perdidos.map((c) => [c, null, false, false])]])
  // El acta no está firmada: aunque la hayan dañado, que exista basta para no perder la constancia de lo que la base autorizó.
  const y = await historia(s.con((m) => { for (const c of m.keys()) if (c.includes("/reposiciones/")) m.set(c, "{") }), respaldo)
  expect(await recuperar(y.db, y.s)).toMatchObject({ actasSinUsar: 1 })
  expect(await filas(y.db)).toEqual([["VERIFICADA", "ana", perdidos.map((c) => [c, "ya_estaba", true, false])]])
})

test("C5 · el mismo respaldo, con la ejecución a medias o con la constancia ya en la cadena: se completa y no se duplica", async () => {
  const perdidos = [k(4), ki(H.ib)].sort()
  // A medias: se escribió el primero y se perdió la base.
  const a = await autorizadaConRespaldo(perdidos)
  const crear = a.o.s.crear.bind(a.o.s)
  a.o.s.crear = async (c, v) => { if (c === perdidos[1]) throw new Error("CORTE"); return crear(c, v) }
  expect(await pedir(a.o, a.plan)).toMatchObject({ estado: "DETENIDO", ruta: perdidos[1] })
  a.o.s.crear = crear
  const x = await historia(a.o.s, a.respaldo)
  expect(await codigo(importarRegistro(x.db, x.s))).toMatch(/INCOMPLETA|AUSENTE|PERDIDA/)
  expect(await pedir(x, a.plan)).toMatchObject({ estado: "REPUESTO", objetos: 2 })
  await registro.anularIntencion(x.db, H.abierta, "ana")
  expect((await levantarBloqueo(x.db, x.s, "ana")).estado).toBe("integro")
  expect((await repuestos(x.db)).map((d) => d.ruta)).toEqual(perdidos)

  // Asentada y exportada antes de perder la base; un respaldo es de antes de ejecutar y el otro, de después.
  const b = await autorizadaConRespaldo(perdidos)
  expect((await pedir(b.o, b.plan)).estado).toBe("REPUESTO")
  await b.o.db.$disconnect()
  const ejecutada = await historia(b.o.s, b.o.base)
  await registro.anularIntencion(ejecutada.db, H.abierta, "ana")
  expect((await levantarBloqueo(ejecutada.db, ejecutada.s, "ana")).estado).toBe("integro")
  ejecutada.s.firmantes = [CLAVE_B]
  await registro.sincronizarRegistro(ejecutada.db, ejecutada.s)
  for (const [nombre, respaldo] of [["autorizada", b.respaldo], ["verificada", b.o.base]]) {
    const r = await historia(ejecutada.s.con(() => {}), respaldo)
    await recuperar(r.db, r.s)
    expect([nombre, (await filas(r.db))[0][2]]).toEqual([nombre, perdidos.map((c) => [c, "creado", true, true])])
    r.s.firmantes = [CLAVE_B]
    if ((await registro.controlRegistro(r.db)).alteracionEn) expect((await levantarBloqueo(r.db, r.s, "ana")).estado).toBe("en_recuperacion")
    await registro.sincronizarRegistro(r.db, r.s)
    await terminarRestauracion(r.db, r.s, { momento: HACE(18), silencioMaximoMs: 900_000 })
    expect([nombre, (await repuestos(r.db)).map((d) => d.ruta)]).toEqual([nombre, perdidos])
  }
})

test("C6 · lo repuesto antes no confirma nada después, aunque la base restaurada no lo sepa", async () => {
  const o = await historia(sinEllos(H.s, k(4), k(8)))
  expect((await pedir(o, await autorizar(o))).estado).toBe("REPUESTO")
  const anclas = async (db: PrismaClient, s: RegistroDePrueba) => { const p = await planear(db, s, { falla: falla(), copia: como(H.s) }); return p.plan ? p.objetos.map((x) => x.ancla) : p.problemas.map((x) => x.problema) }
  const faltando = (c: string, f: (s: RegistroDePrueba) => void = () => {}) => { const s = sinEllos(o.s, c); f(s); return s }
  const vieja = await historia(undefined, H.antes)
  for (const db of [o.db, vieja.db]) { // la que lo hizo, y una restaurada de antes, que sólo tiene el acta
    expect(await anclas(db, faltando(k(3)))).toEqual([k(5)]) // no la 4
    expect(await anclas(db, faltando(k(7)))).toEqual([ultimoDe(H.s)]) // no la 8
    expect(await anclas(db, faltando(k(7), sinLatidos))).toEqual(["SIN_ANCLA"])
  }
  // Con un acta ilegible no se sabe qué más se repuso: sólo sirve un latido, que esta herramienta nunca escribe.
  expect(await anclas(vieja.db, faltando(k(3), (s) => s.objetos.set(claveActa("local", "rota"), "{")))).toEqual([ultimoDe(H.s)])
  // Y cuando ya está asentado, lo dice la propia cadena, aunque alguien haya borrado las actas.
  await registro.anularIntencion(o.db, H.abierta, "ana")
  expect((await levantarBloqueo(o.db, o.s, "ana")).estado).toBe("integro")
  o.s.firmantes = [CLAVE_B]
  await registro.sincronizarRegistro(o.db, o.s)
  expect(await anclas(vieja.db, faltando(k(3), (s) => { for (const c of [...s.objetos.keys()]) if (c.includes("/reposiciones/")) s.objetos.delete(c) }))).toEqual([k(5)])
})

// ------------------------------------------------------------------------------------------------ O

const parX = () => { const p = generateKeyPairSync("x25519"); return { publica: p.publicKey.export({ format: "der", type: "spki" }).toString("base64"), privada: p.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64") } }

test("O1 · copia cifrada: sin --ejecutar no escribe; no pisa otra; queda anotada; y sirve aunque el almacenamiento esté caído o alterado", async () => {
  const o = await historia()
  o.s.firmantes = [CLAVE_B]
  usarRegistroParaPruebas({ exigido: true, contexto: o.s })
  const cli = clienteOperador(urlDe(o.base))
  const par = parX()
  const [publica, destino] = [join(dir, "publica"), join(dir, "copia-1")]
  writeFileSync(publica, par.publica)
  const pedido = ["copiar", "--motivo", "diaria", "--destino", destino, "--clave-publica", publica]
  expect((await correr(["copiar", "--motivo", "otra", "--destino", destino, "--clave-publica", publica], cli)).codigo).toBe(2)
  expect(await correr(pedido, cli)).toMatchObject({ codigo: 0, datos: { simulacro: true, integro: true } })
  expect([await codigo(Promise.resolve().then(() => readFileSync(destino))), await o.db.registroCopia.count()]).toMatchObject([expect.stringContaining("ENOENT"), 0])
  const tarde = new Date(Date.now() + 27 * 3_600_000)
  const atrasada = async () => (await saludRegistro(o.db, o.s, tarde)).alertas.includes("COPIA_ATRASADA")
  expect(await atrasada()).toBe(true)
  expect(await correr([...pedido, "--ejecutar"], cli)).toMatchObject({ codigo: 0, datos: { copiado: true, integro: true, ultimaSecuencia: 8 } })
  const c = descifrarCopia(readFileSync(destino, "utf8"), par.privada)
  for (const x of como(H.s)) expect(c.objetos).toContainEqual(x)
  expect(await codigo(correr([...pedido, "--ejecutar"], cli))).toContain("EEXIST")
  expect(await o.db.registroCopia.findMany()).toMatchObject([{ motivo: "diaria", integro: true, ultimaSecuencia: BigInt(8) }])
  expect(await codigo(sql(o.db, `DELETE FROM "registro_copias"`))).toMatch(/^DELIGO_/)
  expect((await saludRegistro(o.db, o.s, new Date(Date.now() + 25 * 3_600_000))).alertas).not.toContain("COPIA_ATRASADA")
  // Cuando más falta hace: se copia lo que tiene la base, y avisa.
  o.s.caido = true
  expect(await correr(["copiar", "--motivo", "migracion", "--destino", join(dir, "copia-2"), "--clave-publica", publica, "--ejecutar"], cli)).toMatchObject({ codigo: 1, datos: { copiado: true, integro: false } })
  o.s.caido = false
  expect(descifrarCopia(readFileSync(join(dir, "copia-2"), "utf8"), par.privada).objetos.filter((x) => x.clave.includes("/decisiones/"))).toHaveLength(8)
  expect((await reunirCopia(o.db, sinEllos(H.s, k(4)))).objetos.map((x) => x.clave)).toContain(k(4))
  await cli.$disconnect()
})

test("O2 · reponer desde la herramienta: cada condición que falta lo frena; completo, termina con el servicio listo para abrir", async () => {
  const o = await historia(sinEllos(H.s, k(4)))
  usarRegistroParaPruebas({ exigido: true, contexto: o.s })
  await o.db.$disconnect()
  const cli = clienteOperador(urlDe(o.base))
  const F = HACE(15).toISOString()
  const op = (...a: string[]) => correr(["reponer", ...a], cli)
  const faltas = async (p: Promise<unknown>) => p.then((r) => r, (e: { faltas?: string[] }) => e.faltas)
  expect(await op()).toMatchObject({ codigo: 2, datos: { error: "FALTA_MOMENTO_DE_LA_FALLA" } })
  const sim = (await op("--falla", F, "--servidor-anterior-detenido")) as { codigo: number; datos: { plan: string; faltaParaEjecutar: string[]; objetos: object[] } }
  expect([sim.codigo, sim.datos.faltaParaEjecutar, sim.datos.objetos.length]).toEqual([0, [], 1])
  const args = ["--falla", F, "--servidor-anterior-detenido", "--plan", sim.datos.plan, "--persona", "ana", "--causa", "regla_mal_configurada", "--ejecutar"]
  const sin = (x: string, conValor = true) => { const i = args.indexOf(x); return [...args.slice(0, i), ...args.slice(i + (conValor ? 2 : 1))] }
  for (const x of ["--plan", "--persona", "--causa"]) expect(await op(...sin(x))).toMatchObject({ codigo: 2 })
  expect(await op(...args.map((x) => (x === "regla_mal_configurada" ? "porque sí" : x)))).toMatchObject({ codigo: 2 })
  expect(await faltas(op(...sin("--servidor-anterior-detenido", false)))).toEqual(["SIN_DECLARAR"])
  const otro = abrir(o.base)
  await otro.cliente.count()
  expect(await faltas(op(...args))).toEqual(["OTRAS_CONEXIONES"])
  await otro.$disconnect()
  o.s.firmantes = [CLAVE_B]
  expect((await op("--falla", F, "--servidor-anterior-detenido") as { datos: { faltaParaEjecutar: string[] } }).datos.faltaParaEjecutar).toEqual(["CLAVE_PRIVADA_PRESENTE"])
  expect(await codigo(op(...args))).toBe("REGISTRO_CLAVE_PRIVADA_PRESENTE")
  o.s.firmantes = []
  // Un servidor que late después de la falla sigue vivo.
  const servidor = o.s.con(() => {})
  servidor.firmantes = [CLAVE_B]
  await emitirLatido(cli, servidor, HACE(1))
  const vivo = ultimoDe(servidor)
  for (const [contenido, resultado] of [["x", { codigo: 1, datos: { estado: "BLOQUEADO" } }], [servidor.objetos.get(vivo)!, ["SERVIDOR_ANTERIOR_ACTIVO"]]] as const) {
    o.s.objetos.set(vivo, contenido)
    expect(await faltas(op(...args))).toMatchObject(resultado)
  }
  o.s.objetos.delete(vivo)
  // Dos operadores a la vez.
  let soltar!: () => void
  const espera = new Promise<void>((r) => { soltar = r })
  let tomado!: () => void
  const ya = new Promise<void>((r) => { tomado = r })
  const primero = cli.$transaction(async (tx) => { await tx.$queryRaw`SELECT pg_advisory_xact_lock(7185, 2)::text`; tomado(); await espera }, { timeout: 60_000 })
  await ya
  expect(await codigo(op(...args))).toBe("REGISTRO_OTRO_OPERADOR")
  soltar(); await primero
  expect([await cli.registroReposicion.count(), o.s.objetos.has(k(4))]).toEqual([0, false]) // ningún rechazo dejó nada

  expect(await op(...args)).toMatchObject({ codigo: 0, datos: { estado: "ESPERAR" } })
  expect([await op(...args), o.s.objetos.has(k(4))]).toMatchObject([{ codigo: 0, datos: { estado: "ESPERAR" } }, false])
  await adelantar(cli)
  expect(await op(...args)).toMatchObject({ codigo: 0, datos: { estado: "REPUESTO", objetos: 1 } })
  expect(o.s.objetos.get(k(4))).toBe(H.s.objetos.get(k(4))!)
  expect((await comprobarIntegridad(cli, o.s)).estado).not.toBe("integro") // queda la intención incierta y el bloqueo
  // Resolver la intención sin clave no exporta, pero consta; levantar tampoco la necesita.
  await codigo(correr(["anular", H.abierta, "--persona", "ana", "--sin-restauracion", "--ejecutar"], cli))
  expect(await correr(["levantar-bloqueo", "--persona", "ana", "--ejecutar"], cli)).toMatchObject({ codigo: 0, datos: { levantado: true, exportado: false, apertura: { abre: true } } })
  o.s.firmantes = [CLAVE_B] // el servidor, al arrancar, exporta lo que quedó asentado
  await registro.sincronizarRegistro(cli, o.s)
  // Bloqueo, intención resuelta, y en la misma transacción el objeto repuesto y el levantamiento.
  expect([9, 10, 11, 12].map((n) => JSON.parse(cuerpoDe(o.s.objetos, k(n))).tipo)).toEqual(["control", "intencion_anulada", "objeto_repuesto", "control"])
  await cli.$disconnect()
})
