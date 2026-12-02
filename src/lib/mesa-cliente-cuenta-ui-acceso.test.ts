// T7-F5 (F-T7-16, variante A) — reductor puro del panel de cuenta pública de mesa: pérdida de sesión,
// descarte de la cuenta anterior, respuestas tardías, recuperación por verificación y ocupación cerrada.
// También el clasificador del rechazo de pedido (sólo la credencial de ocupación cuenta como pérdida).
import { describe, expect, test } from "bun:test"
import type { MesaClienteCuentaActiva, MesaClienteCuentaOutcome } from "./mesa-cliente-cuenta-client"
import {
  computeMesaClienteCuentaUiStateFromStore,
  createMesaClienteCuentaStore,
  mesaClienteCuentaSessionKey,
  reduceMesaClienteCuentaStore,
  type MesaClienteCuentaEvent,
  type MesaClienteCuentaStore,
} from "./mesa-cliente-cuenta-ui"
import { clasificarRechazoPedidoMesa } from "./mesa-acceso-pedido"

const KEY = mesaClienteCuentaSessionKey("paola-vinal", 2)

const cuenta = (total: number): MesaClienteCuentaActiva => ({
  pedidos: [],
  totalGeneral: total,
  pedidosIncluidosCount: 1,
  pedidosExcluidosCount: 0,
  pedidosPendientesCount: 0,
  puedeCerrar: true,
  negocioNombre: "Paola Viñal",
  mesaNumero: 2,
})

const activa = (total: number): MesaClienteCuentaOutcome => ({ kind: "activa", cuenta: cuenta(total) })
const SIN_SESION: MesaClienteCuentaOutcome = { kind: "sin_sesion" }
const CERRADA: MesaClienteCuentaOutcome = { kind: "cerrada" }
const ERROR: MesaClienteCuentaOutcome = { kind: "error" }

let seq = 0
function aplicar(store: MesaClienteCuentaStore, ...eventos: MesaClienteCuentaEvent[]) {
  return eventos.reduce(reduceMesaClienteCuentaStore, store)
}
/** Consulta completa (inicio + respuesta) con un número de orden nuevo. */
function consulta(store: MesaClienteCuentaStore, outcome: MesaClienteCuentaOutcome, sessionKey = KEY) {
  const n = ++seq
  return aplicar(store, { type: "request_started", sessionKey, seq: n }, { type: "outcome", sessionKey, seq: n, outcome })
}
const ui = (store: MesaClienteCuentaStore) => computeMesaClienteCuentaUiStateFromStore(store)
/** Ningún estado visible puede contener un importe. */
function sinImportes(store: MesaClienteCuentaStore) {
  expect(store.lastGoodCuenta).toBeNull()
  expect(JSON.stringify(ui(store))).not.toContain("totalGeneral")
}

describe("T7-F5 F-T7-16 — comportamiento existente que se conserva", () => {
  test("sin sesión previa en esta pestaña, sin_sesion sigue oculto (mesa sin cuenta todavía)", () => {
    const s = consulta(createMesaClienteCuentaStore(KEY), SIN_SESION)
    expect(ui(s).kind).toBe("hidden")
  })

  test("error de red transitorio SIN pérdida confirmada: conserva la cuenta anterior marcada desactualizada", () => {
    const s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(1500)), ERROR)
    expect(ui(s)).toEqual({ kind: "activa", cuenta: cuenta(1500), stale: true })
  })
})

describe("T7-F5 F-T7-16 — pérdida de sesión", () => {
  test("6. cuenta activa que pasa a sin_sesion → aviso acceso_perdido y la cuenta anterior se descarta", () => {
    const s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(2300)), SIN_SESION)
    expect(ui(s)).toEqual({ kind: "acceso_perdido" })
    sinImportes(s)
  })

  test("6b. verificación confirmada (sin cuenta activa todavía) y luego sin_sesion → acceso_perdido", () => {
    const s = consulta(aplicar(createMesaClienteCuentaStore(KEY), { type: "verificacion_confirmada", sessionKey: KEY }), SIN_SESION)
    expect(ui(s).kind).toBe("acceso_perdido")
  })

  test("7. pérdida de sesión seguida de errores de red: nunca vuelve a mostrar importes anteriores", () => {
    let s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(2300)), SIN_SESION)
    s = consulta(s, ERROR)
    s = consulta(s, ERROR)
    expect(ui(s)).toEqual({ kind: "acceso_perdido" })
    sinImportes(s)
  })

  test("12a. pedido rechazado por credencial inválida (evento de la página) → acceso_perdido, cuenta descartada", () => {
    const s = aplicar(consulta(createMesaClienteCuentaStore(KEY), activa(900)), { type: "acceso_perdido", sessionKey: KEY })
    expect(ui(s).kind).toBe("acceso_perdido")
    sinImportes(s)
    // y un error de red posterior tampoco la resucita
    expect(ui(consulta(s, ERROR)).kind).toBe("acceso_perdido")
  })

  test("el polling no recupera solo: sin_sesion repetido mantiene el aviso (la recuperación es una acción consciente)", () => {
    let s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(100)), SIN_SESION)
    for (let i = 0; i < 5; i++) s = consulta(s, SIN_SESION)
    expect(ui(s).kind).toBe("acceso_perdido")
  })
})

describe("T7-F5 F-T7-16 — recuperación", () => {
  test("8. verificación de ubicación válida (inside + occupancyReady) y recarga → cuenta activa nueva, sin el aviso", () => {
    let s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(100)), SIN_SESION)
    s = aplicar(s, { type: "verificacion_confirmada", sessionKey: KEY })
    expect(ui(s).kind).toBe("hidden") // hasta que llegue la recarga inmediata
    s = consulta(s, activa(450))
    expect(ui(s)).toEqual({ kind: "activa", cuenta: cuenta(450), stale: false })
  })

  test("8b. otra pestaña re-verificó esta MISMA mesa: una consulta activa limpia el aviso", () => {
    let s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(100)), SIN_SESION)
    s = consulta(s, activa(100))
    expect(ui(s).kind).toBe("activa")
  })

  test("8c. verificación confirmada pero la recarga sigue en sin_sesion → vuelve el aviso (nunca éxito falso)", () => {
    let s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(100)), SIN_SESION)
    s = consulta(aplicar(s, { type: "verificacion_confirmada", sessionKey: KEY }), SIN_SESION)
    expect(ui(s).kind).toBe("acceso_perdido")
  })
})

describe("T7-F5 F-T7-16 — respuestas tardías y aislamiento", () => {
  test("10. una respuesta de una consulta anterior que llega después de la última se descarta", () => {
    let s = consulta(createMesaClienteCuentaStore(KEY), activa(100))
    s = aplicar(s, { type: "request_started", sessionKey: KEY, seq: 900 }) // consulta vieja
    s = aplicar(s, { type: "request_started", sessionKey: KEY, seq: 901 }) // consulta nueva
    s = aplicar(s, { type: "outcome", sessionKey: KEY, seq: 901, outcome: SIN_SESION })
    s = aplicar(s, { type: "outcome", sessionKey: KEY, seq: 900, outcome: activa(100) }) // tardía
    expect(ui(s).kind).toBe("acceso_perdido")
    sinImportes(s)
  })

  test("10b. una consulta en vuelo al confirmarse la pérdida por un pedido no puede resucitar la cuenta", () => {
    let s = consulta(createMesaClienteCuentaStore(KEY), activa(100))
    s = aplicar(s, { type: "request_started", sessionKey: KEY, seq: 950 })
    s = aplicar(s, { type: "acceso_perdido", sessionKey: KEY })
    s = aplicar(s, { type: "outcome", sessionKey: KEY, seq: 950, outcome: activa(100) })
    expect(ui(s).kind).toBe("acceso_perdido")
    sinImportes(s)
  })

  test("5. eventos de otro negocio/mesa nunca se aplican; cambiar de mesa reinicia todo el estado", () => {
    const OTRA = mesaClienteCuentaSessionKey("test_t44_r1d_negocio_b_4135ea7a", 2)
    let s = consulta(createMesaClienteCuentaStore(KEY), activa(100))
    s = aplicar(s, { type: "acceso_perdido", sessionKey: OTRA }, { type: "verificacion_confirmada", sessionKey: OTRA })
    s = aplicar(s, { type: "request_started", sessionKey: OTRA, seq: 990 }, { type: "outcome", sessionKey: OTRA, seq: 990, outcome: activa(7777) })
    expect(ui(s)).toEqual({ kind: "activa", cuenta: cuenta(100), stale: false })
    const otra = aplicar(s, { type: "session_changed", sessionKey: OTRA })
    expect(otra).toEqual(createMesaClienteCuentaStore(OTRA))
    expect(ui(otra).kind).toBe("loading")
  })
})

describe("T7-F5 F-T7-16 — ocupación cerrada", () => {
  test("11. cerrada conserva el mensaje existente y descarta la cuenta; un error posterior no la resucita", () => {
    let s = consulta(consulta(createMesaClienteCuentaStore(KEY), activa(3100)), CERRADA)
    expect(ui(s)).toEqual({ kind: "cerrada" })
    sinImportes(s)
    s = consulta(s, ERROR)
    expect(ui(s).kind).toBe("error")
    sinImportes(s)
  })

  test("11b. tras cerrada, el sin_sesion siguiente (cookie limpiada por el servidor) vuelve a ocultar como antes", () => {
    const s = consulta(consulta(consulta(createMesaClienteCuentaStore(KEY), activa(3100)), CERRADA), SIN_SESION)
    expect(ui(s).kind).toBe("hidden")
    sinImportes(s)
  })
})

describe("T7-F5 F-T7-16 — clasificación del rechazo de pedido", () => {
  test("12b. sólo 403 MESA_OCCUPANCY_REQUIRED / MESA_OCCUPANCY_INVALID son pérdida de la credencial", () => {
    expect(clasificarRechazoPedidoMesa(403, "MESA_OCCUPANCY_INVALID")).toBe("credencial_ocupacion")
    expect(clasificarRechazoPedidoMesa(403, "MESA_OCCUPANCY_REQUIRED")).toBe("credencial_ocupacion")
  })

  test("12c. ningún otro 403 (geocerca, permisos, sin código) ni otro status cuenta como pérdida de sesión", () => {
    for (const [status, code] of [
      [403, "MESA_GEOFENCE_OUTSIDE"],
      [403, "MESA_GEOFENCE_INACCURATE"],
      [403, "FORBIDDEN"],
      [403, undefined],
      [403, null],
      [409, "MESA_OCCUPANCY_UNAVAILABLE"],
      [409, "MESA_OCCUPANCY_INVALID"],
      [401, "MESA_OCCUPANCY_INVALID"],
      [500, "MESA_OCCUPANCY_REQUIRED"],
    ] as const) {
      expect(clasificarRechazoPedidoMesa(status, code)).toBe("otro")
    }
  })
})
