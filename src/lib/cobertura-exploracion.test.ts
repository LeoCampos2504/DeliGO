// T7-F18-B/C/D — exploración (pura): lotes, fallos, presentación por modo.
import { describe, expect, test } from "bun:test"
import {
  aplicarExploracion,
  fetchExploracionEnLotes,
  presentacionExploracion,
  redondearPuntoExploracion,
  ubicacionExploracionValida,
} from "./cobertura-exploracion"
import { camposUbicacionPedido, esCambioConfiguracionNegocio, esRechazoCobertura, rechazoCoberturaReintentable, requiereLecturaGpsCobertura } from "./cobertura-cliente"

test("un GPS rechazado por ENFORCE pide una lectura nueva en el próximo intento aunque la ficha conserve OFF", () => {
  const coberturaOff = { requiereUbicacionParaPedir: false, pedidosOnlineSuspendidos: false, configurada: true }
  expect(requiereLecturaGpsCobertura({ metodoEntrega: "retiro", cobertura: coberturaOff })).toBe(false)
  expect(requiereLecturaGpsCobertura({ metodoEntrega: "retiro", cobertura: coberturaOff, gpsRequeridoPorServidor: true })).toBe(true)
  expect(requiereLecturaGpsCobertura({ metodoEntrega: "mesa", cobertura: coberturaOff, gpsRequeridoPorServidor: true })).toBe(false)
  expect(camposUbicacionPedido(null, Date.now())).toEqual({})
})

describe("lotes de exploración", () => {
  test("divide en lotes de 50, redondea el punto a 3 decimales y combina", async () => {
    const llamadas: Array<{ punto: { lat: number; lng: number }; ids: string[] }> = []
    const ids = Array.from({ length: 120 }, (_, i) => `n${String(i).padStart(3, "0")}`)
    const r = await fetchExploracionEnLotes({ lat: -34.603712, lng: -58.381649 }, [...ids, ids[0]], async (punto, lote) => {
      llamadas.push({ punto, ids: lote })
      return { modo: "OBSERVE", estados: Object.fromEntries(lote.map((id) => [id, "dentro" as const])) }
    })
    expect(llamadas.map((l) => l.ids.length)).toEqual([50, 50, 20])
    expect(llamadas[0].punto).toEqual({ lat: -34.604, lng: -58.382 })
    expect(Object.keys(r.estados).length).toBe(120)
    expect(r.modo).toBe("OBSERVE")
  })

  test("un lote fallido deja a sus negocios desconocidos, nunca «fuera»", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `n${String(i).padStart(3, "0")}`)
    let i = 0
    const r = await fetchExploracionEnLotes({ lat: 0, lng: 0 }, ids, async (_p, lote) =>
      i++ === 0 ? null : { modo: "ENFORCE", estados: Object.fromEntries(lote.map((id) => [id, "fuera" as const])) }
    )
    expect(Object.keys(r.estados).length).toBe(10)
    const lista = aplicarExploracion(ids.map((id) => ({ id })), { modo: "ENFORCE", hayExploracion: true, estados: r.estados })
    expect(lista.length).toBe(50)
  })

  test("redondeo y validación de la ubicación guardada", () => {
    expect(redondearPuntoExploracion({ lat: 1.23456, lng: -2.34567 })).toEqual({ lat: 1.235, lng: -2.346 })
    expect(ubicacionExploracionValida({ lat: -34, lng: -58, etiqueta: "X", origen: "localidad" })).toBe(true)
    expect(ubicacionExploracionValida({ lat: -27, lng: -59, etiqueta: "Punto en el mapa", origen: "mapa" })).toBe(true)
    expect(ubicacionExploracionValida({ lat: -27, lng: -190, etiqueta: "Punto en el mapa", origen: "mapa" })).toBe(false)
    expect(ubicacionExploracionValida({ lat: Number.NaN, lng: -58, etiqueta: "X", origen: "localidad" })).toBe(false)
    expect(ubicacionExploracionValida({ lat: -34, lng: -58, etiqueta: "", origen: "localidad" })).toBe(false)
    expect(ubicacionExploracionValida({ lat: -34, lng: -58, etiqueta: "X", origen: "otro" })).toBe(false)
    expect(ubicacionExploracionValida(null)).toBe(false)
  })
})

describe("presentación por modo (§11)", () => {
  test("sin exploración, OFF, modo desconocido o estado desconocido: normal", () => {
    expect(presentacionExploracion({ modo: "ENFORCE", hayExploracion: false, estado: "fuera" })).toBe("normal")
    expect(presentacionExploracion({ modo: "OFF", hayExploracion: true, estado: "fuera" })).toBe("normal")
    expect(presentacionExploracion({ modo: null, hayExploracion: true, estado: "fuera" })).toBe("normal")
    expect(presentacionExploracion({ modo: "ENFORCE", hayExploracion: true, estado: undefined })).toBe("normal")
  })
  test("OBSERVE etiqueta y ENFORCE oculta", () => {
    expect(presentacionExploracion({ modo: "OBSERVE", hayExploracion: true, estado: "fuera" })).toBe("fuera_etiquetado")
    expect(presentacionExploracion({ modo: "OBSERVE", hayExploracion: true, estado: "sin_adaptar" })).toBe("sin_confirmar_etiquetado")
    expect(presentacionExploracion({ modo: "OBSERVE", hayExploracion: true, estado: "sin_configurar" })).toBe("normal")
    expect(presentacionExploracion({ modo: "ENFORCE", hayExploracion: true, estado: "fuera" })).toBe("oculto")
    expect(presentacionExploracion({ modo: "ENFORCE", hayExploracion: true, estado: "sin_adaptar" })).toBe("oculto")
    expect(presentacionExploracion({ modo: "ENFORCE", hayExploracion: true, estado: "sin_configurar" })).toBe("normal")
  })
  test("OBSERVE manda los «fuera» al final conservando el orden relativo", () => {
    const lista = aplicarExploracion([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], {
      modo: "OBSERVE",
      hayExploracion: true,
      estados: { a: "fuera", b: "dentro", c: "fuera", d: "dentro" },
    })
    expect(lista.map((n) => n.id)).toEqual(["b", "d", "a", "c"])
  })
})

describe("cliente: ubicación del pedido y respuestas (§2.3)", () => {
  test("capturadaEn es position.timestamp, nunca la hora de envío", () => {
    const campos = camposUbicacionPedido({ ok: true, lat: -34, lng: -58, accuracy: 30, timestamp: 1000 }, 5000)
    expect(campos).toEqual({ ubicacionActual: { lat: -34, lng: -58, accuracy: 30, capturadaEn: 1000, enviadaEn: 5000 } })
  })
  test("errores del helper → códigos comerciales; sin lectura → sin campos", () => {
    expect(camposUbicacionPedido({ ok: false, reason: "denied" }, 1)).toEqual({ ubicacionActualError: "denegado" })
    expect(camposUbicacionPedido({ ok: false, reason: "timeout" }, 1)).toEqual({ ubicacionActualError: "timeout" })
    expect(camposUbicacionPedido({ ok: false, reason: "unavailable" }, 1)).toEqual({ ubicacionActualError: "no_disponible" })
    expect(camposUbicacionPedido({ ok: false, reason: "unsupported" }, 1)).toEqual({ ubicacionActualError: "no_soportado" })
    expect(camposUbicacionPedido(null, 1)).toEqual({})
  })
  test("sólo retiro/delivery fuera de OFF leen GPS (mesa y OFF nunca esperan)", () => {
    const on = { requiereUbicacionParaPedir: true, configurada: true, pedidosOnlineSuspendidos: false }
    const off = { ...on, requiereUbicacionParaPedir: false }
    expect(requiereLecturaGpsCobertura({ metodoEntrega: "retiro", cobertura: on })).toBe(true)
    expect(requiereLecturaGpsCobertura({ metodoEntrega: "domicilio", cobertura: on })).toBe(true)
    expect(requiereLecturaGpsCobertura({ metodoEntrega: "mesa", cobertura: on })).toBe(false)
    expect(requiereLecturaGpsCobertura({ metodoEntrega: "retiro", cobertura: off })).toBe(false)
    expect(requiereLecturaGpsCobertura({ metodoEntrega: "retiro", cobertura: undefined })).toBe(false)
  })
  test("clasificación de respuestas", () => {
    expect(esRechazoCobertura(403, "COBERTURA_CLIENTE_FUERA")).toBe(true)
    expect(esRechazoCobertura(403, "MESA_GEOFENCE_FUERA")).toBe(false)
    expect(esRechazoCobertura(409, "COBERTURA_CLIENTE_FUERA")).toBe(false)
    expect(esCambioConfiguracionNegocio(409, "CONFIGURACION_NEGOCIO_CAMBIO")).toBe(true)
    expect(rechazoCoberturaReintentable("COBERTURA_GPS_IMPRECISO")).toBe(true)
    expect(rechazoCoberturaReintentable("COBERTURA_DESTINO_FUERA")).toBe(false)
  })
})
