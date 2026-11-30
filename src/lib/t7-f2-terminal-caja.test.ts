/// <reference types="bun-types" />
// ============================================
// T7-F2 — pruebas puras: PIN (generación, triviales, cifrado autenticado), lector USB y transporte de terminal
// ============================================
import { afterAll, describe, expect, test } from "bun:test"
import { randomBytes } from "crypto"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
afterAll(() => {
  GlobalRegistrator.unregister()
})

const { cifradoPinDisponible, cifrarPinCaja, descifrarPinCaja, esPinTrivial, generarPinCaja, normalizarPinCaja, CAJA_PIN_CLAVE_ENV } = await import("@/lib/caja-pin")
const { crearDetectorLectorUsb, esElementoEditable, LECTOR_USB_MIN_CARACTERES } = await import("@/lib/lector-usb")
const { crearFetchCajaTerminal, esRutaCajaDelNegocio } = await import("@/lib/caja-terminal-fetch")

/** null = sin clave configurada. */
function conClave<T>(fn: () => T, clave: string | null = randomBytes(32).toString("base64")): T {
  const previa = process.env[CAJA_PIN_CLAVE_ENV]
  if (clave === null) delete process.env[CAJA_PIN_CLAVE_ENV]
  else process.env[CAJA_PIN_CLAVE_ENV] = clave
  try {
    return fn()
  } finally {
    if (previa === undefined) delete process.env[CAJA_PIN_CLAVE_ENV]
    else process.env[CAJA_PIN_CLAVE_ENV] = previa
  }
}

describe("T7-F2 — PIN de Caja", () => {
  test("se genera de 6 dígitos, aleatorio y nunca trivial", () => {
    const vistos = new Set<string>()
    for (let i = 0; i < 2000; i++) {
      const pin = generarPinCaja()
      expect(pin).toMatch(/^\d{6}$/)
      expect(esPinTrivial(pin)).toBe(false)
      vistos.add(pin)
    }
    expect(vistos.size).toBeGreaterThan(1990)
  })

  test("triviales: repetidos, escaleras y patrones", () => {
    for (const p of ["000000", "111111", "123456", "654321", "890123", "121212", "123123", "12345", "abcdef"]) expect(esPinTrivial(p)).toBe(true)
    for (const p of ["135792", "402917", "880341"]) expect(esPinTrivial(p)).toBe(false)
  })

  test("normaliza sólo 6 dígitos exactos", () => {
    expect(normalizarPinCaja(" 135 792 ")).toBe("135792")
    for (const v of ["13579", "1357920", "13579a", 135792, null, undefined]) expect(normalizarPinCaja(v)).toBeNull()
  })

  test("cifrado autenticado: ida y vuelta con el mismo contexto; otro registro, empleado, cuenta o clave no abre", () => {
    const ctx = { pinId: "pcj_1", empleadoId: "emp_1", cuentaOperativaId: "cta_1" }
    const clave = randomBytes(32).toString("base64")
    conClave(() => {
      expect(cifradoPinDisponible()).toBe(true)
      const c = cifrarPinCaja("135792", ctx)
      expect(c.startsWith("v1.")).toBe(true)
      expect(c).not.toContain("135792")
      expect(cifrarPinCaja("135792", ctx)).not.toBe(c) // IV aleatorio
      expect(descifrarPinCaja(c, ctx)).toBe("135792")
      expect(descifrarPinCaja(c, { ...ctx, pinId: "pcj_2" })).toBeNull()
      expect(descifrarPinCaja(c, { ...ctx, empleadoId: "emp_2" })).toBeNull()
      expect(descifrarPinCaja(c, { ...ctx, cuentaOperativaId: "cta_2" })).toBeNull()
      const partes = c.split(".")
      const alterado = [partes[0], partes[1], partes[2], Buffer.from("999999").toString("base64url")].join(".")
      expect(descifrarPinCaja(alterado, ctx)).toBeNull()
      expect(conClave(() => descifrarPinCaja(c, ctx))).toBeNull()
    }, clave)
  })

  test("sin clave (o con una clave inválida) no hay cifrado: falla cerrado", () => {
    conClave(() => {
      expect(cifradoPinDisponible()).toBe(false)
      expect(() => cifrarPinCaja("135792", { pinId: "a", empleadoId: "b", cuentaOperativaId: "c" })).toThrow("CAJA_PIN_SIN_CLAVE")
    }, null)
    conClave(() => expect(cifradoPinDisponible()).toBe(false), Buffer.from("corta").toString("base64"))
  })
})

describe("T7-F2 — lector USB", () => {
  const rafaga = (detector: ReturnType<typeof crearDetectorLectorUsb>, texto: string, inicio: number, paso: number) => {
    let t = inicio
    for (const ch of texto) detector.procesar({ key: ch }, (t += paso))
    return detector.procesar({ key: "Enter" }, t + paso)
  }

  test("una ráfaga rápida terminada en Enter es una lectura; el tipeo humano no", () => {
    const d = crearDetectorLectorUsb()
    expect(rafaga(d, "7790001234567", 1000, 8)).toBe("7790001234567")
    expect(rafaga(d, "7790001234567", 5000, 180)).toBeNull()
    expect(rafaga(d, "12345".slice(0, LECTOR_USB_MIN_CARACTERES - 1), 9000, 5)).toBeNull()
  })

  test("teclas con modificadores o especiales reinician la lectura", () => {
    const d = crearDetectorLectorUsb()
    let t = 100
    for (const ch of "779000") d.procesar({ key: ch }, (t += 5))
    d.procesar({ key: "c", ctrlKey: true }, (t += 5))
    expect(d.procesar({ key: "Enter" }, (t += 5))).toBeNull()
  })

  test("campos editables: inputs de texto/número/contraseña, textarea, select y contenteditable; botones y checkboxes no", () => {
    const el = (tag: string, attrs: Record<string, string> = {}) => {
      const e = document.createElement(tag)
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
      return e
    }
    for (const e of [el("input"), el("input", { type: "number" }), el("input", { type: "password" }), el("textarea"), el("select")]) expect(esElementoEditable(e)).toBe(true)
    const ce = el("div")
    ce.contentEditable = "true"
    document.body.appendChild(ce)
    expect(esElementoEditable(ce)).toBe(true)
    for (const e of [el("button"), el("input", { type: "checkbox" }), el("div"), null]) expect(esElementoEditable(e)).toBe(false)
  })
})

describe("T7-F2 — transporte de terminal", () => {
  const ORIGEN = "http://localhost"
  type Llamada = { url: string; headers: Headers; body: unknown }

  function fakeFetch(respuestas: Array<Response>) {
    const llamadas: Llamada[] = []
    const fn = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      llamadas.push({ url, headers: new Headers(init?.headers), body: init?.body })
      return respuestas.shift() ?? new Response("{}", { status: 200 })
    }
    return { fn, llamadas }
  }

  test("sólo las rutas de Caja del MISMO negocio y origen llevan el contexto de terminal y la identificación", async () => {
    const f = fakeFetch([])
    const wrap = crearFetchCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: () => "ident-1", confirmar: async () => false })
    await wrap("/api/operativo/caja/kiosco/ventas", { method: "POST", body: "{}" })
    await wrap("/api/operativo/caja/otro/ventas", { method: "POST" })
    await wrap("https://otro.example/api/operativo/caja/kiosco/ventas")
    await wrap("/api/operativo/me")
    expect(f.llamadas[0].headers.get("x-deligo-contexto")).toBe("terminal")
    expect(f.llamadas[0].headers.get("x-deligo-identificacion")).toBe("ident-1")
    for (const l of f.llamadas.slice(1)) {
      expect(l.headers.get("x-deligo-contexto")).toBeNull()
      expect(l.headers.get("x-deligo-identificacion")).toBeNull()
    }
    expect(esRutaCajaDelNegocio("/api/operativo/caja/kiosco/", "kiosco")).toBe(true)
    expect(esRutaCajaDelNegocio("/api/operativo/caja/kiosco-2/x", "kiosco")).toBe(false)
  })

  test("confirmación con PIN: se pide y se reintenta UNA vez la misma petición (mismo cuerpo y misma clave)", async () => {
    const requerida = () => new Response(JSON.stringify({ code: "CONFIRMACION_PIN_REQUERIDA", contexto: "egreso" }), { status: 403 })
    const f = fakeFetch([requerida(), new Response("{}", { status: 201 })])
    const pedidas: string[] = []
    const wrap = crearFetchCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: () => "ident-1", confirmar: async (c) => (pedidas.push(c), true) })
    const res = await wrap("/api/operativo/caja/kiosco/egresos", { method: "POST", body: '{"importe":"100"}', headers: { "idempotency-key": "k-1" } })
    expect(res.status).toBe(201)
    expect(pedidas).toEqual(["egreso"])
    expect(f.llamadas).toHaveLength(2)
    expect(f.llamadas[1].body).toBe('{"importe":"100"}')
    expect(f.llamadas[1].headers.get("idempotency-key")).toBe("k-1")
    expect(f.llamadas[1].headers.get("x-deligo-identificacion")).toBe("ident-1")
  })

  test("sin confirmación, o si cambió el responsable mientras se pedía, NO se reintenta", async () => {
    const requerida = () => new Response(JSON.stringify({ code: "CONFIRMACION_PIN_REQUERIDA", contexto: "egreso" }), { status: 403 })
    const f1 = fakeFetch([requerida()])
    const w1 = crearFetchCajaTerminal(f1.fn, ORIGEN, { slug: "kiosco", identificacionId: () => "ident-1", confirmar: async () => false })
    expect((await w1("/api/operativo/caja/kiosco/egresos", { method: "POST", body: "{}" })).status).toBe(403)
    expect(f1.llamadas).toHaveLength(1)
    let actual = "ident-1"
    const f2 = fakeFetch([requerida()])
    const w2 = crearFetchCajaTerminal(f2.fn, ORIGEN, { slug: "kiosco", identificacionId: () => actual, confirmar: async () => ((actual = "ident-2"), true) })
    expect((await w2("/api/operativo/caja/kiosco/egresos", { method: "POST", body: "{}" })).status).toBe(403)
    expect(f2.llamadas).toHaveLength(1)
  })

  test("sin responsable identificado no agrega nada (el servidor responde 401 y la pantalla vuelve a identificar)", async () => {
    const f = fakeFetch([])
    const wrap = crearFetchCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: () => null, confirmar: async () => true })
    await wrap("/api/operativo/caja/kiosco/ventas", { method: "POST" })
    expect(f.llamadas[0].headers.get("x-deligo-contexto")).toBeNull()
  })
})
