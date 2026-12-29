/// <reference types="bun-types" />
// T7-F19-C7 — Formato del registro externo: cuerpo canónico, claves, cadena e intenciones (puro). Y contrato estático de la
// etapa 1: nada de la aplicación usa todavía este módulo ni existe un almacenamiento real.
import { expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "fs"
import { join } from "path"
import { AlmacenRegistroSimulado, RegistroBloqueadoError, RegistroInaccesibleError } from "./almacen"
import {
  canonico, claveDecision, claveIntencion, HASH_INICIAL, hashCuerpo, conciliarIntenciones, type DecisionExterna, verificarCadena,
  type CuerpoDecision, type ObjetoRegistro, type TipoDecision,
} from "./formato"

function cadena(tipos: TipoDecision[]): ObjetoRegistro[] {
  let hashAnterior = HASH_INICIAL
  return tipos.map((tipo, i) => {
    const c: CuerpoDecision = { v: 1, entorno: "testing", secuencia: i + 1, decisionId: `d${i + 1}`, tipo, sujetoId: `s${i + 1}`, datos: tipo === "fase_b" ? { enmascararNegocio: false } : { b: 1, a: [2, null] },
      decididaEn: "2026-12-29T00:00:00.000Z", intencionId: i === 2 ? "i3" : tipo === "fase_b" ? "i4" : null, hashAnterior }
    const cuerpo = canonico(c)
    hashAnterior = hashCuerpo(cuerpo)
    return { clave: claveDecision("testing", i + 1), cuerpo }
  })
}
const cinco = () => cadena(["inicio_registro", "latido", "cuenta_eliminada", "fase_b", "latido"])
const editar = (o: ObjetoRegistro, f: (c: CuerpoDecision) => void) => { const c = JSON.parse(o.cuerpo); f(c); return { ...o, cuerpo: canonico(c) } }

test("el cuerpo canónico no depende del orden de las claves y rechaza valores indefinidos", () => {
  expect(canonico({ b: { d: 1, c: "ñ" }, a: [3, { z: null, y: true }] })).toBe('{"a":[3,{"y":true,"z":null}],"b":{"c":"ñ","d":1}}')
  expect(canonico({ a: 1, b: 2 })).toBe(canonico({ b: 2, a: 1 }))
  expect(() => canonico({ a: undefined })).toThrow("REGISTRO_VALOR_INDEFINIDO")
})

test("las claves ordenan igual que la secuencia y separan los entornos", () => {
  expect(claveDecision("testing", 10) > claveDecision("testing", 9)).toBe(true)
  expect(claveDecision("production", 1)).toBe("registro/v1/production/decisiones/000000000001.json")
  expect(() => claveDecision("testing", 0)).toThrow("REGISTRO_SECUENCIA_INVALIDA")
})

test("una cadena completa se acepta en cualquier orden de listado", () => {
  const r = verificarCadena("testing", cinco().reverse())
  expect(r.ok && r.decisiones.map((d) => d.secuencia)).toEqual([1, 2, 3, 4, 5])
  expect(verificarCadena("testing", [])).toEqual({ ok: true, decisiones: [] })
})

test("faltantes, alteraciones, repeticiones y objetos ajenos se rechazan sin devolver decisiones", () => {
  const problema = (o: ObjetoRegistro[]) => { const r = verificarCadena("testing", o); return r.ok ? "ok" : r.problema }
  expect(problema(cinco().filter((_, i) => i !== 2))).toBe("SECUENCIA_INCOMPLETA")
  expect(problema(cinco().slice(1))).toBe("SECUENCIA_INCOMPLETA")
  expect(problema(cadena(["latido", "latido"]))).toBe("SECUENCIA_INCOMPLETA") // sin inicio
  // Una fase B que no dice con qué política se ejecutó no se puede reproducir.
  expect(problema(cinco().with(3, editar(cinco()[3], (x) => { x.datos = {} })))).toBe("OBJETO_INVALIDO")
  const c = cinco()
  expect(problema(c.with(1, editar(c[1], (x) => { x.sujetoId = "otro" })))).toBe("CADENA_ROTA")
  expect(problema(c.with(2, { ...c[2], cuerpo: c[2].cuerpo + " " }))).toBe("OBJETO_INVALIDO")
  expect(problema(c.with(2, { ...c[2], cuerpo: "{" }))).toBe("OBJETO_INVALIDO")
  expect(problema(c.with(2, editar(c[2], (x) => { x.entorno = "production" })))).toBe("OBJETO_INVALIDO")
  expect(problema([...c, { clave: "registro/v1/testing/decisiones/copia.json", cuerpo: c[4].cuerpo }])).toBe("OBJETO_INVALIDO")
  const cuatro = c.slice(0, 4)
  const repetida = editar(c[4], (x) => { x.decisionId = "d2" })
  expect(problema([...cuatro, repetida])).toBe("DECISION_REPETIDA")
  // Sin el final la cadena sigue siendo válida: eso lo detectan la base, el latido y la apertura.
  expect(problema(cuatro)).toBe("ok")
})

test("una intención sin decisión queda abierta; una ajena o alterada invalida la lectura", () => {
  const i = (id: string, sujetoId = "x", tipo = "cuenta_eliminada", entorno = "testing") => ({ clave: claveIntencion("testing", id), cuerpo: canonico({ v: 1, entorno, id, tipo, sujetoId, creadaEn: "2026-12-29T00:00:00.000Z" }) })
  const r = verificarCadena("testing", cinco())
  if (!r.ok) throw new Error("cadena")
  const a = conciliarIntenciones("testing", [i("i3", "s3"), i("i4", "s4", "fase_b"), i("i9")], r.decisiones)
  expect(a.ok && a.abiertas.map((x) => x.id)).toEqual(["i9"])
  expect(conciliarIntenciones("testing", [i("i3", "s3"), i("i4", "s4", "fase_b"), i("i9", "x", "cuenta_eliminada", "production")], r.decisiones)).toMatchObject({ ok: false, problema: "OBJETO_INVALIDO" })
})

test("cada decisión debe coincidir con su intención: presente, del mismo sujeto y tipo, y usada una sola vez", () => {
  const i = (id: string, tipo = "cuenta_eliminada", sujetoId = "c1") => ({ clave: claveIntencion("testing", id), cuerpo: canonico({ v: 1, entorno: "testing", id, tipo, sujetoId, creadaEn: "2026-12-29T00:00:00.000Z" }) })
  const d = (secuencia: number, tipo: string, intencionId: string | null, datos: object = {}, sujetoId = "c1") => ({ secuencia, tipo, intencionId, datos, sujetoId }) as unknown as DecisionExterna
  const ver = (objetos: ReturnType<typeof i>[], decisiones: DecisionExterna[]) => { const r = conciliarIntenciones("testing", objetos, decisiones); return r.ok ? r.abiertas.length : r.problema }
  const anulada = (exportada: unknown, tipoAnulado = "cuenta_eliminada") => d(2, "intencion_anulada", "a", { tipoAnulado, exportada })
  const casos: Array<[string, ReturnType<typeof i>[], DecisionExterna[], number | string]> = [
    ["coincide", [i("a")], [d(2, "cuenta_eliminada", "a")], 0],
    ["ejecutada y su intención no está", [], [d(2, "cuenta_eliminada", "a")], "INTENCION_AUSENTE"],
    ["de otro sujeto", [i("a", "cuenta_eliminada", "c2")], [d(2, "cuenta_eliminada", "a")], "INTENCION_DISTINTA"],
    ["de otro tipo", [i("a", "fase_b")], [d(2, "cuenta_eliminada", "a")], "INTENCION_DISTINTA"],
    ["usada dos veces", [i("a")], [d(2, "cuenta_eliminada", "a"), d(3, "cuenta_eliminada", "a")], "INTENCION_REPETIDA"],
    ["ejecutada y anulada", [i("a")], [d(2, "cuenta_eliminada", "a"), d(3, "intencion_anulada", "a", { tipoAnulado: "cuenta_eliminada", exportada: true })], "INTENCION_REPETIDA"],
    ["fase sin intención", [], [d(2, "fase_a", null)], "INTENCION_AUSENTE"],
    ["baja sin intención, admitida con exigirIntencion apagado", [], [d(2, "cuenta_eliminada", null)], 0],
    ["anulada que nunca se exportó", [], [anulada(false)], 0],
    ["anulada que sí se había exportado", [], [anulada(true)], "INTENCION_AUSENTE"],
    ["anulada sin decir si se exportó", [], [anulada(undefined)], "INTENCION_AUSENTE"],
    ["anulada cuya exportación llegó tarde", [i("a")], [anulada(false)], 0],
    ["anulación de otro tipo", [i("a")], [anulada(true, "fase_b")], "INTENCION_DISTINTA"],
  ]
  for (const [nombre, objetos, decisiones, esperado] of casos) expect([nombre, ver(objetos, decisiones)]).toEqual([nombre, esperado])
})

test("la simulación crea sólo si no existe, bloquea sobrescribir y borrar, y reproduce un corte ambiguo", async () => {
  const s = new AlmacenRegistroSimulado()
  expect(await s.crear("k", "1")).toBe("creado")
  expect(await s.crear("k", "2")).toBe("ya_existe")
  expect(await s.leer("k")).toBe("1")
  await expect(s.sobrescribir("k", "2")).rejects.toBeInstanceOf(RegistroBloqueadoError)
  await expect(s.borrar("k")).rejects.toBeInstanceOf(RegistroBloqueadoError)
  s.fallaProxima = "antes_de_guardar"
  await expect(s.crear("m", "1")).rejects.toBeInstanceOf(RegistroInaccesibleError)
  expect(await s.leer("m")).toBeNull()
  s.fallaProxima = "despues_de_guardar"
  await expect(s.crear("m", "1")).rejects.toBeInstanceOf(RegistroInaccesibleError)
  expect(await s.leer("m")).toBe("1")
})

test("etapa 1: la aplicación no usa el registro ni enciende C7, y no hay almacenamiento real", () => {
  const usos: string[] = []
  const recorrer = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const ruta = join(dir, n)
      if (statSync(ruta).isDirectory()) { recorrer(ruta); continue }
      if (!/\.tsx?$/.test(n) || /\.test\.tsx?$/.test(n) || ruta.includes("registro-decisiones")) continue
      if (/registro-decisiones|retencionInvitadosControl|retencion_invitados_control|registroControl|registro_control/.test(readFileSync(ruta, "utf8"))) usos.push(ruta)
    }
  }
  recorrer("src")
  expect(usos).toEqual([])
  for (const f of ["formato", "almacen", "registro", "restauracion"]) {
    const codigo = readFileSync(`src/lib/registro-decisiones/${f}.ts`, "utf8")
    expect(codigo).not.toMatch(/process\.env|fetch\(|aws|@aws-sdk|https?:\/\//)
  }
})
