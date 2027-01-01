/// <reference types="bun-types" />
// T7-F19-C7 — Formato del registro externo: cuerpo canónico, claves, cadena e intenciones (puro). Y contrato estático de la
// etapa 1: nada de la aplicación usa todavía este módulo ni existe un almacenamiento real.
import { expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { AlmacenRegistroCarpeta } from "./almacen-carpeta"
import { AlmacenRegistroSimulado, RegistroBloqueadoError, RegistroInaccesibleError } from "./almacen"
import {
  canonico, claveDecision, claveIntencion, HASH_INICIAL, hashCuerpo, hashSobre, claveQueRige, conciliarIntenciones, revisarLatidos, type DecisionExterna, verificarCadena,
  type CuerpoDecision, type LatidoLeido, type ObjetoRegistro, type TipoDecision,
} from "./formato"
import { abrirSobre, cerrarSobre, crearFirmante, datosDeRotacion, type Llavero } from "./firma"
import { CLAVES_PUBLICAS } from "./claves"
import { cifrarCopia, descifrarCopia } from "./copia"
import { generateKeyPairSync } from "crypto"

const nueva = () => crearFirmante(generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"))
const [A, B, AJENA] = [nueva(), nueva(), nueva()]
const publica = (f: typeof A) => ({ id: f.id, publica: f.publica })
const LLAVERO = [publica(A), publica(B)]
const firmado = (clave: string, cuerpo: string, f = A): ObjetoRegistro => ({ clave, contenido: cerrarSobre(clave, cuerpo, f) })

const intencion = (id: string, sujetoId = "x", tipo = "cuenta_eliminada", entorno = "testing") =>
  firmado(claveIntencion("testing", id), canonico({ v: 3, entorno, id, tipo, sujetoId, creadaEn: "2026-12-29T00:00:00.000Z" }))
const sobreDe = (o: ObjetoRegistro) => hashSobre(o.contenido)

function cadena(tipos: TipoDecision[]): ObjetoRegistro[] {
  let hashAnterior = HASH_INICIAL
  return tipos.map((tipo, i) => {
    const c: CuerpoDecision = { v: 3, entorno: "testing", secuencia: i + 1, decisionId: `d${i + 1}`, tipo, sujetoId: `s${i + 1}`, datos: tipo === "fase_b" ? { enmascararNegocio: false } : tipo === "inicio_registro" ? { clave: A.id } : { b: 1, a: [2, null] },
      decididaEn: "2026-12-29T00:00:00.000Z", intencionId: i === 2 ? "i3" : tipo === "fase_b" ? "i4" : null,
      intencionSobre: i === 2 ? sobreDe(intencion("i3", "s3")) : tipo === "fase_b" ? sobreDe(intencion("i4", "s4", "fase_b")) : null, hashAnterior }
    const cuerpo = canonico(c)
    hashAnterior = hashCuerpo(cuerpo)
    return firmado(claveDecision("testing", i + 1), cuerpo)
  })
}
const cinco = () => cadena(["inicio_registro", "control", "cuenta_eliminada", "fase_b", "control"])
const cuerpoDe = (o: ObjetoRegistro) => JSON.parse(JSON.parse(o.contenido).cuerpo) as CuerpoDecision
const editar = (o: ObjetoRegistro, f: (c: CuerpoDecision) => void) => { const c = cuerpoDe(o); f(c); return firmado(o.clave, canonico(c)) }

test("el cuerpo canónico no depende del orden de las claves y rechaza valores indefinidos", () => {
  expect(canonico({ b: { d: 1, c: "ñ" }, a: [3, { z: null, y: true }] })).toBe('{"a":[3,{"y":true,"z":null}],"b":{"c":"ñ","d":1}}')
  expect(canonico({ a: 1, b: 2 })).toBe(canonico({ b: 2, a: 1 }))
  expect(() => canonico({ a: undefined })).toThrow("REGISTRO_VALOR_INDEFINIDO")
})

test("las claves ordenan igual que la secuencia y separan los entornos", () => {
  expect(claveDecision("testing", 10) > claveDecision("testing", 9)).toBe(true)
  expect(claveDecision("production", 1)).toBe("registro/v3/production/decisiones/000000000001.json")
  expect(() => claveDecision("testing", 0)).toThrow("REGISTRO_SECUENCIA_INVALIDA")
})

test("una cadena completa se acepta en cualquier orden de listado", () => {
  const r = verificarCadena("testing", cinco().reverse(), LLAVERO)
  expect(r.ok && r.decisiones.map((d) => d.secuencia)).toEqual([1, 2, 3, 4, 5])
  expect(verificarCadena("testing", [], LLAVERO)).toEqual({ ok: true, decisiones: [] })
})

test("faltantes, alteraciones, repeticiones y objetos ajenos se rechazan sin devolver decisiones", () => {
  const problema = (o: ObjetoRegistro[]) => { const r = verificarCadena("testing", o, LLAVERO); return r.ok ? "ok" : r.problema }
  expect(problema(cinco().filter((_, i) => i !== 2))).toBe("SECUENCIA_INCOMPLETA")
  expect(problema(cinco().slice(1))).toBe("SECUENCIA_INCOMPLETA")
  expect(problema(cadena(["control", "control"]))).toBe("SECUENCIA_INCOMPLETA") // sin inicio
  // Una fase B que no dice con qué política se ejecutó no se puede reproducir.
  expect(problema(cinco().with(3, editar(cinco()[3], (x) => { x.datos = {} })))).toBe("OBJETO_INVALIDO")
  // Lo ejecutado con intención dice con cuál, por su sobre; lo que no la tuvo, no.
  for (const x of [null, "abc"]) expect(problema(cinco().with(2, editar(cinco()[2], (d) => { d.intencionSobre = x })))).toBe("OBJETO_INVALIDO")
  expect(problema(cinco().with(1, editar(cinco()[1], (d) => { d.intencionSobre = "0".repeat(64) })))).toBe("OBJETO_INVALIDO")
  const c = cinco()
  expect(problema(c.with(1, editar(c[1], (x) => { x.sujetoId = "otro" })))).toBe("CADENA_ROTA")
  expect(problema(c.with(2, { ...c[2], contenido: c[2].contenido + " " }))).toBe("FIRMA_INVALIDA")
  expect(problema(c.with(2, firmado(c[2].clave, JSON.parse(c[2].contenido).cuerpo + " ")))).toBe("OBJETO_INVALIDO") // firmado, pero no canónico
  expect(problema(c.with(2, { ...c[2], contenido: "{" }))).toBe("FIRMA_INVALIDA")
  expect(problema(c.with(2, editar(c[2], (x) => { x.entorno = "production" })))).toBe("OBJETO_INVALIDO")
  expect(problema([...c, firmado("registro/v3/testing/decisiones/copia.json", JSON.parse(c[4].contenido).cuerpo)])).toBe("OBJETO_INVALIDO")
  const cuatro = c.slice(0, 4)
  const repetida = editar(c[4], (x) => { x.decisionId = "d2" })
  expect(problema([...cuatro, repetida])).toBe("DECISION_REPETIDA")
  // Sin el final la cadena sigue siendo válida: eso lo detectan la base, el latido y la apertura.
  expect(problema(cuatro)).toBe("ok")
})

test("una intención sin decisión queda abierta; una ajena o alterada invalida la lectura", () => {
  const i = intencion
  const r = verificarCadena("testing", cinco(), LLAVERO)
  if (!r.ok) throw new Error("cadena")
  const a = conciliarIntenciones("testing", [i("i3", "s3"), i("i4", "s4", "fase_b"), i("i9")], r.decisiones, LLAVERO)
  expect(a.ok && a.abiertas.map((x) => x.id)).toEqual(["i9"])
  expect(conciliarIntenciones("testing", [i("i3", "s3"), i("i4", "s4", "fase_b"), i("i9", "x", "cuenta_eliminada", "production")], r.decisiones, LLAVERO)).toMatchObject({ ok: false, problema: "OBJETO_INVALIDO" })
})

test("cada decisión debe coincidir con su intención: presente, del mismo sujeto y tipo, y usada una sola vez", () => {
  const i = (id: string, tipo = "cuenta_eliminada", sujetoId = "c1") => intencion(id, sujetoId, tipo)
  const d = (secuencia: number, tipo: string, intencionId: string | null, datos: object = {}, sujetoId = "c1") => ({ secuencia, tipo, intencionId, datos, sujetoId, intencionSobre: intencionId && sobreDe(i("a")) }) as unknown as DecisionExterna
  const ver = (objetos: ReturnType<typeof i>[], decisiones: DecisionExterna[]) => { const r = conciliarIntenciones("testing", objetos, decisiones, LLAVERO); return r.ok ? r.abiertas.length : r.problema }
  const anulada = (exportada: unknown, tipoAnulado = "cuenta_eliminada") => d(2, "intencion_anulada", "a", { tipoAnulado, exportada })
  const casos: Array<[string, ReturnType<typeof i>[], DecisionExterna[], number | string]> = [
    ["coincide", [i("a")], [d(2, "cuenta_eliminada", "a")], 0],
    ["ejecutada y su intención no está", [], [d(2, "cuenta_eliminada", "a")], "INTENCION_AUSENTE"],
    ["de otro sujeto", [i("a", "cuenta_eliminada", "c2")], [d(2, "cuenta_eliminada", "a")], "INTENCION_DISTINTA"],
    ["de otro tipo", [i("a", "fase_b")], [d(2, "cuenta_eliminada", "a")], "INTENCION_DISTINTA"],
    ["mismo identificador, sujeto y tipo, pero no es el sobre que se anunció", [i("a")], [{ ...d(2, "cuenta_eliminada", "a"), intencionSobre: "0".repeat(64) }], "INTENCION_DISTINTA"],
    ["la misma, vuelta a firmar con otra clave", [firmado(i("a").clave, JSON.parse(i("a").contenido).cuerpo, B)], [d(2, "cuenta_eliminada", "a")], "INTENCION_DISTINTA"],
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

test("etapa 2: apagado por defecto, sin almacenamiento ni claves reales, y las fases de C7 sólo las enciende una persona desde el panel", () => {
  const usos: string[] = []
  const recorrer = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const ruta = join(dir, n)
      if (statSync(ruta).isDirectory()) { recorrer(ruta); continue }
      if (!/\.tsx?$/.test(n) || /\.test\.tsx?$/.test(n) || ruta.includes("registro-decisiones")) continue
      const texto = readFileSync(ruta, "utf8")
      // El interruptor y las fases viven en un solo módulo. Afuera, el mantenimiento lo corre (etapa 2C) y las tres rutas del panel lo usan (etapa 3);
      // la pantalla sólo importa tipos. Cambiar el modo o los plazos sale de una única ruta, autenticada como SuperAdmin.
      const camino = ruta.replaceAll("\\", "/")
      const modulo = camino.startsWith("src/lib/retencion-invitados/")
      const panel = /^src\/app\/api\/superadmin\/retencion-invitados\/((simulacion|conteo)\/)?route\.ts$/.test(camino)
      if (panel && !/await autorizarRetencion\(req\)/.test(texto)) usos.push(`sin autorizar: ${ruta}`)
      if (!modulo && /retencionInvitadosControl|retencion_invitados_control/.test(texto)) usos.push(`fases: ${ruta}`)
      if ((modulo || /retencion-invitados\//.test(texto)) && /\b(configurarPlazos|cambiarModo)\b/.test(texto) && camino !== "src/lib/retencion-invitados/control.ts"
        && camino !== "src/app/api/superadmin/retencion-invitados/route.ts") usos.push(`interruptor: ${ruta}`)
      const sinTipos = texto.replace(/^import type .*$/gm, "")
      if (!modulo && !panel && /lib\/retencion-invitados\//.test(sinTipos) && camino !== "src/app/api/chat/cleanup/route.ts") usos.push(`ejecutor: ${ruta}`)
      if (/env\??\.REGISTRO_/.test(texto) && !ruta.endsWith("apertura-estado.ts")) usos.push(`variables: ${ruta}`)
      if (/AlmacenRegistro(Simulado|Carpeta)/.test(texto)) usos.push(`almacenamiento simulado: ${ruta}`)
    }
  }
  recorrer("src")
  expect(usos).toEqual([])
  expect(CLAVES_PUBLICAS).toEqual({ production: [], testing: [], local: [] })
  for (const f of readdirSync("src/lib/registro-decisiones").filter((n) => !n.endsWith(".test.ts"))) {
    const codigo = readFileSync(`src/lib/registro-decisiones/${f}`, "utf8")
    if (f !== "configuracion.ts") expect([f, /process\.env/.test(codigo)]).toEqual([f, false])
    expect([f, /fetch\(|aws|https?:\/\/|PRIVATE KEY/.test(codigo)]).toEqual([f, false])
  }
})

test("una firma vale sólo para esa ruta, ese cuerpo y esa clave", () => {
  const o = cinco()[1]
  const ver = (clave: string, contenido: string, llavero = LLAVERO) => { const r = abrirSobre(clave, contenido, llavero); return r.ok ? "ok" : r.problema }
  expect(ver(o.clave, o.contenido)).toBe("ok")
  expect(ver(claveDecision("testing", 3), o.contenido)).toBe("FIRMA_INVALIDA") // otra ruta
  expect(ver(o.clave.replace("testing", "production"), o.contenido)).toBe("FIRMA_INVALIDA") // otro entorno
  expect(ver(o.clave, o.contenido.replace('d2', 'd9'))).toBe("FIRMA_INVALIDA")
  expect(ver(o.clave, JSON.stringify({ cuerpo: JSON.parse(o.contenido).cuerpo }))).toBe("FIRMA_INVALIDA")
  expect(ver(o.clave, firmado(o.clave, JSON.parse(o.contenido).cuerpo, AJENA).contenido)).toBe("CLAVE_DESCONOCIDA")
  // Una entrada del llavero cuyo identificador no es la huella de su clave no sirve: no se puede suplantar un nombre.
  expect(ver(o.clave, o.contenido, [{ id: A.id, publica: B.publica }])).toBe("CLAVE_DESCONOCIDA")
  expect(ver(o.clave, o.contenido, [])).toBe("CLAVE_DESCONOCIDA")
  // Ed25519 es determinista: repetir una exportación da los mismos bytes.
  expect(firmado(o.clave, "x")).toEqual(firmado(o.clave, "x"))
})

test("rotación de claves: la firman las dos, rige desde la secuencia siguiente, y una revocación corta desde donde se indique", () => {
  /** inicio (A) · control (A) · rotación A→B (A) · control (quien) · control (quien) */
  const armar = (quien = B, datos: object = datosDeRotacion("testing", A.id, B), firmaRotacion = A) => {
    let hashAnterior = HASH_INICIAL
    return (["inicio_registro", "control", "rotacion_clave", "control", "control"] as TipoDecision[]).map((tipo, i) => {
      const c = { v: 3, entorno: "testing", secuencia: i + 1, decisionId: `d${i}`, tipo, sujetoId: "registro", datos: tipo === "inicio_registro" ? { clave: A.id } : tipo === "rotacion_clave" ? datos : {},
        decididaEn: "2026-12-29T00:00:00.000Z", intencionId: null, intencionSobre: null, hashAnterior }
      const cuerpo = canonico(c)
      hashAnterior = hashCuerpo(cuerpo)
      return firmado(claveDecision("testing", i + 1), cuerpo, i < 2 ? A : i === 2 ? firmaRotacion : quien)
    })
  }
  const ver = (o: ObjetoRegistro[], llavero: Llavero = LLAVERO) => { const r = verificarCadena("testing", o, llavero); return r.ok ? "ok" : `${r.problema}@${r.clave.slice(-6, -5)}` }
  expect(ver(armar())).toBe("ok")
  expect(ver(armar(A))).toBe("CLAVE_FUERA_DE_TURNO@4") // la anterior ya no puede firmar
  expect(ver(armar(B, datosDeRotacion("testing", A.id, B), B))).toBe("CLAVE_FUERA_DE_TURNO@3") // la entrante no se nombra sola
  expect(ver(armar(B, { ...datosDeRotacion("testing", A.id, B), firmaEntrante: AJENA.firmar(Buffer.from("x")) }))).toBe("ROTACION_INVALIDA@3")
  expect(ver(armar(B, datosDeRotacion("production", A.id, B)))).toBe("ROTACION_INVALIDA@3")
  expect(ver(armar(AJENA, datosDeRotacion("testing", A.id, AJENA)))).toBe("ROTACION_INVALIDA@3") // entra una clave que nadie publicó
  // Compromiso de B: el operador la revoca desde la 5 y pone otra en su lugar, sin que B tenga que firmarlo.
  expect(ver(armar(), [publica(A), { ...publica(B), revocadaDesde: 5 }])).toBe("CLAVE_REVOCADA@5")
  const relevo: Llavero = [publica(A), { ...publica(B), revocadaDesde: 5 }, { ...publica(AJENA), relevoDesde: 5 }]
  expect(ver(armar(), relevo)).toBe("CLAVE_FUERA_DE_TURNO@5")
  const conRelevo = armar()
  conRelevo[4] = firmado(conRelevo[4].clave, JSON.parse(conRelevo[4].contenido).cuerpo, AJENA)
  expect(ver(conRelevo, relevo)).toBe("ok")
  // El exportador elige con la misma regla con que se verifica.
  const rige = (n: number, llavero: Llavero = LLAVERO) => claveQueRige(n, A.id, [{ secuencia: 3, entra: B.id }], llavero)
  expect([1, 3, 4, 9].map((n) => rige(n))).toEqual([A.id, A.id, B.id, B.id])
  expect([4, 5].map((n) => rige(n, relevo))).toEqual([B.id, AJENA.id])
  // Desde un punto conocido por la base se verifica sólo lo nuevo, con la clave que regía ahí.
  const o = armar()
  const punto = { secuencia: 4, hashAnterior: hashCuerpo(JSON.parse(o[2].contenido).cuerpo), claveVigente: B.id }
  expect(verificarCadena("testing", o.slice(3), LLAVERO, punto).ok).toBe(true)
  expect(verificarCadena("testing", o.slice(3), LLAVERO, { ...punto, claveVigente: A.id }).ok).toBe(false)
  expect(verificarCadena("testing", o.slice(4), LLAVERO, punto)).toMatchObject({ ok: false, problema: "SECUENCIA_INCOMPLETA" })
})

test("una intención firmada con una clave revocada sólo vale si una decisión la consumió", () => {
  const i = intencion("a", "c")
  const revocada: Llavero = [{ ...publica(A), revocadaDesde: 3 }]
  const d = { secuencia: 2, tipo: "cuenta_eliminada", intencionId: "a", intencionSobre: sobreDe(i), datos: {}, sujetoId: "c" } as unknown as DecisionExterna
  expect(conciliarIntenciones("testing", [i], [d], revocada)).toEqual({ ok: true, abiertas: [] })
  expect(conciliarIntenciones("testing", [i], [], revocada)).toMatchObject({ ok: false, problema: "CLAVE_REVOCADA" })
})

test("la carpeta simulada se comporta como la de memoria: crea una sola vez, lista en orden y simula el corte", async () => {
  const dir = mkdtempSync(join(tmpdir(), "registro-"))
  try {
    const s = new AlmacenRegistroCarpeta(dir)
    const k = (n: number) => claveDecision("local", n)
    expect(await Promise.all([s.crear(k(1), "a"), s.crear(k(1), "b")]).then((r) => r.sort())).toEqual(["creado", "ya_existe"])
    expect(["a", "b"]).toContain((await s.leer(k(1)))!)
    await s.crear(k(3), "c")
    await s.crear(k(2), "d")
    expect(await s.listar("registro/v3/local/decisiones/")).toEqual([k(1), k(2), k(3)])
    expect(await s.listar("registro/v3/local/decisiones/", k(1))).toEqual([k(2), k(3)])
    expect(await s.leer(k(9))).toBeNull()
    await expect(s.leer("../afuera")).rejects.toThrow("REGISTRO_CLAVE_INVALIDA")
    writeFileSync(join(dir, "CAIDO"), "")
    for (const p of [() => s.leer(k(1)), () => s.listar("registro/"), () => s.crear(k(4), "x")]) await expect(p()).rejects.toBeInstanceOf(RegistroInaccesibleError)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("un latido fija el sobre de cada intención abierta: otra con el mismo identificador se nota", () => {
  const latido = { v: 3, entorno: "testing", ranura: "2026-12-29T00:00", emitidoEn: "2026-12-29T00:00:01.000Z", secuencia: 1, hash: "a".repeat(64), intenciones: 1, clave: A.id,
    abiertas: [{ id: "a", sobre: sobreDe(intencion("a", "c1")) }] } as LatidoLeido
  const ver = (presentes: Array<[string, string | undefined]>) => revisarLatidos([latido], {
    ultimaExterna: 1, hashDe: () => latido.hash, intencionesPresentes: new Map(presentes), turnos: { inicial: A.id, rotaciones: [] }, llavero: LLAVERO })
  expect(ver([["a", sobreDe(intencion("a", "c1"))]])).toBeNull()
  expect(ver([["a", undefined]])).toBeNull() // no se leyó: no se afirma nada
  expect(ver([["a", sobreDe(intencion("a", "c2"))]])).toBe("INTENCION_DISTINTA")
  expect(ver([["b", undefined]])).toBe("INTENCION_PERDIDA")
})

test("la copia se cifra con una clave pública: sólo su privada la abre, y cualquier cambio la invalida", () => {
  const par = () => { const k = generateKeyPairSync("x25519"); return { publica: k.publicKey.export({ format: "der", type: "spki" }).toString("base64"), privada: k.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64") } }
  const [mia, otra] = [par(), par()]
  const c = { entorno: "testing" as const, tomadaEn: "2026-12-29T00:00:00.000Z", ultimaSecuencia: 5, integro: true, objetos: cinco() }
  const archivo = cifrarCopia(c, mia.publica)
  expect(descifrarCopia(archivo, mia.privada)).toEqual(c)
  expect(archivo).not.toContain("decisiones")
  expect(cifrarCopia(c, mia.publica)).not.toBe(archivo) // clave efímera nueva cada vez
  expect(() => descifrarCopia(archivo, otra.privada)).toThrow("REGISTRO_COPIA_ILEGIBLE")
  const x = JSON.parse(archivo) as Record<string, string>
  const voltear = (b64: string) => { const b = Buffer.from(b64, "base64"); b[b.length - 1] ^= 1; return b.toString("base64") }
  for (const campo of ["datos", "sello", "iv", "efimera"]) expect(() => descifrarCopia(JSON.stringify({ ...x, [campo]: voltear(x[campo]) }), mia.privada)).toThrow("REGISTRO_COPIA_ILEGIBLE")
  expect(() => descifrarCopia(JSON.stringify({ ...x, sello: Buffer.from(x.sello, "base64").subarray(0, 4).toString("base64") }), mia.privada)).toThrow("REGISTRO_COPIA_ILEGIBLE")
  expect(() => descifrarCopia(archivo.slice(0, -10), mia.privada)).toThrow("REGISTRO_COPIA_ILEGIBLE")
  expect(() => cifrarCopia(c, A.publica)).toThrow("REGISTRO_CLAVE_DE_COPIA_INVALIDA") // una clave de firma no sirve para cifrar
})
