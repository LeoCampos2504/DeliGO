// T7-F18-A (F-T7-21) — prueba unitaria propia de la geocerca de mesa. La
// política (200 m, precisión máxima 150 m, modo enforce) no cambia en
// T7-F18-A: esta prueba la fija antes de que la cobertura comercial reutilice
// las mismas primitivas geográficas.
import { describe, expect, test } from "bun:test"
import {
  evaluateMesaGeofence,
  MESA_GEOFENCE_MAX_ACCURACY_METERS,
  MESA_GEOFENCE_MODE,
  MESA_GEOFENCE_RADIUS_METERS,
} from "@/lib/mesa-geofence"

const negocio = { lat: -34.6, lng: -58.4, ubicacionCalibradaEn: new Date("2026-08-03T00:00:00Z") }
// 1 m de latitud ≈ 1/111194.93 grados sobre la esfera de 6 371 000 m.
const GRADOS_POR_METRO = 1 / 111194.93

describe("T7-F18-A — evaluateMesaGeofence (política de mesa intacta)", () => {
  test("constantes de política", () => {
    expect(MESA_GEOFENCE_RADIUS_METERS).toBe(200)
    expect(MESA_GEOFENCE_MAX_ACCURACY_METERS).toBe(150)
    expect(MESA_GEOFENCE_MODE).toBe("enforce")
  })

  test("negocio sin calibrar o sin coordenadas", () => {
    expect(evaluateMesaGeofence({ ...negocio, ubicacionCalibradaEn: null }, { lat: -34.6, lng: -58.4, accuracy: 10 }).status).toBe("business_unconfigured")
    expect(evaluateMesaGeofence({ ...negocio, lat: null }, { lat: -34.6, lng: -58.4, accuracy: 10 }).status).toBe("business_unconfigured")
  })

  test("ubicación ausente o inválida", () => {
    expect(evaluateMesaGeofence(negocio, null).status).toBe("missing")
    expect(evaluateMesaGeofence(negocio, undefined).status).toBe("missing")
    for (const malo of [[], "x", { lat: "1", lng: 2, accuracy: 3 }, { lat: 91, lng: 0, accuracy: 3 }, { lat: 0, lng: 181, accuracy: 3 }, { lat: 0, lng: 0, accuracy: 0 }, { lat: 0, lng: 0 }]) {
      expect(evaluateMesaGeofence(negocio, malo).status).toBe("invalid")
    }
  })

  test("precisión peor que 150 m → inaccurate, aunque esté encima del local", () => {
    expect(evaluateMesaGeofence(negocio, { lat: -34.6, lng: -58.4, accuracy: 151 })).toEqual({ status: "inaccurate", distanceMeters: null, accuracyMeters: 151 })
    expect(evaluateMesaGeofence(negocio, { lat: -34.6, lng: -58.4, accuracy: 150 }).status).toBe("inside")
  })

  test("borde del radio: 199 m dentro, 201 m fuera; la precisión nunca se suma al radio", () => {
    const dentro = evaluateMesaGeofence(negocio, { lat: -34.6 + 199 * GRADOS_POR_METRO, lng: -58.4, accuracy: 100 })
    expect(dentro.status).toBe("inside")
    expect(dentro.distanceMeters).toBeCloseTo(199, 0)
    const fuera = evaluateMesaGeofence(negocio, { lat: -34.6 + 201 * GRADOS_POR_METRO, lng: -58.4, accuracy: 100 })
    expect(fuera.status).toBe("outside")
    expect(fuera.distanceMeters).toBeCloseTo(201, 0)
  })
})
