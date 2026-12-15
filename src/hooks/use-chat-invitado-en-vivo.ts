"use client"

// T7-F19-C4: chat en vivo del comprador invitado (diseño C4 rev. 2).
// - Conexión SÓLO con la hoja abierta y la pestaña visible; al cerrar o pasar a segundo plano se libera la sala y el
//   gestor se desconecta solo (sin consultas ni socket con el chat cerrado).
// - Mensaje recibido: se incorpora por id para verlo al instante, SIN tocar la revisión (la cobertura sigue siendo la de
//   la última lectura completa). Si es del negocio o del repartidor se pide una lectura (diferida y agrupada): como la
//   revisión del servidor ya avanzó, esa lectura es completa, reconcilia el historial (también enmascarados) y marca
//   como leído.
// - «Escribiendo…» en los dos sentidos: se apaga a los 4 s sin novedades, con user-stop-typing, al llegar un mensaje
//   del otro lado y al perder la conexión.
// - Al (re)conectar, una relectura con la revisión conocida reconcilia lo perdido sin conexión.
// - Órdenes G3 (acceso-revocado, sesion-revocada): se relee el chat; el servidor es la autoridad y su 404 cierra.
import { useEffect, useRef, useState } from "react"
import type { QueryClient } from "@tanstack/react-query"
import { fusionarMensajeEnVivoInvitado } from "@/lib/chat-invitado-cliente"
import { gestorRealtimeInvitado, SCOPES_CHAT_INVITADO } from "@/lib/realtime-invitado-cliente"
import type { RealtimeRoomLease } from "@/lib/realtime-types"

const ESCRITURA_VISIBLE_MS = 4_000
const ESCRITURA_EMISION_MS = 2_000
const ESCRITURA_INACTIVA_MS = 3_000
const RELECTURA_TRAS_MENSAJE_MS = 1_500

export function useChatInvitadoEnVivo(p: {
  pedidoId: string
  generacion: number
  activa: boolean
  queryClient: QueryClient
  releer: () => void
}) {
  const { pedidoId, generacion, activa, queryClient } = p
  const releer = useRef(p.releer)
  useEffect(() => {
    releer.current = p.releer
  })
  const [conectado, setConectado] = useState(false)
  const [escribiendo, setEscribiendo] = useState(false)
  const sala = useRef<RealtimeRoomLease | null>(null)

  useEffect(() => {
    if (!activa) return
    const gestor = gestorRealtimeInvitado(generacion)
    const cliente = gestor.getClient()
    let vigente = true
    let apagarEscritura: ReturnType<typeof setTimeout> | null = null
    let relectura: ReturnType<typeof setTimeout> | null = null
    let estabaConectado = false
    const limpiarEscritura = () => {
      if (apagarEscritura) clearTimeout(apagarEscritura)
      apagarEscritura = null
      setEscribiendo(false)
    }
    const actualizarEstado = () => {
      const ok = vigente && sala.current !== null && gestor.getConnectionState() === "connected"
      setConectado(ok)
      if (!ok) limpiarEscritura()
      // Al (re)conectar se relee una vez: con la revisión conocida es la consulta barata si nada cambió, y completa si
      // se perdió algo mientras no había conexión.
      if (ok && !estabaConectado) releer.current()
      estabaConectado = ok
    }
    const bajas = [
      gestor.subscribeState(actualizarEstado),
      cliente.subscribe("new-message", (m) => {
        if (!m || m.pedidoId !== pedidoId) return
        fusionarMensajeEnVivoInvitado(queryClient, generacion, pedidoId, m)
        if (m.remitente !== "cliente") {
          limpiarEscritura()
          if (relectura) clearTimeout(relectura)
          relectura = setTimeout(() => releer.current(), RELECTURA_TRAS_MENSAJE_MS)
        }
      }),
      cliente.subscribe("user-typing", (t) => {
        if (!t || t.pedidoId !== pedidoId || t.userType === "invitado") return
        setEscribiendo(true)
        if (apagarEscritura) clearTimeout(apagarEscritura)
        apagarEscritura = setTimeout(limpiarEscritura, ESCRITURA_VISIBLE_MS)
      }),
      cliente.subscribe("user-stop-typing", (t) => {
        if (t?.pedidoId === pedidoId) limpiarEscritura()
      }),
      cliente.subscribe("acceso-revocado", (r) => {
        if (r?.pedidoId === pedidoId) releer.current()
      }),
      cliente.subscribe("sesion-revocada", () => releer.current()),
    ]
    cliente
      .acquireOrderRoom(pedidoId, SCOPES_CHAT_INVITADO)
      .then((lease) => {
        if (!vigente) return lease.release()
        sala.current = lease
        actualizarEstado()
      })
      .catch(() => actualizarEstado())
    return () => {
      vigente = false
      for (const baja of bajas) baja()
      if (apagarEscritura) clearTimeout(apagarEscritura)
      if (relectura) clearTimeout(relectura)
      sala.current?.release()
      sala.current = null
      setConectado(false)
      setEscribiendo(false)
    }
  }, [activa, generacion, pedidoId, queryClient])

  // Emisión de «escribiendo…»: como mucho cada 2 s mientras se escribe; se apaga a los 3 s sin teclear o al enviar.
  const ultimaEmision = useRef(0)
  const inactividad = useRef<ReturnType<typeof setTimeout> | null>(null)
  const detenerEscritura = () => {
    if (inactividad.current) clearTimeout(inactividad.current)
    inactividad.current = null
    if (ultimaEmision.current === 0) return
    ultimaEmision.current = 0
    if (conectado) gestorRealtimeInvitado(generacion).getClient().sendStopTyping(pedidoId)
  }
  const avisarEscritura = () => {
    if (!conectado) return
    const ahora = Date.now()
    if (ahora - ultimaEmision.current >= ESCRITURA_EMISION_MS) {
      ultimaEmision.current = ahora
      gestorRealtimeInvitado(generacion).getClient().sendTyping(pedidoId)
    }
    if (inactividad.current) clearTimeout(inactividad.current)
    inactividad.current = setTimeout(detenerEscritura, ESCRITURA_INACTIVA_MS)
  }
  useEffect(() => () => {
    if (inactividad.current) clearTimeout(inactividad.current)
  }, [])

  return { conectado, escribiendo, avisarEscritura, detenerEscritura }
}
