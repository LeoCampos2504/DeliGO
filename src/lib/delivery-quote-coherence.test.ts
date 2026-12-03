// T7-F18-A (F-T7-19) — coherencia de la autoridad comercial de delivery.
//
// `resolveDeliveryQuote` reemplaza a tres implementaciones con reglas propias:
// la de `POST /api/pedidos` (la que cobra), la vista previa del checkout
// (`GET /api/negocio/delivery-zonas`) y el bucle en lote de
// `resolveDeliveryCoverage`. Este archivo congela copias de las tres
// versiones anteriores a T7-F18-A y demuestra:
// 1. que la autoridad única es IDÉNTICA a la regla histórica del servidor
//    (ningún precio cobrado ni ningún rechazo cambia) en una matriz amplia de
//    configuraciones y destinos;
// 2. que la vista previa y el cálculo en lote ahora coinciden con lo que se
//    cobra, y cuáles eran exactamente sus divergencias anteriores.
import { describe, expect, test } from "bun:test"
import {
  resolveDeliveryCoverage,
  resolveDeliveryQuote,
  type NegocioConCoberturaDelivery,
} from "@/lib/delivery-coverage"
import { pointInPolygon } from "@/lib/geo"

type Punto = { lat: number; lng: number }
type Zona = { id?: string; nombre?: string; precio?: number | null; puntos?: Punto[] }

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

// --- Copia congelada de POST /api/pedidos (51a14e80, líneas 1577–1606) ---
type ResultadoServidor = { ok: true; precio: number } | { ok: false; error: string }
function servidorHistorico(negocio: NegocioConCoberturaDelivery, lat: number, lng: number): ResultadoServidor {
  if (!negocio.ofreceDelivery) return { ok: false, error: "El negocio no ofrece delivery" }
  if (negocio.zonaDeliveryActiva && negocio.deliveryMode === "expert") {
    const zonas = (typeof negocio.zonasDelivery === "string" ? JSON.parse(negocio.zonasDelivery || "[]") : negocio.zonasDelivery) as Zona[]
    let foundZone: Zona | null = null
    for (const zona of zonas) {
      if (Array.isArray(zona.puntos) && zona.puntos.length >= 3 && pointInPolygon(lat, lng, zona.puntos)) {
        foundZone = zona
        break
      }
    }
    if (!foundZone && zonas.length > 0) return { ok: false, error: "Tu ubicación está fuera de la zona de delivery" }
    return { ok: true, precio: roundMoney((foundZone?.precio ?? negocio.precioDeliveryDefault ?? negocio.precioDelivery ?? 0) as number) }
  }
  return { ok: true, precio: roundMoney(negocio.precioDelivery ?? 0) }
}

// --- Copia congelada de GET /api/negocio/delivery-zonas (51a14e80) ---
function vistaPreviaHistorica(negocio: NegocioConCoberturaDelivery, lat: number, lng: number): { delivery: boolean; precio?: number | null; reason?: string } {
  if (!negocio.ofreceDelivery) return { delivery: false, reason: "no_delivery" }
  if (negocio.deliveryMode === "simple" || !negocio.deliveryMode) return { delivery: true, precio: negocio.precioDelivery }
  const zonas = JSON.parse((negocio.zonasDelivery as string) || "[]") as Zona[]
  if (!Array.isArray(zonas) || zonas.length === 0) return { delivery: false, reason: "no_zones_defined" }
  for (const zona of zonas) {
    if (Array.isArray(zona.puntos) && zona.puntos.length >= 3 && pointInPolygon(lat, lng, zona.puntos)) {
      return { delivery: true, precio: zona.precio }
    }
  }
  return { delivery: false, reason: "outside_zones" }
}

// --- Matriz de configuraciones y destinos ---
const zonaCentro: Zona = { id: "z1", nombre: "Centro", precio: 500, puntos: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }, { lat: 1, lng: 0 }] }
const zonaAmplia: Zona = { id: "z2", nombre: "Amplia", precio: 900.555, puntos: [{ lat: -1, lng: -1 }, { lat: -1, lng: 3 }, { lat: 3, lng: 3 }, { lat: 3, lng: -1 }] }
const zonaSinPrecio: Zona = { id: "z3", nombre: "Sin precio", puntos: [{ lat: 5, lng: 5 }, { lat: 5, lng: 6 }, { lat: 6, lng: 6 }, { lat: 6, lng: 5 }] }
const zonaPrecioNulo: Zona = { id: "z4", nombre: "Precio nulo", precio: null, puntos: [{ lat: 10, lng: 10 }, { lat: 10, lng: 11 }, { lat: 11, lng: 11 }] }
const zonaBorrador: Zona = { id: "z5", nombre: "Borrador", precio: 1, puntos: [{ lat: 0, lng: 0 }, { lat: 9, lng: 9 }] }

const juegosDeZonas: Zona[][] = [
  [],
  [zonaCentro],
  [zonaCentro, zonaAmplia], // superpuestas: gana la primera
  [zonaAmplia, zonaCentro],
  [zonaSinPrecio],
  [zonaPrecioNulo],
  [zonaBorrador], // sólo borradores: hay zonas guardadas pero ninguna válida
  [zonaBorrador, zonaCentro, zonaSinPrecio],
]
const modos = ["", "simple", "expert", "otro"]
const destinos: Punto[] = [
  { lat: 0.5, lng: 0.5 }, { lat: 2, lng: 2 }, { lat: 5.5, lng: 5.5 }, { lat: 10.2, lng: 10.5 },
  { lat: 50, lng: 50 }, { lat: 0, lng: 0.5 }, { lat: 1, lng: 0.5 }, { lat: -1, lng: -1 },
]

function* configuraciones(): Generator<NegocioConCoberturaDelivery> {
  for (const ofreceDelivery of [true, false]) {
    for (const deliveryMode of modos) {
      for (const zonaDeliveryActiva of [true, false]) {
        for (const zonas of juegosDeZonas) {
          for (const [precioDelivery, precioDeliveryDefault] of [[350, 0], [0, 275.255], [123.456, 777]]) {
            yield { ofreceDelivery, deliveryMode, zonaDeliveryActiva, precioDelivery, precioDeliveryDefault, zonasDelivery: JSON.stringify(zonas) }
          }
        }
      }
    }
  }
}

describe("T7-F18-A — resolveDeliveryQuote es idéntica a la regla histórica del servidor (lo que se cobra)", () => {
  test("matriz completa: mismo resultado (aceptado/rechazado, precio y mensaje) en todas las combinaciones", () => {
    let casos = 0
    for (const negocio of configuraciones()) {
      for (const d of destinos) {
        const historico = servidorHistorico(negocio, d.lat, d.lng)
        const quote = resolveDeliveryQuote(negocio, d.lat, d.lng)
        if (historico.ok) {
          expect(quote.delivery).toBe(true)
          expect(quote.precioDelivery).toBe(historico.precio)
        } else {
          expect(quote.delivery).toBe(false)
          if (!quote.delivery) {
            expect(historico.error).toBe(quote.reason === "no_delivery" ? "El negocio no ofrece delivery" : "Tu ubicación está fuera de la zona de delivery")
          }
        }
        casos++
      }
    }
    expect(casos).toBe(2 * 4 * 2 * 8 * 3 * 8)
  })

  test("la primera zona que contiene el destino fija el precio y el nombre", () => {
    const negocio: NegocioConCoberturaDelivery = { ofreceDelivery: true, deliveryMode: "expert", zonaDeliveryActiva: true, precioDelivery: 0, precioDeliveryDefault: 0, zonasDelivery: JSON.stringify([zonaCentro, zonaAmplia]) }
    expect(resolveDeliveryQuote(negocio, 0.5, 0.5)).toEqual({ delivery: true, precioDelivery: 500, mode: "expert", zonaNombre: "Centro", zonaId: "z1" })
    expect(resolveDeliveryQuote(negocio, 2, 2)).toEqual({ delivery: true, precioDelivery: 900.56, mode: "expert", zonaNombre: "Amplia", zonaId: "z2" })
  })

  test("datos malformados nunca lanzan: JSON inválido o no-lista = sin zonas; entradas no-objeto se ignoran pero cuentan", () => {
    const base = { ofreceDelivery: true, deliveryMode: "expert", zonaDeliveryActiva: true, precioDelivery: 100, precioDeliveryDefault: 250 }
    expect(resolveDeliveryQuote({ ...base, zonasDelivery: "{malformado" }, 0, 0)).toEqual({ delivery: true, precioDelivery: 250, mode: "expert" })
    expect(resolveDeliveryQuote({ ...base, zonasDelivery: '{"a":1}' }, 0, 0)).toEqual({ delivery: true, precioDelivery: 250, mode: "expert" })
    expect(resolveDeliveryQuote({ ...base, zonasDelivery: "[null, 3]" }, 0, 0)).toEqual({ delivery: false, precioDelivery: 250, mode: "expert", reason: "outside_zones" })
  })
})

describe("T7-F18-A — la vista previa del checkout coincide con lo que se cobra (divergencias F-T7-19 cerradas)", () => {
  // La ruta GET /api/negocio/delivery-zonas responde con resolveDeliveryQuote
  // (ver su prueba de ruta); acá se documentan los casos en que la versión
  // anterior mostraba otra cosa.
  test("antes: experto con zonas INACTIVAS se evaluaba por zonas (podía decir 'fuera de zona'); el servidor cobra precio plano", () => {
    const negocio: NegocioConCoberturaDelivery = { ofreceDelivery: true, deliveryMode: "expert", zonaDeliveryActiva: false, precioDelivery: 350, precioDeliveryDefault: 0, zonasDelivery: JSON.stringify([zonaCentro]) }
    expect(vistaPreviaHistorica(negocio, 50, 50)).toEqual({ delivery: false, reason: "outside_zones" })
    expect(servidorHistorico(negocio, 50, 50)).toEqual({ ok: true, precio: 350 })
    expect(resolveDeliveryQuote(negocio, 50, 50)).toEqual({ delivery: true, precioDelivery: 350, mode: "simple" })
  })

  test("antes: experto activo SIN zonas mostraba 'sin delivery'; el servidor acepta al precio predeterminado", () => {
    const negocio: NegocioConCoberturaDelivery = { ofreceDelivery: true, deliveryMode: "expert", zonaDeliveryActiva: true, precioDelivery: 0, precioDeliveryDefault: 275.255, zonasDelivery: "[]" }
    expect(vistaPreviaHistorica(negocio, 0, 0)).toEqual({ delivery: false, reason: "no_zones_defined" })
    expect(servidorHistorico(negocio, 0, 0)).toEqual({ ok: true, precio: 275.26 })
    expect(resolveDeliveryQuote(negocio, 0, 0)).toEqual({ delivery: true, precioDelivery: 275.26, mode: "expert" })
  })

  test("antes: zona sin precio mostraba precio vacío; el servidor cobra el predeterminado", () => {
    const negocio: NegocioConCoberturaDelivery = { ofreceDelivery: true, deliveryMode: "expert", zonaDeliveryActiva: true, precioDelivery: 0, precioDeliveryDefault: 600, zonasDelivery: JSON.stringify([zonaSinPrecio]) }
    expect(vistaPreviaHistorica(negocio, 5.5, 5.5)).toEqual({ delivery: true, precio: undefined })
    expect(servidorHistorico(negocio, 5.5, 5.5)).toEqual({ ok: true, precio: 600 })
    expect(resolveDeliveryQuote(negocio, 5.5, 5.5)).toMatchObject({ delivery: true, precioDelivery: 600 })
  })

  test("antes: modo desconocido se evaluaba como experto; el servidor cobra precio plano", () => {
    const negocio: NegocioConCoberturaDelivery = { ofreceDelivery: true, deliveryMode: "otro", zonaDeliveryActiva: true, precioDelivery: 350, precioDeliveryDefault: 0, zonasDelivery: JSON.stringify([zonaCentro]) }
    expect(vistaPreviaHistorica(negocio, 50, 50)).toEqual({ delivery: false, reason: "outside_zones" })
    expect(servidorHistorico(negocio, 50, 50)).toEqual({ ok: true, precio: 350 })
    expect(resolveDeliveryQuote(negocio, 50, 50)).toEqual({ delivery: true, precioDelivery: 350, mode: "simple" })
  })

  test("antes: precio sin redondear; ahora el mismo redondeo a centavos que al cobrar", () => {
    const negocio: NegocioConCoberturaDelivery = { ofreceDelivery: true, deliveryMode: "expert", zonaDeliveryActiva: true, precioDelivery: 0, precioDeliveryDefault: 0, zonasDelivery: JSON.stringify([zonaAmplia]) }
    expect(vistaPreviaHistorica(negocio, 2, 2)).toEqual({ delivery: true, precio: 900.555 })
    expect(resolveDeliveryQuote(negocio, 2, 2)).toMatchObject({ precioDelivery: 900.56 })
  })
})

describe("T7-F18-A — resolveDeliveryCoverage (home y discovery) coincide con lo que se cobra", () => {
  test("matriz completa: disponibilidad y precio iguales a la regla del servidor; formato histórico intacto", () => {
    for (const negocio of configuraciones()) {
      for (const d of destinos) {
        const historico = servidorHistorico(negocio, d.lat, d.lng)
        const r = resolveDeliveryCoverage(negocio, d.lat, d.lng)
        expect(r.delivery !== false).toBe(historico.ok)
        if (historico.ok) expect(r.precioDelivery).toBe(historico.precio)
        expect(["none", "simple", "expert"]).toContain(r.mode)
      }
    }
  })
})
