// P2-T29A — Order Transition Authority
// ============================================
// Autoridad compartida MÍNIMA y pura (sin DB/HTTP/Prisma/notificaciones/UI)
// para validar transiciones de `Pedido.estado`. Extraída para eliminar la
// duplicación real encontrada en la auditoría P2-T29 (al menos 3 copias
// independientes de reglas de transición: `VALID_TRANSITIONS` en
// negocio/pedidos/[id]/estado, `TRANSICIONES` en operaciones/pyr/pedidos/
// [id]/estado, `REQUIRED_CURRENT` en operaciones/salon/pedidos/[id]/estado).
//
// Esta autoridad expone DOS grafos deliberadamente distintos:
//   - ACTIVE_FORWARD_TRANSITIONS: el grafo REALMENTE vigente hoy en las APIs
//     productivas (sin `aceptado`/`esperando_repartidor`). Es lo único que
//     los endpoints consumen en T29A.
//   - TARGET_FORWARD_TRANSITIONS: el grafo objetivo de P2-T29
//     (codex-reports/P2_T29_ESPERANDO_REPARTIDOR_ACCEPTANCE_REDESIGN_AUDIT_AND_DESIGN.md),
//     con `aceptado`/`esperando_repartidor` ya incluidos. NINGÚN endpoint lo
//     consume todavía — sólo existe para tests puros y como base lista para
//     T29B/T29C. Activarlo en una API productiva es explícitamente trabajo
//     de T29B/T29C, no de T29A.
//
// No es una state machine genérica ni usa ninguna librería externa — son
// tablas planas + funciones puras, deliberadamente pequeñas y legibles.

export type MetodoEntrega = "domicilio" | "retiro" | "mesa"

export const CANONICAL_ACCEPTED_STATE = "aceptado" as const
export const CANONICAL_WAITING_DRIVER_STATE = "esperando_repartidor" as const

// P2-T29C: antes de T29C, "disponible para que un repartidor lo tome" se
// representaba con `en_camino` + `repartidorId=null` (ver
// ACTIVE_FORWARD_TRANSITIONS abajo). T29C introduce `esperando_repartidor`
// como el estado CANÓNICO de disponibilidad y reduce `en_camino` a
// "ya asignado, en viaje" — pero NEGOCIO_T29B_ROLLOUT_FORWARD_TRANSITIONS
// (abajo) sigue aceptando la arista legacy `preparando->en_camino` directa
// durante el rollout (compatibilidad hacia atrás para un cliente HTTP viejo
// en caché), así que un pedido puede llegar a `en_camino`+`repartidorId=null`
// incluso DESPUÉS del deploy de T29C. `LEGACY_AVAILABLE_DELIVERY_STATE`
// nombra explícitamente ese único caso de compatibilidad — nunca se agrega
// un tercer valor ni se generaliza a otros estados.
export const LEGACY_AVAILABLE_DELIVERY_STATE = "en_camino" as const

// Decisiones de producto ya cerradas (P2-T29 audit + operador) — no abiertas,
// no re-preguntar. Documentadas aquí como valores nombrados y cubiertas por
// test puro, aunque T29A no las active todavía en ninguna API.
export const CLIENTE_PUEDE_CANCELAR_EN_ACEPTADO = true
export const MESA_PASA_POR_ACEPTADO = false

export const TERMINAL_ESTADOS = ["entregado", "cancelado"] as const

// P2-T42: única fuente de verdad de "¿este pedido no-mesa está activo para
// PyR?" — antes de esta tarea, la MISMA lista literal (sin `aceptado` ni
// `esperando_repartidor`) estaba copiada de forma idéntica en 10 archivos
// distintos (paneles, listados, detalle, mensajes/adjuntos — Terminal y
// Empleado), reproduciendo exactamente el mismo patrón de duplicación que
// motivó extraer `order-transitions.ts` en P2-T29A. Se consolida acá para
// que agregar un estado activo nuevo (como acá) nunca vuelva a requerir
// tocar 10 archivos a mano ni arriesgue que alguno quede desincronizado.
export const PYR_ACTIVE_ESTADOS_NO_MESA = [
  "recibido",
  CANONICAL_ACCEPTED_STATE,
  "preparando",
  CANONICAL_WAITING_DRIVER_STATE,
  "en_camino",
  "listo_para_retirar",
] as const

export function isTerminalEstado(estado: string): boolean {
  return (TERMINAL_ESTADOS as readonly string[]).includes(estado)
}

type ForwardGraph = Record<MetodoEntrega, Record<string, string[]>>

// Grafo ACTIVO — exactamente el comportamiento real vigente hoy, reconstruido
// de las 3 tablas existentes (nunca más permisivo que la unión real de las
// combinaciones que la UI de cada rol efectivamente puede disparar):
//   - domicilio: recibido→preparando→en_camino (en_camino→entregado lo maneja
//     el repartidor, no Negocio/Operaciones — fuera de esta autoridad)
//   - retiro: recibido→preparando→listo_para_retirar→entregado
//   - mesa: recibido→preparando→listo_para_retirar→entregado
export const ACTIVE_FORWARD_TRANSITIONS: ForwardGraph = {
  domicilio: {
    recibido: ["preparando"],
    preparando: ["en_camino"],
  },
  retiro: {
    recibido: ["preparando"],
    preparando: ["listo_para_retirar"],
    listo_para_retirar: ["entregado"],
  },
  mesa: {
    recibido: ["preparando"],
    preparando: ["listo_para_retirar"],
    listo_para_retirar: ["entregado"],
  },
}

// Grafo de ROLLOUT para pedidos domicilio/retiro — originalmente exclusivo
// de negocio/pedidos/[id]/estado/route.ts (T29B), y desde P2-T42 REUTILIZADO
// tal cual (mismo objeto, sin copia) por operaciones/pyr/pedidos/[id]/estado
// (Terminal) y por los endpoints fijos operativo/pyr/pedidos/[id]/{aceptar,
// preparar,buscar-repartidor} (Empleado) — PyR gestiona el MISMO ciclo de
// vida de domicilio/retiro que Negocio, así que comparte la MISMA autoridad
// de transición en vez de duplicarla (el nombre `NEGOCIO_...` quedó como
// histórico; renombrarlo tocaría innecesariamente los call-sites ya
// existentes de Negocio). Combina, para cada origen, la arista NUEVA (hacia
// aceptado/esperando_repartidor) con la arista LEGACY que ya existía
// (recibido->preparando directo, preparando->en_camino directo) — ambas
// coexisten durante el rollout porque un pedido creado hoy y uno creado
// después del deploy pueden competir por la MISMA transición sin que ninguno
// se rompa. La UI nueva (Negocio y, desde P2-T42, PyR) sólo ofrece botones
// para el camino nuevo; el camino legacy sigue aceptado a nivel de API por
// si algo (un cliente HTTP viejo, un reintento) todavía lo envía. Mesa es
// idéntico a ACTIVE_FORWARD_TRANSITIONS (nunca tuvo camino legacy que
// preservar aquí, y nunca recibe `aceptado`: MESA_PASA_POR_ACEPTADO=false;
// PyR nunca gestiona mesa de todos modos, ver `metodoEntrega: { not: "mesa" }`
// en sus propios endpoints). Deliberadamente NO incluye ninguna entrada
// con origen `esperando_repartidor` — ese avance (->en_camino) es exclusivo
// de la aceptación de Repartidor (T29C), nunca una acción de Negocio.
export const NEGOCIO_T29B_ROLLOUT_FORWARD_TRANSITIONS: ForwardGraph = {
  domicilio: {
    recibido: [CANONICAL_ACCEPTED_STATE, "preparando"], // nuevo + legacy
    [CANONICAL_ACCEPTED_STATE]: ["preparando"],
    preparando: [CANONICAL_WAITING_DRIVER_STATE, "en_camino"], // nuevo + legacy
  },
  retiro: {
    recibido: [CANONICAL_ACCEPTED_STATE, "preparando"], // nuevo + legacy
    [CANONICAL_ACCEPTED_STATE]: ["preparando"],
    preparando: ["listo_para_retirar"],
    listo_para_retirar: ["entregado"],
  },
  mesa: {
    recibido: ["preparando"],
    preparando: ["listo_para_retirar"],
    listo_para_retirar: ["entregado"],
  },
}

// Grafo OBJETIVO (P2-T29) — con `aceptado`/`esperando_repartidor`. MESA
// deliberadamente NO recibe `aceptado` (MESA_PASA_POR_ACEPTADO=false): no
// existe la ventana de decisión remota que ese estado expone en
// domicilio/retiro (ver el audit, §2). Sin uso productivo en T29A; a partir
// de T29B, `NEGOCIO_T29B_ROLLOUT_FORWARD_TRANSITIONS` (arriba) es el grafo
// realmente activo para Negocio — este sigue siendo la referencia pura del
// grafo FINAL (sin las aristas legacy de compatibilidad).
export const TARGET_FORWARD_TRANSITIONS: ForwardGraph = {
  domicilio: {
    recibido: [CANONICAL_ACCEPTED_STATE],
    [CANONICAL_ACCEPTED_STATE]: ["preparando"],
    preparando: [CANONICAL_WAITING_DRIVER_STATE],
    [CANONICAL_WAITING_DRIVER_STATE]: ["en_camino"],
    en_camino: ["entregado"],
  },
  retiro: {
    recibido: [CANONICAL_ACCEPTED_STATE],
    [CANONICAL_ACCEPTED_STATE]: ["preparando"],
    preparando: ["listo_para_retirar"],
    listo_para_retirar: ["entregado"],
  },
  mesa: {
    recibido: ["preparando"],
    preparando: ["listo_para_retirar"],
    listo_para_retirar: ["entregado"],
  },
}

/**
 * Valida una transición NO-cancelación contra un grafo dado (activo u
 * objetivo). Cancelación se valida por separado (ver canTransitionToCancelled)
 * porque cualquier estado no-terminal puede cancelarse, independientemente
 * del grafo "hacia adelante".
 */
export function isValidForwardTransition(
  graph: ForwardGraph,
  metodoEntrega: MetodoEntrega,
  estadoActual: string,
  estadoNuevo: string
): boolean {
  const allowed = graph[metodoEntrega]?.[estadoActual]
  return Array.isArray(allowed) && allowed.includes(estadoNuevo)
}

// Estados no-terminales desde los que hoy se permite cancelar (idéntico para
// las 3 modalidades: cualquier no-terminal). `target`/`rollout` agregan los
// 2 estados nuevos, reflejando CLIENTE_PUEDE_CANCELAR_EN_ACEPTADO — la
// política de cancelación es la MISMA en el grafo objetivo y en el rollout
// de T29B (nunca cambia entre una fase y otra, sólo qué transiciones hacia
// ADELANTE están activas cambia).
const CANCELLABLE_STATES_ACTIVE = ["recibido", "preparando", "en_camino", "listo_para_retirar"]
const CANCELLABLE_STATES_TARGET = [
  ...CANCELLABLE_STATES_ACTIVE,
  CANONICAL_ACCEPTED_STATE,
  CANONICAL_WAITING_DRIVER_STATE,
]

export function canTransitionToCancelled(estado: string, graph: "active" | "target" | "rollout" = "active"): boolean {
  const list = graph === "active" ? CANCELLABLE_STATES_ACTIVE : CANCELLABLE_STATES_TARGET
  return list.includes(estado)
}

// P2-T29C: único punto de verdad para "¿este pedido es una oferta de
// delivery visible para Repartidor?" — usado tanto por el filtro de
// disponibilidad (GET /api/repartidor/pedidos) como por la validación previa
// a la aceptación CAS (POST /api/repartidor/pedidos/[id]/aceptar) y por
// auto-cancel, así los 3 call sites nunca pueden divergir sobre qué cuenta
// como "disponible". Sólo domicilio; nunca retiro/mesa (MESA_PASA_POR_
// ACEPTADO=false ya establece que mesa no tiene ventana de disponibilidad
// remota — retiro tampoco expone repartidor).
export function isAvailableForDriverAcceptance(estado: string, metodoEntrega: MetodoEntrega): boolean {
  if (metodoEntrega !== "domicilio") return false
  return estado === CANONICAL_WAITING_DRIVER_STATE || estado === LEGACY_AVAILABLE_DELIVERY_STATE
}

// T7-F19-C2: rango de avance del estado de un pedido. Toda escritura de `Pedido.estado` avanza de
// rango (o, en un único caso heredado, conserva el mismo estado): un pedido nunca vuelve a un estado
// anterior y, por lo tanto, nunca repite un estado. La revisión de novedades del invitado
// (`accesos_pedido_invitado.estadoRevisado`) depende de esta propiedad; la protegen una prueba pura
// sobre los grafos y un contrato estático sobre las escrituras reales.
export const RANGO_ESTADO_PEDIDO: Readonly<Record<string, number>> = {
  recibido: 0,
  confirmado: 1, // heredado: ningún flujo activo lo emite
  [CANONICAL_ACCEPTED_STATE]: 1,
  preparando: 2,
  [CANONICAL_WAITING_DRIVER_STATE]: 3,
  en_camino: 4,
  listo_para_retirar: 4,
  entregado: 5,
  cancelado: 5,
}

/** Estados conocidos del pedido, en orden de rango. */
export const ESTADOS_PEDIDO = Object.keys(RANGO_ESTADO_PEDIDO)

/**
 * ¿La escritura `origen → destino` respeta el avance? Sube de rango, o es la asignación heredada de
 * repartidor `en_camino → en_camino` (P2-T29C), que no cambia el estado. Nunca un retroceso ni un
 * salto entre estados del mismo rango.
 */
export function esAvanceDeEstadoPedido(origen: string, destino: string): boolean {
  if (origen === LEGACY_AVAILABLE_DELIVERY_STATE && destino === LEGACY_AVAILABLE_DELIVERY_STATE) return true
  const desde = RANGO_ESTADO_PEDIDO[origen]
  const hasta = RANGO_ESTADO_PEDIDO[destino]
  return desde !== undefined && hasta !== undefined && hasta > desde
}
