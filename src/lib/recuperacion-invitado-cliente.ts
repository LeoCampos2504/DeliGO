import { LOCK_SESION_INVITADA, NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE } from "@/lib/compra-invitado-cliente"

// T7-F19-C5: cliente de la clave privada de recuperación. La clave vive sólo en memoria del componente mientras dura el
// canje: nunca va a localStorage, sessionStorage, IndexedDB, la URL, logs ni analítica. Ambos pasos del canje corren
// bajo el Web Lock de la sesión invitada (el mismo que la compra), porque el paso 1 puede crear la cookie.
//
// Respuestas perdidas (precisión 4):
// - Paso 1 sin cookie aplicada: el paso 2 recibe REPETIR_RESERVA y se repite el paso 1 (queda una sesión huérfana de
//   24 h sin pedidos, purgable). Con cookie aplicada: repetir el paso 1 renueva la misma reserva.
// - Paso 2: repetirlo con la misma sesión es idempotente (autorizado sin efectos); repetir el paso 1 responde
//   «ya_autorizado».

const HTTP = { credentials: "same-origin", cache: "no-store", redirect: "error" } as const
const JSON_HEADERS = { "Content-Type": "application/json" }

export type ReservaRecuperacion = { reserva: string; codigo: string; negocioNombre: string }
export type ResultadoPasoRecuperacion =
  | { tipo: "reservado"; datos: ReservaRecuperacion }
  | { tipo: "autorizado"; pedidoId: string }
  | { tipo: "error"; mensaje: string }

const MENSAJES = {
  noVerificable: "No pudimos verificar esa clave. Revisala o generá una nueva desde el dispositivo donde compraste.",
  limitada: "Demasiados intentos. Esperá un momento y volvé a intentar.",
  noDisponible: "La recuperación de pedidos no está disponible en este momento.",
  red: "No pudimos completar la recuperación. Revisá tu conexión y volvé a intentar.",
}

async function coordinar(accion: () => Promise<ResultadoPasoRecuperacion>): Promise<ResultadoPasoRecuperacion> {
  if (typeof navigator.locks?.request !== "function") return { tipo: "error", mensaje: NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE }
  try {
    return await navigator.locks.request(LOCK_SESION_INVITADA, { mode: "exclusive" }, accion)
  } catch {
    return { tipo: "error", mensaje: MENSAJES.red }
  }
}

function errorPorEstado(status: number): ResultadoPasoRecuperacion {
  if (status === 404) return { tipo: "error", mensaje: MENSAJES.noVerificable }
  if (status === 429) return { tipo: "error", mensaje: MENSAJES.limitada }
  if (status === 503) return { tipo: "error", mensaje: MENSAJES.noDisponible }
  return { tipo: "error", mensaje: MENSAJES.red }
}

async function sesionAcreditada(): Promise<boolean> {
  try {
    return (await fetch("/api/invitado/sesion", HTTP)).ok
  } catch {
    return false
  }
}

/** Un reintento ante un fallo de red o 5xx: ambos pasos son seguros de repetir. */
async function postJson(url: string, body: Record<string, string>): Promise<Response | null> {
  for (let intento = 0; intento < 2; intento++) {
    try {
      const res = await fetch(url, { ...HTTP, method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) })
      if (res.status < 500) return res
    } catch {
      // Respuesta perdida: se repite el mismo paso.
    }
  }
  return null
}

async function paso1(clave: string): Promise<ResultadoPasoRecuperacion> {
  for (let intento = 0; intento < 2; intento++) {
    const res = await postJson("/api/invitado/recuperar", { clave })
    if (!res) return { tipo: "error", mensaje: MENSAJES.red }
    if (!res.ok) return errorPorEstado(res.status)
    const cuerpo = await res.json().catch(() => null) as Record<string, unknown> | null
    if (cuerpo?.estado === "ya_autorizado" && typeof cuerpo.pedidoId === "string") return { tipo: "autorizado", pedidoId: cuerpo.pedidoId }
    if (cuerpo?.estado !== "reservado" || typeof cuerpo.reserva !== "string" || typeof cuerpo.codigo !== "string" || typeof cuerpo.negocioNombre !== "string") break
    // El paso 2 exige la cookie de la reserva: se confirma que el navegador la aplicó; si no, se repite el paso 1.
    if (await sesionAcreditada()) return { tipo: "reservado", datos: { reserva: cuerpo.reserva, codigo: cuerpo.codigo, negocioNombre: cuerpo.negocioNombre } }
  }
  return { tipo: "error", mensaje: MENSAJES.red }
}

async function paso2(reserva: string): Promise<ResultadoPasoRecuperacion | "repetir"> {
  const res = await postJson("/api/invitado/recuperar/confirmar", { reserva })
  if (!res) return { tipo: "error", mensaje: MENSAJES.red }
  if (res.status === 409) return "repetir"
  if (!res.ok) return errorPorEstado(res.status)
  const cuerpo = await res.json().catch(() => null) as Record<string, unknown> | null
  return cuerpo?.estado === "autorizado" && typeof cuerpo.pedidoId === "string"
    ? { tipo: "autorizado", pedidoId: cuerpo.pedidoId }
    : { tipo: "error", mensaje: MENSAJES.red }
}

/** Paso 1: verifica la clave y reserva el canje (no la consume). */
export function reservarRecuperacionInvitada(clave: string): Promise<ResultadoPasoRecuperacion> {
  return coordinar(() => paso1(clave))
}

/** Paso 2, tras la advertencia aceptada. Si la reserva venció o la cookie no llegó, repite el paso 1 una vez. */
export function confirmarRecuperacionInvitada(clave: string, reserva: string): Promise<ResultadoPasoRecuperacion> {
  return coordinar(async () => {
    let actual = reserva
    for (let intento = 0; intento < 2; intento++) {
      const r = await paso2(actual)
      if (r !== "repetir") return r
      const nueva = await paso1(clave)
      if (nueva.tipo !== "reservado") return nueva
      actual = nueva.datos.reserva
    }
    return { tipo: "error", mensaje: MENSAJES.red }
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Emisión (detalle y recibo)
// ---------------------------------------------------------------------------------------------------------------

export type EstadoClaveCliente = { emitida: boolean; emitidaEn: string | null }
export type ResultadoEmisionCliente =
  | { ok: true; clave: string; emitidaEn: string }
  | { ok: false; noDisponible: boolean; mensaje: string }

const rutaClave = (pedidoId: string) => `/api/invitado/pedidos/${encodeURIComponent(pedidoId)}/clave`

export async function consultarClaveRecuperacion(pedidoId: string): Promise<EstadoClaveCliente | null> {
  try {
    const res = await fetch(rutaClave(pedidoId), HTTP)
    if (!res.ok) return null
    const cuerpo = await res.json() as EstadoClaveCliente
    return typeof cuerpo.emitida === "boolean" ? { emitida: cuerpo.emitida, emitidaEn: typeof cuerpo.emitidaEn === "string" ? cuerpo.emitidaEn : null } : null
  } catch {
    return null
  }
}

export async function emitirClaveRecuperacionCliente(pedidoId: string): Promise<ResultadoEmisionCliente> {
  try {
    // Sin reintento automático: una respuesta perdida dejaría emitida una clave que nadie vio; el usuario genera otra.
    const res = await fetch(rutaClave(pedidoId), { ...HTTP, method: "POST" })
    if (res.status === 201) {
      const cuerpo = await res.json() as { clave?: unknown; emitidaEn?: unknown }
      if (typeof cuerpo.clave === "string" && typeof cuerpo.emitidaEn === "string") return { ok: true, clave: cuerpo.clave, emitidaEn: cuerpo.emitidaEn }
    }
    if (res.status === 404) return { ok: false, noDisponible: true, mensaje: "Este pedido ya no está disponible" }
    if (res.status === 429) return { ok: false, noDisponible: false, mensaje: MENSAJES.limitada }
    if (res.status === 503) return { ok: false, noDisponible: false, mensaje: MENSAJES.noDisponible }
    return { ok: false, noDisponible: false, mensaje: "No pudimos generar la clave. Volvé a intentar." }
  } catch {
    return { ok: false, noDisponible: false, mensaje: "No pudimos generar la clave. Volvé a intentar." }
  }
}
