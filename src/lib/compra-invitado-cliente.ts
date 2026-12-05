import { CLAVE_PEDIDO_PATRON, NEGOCIO_INVITADO_HEADER, SESION_INVITADO_HEADER, type ReciboInvitado } from "./compra-invitado-contrato"

const LOCK = "deligo:sesion-invitada"
const PREFIX = "deligo:compra-invitada:"
const SESION = "/api/invitado/sesion"
const COMPRA = "/api/invitado/compra"
const HTTP = { credentials: "same-origin", cache: "no-store", redirect: "error" } as const
const RETENCION_MS = 30 * 24 * 60 * 60 * 1_000
const EVENTO_INTENTO = "deligo:compra-invitada"

type Carrito = { negocioId: string; carritoId: string | null }
type Intento = { clave: string; sesionId: string; creadoEn: number; confirmado: boolean }

export class ControlSesionInvitadaError extends Error {
  constructor(message: string, public readonly permiteRestablecer = false) {
    super(message)
  }
}

export function claveLocalCompraInvitada({ negocioId, carritoId }: Carrito) {
  return `${PREFIX}${negocioId}:${carritoId ?? "carrito-previo"}`
}

// Sólo metadatos de reintento y coordinación. La credencial HttpOnly y los datos del pedido quedan fuera.
function leerIntento(key: string): Intento | null {
  const raw = localStorage.getItem(key)
  if (!raw) return null
  const value = JSON.parse(raw) as Intento
  if (typeof value.clave !== "string" || !CLAVE_PEDIDO_PATRON.test(value.clave) ||
      typeof value.sesionId !== "string" || typeof value.creadoEn !== "number" ||
      typeof value.confirmado !== "boolean") throw new ControlSesionInvitadaError("No se pudo identificar el intento anterior.")
  return value
}

export function hayIntentoInvitado(carrito: Carrito) {
  try { return localStorage.getItem(claveLocalCompraInvitada(carrito)) !== null }
  catch { return false }
}

export function escucharIntentosInvitados(listener: () => void) {
  window.addEventListener("storage", listener)
  window.addEventListener(EVENTO_INTENTO, listener)
  return () => {
    window.removeEventListener("storage", listener)
    window.removeEventListener(EVENTO_INTENTO, listener)
  }
}

async function coordinar<T>(accion: () => Promise<T>): Promise<T> {
  if (!navigator.locks?.request) throw new ControlSesionInvitadaError("Este navegador no puede coordinar una compra invitada. Podés iniciar sesión.")
  return navigator.locks.request(LOCK, { mode: "exclusive" }, accion)
}

async function leerSesion(): Promise<string | null> {
  const res = await fetch(SESION, HTTP)
  if (res.status === 401) return null
  if (!res.ok) throw new ControlSesionInvitadaError("No pudimos comprobar la sesión invitada.")
  const { sesionId } = await res.json()
  if (typeof sesionId !== "string" || !sesionId) throw new ControlSesionInvitadaError("No pudimos identificar la sesión invitada.")
  return sesionId
}

async function prepararSesion(esperada?: string) {
  let sesionId = await leerSesion()
  if (esperada && esperada !== sesionId) {
    throw new ControlSesionInvitadaError("Este intento pertenece a una sesión invitada que ya no está disponible en este navegador.")
  }
  if (!sesionId) {
    const inicio = await fetch(SESION, { ...HTTP, method: "POST" })
    if (inicio.status === 409) throw new ControlSesionInvitadaError("La sesión invitada anterior ya no está vigente.", true)
    if (!inicio.ok) {
      const mensaje = inicio.status === 403 ? "Las compras como invitado están deshabilitadas." : "No pudimos iniciar la sesión invitada. Reintentá."
      throw new ControlSesionInvitadaError(mensaje)
    }
    sesionId = await leerSesion()
  } else {
    // La segunda llamada confirma el token pendiente si la primera lo propuso.
    // Tras una respuesta perdida, la próxima operación vuelve a leer la cookie bajo el mismo lock.
    for (let i = 0; i < 2; i++) {
      const renovacion = await fetch(SESION, { ...HTTP, method: "PATCH" })
      if (!renovacion.ok) throw new ControlSesionInvitadaError("No pudimos confirmar la sesión invitada. Reintentá.")
    }
  }
  if (!sesionId || (await leerSesion()) !== sesionId) throw new ControlSesionInvitadaError("La sesión invitada cambió. Reintentá antes de enviar el pedido.")
  return sesionId
}

function headersIntento(intento: Intento) {
  return { "Idempotency-Key": intento.clave, [SESION_INVITADO_HEADER]: intento.sesionId }
}

function retirarIntentosAntiguos(actual: string) {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(PREFIX) || key === actual) continue
    const intento = leerIntento(key)
    if (intento && Date.now() - intento.creadoEn >= RETENCION_MS) localStorage.removeItem(key)
  }
}

export async function enviarCompraInvitada(carrito: Carrito, body: object) {
  return coordinar(async () => {
    const key = claveLocalCompraInvitada(carrito)
    const anterior = leerIntento(key)
    retirarIntentosAntiguos(key)
    const sesionId = await prepararSesion(anterior?.sesionId)
    const intento = anterior ?? { clave: carrito.carritoId ?? crypto.randomUUID(), sesionId, creadoEn: Date.now(), confirmado: false }
    localStorage.setItem(key, JSON.stringify(intento))
    window.dispatchEvent(new Event(EVENTO_INTENTO))
    const res = await fetch("/api/pedidos", {
      ...HTTP, method: "POST", headers: { ...headersIntento(intento), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok) localStorage.setItem(key, JSON.stringify({ ...intento, confirmado: true }))
    else if (!anterior && [400, 401, 403, 422, 429].includes(res.status)) localStorage.removeItem(key)
    window.dispatchEvent(new Event(EVENTO_INTENTO))
    return res
  })
}

export async function verificarReciboInvitado(carrito: Carrito): Promise<ReciboInvitado | null> {
  return coordinar(async () => {
    const key = claveLocalCompraInvitada(carrito)
    const intento = leerIntento(key)
    if (!intento) return null
    await prepararSesion(intento.sesionId)
    const res = await fetch(COMPRA, { ...HTTP, headers: { ...headersIntento(intento), [NEGOCIO_INVITADO_HEADER]: carrito.negocioId } })
    if (res.status === 404) return null
    if (!res.ok) throw new ControlSesionInvitadaError("No pudimos verificar el pedido. Reintentá.")
    const recibo = await res.json() as ReciboInvitado
    localStorage.setItem(key, JSON.stringify({ ...intento, confirmado: true }))
    window.dispatchEvent(new Event(EVENTO_INTENTO))
    return recibo
  })
}

export async function restablecerSesionInvitadaCaducada() {
  await coordinar(async () => {
    if (await leerSesion()) return
    retirarIntentosAntiguos("")
    if (Object.keys(localStorage).some(key => key.startsWith(PREFIX) && leerIntento(key)?.confirmado === false)) {
      throw new ControlSesionInvitadaError("Hay una compra pendiente de verificar en este navegador.")
    }
    const res = await fetch(SESION, { ...HTTP, method: "DELETE" })
    if (!res.ok) throw new ControlSesionInvitadaError("No pudimos restablecer la sesión invitada.")
  })
}
