// T7-F18-A — primitivas geográficas compartidas (`geo.ts`).
import { describe, expect, test } from "bun:test"
import { haversineDistanceMeters, isFiniteCoordinate, pointInPolygon, validarPoligono } from "@/lib/geo"
import { haversineDistanceMeters as haversineMesa } from "@/lib/mesa-geofence"
import { pointInPolygon as pointInPolygonDelivery } from "@/lib/delivery-coverage"

// Rectángulo alineado: lat 0..1, lng 0..1.
const cuadrado = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 1 },
  { lat: 1, lng: 1 },
  { lat: 1, lng: 0 },
]

// Copia congelada del algoritmo histórico (idéntico en las tres copias previas
// a T7-F18-A) — oráculo de compatibilidad.
function pointInPolygonHistorico(lat: number, lng: number, polygon: { lat: number; lng: number }[]): boolean {
  let inside = false
  const n = polygon.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].lat, yi = polygon[i].lng
    const xj = polygon[j].lat, yj = polygon[j].lng
    const intersect = ((yi > lng) !== (yj > lng)) && (lat < (xj - xi) * (lng - yi) / (yj - yi) + xi)
    if (intersect) inside = !inside
  }
  return inside
}

// Generador determinista (sin Math.random) para casos reproducibles.
function generador(semilla: number) {
  let s = semilla >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

describe("T7-F18-A — pointInPolygon (algoritmo histórico, sin cambios)", () => {
  test("interior y exterior", () => {
    expect(pointInPolygon(0.5, 0.5, cuadrado)).toBe(true)
    expect(pointInPolygon(1.5, 0.5, cuadrado)).toBe(false)
    expect(pointInPolygon(0.5, -0.1, cuadrado)).toBe(false)
  })

  test("borde: regla semiabierta determinista (latitud y longitud mínimas dentro, máximas fuera)", () => {
    expect(pointInPolygon(0, 0.5, cuadrado)).toBe(true) // borde lat mínima
    expect(pointInPolygon(1, 0.5, cuadrado)).toBe(false) // borde lat máxima
    expect(pointInPolygon(0.5, 0, cuadrado)).toBe(true) // borde lng mínima
    expect(pointInPolygon(0.5, 1, cuadrado)).toBe(false) // borde lng máxima
  })

  test("vértices: mismo resultado que el algoritmo histórico", () => {
    for (const v of cuadrado) {
      expect(pointInPolygon(v.lat, v.lng, cuadrado)).toBe(pointInPolygonHistorico(v.lat, v.lng, cuadrado))
    }
    expect(pointInPolygon(0, 0, cuadrado)).toBe(true)
    expect(pointInPolygon(1, 1, cuadrado)).toBe(false)
  })

  test("menos de 3 vértices o lista vacía: nunca dentro", () => {
    expect(pointInPolygon(0, 0, [])).toBe(false)
    expect(pointInPolygon(0, 0, [{ lat: 0, lng: 0 }])).toBe(false)
  })

  test("equivalencia con el algoritmo histórico en 20 000 casos (polígonos y puntos aleatorios, incluidos bordes)", () => {
    const rnd = generador(20261203)
    for (let caso = 0; caso < 2000; caso++) {
      const n = 3 + Math.floor(rnd() * 8)
      const poligono = Array.from({ length: n }, () => ({ lat: -35 + rnd() * 0.2, lng: -58.5 + rnd() * 0.2 }))
      for (let k = 0; k < 10; k++) {
        const usarVertice = rnd() < 0.2
        const v = poligono[Math.floor(rnd() * n)]
        const lat = usarVertice ? v.lat : -35.02 + rnd() * 0.24
        const lng = usarVertice ? v.lng : -58.52 + rnd() * 0.24
        expect(pointInPolygon(lat, lng, poligono)).toBe(pointInPolygonHistorico(lat, lng, poligono))
      }
    }
  })

  test("delivery-coverage re-exporta exactamente la función compartida", () => {
    expect(pointInPolygonDelivery).toBe(pointInPolygon)
  })
})

describe("T7-F18-A — haversineDistanceMeters", () => {
  test("mesa-geofence re-exporta exactamente la función compartida", () => {
    expect(haversineMesa).toBe(haversineDistanceMeters)
  })

  test("valores conocidos", () => {
    expect(haversineDistanceMeters(-34.6, -58.4, -34.6, -58.4)).toBe(0)
    // 1° de latitud sobre la esfera de 6 371 000 m = 111 194,93 m
    expect(haversineDistanceMeters(0, 0, 1, 0)).toBeCloseTo(111194.93, 1)
    // simétrica
    expect(haversineDistanceMeters(-34.6, -58.4, -31.4, -64.2)).toBeCloseTo(haversineDistanceMeters(-31.4, -64.2, -34.6, -58.4), 6)
    // Buenos Aires – Córdoba ≈ 646 km
    expect(haversineDistanceMeters(-34.6037, -58.3816, -31.4201, -64.1888) / 1000).toBeCloseTo(646, -1)
  })
})

describe("T7-F18-A — isFiniteCoordinate", () => {
  test("rango y finitud", () => {
    expect(isFiniteCoordinate(-34.6, -58.4)).toBe(true)
    expect(isFiniteCoordinate(90, 180)).toBe(true)
    expect(isFiniteCoordinate(-90, -180)).toBe(true)
    expect(isFiniteCoordinate(90.0001, 0)).toBe(false)
    expect(isFiniteCoordinate(0, -180.0001)).toBe(false)
    expect(isFiniteCoordinate(Number.NaN, 0)).toBe(false)
    expect(isFiniteCoordinate(0, Number.POSITIVE_INFINITY)).toBe(false)
    expect(isFiniteCoordinate("1" as unknown as number, 0)).toBe(false)
  })
})

describe("T7-F18-A — validarPoligono", () => {
  const max = { maxVertices: 100 }
  const triangulo = [
    { lat: -34.6, lng: -58.4 },
    { lat: -34.6, lng: -58.3 },
    { lat: -34.5, lng: -58.35 },
  ]

  test("polígonos válidos", () => {
    expect(validarPoligono(triangulo, max)).toEqual({ ok: true })
    expect(validarPoligono(cuadrado, max)).toEqual({ ok: true })
    // cóncavo (forma de L)
    const ele = [
      { lat: 0, lng: 0 }, { lat: 0, lng: 2 }, { lat: 1, lng: 2 }, { lat: 1, lng: 1 }, { lat: 2, lng: 1 }, { lat: 2, lng: 0 },
    ]
    expect(validarPoligono(ele, max)).toEqual({ ok: true })
    // vértice intermedio colineal (continuación recta) es válido
    expect(validarPoligono([{ lat: 0, lng: 0 }, { lat: 0, lng: 0.5 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }, { lat: 1, lng: 0 }], max)).toEqual({ ok: true })
  })

  test("tolera vértices consecutivos repetidos y el cierre explícito", () => {
    expect(validarPoligono([...triangulo, triangulo[0]], max)).toEqual({ ok: true })
    expect(validarPoligono([triangulo[0], triangulo[1], triangulo[1], triangulo[2]], max)).toEqual({ ok: true })
  })

  test("estructura y cantidad", () => {
    expect(validarPoligono("x", max)).toEqual({ ok: false, motivo: "no_es_lista" })
    expect(validarPoligono(triangulo.slice(0, 2), max)).toEqual({ ok: false, motivo: "vertices_insuficientes" })
    const muchos = Array.from({ length: 101 }, (_, i) => ({ lat: -34 + Math.cos(i) * 0.01, lng: -58 + Math.sin(i) * 0.01 }))
    expect(validarPoligono(muchos, max)).toEqual({ ok: false, motivo: "demasiados_vertices" })
  })

  test("coordenadas inválidas", () => {
    for (const malo of [
      { lat: "1", lng: 0 },
      { lat: 91, lng: 0 },
      { lat: 0, lng: -181 },
      { lat: Number.NaN, lng: 0 },
      { lat: 0, lng: Number.POSITIVE_INFINITY },
      null,
      { lat: 0 },
    ]) {
      expect(validarPoligono([malo, ...triangulo], max)).toEqual({ ok: false, motivo: "coordenada_invalida" })
    }
  })

  test("degenerados: colineal, un único punto repetido, área despreciable", () => {
    expect(validarPoligono([{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 0, lng: 2 }], max)).toEqual({ ok: false, motivo: "degenerado" })
    expect(validarPoligono([triangulo[0], triangulo[0], triangulo[0]], max)).toEqual({ ok: false, motivo: "degenerado" })
    expect(validarPoligono([triangulo[0], triangulo[1], triangulo[0]], max)).toEqual({ ok: false, motivo: "degenerado" })
    const micro = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.000001 }, { lat: 0.000001, lng: 0 }]
    expect(validarPoligono(micro, max)).toEqual({ ok: false, motivo: "degenerado" })
  })

  test("autointersectados: moño, lados que se tocan, ida y vuelta", () => {
    const monio = [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }, { lat: 1, lng: 0 }, { lat: 0, lng: 1 }]
    expect(validarPoligono(monio, max)).toEqual({ ok: false, motivo: "autointersectado" })
    // un vértice apoyado sobre un lado no consecutivo
    const toque = [{ lat: 0, lng: 0 }, { lat: 0, lng: 2 }, { lat: 2, lng: 2 }, { lat: 0, lng: 1 }, { lat: 2, lng: 0 }]
    expect(validarPoligono(toque, max)).toEqual({ ok: false, motivo: "autointersectado" })
    // ida y vuelta sobre la misma recta (lados consecutivos superpuestos)
    const espiga = [{ lat: 0, lng: 0 }, { lat: 0, lng: 2 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }]
    expect(validarPoligono(espiga, max)).toEqual({ ok: false, motivo: "autointersectado" })
  })
})
