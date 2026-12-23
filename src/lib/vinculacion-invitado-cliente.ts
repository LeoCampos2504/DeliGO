"use client"

import type { QueryClient } from "@tanstack/react-query"
import { RAIZ_PEDIDOS_CUENTA } from "@/hooks/use-pedidos-cuenta"
import { claveChatInvitado } from "@/lib/chat-invitado-cliente"
import {
  avisarCambioPedidosInvitado, claveInvitado, olvidarPedidoInvitado, type DetalleNoDisponibleInvitado,
} from "@/lib/pedidos-invitado-cliente"

// T7-F19-C6 etapa 7 (diseño C6 §3.5 y §10): transporte de la vinculación de UN pedido invitado a la cuenta abierta.
// Es el único módulo de la interfaz que cruza las dos familias (`["invitado", …]` y `["cliente-pedidos", …]`).
// - Nada de acá se ejecuta solo: vincular es irreversible y siempre lo dispara el botón del diálogo.
// - `sessionStorage` guarda sólo el id del pedido (no es una credencial) y un vencimiento, para reabrir el DIÁLOGO al
//   volver de iniciar sesión. Nunca guarda la contraseña ni una confirmación.
// - H-C6-13: vincular y reautenticar nombran la cuenta que el usuario vio y confirmó. Si la sesión ya es de otra, el
//   servidor rechaza (409 CUENTA_CAMBIADA) y hay que confirmar de nuevo: nunca se reintenta solo.
// - G1-A (Google con auth_time) sigue apagada: la interfaz no la ofrece.

export const CLAVE_VINCULACION_PENDIENTE = "deligo:vinculacion:pendiente"
export const VIGENCIA_VINCULACION_PENDIENTE_MS = 30 * 60 * 1000
export const RUTA_CREAR_CONTRASENA = "/forgot-password?type=cliente"
export const RUTA_INICIAR_SESION_VINCULACION = `/login?redirect=${encodeURIComponent("/cliente/mis-pedidos?pestana=invitado")}`
export const VINCULACION_SIN_CONFIRMAR =
  "No pudimos confirmar la vinculación. Volvé a intentar: si ya se había hecho, no se repite."

const TIEMPO_MAXIMO_MS = 20_000
/** Espera máxima del resumen invitado antes de abrir el pedido en la cuenta (sin él también se abre). */
const ESPERA_RESUMEN_MS = 4_000
const ID_PEDIDO = /^[A-Za-z0-9_-]{1,64}$/

export type ResultadoVinculacion =
  | { tipo: "vinculado" }
  | { tipo: "reautenticar" }
  | { tipo: "sin_sesion" }
  | { tipo: "cuenta_cambiada" }
  | { tipo: "no_disponible" }
  | { tipo: "error"; mensaje: string }

export type ResultadoReautenticacion =
  | { tipo: "ok" }
  | { tipo: "sin_sesion" }
  | { tipo: "cuenta_cambiada" }
  | { tipo: "sin_contrasena" }
  | { tipo: "error"; mensaje: string }

export type CuentaAbierta =
  | { tipo: "cuenta"; id: string; etiqueta: string }
  | { tipo: "sin_sesion" }
  | { tipo: "error" }

type Cuerpo = Record<string, unknown> | null
const cuentaCambiada = (r: { status: number; cuerpo: Cuerpo }) => r.status === 409 && r.cuerpo?.code === "CUENTA_CAMBIADA"

async function pedir(url: string, cuerpo?: unknown): Promise<{ status: number; cuerpo: Cuerpo } | null> {
  try {
    const response = await fetch(url, {
      credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
      ...(cuerpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) }),
    })
    return { status: response.status, cuerpo: (await response.json().catch(() => null)) as Cuerpo }
  } catch {
    return null
  }
}

/** Correo parcialmente oculto: «l***o@dominio». */
export function correoParcial(correo: string): string {
  const [local, dominio] = correo.split("@")
  if (!local || !dominio) return correo
  return local.length <= 2 ? `${local[0]}***@${dominio}` : `${local[0]}***${local[local.length - 1]}@${dominio}`
}

/**
 * Cuenta cliente que el SERVIDOR reconoce con la cookie vigente. La pestaña puede mostrar otra (cambió en otra pestaña)
 * y vincular es irreversible: el diálogo muestra ésta, y su `id` viaja en las dos solicitudes para que el servidor la exija.
 */
export async function consultarCuentaAbierta(): Promise<CuentaAbierta> {
  const r = await pedir("/api/auth/me?actorFamily=cliente")
  if (r?.status === 401) return { tipo: "sin_sesion" }
  const user = r?.status === 200 ? (r.cuerpo?.user as { id?: unknown; type?: unknown; email?: unknown; nombre?: unknown } | undefined) : undefined
  if (!user || user.type !== "cliente" || typeof user.id !== "string") return { tipo: "error" }
  const etiqueta = typeof user.email === "string" && user.email ? correoParcial(user.email) : typeof user.nombre === "string" ? user.nombre : "tu cuenta"
  return { tipo: "cuenta", id: user.id, etiqueta }
}

export async function vincularPedidoACuenta(pedidoId: string, clienteEsperadoId: string): Promise<ResultadoVinculacion> {
  const r = await pedir("/api/cliente/pedidos/vincular-invitado", { pedidoId, clienteEsperadoId })
  if (!r || r.status >= 500) return { tipo: "error", mensaje: VINCULACION_SIN_CONFIRMAR }
  if (r.status === 200) {
    return r.cuerpo?.estado === "vinculado" && r.cuerpo.pedidoId === pedidoId
      ? { tipo: "vinculado" }
      : { tipo: "error", mensaje: VINCULACION_SIN_CONFIRMAR }
  }
  if (r.status === 401) return { tipo: r.cuerpo?.code === "REAUTENTICACION_REQUERIDA" ? "reautenticar" : "sin_sesion" }
  if (r.status === 404) return { tipo: "no_disponible" }
  if (cuentaCambiada(r)) return { tipo: "cuenta_cambiada" }
  return { tipo: "error", mensaje: "No se pudo vincular el pedido." }
}

export async function confirmarIdentidadConContrasena(password: string, clienteEsperadoId: string): Promise<ResultadoReautenticacion> {
  const generico = "No se pudo confirmar tu identidad. Intentá de nuevo."
  const r = await pedir("/api/cliente/reautenticar", { password, clienteEsperadoId })
  if (!r) return { tipo: "error", mensaje: generico }
  if (r.status === 200) return { tipo: "ok" }
  if (cuentaCambiada(r)) return { tipo: "cuenta_cambiada" }
  if (r.status === 409 && r.cuerpo?.code === "SIN_CONTRASENA") return { tipo: "sin_contrasena" }
  if (r.status === 401 && r.cuerpo?.code !== "CONTRASENA_INCORRECTA") return { tipo: "sin_sesion" }
  return { tipo: "error", mensaje: typeof r.cuerpo?.error === "string" ? r.cuerpo.error : generico }
}

export function guardarVinculacionPendiente(pedidoId: string) {
  try {
    sessionStorage.setItem(CLAVE_VINCULACION_PENDIENTE, JSON.stringify({ pedidoId, vence: Date.now() + VIGENCIA_VINCULACION_PENDIENTE_MS }))
  } catch {
    // Sin almacenamiento: al volver hay que tocar otra vez «Vincular a mi cuenta».
  }
}

export function borrarVinculacionPendiente() {
  try {
    sessionStorage.removeItem(CLAVE_VINCULACION_PENDIENTE)
  } catch {
    // Sin almacenamiento no hay nada que borrar.
  }
}

/** Pedido cuyo diálogo hay que reabrir al volver, o null. Sólo reabre el diálogo: el usuario confirma otra vez. */
export function leerVinculacionPendiente(): string | null {
  if (typeof window === "undefined") return null
  try {
    const dato = JSON.parse(sessionStorage.getItem(CLAVE_VINCULACION_PENDIENTE) ?? "null") as { pedidoId?: unknown; vence?: unknown } | null
    if (typeof dato?.pedidoId !== "string" || !ID_PEDIDO.test(dato.pedidoId)) return null
    return typeof dato.vence === "number" && dato.vence > Date.now() ? dato.pedidoId : null
  } catch {
    return null
  }
}

/**
 * Cachés después de un 200. El pedido sale de las listas invitadas (una respuesta en vuelo no lo reinserta), se borran
 * su detalle y su chat, y las listas de la cuenta se piden de cero: con datos viejos el enlace al pedido no lo hallaría.
 * Las demás pestañas reciben la señal existente. La promesa termina con el resumen invitado al día (o a los 4 s): así
 * «Mis pedidos» ya sabe si todavía quedan pedidos invitados antes de cambiar de pestaña.
 */
export function aplicarVinculacionEnCache(queryClient: QueryClient, generacion: number, pedidoId: string): Promise<void> {
  olvidarPedidoInvitado(queryClient, generacion, pedidoId)
  void queryClient.cancelQueries({ queryKey: claveChatInvitado(generacion, pedidoId) })
  queryClient.removeQueries({ queryKey: claveChatInvitado(generacion, pedidoId) })
  const noDisponible: DetalleNoDisponibleInvitado = { noDisponible: true, id: pedidoId }
  queryClient.setQueryData(claveInvitado(generacion, "detalle", pedidoId), noDisponible)
  void queryClient.resetQueries({ queryKey: [RAIZ_PEDIDOS_CUENTA] })
  const alDia = avisarCambioPedidosInvitado(queryClient).catch(() => undefined)
  return Promise.race([alDia, new Promise<void>((resolver) => setTimeout(resolver, ESPERA_RESUMEN_MS))])
}
