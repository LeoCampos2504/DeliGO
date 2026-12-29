/// <reference types="bun-types" />
// T7-F19-C7 etapa 2: control de apertura, intenciones nunca exportadas (H-C7-18) y herramienta del operador.
//   N · caída del almacenamiento, respuesta ambigua, reinicio, restauración y cancelación posterior al respaldo.
//   A · cuándo abre el proceso, cuándo cierra y qué señales lo cierran estando abierto.
//   L · lectura incremental, completa y latidos.   O · operador: nada se escribe sin --ejecutar y todo sin abrir el servicio.
// Copiar la base cambia el servidor que la identifica (fn_rd_instancia), igual que un reinicio o una restauración.
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { estadoApertura, registroExigido, servicioCerrado } from "@/lib/apertura-estado"
import { cancelarBaja, confirmarBaja, intentarBaja, procesarSolicitudesDeBaja, solicitarBaja } from "@/lib/baja-cuenta"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { decidirApertura, revisarApertura } from "@/lib/registro-decisiones/apertura"
import { configuracionRegistro, usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { claveDecision, claveIntencion } from "@/lib/registro-decisiones/formato"
import { emitirLatido } from "@/lib/registro-decisiones/latidos"
import { exportarPendientes, rotarClave, sellarPendientes } from "@/lib/registro-decisiones/registro"
import { evaluarApertura, importarRegistro, type MotivoCierre } from "@/lib/registro-decisiones/restauracion"
import { saludRegistro } from "@/lib/registro-decisiones/estado"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"
import { correr } from "../../scripts/registro/operador"
import {
  abrir, borrarBasesDePrueba, CLAVE_A, CLAVE_B, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, cuerpoDe, iniciarRegistro, negocio, pedidoInvitado,
  ponerFirmado, RegistroDePrueba, relleno, sincronizarRegistro, sql, vincular,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

let plantilla: string
let numero = 0
beforeAll(async () => { plantilla = await crearPlantilla() })
afterAll(async () => { usarRegistroParaPruebas(null); await borrarBasesDePrueba() })
beforeEach(() => { delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("deligo.apertura")]; delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("deligo.apertura.instancia")] })

async function nueva() {
  const base = await copiarBase(plantilla, `a${++numero}`)
  const db = abrir(base)
  await iniciarRegistro(db, "local")
  return { base, db, s: new RegistroDePrueba() }
}
async function copia(o: { base: string; db: PrismaClient }) {
  await o.db.$disconnect()
  return abrir(await copiarBase(o.base, `c${++numero}`))
}
const motivos = async (db: PrismaClient, s: RegistroDePrueba, completa = false): Promise<MotivoCierre[]> => {
  const r = await evaluarApertura(db, s, { completa })
  return r.abrir ? [] : r.motivos
}
const exigido = (contexto: RegistroDePrueba) => ({ exigido: true, contexto }) as const
const solicitud = (db: PrismaClient, clienteId: string) => db.solicitudBajaCuenta.findFirstOrThrow({ where: { clienteId }, include: { intencion: true } })

// ------------------------------------------------------------------------------------------------ N

test("N1 · la que nunca salió y no está afuera no impide abrir; ambigua, exportada o sin poder comprobarlo, sí", async () => {
  const casos: Array<[string, (s: RegistroDePrueba) => void, MotivoCierre[]]> = [
    ["nunca salió", (s) => { s.caido = true }, []],
    ["la respuesta se perdió: está afuera", (s) => { s.fallaProxima = "despues_de_guardar" }, ["INTENCIONES_ABIERTAS"]],
    ["falló antes de guardar", (s) => { s.fallaProxima = "antes_de_guardar" }, []],
  ]
  for (const [nombre, falla, esperado] of casos) {
    const o = await nueva()
    const id = await cuenta(o.db)
    await sincronizarRegistro(o.db, o.s)
    await solicitarBaja(o.db, id)
    falla(o.s)
    expect([nombre, await intentarBaja(o.db, o.s)]).toEqual([nombre, "pendiente"])
    o.s.caido = false
    const antes = await solicitud(o.db, id)
    expect([nombre, antes.intencion.exportadaEn]).toEqual([nombre, null]) // para la base, los tres casos son iguales
    // En el mismo servidor es una operación en curso: no cierra nada.
    expect([nombre, await motivos(o.db, o.s)]).toEqual([nombre, []])
    const r = await copia(o)
    expect([nombre, await motivos(r, o.s), await motivos(r, o.s, true)]).toEqual([nombre, esperado, esperado])
    // Sin almacenamiento no se puede comprobar la ausencia: no abre, aunque exportadaEn sea nulo.
    o.s.caido = true
    expect([nombre, await motivos(r, o.s)]).toEqual([nombre, ["REGISTRO_INACCESIBLE"]])
    o.s.caido = false
    // Y en ningún caso se ejecuta sola en el servidor nuevo.
    expect([nombre, await intentarBaja(r, o.s, antes.id)]).toEqual([nombre, "a_confirmar"])
    expect([nombre, (await solicitud(r, id)).estado, await r.cliente.count({ where: { id } })]).toEqual([nombre, "A_CONFIRMAR", 1])
  }
})

test("N2 · exportada y abierta antes del reinicio: cierra, y la base no la acepta como «nunca exportada»", async () => {
  const o = await nueva()
  const id = await cuenta(o.db)
  await sincronizarRegistro(o.db, o.s)
  const { id: solicitudId } = await solicitarBaja(o.db, id)
  const { intencionId } = await solicitud(o.db, id)
  const { exportarIntencion } = await import("@/lib/registro-decisiones/registro")
  await exportarIntencion(o.db, o.s, intencionId)
  const r = await copia(o)
  expect(await motivos(r, o.s)).toEqual(["INTENCIONES_ABIERTAS"])
  const anular = (motivo: string) => codigo(r.intencionDecision.update({ where: { id: intencionId }, data: { cerradaEn: new Date(), resultado: "anulada", motivoAnulacion: motivo } }))
  for (const m of ["nunca_exportada", "no_ejecutada"]) expect([m, await anular(m)]).toEqual([m, "DELIGO_RD_RESULTADO_INCIERTO"])
  // El trabajador la aparta; la persona no puede confirmarla hasta que el operador resuelva la anterior.
  expect(await intentarBaja(r, o.s, solicitudId)).toBe("a_confirmar")
  expect(await confirmarBaja(r, o.s, id)).toBe("no_disponible")
  expect(await cancelarBaja(r, o.s, id)).toBe("pausada")
  expect(await r.cliente.count({ where: { id } })).toBe(1)
  // Tampoco por SQL directo: a confirmar no vuelve a la cola con la misma intención.
  expect(await codigo(sql(r, `UPDATE "solicitudes_baja_cuenta" SET "estado" = 'PENDIENTE'`))).toBe("DELIGO_SB_FALTA_CONFIRMACION")
})

test("N3 · cancelada después del respaldo: la base restaurada no la retoma; una confirmación nueva sí, con otra intención", async () => {
  for (const conRecuperacion of [false, true]) {
    const o = await nueva()
    const id = await cuenta(o.db)
    await sincronizarRegistro(o.db, o.s)
    await solicitarBaja(o.db, id)
    const r = await copia(o)
    expect(await cancelarBaja(o.db, o.s, id)).toBe("cancelada")
    usarBase(r)
    if (conRecuperacion) {
      // La cancelación llegó a exportarse y se importa: igual no se retoma nada sin la persona.
      await sincronizarRegistro(o.db, o.s)
      await importarRegistro(r, o.s)
      expect((await r.registroControl.findUniqueOrThrow({ where: { id: 1 } })).estado).toBe("RESTAURACION")
    } else {
      // La cancelación no llegó a exportarse: afuera no consta en ningún lado.
      expect(await revisarApertura(r, exigido(o.s))).toBe(true)
    }
    const s = await solicitud(r, id)
    expect([conRecuperacion, s.estado, s.intencion.motivoAnulacion]).toEqual([conRecuperacion, "A_CONFIRMAR", conRecuperacion ? "importada" : "nunca_exportada"])
    expect(await procesarSolicitudesDeBaja(r, o.s)).toEqual({})
    expect(await r.cliente.count({ where: { id } })).toBe(1)
    if (conRecuperacion) continue
    expect(await confirmarBaja(r, o.s, id)).toBe("confirmada")
    expect((await solicitud(r, id)).intencionId).not.toBe(s.intencionId)
    expect(await intentarBaja(r, o.s)).toBe("ejecutada")
    expect(await r.cliente.count({ where: { id } })).toBe(0)
    await sincronizarRegistro(r, o.s)
    expect([await motivos(r, o.s, true), (await verificarM85(r)).ok]).toEqual([[], true])
  }
})

// ------------------------------------------------------------------------------------------------ A

test("A1 · decisión de apertura según la configuración y la base", async () => {
  const sinIniciar = abrir(await copiarBase(plantilla, `a${++numero}`))
  const o = await nueva()
  await sincronizarRegistro(o.db, o.s)
  const ver = async (db: PrismaClient, c: Parameters<typeof decidirApertura>[1]) => { const d = await decidirApertura(db, c); return d.abrir ? "abre" : d.motivos.join() }
  const apagado = { exigido: false } as const
  expect(await ver(sinIniciar, apagado)).toBe("abre") // como está hoy en todos los entornos
  expect(await ver(abrir("postgres"), apagado)).toBe("abre") // una base sin M85
  expect(await ver(o.db, apagado)).toBe("REGISTRO_SIN_CONFIGURAR") // registro iniciado y una variable perdida
  expect(await ver(o.db, exigido(o.s))).toBe("abre")
  expect(await ver(sinIniciar, exigido(o.s))).toBe("RESPALDO_ANTERIOR_AL_REGISTRO")
  expect(await ver(sinIniciar, exigido(new RegistroDePrueba()))).toBe("REGISTRO_NO_INICIADO")
  expect(await ver(o.db, { exigido: true, contexto: null, problema: "REGISTRO_SIN_CONFIGURAR" })).toBe("REGISTRO_SIN_CONFIGURAR")
  await o.db.registroControl.update({ where: { id: 1 }, data: { estado: "RESTAURACION" } })
  for (const c of [apagado, exigido(o.s)]) expect(await ver(o.db, c)).toBe("EN_RECUPERACION") // también con el registro apagado
})

test("A2 · abierto, vuelve a cerrar si la base cambia de servidor, entra en recuperación o aparece un conflicto", async () => {
  const o = await nueva()
  await sincronizarRegistro(o.db, o.s)
  expect(await revisarApertura(o.db, exigido(o.s))).toBe(true)
  expect(servicioCerrado()).toBe(false)
  const atrasada = await copia(o)
  await relleno(o.db)
  await sincronizarRegistro(o.db, o.s)
  // Debajo del mismo proceso aparece un respaldo viejo.
  expect(await revisarApertura(atrasada, exigido(o.s))).toBe(false)
  expect([servicioCerrado(), estadoApertura()!.motivos]).toEqual([true, ["BASE_ATRASADA"]])
  expect(await revisarApertura(o.db, exigido(o.s))).toBe(true) // y reabre cuando se puede comprobar
  // Un reinicio sin nada pendiente cierra un instante, comprueba y abre.
  const reiniciada = await copia(o)
  expect(await revisarApertura(reiniciada, exigido(o.s))).toBe(true)
  await sql(reiniciada, `UPDATE "registro_control" SET "conflictoEn" = now()`)
  expect(await revisarApertura(reiniciada, exigido(o.s))).toBe(false)
  expect(estadoApertura()!.motivos).toEqual(["CONFLICTO"])
  // Con el almacenamiento caído DESPUÉS de abrir, sigue abierto: sólo dejan de funcionar las operaciones que lo necesitan.
  expect(await revisarApertura(o.db, exigido(o.s))).toBe(true)
  o.s.caido = true
  expect(await revisarApertura(o.db, exigido(o.s))).toBe(true)
  o.s.caido = false
  await o.db.registroControl.update({ where: { id: 1 }, data: { estado: "RESTAURACION" } })
  expect(await revisarApertura(o.db, exigido(o.s))).toBe(false)
})

test("A3 · configuración: apagada por defecto; un valor mal escrito o un entorno real, sin almacenamiento, no abren", () => {
  const de = (env: Record<string, string>) => configuracionRegistro(env as unknown as NodeJS.ProcessEnv)
  usarRegistroParaPruebas(null)
  for (const v of ["", "APAGADO", " apagado "]) expect([v, registroExigido(v), de({ REGISTRO_DECISIONES: v }).exigido]).toEqual([v, false, false])
  const cerrado = { exigido: true, contexto: null, problema: "REGISTRO_SIN_CONFIGURAR" }
  for (const v of ["EXIGIDO", "SI", "apagdo"]) expect([v, de({ REGISTRO_DECISIONES: v })]).toEqual([v, cerrado] as never)
  const completa = { REGISTRO_DECISIONES: "EXIGIDO", REGISTRO_SIMULADO_DIR: "x", REGISTRO_LLAVERO_LOCAL: "x" }
  for (const entorno of ["production", "testing"]) expect(de({ ...completa, REGISTRO_DECISIONES_ENTORNO: entorno, DATABASE_URL: "postgresql://a@127.0.0.1/b" })).toEqual(cerrado as never)
  // La carpeta simulada no sirve contra una base que no está en este equipo.
  expect(de({ ...completa, REGISTRO_DECISIONES_ENTORNO: "local", DATABASE_URL: "postgresql://a@base.example.test/b" })).toEqual(cerrado as never)
})

// ------------------------------------------------------------------------------------------------ L

test("L1 · el arranque lee sólo lo nuevo; la verificación completa ve lo viejo, y el latido delata un final perdido", async () => {
  const o = await nueva()
  for (let i = 0; i < 6; i++) await relleno(o.db)
  await sincronizarRegistro(o.db, o.s)
  const leidas: string[] = []
  const leer = o.s.leer.bind(o.s)
  o.s.leer = async (k) => { leidas.push(k); return leer(k) }
  expect(await motivos(o.db, o.s)).toEqual([])
  expect(leidas.filter((k) => k.includes("/decisiones/"))).toEqual([claveDecision("local", 7)])
  const viejo = o.s.con((m) => ponerFirmado(m, claveDecision("local", 3), cuerpoDe(m, claveDecision("local", 3)).replace("prueba", "pruebx")))
  expect([await motivos(o.db, viejo), await motivos(o.db, viejo, true)]).toEqual([[], ["CADENA_ROTA"]])
  // Se pierde el final afuera, y la base restaurada es de antes: sin el latido coincidirían.
  const temprano = await copia(o)
  await relleno(o.db)
  await sellarPendientes(o.db)
  await exportarPendientes(o.db, o.s)
  await emitirLatido(o.db, o.s, new Date(Date.now() + 5 * 60_000))
  const sinFinal = o.s.con((m) => m.delete(claveDecision("local", 8)))
  const luego = new Date(Date.now() + 6 * 60_000)
  const r = await evaluarApertura(temprano, sinFinal, { falla: { momento: luego, silencioMaximoMs: 15 * 60_000 } })
  expect(r).toMatchObject({ abrir: false, motivos: ["REGISTRO_EXTERNO_INCOMPLETO"] })
})

test("L2 · latidos: uno por ranura, fuera de la cadena; otra base en la misma ranura es un conflicto; sin latido hay alerta", async () => {
  const o = await nueva()
  await sincronizarRegistro(o.db, o.s)
  const t = new Date(Date.now() + 60 * 60_000)
  expect([await emitirLatido(o.db, o.s, t), await emitirLatido(o.db, o.s, t)]).toEqual(["emitido", "ya_habia"])
  expect((await o.db.registroDecision.count())).toBe(1) // la cadena no crece con los latidos
  const minuto = 60_000
  const alertas = async (ms: number) => (await saludRegistro(o.db, o.s, new Date(t.getTime() + ms))).alertas
  expect([await alertas(14 * minuto), await alertas(16 * minuto)]).toEqual([[], ["LATIDO_ATRASADO"]])
  o.s.caido = true
  expect(await alertas(0)).toEqual(["REGISTRO_INACCESIBLE"])
  o.s.caido = false
  const otra = await nueva()
  await sincronizarRegistro(otra.db, new RegistroDePrueba())
  await emitirLatido(otra.db, o.s, t)
  expect((await otra.db.registroControl.findUniqueOrThrow({ where: { id: 1 } })).conflictoEn).not.toBeNull()
  // Decisiones confirmadas que no salen.
  await relleno(o.db)
  const salud = await saludRegistro(o.db, o.s, new Date(Date.now() + 16 * minuto))
  expect([salud.sinExportar, salud.alertas.includes("DECISIONES_SIN_EXPORTAR")]).toEqual([1, true])
})

test("L3 · rotación de claves sobre la base real: sin la privada que rige no se exporta nada, y después firma la nueva", async () => {
  const o = await nueva()
  await sincronizarRegistro(o.db, o.s)
  await rotarClave(o.db, o.s, CLAVE_B)
  await relleno(o.db)
  o.s.firmantes = [CLAVE_B]
  expect(await codigo(sincronizarRegistro(o.db, o.s))).toBe("REGISTRO_FIRMA_NO_DISPONIBLE") // la rotación la firma la que sale
  o.s.firmantes = [CLAVE_B, CLAVE_A]
  await sincronizarRegistro(o.db, o.s)
  const quien = (n: number) => JSON.parse(o.s.objetos.get(claveDecision("local", n))!).firma.clave
  expect([quien(1), quien(2), quien(3)]).toEqual([CLAVE_A.id, CLAVE_A.id, CLAVE_B.id])
  o.s.firmantes = [CLAVE_B] // terminada la rotación, la anterior ya no hace falta
  await relleno(o.db)
  await sincronizarRegistro(o.db, o.s)
  expect([await motivos(o.db, o.s), await motivos(o.db, o.s, true)]).toEqual([[], []])
  expect(await codigo(rotarClave(o.db, o.s, CLAVE_B))).toBe("REGISTRO_CLAVE_YA_VIGENTE")
  // Una intención anunciada con la clave anterior y reintentada con la nueva es la misma: no es un conflicto.
  const id = await cuenta(o.db)
  await solicitarBaja(o.db, id)
  const i = await solicitud(o.db, id)
  ponerFirmado(o.s.objetos, claveIntencion("local", i.intencionId), JSON.stringify({ creadaEn: i.intencion.creadaEn.toISOString(), entorno: "local", id: i.intencionId, sujetoId: id, tipo: "cuenta_eliminada", v: 2 }), CLAVE_A)
  expect(await intentarBaja(o.db, o.s)).toBe("ejecutada")
})

// ------------------------------------------------------------------------------------------------ O

test("O1 · el operador recupera una base de punta a punta con el servicio cerrado; sin --ejecutar no cambia nada", async () => {
  const o = await nueva()
  const neg = await negocio(o.db)
  const p = await pedidoInvitado(o.db, neg, { cerradoHaceMs: 86_400_000 })
  const [borrada, incierta, otraIncierta] = [await cuenta(o.db), await cuenta(o.db), await cuenta(o.db)]
  await sincronizarRegistro(o.db, o.s)
  const r = await copia(o)
  const nuevaCuenta = await cuenta(o.db)
  await o.db.$transaction((tx) => vincular(tx, p, nuevaCuenta))
  await conIntencion(o.db, o.s, "cuenta_eliminada", borrada, (tx) => deleteClientAccountInTransaction(tx, borrada))
  await sincronizarRegistro(o.db, o.s)
  for (const c of [incierta, otraIncierta]) { await solicitarBaja(o.db, c); const { exportarIntencion } = await import("@/lib/registro-decisiones/registro"); await exportarIntencion(o.db, o.s, (await solicitud(o.db, c)).intencionId) }

  usarBase(r)
  usarRegistroParaPruebas(exigido(o.s))
  const falla = new Date().toISOString()
  expect(await correr(["estado"])).toMatchObject({ codigo: 0, datos: { apertura: { abre: false } } })
  expect((await correr(["verificar"])).codigo).toBe(1)
  for (const c of [["recuperar"], ["terminar", "--falla", falla], ["anular", "x", "--persona", "ana"]]) expect(await correr(c)).toMatchObject({ codigo: 0, datos: { simulacro: true } })
  expect((await r.registroControl.findUniqueOrThrow({ where: { id: 1 } })).estado).toBe("NORMAL")
  expect((await correr(["anular", "x", "--ejecutar"])).codigo).toBe(2) // sin decir quién decide

  const rec = await correr(["recuperar", "--ejecutar"])
  const pend = (rec.datos as { pendientes: { intenciones: Array<{ id: string; sujetoId: string; cuentaExiste: boolean }>; vinculacionesSinTitular: Array<{ decisionId: string }> } }).pendientes
  expect([pend.intenciones.length, pend.vinculacionesSinTitular.length]).toEqual([2, 1])
  expect(await codigo(correr(["terminar", "--falla", falla, "--ejecutar"]))).toContain("RECUPERACION_RECHAZADA")
  expect(await decidirApertura(r)).toEqual({ abrir: false, motivos: ["EN_RECUPERACION"] })
  const de = (c: string) => pend.intenciones.find((i) => i.sujetoId === c)!.id
  expect(await correr(["confirmar", de(incierta), "--persona", "ana", "--ejecutar"])).toMatchObject({ codigo: 0, datos: { ejecutada: true } })
  expect(await correr(["anular", de(otraIncierta), "--persona", "ana", "--ejecutar"])).toMatchObject({ codigo: 0, datos: { anulada: true } })
  expect((await correr(["revisar", pend.vinculacionesSinTitular[0].decisionId, "--persona", "ana", "--ejecutar"])).codigo).toBe(0)
  expect(await correr(["terminar", "--falla", falla, "--ejecutar"])).toMatchObject({ codigo: 0, datos: { recuperada: true, apertura: { abre: true } } })
  expect(await r.cliente.count({ where: { id: { in: [borrada, incierta] } } })).toBe(0)
  expect(await r.cliente.count({ where: { id: otraIncierta } })).toBe(1)
  expect(await correr(["vigia"])).toMatchObject({ codigo: 0 })
  expect(await correr(["verificar"])).toEqual({ codigo: 0, datos: { integro: true } })
  o.s.caido = true
  expect(await correr(["vigia"])).toEqual({ codigo: 1, datos: { alerta: "REGISTRO_INACCESIBLE" } })
  expect(await correr(["cualquiera"])).toMatchObject({ codigo: 2 })
  usarRegistroParaPruebas({ exigido: false })
  expect(await correr(["recuperar", "--ejecutar"])).toEqual({ codigo: 2, datos: { error: "REGISTRO_APAGADO" } })
})

test("A4 · los comandos que escriben se niegan con la base en recuperación; leer se permite", async () => {
  const o = await nueva()
  const { prismaStockOpsDeps } = await import("@/lib/stock-reservation-ops")
  const deps = prismaStockOpsDeps(o.db, (fn) => o.db.$transaction(fn))
  usarRegistroParaPruebas(exigido(o.s))
  await sincronizarRegistro(o.db, o.s)
  expect(await deps.runSerializable(async () => "escribe")).toBe("escribe")
  await o.db.registroControl.update({ where: { id: 1 }, data: { estado: "RESTAURACION" } })
  let llego = false
  expect(await codigo(deps.runSerializable(async () => { llego = true }))).toBe("SERVICIO_CERRADO")
  expect([llego, typeof (await deps.dbFingerprint())]).toEqual([false, "string"])
  usarRegistroParaPruebas({ exigido: false })
  expect(await codigo(deps.runSerializable(async () => null))).toBe("SERVICIO_CERRADO") // también con el registro apagado
})
