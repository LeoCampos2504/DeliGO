/// <reference types="bun-types" />
// T7-F19-C7 etapa 2: control de apertura, intenciones nunca exportadas (H-C7-18) y herramienta del operador.
//   N · caída del almacenamiento, respuesta ambigua, reinicio, restauración y cancelación posterior al respaldo.
//   A · cuándo abre el proceso, cuándo cierra y qué señales lo cierran estando abierto.
//   L · lectura incremental, completa y latidos.   O · operador: nada se escribe sin --ejecutar y todo sin abrir el servicio.
// Copiar la base cambia el servidor que la identifica (fn_rd_instancia), igual que un reinicio o una restauración.
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { estadoApertura, guardarEstadoApertura, registroExigido, servicioCerrado } from "@/lib/apertura-estado"
import { cancelarBaja, confirmarBaja, intentarBaja, procesarSolicitudesDeBaja, solicitarBaja } from "@/lib/baja-cuenta"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { decidirApertura, invalidarApertura, revisarApertura } from "@/lib/registro-decisiones/apertura"
import { faltasDeDurabilidad } from "@/lib/registro-decisiones/durabilidad"
import { configuracionRegistro, usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { canonico, claveDecision, claveIntencion, claveLatido, ranuraDe } from "@/lib/registro-decisiones/formato"
import { completarInicio } from "@/lib/registro-decisiones/inicio"
import { comprobarIntegridad, levantarBloqueo } from "@/lib/registro-decisiones/integridad"
import { emitirLatido } from "@/lib/registro-decisiones/latidos"
import * as registro from "@/lib/registro-decisiones/registro"
import { exportarPendientes, rotarClave, sellarPendientes } from "@/lib/registro-decisiones/registro"
import { evaluarApertura, importarRegistro, type MotivoCierre } from "@/lib/registro-decisiones/restauracion"
import { trabajarRegistro } from "@/lib/registro-decisiones/trabajador"
import { saludRegistro } from "@/lib/registro-decisiones/estado"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"
import { clienteOperador, correr } from "../../scripts/registro/operador"
import {
  abrir, borrarBasesDePrueba, CLAVE_A, CLAVE_B, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, cuerpoDe, iniciarRegistro, negocio, pedidoInvitado,
  ponerFirmado, RegistroDePrueba, relleno, sincronizarRegistro, sql, urlDe, vincular,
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
  const s = new RegistroDePrueba()
  await completarInicio(db, s)
  return { base, db, s }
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
  expect(leidas.filter((k) => k.includes("/decisiones/"))).toEqual([claveDecision("local", 8)])
  const viejo = o.s.con((m) => ponerFirmado(m, claveDecision("local", 3), cuerpoDe(m, claveDecision("local", 3)).replace("prueba", "pruebx")))
  expect([await motivos(o.db, viejo), await motivos(o.db, viejo, true)]).toEqual([[], ["CADENA_ROTA"]])
  // Se pierde el final afuera, y la base restaurada es de antes: sin el latido coincidirían.
  const temprano = await copia(o)
  const base = Number((await o.db.registroControl.findUniqueOrThrow({ where: { id: 1 } })).ultimaSecuencia)
  await relleno(o.db)
  await sellarPendientes(o.db)
  await exportarPendientes(o.db, o.s)
  await emitirLatido(o.db, o.s, new Date(Date.now() + 5 * 60_000))
  const sinFinal = o.s.con((m) => m.delete(claveDecision("local", base + 1)))
  const luego = new Date(Date.now() + 6 * 60_000)
  const r = await evaluarApertura(temprano, sinFinal, { falla: { momento: luego, silencioMaximoMs: 15 * 60_000 } })
  expect(r).toMatchObject({ abrir: false, motivos: ["REGISTRO_EXTERNO_INCOMPLETO"] })
})

test("L2 · latidos: uno por ranura, fuera de la cadena; otra base en la misma ranura es un conflicto; sin latido hay alerta", async () => {
  const o = await nueva()
  await sincronizarRegistro(o.db, o.s)
  const t = new Date(Date.now() + 60 * 60_000)
  expect([await emitirLatido(o.db, o.s, t), await emitirLatido(o.db, o.s, t)]).toEqual(["emitido", "ya_habia"])
  expect((await o.db.registroDecision.count())).toBe(2) // la cadena no crece con los latidos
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
  expect([quien(2), quien(3), quien(4)]).toEqual([CLAVE_A.id, CLAVE_A.id, CLAVE_B.id])
  o.s.firmantes = [CLAVE_B] // terminada la rotación, la anterior ya no hace falta
  await relleno(o.db)
  await sincronizarRegistro(o.db, o.s)
  expect([await motivos(o.db, o.s), await motivos(o.db, o.s, true)]).toEqual([[], []])
  expect(await codigo(rotarClave(o.db, o.s, CLAVE_B))).toBe("REGISTRO_CLAVE_YA_VIGENTE")
  // Una intención firmada antes de rotar y reintentada después sale con su sobre ORIGINAL: no se vuelve a firmar con la nueva.
  const id = await cuenta(o.db)
  const { id: pedida } = await solicitarBaja(o.db, id)
  const clave = claveIntencion("local", (await solicitud(o.db, id)).intencionId)
  o.s.fallaProxima = "antes_de_guardar"
  expect(await intentarBaja(o.db, o.s, pedida)).toBe("pendiente")
  expect(await o.s.leer(clave)).toBeNull()
  const original = Buffer.from((await o.db.registroSobre.findUniqueOrThrow({ where: { ruta: clave } })).contenido).toString("utf8")
  o.s.firmantes = [CLAVE_B, CLAVE_A]
  await rotarClave(o.db, o.s, CLAVE_A)
  await sincronizarRegistro(o.db, o.s)
  o.s.firmantes = [CLAVE_A]
  await o.db.solicitudBajaCuenta.update({ where: { id: pedida }, data: { proximoIntentoEn: new Date() } })
  expect(await intentarBaja(o.db, o.s, pedida)).toBe("ejecutada")
  expect([await o.s.leer(clave), JSON.parse(original).firma.clave]).toEqual([original, CLAVE_B.id])
  expect(await motivos(o.db, o.s, true)).toEqual([])
})

// ------------------------------------------------------------------------------------------------ O

/** Un operador real: conexión propia identificada, y nadie más conectado a esa base. */
function operador(base: string, otros: PrismaClient[]) {
  const cli = clienteOperador(urlDe(base))
  return { cli, op: async (...a: string[]) => { for (const c of otros) await c.$disconnect(); return correr(a, cli) } }
}
/** Para armar una historia de latidos propia, sin el que dejó el inicio. */
const sinLatidos = (s: RegistroDePrueba) => { for (const k of [...s.objetos.keys()]) if (k.includes("/latidos/")) s.objetos.delete(k) }
const HACE = (min: number) => new Date(Date.now() - min * 60_000)

test("O1 · el operador recupera una base de punta a punta con el servicio cerrado; sin --ejecutar no cambia nada", async () => {
  const base = await copiarBase(plantilla, `a${++numero}`)
  const o = { base, db: abrir(base), s: new RegistroDePrueba() }
  // Todo pasó hace un rato: el último latido es de 10 minutos atrás y la falla, de 9.
  const exportar = async () => { await registro.sincronizarRegistro(o.db, o.s); await emitirLatido(o.db, o.s, HACE(10)) }
  await registro.iniciarRegistro(o.db, o.s)
  await registro.sincronizarRegistro(o.db, o.s)
  await o.db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } })
  const neg = await negocio(o.db)
  const p = await pedidoInvitado(o.db, neg, { cerradoHaceMs: 86_400_000 })
  const [borrada, incierta, otraIncierta] = [await cuenta(o.db), await cuenta(o.db), await cuenta(o.db)]
  await registro.sincronizarRegistro(o.db, o.s)
  await o.db.$disconnect()
  const respaldo = await copiarBase(base, `c${++numero}`)
  const nuevaCuenta = await cuenta(o.db)
  await conIntencion(o.db, o.s, "vinculacion", p.id, (tx) => vincular(tx, p, nuevaCuenta))
  await conIntencion(o.db, o.s, "cuenta_eliminada", borrada, (tx) => deleteClientAccountInTransaction(tx, borrada))
  for (const c of [incierta, otraIncierta]) { await solicitarBaja(o.db, c); await registro.exportarIntencion(o.db, o.s, (await solicitud(o.db, c)).intencionId) }
  await exportar()

  const r = abrir(respaldo)
  const { cli, op } = operador(respaldo, [r])
  usarRegistroParaPruebas(exigido(o.s))
  const AISLADO = ["--falla", HACE(9).toISOString(), "--servidor-anterior-detenido"]
  expect(await op("estado")).toMatchObject({ codigo: 0, datos: { apertura: { abre: false } } })
  expect((await op("verificar")).codigo).toBe(1)
  expect(await op("recuperar", ...AISLADO)).toMatchObject({ codigo: 0, datos: { simulacro: true, faltaParaEjecutar: [] } })
  expect((await r.registroControl.findUniqueOrThrow({ where: { id: 1 } })).estado).toBe("NORMAL")
  expect(await op("terminar", ...AISLADO, "--ejecutar")).toMatchObject({ codigo: 2, datos: { error: "LA_BASE_NO_ESTA_EN_RECUPERACION" } })
  expect(await op("anular", "x", "--persona", "ana", "--ejecutar")).toMatchObject({ codigo: 2, datos: { error: "DECLARAR_SIN_RESTAURACION_O_RECUPERAR" } })
  expect((await op("anular", "x", "--sin-restauracion", "--ejecutar")).codigo).toBe(2) // sin decir quién decide

  const rec = await op("recuperar", ...AISLADO, "--ejecutar")
  const pend = (rec.datos as { pendientes: { intenciones: Array<{ id: string; sujetoId: string; cuentaExiste: boolean }>; vinculacionesSinTitular: Array<{ decisionId: string }> } }).pendientes
  expect([pend.intenciones.length, pend.vinculacionesSinTitular.length]).toEqual([2, 1])
  expect(await codigo(op("terminar", ...AISLADO, "--ejecutar"))).toContain("RECUPERACION_RECHAZADA")
  expect(await decidirApertura(r)).toEqual({ abrir: false, motivos: ["EN_RECUPERACION"] })
  const de = (c: string) => pend.intenciones.find((i) => i.sujetoId === c)!.id
  expect(await op("confirmar", de(incierta), "--persona", "ana", ...AISLADO, "--ejecutar")).toMatchObject({ codigo: 0, datos: { ejecutada: true } })
  expect(await op("anular", de(otraIncierta), "--persona", "ana", ...AISLADO, "--ejecutar")).toMatchObject({ codigo: 0, datos: { anulada: true } })
  expect((await op("revisar", pend.vinculacionesSinTitular[0].decisionId, "--persona", "ana", ...AISLADO, "--ejecutar")).codigo).toBe(0)
  expect(await op("terminar", ...AISLADO, "--ejecutar")).toMatchObject({ codigo: 0, datos: { recuperada: true, apertura: { abre: true } } })
  expect(await r.cliente.count({ where: { id: { in: [borrada, incierta] } } })).toBe(0)
  expect(await r.cliente.count({ where: { id: otraIncierta } })).toBe(1)
  expect(await op("verificar")).toEqual({ codigo: 0, datos: { integro: true } })
  expect(await op("vigia")).toMatchObject({ codigo: 0 })
  o.s.caido = true
  expect(await op("vigia")).toEqual({ codigo: 1, datos: { alerta: "REGISTRO_INACCESIBLE" } })
  expect(await op("cualquiera")).toMatchObject({ codigo: 2 })
  usarRegistroParaPruebas({ exigido: false })
  expect(await op("recuperar", ...AISLADO, "--ejecutar")).toEqual({ codigo: 2, datos: { error: "REGISTRO_APAGADO" } })
  await cli.$disconnect()
})

test("O2 · recuperar exige aislamiento: cada condición que falta lo frena, antes de escribir nada", async () => {
  const base = await copiarBase(plantilla, `a${++numero}`)
  const db = abrir(base)
  const s = new RegistroDePrueba()
  await registro.iniciarRegistro(db, s)
  await registro.sincronizarRegistro(db, s)
  usarRegistroParaPruebas(exigido(s))
  const { cli, op } = operador(base, [db])
  const faltas = async (p: { minutosLatido?: number; falla?: Date; declarado?: boolean; conectados?: PrismaClient; con?: PrismaClient }) => {
    await db.$disconnect()
    for (const k of [...s.objetos.keys()]) if (k.includes("/latidos/")) s.objetos.delete(k)
    if (p.minutosLatido !== undefined) { await emitirLatido(db, s, HACE(p.minutosLatido)); await db.$disconnect() }
    if (p.conectados) await p.conectados.$queryRaw`SELECT 1`
    const args = ["recuperar", "--falla", (p.falla ?? HACE(9)).toISOString(), ...(p.declarado === false ? [] : ["--servidor-anterior-detenido"])]
    const simulacro = (await correr(args, p.con ?? cli)).datos as { faltaParaEjecutar: string[] }
    const real = await correr([...args, "--ejecutar"], p.con ?? cli).then(() => "ejecutó", (e: unknown) => (e as { faltas?: string[] }).faltas ?? String(e))
    const estado = (await cli.registroControl.findUniqueOrThrow({ where: { id: 1 } })).estado
    await p.conectados?.$disconnect()
    return { simulacro: simulacro.faltaParaEjecutar, real, estado }
  }
  const frena = (...f: string[]) => ({ simulacro: f, real: f, estado: "NORMAL" })
  const servidor = abrir(base) // el servidor nuevo, un proceso programado o una consola: da igual
  expect(await faltas({ minutosLatido: 10, conectados: servidor })).toEqual(frena("OTRAS_CONEXIONES"))
  expect(await faltas({ minutosLatido: 10, declarado: false })).toEqual(frena("SIN_DECLARAR"))
  expect(await faltas({ minutosLatido: 3, falla: HACE(9) })).toEqual(frena("SERVIDOR_ANTERIOR_ACTIVO"))
  expect(await faltas({ minutosLatido: 3, falla: HACE(2) })).toEqual(frena("SILENCIO_INSUFICIENTE"))
  expect(await faltas({ minutosLatido: 10, falla: new Date(Date.now() + 60_000) })).toEqual(frena("FALLA_EN_EL_FUTURO"))
  const anonima = abrir(base)
  expect((await faltas({ minutosLatido: 10, con: anonima })).real).toContain("SIN_IDENTIFICAR")
  await anonima.$disconnect()
  s.caido = true
  expect(await codigo(op("recuperar", "--falla", HACE(9).toISOString(), "--servidor-anterior-detenido", "--ejecutar"))).toContain("REGISTRO_INACCESIBLE")
  s.caido = false
  // Alguien se conecta mientras corre: queda en recuperación, que no abre, y no sigue.
  const listar = s.listar.bind(s)
  s.listar = async (p, d) => { if (p.includes("/intenciones/")) await servidor.$queryRaw`SELECT 1`; return listar(p, d) }
  await emitirLatido(db, s, HACE(10))
  expect(await codigo(op("recuperar", "--falla", HACE(9).toISOString(), "--servidor-anterior-detenido", "--ejecutar"))).toContain("OTRAS_CONEXIONES")
  s.listar = listar
  await servidor.$disconnect()
  expect((await cli.registroControl.findUniqueOrThrow({ where: { id: 1 } })).estado).toBe("RESTAURACION")
  // Dos operadores a la vez.
  const otro = clienteOperador(urlDe(base))
  await cli.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7185, 2)`
    usarRegistroParaPruebas(exigido(s))
    const { conCandadoDeOperador } = await import("@/lib/registro-decisiones/aislamiento")
    expect(await codigo(conCandadoDeOperador(otro, async () => 1))).toContain("REGISTRO_OTRO_OPERADOR")
  })
  await otro.$disconnect()
  await cli.$disconnect()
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

// ------------------------------------------------------------------------------------------------ correcciones de la revisión de 922f3959

test("A5 · abierto con el registro apagado, alguien lo inicia en la misma base: la vigilancia lo nota y cierra", async () => {
  const base = await copiarBase(plantilla, `a${++numero}`)
  const db = abrir(base)
  const s = new RegistroDePrueba()
  const apagado = { exigido: false } as const
  expect([await revisarApertura(db, apagado), await revisarApertura(db, apagado), servicioCerrado()]).toEqual([true, true, false])
  await completarInicio(db, s) // el operador, desde otro equipo
  expect([await revisarApertura(db, apagado), servicioCerrado(), estadoApertura()!.motivos]).toEqual([false, true, ["REGISTRO_SIN_CONFIGURAR"]])
  expect(await revisarApertura(db, exigido(s))).toBe(true) // configurado, abre
  // Y exigido, si alguien deja de exigir el anuncio, también cierra.
  await db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: false } })
  expect([await revisarApertura(db, exigido(s)), estadoApertura()!.motivos]).toEqual([false, ["REGISTRO_INICIO_INCOMPLETO"]])
})

test("A6 · sin PostgreSQL la autorización no se conserva; sin almacenamiento, sí; y una vigilancia trabada vence sola", async () => {
  const o = await nueva()
  const ver = () => [servicioCerrado(), ...(estadoApertura()?.motivos ?? [])]
  expect(await revisarApertura(o.db, exigido(o.s))).toBe(true)
  const sinBase = new Proxy({}, { get: () => () => Promise.reject(new Error("ECONNREFUSED")) }) as PrismaClient
  const colgada = new Proxy({}, { get: () => () => new Promise(() => {}) }) as PrismaClient
  for (const caida of [sinBase, colgada]) {
    expect(await revisarApertura(caida, exigido(o.s))).toBe(false)
    expect(ver()).toEqual([true, "BASE_INACCESIBLE"])
    // Vuelve la MISMA base, sin interrupciones: abre aunque el almacenamiento esté caído, porque nada pudo cambiar.
    o.s.caido = true
    expect([await revisarApertura(o.db, exigido(o.s)), ...ver()]).toEqual([true, false])
    o.s.caido = false
  }
  // Un corte de un instante no cierra nada.
  let fallas = 1
  const parpadeo = new Proxy(o.db, { get: (t, p) => (p === "$queryRaw" && fallas-- > 0 ? () => Promise.reject(new Error("corte")) : Reflect.get(t, p)) }) as PrismaClient
  expect(await revisarApertura(parpadeo, exigido(o.s))).toBe(true)
  // Vuelve OTRA (un reinicio o un respaldo): hay que verificar todo, y sin almacenamiento no se puede.
  await revisarApertura(sinBase, exigido(o.s))
  const otra = await copia(o)
  o.s.caido = true
  expect([await revisarApertura(otra, exigido(o.s)), ...ver()]).toEqual([false, true, "REGISTRO_INACCESIBLE"])
  o.s.caido = false
  expect(await revisarApertura(otra, exigido(o.s))).toBe(true)
  // Con el registro apagado todo sigue como antes: la base caída no cambia el estado.
  delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("deligo.apertura.instancia")]
  expect([await revisarApertura(sinBase, { exigido: false }), servicioCerrado()]).toEqual([true, false])
  guardarEstadoApertura(true, [], 20)
  expect(servicioCerrado()).toBe(false)
  await new Promise((r) => setTimeout(r, 40))
  expect(servicioCerrado()).toBe(true)
})

test("A7 · inicio cortado en cada paso: no abre hasta terminar, y repetirlo continúa sin duplicar nada", async () => {
  const pasos: Array<[string, (db: PrismaClient, s: RegistroDePrueba) => Promise<unknown>]> = [
    ["antes de tocar la base: sin almacenamiento", async (db, s) => { s.caido = true; expect(await codigo(completarInicio(db, s))).toBe("REGISTRO_INACCESIBLE"); expect((await registro.controlRegistro(db)).iniciadoEn).toBeNull() }],
    ["después de iniciar la base", (db, s) => registro.iniciarRegistro(db, s)],
    ["al exportar la primera, antes de guardarla", async (db, s) => { s.fallaProxima = "antes_de_guardar"; expect(await codigo(completarInicio(db, s))).toBe("REGISTRO_INACCESIBLE") }],
    ["al exportar la primera, con la respuesta perdida", async (db, s) => { s.fallaProxima = "despues_de_guardar"; expect(await codigo(completarInicio(db, s))).toBe("REGISTRO_INACCESIBLE") }],
    ["exportada, sin exigir todavía", async (db, s) => { await registro.iniciarRegistro(db, s); await registro.sincronizarRegistro(db, s) }],
    ["exigiendo, sin exportar ese cambio", async (db, s) => { await registro.iniciarRegistro(db, s); await registro.sincronizarRegistro(db, s); await db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } }) }],
  ]
  for (const [nombre, cortar] of pasos) {
    const db = abrir(await copiarBase(plantilla, `a${++numero}`))
    const s = new RegistroDePrueba()
    await cortar(db, s)
    s.caido = false
    const d = await decidirApertura(db, exigido(s))
    const terminado = nombre.startsWith("exigiendo") // ya está afuera la primera y la base exige: lo que falta exportar es normal
    expect([nombre, d.abrir ? "abre" : d.motivos]).toEqual([nombre, terminado ? "abre" : [nombre.startsWith("antes") ? "REGISTRO_NO_INICIADO" : "REGISTRO_INICIO_INCOMPLETO"]])
    if (!terminado) expect([nombre, await revisarApertura(db, exigido(s)), servicioCerrado()]).toEqual([nombre, false, true])
    expect([nombre, await completarInicio(db, s)]).toEqual([nombre, { reanudado: !nombre.startsWith("antes") }])
    expect([nombre, await completarInicio(db, s)]).toEqual([nombre, { reanudado: true }]) // y otra vez, sin efecto
    expect(await db.registroDecision.findMany({ orderBy: { id: "asc" }, select: { tipo: true } })).toEqual([{ tipo: "inicio_registro" }, { tipo: "control" }])
    expect([nombre, await revisarApertura(db, exigido(s)), (await verificarM85(db)).ok]).toEqual([nombre, true, true])
  }
  // Un respaldo anterior al registro no puede empezar otro encima, y dos operadores a la vez terminan en uno solo.
  const vieja = abrir(await copiarBase(plantilla, `a${++numero}`))
  const o = await nueva()
  expect(await codigo(completarInicio(vieja, o.s))).toBe("REGISTRO_EXTERNO_NO_VACIO")
  expect((await registro.controlRegistro(vieja)).iniciadoEn).toBeNull()
  const doble = new RegistroDePrueba()
  await Promise.allSettled([completarInicio(vieja, doble), completarInicio(vieja, doble)])
  await completarInicio(vieja, doble)
  expect(await vieja.registroDecision.count({ where: { tipo: "inicio_registro" } })).toBe(1)
  const sinClave = new RegistroDePrueba()
  sinClave.llavero = []
  expect(await codigo(completarInicio(abrir(await copiarBase(plantilla, `a${++numero}`)), sinClave))).toBe("REGISTRO_FIRMA_NO_DISPONIBLE")
})

test("A8 · invalidar la apertura mientras una vigilancia está en curso: esa vigilancia no la vuelve a abrir, se corte donde se corte", async () => {
  const o = await nueva()
  const cerrado = { abierto: false, motivos: ["EFECTO_AUSENTE"] }
  /** La base responde, pero la respuesta de la n-ésima consulta llega recién cuando se suelta. */
  const demorada = (n: number) => {
    let veces = 0
    let soltar!: () => void
    let avisar!: () => void
    const espera = new Promise<void>((r) => { soltar = r })
    const llego = new Promise<string>((r) => { avisar = () => r("llegó") })
    const tapar = (t: object): object => new Proxy(t, { get: (x, p) => {
      const v = Reflect.get(x, p) as unknown
      if (typeof v !== "function") return v !== null && typeof v === "object" && typeof p === "string" && /^(registro|intencion)/.test(p) ? tapar(v) : v
      return (...a: unknown[]) => {
        const r = (v as (...y: unknown[]) => unknown).apply(x, a)
        if (typeof (r as Promise<unknown> | null)?.then !== "function") return r
        const toca = ++veces === n
        return (r as Promise<unknown>).then(async (y) => { if (toca) { avisar(); await espera } return y })
      }
    } })
    return { db: tapar(o.db) as PrismaClient, soltar, llego }
  }
  // Cuántas consultas hace cada camino: abierta y sin cambios (sólo la señal), y con todo por verificar.
  for (const yaVerificada of [true, false]) {
    let cortes = 0
    for (let n = 1; n < 80; n++) {
      delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("deligo.apertura.instancia")]
      if (yaVerificada) expect(await revisarApertura(o.db, exigido(o.s))).toBe(true)
      const d = demorada(n)
      const vuelta = revisarApertura(d.db, exigido(o.s))
      if ((await Promise.race([d.llego, vuelta.then(() => "terminó")])) === "terminó") break // no hay tantas
      invalidarApertura(["EFECTO_AUSENTE"])
      d.soltar()
      expect([yaVerificada, n, await vuelta, estadoApertura()]).toMatchObject([yaVerificada, n, false, cerrado])
      cortes++
    }
    expect(cortes).toBeGreaterThan(yaVerificada ? 0 : 5)
  }
  // La siguiente sí: vuelve a comprobar todo desde el principio.
  expect([await revisarApertura(o.db, exigido(o.s)), estadoApertura()?.abierto]).toEqual([true, true])
})

test("A9 · preflight: con una base que puede perder lo confirmado, el registro no se inicia ni se reanuda; si pasa después, avisa", async () => {
  const base = await copiarBase(plantilla, `a${++numero}`)
  const db = abrir(base)
  const s = new RegistroDePrueba()
  expect(await faltasDeDurabilidad(db)).toEqual([])
  usarRegistroParaPruebas({ exigido: false })
  expect(await correr(["preflight"], db)).toEqual({ codigo: 0, datos: { apta: true, faltas: [], registroIniciado: false } }) // sirve con el registro apagado
  await sql(db, `CREATE ROLE "${base}"`)
  const conAjuste = async (orden: string, deshacer: string, fn: (c: PrismaClient) => Promise<void>) => {
    await sql(db, orden)
    const c = abrir(base) // el ajuste rige para las conexiones nuevas
    try { await fn(c) } finally { await c.$disconnect(); await sql(db, deshacer) }
  }
  for (const [orden, deshacer, falta] of [
    [`ALTER DATABASE "${base}" SET synchronous_commit = off`, `ALTER DATABASE "${base}" RESET synchronous_commit`, "SYNCHRONOUS_COMMIT"],
    // Fijado para un usuario que no es quien pregunta: el servidor puede entrar con ése.
    [`ALTER ROLE "${base}" IN DATABASE "${base}" SET synchronous_commit = off`, `ALTER ROLE "${base}" IN DATABASE "${base}" RESET synchronous_commit`, "SYNCHRONOUS_COMMIT"],
    [`ALTER TABLE "registro_copias" SET UNLOGGED`, `ALTER TABLE "registro_copias" SET LOGGED`, "TABLAS_SIN_WAL"],
  ]) await conAjuste(orden, deshacer, async (c) => {
    expect(await correr(["preflight"], c)).toMatchObject({ codigo: 1, datos: { apta: false, faltas: [falta] } })
    expect(await codigo(completarInicio(c, s))).toContain(`REGISTRO_BASE_SIN_DURABILIDAD: ${falta}`)
    expect([(await registro.controlRegistro(c)).iniciadoEn, s.objetos.size]).toEqual([null, 0]) // no tocó nada
  })
  await completarInicio(db, s)
  expect((await saludRegistro(db, s)).alertas).toEqual([])
  await conAjuste(`ALTER DATABASE "${base}" SET synchronous_commit = off`, `ALTER DATABASE "${base}" RESET synchronous_commit`, async (c) => {
    expect((await saludRegistro(c, s)).alertas).toEqual(["BASE_SIN_DURABILIDAD"])
    expect(await codigo(completarInicio(c, s))).toContain("REGISTRO_BASE_SIN_DURABILIDAD")
  })
  usarRegistroParaPruebas(null)
})

test("L4 · cada latido: firmado por quien regía, en su ranura y sin retroceder; si no, no abre", async () => {
  const o = await nueva()
  sinLatidos(o.s)
  await relleno(o.db)
  await registro.sincronizarRegistro(o.db, o.s)
  await emitirLatido(o.db, o.s, HACE(20))
  await rotarClave(o.db, o.s, CLAVE_B)
  o.s.firmantes = [CLAVE_A, CLAVE_B]
  await registro.sincronizarRegistro(o.db, o.s)
  await emitirLatido(o.db, o.s, HACE(10)) // lo firma B: rige desde la secuencia siguiente a la rotación
  expect([await motivos(o.db, o.s), await motivos(o.db, o.s, true)]).toEqual([[], []])
  const clave = (min: number) => claveLatido("local", ranuraDe(HACE(min)))
  const [viejo, nuevo] = [clave(20), clave(10)]
  const quien = (k: string) => JSON.parse(o.s.objetos.get(k)!).firma.clave
  expect([quien(viejo), quien(nuevo)]).toEqual([CLAVE_A.id, CLAVE_B.id])
  const con = async (cambio: (m: Map<string, string>) => void, llavero = o.s.llavero) => { const x = o.s.con(cambio); x.llavero = llavero; const [a, b] = [await motivos(o.db, x), await motivos(o.db, x, true)]; expect(a).toEqual(b); return a.join() }
  const refirmar = (k: string, cambio: object, f = quien(k) === CLAVE_A.id ? CLAVE_A : CLAVE_B) => (m: Map<string, string>) => ponerFirmado(m, k, canonico({ ...JSON.parse(cuerpoDe(m, k)), ...cambio }), f)
  expect(await con(refirmar(nuevo, {}, CLAVE_A))).toBe("CLAVE_FUERA_DE_TURNO") // la anterior a la rotación, después de ella
  expect(await con(refirmar(viejo, {}, CLAVE_B))).toBe("CLAVE_FUERA_DE_TURNO") // conocida, pero todavía no regía
  const cuerpoNuevo = JSON.parse(cuerpoDe(o.s.objetos, nuevo)) as { secuencia: number; hash: string; ranura: string }
  const revocada = o.s.llavero.map((k) => (k.id === CLAVE_B.id ? { ...k, revocadaDesde: cuerpoNuevo.secuencia } : k))
  expect(await con(() => {}, revocada)).toBe("CLAVE_REVOCADA")
  expect(await con(refirmar(nuevo, { emitidoEn: HACE(16).toISOString() }))).toBe("LATIDO_FUERA_DE_RANURA")
  expect(await con((m) => m.set(clave(5), m.get(nuevo)!))).toBe("FIRMA_INVALIDA") // copiado a otra ranura
  const primero = JSON.parse(cuerpoDe(o.s.objetos, viejo)) as object
  expect(await con(refirmar(nuevo, { ...primero, ranura: cuerpoNuevo.ranura, emitidoEn: `${cuerpoNuevo.ranura}:01.000Z`, secuencia: 1, hash: JSON.parse(cuerpoDe(o.s.objetos, claveDecision("local", 2))).hashAnterior }, CLAVE_A))).toBe("LATIDO_RETROCEDE")
  expect(await con(refirmar(viejo, { intenciones: 3 }))).toBe("LATIDO_RETROCEDE") // antes contaba más intenciones que después
  expect(await con(refirmar(nuevo, { hash: "f".repeat(64) }))).toBe("REGISTRO_DIVERGENTE")
  expect(await con(refirmar(nuevo, { secuencia: 99, hash: "f".repeat(64) }))).toBe("REGISTRO_EXTERNO_INCOMPLETO")
})

test("L5 · lo que un latido vio y ya no está: decisiones del final e intenciones, también desde un respaldo que no las conocía", async () => {
  const o = await nueva()
  const [a, b] = [await cuenta(o.db), await cuenta(o.db)]
  sinLatidos(o.s)
  await emitirLatido(o.db, o.s, HACE(20))
  const respaldo = await copia(o)
  await conIntencion(o.db, o.s, "cuenta_eliminada", a, (tx) => deleteClientAccountInTransaction(tx, a))
  await solicitarBaja(o.db, b)
  const abierta = (await solicitud(o.db, b)).intencionId
  await registro.exportarIntencion(o.db, o.s, abierta)
  await registro.sincronizarRegistro(o.db, o.s)
  await emitirLatido(o.db, o.s, HACE(10))
  const final = Number((await registro.controlRegistro(o.db)).ultimaSecuencia)
  const desde = async (s: RegistroDePrueba) => (await motivos(respaldo, s, true)).join()
  expect(await desde(o.s)).toBe("BASE_ATRASADA,INTENCIONES_ABIERTAS") // sano: sólo hay que recuperar
  expect(await desde(o.s.con((m) => m.delete(claveDecision("local", final))))).toContain("REGISTRO_EXTERNO_INCOMPLETO")
  // La abierta es la peligrosa: ninguna decisión la nombra. Sólo el latido sabe que existió.
  const sinAbierta = o.s.con((m) => m.delete(claveIntencion("local", abierta)))
  expect(await desde(sinAbierta)).toBe("INTENCION_PERDIDA,BASE_ATRASADA,INTENCIONES_ABIERTAS")
  expect((await importarRegistro(respaldo, sinAbierta).then(() => null, (e: { motivos: string[] }) => e.motivos))).toEqual(["INTENCION_PERDIDA"])
  expect((await registro.controlRegistro(respaldo)).estado).toBe("NORMAL")
  expect(await motivos(o.db, sinAbierta)).toEqual(["REGISTRO_EXTERNO_INCOMPLETO"]) // la base que la exportó la extraña por su cuenta
})

test("I1 · sin conexión no es alteración: no se bloquea nada. Alteración confirmada: se guarda, suspende lo irreversible y la levanta una persona", async () => {
  const o = await nueva()
  usarBase(o.db)
  usarRegistroParaPruebas(exigido(o.s))
  const id = await cuenta(o.db)
  const control = () => registro.controlRegistro(o.db)
  await sincronizarRegistro(o.db, o.s)
  o.s.caido = true
  expect(await comprobarIntegridad(o.db, o.s, { completa: true })).toEqual({ estado: "sin_comprobar", motivos: ["REGISTRO_INACCESIBLE"] })
  o.s.caido = false
  const llavero = o.s.llavero
  o.s.llavero = [] // una versión que no conoce la clave: problema propio, no una alteración
  expect((await comprobarIntegridad(o.db, o.s)).estado).toBe("sin_comprobar")
  o.s.llavero = llavero
  expect((await control()).alteracionEn).toBeNull()

  // Una diferencia pasajera (otro proceso escribiendo) no alcanza: la segunda lectura la descarta.
  const ultima = claveDecision("local", Number((await control()).ultimaSecuencia))
  const sano = o.s.objetos.get(ultima)!
  o.s.objetos.delete(ultima)
  setTimeout(() => o.s.objetos.set(ultima, sano), 500)
  expect(await comprobarIntegridad(o.db, o.s)).toEqual({ estado: "integro" })
  expect((await control()).alteracionEn).toBeNull()

  expect(await revisarApertura(o.db, exigido(o.s))).toBe(true)
  const { id: pedida } = await solicitarBaja(o.db, id)
  o.s.objetos.delete(ultima)
  // La baja mira la integridad ANTES de ejecutar: la descubre ella misma.
  expect([await intentarBaja(o.db, o.s, pedida), await o.db.cliente.count({ where: { id } })]).toEqual(["pendiente", 1])
  const c = await control()
  expect([c.alteracionEn !== null, c.alteracionMotivos]).toEqual([true, "REGISTRO_EXTERNO_INCOMPLETO"])
  // Suspendido para todos: reintentos, anuncios, exportaciones, latidos y hasta un SQL directo.
  expect([await intentarBaja(o.db, o.s, pedida), await procesarSolicitudesDeBaja(o.db, o.s)]).toEqual(["pendiente", {}])
  expect((await solicitud(o.db, id)).intentos).toBe(1) // la espera no gasta intentos
  expect(await codigo(registro.anunciarDecision(o.db, o.s, "vinculacion", "p"))).toBe("REGISTRO_BLOQUEADO")
  const latidos = async () => (await o.s.listar("registro/v3/local/latidos/")).length
  const antes = [o.s.objetos.size, await latidos()]
  await trabajarRegistro(o.s, new Date(Date.now() + 10 * 60_000))
  expect([o.s.objetos.size, await latidos()]).toEqual(antes) // no escribe encima de lo alterado; el vigía externo lo notará
  expect(await codigo(sql(o.db, `DELETE FROM "clientes" WHERE "id" = $1`, id))).toBe("DELIGO_RD_REGISTRO_BLOQUEADO")
  expect((await saludRegistro(o.db, o.s)).alertas).toContain("REGISTRO_ALTERADO")
  // El servicio que ya estaba abierto sigue: la base está sana. Un arranque nuevo no abre hasta que alguien lo resuelva.
  expect(await revisarApertura(o.db, exigido(o.s))).toBe(true)
  expect(await decidirApertura(o.db, exigido(o.s))).toEqual({ abrir: false, motivos: ["REGISTRO_BLOQUEADO"] })

  // Que el objeto vuelva solo no levanta nada; tampoco el código, ni una persona mientras no cierre.
  expect((await levantarBloqueo(o.db, o.s, "ana")).estado).toBe("alterado")
  o.s.objetos.set(ultima, sano)
  await trabajarRegistro(o.s)
  expect((await control()).alteracionEn).not.toBeNull()
  expect(await codigo(o.db.registroControl.update({ where: { id: 1 }, data: { alteracionEn: null, alteracionMotivos: null } }))).toBe("DELIGO_RD_ALTERACION_SIN_RESOLVER")
  const base = (await o.db.$queryRaw<Array<{ b: string }>>`SELECT current_database() AS b`)[0].b
  const cli = clienteOperador(urlDe(base))
  expect(await correr(["levantar-bloqueo", "--ejecutar"], cli)).toMatchObject({ codigo: 2 })
  expect(await correr(["levantar-bloqueo", "--persona", "ana", "--ejecutar"], cli)).toMatchObject({ codigo: 0, datos: { levantado: true, apertura: { abre: true } } })
  await cli.$disconnect()
  expect(await o.db.registroDecision.findMany({ where: { datos: { path: ["campo"], equals: "alteracion" } }, orderBy: { id: "asc" }, select: { datos: true } })).toEqual([true, false].map((valor) => ({ datos: { campo: "alteracion", valor } })))
  expect([...o.s.objetos.values()].join()).not.toContain("ana\"")
  expect(await intentarBaja(o.db, o.s, pedida)).toBe("ejecutada")
})
