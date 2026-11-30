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

const { cifradoPinDisponible, cifrarPinCaja, descifrarPinCaja, esPinTrivial, generarPinCaja, hashPinCaja, normalizarPinCaja, pinCoincide, CAJA_PIN_CLAVE_ENV } = await import("@/lib/caja-pin")
const { crearDetectorLectorUsb, esElementoEditable, LECTOR_USB_MIN_CARACTERES } = await import("@/lib/lector-usb")
const { crearTransporteCajaTerminal, esRutaCajaDelNegocio } = await import("@/lib/caja-terminal-fetch")
const { evaluatePasswordHash } = await import("@/lib/auth")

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

describe("T7-F2 — verificador del PIN con secreto de servidor (HKDF separado del cifrado)", () => {
  const ctx = { pinId: "pcj_1", empleadoId: "emp_1" }

  test("el hash sólo verifica con la clave: sin ella falla cerrado y el PIN solo (sin el secreto) no coincide", async () => {
    const clave = randomBytes(32).toString("base64")
    const previa = process.env[CAJA_PIN_CLAVE_ENV]
    process.env[CAJA_PIN_CLAVE_ENV] = clave
    try {
      const hash = await hashPinCaja("402917", ctx)
      expect(await pinCoincide("402917", hash, ctx)).toBe(true)
      expect(await pinCoincide("402918", hash, ctx)).toBe(false)
      // Atado al registro y al empleado.
      expect(await pinCoincide("402917", hash, { ...ctx, pinId: "pcj_2" })).toBe(false)
      expect(await pinCoincide("402917", hash, { ...ctx, empleadoId: "emp_2" })).toBe(false)
      // Probar el PIN directamente contra el hash (lo que haría quien sólo tiene la base) no funciona.
      expect((await evaluatePasswordHash("402917", hash)).valid).toBe(false)
      // Otra clave de servidor: no verifica.
      process.env[CAJA_PIN_CLAVE_ENV] = randomBytes(32).toString("base64")
      expect(await pinCoincide("402917", hash, ctx)).toBe(false)
      // Sin clave: falla cerrado (ni verifica ni genera).
      delete process.env[CAJA_PIN_CLAVE_ENV]
      expect(await pinCoincide("402917", hash, ctx)).toBe(false)
      await expect(hashPinCaja("402917", ctx)).rejects.toThrow("CAJA_PIN_SIN_CLAVE")
    } finally {
      if (previa === undefined) delete process.env[CAJA_PIN_CLAVE_ENV]
      else process.env[CAJA_PIN_CLAVE_ENV] = previa
    }
  })

  test("claves separadas por propósito: el material del cifrado no sirve como verificador ni al revés", async () => {
    const { PROPOSITO_CIFRADO, PROPOSITO_VERIFICADOR } = await import("@/lib/caja-pin")
    expect(PROPOSITO_CIFRADO).not.toBe(PROPOSITO_VERIFICADOR)
    const src = (await import("fs")).readFileSync("src/lib/caja-pin.ts", "utf8")
    expect(src).toContain('hkdfSync("sha256", maestra, HKDF_SALT, Buffer.from(proposito, "utf8"), 32)')
    expect(src).toContain("const key = derivar(PROPOSITO_CIFRADO)")
    expect(src).toContain("const key = derivar(PROPOSITO_VERIFICADOR)")
    // La clave maestra nunca se usa directamente para cifrar ni para el HMAC.
    expect(src).not.toMatch(/createCipheriv\("aes-256-gcm", maestra|createHmac\("sha256", maestra/)
  })
})

describe("T7-F2 — transporte de terminal (identidad fija por página)", () => {
  const ORIGEN = "http://localhost"
  type Llamada = { url: string; headers: Headers; body: unknown }

  function fakeFetch(respuestas: Array<Response | (() => Promise<Response>)>) {
    const llamadas: Llamada[] = []
    const fn = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      llamadas.push({ url, headers: new Headers(init?.headers), body: init?.body })
      const r = respuestas.shift()
      if (typeof r === "function") return r()
      return r ?? new Response("{}", { status: 200 })
    }
    return { fn, llamadas }
  }
  const requerida = () => new Response(JSON.stringify({ code: "CONFIRMACION_PIN_REQUERIDA", contexto: "egreso" }), { status: 403 })

  test("sólo las rutas de Caja del MISMO negocio y origen llevan el contexto y la identificación de la página", async () => {
    const f = fakeFetch([])
    const t = crearTransporteCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: "ident-A", confirmar: async () => false })
    await t.fetch("/api/operativo/caja/kiosco/ventas", { method: "POST", body: "{}" })
    await t.fetch("/api/operativo/caja/otro/ventas", { method: "POST" })
    await t.fetch("https://otro.example/api/operativo/caja/kiosco/ventas")
    await t.fetch("/api/operaciones/caja/contexto")
    expect([f.llamadas[0].headers.get("x-deligo-contexto"), f.llamadas[0].headers.get("x-deligo-identificacion")]).toEqual(["terminal", "ident-A"])
    for (const l of f.llamadas.slice(1)) expect([l.headers.get("x-deligo-contexto"), l.headers.get("x-deligo-identificacion")]).toEqual([null, null])
    expect(esRutaCajaDelNegocio("/api/operativo/caja/kiosco/", "kiosco")).toBe(true)
    expect(esRutaCajaDelNegocio("/api/operativo/caja/kiosco-2/x", "kiosco")).toBe(false)
  })

  test("la identidad se toma por VALOR: cambiar después el adaptador no cambia la identificación de nada", async () => {
    const f = fakeFetch([])
    const adaptador = { slug: "kiosco", identificacionId: "ident-A" as string | null, confirmar: async () => false }
    const t = crearTransporteCajaTerminal(f.fn, ORIGEN, adaptador)
    adaptador.identificacionId = "ident-B"
    await t.fetch("/api/operativo/caja/kiosco/ventas", { method: "POST" })
    expect(f.llamadas[0].headers.get("x-deligo-identificacion")).toBe("ident-A")
  })

  test("sin identificación (o con el transporte cerrado) las rutas de Caja NO salen: 401 local, sin red", async () => {
    const f = fakeFetch([])
    const sinId = crearTransporteCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: null, confirmar: async () => true })
    const r1 = await sinId.fetch("/api/operativo/caja/kiosco/ventas", { method: "POST", body: "{}" })
    expect([r1.status, (await r1.json()).estado]).toEqual([401, "identificacion_requerida"])
    let recargas = 0
    const t = crearTransporteCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: "ident-A", confirmar: async () => true, alCerrado: () => recargas++ })
    t.cerrar()
    const r2 = await t.fetch("/api/operativo/caja/kiosco/egresos", { method: "POST", body: "{}" })
    expect([r2.status, (await r2.json()).estado, recargas]).toEqual([401, "terminal_cerrada", 1])
    expect(f.llamadas).toHaveLength(0)
    // Lo que no es Caja del negocio sigue pasando (p. ej. el contexto de la terminal).
    await t.fetch("/api/operaciones/caja/contexto")
    expect(f.llamadas).toHaveLength(1)
  })

  test("una operación demorada de A sigue siendo de A aunque la pantalla cambie; si se cerró mientras tanto, no reintenta", async () => {
    let liberar: (r: Response) => void = () => {}
    const demorada = () => new Promise<Response>((res) => (liberar = res))
    const f = fakeFetch([demorada])
    const t = crearTransporteCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: "ident-A", confirmar: async () => true })
    const p = t.fetch("/api/operativo/caja/kiosco/ventas", { method: "POST", body: "{}" })
    await Promise.resolve()
    t.cerrar() // la Caja de A se desmontó (cambio de responsable → recarga)
    liberar(requerida())
    const r = await p
    expect(r.status).toBe(403) // sin reintento con ninguna otra identidad
    expect(f.llamadas).toHaveLength(1)
    expect(f.llamadas[0].headers.get("x-deligo-identificacion")).toBe("ident-A")
  })

  test("confirmación con PIN: se pide y se reintenta UNA vez la misma petición (mismo cuerpo, clave e identificación)", async () => {
    const f = fakeFetch([requerida(), new Response("{}", { status: 201 })])
    const pedidas: string[] = []
    const t = crearTransporteCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: "ident-A", confirmar: async (c) => (pedidas.push(c), true) })
    const res = await t.fetch("/api/operativo/caja/kiosco/egresos", { method: "POST", body: '{"importe":"100"}', headers: { "idempotency-key": "k-1" } })
    expect(res.status).toBe(201)
    expect(pedidas).toEqual(["egreso"])
    expect(f.llamadas).toHaveLength(2)
    expect(f.llamadas[1].body).toBe('{"importe":"100"}')
    expect(f.llamadas[1].headers.get("idempotency-key")).toBe("k-1")
    expect(f.llamadas[1].headers.get("x-deligo-identificacion")).toBe("ident-A")
  })

  test("sin confirmación no se reintenta", async () => {
    const f = fakeFetch([requerida()])
    const t = crearTransporteCajaTerminal(f.fn, ORIGEN, { slug: "kiosco", identificacionId: "ident-A", confirmar: async () => false })
    expect((await t.fetch("/api/operativo/caja/kiosco/egresos", { method: "POST", body: "{}" })).status).toBe(403)
    expect(f.llamadas).toHaveLength(1)
  })
})
