/// <reference types="bun-types" />
// T7-F19-C7 etapa 1, corrección complementaria: los cuatro casos de la revisión independiente de dd2b8dd7. Cada prueba falla
// con el código de esa revisión (reproducciones en T7_F19_C7_REGISTRO_DECISIONES.md §13).
//   I1 · intención ya conocida por el respaldo, ejecutada y perdida antes de exportar la decisión.
//   I2 · decisión cuya intención falta, es de otro sujeto o tipo, o se usó dos veces.
//   I3 · vinculación posterior al respaldo, con y sin la cuenta en el respaldo.
//   I4 · política de la fase B distinta entre el respaldo y la ejecución, en los dos sentidos.
//   I5 · un resultado de reaplicación que no coincide con la base se rechaza; un efecto perdido impide abrir.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { AlmacenRegistroSimulado } from "@/lib/registro-decisiones/almacen"
import { canonico, claveDecision, claveIntencion, hashCuerpo, type CuerpoDecision } from "@/lib/registro-decisiones/formato"
import { anularIntencion, anunciarDecision, confirmarIntencion, controlRegistro, iniciarRegistro, registrarLatido, sincronizarRegistro, usarIntencion } from "@/lib/registro-decisiones/registro"
import {
  cerrarAccesos, evaluarApertura, importarRegistro, reaplicarDecisiones, RecuperacionRechazadaError, revisarVinculacionSinTitular, terminarRestauracion,
  vinculacionesSinTitular, type Aplicador, type Aplicadores, type MotivoCierre,
} from "@/lib/registro-decisiones/restauracion"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"
import {
  abrir, borrarBasesDePrueba, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, DIA, ejecutarFase, encender, faseEn, negocio, pedidoInvitado,
  sesion, sql, vincular, type Fase,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

let plantilla: string
let numero = 0
beforeAll(async () => { plantilla = await crearPlantilla() })
afterAll(borrarBasesDePrueba)

const PLAZOS = { acceso: 30, datos: 60, vinculos: 90, auditoria: 0 }
async function nueva() {
  const base = await copiarBase(plantilla, `i${++numero}`)
  return { base, db: abrir(base) }
}
async function respaldar(o: { base: string; db: PrismaClient }) {
  await o.db.$disconnect()
  return copiarBase(o.base, `j${++numero}`)
}
const falla = () => ({ momento: new Date(), silencioMaximoMs: 3_600_000 })
async function motivos(db: PrismaClient, s: AlmacenRegistroSimulado, recuperando = false): Promise<MotivoCierre[]> {
  const r = await evaluarApertura(db, s, { entorno: "local", ...(recuperando ? { falla: falla() } : {}) })
  return r.abrir ? [] : r.motivos
}
const terminar = (db: PrismaClient, s: AlmacenRegistroSimulado) => terminarRestauracion(db, s, { entorno: "local", falla: falla() })
const borrarCuenta: Aplicador = async (tx, { sujetoId }) => {
  if ((await tx.cliente.count({ where: { id: sujetoId } })) === 0) return "sin_efecto"
  await deleteClientAccountInTransaction(tx, sujetoId)
  return "aplicada"
}
const aplicarFase = (fase: Fase): Aplicador => async (tx, { sujetoId, datos }) => { await faseEn(tx, sujetoId, fase, datos.enmascararNegocio === true); return "aplicada" }
const APLICADORES: Aplicadores = { cuenta_eliminada: borrarCuenta, fase_a: aplicarFase("fase_a"), fase_b: aplicarFase("fase_b"), fase_c: aplicarFase("fase_c") }
async function recuperar(db: PrismaClient, s: AlmacenRegistroSimulado, aplicadores = APLICADORES) {
  await importarRegistro(db, s, "local")
  const resumen = await reaplicarDecisiones(db, aplicadores)
  await cerrarAccesos(db)
  await sincronizarRegistro(db, s)
  return resumen
}

test("I1 · respaldo con la intención ya exportada, baja ejecutada y base perdida: no abre en ningún modo ni la anula sola", async () => {
  const viva = await nueva()
  const s = new AlmacenRegistroSimulado()
  await iniciarRegistro(viva.db, "local")
  const id = await cuenta(viva.db)
  await registrarLatido(viva.db)
  await sincronizarRegistro(viva.db, s)
  const i = await anunciarDecision(viva.db, s, "cuenta_eliminada", id)
  // En la base que la guardó, una operación en curso es normal: no cierra el servicio.
  expect(await motivos(viva.db, s)).toEqual([])
  const respaldo = await respaldar(viva)
  await viva.db.$transaction(async (tx) => { await usarIntencion(tx, i); await deleteClientAccountInTransaction(tx, id) })
  expect(await viva.db.cliente.count({ where: { id } })).toBe(0)

  const r = abrir(respaldo)
  const [iguales] = await r.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM "intenciones_decision" WHERE "exportadaEn" IS NOT NULL AND "cerradaEn" IS NULL`
  expect(iguales.n).toBe(1) // para la base restaurada, nada distingue este caso salvo quién guardó la intención
  expect(await motivos(r, s)).toEqual(["INTENCIONES_ABIERTAS"])
  expect(await motivos(r, s, true)).toEqual(["INTENCIONES_ABIERTAS"])
  // Nadie puede darla por no ejecutada ni volver a ejecutarla sin una persona, tampoco por fuera de la recuperación.
  expect(await codigo(anularIntencion(r, i))).toBe("DELIGO_RD_RESULTADO_INCIERTO")
  const borrar = () => codigo(r.$transaction(async (tx) => { await usarIntencion(tx, i); await deleteClientAccountInTransaction(tx, id) }))
  expect(await borrar()).toBe("DELIGO_RD_RESULTADO_INCIERTO")
  expect(await codigo(sql(r, `UPDATE "intenciones_decision" SET "instancia" = "fn_rd_instancia"()`))).toBe("DELIGO_RD_INMUTABLE")
  await recuperar(r, s)
  expect(await motivos(r, s, true)).toEqual(["INTENCIONES_ABIERTAS"])
  expect(await codigo(r.registroControl.update({ where: { id: 1 }, data: { estado: "NORMAL" } }))).toBe("DELIGO_RD_RESTAURACION_INCOMPLETA")
  expect(await r.cliente.count({ where: { id } })).toBe(1)
  // Resuelta por una persona, se ejecuta con la misma intención y abre.
  expect(await confirmarIntencion(r, i, "admin-1")).toBe(true)
  expect(await borrar()).toBe("ok")
  await sincronizarRegistro(r, s)
  await terminar(r, s)
  await sincronizarRegistro(r, s)
  expect([await motivos(r, s), await r.cliente.count({ where: { id } })]).toEqual([[], 0])
})

test("I2 · una decisión con su intención ausente, de otro sujeto, de otro tipo o usada dos veces no se importa ni abre", async () => {
  const viva = await nueva()
  const s = new AlmacenRegistroSimulado()
  await iniciarRegistro(viva.db, "local")
  const [a, b] = [await cuenta(viva.db), await cuenta(viva.db)]
  await sincronizarRegistro(viva.db, s)
  const respaldo = await respaldar(viva)
  const ia = await conIntencion(viva.db, s, "cuenta_eliminada", a, (tx) => deleteClientAccountInTransaction(tx, a))
  await conIntencion(viva.db, s, "cuenta_eliminada", b, (tx) => deleteClientAccountInTransaction(tx, b))
  // Anulada sin haber salido nunca: la única ausencia legítima.
  s.caido = true
  expect(await codigo(anunciarDecision(viva.db, s, "fase_a", "p1"))).toBe("REGISTRO_INACCESIBLE")
  s.caido = false
  const suelta = await viva.db.intencionDecision.findFirstOrThrow({ where: { sujetoId: "p1" } })
  expect(await anularIntencion(viva.db, suelta.id)).toBe(true)
  await sincronizarRegistro(viva.db, s)
  expect(await s.leer(claveIntencion("local", suelta.id))).toBeNull()
  expect(await motivos(viva.db, s)).toEqual([])

  const r = abrir(respaldo)
  const con = (cambio: (m: Map<string, string>) => void) => {
    const x = new AlmacenRegistroSimulado()
    for (const [k, v] of s.objetos) x.objetos.set(k, v)
    cambio(x.objetos)
    return x
  }
  const clave = claveIntencion("local", ia)
  const cambiar = (cambio: object) => (m: Map<string, string>) => m.set(clave, canonico({ ...JSON.parse(m.get(clave)!), ...cambio }))
  /** Cambia decisiones y vuelve a encadenar: hashes y secuencia quedan perfectos, sólo miente la relación. */
  const reencadenar = (cambio: (c: CuerpoDecision) => CuerpoDecision) => (m: Map<string, string>) => {
    let anterior = "0".repeat(64)
    for (let n = 1; m.has(claveDecision("local", n)); n++) {
      const cuerpo = canonico({ ...cambio(JSON.parse(m.get(claveDecision("local", n))!)), hashAnterior: anterior })
      anterior = hashCuerpo(cuerpo)
      m.set(claveDecision("local", n), cuerpo)
    }
  }
  const casos: Array<[string, AlmacenRegistroSimulado, MotivoCierre]> = [
    ["falta", con((m) => m.delete(clave)), "INTENCION_AUSENTE"],
    ["otro sujeto", con(cambiar({ sujetoId: b })), "INTENCION_DISTINTA"],
    ["otro tipo", con(cambiar({ tipo: "retencion_creada" })), "INTENCION_DISTINTA"],
    ["usada dos veces", con(reencadenar((c) => (c.sujetoId === b ? { ...c, sujetoId: a, intencionId: ia } : c))), "INTENCION_REPETIDA"],
    ["anulación que dice haberse exportado", con(reencadenar((c) => (c.tipo === "intencion_anulada" ? { ...c, datos: { ...c.datos, exportada: true } } : c))), "INTENCION_AUSENTE"],
  ]
  for (const [nombre, almacen, esperado] of casos) {
    expect([nombre, await motivos(r, almacen), await motivos(r, almacen, true)]).toEqual([nombre, [esperado], [esperado]])
    const rechazo = await importarRegistro(r, almacen, "local").then(() => null, (e: unknown) => e)
    expect(rechazo).toBeInstanceOf(RecuperacionRechazadaError)
    expect((rechazo as RecuperacionRechazadaError).motivos).toEqual([esperado])
  }
  expect(await controlRegistro(r)).toMatchObject({ estado: "NORMAL", ultimaSecuencia: BigInt(1) }) // ningún rechazo tocó la base
  // La base que guardó la intención detecta además que la externa no es la suya.
  expect(await motivos(viva.db, con(cambiar({ creadaEn: "2026-01-01T00:00:00.000Z" })))).toEqual(["REGISTRO_DIVERGENTE"])
  // Con el registro sano, la misma base se recupera.
  expect(await recuperar(r, s)).toMatchObject({ "cuenta_eliminada:aplicada": 2, "intencion_anulada:omitida": 1 })
  await terminar(r, s)
})

test("I3 · una vinculación posterior al respaldo se repite; sin la cuenta queda sin titular, cerrada al invitado y a revisar", async () => {
  const viva = await nueva()
  const s = new AlmacenRegistroSimulado()
  await iniciarRegistro(viva.db, "local")
  const neg = await negocio(viva.db)
  const [p, huerfano, deBorrada] = [await pedidoInvitado(viva.db, neg), await pedidoInvitado(viva.db, neg), await pedidoInvitado(viva.db, neg, { cerradoHaceMs: DIA })]
  const conocida = await cuenta(viva.db)
  await sincronizarRegistro(viva.db, s)
  const respaldo = await respaldar(viva)
  // Dos cuentas creadas después del respaldo: una sigue existiendo, la otra se borra más tarde.
  const [posterior, borrada] = [await cuenta(viva.db), await cuenta(viva.db)]
  await viva.db.$transaction((tx) => vincular(tx, p, conocida))
  await viva.db.$transaction((tx) => vincular(tx, huerfano, posterior))
  await viva.db.$transaction((tx) => vincular(tx, deBorrada, borrada))
  await viva.db.$transaction((tx) => deleteClientAccountInTransaction(tx, borrada))
  await sincronizarRegistro(viva.db, s)

  const r = abrir(respaldo)
  expect(await motivos(r, s)).toEqual(["BASE_ATRASADA"])
  expect(await recuperar(r, s)).toEqual({ "vinculacion:aplicada": 1, "vinculacion:sin_titular": 2, "cuenta_eliminada:sin_efecto": 1 })
  const estado = async (c: PrismaClient, id: string) => {
    const [x, i] = [await c.pedido.findUniqueOrThrow({ where: { id } }), await c.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: id } })]
    return { titular: x.clienteId, vinculado: i.vinculadoClienteId, en: i.vinculadoEn }
  }
  expect(await estado(r, p.id)).toEqual(await estado(viva.db, p.id))
  expect(await estado(r, deBorrada.id)).toEqual(await estado(viva.db, deBorrada.id))
  expect(await estado(r, huerfano.id)).toEqual({ titular: null, vinculado: null, en: (await estado(viva.db, huerfano.id)).en })
  // Ninguno vuelve al comprador invitado: ni accesos, ni claves, ni otra cuenta.
  const nuevaSesion = await sesion(r)
  for (const id of [p.id, huerfano.id, deBorrada.id]) {
    expect(await r.accesoPedidoInvitado.count({ where: { pedidoId: id, revocadoEn: null } })).toBe(0)
    expect(await r.claveRecuperacionInvitado.count({ where: { pedidoId: id, estado: "ACTIVA" } })).toBe(0)
    expect(await codigo(r.accesoPedidoInvitado.create({ data: { pedidoId: id, sesionId: nuevaSesion } }))).toContain("DELIGO_C6_INCONSISTENTE")
    expect(await codigo(sql(r, `UPDATE "pedidos_invitado" SET "vinculadoEn" = NULL, "vinculadoClienteId" = NULL WHERE "pedidoId" = $1`, id))).toMatch(/DELIGO_C6_VINCULO_/)
  }
  expect(await codigo(sql(r, `UPDATE "pedidos" SET "clienteId" = $2 WHERE "id" = $1`, huerfano.id, conocida))).toBe("DELIGO_C6_TITULARIDAD_INVITADA")
  // El que perdió a su titular no se da por resuelto: no abre hasta que alguien lo revise. El de la cuenta borrada, sí.
  expect(await motivos(r, s, true)).toEqual(["VINCULACIONES_SIN_TITULAR"])
  expect(await codigo(r.registroControl.update({ where: { id: 1 }, data: { estado: "NORMAL" } }))).toBe("DELIGO_RD_RESTAURACION_INCOMPLETA")
  const [pendiente, ...otras] = await vinculacionesSinTitular(r)
  expect([pendiente.pedidoId, pendiente.clienteId, otras.length]).toEqual([huerfano.id, posterior, 0])
  expect(await revisarVinculacionSinTitular(r, pendiente.decisionId, "admin-1")).toBe(true)
  expect(await revisarVinculacionSinTitular(r, pendiente.decisionId, "admin-2")).toBe(false)
  await terminar(r, s)
  expect((await verificarM85(r)).ok).toBe(true)
  // Sin una decisión importada que lo respalde, la excepción de M84 no existe.
  const otro = await pedidoInvitado(r, neg)
  expect(await codigo(sql(r, `UPDATE "pedidos_invitado" SET "vinculadoEn" = now() WHERE "pedidoId" = $1`, otro.id))).toBe("DELIGO_C6_PRIMERA_VINCULACION")
})

for (const [enRespaldo, enOriginal] of [[false, true], [true, false]] as const) {
  test(`I4 · fase B ejecutada con enmascararNegocio=${enOriginal} y un respaldo con ${enRespaldo}: se repite la política histórica`, async () => {
    const viva = await nueva()
    const s = new AlmacenRegistroSimulado()
    await encender(viva.db, { ...PLAZOS, negocio: enRespaldo })
    const p = await pedidoInvitado(viva.db, await negocio(viva.db), { cerradoHaceMs: 120 * DIA })
    await ejecutarFase(viva.db, s, p.id, "fase_a")
    await sincronizarRegistro(viva.db, s)
    const respaldo = await respaldar(viva)
    await encender(viva.db, { ...PLAZOS, negocio: enOriginal })
    await ejecutarFase(viva.db, s, p.id, "fase_b")
    await sincronizarRegistro(viva.db, s)
    expect((await viva.db.registroDecision.findFirstOrThrow({ where: { tipo: "fase_b" } })).datos).toEqual({ enmascararNegocio: enOriginal })

    const r = abrir(respaldo)
    // Un ejecutor que use la política equivocada no llega a escribir nada: ni de menos ni de más.
    const equivocado: Aplicadores = { ...APLICADORES, fase_b: async (tx, { sujetoId }) => { await faseEn(tx, sujetoId, "fase_b", enRespaldo); return "aplicada" } }
    await importarRegistro(r, s, "local")
    expect(await codigo(reaplicarDecisiones(r, equivocado))).toBe(enOriginal ? "DELIGO_C7_INCOMPLETA" : "DELIGO_C7_EXCESO")
    expect((await r.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p.id } })).sanitizadoEn).toBeNull()
    expect(await recuperar(r, s)).toEqual({ "fase_b:aplicada": 1 })
    const textos = (c: PrismaClient) => c.chatMensaje.findMany({ where: { pedidoId: p.id }, orderBy: { id: "asc" }, select: { id: true, remitente: true, texto: true } })
    expect(await textos(r)).toEqual(await textos(viva.db))
    expect((await textos(r)).find((m) => m.remitente === "vendedor")!.texto).toBe(enOriginal ? "Mensaje no disponible" : "del negocio")
    await terminar(r, s)
    // Los plazos y la política vigentes son los del respaldo: C7 vuelve apagada y encenderla exige una simulación nueva.
    expect((await r.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })).modo).toBe("APAGADO")
    expect((await verificarM85(r)).ok).toBe(true)
  })
}

test("I5 · un resultado que no coincide con la base se rechaza, y un efecto perdido después impide abrir", async () => {
  const viva = await nueva()
  const s = new AlmacenRegistroSimulado()
  await encender(viva.db, PLAZOS)
  const p = await pedidoInvitado(viva.db, await negocio(viva.db), { cerradoHaceMs: 120 * DIA })
  const id = await cuenta(viva.db)
  await sincronizarRegistro(viva.db, s)
  const respaldo = await respaldar(viva)
  await conIntencion(viva.db, s, "cuenta_eliminada", id, (tx) => deleteClientAccountInTransaction(tx, id))
  await ejecutarFase(viva.db, s, p.id, "fase_a")
  await sincronizarRegistro(viva.db, s)

  const r = abrir(respaldo)
  await importarRegistro(r, s, "local")
  const nada = (resultado: "aplicada" | "sin_efecto"): Aplicador => async () => resultado
  // Dice que no había nada que hacer, pero la cuenta existe; dice que aplicó, pero no hubo cambio.
  expect(await codigo(reaplicarDecisiones(r, { ...APLICADORES, cuenta_eliminada: nada("sin_efecto") }))).toBe("DELIGO_RD_EFECTO_DISTINTO")
  expect(await codigo(reaplicarDecisiones(r, { ...APLICADORES, cuenta_eliminada: nada("aplicada") }))).toContain("SIN_CAMBIO_REGISTRADO")
  expect(await codigo(reaplicarDecisiones(r, { ...APLICADORES, fase_a: nada("sin_efecto") }))).toBe("DELIGO_RD_EFECTO_DISTINTO")
  const pendiente = await r.registroDecision.findFirstOrThrow({ where: { tipo: "fase_a", reaplicadaEn: null } })
  for (const resultado of ["aplicada", "omitida", "ya_presente", "sin_titular"]) {
    expect([resultado, await codigo(r.registroDecision.update({ where: { id: pendiente.id }, data: { reaplicadaEn: new Date(), resultadoReaplicacion: resultado } }))]).toEqual([resultado, "DELIGO_RD_EFECTO_DISTINTO"])
  }
  await recuperar(r, s)
  await terminar(r, s)
  await sincronizarRegistro(r, s)
  expect(await motivos(r, s)).toEqual([])
  // Una carga parcial que devuelve la cuenta: la base sigue al día con el registro, pero ya no refleja la decisión.
  await cuenta(r, id)
  expect(await motivos(r, s)).toEqual(["EFECTO_AUSENTE"])
  expect((await verificarM85(r)).invariantes.decision_sin_su_efecto).toBe(1)
})
