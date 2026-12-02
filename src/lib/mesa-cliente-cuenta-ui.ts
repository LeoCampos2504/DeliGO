import type { MesaClienteCuentaActiva, MesaClienteCuentaOutcome } from "@/lib/mesa-cliente-cuenta-client"

// ============================================
// DeliGO — Máquina de estados pura de la cuenta pública de mesa (23-B)
// ============================================
// Sin React: decide qué debe mostrar la UI a partir del último resultado de
// fetch y del último dato bueno conocido — testeable sin infraestructura
// DOM (no hay React Testing Library/Playwright/Vitest en el repo, ver
// mesa-pedido-cancelacion-ui-contract.test.ts de 23-A2 para el mismo
// criterio ya aplicado antes).
//
// Reglas (sección 18/31 del prompt 23-B):
//   - "sin_sesion" nunca se muestra como error — la mayoría de las mesas
//     nunca tendrán una cuenta pública activa (geocerca no calibrada,
//     cliente que todavía no fue confirmado "inside"), así que no es un
//     estado alarmante: el panel simplemente no se muestra ("hidden").
//   - "cerrada" SIEMPRE se muestra (mensaje fijo), incluso si after un
//     fetch fallido posterior — una vez que sabemos que la sesión propia de
//     esta mesa terminó, no hay "dato más fresco" que la contradiga.
//   - Un fetch fallido con datos previos "activa" buenos: se conservan los
//     datos previos pero marcados `stale`, nunca se ocultan de golpe (no
//     queremos parpadeo por una falla de red transitoria) y nunca se
//     muestran como si fueran frescos (se expone `stale: true` para que la
//     UI lo indique).
//   - Un fetch fallido SIN dato previo bueno: estado "error" explícito con
//     reintento manual — nunca se inventa un total ni se asume "sin_sesion".
//   - Un cambio de `sessionKey` (slug+mesa) SIEMPRE resetea a "loading" —
//     nunca debe mostrarse la cuenta de una mesa anterior mientras se
//     valida la nueva (evita el parpadeo de datos obsoletos de OTRA mesa).
//
// T7-F5 (F-T7-16, variante A aprobada por el operador): hay UNA credencial de
// mesa por navegador. Si esta pestaña ya tuvo una cuenta activa o una
// verificación de ubicación confirmada (inside + occupancyReady) y después
// recibe "sin_sesion", o un pedido es rechazado por credencial de ocupación
// inválida, la pérdida de autorización está confirmada por el servidor:
//   - el estado pasa a "acceso_perdido" (aviso + verificar ubicación), nunca a
//     "hidden" en silencio;
//   - la última cuenta buena se DESCARTA (también ante "cerrada"): un error de
//     red posterior nunca vuelve a mostrar importes anteriores;
//   - las respuestas de consultas anteriores (seq distinto del último pedido)
//     se descartan;
//   - nunca se recupera solo: la recuperación es la acción consciente
//     "Verificar ubicación" (flujo de geocerca existente). Dos pestañas que se
//     re-verificaran solas desde el polling se quitarían la cookie entre sí.
// Un error de red SIN pérdida confirmada conserva el comportamiento anterior
// (dato previo de la misma sesión marcado como desactualizado).

export interface MesaClienteCuentaUiInput {
  /** Identifica la mesa/negocio actuales (ej. `${slug}:${mesaNumero}`) — un cambio fuerza "loading". */
  sessionKey: string
  /** Clave de sesión con la que se obtuvo el último resultado bueno conocido, si existe. */
  lastGoodSessionKey: string | null
  /** Último resultado de fetch, o `null` si todavía no se completó ninguno para `sessionKey`. */
  lastOutcome: MesaClienteCuentaOutcome | null
  /** Última cuenta "activa" conocida (de cualquier fetch anterior con éxito) — para no perderla ante un error transitorio. */
  lastGoodCuenta: MesaClienteCuentaActiva | null
  /** Hay un fetch en curso ahora mismo (primer intento o reintento manual). */
  fetching: boolean
  /** T7-F5 (F-T7-16): el servidor confirmó que este navegador perdió la credencial de esta mesa. */
  accesoPerdido?: boolean
}

export type MesaClienteCuentaUiState =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "cerrada" }
  | { kind: "activa"; cuenta: MesaClienteCuentaActiva; stale: boolean }
  | { kind: "error"; stale: false }
  | { kind: "acceso_perdido" }

export function computeMesaClienteCuentaUiState(input: MesaClienteCuentaUiInput): MesaClienteCuentaUiState {
  const { sessionKey, lastGoodSessionKey, lastOutcome, lastGoodCuenta, fetching, accesoPerdido } = input

  // T7-F5 (F-T7-16): pérdida de autorización confirmada — tiene prioridad sobre
  // cualquier dato anterior; nunca se muestra una cuenta ni un importe.
  if (accesoPerdido) {
    return { kind: "acceso_perdido" }
  }

  // Cambio de mesa/negocio: nunca mostrar el dato de la sesión anterior,
  // ni siquiera como "stale" — es una cuenta de OTRA ocupación.
  const goodCuentaApplies = lastGoodSessionKey === sessionKey ? lastGoodCuenta : null

  if (lastOutcome === null) {
    return { kind: "loading" }
  }

  if (lastOutcome.kind === "sin_sesion") {
    return { kind: "hidden" }
  }

  if (lastOutcome.kind === "cerrada") {
    return { kind: "cerrada" }
  }

  if (lastOutcome.kind === "activa") {
    return { kind: "activa", cuenta: lastOutcome.cuenta, stale: false }
  }

  // lastOutcome.kind === "error"
  if (goodCuentaApplies) {
    return { kind: "activa", cuenta: goodCuentaApplies, stale: true }
  }
  if (fetching) {
    return { kind: "loading" }
  }
  return { kind: "error", stale: false }
}

// ============================================
// T7-F5 (F-T7-16) — estado del panel como reductor puro
// ============================================

/** Clave de sesión del panel: la misma que usa la página para avisar verificaciones y pérdidas. */
export function mesaClienteCuentaSessionKey(slug: string, mesaNumero: number): string {
  return `${slug}:${mesaNumero}`
}

export interface MesaClienteCuentaStore {
  sessionKey: string
  lastOutcome: MesaClienteCuentaOutcome | null
  /** Última cuenta "activa" de ESTA sessionKey; se descarta ante sin_sesion, cerrada o acceso perdido. */
  lastGoodCuenta: MesaClienteCuentaActiva | null
  fetching: boolean
  /** Esta pestaña tuvo una cuenta activa o una verificación de ubicación confirmada para esta mesa. */
  sesionConfirmada: boolean
  accesoPerdido: boolean
  /** Único pedido cuyo resultado se acepta; `null` = ninguno (las respuestas en vuelo se descartan). */
  latestSeq: number | null
}

export type MesaClienteCuentaEvent =
  | { type: "session_changed"; sessionKey: string }
  | { type: "request_started"; sessionKey: string; seq: number }
  | { type: "outcome"; sessionKey: string; seq: number; outcome: MesaClienteCuentaOutcome }
  /** La página confirmó inside + occupancyReady para esta mesa. */
  | { type: "verificacion_confirmada"; sessionKey: string }
  /** Un pedido de esta mesa fue rechazado por credencial de ocupación inválida. */
  | { type: "acceso_perdido"; sessionKey: string }

export function createMesaClienteCuentaStore(sessionKey: string): MesaClienteCuentaStore {
  return {
    sessionKey,
    lastOutcome: null,
    lastGoodCuenta: null,
    fetching: false,
    sesionConfirmada: false,
    accesoPerdido: false,
    latestSeq: null,
  }
}

export function reduceMesaClienteCuentaStore(
  store: MesaClienteCuentaStore,
  event: MesaClienteCuentaEvent
): MesaClienteCuentaStore {
  if (event.type === "session_changed") {
    return event.sessionKey === store.sessionKey ? store : createMesaClienteCuentaStore(event.sessionKey)
  }
  // Nunca se aplica un evento de otra mesa/negocio.
  if (event.sessionKey !== store.sessionKey) return store

  switch (event.type) {
    case "request_started":
      return { ...store, latestSeq: event.seq, fetching: true }

    case "outcome": {
      // Respuesta tardía de una consulta anterior (o invalidada): se descarta.
      if (store.latestSeq === null || event.seq !== store.latestSeq) return store
      const { outcome } = event
      if (outcome.kind === "activa") {
        return {
          ...store,
          lastOutcome: outcome,
          lastGoodCuenta: outcome.cuenta,
          fetching: false,
          sesionConfirmada: true,
          accesoPerdido: false,
        }
      }
      if (outcome.kind === "sin_sesion") {
        return {
          ...store,
          lastOutcome: outcome,
          lastGoodCuenta: null,
          fetching: false,
          accesoPerdido: store.accesoPerdido || store.sesionConfirmada,
        }
      }
      if (outcome.kind === "cerrada") {
        // Comportamiento existente ("Esta cuenta de mesa ya no está activa"), sin
        // conservar la cuenta: nunca puede resucitar ante un error posterior. La
        // sesión de esta pestaña terminó; un "sin_sesion" siguiente (cookie ya
        // limpiada por el servidor) vuelve a ocultar el panel como antes.
        return {
          ...store,
          lastOutcome: outcome,
          lastGoodCuenta: null,
          fetching: false,
          sesionConfirmada: false,
          accesoPerdido: false,
        }
      }
      // error de red/servidor: sin pérdida confirmada, conserva lo que había.
      return { ...store, lastOutcome: outcome, fetching: false }
    }

    case "verificacion_confirmada":
      return { ...store, sesionConfirmada: true, accesoPerdido: false }

    case "acceso_perdido":
      return {
        ...store,
        lastOutcome: { kind: "sin_sesion" },
        lastGoodCuenta: null,
        fetching: false,
        sesionConfirmada: true,
        accesoPerdido: true,
        // Toda consulta en vuelo es anterior a la pérdida confirmada: se descarta.
        latestSeq: null,
      }
  }
}

export function computeMesaClienteCuentaUiStateFromStore(store: MesaClienteCuentaStore): MesaClienteCuentaUiState {
  return computeMesaClienteCuentaUiState({
    sessionKey: store.sessionKey,
    lastGoodSessionKey: store.lastGoodCuenta ? store.sessionKey : null,
    lastOutcome: store.lastOutcome,
    lastGoodCuenta: store.lastGoodCuenta,
    fetching: store.fetching,
    accesoPerdido: store.accesoPerdido,
  })
}
