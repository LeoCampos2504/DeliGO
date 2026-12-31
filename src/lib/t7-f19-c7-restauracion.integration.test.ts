/// <reference types="bun-types" />
// T7-F19-C7 etapa 1: recuperar una base desde un respaldo anterior a decisiones irreversibles, con el registro externo SIMULADO.
//   S1 · recorrido completo: respaldo → decisiones posteriores → base perdida → importar, reaplicar en orden, cerrar y abrir.
//   S2 · resultados inciertos: intención sin decisión, con y sin ejecución real.
//   S3 · respaldos que no se pueden abrir: anteriores al registro, o de una base que nunca lo inició.
//   S4 · registro inaccesible, incompleto, alterado, atrasado, ajeno o silencioso: siempre cerrado.
//   S5 · la base restaurada sin recuperar no puede seguir escribiendo el registro.
// El respaldo es una copia completa de la base; con DELIGO_C7_PG_BIN se hace con pg_dump y pg_restore reales.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { verificarM80 } from "@/lib/adjuntos-chat/verificador-m80"
import { verificarM82 } from "@/lib/adjuntos-chat/verificador-m82"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { canonico, claveDecision } from "@/lib/registro-decisiones/formato"
import {
  abrir, borrarBasesDePrueba, buscarEnTodaLaBase, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, DIA, ejecutarFase, encender, faseEn,
  negocio, pedidoInvitado, retencion, sql, TEXTOS, vincular, type Fase,
  CLAVE_B, cuerpoDe, iniciarRegistro, nuevaClave, ponerFirmado, RegistroDePrueba, relleno, sincronizarRegistro,
} from "../../tests/t7-f19-c7-apoyo"
import { anularIntencion, anunciarDecision, confirmarIntencion, controlRegistro, RegistroConflictoError } from "@/lib/registro-decisiones/registro"
import {
  cerrarAccesos, evaluarApertura, importarRegistro, reaplicarDecisiones, ReaplicacionDetenidaError, RecuperacionRechazadaError, terminarRestauracion,
  type Aplicador, type Aplicadores, type MotivoCierre,
} from "@/lib/registro-decisiones/restauracion"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"

setDefaultTimeout(120_000)

let plantilla: string
let numero = 0
beforeAll(async () => { plantilla = await crearPlantilla() })
afterAll(borrarBasesDePrueba)

const PLAZOS = { acceso: 30, datos: 60, vinculos: 90, auditoria: 0 }
async function nueva() {
  const base = await copiarBase(plantilla, `r${++numero}`)
  return { base, db: abrir(base) }
}
/** Respaldo: la copia exige que nadie esté conectado al origen. El cliente vuelve a conectarse solo. */
async function respaldar(o: { base: string; db: PrismaClient }) {
  await o.db.$disconnect()
  return copiarBase(o.base, `s${++numero}`)
}
const falla = (silencioMaximoMs = 3_600_000) => ({ momento: new Date(), silencioMaximoMs })
const motivos = async (db: PrismaClient, s: RegistroDePrueba, p: Parameters<typeof evaluarApertura>[2] = {}): Promise<MotivoCierre[]> => {
  const r = await evaluarApertura(db, s, p)
  return r.abrir ? [] : r.motivos
}

/** Las fases usan el ejecutor de prueba; la baja y lo demás, las operaciones del propio módulo. */
const aplicarFase = (fase: Fase): Aplicador => async (tx, { sujetoId, datos }) => {
  if ((await tx.pedidoInvitado.count({ where: { pedidoId: sujetoId } })) === 0) return "sin_efecto"
  await faseEn(tx, sujetoId, fase, datos.enmascararNegocio === true)
  return "aplicada"
}
const APLICADORES: Aplicadores = { fase_a: aplicarFase("fase_a"), fase_b: aplicarFase("fase_b"), fase_c: aplicarFase("fase_c") }

test("S1 · recorrido completo: la base restaurada termina igual que la perdida y sólo entonces abre", async () => {
  const viva = await nueva()
  const { db } = viva
  const s = new RegistroDePrueba()
  await encender(db, PLAZOS)
  const neg = await negocio(db)
  const viejo = () => pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA })
  const [pA, pB, pC, pRet, pResuelta, pVinculo] = [await viejo(), await viejo(), await viejo(), await viejo(), await viejo(), await pedidoInvitado(db, neg)]
  const [seBorra, seQueda, vinculante] = [await cuenta(db), await cuenta(db), await cuenta(db)]
  await ejecutarFase(db, s, pB.id, "fase_a")
  for (const f of ["fase_a", "fase_b"] as const) await ejecutarFase(db, s, pC.id, f)
  const resuelta = await retencion(db, pResuelta.id, { desde: -5, hasta: 20 })
  await db.sesion.create({ data: { userId: seQueda, userType: "cliente", token: "t".repeat(64), expiresAt: new Date(Date.now() + DIA) } })
  await sincronizarRegistro(db, s)
  // Al tomar el respaldo hay una decisión sin numerar y una intención en curso que después se ejecuta.
  await relleno(db)
  const enCurso = await cuenta(db)
  const intencionEnCurso = await anunciarDecision(db, s, "cuenta_eliminada", enCurso)

  const respaldo = await respaldar(viva)

  // ------- lo que ocurre después del respaldo
  await db.$transaction(async (tx) => { await sql(tx, `SELECT set_config('deligo.intencion', $1, true)`, intencionEnCurso); await deleteClientAccountInTransaction(tx, enCurso) })
  await conIntencion(db, s, "cuenta_eliminada", seBorra, (tx) => deleteClientAccountInTransaction(tx, seBorra))
  await ejecutarFase(db, s, pA.id, "fase_a")
  await ejecutarFase(db, s, pB.id, "fase_b")
  const posterior = await retencion(db, pB.id, { desde: 0, hasta: 30 }) // retención creada DESPUÉS de sanitizar
  await ejecutarFase(db, s, pC.id, "fase_c")
  const seleccion = await db.$transaction(async (tx) => {
    const id = await retencion(tx, pRet.id, { desde: 0, hasta: 15, alcance: "seleccion" })
    await sql(tx, `INSERT INTO "retenciones_elementos" ("id", "retencionId", "pedidoId", "mensajeId") VALUES (gen_random_uuid(), $1, $2, $3)`, id, pRet.id, pRet.mensajeId)
    return id
  })
  await sql(db, `UPDATE "retenciones_pedido" SET "resueltaEn" = "fn_c3_ahora_utc"(), "estadoFinal" = 'resuelta', "resueltaPor" = 'admin' WHERE "id" = $1`, resuelta)
  await db.$transaction((tx) => vincular(tx, pVinculo, vinculante))
  // Pedido y cuenta que el respaldo no conoce.
  const perdido = await viejo()
  await ejecutarFase(db, s, perdido.id, "fase_a")
  const efimera = await cuenta(db)
  await sql(db, `DELETE FROM "clientes" WHERE "id" = $1`, efimera)
  expect(await anularIntencion(db, await anunciarDecision(db, s, "cuenta_eliminada", seQueda))).toBe(true)
  await relleno(db)
  await sincronizarRegistro(db, s)
  expect(await motivos(db, s)).toEqual([])

  // ------- se pierde la base; queda el respaldo
  const r = abrir(respaldo)
  // Control: sola, la base restaurada parece sana, y tiene de vuelta la cuenta y los datos borrados.
  expect(await verificarM85(r)).toMatchObject({ ok: true })
  expect(await r.cliente.count({ where: { id: { in: [seBorra, enCurso] } } })).toBe(2)
  expect((await r.pedido.findUniqueOrThrow({ where: { id: pB.id } })).direccion).toBe(TEXTOS.direccion)
  // Comparada con el registro, no abre: ni con el control habitual del arranque ni con el de recuperación.
  // La intención en curso del respaldo es incierta hasta importar la decisión que la cerró.
  expect(await motivos(r, s)).toEqual(["BASE_ATRASADA", "INTENCIONES_ABIERTAS"])
  expect(await codigo(terminarRestauracion(r, s, falla()))).toContain("BASE_ATRASADA")

  const { importadas, inciertas } = await importarRegistro(r, s)
  expect(importadas).toBeGreaterThan(10)
  expect(inciertas).toBe(0)
  expect(await motivos(r, s)).toContain("DECISIONES_SIN_REAPLICAR")
  // Corte a mitad de camino: se detiene ahí, no saltea nada y al repetir sigue desde la misma decisión.
  let fallas = 0
  const conCorte: Aplicadores = { ...APLICADORES, fase_b: async (tx, d) => { await APLICADORES.fase_b(tx, d); fallas++; throw new Error("corte") } }
  const detenida = await reaplicarDecisiones(r, conCorte).then(() => null, (e: unknown) => e)
  expect(detenida).toBeInstanceOf(ReaplicacionDetenidaError)
  expect(fallas).toBe(1)
  expect(await r.retencionPedido.count({ where: { id: posterior } })).toBe(0) // la retención posterior a B todavía no
  expect((await r.pedido.findUniqueOrThrow({ where: { id: pB.id } })).direccion).toBe(TEXTOS.direccion) // y B se deshizo entera
  expect(await codigo(sincronizarRegistro(r, s))).toBe("DELIGO_RD_SIN_REAPLICAR")
  const resumen = await reaplicarDecisiones(r, APLICADORES)
  expect(resumen).toMatchObject({ "fase_b:aplicada": 1, "fase_c:aplicada": 1, "retencion_creada:aplicada": 2, "retencion_resuelta:aplicada": 1, "vinculacion:aplicada": 1, "fase_a:sin_efecto": 1, "cuenta_eliminada:sin_efecto": 1 })
  expect(await reaplicarDecisiones(r, APLICADORES)).toEqual({})
  expect((await importarRegistro(r, s)).importadas).toBe(0)

  await sincronizarRegistro(r, s)
  expect(await motivos(r, s, { falla: falla() })).toEqual(["ACCESOS_SIN_CERRAR"])
  expect(await codigo(r.registroControl.update({ where: { id: 1 }, data: { estado: "NORMAL" } }))).toBe("DELIGO_RD_RESTAURACION_INCOMPLETA")
  await cerrarAccesos(r)
  await terminarRestauracion(r, s, falla())
  await sincronizarRegistro(r, s)
  expect(await motivos(r, s)).toEqual([])

  // ------- resultado
  expect(await r.cliente.count({ where: { id: { in: [seBorra, enCurso] } } })).toBe(0)
  expect(await buscarEnTodaLaBase(r, `Nombre ${seBorra}`)).toEqual([])
  expect(await r.cliente.count({ where: { id: seQueda } })).toBe(1) // la anulada no borró a nadie
  const marcas = async (c: PrismaClient, id: string) => {
    const f = await c.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: id } })
    return [f.accesoCerradoEn, f.sanitizadoEn, f.desvinculadoEn].map(Boolean)
  }
  for (const p of [pA, pB, pC, pRet, pResuelta, pVinculo]) {
    expect([p.id, await marcas(r, p.id)]).toEqual([p.id, await marcas(db, p.id)])
    const limpiar = async (c: PrismaClient) => c.pedido.findUniqueOrThrow({ where: { id: p.id } })
    expect(await limpiar(r)).toEqual(await limpiar(db))
  }
  const retenciones = (c: PrismaClient) => c.retencionPedido.findMany({ orderBy: { id: "asc" }, select: { id: true, pedidoId: true, motivo: true, alcance: true, desde: true, hasta: true, resueltaEn: true, estadoFinal: true } })
  expect(await retenciones(r)).toEqual(await retenciones(db))
  const elementos = (c: PrismaClient) => c.retencionElemento.findMany({ select: { id: true, retencionId: true, pedidoId: true, adjuntoId: true, mensajeId: true } })
  expect(await elementos(r)).toEqual(await elementos(db))
  expect((await elementos(r)).map((e) => e.retencionId)).toEqual([seleccion])
  expect(await r.sesion.count()).toBe(0)
  expect(await r.sesionInvitado.count({ where: { revocadaEn: null } })).toBe(0)
  expect(await r.claveRecuperacionInvitado.count({ where: { estado: "ACTIVA" } })).toBe(0)
  // La vinculación vuelve entera: titular, fecha y mensajes que se borran con la cuenta.
  const vinculo = async (c: PrismaClient) => {
    const { vinculadoEn, vinculadoClienteId } = await c.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: pVinculo.id } })
    return { vinculadoEn, vinculadoClienteId, mensajes: await c.chatMensaje.findMany({ where: { pedidoId: pVinculo.id }, orderBy: { id: "asc" }, select: { id: true, borradoConClienteId: true } }) }
  }
  expect(await vinculo(r)).toEqual(await vinculo(db))
  expect((await vinculo(r)).vinculadoClienteId).toBe(vinculante)
  expect((await r.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })).modo).toBe("APAGADO") // el respaldo la traía activa
  expect(await verificarM85(r)).toMatchObject({ ok: true, pendientes: { sinSellar: 0, sinExportar: 0, intencionesAbiertas: 0 } })
  expect((await verificarM80(r)).ok).toBe(true)
  expect((await verificarM82(r)).ok).toBe(true)

  // La base anterior, si reapareciera, no puede seguir el registro: choca y se detiene.
  await relleno(db)
  await expect(sincronizarRegistro(db, s)).rejects.toBeInstanceOf(RegistroConflictoError)
  expect(await motivos(db, s)).toContain("REGISTRO_DIVERGENTE")
})

test("S2 · intención sin decisión: no se borra ni se reabre nada hasta que alguien la resuelve", async () => {
  const viva = await nueva()
  const s = new RegistroDePrueba()
  await iniciarRegistro(viva.db, "local")
  const [noEjecutada, ejecutada] = [await cuenta(viva.db), await cuenta(viva.db)]
  await relleno(viva.db)
  await sincronizarRegistro(viva.db, s)
  const respaldo = await respaldar(viva)
  // Una se anunció y PostgreSQL cayó antes del commit; la otra confirmó y cayó antes de exportarse. Afuera se ven igual.
  const i1 = await anunciarDecision(viva.db, s, "cuenta_eliminada", noEjecutada)
  const i2 = await conIntencion(viva.db, s, "cuenta_eliminada", ejecutada, (tx) => deleteClientAccountInTransaction(tx, ejecutada))

  const r = abrir(respaldo)
  expect(await motivos(r, s)).toEqual(["INTENCIONES_ABIERTAS"])
  expect(await importarRegistro(r, s)).toEqual({ importadas: 0, inciertas: 2, reposicionesPorActa: 0, actasSinUsar: 0 })
  await reaplicarDecisiones(r, APLICADORES)
  await cerrarAccesos(r)
  await sincronizarRegistro(r, s)
  expect(await r.cliente.count({ where: { id: { in: [noEjecutada, ejecutada] } } })).toBe(2) // nada se borró por las dudas
  expect(await motivos(r, s, { falla: falla() })).toEqual(["INTENCIONES_ABIERTAS"])
  // Ni el código puede darlas por no ejecutadas, ni ejecutarlas de nuevo: decide una persona, y consta quién.
  expect(await codigo(anularIntencion(r, i1))).toBe("DELIGO_RD_RESULTADO_INCIERTO")
  const borrarEjecutada = () => codigo(r.$transaction(async (tx) => { await sql(tx, `SELECT set_config('deligo.intencion', $1, true)`, i2); await deleteClientAccountInTransaction(tx, ejecutada) }))
  expect(await borrarEjecutada()).toBe("DELIGO_RD_RESULTADO_INCIERTO")
  expect(await anularIntencion(r, i1, "admin-1")).toBe(true)
  expect(await confirmarIntencion(r, i2, "admin-1")).toBe(true)
  expect(await borrarEjecutada()).toBe("ok")
  await sincronizarRegistro(r, s)
  await terminarRestauracion(r, s, falla())
  expect((await r.cliente.findMany({ where: { id: { in: [noEjecutada, ejecutada] } } })).map((c) => c.id)).toEqual([noEjecutada])
  expect([...s.objetos.values()].join()).not.toContain("admin-1") // quién decidió queda en la base, no afuera
})

test("S3 · un respaldo anterior al registro no se abre, y una base que nunca lo inició tampoco", async () => {
  const viva = await nueva()
  const s = new RegistroDePrueba()
  const id = await cuenta(viva.db)
  const respaldo = await respaldar(viva)
  await iniciarRegistro(viva.db, "local")
  await conIntencion(viva.db, s, "cuenta_eliminada", id, (tx) => deleteClientAccountInTransaction(tx, id))
  await sincronizarRegistro(viva.db, s)
  const r = abrir(respaldo)
  expect(await motivos(r, s)).toEqual(["RESPALDO_ANTERIOR_AL_REGISTRO"])
  expect(await importarRegistro(r, s).then(() => null, (e: unknown) => e)).toBeInstanceOf(RecuperacionRechazadaError)
  expect((await controlRegistro(r)).estado).toBe("NORMAL") // el rechazo no cambia la base
  expect(await motivos(r, new RegistroDePrueba())).toEqual(["REGISTRO_NO_INICIADO"])
})

test("S4 · registro inaccesible, incompleto, alterado, de otro entorno o silencioso: siempre cerrado", async () => {
  const { db } = await nueva()
  const s = new RegistroDePrueba()
  await iniciarRegistro(db, "local")
  for (let i = 0; i < 4; i++) await relleno(db)
  await sincronizarRegistro(db, s)
  expect(await motivos(db, s, { falla: falla() })).toEqual([])
  const con = (cambio: (m: Map<string, string>) => void) => s.con(cambio)
  const k = (n: number) => claveDecision("local", n)
  /** Cambia el contenido y lo vuelve a firmar bien: sólo la cadena o la base pueden notarlo. */
  const alterar = (m: Map<string, string>, n: number, cambio: object) => ponerFirmado(m, k(n), canonico({ ...JSON.parse(cuerpoDe(m, k(n))), ...cambio }))
  const casos: Array<[string, RegistroDePrueba, MotivoCierre]> = [
    ["falta uno en el medio", con((m) => m.delete(k(3))), "SECUENCIA_INCOMPLETA"],
    ["falta el primero", con((m) => m.delete(k(1))), "SECUENCIA_INCOMPLETA"],
    ["falta el último", con((m) => m.delete(k(5))), "REGISTRO_EXTERNO_INCOMPLETO"],
    ["vacío", con((m) => m.clear()), "REGISTRO_EXTERNO_INCOMPLETO"],
    ["contenido cambiado", con((m) => alterar(m, 3, { sujetoId: "otro" })), "CADENA_ROTA"],
    ["último cambiado", con((m) => alterar(m, 5, { sujetoId: "otro" })), "REGISTRO_DIVERGENTE"],
    ["ilegible", con((m) => m.set(k(3), "x")), "FIRMA_INVALIDA"],
    ["cuerpo ilegible, bien firmado", con((m) => ponerFirmado(m, k(3), "x")), "OBJETO_INVALIDO"],
    ["sin firma", con((m) => m.set(k(3), cuerpoDe(m, k(3)))), "FIRMA_INVALIDA"],
    ["contenido cambiado sin volver a firmar", con((m) => m.set(k(3), m.get(k(3))!.replace("prueba", "pruebx"))), "FIRMA_INVALIDA"],
    ["firmada por una clave ajena", con((m) => ponerFirmado(m, k(3), cuerpoDe(m, k(3)), nuevaClave())), "CLAVE_DESCONOCIDA"],
    ["firmada por una clave conocida que no regía", con((m) => ponerFirmado(m, k(3), cuerpoDe(m, k(3)), CLAVE_B)), "CLAVE_FUERA_DE_TURNO"],
    ["orden cambiado", con((m) => { const [a, b] = [m.get(k(3))!, m.get(k(4))!]; m.set(k(3), b); m.set(k(4), a) }), "FIRMA_INVALIDA"],
    ["objeto ajeno", con((m) => ponerFirmado(m, "registro/v3/local/decisiones/otro.json", cuerpoDe(m, k(2)))), "OBJETO_INVALIDO"],
  ]
  for (const [nombre, almacen, esperado] of casos) expect([nombre, await motivos(db, almacen, { completa: true })]).toEqual([nombre, [esperado]])
  const caido = con(() => {})
  caido.caido = true
  expect(await motivos(db, caido)).toEqual(["REGISTRO_INACCESIBLE"])
  const ajeno = con(() => {})
  ajeno.entorno = "testing"
  expect(await motivos(db, ajeno)).toEqual(["ENTORNO_DISTINTO"])
  // La última señal es muy anterior a la falla: puede faltar el final y nadie lo sabría.
  expect(await motivos(db, s, { falla: { momento: new Date(Date.now() + 3 * 3_600_000), silencioMaximoMs: 3_600_000 } })).toEqual(["REGISTRO_SILENCIOSO"])
  // Y las señales de la propia recuperación no lo disimulan.
  const falloHace = new Date()
  await relleno(db)
  await sincronizarRegistro(db, s)
  expect(await motivos(db, s, { falla: { momento: new Date(falloHace.getTime() - DIA), silencioMaximoMs: 1_000 } })).toEqual(["REGISTRO_SILENCIOSO"])
})

test("S5 · una base restaurada que se abre sin recuperar no puede continuar el registro ni pisarlo", async () => {
  const viva = await nueva()
  const s = new RegistroDePrueba()
  await iniciarRegistro(viva.db, "local")
  await sincronizarRegistro(viva.db, s)
  const respaldo = await respaldar(viva)
  const id = await cuenta(viva.db)
  await conIntencion(viva.db, s, "cuenta_eliminada", id, (tx) => deleteClientAccountInTransaction(tx, id))
  await sincronizarRegistro(viva.db, s)
  const original = s.objetos.get(claveDecision("local", 2))

  const r = abrir(respaldo)
  await relleno(r)
  await expect(sincronizarRegistro(r, s)).rejects.toBeInstanceOf(RegistroConflictoError)
  expect(s.objetos.get(claveDecision("local", 2))).toBe(original!)
  expect(await motivos(r, s)).toEqual(["REGISTRO_DIVERGENTE"])
  // Ya numeró una historia propia: se vuelve a restaurar el respaldo, no se mezclan.
  expect(await importarRegistro(r, s).then(() => null, (e: unknown) => (e as RecuperacionRechazadaError).motivos)).toEqual(["REGISTRO_DIVERGENTE"])
})
