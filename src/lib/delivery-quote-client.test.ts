// T7-F18-A (F-T7-25) — cotización de delivery en el cliente: un error HTTP o de
// red nunca es una cotización, una respuesta de otra dirección nunca se aplica
// a la vigente, se puede reintentar, y el cambio automático a retiro respeta a
// los negocios «solo delivery».
import { describe, expect, test } from "bun:test"
import {
  claveCotizacionDelivery,
  consultarCotizacionDelivery,
  cotizacionVigente,
  crearControladorCotizacion,
  debeCambiarARetiro,
  deliveryNoDisponible,
  interpretarRespuestaCotizacion,
  puedeConfirmarDelivery,
  urlCotizacionDelivery,
  type EstadoCotizacionDelivery,
} from "@/lib/delivery-quote-client"
import { destinoCotizacion } from "@/hooks/use-delivery-quote"

const A = { slug: "paola-vinal", lat: -34.6, lng: -58.4 }
const B = { slug: "paola-vinal", lat: -34.7, lng: -58.5 }
const claveA = claveCotizacionDelivery(A)

type Respuesta = { ok: boolean; json: () => Promise<unknown> }
const resp = (ok: boolean, data: unknown): Respuesta => ({ ok, json: async () => data })

/** fetch controlable: cada llamada queda pendiente hasta resolverla a mano. */
function fetchManual() {
  const pendientes: Array<{ url: string; signal?: AbortSignal; resolver: (r: Respuesta) => void; rechazar: (e: unknown) => void }> = []
  const fetchImpl = (url: string, init?: { signal?: AbortSignal }) =>
    new Promise<Respuesta>((resolver, rechazar) => {
      pendientes.push({ url, signal: init?.signal, resolver, rechazar })
    })
  return { fetchImpl, pendientes }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe("interpretarRespuestaCotizacion — sólo una respuesta 2xx bien formada es una cotización", () => {
  test("cotización válida simple y experta", () => {
    expect(interpretarRespuestaCotizacion(claveA, true, { delivery: true, precioDelivery: 350, mode: "simple", zonaNombre: null })).toEqual({
      estado: "valida", clave: claveA, precioDelivery: 350, zonaNombre: null, mode: "simple",
    })
    expect(interpretarRespuestaCotizacion(claveA, true, { delivery: true, precioDelivery: 0, mode: "expert", zonaNombre: "Centro" })).toEqual({
      estado: "valida", clave: claveA, precioDelivery: 0, zonaNombre: "Centro", mode: "expert",
    })
  })

  test("fuera de zona y delivery no disponible son estados distintos", () => {
    expect(interpretarRespuestaCotizacion(claveA, true, { delivery: false, reason: "outside_zones", mode: "expert" }).estado).toBe("fuera_de_zona")
    expect(interpretarRespuestaCotizacion(claveA, true, { delivery: false, reason: "no_delivery" }).estado).toBe("no_disponible")
  })

  test("un error HTTP (401/404/500) nunca es cotización ni cobertura, aunque el cuerpo parezca válido", () => {
    expect(interpretarRespuestaCotizacion(claveA, false, { error: "Se requiere autenticación de negocio" }).estado).toBe("error")
    expect(interpretarRespuestaCotizacion(claveA, false, { delivery: true, precioDelivery: 10, mode: "simple" }).estado).toBe("error")
  })

  test("formas inesperadas → error (precio negativo/no finito, modo desconocido, sin delivery, null)", () => {
    for (const data of [
      { delivery: true, precioDelivery: -1, mode: "simple" },
      { delivery: true, precioDelivery: Infinity, mode: "simple" },
      { delivery: true, precioDelivery: "350", mode: "simple" },
      { delivery: true, precioDelivery: 350, mode: "turbo" },
      { delivery: false, reason: "otra" },
      { error: "x" },
      null,
      "texto",
    ]) {
      expect(interpretarRespuestaCotizacion(claveA, true, data).estado).toBe("error")
    }
  })
})

describe("consultarCotizacionDelivery — errores HTTP y de red", () => {
  test("URL codificada con slug y coordenadas", () => {
    expect(urlCotizacionDelivery({ slug: "a_b-c", lat: -34.6, lng: -58.4 })).toBe("/api/negocio/delivery-zonas?slug=a_b-c&lat=-34.6&lng=-58.4")
  })

  test("401 del proxy (el defecto F-T7-25) → error, no «delivery sin zona»", async () => {
    const r = await consultarCotizacionDelivery(async () => resp(false, { error: "Se requiere autenticación de negocio" }), A)
    expect(r).toEqual({ estado: "error", clave: claveA })
  })

  test("500 → error; JSON ilegible → error; red caída → error", async () => {
    expect((await consultarCotizacionDelivery(async () => resp(false, { error: "x" }), A))?.estado).toBe("error")
    expect((await consultarCotizacionDelivery(async () => ({ ok: true, json: async () => { throw new Error("json") } }), A))?.estado).toBe("error")
    expect((await consultarCotizacionDelivery(async () => { throw new TypeError("Failed to fetch") }, A))?.estado).toBe("error")
  })

  test("consulta cancelada → null (nunca se aplica)", async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    expect(await consultarCotizacionDelivery(async () => resp(true, { delivery: true, precioDelivery: 1, mode: "simple" }), A, ctrl.signal)).toBeNull()
  })
})

describe("controlador — estados, cotizaciones desactualizadas y reintento", () => {
  test("consultando → válida, y sólo esa permite confirmar para esa dirección", async () => {
    const { fetchImpl, pendientes } = fetchManual()
    const estados: EstadoCotizacionDelivery[] = []
    const c = crearControladorCotizacion(fetchImpl, (e) => estados.push(e))
    c.consultar(A)
    expect(c.estado()).toEqual({ estado: "consultando", clave: claveA })
    expect(puedeConfirmarDelivery(c.estado(), A)).toBe(false)
    pendientes[0].resolver(resp(true, { delivery: true, precioDelivery: 500, mode: "expert", zonaNombre: "Centro" }))
    await tick()
    expect(c.estado().estado).toBe("valida")
    expect(puedeConfirmarDelivery(c.estado(), A)).toBe(true)
    expect(puedeConfirmarDelivery(c.estado(), B)).toBe(false)
  })

  test("al cambiar de dirección, la respuesta tardía de la anterior se descarta (y se cancela)", async () => {
    const { fetchImpl, pendientes } = fetchManual()
    const c = crearControladorCotizacion(fetchImpl, () => {})
    c.consultar(A)
    c.consultar(B)
    expect(pendientes[0].signal?.aborted).toBe(true)
    // llega tarde la de A (precio de otra zona): no se aplica
    pendientes[0].resolver(resp(true, { delivery: true, precioDelivery: 999, mode: "expert", zonaNombre: "Vieja" }))
    await tick()
    expect(c.estado()).toEqual({ estado: "consultando", clave: claveCotizacionDelivery(B) })
    pendientes[1].resolver(resp(true, { delivery: false, reason: "outside_zones", mode: "expert" }))
    await tick()
    expect(c.estado()).toEqual({ estado: "fuera_de_zona", clave: claveCotizacionDelivery(B) })
  })

  test("estado guardado de otra dirección nunca se usa para la vigente (render antes del efecto)", () => {
    const viejo: EstadoCotizacionDelivery = { estado: "valida", clave: claveA, precioDelivery: 500, zonaNombre: "Centro", mode: "expert" }
    expect(cotizacionVigente(viejo, B)).toEqual({ estado: "consultando", clave: claveCotizacionDelivery(B) })
    expect(puedeConfirmarDelivery(viejo, B)).toBe(false)
    expect(cotizacionVigente(viejo, null)).toEqual({ estado: "inactiva" })
  })

  test("error → reintentar vuelve a consultar la misma dirección y puede quedar válida", async () => {
    const { fetchImpl, pendientes } = fetchManual()
    const c = crearControladorCotizacion(fetchImpl, () => {})
    c.consultar(A)
    pendientes[0].rechazar(new TypeError("Failed to fetch"))
    await tick()
    expect(c.estado().estado).toBe("error")
    expect(puedeConfirmarDelivery(c.estado(), A)).toBe(false)
    c.consultar(A) // el mismo destino no repite solo: el reintento es explícito
    expect(pendientes).toHaveLength(1)
    c.reintentar()
    expect(pendientes).toHaveLength(2)
    expect(c.estado().estado).toBe("consultando")
    pendientes[1].resolver(resp(true, { delivery: true, precioDelivery: 350, mode: "simple", zonaNombre: null }))
    await tick()
    expect(puedeConfirmarDelivery(c.estado(), A)).toBe(true)
  })

  test("sin dirección → inactiva y la consulta en curso se cancela", async () => {
    const { fetchImpl, pendientes } = fetchManual()
    const c = crearControladorCotizacion(fetchImpl, () => {})
    c.consultar(A)
    c.consultar(null)
    expect(pendientes[0].signal?.aborted).toBe(true)
    pendientes[0].resolver(resp(true, { delivery: true, precioDelivery: 1, mode: "simple" }))
    await tick()
    expect(c.estado()).toEqual({ estado: "inactiva" })
  })

  test("cancelar (desmontaje) y volver a consultar el mismo destino relanza la consulta", async () => {
    const { fetchImpl, pendientes } = fetchManual()
    const c = crearControladorCotizacion(fetchImpl, () => {})
    c.consultar(A)
    c.cancelar()
    c.consultar(A)
    expect(pendientes).toHaveLength(2)
    pendientes[1].resolver(resp(true, { delivery: true, precioDelivery: 2, mode: "simple" }))
    await tick()
    expect(c.estado().estado).toBe("valida")
  })
})

describe("retiro y negocios solo delivery (comportamiento existente conservado)", () => {
  const fuera: EstadoCotizacionDelivery = { estado: "fuera_de_zona", clave: claveA }
  const noDisp: EstadoCotizacionDelivery = { estado: "no_disponible", clave: claveA }
  const error: EstadoCotizacionDelivery = { estado: "error", clave: claveA }
  const valida: EstadoCotizacionDelivery = { estado: "valida", clave: claveA, precioDelivery: 1, zonaNombre: null, mode: "simple" }

  test("fuera de zona con retiro habilitado → cambia a retiro", () => {
    expect(debeCambiarARetiro(fuera, "domicilio", true)).toBe(true)
    expect(debeCambiarARetiro(fuera, "domicilio", undefined)).toBe(true)
    expect(debeCambiarARetiro(noDisp, "domicilio", true)).toBe(true)
  })

  test("negocio solo delivery (retiro deshabilitado) nunca termina en retiro", () => {
    expect(debeCambiarARetiro(fuera, "domicilio", false)).toBe(false)
    expect(debeCambiarARetiro(noDisp, "domicilio", false)).toBe(false)
  })

  test("un error de consulta o una cotización válida nunca cambian el método; tampoco si ya es retiro", () => {
    expect(debeCambiarARetiro(error, "domicilio", true)).toBe(false)
    expect(debeCambiarARetiro(valida, "domicilio", true)).toBe(false)
    expect(debeCambiarARetiro(fuera, "retiro", true)).toBe(false)
  })

  test("deliveryNoDisponible sólo para fuera de zona / sin delivery", () => {
    expect([fuera, noDisp, error, valida].map(deliveryNoDisponible)).toEqual([true, true, false, false])
  })
})

describe("destinoCotizacion — sólo con negocio con delivery y coordenadas válidas", () => {
  test("casos", () => {
    expect(destinoCotizacion("x", -34.6, -58.4, true)).toEqual({ slug: "x", lat: -34.6, lng: -58.4 })
    expect(destinoCotizacion("x", -34.6, -58.4, false)).toBeNull()
    expect(destinoCotizacion("x", undefined, -58.4, true)).toBeNull()
    expect(destinoCotizacion("x", 95, -58.4, true)).toBeNull()
    expect(destinoCotizacion(undefined, -34.6, -58.4, true)).toBeNull()
  })
})
