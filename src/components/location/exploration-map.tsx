"use client"

import { useEffect, useRef, useState } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { Button } from "@/components/ui/button"
import type { GeoPoint } from "@/lib/geo"

export function ExplorationMap({
  centro,
  onConfirmar,
  onCancelar,
}: {
  centro: GeoPoint | null
  onConfirmar: (punto: GeoPoint) => void
  onCancelar: () => void
}) {
  const contenedor = useRef<HTMLDivElement>(null)
  const mapa = useRef<L.Map | null>(null)
  const marcador = useRef<L.CircleMarker | null>(null)
  const [punto, setPunto] = useState<GeoPoint | null>(null)
  const lat = centro?.lat ?? -34.6037
  const lng = centro?.lng ?? -58.3816

  useEffect(() => {
    if (!contenedor.current) return
    const instancia = L.map(contenedor.current, { center: [lat, lng], zoom: centro ? 12 : 5 })
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(instancia)
    instancia.on("click", (evento: L.LeafletMouseEvent) => {
      setPunto({ lat: evento.latlng.lat, lng: evento.latlng.lng })
    })
    mapa.current = instancia
    return () => {
      instancia.remove()
      mapa.current = null
      marcador.current = null
    }
  }, [centro, lat, lng])

  useEffect(() => {
    if (!punto || !mapa.current) return
    if (marcador.current) {
      marcador.current.setLatLng([punto.lat, punto.lng])
    } else {
      marcador.current = L.circleMarker([punto.lat, punto.lng], {
        color: "#fff", weight: 2, fillColor: "#2563eb", fillOpacity: 1, radius: 8, interactive: false,
      }).addTo(mapa.current)
    }
  }, [punto])

  const marcarCentro = () => {
    const centroMapa = mapa.current?.getCenter()
    if (centroMapa) setPunto({ lat: centroMapa.lat, lng: centroMapa.lng })
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Desplazá el mapa y tocá el punto desde donde querés explorar.</p>
      <div ref={contenedor} aria-label="Mapa de exploración" className="relative z-0 h-[min(45dvh,24rem)] min-h-48 rounded-xl border" />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={marcarCentro}>Marcar el centro</Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancelar}>Cancelar</Button>
        <Button
          type="button"
          size="sm"
          disabled={!punto}
          onClick={() => punto && onConfirmar({ lat: punto.lat, lng: L.Util.wrapNum(punto.lng, [-180, 180], true) })}
        >
          Explorar desde este punto
        </Button>
      </div>
    </div>
  )
}
