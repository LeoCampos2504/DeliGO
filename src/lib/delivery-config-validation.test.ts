// T7-F18-A (F-T7-20) — validación de servidor de la configuración de delivery.
import { describe, expect, test } from "bun:test"
import {
  MAX_VERTICES_ZONA_DELIVERY,
  MAX_ZONAS_DELIVERY,
  traeCamposDelivery,
  validarConfigDelivery,
  type ConfigDeliveryGuardada,
} from "@/lib/delivery-config-validation"

const cuadrado = [
  { lat: -34.6, lng: -58.4 },
  { lat: -34.6, lng: -58.3 },
  { lat: -34.5, lng: -58.3 },
  { lat: -34.5, lng: -58.4 },
]
const monio = [
  { lat: -34.6, lng: -58.4 },
  { lat: -34.5, lng: -58.3 },
  { lat: -34.5, lng: -58.4 },
  { lat: -34.6, lng: -58.3 },
]
const zona = (extra: Record<string, unknown> = {}) => ({ id: "zona-1", nombre: "Centro", precio: 500, color: "#f00", puntos: cuadrado, ...extra })

const guardadaVacia: ConfigDeliveryGuardada = {
  zonasDelivery: "[]",
  deliveryMode: "",
  precioDelivery: 0,
  precioDeliveryDefault: 0,
  zonaDeliveryActiva: false,
}

describe("T7-F18-A — traeCamposDelivery", () => {
  test("sólo los cinco campos de delivery", () => {
    expect(traeCamposDelivery({ nombre: "x" })).toBe(false)
    expect(traeCamposDelivery({ deliveryMode: "simple" })).toBe(true)
    expect(traeCamposDelivery({ zonaDeliveryActiva: false })).toBe(true)
    expect(traeCamposDelivery({ precioDeliveryDefault: 0 })).toBe(true)
  })
})

describe("T7-F18-A — configuraciones válidas (lo que envía el panel)", () => {
  test("modo simple con precio", () => {
    expect(validarConfigDelivery({ deliveryMode: "simple", precioDelivery: 350, zonasDelivery: [], zonaDeliveryActiva: false }, guardadaVacia)).toEqual({ ok: true })
  })
  test("modo experto con una zona válida", () => {
    expect(validarConfigDelivery({ deliveryMode: "expert", precioDelivery: 0, zonasDelivery: [zona()], zonaDeliveryActiva: true }, guardadaVacia)).toEqual({ ok: true })
  })
  test("zonas en borrador (0–2 puntos) se aceptan, como hoy", () => {
    expect(validarConfigDelivery({ zonasDelivery: [zona({ puntos: [] }), zona({ id: "b", puntos: cuadrado.slice(0, 2) })] }, guardadaVacia)).toEqual({ ok: true })
  })
  test("zona sin precio o con precio nulo (la autoridad usa el predeterminado)", () => {
    expect(validarConfigDelivery({ zonasDelivery: [zona({ precio: undefined }), zona({ id: "z2", precio: null })] }, guardadaVacia)).toEqual({ ok: true })
  })
  test("modo vacío y precio 0 son válidos", () => {
    expect(validarConfigDelivery({ deliveryMode: "", precioDelivery: 0, precioDeliveryDefault: 0 }, guardadaVacia)).toEqual({ ok: true })
  })
  test("sin límite comercial de distancia: una zona de 100 km es válida (delivery independiente de la cobertura)", () => {
    const grande = [{ lat: -34, lng: -59 }, { lat: -34, lng: -58 }, { lat: -35, lng: -58 }, { lat: -35, lng: -59 }]
    expect(validarConfigDelivery({ zonasDelivery: [zona({ puntos: grande })] }, guardadaVacia)).toEqual({ ok: true })
  })
})

describe("T7-F18-A — rechazos", () => {
  const casos: Array<[string, Record<string, unknown>, RegExp]> = [
    ["modo desconocido", { deliveryMode: "turbo" }, /Modo de delivery inválido/],
    ["modo no string", { deliveryMode: 1 }, /Modo de delivery inválido/],
    ["precio negativo", { precioDelivery: -1 }, /mayor o igual a 0/],
    ["precio string", { precioDelivery: "100" }, /mayor o igual a 0/],
    ["precio predeterminado no finito", { precioDeliveryDefault: Number.POSITIVE_INFINITY }, /mayor o igual a 0/],
    ["precio NaN", { precioDeliveryDefault: Number.NaN }, /mayor o igual a 0/],
    ["zonaDeliveryActiva string", { zonaDeliveryActiva: "true" }, /true o false/],
    ["zonas no lista", { zonasDelivery: { a: 1 } }, /deben ser una lista/],
    ["zona no objeto", { zonasDelivery: [3] }, /formato válido/],
    ["zona sin lista de puntos", { zonasDelivery: [zona({ puntos: "x" })] }, /deben ser una lista/],
    ["precio de zona negativo", { zonasDelivery: [zona({ precio: -5 })] }, /"Centro" tiene un precio inválido/],
    ["precio de zona string", { zonasDelivery: [zona({ precio: "5" })] }, /precio inválido/],
    ["nombre no string", { zonasDelivery: [zona({ nombre: 3 })] }, /nombre inválido/],
    ["nombre demasiado largo", { zonasDelivery: [zona({ nombre: "x".repeat(101) })] }, /nombre inválido/],
    ["coordenada fuera de rango", { zonasDelivery: [zona({ puntos: [{ lat: 95, lng: 0 }, ...cuadrado] })] }, /coordenadas inválidas/],
    ["coordenada string en borrador", { zonasDelivery: [zona({ puntos: [{ lat: "1", lng: 2 }] })] }, /coordenadas inválidas/],
    ["polígono cruzado (moño)", { zonasDelivery: [zona({ puntos: monio })] }, /lados que se cruzan/],
    ["polígono colineal", { zonasDelivery: [zona({ puntos: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 0, lng: 2 }] })] }, /no forma un área/],
  ]
  for (const [nombre, body, esperado] of casos) {
    test(nombre, () => {
      const r = validarConfigDelivery(body, guardadaVacia)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error).toMatch(esperado)
    })
  }

  test(`más de ${MAX_VERTICES_ZONA_DELIVERY} vértices en una zona nueva`, () => {
    const puntos = Array.from({ length: MAX_VERTICES_ZONA_DELIVERY + 1 }, (_, i) => ({
      lat: -34.6 + 0.05 * Math.cos((2 * Math.PI * i) / (MAX_VERTICES_ZONA_DELIVERY + 1)),
      lng: -58.4 + 0.05 * Math.sin((2 * Math.PI * i) / (MAX_VERTICES_ZONA_DELIVERY + 1)),
    }))
    const r = validarConfigDelivery({ zonasDelivery: [zona({ puntos })] }, guardadaVacia)
    expect(r).toEqual({ ok: false, error: `La zona "Centro" admite como máximo ${MAX_VERTICES_ZONA_DELIVERY} puntos` })
  })

  test(`más de ${MAX_ZONAS_DELIVERY} zonas nuevas`, () => {
    const zonas = Array.from({ length: MAX_ZONAS_DELIVERY + 1 }, (_, i) => zona({ id: `z${i}` }))
    const r = validarConfigDelivery({ zonasDelivery: zonas }, guardadaVacia)
    expect(r.ok).toBe(false)
  })

  test("sin configuración guardada (negocio inexistente) también se valida", () => {
    expect(validarConfigDelivery({ precioDelivery: -1 }, null).ok).toBe(false)
  })
})

describe("T7-F18-A — compatibilidad con configuraciones históricas (lo idéntico a lo guardado nunca se rechaza)", () => {
  const legado: ConfigDeliveryGuardada = {
    zonasDelivery: JSON.stringify([zona({ puntos: monio, precio: -10 }), { nombre: "rara", puntos: [{ lat: "1", lng: 2 }] }]),
    deliveryMode: "turbo",
    precioDelivery: -50,
    precioDeliveryDefault: -1,
    zonaDeliveryActiva: true,
  }

  test("reenviar la configuración guardada completa (aunque sea imperfecta) se acepta", () => {
    const body = {
      zonasDelivery: JSON.parse(legado.zonasDelivery),
      deliveryMode: "turbo",
      precioDelivery: -50,
      precioDeliveryDefault: -1,
      zonaDeliveryActiva: true,
    }
    expect(validarConfigDelivery(body, legado)).toEqual({ ok: true })
  })

  test("el orden de las claves de una zona no importa", () => {
    const [z0, z1] = JSON.parse(legado.zonasDelivery) as Array<Record<string, unknown>>
    const reordenada = Object.fromEntries(Object.entries(z0).reverse())
    expect(validarConfigDelivery({ zonasDelivery: [reordenada, z1] }, legado)).toEqual({ ok: true })
  })

  test("agregar una zona nueva válida conservando las antiguas imperfectas se acepta", () => {
    const zonas = [...JSON.parse(legado.zonasDelivery), zona({ id: "nueva" })]
    expect(validarConfigDelivery({ zonasDelivery: zonas }, legado)).toEqual({ ok: true })
  })

  test("modificar una zona antigua la somete a la validación completa", () => {
    const [z0, z1] = JSON.parse(legado.zonasDelivery) as Array<Record<string, unknown>>
    const r = validarConfigDelivery({ zonasDelivery: [{ ...z0, precio: 100 }, z1] }, legado)
    expect(r).toEqual({ ok: false, error: 'La zona "Centro" tiene lados que se cruzan entre sí' })
  })

  test("cambiar un precio guardado inválido por otro inválido se rechaza; por uno válido se acepta", () => {
    expect(validarConfigDelivery({ precioDelivery: -60 }, legado).ok).toBe(false)
    expect(validarConfigDelivery({ precioDelivery: 100 }, legado)).toEqual({ ok: true })
  })

  test("JSON guardado ilegible: lo nuevo se valida normalmente", () => {
    const roto = { ...guardadaVacia, zonasDelivery: "{roto" }
    expect(validarConfigDelivery({ zonasDelivery: [zona()] }, roto)).toEqual({ ok: true })
    expect(validarConfigDelivery({ zonasDelivery: [zona({ puntos: monio })] }, roto).ok).toBe(false)
  })
})

describe("F-T7-24 — la excepción histórica cuenta ocurrencias: conservar sí, multiplicar no", () => {
  const guardar = (zonas: unknown[]): ConfigDeliveryGuardada => ({ ...guardadaVacia, deliveryMode: "expert", zonaDeliveryActiva: true, zonasDelivery: JSON.stringify(zonas) })
  const invalida = zona({ id: "vieja", nombre: "Vieja", puntos: monio })
  const valida = zona({ id: "ok" })
  const historicasMas50 = Array.from({ length: MAX_ZONAS_DELIVERY + 5 }, (_, i) => zona({ id: `h${i}` }))
  const limite = { ok: false, error: `Se admiten como máximo ${MAX_ZONAS_DELIVERY} zonas de delivery` }

  test("una zona válida existente repetida 60 veces → rechazo por el máximo", () => {
    const r = validarConfigDelivery({ zonasDelivery: Array.from({ length: 60 }, () => valida) }, guardar([valida]))
    expect(r).toEqual(limite)
  })

  test("una zona histórica inválida repetida varias veces → rechazo (la copia adicional se valida completa)", () => {
    const r = validarConfigDelivery({ zonasDelivery: [invalida, invalida, invalida] }, guardar([invalida]))
    expect(r).toEqual({ ok: false, error: 'La zona "Vieja" tiene lados que se cruzan entre sí' })
  })

  test("configuración histórica inválida idéntica → aceptación", () => {
    expect(validarConfigDelivery({ zonasDelivery: [invalida, valida] }, guardar([invalida, valida]))).toEqual({ ok: true })
  })

  test("duplicados ya guardados sin aumentar sus ocurrencias → aceptación (también reordenados o con claves reordenadas)", () => {
    const guardada = guardar([invalida, invalida, valida])
    expect(validarConfigDelivery({ zonasDelivery: [invalida, invalida, valida] }, guardada)).toEqual({ ok: true })
    const claves = Object.fromEntries(Object.entries(invalida).reverse())
    expect(validarConfigDelivery({ zonasDelivery: [valida, claves, invalida] }, guardada)).toEqual({ ok: true })
    expect(validarConfigDelivery({ zonasDelivery: [invalida, valida] }, guardada)).toEqual({ ok: true })
  })

  test("duplicados ya guardados con una ocurrencia más → rechazo", () => {
    const r = validarConfigDelivery({ zonasDelivery: [invalida, invalida, invalida, valida] }, guardar([invalida, invalida, valida]))
    expect(r.ok).toBe(false)
  })

  test(`configuración histórica de más de ${MAX_ZONAS_DELIVERY} zonas sin cambios → aceptación`, () => {
    expect(validarConfigDelivery({ zonasDelivery: historicasMas50 }, guardar(historicasMas50))).toEqual({ ok: true })
  })

  test(`reducir una configuración histórica de más de ${MAX_ZONAS_DELIVERY} zonas → aceptación (aunque siga por encima y cambie el orden)`, () => {
    const guardada = guardar(historicasMas50)
    expect(validarConfigDelivery({ zonasDelivery: historicasMas50.slice(0, MAX_ZONAS_DELIVERY + 2) }, guardada)).toEqual({ ok: true })
    expect(validarConfigDelivery({ zonasDelivery: [...historicasMas50].reverse().slice(1) }, guardada)).toEqual({ ok: true })
    expect(validarConfigDelivery({ zonasDelivery: historicasMas50.slice(0, 10) }, guardada)).toEqual({ ok: true })
  })

  test(`aumentar una configuración histórica de más de ${MAX_ZONAS_DELIVERY} zonas → rechazo (zona nueva, copia repetida o reemplazo)`, () => {
    const guardada = guardar(historicasMas50)
    expect(validarConfigDelivery({ zonasDelivery: [...historicasMas50, zona({ id: "nueva" })] }, guardada)).toEqual(limite)
    expect(validarConfigDelivery({ zonasDelivery: [...historicasMas50, historicasMas50[0]] }, guardada)).toEqual(limite)
    expect(validarConfigDelivery({ zonasDelivery: [...historicasMas50.slice(1), zona({ id: "reemplazo" })] }, guardada)).toEqual(limite)
  })

  test(`configuraciones válidas nuevas dentro del límite → aceptación (exactamente ${MAX_ZONAS_DELIVERY})`, () => {
    const zonas = Array.from({ length: MAX_ZONAS_DELIVERY }, (_, i) => zona({ id: `n${i}` }))
    expect(validarConfigDelivery({ zonasDelivery: zonas }, guardadaVacia)).toEqual({ ok: true })
    expect(validarConfigDelivery({ zonasDelivery: zonas }, guardar([valida]))).toEqual({ ok: true })
  })

  test("el validador no reordena ni normaliza: sólo responde ok/error", () => {
    const enviadas = [valida, invalida]
    const copia = JSON.stringify(enviadas)
    validarConfigDelivery({ zonasDelivery: enviadas }, guardar([invalida, valida]))
    expect(JSON.stringify(enviadas)).toBe(copia)
  })
})
