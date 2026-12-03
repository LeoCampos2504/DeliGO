import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type LatLng = { lat: number; lng: number; wrap: () => LatLng }
let clickMapa: ((evento: { latlng: LatLng }) => void) | undefined
const moverMarcador = mock(() => undefined)
const dibujarMarcador = mock(() => ({ addTo: () => ({ setLatLng: moverMarcador }) }))
const leerGps = mock(() => Promise.resolve({ ok: false, reason: "denied" }))

mock.module("leaflet", () => ({
  default: {
    map: () => ({
      on: (_evento: string, callback: typeof clickMapa) => { clickMapa = callback },
      remove: () => { clickMapa = undefined },
    }),
    tileLayer: () => ({ addTo: () => undefined }),
    circleMarker: dibujarMarcador,
    Util: { wrapNum: (lng: number) => lng },
  },
}))
mock.module("@/lib/client-geolocation", () => ({ getFreshClientLocation: leerGps }))

const React = await import("react")
const { act } = React
const { createRoot } = await import("react-dom/client")
const { ExplorationLocationSelector } = await import("./exploration-location-selector")
const { useExploracionStore } = await import("@/store/exploracion-store")
const { useCartStore } = await import("@/store/cart-store")

const fetchOriginal = globalThis.fetch
let root: ReturnType<typeof createRoot> | undefined

afterEach(() => {
  act(() => root?.unmount())
  document.body.replaceChildren()
  globalThis.fetch = fetchOriginal
  localStorage.clear()
})
afterAll(() => GlobalRegistrator.unregister())

function boton(texto: string) {
  const resultado = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === texto)
  if (!resultado) throw new Error(`No se encontró el botón «${texto}»`)
  return resultado
}

async function elegirMapa() {
  await act(async () => {
    boton("Elegir ubicación en el mapa").click()
  })
  for (let i = 0; !clickMapa && i < 20; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
  }
  expect(clickMapa).toBeDefined()
}

function marcar(lat: number, lng: number) {
  const latlng: LatLng = { lat, lng, wrap: () => latlng }
  act(() => clickMapa?.({ latlng }))
}

test("el mapa mantiene un borrador, cancela sin escribir y confirma sólo la exploración", async () => {
  globalThis.fetch = mock(async () => new Response(null, { status: 503 })) as unknown as typeof fetch
  const entrega = { lat: -34, lng: -58, direccion: "Calle Ficticia 123", referencia: "" }
  const anterior = { lat: -33, lng: -57, etiqueta: "Exploración anterior", origen: "localidad" as const }
  useCartStore.getState().setDeliveryAddress(entrega)
  useExploracionStore.getState().setUbicacion(anterior)
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root?.render(React.createElement(ExplorationLocationSelector, { deliveryAddress: entrega })))
  await act(async () => boton("Explorando en: Exploración anterior").click())

  await elegirMapa()
  expect(boton("Explorar desde este punto").disabled).toBe(true)
  marcar(-27, -59)
  expect(dibujarMarcador).toHaveBeenCalledWith([-27, -59], expect.any(Object))
  expect(useExploracionStore.getState().ubicacion).toEqual(anterior)
  act(() => boton("Cancelar").click())
  expect(useExploracionStore.getState().ubicacion).toEqual(anterior)

  await elegirMapa()
  marcar(-32, -64)
  marcar(-31, -64)
  expect(moverMarcador).toHaveBeenCalledWith([-31, -64])
  act(() => boton("Explorar desde este punto").click())
  const seleccion = { lat: -31, lng: -64, etiqueta: "Punto en el mapa", origen: "mapa" as const }
  expect(useExploracionStore.getState().ubicacion).toEqual(seleccion)
  expect(useCartStore.getState().deliveryAddress).toEqual(entrega)
  expect(leerGps).not.toHaveBeenCalled()
  expect(JSON.parse(localStorage.getItem("deligo-exploracion-v1") ?? "{}").state.ubicacion).toEqual(seleccion)
  await act(async () => { await useExploracionStore.persist.rehydrate() })
  expect(useExploracionStore.getState().ubicacion).toEqual(seleccion)
})
