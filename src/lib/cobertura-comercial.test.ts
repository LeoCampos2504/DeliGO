/// <reference types="bun-types" />

// T7-F18-B/C/D — autoridad pura de cobertura comercial y primitivas de geo.ts.
import { describe, expect, test } from "bun:test"
import {
  distanciaAlBordeMetros,
  generarPoligonoCircular,
  haversineDistanceMeters,
  normalizarPoligono,
  pointInPolygon,
  puntoDestino,
  validarPoligono,
  type GeoPoint,
} from "@/lib/geo"
import { resolveDeliveryQuote, resolveDeliveryQuoteConOrigen, tieneZonasActivas } from "@/lib/delivery-coverage"
import {
  ADAPTACION_DIAS,
  COBERTURA_DISTANCIA_MAX_METROS,
  COBERTURA_PRECISION_MAX_METROS,
  COBERTURA_PREFILTRO_METROS,
  COBERTURA_RADIO_METROS,
  COBERTURA_VERTICES_AUTOMATICOS,
  autorizarPedido,
  clasificarCambioUbicacion,
  codigoRechazoCobertura,
  diasEfectivosObserve,
  estadoAdaptacion,
  evaluarExploracion,
  evaluarLecturaGps,
  evaluarPunto,
  mapearErrorGeolocalizacion,
  ocultoPorAdaptacion,
  poligonoAutomatico,
  puntoEnCobertura,
  resolverCobertura,
  transicionPermitida,
  validarCoberturaPersonalizada,
  type RegistroCambioUbicacion,
} from "@/lib/cobertura-comercial"

const CENTRO: GeoPoint = { lat: -34.6037, lng: -58.3816 }
const DIA = 24 * 60 * 60 * 1000

function cuadrado(centro: GeoPoint, ladoGrados: number): GeoPoint[] {
  const h = ladoGrados / 2
  return [
    { lat: centro.lat - h, lng: centro.lng - h },
    { lat: centro.lat - h, lng: centro.lng + h },
    { lat: centro.lat + h, lng: centro.lng + h },
    { lat: centro.lat + h, lng: centro.lng - h },
  ]
}

function negocioConfirmado(poligono: GeoPoint[] | null = null) {
  return {
    lat: CENTRO.lat,
    lng: CENTRO.lng,
    ubicacionCalibradaEn: new Date("2026-12-01T00:00:00Z"),
    coberturaPoligono: poligono ? JSON.stringify(poligono) : null,
  }
}

describe("geo.ts — primitivas de cobertura", () => {
  test("puntoDestino recorre exactamente la distancia pedida (haversine)", () => {
    for (const rumbo of [0, 45, 90, 180, 271.3]) {
      const p = puntoDestino(CENTRO, 10000, rumbo)
      expect(Math.abs(haversineDistanceMeters(CENTRO.lat, CENTRO.lng, p.lat, p.lng) - 10000)).toBeLessThan(0.01)
    }
  })

  test("distanciaAlBordeMetros: sobre un lado y sobre un vértice ≈ 0; fuera, distancia al lado", () => {
    const sq = cuadrado(CENTRO, 0.01)
    expect(distanciaAlBordeMetros(sq[0], sq)).toBeLessThan(1e-6)
    const medioLado = { lat: sq[0].lat, lng: (sq[0].lng + sq[1].lng) / 2 }
    expect(distanciaAlBordeMetros(medioLado, sq)).toBeLessThan(1e-6)
    const fuera = { lat: sq[0].lat - 0.001, lng: medioLado.lng }
    expect(Math.abs(distanciaAlBordeMetros(fuera, sq) - 111.19)).toBeLessThan(0.5)
  })

  test("normalizarPoligono redondea a 6 decimales y descarta duplicados y cierre", () => {
    const n = normalizarPoligono([
      { lat: -34.12345649, lng: -58.1 },
      { lat: -34.1234567, lng: -58.1 },
      { lat: -34.2, lng: -58.2 },
      { lat: -34.2, lng: -58.0 },
      { lat: -34.12345649, lng: -58.1 },
    ])
    expect(n).toEqual([
      { lat: -34.123456, lng: -58.1 },
      { lat: -34.123457, lng: -58.1 },
      { lat: -34.2, lng: -58.2 },
      { lat: -34.2, lng: -58 },
    ])
  })
})

describe("Cobertura automática D2/D12 en todo el rango de Argentina", () => {
  const centros: GeoPoint[] = []
  for (let lat = -21.8; lat >= -55.1; lat -= 3.3) {
    for (let lng = -73.6; lng <= -53.6; lng += 5) centros.push({ lat, lng })
  }
  test(`${centros.length} centros: 32 vértices, polígono válido, ≤ 10 km + 1 m (≤ 20 km), centro dentro con margen`, () => {
    for (const c of centros) {
      const p = poligonoAutomatico(c)
      expect(p).toHaveLength(COBERTURA_VERTICES_AUTOMATICOS)
      expect(validarPoligono(p, { maxVertices: 100 }).ok).toBe(true)
      for (const v of p) {
        const d = haversineDistanceMeters(c.lat, c.lng, v.lat, v.lng)
        expect(d).toBeLessThanOrEqual(COBERTURA_RADIO_METROS + 1)
        expect(d).toBeLessThanOrEqual(COBERTURA_DISTANCIA_MAX_METROS)
      }
      expect(pointInPolygon(c.lat, c.lng, p)).toBe(true)
      expect(distanciaAlBordeMetros(c, p)).toBeGreaterThan(9900)
      expect(validarCoberturaPersonalizada(p, c).ok).toBe(true)
    }
  })

  test("pérdida máxima hacia adentro ≤ 48,2 m (polígono inscripto)", () => {
    const p = generarPoligonoCircular(CENTRO, COBERTURA_RADIO_METROS, 32)
    const medio = { lat: (p[0].lat + p[1].lat) / 2, lng: (p[0].lng + p[1].lng) / 2 }
    const d = haversineDistanceMeters(CENTRO.lat, CENTRO.lng, medio.lat, medio.lng)
    expect(COBERTURA_RADIO_METROS - d).toBeLessThan(48.2)
    expect(COBERTURA_RADIO_METROS - d).toBeGreaterThan(47.5)
  })
})

describe("Convención de borde comercial (incluido, 1 m) y prefiltro", () => {
  const sq = cuadrado(CENTRO, 0.1)
  test("sobre el lado y sobre el vértice = dentro, en cualquier orientación", () => {
    const lados = [sq, [...sq].reverse()]
    for (const pol of lados) {
      for (const v of sq) expect(puntoEnCobertura(v, pol)).toBe(true)
      expect(puntoEnCobertura({ lat: sq[2].lat, lng: CENTRO.lng }, pol)).toBe(true) // lado norte (semiabierto lo daría fuera)
      expect(puntoEnCobertura({ lat: CENTRO.lat, lng: sq[1].lng }, pol)).toBe(true) // lado este
    }
  })
  test("0,9 m fuera = dentro; 1,5 m fuera = fuera (la tolerancia no depende del GPS)", () => {
    const metrosAGradLat = 1 / 111195
    expect(puntoEnCobertura({ lat: sq[2].lat + 0.9 * metrosAGradLat, lng: CENTRO.lng }, sq)).toBe(true)
    expect(puntoEnCobertura({ lat: sq[2].lat + 1.5 * metrosAGradLat, lng: CENTRO.lng }, sq)).toBe(false)
  })
  test("prefiltro coherente: ningún punto a ≤ 20 km del centro se descarta sin evaluar el polígono", () => {
    const cobertura = resolverCobertura(negocioConfirmado())
    const lejos = puntoDestino(CENTRO, COBERTURA_PREFILTRO_METROS + 10, 30)
    expect(evaluarPunto(cobertura, lejos).estado).toBe("fuera")
    const dentro = puntoDestino(CENTRO, 9000, 77)
    expect(evaluarPunto(cobertura, dentro).estado).toBe("dentro")
    const fueraCerca = puntoDestino(CENTRO, 10100, 77)
    expect(evaluarPunto(cobertura, fueraCerca).estado).toBe("fuera")
  })
})

describe("Cobertura personalizada (D2 20 km, D13 interior estricto)", () => {
  test("válida → normalizada a 6 decimales", () => {
    const r = validarCoberturaPersonalizada([...cuadrado(CENTRO, 0.1), cuadrado(CENTRO, 0.1)[0]], CENTRO)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.poligono).toHaveLength(4)
  })
  test("vértice a 20 000 m se acepta; a 20 001 m se rechaza con índice", () => {
    const base = [puntoDestino(CENTRO, 5000, 200), puntoDestino(CENTRO, 5000, 160)]
    const enLimite = validarCoberturaPersonalizada([...base, puntoDestino(CENTRO, 19999.8, 0)], CENTRO)
    expect(enLimite.ok).toBe(true)
    const fuera = validarCoberturaPersonalizada([...base, puntoDestino(CENTRO, 20001, 0)], CENTRO)
    expect(fuera).toMatchObject({ ok: false, motivo: "vertice_fuera_de_limite", indice: 2 })
  })
  test("negocio fuera o sobre el borde → negocio_fuera", () => {
    const desplazado = cuadrado({ lat: CENTRO.lat + 0.08, lng: CENTRO.lng }, 0.1)
    expect(validarCoberturaPersonalizada(desplazado, CENTRO)).toMatchObject({ ok: false, motivo: "negocio_fuera" })
    const conVertice = [CENTRO, puntoDestino(CENTRO, 3000, 10), puntoDestino(CENTRO, 3000, 80)]
    expect(validarCoberturaPersonalizada(conVertice, CENTRO)).toMatchObject({ ok: false, motivo: "negocio_fuera" })
  })
  test("autointersección, pocos vértices, demasiados, coordenadas inválidas", () => {
    const sq = cuadrado(CENTRO, 0.1)
    expect(validarCoberturaPersonalizada([sq[0], sq[2], sq[1], sq[3]], CENTRO)).toMatchObject({ motivo: "autointersectado" })
    expect(validarCoberturaPersonalizada(sq.slice(0, 2), CENTRO)).toMatchObject({ motivo: "vertices_insuficientes" })
    const muchos = generarPoligonoCircular(CENTRO, 5000, 101)
    expect(validarCoberturaPersonalizada(muchos, CENTRO)).toMatchObject({ motivo: "demasiados_vertices" })
    expect(validarCoberturaPersonalizada([{ lat: "x", lng: 1 }, ...sq], CENTRO)).toMatchObject({ motivo: "coordenada_invalida" })
    expect(validarCoberturaPersonalizada("nope", CENTRO)).toMatchObject({ motivo: "no_es_lista" })
  })
  test("polígono guardado ilegible → configurada e inválida (fail-closed, nunca se reemplaza)", () => {
    const c = resolverCobertura({ ...negocioConfirmado(), coberturaPoligono: "{roto" })
    expect(c).toMatchObject({ configurada: true, invalida: true })
    expect(evaluarPunto(c, CENTRO).estado).toBe("fuera")
  })
  test("sin ubicación confirmada → sin configurar (nunca se infiere de coordenadas sin confirmar)", () => {
    expect(resolverCobertura({ ...negocioConfirmado(), ubicacionCalibradaEn: null })).toEqual({ configurada: false })
    expect(resolverCobertura({ ...negocioConfirmado(), lat: null })).toEqual({ configurada: false })
  })
})

describe("Lectura GPS (§7, revisión §2.3)", () => {
  const ok = { lat: -34.6, lng: -58.4, accuracy: 30, capturadaEn: 1_000_000, enviadaEn: 1_005_000 }
  test("válida", () => expect(evaluarLecturaGps(ok, undefined)).toMatchObject({ lectura: "valida", precisionMetros: 30 }))
  test("precisión 200 se acepta; 200,1 imprecisa", () => {
    expect(evaluarLecturaGps({ ...ok, accuracy: COBERTURA_PRECISION_MAX_METROS }, null).lectura).toBe("valida")
    expect(evaluarLecturaGps({ ...ok, accuracy: 200.1 }, null).lectura).toBe("imprecisa")
  })
  test("antigüedad 120 000 ms se acepta; 120 001 vencida; negativa vencida", () => {
    expect(evaluarLecturaGps({ ...ok, enviadaEn: ok.capturadaEn + 120_000 }, null).lectura).toBe("valida")
    expect(evaluarLecturaGps({ ...ok, enviadaEn: ok.capturadaEn + 120_001 }, null).lectura).toBe("vencida")
    expect(evaluarLecturaGps({ ...ok, enviadaEn: ok.capturadaEn - 1 }, null).lectura).toBe("vencida")
  })

  test("la demora adicional agota la vigencia sin comparar relojes de cliente y servidor", () => {
    const conEspera = { ...ok, enviadaEn: ok.capturadaEn + 119_999 }
    expect(evaluarLecturaGps(conEspera, null, 1).lectura).toBe("valida")
    expect(evaluarLecturaGps(conEspera, null, 2).lectura).toBe("vencida")
  })
  test("inválidas: (0,0), fuera de rango, no numéricos, precisión ≤ 0 o ausente, marcas ausentes o no finitas", () => {
    for (const malo of [
      { ...ok, lat: 0, lng: 0 },
      { ...ok, lat: 91 },
      { ...ok, lng: "1" },
      { ...ok, accuracy: 0 },
      { ...ok, accuracy: undefined },
      { ...ok, accuracy: Number.NaN },
      { ...ok, capturadaEn: undefined },
      { ...ok, enviadaEn: Number.POSITIVE_INFINITY },
      "texto",
      [1, 2],
    ]) {
      expect(evaluarLecturaGps(malo, null).lectura).toBe("invalida")
    }
  })
  test("errores del cliente y ausencia", () => {
    expect(evaluarLecturaGps(undefined, "denegado").lectura).toBe("denegado")
    expect(evaluarLecturaGps(null, "timeout").lectura).toBe("timeout")
    expect(evaluarLecturaGps(undefined, "otra-cosa").lectura).toBe("ausente")
    expect(evaluarLecturaGps(undefined, undefined).lectura).toBe("ausente")
  })
  test("mapeo de los códigos del helper existente", () => {
    expect(mapearErrorGeolocalizacion("denied")).toBe("denegado")
    expect(mapearErrorGeolocalizacion("timeout")).toBe("timeout")
    expect(mapearErrorGeolocalizacion("unavailable")).toBe("no_disponible")
    expect(mapearErrorGeolocalizacion("unsupported")).toBe("no_soportado")
  })
})

describe("Adaptación P1 y modos", () => {
  const inicio = new Date("2026-12-10T00:00:00Z")
  test("vence a los 14 días del inicio global; negocio nuevo, desde su alta", () => {
    const viejo = estadoAdaptacion({ inicio, negocioCreadoEn: new Date("2025-01-01Z"), ahora: new Date(inicio.getTime() + ADAPTACION_DIAS * DIA - 1) })
    expect(viejo.vencida).toBe(false)
    expect(estadoAdaptacion({ inicio, negocioCreadoEn: new Date("2025-01-01Z"), ahora: new Date(inicio.getTime() + ADAPTACION_DIAS * DIA) }).vencida).toBe(true)
    const nuevo = estadoAdaptacion({ inicio, negocioCreadoEn: new Date("2026-12-20T00:00:00Z"), ahora: new Date("2027-01-02T00:00:00Z") })
    expect(nuevo.vencida).toBe(false)
    expect(estadoAdaptacion({ inicio: null, negocioCreadoEn: new Date(), ahora: new Date() })).toEqual({ iniciada: false, vence: null, vencida: false })
  })
  test("ocultar del listado sólo en ENFORCE, sin confirmar y vencido", () => {
    const vencida = { iniciada: true, vence: new Date(0), vencida: true }
    expect(ocultoPorAdaptacion({ modo: "ENFORCE", confirmada: false, adaptacion: vencida })).toBe(true)
    expect(ocultoPorAdaptacion({ modo: "OBSERVE", confirmada: false, adaptacion: vencida })).toBe(false)
    expect(ocultoPorAdaptacion({ modo: "OFF", confirmada: false, adaptacion: vencida })).toBe(false)
    expect(ocultoPorAdaptacion({ modo: "ENFORCE", confirmada: true, adaptacion: vencida })).toBe(false)
  })
  test("transiciones: OFF→ENFORCE prohibida; vuelta a OBSERVE siempre", () => {
    expect(transicionPermitida("OFF", "ENFORCE")).toBe(false)
    expect(transicionPermitida("OFF", "OBSERVE")).toBe(true)
    expect(transicionPermitida("ENFORCE", "OBSERVE")).toBe(true)
    expect(transicionPermitida("OBSERVE", "ENFORCE")).toBe(true)
  })
  test("días efectivos de OBSERVE: suma sólo los tramos en OBSERVE", () => {
    const t0 = new Date("2026-12-01T00:00:00Z").getTime()
    const historial = [
      { fecha: new Date(t0), hasta: "OBSERVE" as const },
      { fecha: new Date(t0 + 3 * DIA), hasta: "OFF" as const },
      { fecha: new Date(t0 + 5 * DIA), hasta: "OBSERVE" as const },
    ]
    expect(diasEfectivosObserve(historial, new Date(t0 + 8 * DIA))).toBeCloseTo(6, 6)
    expect(diasEfectivosObserve(historial, new Date(t0 + 9 * DIA))).toBeCloseTo(7, 6)
  })
  test("exploración: sin configurar en plazo / sin adaptar vencido / dentro / fuera", () => {
    const enPlazo = { iniciada: true, vence: new Date(Date.now() + DIA), vencida: false }
    const vencida = { iniciada: true, vence: new Date(0), vencida: true }
    expect(evaluarExploracion({ cobertura: { configurada: false }, adaptacion: enPlazo, punto: CENTRO })).toBe("sin_configurar")
    expect(evaluarExploracion({ cobertura: { configurada: false }, adaptacion: vencida, punto: CENTRO })).toBe("sin_adaptar")
    const c = resolverCobertura(negocioConfirmado())
    expect(evaluarExploracion({ cobertura: c, adaptacion: vencida, punto: CENTRO })).toBe("dentro")
    expect(evaluarExploracion({ cobertura: c, adaptacion: vencida, punto: puntoDestino(CENTRO, 15000, 0) })).toBe("fuera")
  })
})

describe("autorizarPedido (§9 bis): modo × método × lectura × punto × destino × origen × plazo", () => {
  const cobertura = resolverCobertura(negocioConfirmado())
  const enPlazo = { iniciada: true, vence: new Date(Date.now() + DIA), vencida: false }
  const vencida = { iniciada: true, vence: new Date(0), vencida: true }
  const lectura = (p: GeoPoint, accuracy = 20) =>
    evaluarLecturaGps({ lat: p.lat, lng: p.lng, accuracy, capturadaEn: 1, enviadaEn: 2 }, null)
  const dentro = puntoDestino(CENTRO, 3000, 45)
  const fuera = puntoDestino(CENTRO, 12000, 45)

  test("OFF no aplica nunca", () => {
    expect(autorizarPedido({ modo: "OFF", metodo: "retiro", cobertura, adaptacion: vencida, lectura: evaluarLecturaGps(null, "denegado"), destino: null, origenDelivery: null })).toEqual({ aplica: false })
  })

  for (const modo of ["OBSERVE", "ENFORCE"] as const) {
    const rechazo = modo === "ENFORCE" ? "rechazado" : "habria_rechazado"
    test(`${modo}: retiro dentro permitido; fuera ${rechazo}; GPS denegado ${rechazo}`, () => {
      expect(autorizarPedido({ modo, metodo: "retiro", cobertura, adaptacion: enPlazo, lectura: lectura(dentro), destino: null, origenDelivery: null })).toMatchObject({ resultado: "permitido", motivo: "ok" })
      expect(autorizarPedido({ modo, metodo: "retiro", cobertura, adaptacion: enPlazo, lectura: lectura(fuera), destino: null, origenDelivery: null })).toMatchObject({ resultado: rechazo, motivo: "cliente_fuera" })
      expect(autorizarPedido({ modo, metodo: "retiro", cobertura, adaptacion: enPlazo, lectura: evaluarLecturaGps(null, "denegado"), destino: null, origenDelivery: null })).toMatchObject({ resultado: rechazo, motivo: "gps_denegado" })
      expect(autorizarPedido({ modo, metodo: "retiro", cobertura, adaptacion: enPlazo, lectura: evaluarLecturaGps(undefined, undefined), destino: null, origenDelivery: null })).toMatchObject({ resultado: rechazo, motivo: "gps_ausente" })
      expect(autorizarPedido({ modo, metodo: "retiro", cobertura, adaptacion: enPlazo, lectura: lectura(dentro, 250), destino: null, origenDelivery: null })).toMatchObject({ resultado: rechazo, motivo: "gps_imprecisa" })
    })
    test(`${modo}: delivery simple / sin zonas exige destino en la cobertura; con zonas (incl. fuera_de_zonas) no`, () => {
      for (const origen of ["simple", "predeterminado_sin_zonas"] as const) {
        expect(autorizarPedido({ modo, metodo: "domicilio", cobertura, adaptacion: enPlazo, lectura: lectura(dentro), destino: fuera, origenDelivery: origen })).toMatchObject({ resultado: rechazo, motivo: "destino_fuera_cobertura" })
        expect(autorizarPedido({ modo, metodo: "domicilio", cobertura, adaptacion: enPlazo, lectura: lectura(dentro), destino: dentro, origenDelivery: origen })).toMatchObject({ resultado: "permitido" })
      }
      expect(autorizarPedido({ modo, metodo: "domicilio", cobertura, adaptacion: enPlazo, lectura: lectura(dentro), destino: fuera, origenDelivery: "zona" })).toMatchObject({ resultado: "permitido" })
    })
    test(`${modo}: negocio sin confirmar — en plazo permitido; vencido ${rechazo}`, () => {
      expect(autorizarPedido({ modo, metodo: "retiro", cobertura: { configurada: false }, adaptacion: enPlazo, lectura: evaluarLecturaGps(null, "denegado"), destino: null, origenDelivery: null })).toMatchObject({ resultado: "permitido", motivo: "en_plazo" })
      expect(autorizarPedido({ modo, metodo: "retiro", cobertura: { configurada: false }, adaptacion: vencida, lectura: lectura(dentro), destino: null, origenDelivery: null })).toMatchObject({ resultado: rechazo, motivo: "negocio_sin_adaptar" })
    })
  }

  test("códigos de rechazo estables", () => {
    expect(codigoRechazoCobertura("gps_denegado")).toBe("COBERTURA_GPS_DENEGADO")
    expect(codigoRechazoCobertura("cliente_fuera")).toBe("COBERTURA_CLIENTE_FUERA")
    expect(codigoRechazoCobertura("destino_fuera_cobertura")).toBe("COBERTURA_DESTINO_FUERA")
    expect(codigoRechazoCobertura("negocio_sin_adaptar")).toBe("COBERTURA_NEGOCIO_SIN_ADAPTAR")
  })
})

describe("Cambios de ubicación acumulativos (§13, revisión §2.6)", () => {
  function secuencia(pasos: number[], previos: RegistroCambioUbicacion[] = []) {
    const registros = [...previos]
    const tipos: string[] = []
    for (const paso of pasos) {
      const c = clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: paso, registrosVentana: registros })
      tipos.push(c.tipo)
      if (c.tipo === "correccion" || c.tipo === "cambio") registros.push({ tipo: c.tipo, distanciaMetros: c.distanciaMetros })
    }
    return { tipos, registros }
  }
  test("primera calibración no cuenta", () => {
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: false, distanciaMetros: 99999, registrosVentana: [] })).toMatchObject({ tipo: "calibracion_inicial", distanciaMetros: null })
  })
  test("< 1 m es sin cambio (no consume ni deja derivar)", () => {
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 0.99, registrosVentana: [] }).tipo).toBe("sin_cambio")
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 0, registrosVentana: [] }).tipo).toBe("sin_cambio")
  })
  test("ejemplo del operador: 10 × 400 m", () => {
    const { tipos } = secuencia(Array(10).fill(400))
    expect(tipos).toEqual(["correccion", "cambio", "cambio", "cambio", ...Array(6).fill("limite_alcanzado")])
  })
  test("correcciones: total en la ventana ≤ 500 m; el paso que lo supera consume un cambio", () => {
    expect(secuencia([300, 200, 1]).tipos).toEqual(["correccion", "correccion", "cambio"])
    expect(secuencia([300, 300]).tipos).toEqual(["correccion", "cambio"])
  })
  test("el redondeo hacia arriba impide eludir el acumulado con pasos chicos", () => {
    const { tipos, registros } = secuencia(Array(600).fill(1.0001))
    expect(registros.filter((r) => r.tipo === "correccion")).toHaveLength(250) // 250 × 2 m = 500 m
    expect(tipos.filter((t) => t === "cambio")).toHaveLength(3)
    expect(tipos.at(-1)).toBe("limite_alcanzado")
  })
  test("alertas: paso ≥ 2 km, cruce del acumulado de 2 km (una vez) y último cambio", () => {
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 2500, registrosVentana: [] })).toMatchObject({ tipo: "cambio", alertas: ["paso_2km", "acumulado_2km"] })
    const previos = [{ tipo: "cambio", distanciaMetros: 1800 }]
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 300, registrosVentana: previos })).toMatchObject({ alertas: ["acumulado_2km"] })
    const despues = [...previos, { tipo: "correccion", distanciaMetros: 300 }]
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 100, registrosVentana: despues })).toMatchObject({ tipo: "correccion", alertas: [] })
    const dos = [{ tipo: "cambio", distanciaMetros: 600 }, { tipo: "cambio", distanciaMetros: 600 }]
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 600, registrosVentana: dos })).toMatchObject({ tipo: "cambio", alertas: ["ultimo_cambio"] })
  })
  test("excepción de SuperAdmin concede UN cambio adicional, no ilimitados", () => {
    const tres = Array(3).fill({ tipo: "cambio", distanciaMetros: 600 })
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 600, registrosVentana: tres }).tipo).toBe("limite_alcanzado")
    const conExcepcion = [...tres, { tipo: "excepcion_superadmin", distanciaMetros: null }]
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 600, registrosVentana: conExcepcion }).tipo).toBe("cambio")
    const usada = [...conExcepcion, { tipo: "cambio", distanciaMetros: 600 }]
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 600, registrosVentana: usada }).tipo).toBe("limite_alcanzado")
    expect(clasificarCambioUbicacion({ tieneUbicacionPrevia: true, distanciaMetros: 100, registrosVentana: usada }).tipo).toBe("correccion")
  })
})

describe("resolveDeliveryQuote — origen interno sin cambiar la salida (equivalencia F18-A)", () => {
  const zona = { id: "z1", nombre: "Centro", precio: 500, puntos: cuadrado(CENTRO, 0.02) }
  const base = { ofreceDelivery: true, deliveryMode: "expert", precioDelivery: 300, precioDeliveryDefault: 400, zonaDeliveryActiva: true, zonasDelivery: JSON.stringify([zona]) }
  const casos = [
    { nombre: "sin delivery", negocio: { ...base, ofreceDelivery: false }, punto: CENTRO, origen: "sin_delivery" },
    { nombre: "simple", negocio: { ...base, deliveryMode: "simple" }, punto: CENTRO, origen: "simple" },
    { nombre: "experto inactivo = simple", negocio: { ...base, zonaDeliveryActiva: false }, punto: CENTRO, origen: "simple" },
    { nombre: "zona", negocio: base, punto: CENTRO, origen: "zona" },
    { nombre: "fuera de zonas", negocio: base, punto: { lat: CENTRO.lat + 1, lng: CENTRO.lng }, origen: "fuera_de_zonas" },
    { nombre: "sin zonas guardadas", negocio: { ...base, zonasDelivery: "[]" }, punto: CENTRO, origen: "predeterminado_sin_zonas" },
    { nombre: "JSON roto = sin zonas", negocio: { ...base, zonasDelivery: "{x" }, punto: CENTRO, origen: "predeterminado_sin_zonas" },
    { nombre: "zona con < 3 puntos cuenta como guardada", negocio: { ...base, zonasDelivery: JSON.stringify([{ puntos: [] }]) }, punto: CENTRO, origen: "fuera_de_zonas" },
  ] as const
  for (const caso of casos) {
    test(caso.nombre, () => {
      const conOrigen = resolveDeliveryQuoteConOrigen(caso.negocio, caso.punto.lat, caso.punto.lng)
      expect(conOrigen.quote).toEqual(resolveDeliveryQuote(caso.negocio, caso.punto.lat, caso.punto.lng))
      expect(conOrigen.origen).toBe(caso.origen)
    })
  }
  test("zonas activas sólo con zona o fuera_de_zonas (outside_zones nunca es 'sin zonas')", () => {
    expect(tieneZonasActivas("zona")).toBe(true)
    expect(tieneZonasActivas("fuera_de_zonas")).toBe(true)
    expect(tieneZonasActivas("simple")).toBe(false)
    expect(tieneZonasActivas("predeterminado_sin_zonas")).toBe(false)
    expect(tieneZonasActivas("sin_delivery")).toBe(false)
  })
})
