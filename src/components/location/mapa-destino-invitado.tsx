"use client"

import { useEffect, useRef } from "react"
import type { Map } from "leaflet"
import "leaflet/dist/leaflet.css"

export function MapaDestinoInvitado({ lat, lng }: { lat: number; lng: number }) {
  const contenedor = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let mapa: Map | undefined
    let desmontado = false
    void import("leaflet").then(L => {
      if (desmontado || !contenedor.current) return
      mapa = L.map(contenedor.current, {
        center: [lat, lng], zoom: 16, zoomControl: false, dragging: false,
        keyboard: false, scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false, boxZoom: false,
      })
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(mapa)
      L.circleMarker([lat, lng], { radius: 9, color: "#fff", weight: 2, fillColor: "#2563eb", fillOpacity: 1, interactive: false }).addTo(mapa)
    }).catch(() => { /* La captura y la cotización permanecen utilizables sin mapa. */ })
    return () => { desmontado = true; mapa?.remove() }
  }, [lat, lng])

  return <div ref={contenedor} role="img" aria-label="Mapa informativo del destino capturado" className="relative z-0 h-36 overflow-hidden rounded-xl bg-muted" />
}
