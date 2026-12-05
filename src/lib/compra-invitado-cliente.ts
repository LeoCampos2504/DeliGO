import { CART_STORAGE_NAME, CLAVE_PEDIDO_PATRON, NEGOCIO_INVITADO_HEADER, RECHAZO_COMPRA_INVITADA_HEADER, SESION_INVITADO_HEADER, type ReciboInvitado } from "./compra-invitado-contrato"

const LOCK = "deligo:sesion-invitada"
const PREFIX = "deligo:compra-invitada:"
const SESION = "/api/invitado/sesion"
const COMPRA = "/api/invitado/compra"
const HTTP = { credentials: "same-origin", cache: "no-store", redirect: "error" } as const
const RETENCION_MS = 30 * 24 * 60 * 60 * 1_000
const EVENTO_INTENTO = "deligo:compra-invitada"

export type CarritoCompraInvitada = { negocioId: string; carritoId: string | null; revision: string | null }
type EstadoIntento = "pendiente" | "confirmado" | "rechazado"
type Intento = { clave: string; sesionId: string; creadoEn: number; estado: EstadoIntento; revision: string | null }
type ConsultaRecibo = { estado: "confirmado"; recibo: ReciboInvitado } | { estado: "pendiente" | "rechazado" | "no-disponible" }
// El destino, las referencias y el GPS del intento original viven sólo en esta pestaña.
let ultimoEnvio: { key: string; body: Record<string, unknown> } | null = null

export const NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE = "Este navegador no admite compras como invitado. Iniciá sesión o abrí DeliGO en un navegador compatible, fuera de esta aplicación."

export class ControlSesionInvitadaError extends Error {
  constructor(message: string, public readonly permiteRestablecer = false) {
    super(message)
  }
}

export function claveLocalCompraInvitada({ negocioId, carritoId }: CarritoCompraInvitada) {
  return `${PREFIX}${negocioId}:${carritoId ?? "carrito-previo"}`
}

// Sólo metadatos de reintento y coordinación. La credencial HttpOnly y los datos del pedido quedan fuera.
function leerIntento(key: string, raw = localStorage.getItem(key)): Intento | null {
  if (!raw) return null
  const value = JSON.parse(raw) as Partial<Intento> & { confirmado?: boolean }
  const estado = value.estado ?? (value.confirmado === true ? "confirmado" : "pendiente")
  if (typeof value.clave !== "string" || !CLAVE_PEDIDO_PATRON.test(value.clave) ||
      typeof value.sesionId !== "string" || typeof value.creadoEn !== "number" ||
      !["pendiente", "confirmado", "rechazado"].includes(estado)) throw new ControlSesionInvitadaError("No se pudo identificar el intento anterior.")
  return { clave: value.clave, sesionId: value.sesionId, creadoEn: value.creadoEn, estado,
    revision: typeof value.revision === "string" ? value.revision : null }
}

export function estadoIntentoInvitado(carrito: CarritoCompraInvitada): EstadoIntento | null {
  const key = claveLocalCompraInvitada(carrito)
  let raw
  try { raw = localStorage.getItem(key) } catch { return null }
  try { return leerIntento(key, raw)?.estado ?? null }
  catch { return "pendiente" }
}

export function esCarritoInvitadoConfirmado(carrito: CarritoCompraInvitada) {
  if (!carrito.revision) return false
  try {
    const intento = leerIntento(claveLocalCompraInvitada(carrito))
    return intento?.estado === "confirmado" && intento.revision === carrito.revision
  } catch { return false }
}

export function puedeReintentarCompraInvitada(carrito: CarritoCompraInvitada) {
  return ultimoEnvio?.key === claveLocalCompraInvitada(carrito)
}

export function huboCambiosTrasCompraInvitada(carrito: CarritoCompraInvitada) {
  const intento = leerIntento(claveLocalCompraInvitada(carrito))
  return !!(carrito.revision && intento?.revision && intento.estado === "confirmado" && intento.revision !== carrito.revision)
}

export function navegadorAdmiteCompraInvitada() {
  try {
    if (!globalThis.isSecureContext || typeof navigator.locks?.request !== "function") return false
    const clave = `${PREFIX}prueba:${crypto.randomUUID()}`
    localStorage.setItem(clave, "1")
    try { return localStorage.getItem(clave) === "1" }
    finally { localStorage.removeItem(clave) }
  } catch { return false }
}

export async function comprobarNavegadorCompraInvitada() {
  if (!navegadorAdmiteCompraInvitada()) return false
  try {
    return await navigator.locks.request(`${LOCK}:prueba`, { ifAvailable: true }, () => true)
  } catch { return false }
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
  if (typeof navigator.locks?.request !== "function") throw new ControlSesionInvitadaError(NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE)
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
  let carrito
  try { carrito = JSON.parse(localStorage.getItem(CART_STORAGE_NAME) ?? "{}").state }
  catch { return }
  const guardado = carrito?.activeNegocioId && claveLocalCompraInvitada({
    negocioId: carrito.activeNegocioId, carritoId: carrito.compraCarritoId, revision: null,
  })
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(PREFIX) || key === actual || key === guardado) continue
    try {
      const intento = leerIntento(key)
      if (intento && Date.now() - intento.creadoEn >= RETENCION_MS) localStorage.removeItem(key)
    } catch { /* Un registro inválido no debe bloquear otros carritos. */ }
  }
}

function guardarIntento(key: string, intento: Intento) {
  if (intento.estado !== "pendiente" && ultimoEnvio?.key === key) ultimoEnvio = null
  localStorage.setItem(key, JSON.stringify(intento))
  window.dispatchEvent(new Event(EVENTO_INTENTO))
}

async function validarRecibo(res: Response): Promise<ReciboInvitado> {
  const recibo = await res.json() as ReciboInvitado | null
  if (!recibo || typeof recibo.codigo !== "string" || recibo.codigo.length !== 6 ||
      !["retiro", "domicilio"].includes(recibo.metodoEntrega) || !Number.isFinite(recibo.total)) {
    throw new ControlSesionInvitadaError("No pudimos confirmar el recibo. Verificá el intento antes de volver a comprar.")
  }
  return recibo
}

function solicitarRecibo(carrito: CarritoCompraInvitada, intento: Intento) {
  return fetch(COMPRA, { ...HTTP, method: "POST", headers: { ...headersIntento(intento), [NEGOCIO_INVITADO_HEADER]: carrito.negocioId } })
}

export async function enviarCompraInvitada(carrito: CarritoCompraInvitada, body?: Record<string, unknown>) {
  if (!navegadorAdmiteCompraInvitada()) throw new ControlSesionInvitadaError(NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE)
  return coordinar(async () => {
    const key = claveLocalCompraInvitada(carrito)
    const anterior = leerIntento(key)
    retirarIntentosAntiguos(key)
    if (!body && anterior?.estado !== "pendiente" && anterior?.estado !== "confirmado") {
      throw new ControlSesionInvitadaError("Este intento ya no está pendiente. Revisá el carrito antes de confirmar.")
    }
    const sesionId = await prepararSesion(anterior?.sesionId)
    if (anterior?.estado === "confirmado" || anterior?.estado === "pendiente") {
      const res = await solicitarRecibo(carrito, anterior)
      if (res.ok) {
        await validarRecibo(res.clone())
        guardarIntento(key, { ...anterior, estado: "confirmado" })
        return res
      }
      // Un 404 puede ocultar un pedido ya creado. Sólo se reenvía a pedido del
      // usuario, con el cuerpo original todavía disponible en esta pestaña.
      if (res.status !== 404 || anterior.estado !== "pendiente" || body || ultimoEnvio?.key !== key) {
        throw new ControlSesionInvitadaError("El resultado del intento sigue sin comprobarse. Conservamos el envío original.")
      }
    }
    const clave = anterior?.clave ?? carrito.carritoId ?? crypto.randomUUID()
    const intento: Intento = anterior?.estado === "pendiente" ? anterior : {
      clave, sesionId, creadoEn: Date.now(), estado: "pendiente", revision: carrito.revision,
    }
    const envio = body ?? ultimoEnvio?.body
    if (!envio) throw new ControlSesionInvitadaError("No tenemos el envío original en esta pestaña. Verificá el recibo.")
    ultimoEnvio = { key, body: envio }
    guardarIntento(key, intento)
    const gps = envio.ubicacionActual
    // Sólo cambia la marca de transporte. La lectura capturada y la intención
    // original quedan intactas, incluso al intentar desde un destino distinto.
    const payload = gps && typeof gps === "object" ? { ...envio, ubicacionActual: { ...gps, enviadaEn: Date.now() } } : envio
    const res = await fetch("/api/pedidos", {
      ...HTTP, method: "POST", headers: { ...headersIntento(intento), "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    if (res.ok) {
      await validarRecibo(res.clone())
      guardarIntento(key, { ...intento, estado: "confirmado" })
    } else if (anterior?.estado !== "pendiente" && res.headers.get(RECHAZO_COMPRA_INVITADA_HEADER) === "1") {
      guardarIntento(key, { ...intento, estado: "rechazado" })
    }
    return res
  })
}

export async function verificarReciboInvitado(carrito: CarritoCompraInvitada): Promise<ConsultaRecibo> {
  return coordinar(async () => {
    const key = claveLocalCompraInvitada(carrito)
    const intento = leerIntento(key)
    if (!intento) return { estado: "no-disponible" }
    if (intento.estado === "rechazado") return { estado: "rechazado" }
    await prepararSesion(intento.sesionId)
    const res = await solicitarRecibo(carrito, intento)
    if (res.status === 404) return { estado: intento.estado === "pendiente" ? "pendiente" : "no-disponible" }
    if (!res.ok) throw new ControlSesionInvitadaError("No pudimos verificar el pedido. Reintentá.")
    const recibo = await validarRecibo(res)
    guardarIntento(key, { ...intento, estado: "confirmado" })
    return { estado: "confirmado", recibo }
  })
}

export async function restablecerSesionInvitadaCaducada(carrito: CarritoCompraInvitada) {
  await coordinar(async () => {
    if (await leerSesion()) return
    if (estadoIntentoInvitado(carrito) === "pendiente") {
      throw new ControlSesionInvitadaError("Hay una compra pendiente de verificar en este navegador.")
    }
    const res = await fetch(SESION, { ...HTTP, method: "DELETE" })
    if (!res.ok) throw new ControlSesionInvitadaError("No pudimos restablecer la sesión invitada.")
  })
}
