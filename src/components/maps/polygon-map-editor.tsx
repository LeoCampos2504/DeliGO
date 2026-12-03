"use client"

import { useEffect, useRef } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"

// ============================================
// DeliGO — Editor de polígono sobre mapa (T7-F18-B/C/D)
// ============================================
// Componente reutilizable: muestra un centro fijo (el local), una referencia
// opcional (cobertura automática, punteada), un límite máximo (círculo
// punteado) y un polígono editable:
//   - click en el mapa: agrega un vértice al final;
//   - arrastrar un vértice: lo mueve;
//   - click sobre un vértice: lo elimina (mínimo 3).
// No valida ni guarda nada: la validación autoritativa es del servidor
// (validarCoberturaPersonalizada); quien lo usa decide cuándo enviar.
// El editor de zonas de delivery existente NO se modificó (su convención y
// comportamiento quedan intactos).

export interface PuntoMapa {
  lat: number
  lng: number
}

interface PolygonMapEditorProps {
  centro: PuntoMapa
  vertices: PuntoMapa[]
  onChange?: (vertices: PuntoMapa[]) => void
  referencia?: PuntoMapa[] | null
  limiteMetros?: number
  color?: string
  soloLectura?: boolean
  className?: string
}

const ICONO_VERTICE = L.divIcon({
  className: "cobertura-vertice",
  html: '<div style="width:14px;height:14px;border-radius:9999px;background:white;border:3px solid #2563eb;box-shadow:0 1px 3px rgba(0,0,0,.35)"></div>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
})

const ICONO_LOCAL = L.divIcon({
  className: "cobertura-local",
  html: '<div style="font-size:22px;line-height:22px">🏪</div>',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
})

export function PolygonMapEditor({
  centro,
  vertices,
  onChange,
  referencia,
  limiteMetros,
  color = "#2563eb",
  soloLectura = false,
  className,
}: PolygonMapEditorProps) {
  const contenedorRef = useRef<HTMLDivElement>(null)
  const mapaRef = useRef<L.Map | null>(null)
  const capaEditableRef = useRef<L.LayerGroup | null>(null)
  const verticesRef = useRef(vertices)
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    verticesRef.current = vertices
    onChangeRef.current = onChange
  })

  // Mapa, centro, referencia y límite: una sola vez por centro.
  useEffect(() => {
    if (!contenedorRef.current) return
    const mapa = L.map(contenedorRef.current, { center: [centro.lat, centro.lng], zoom: 11 })
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(mapa)
    L.marker([centro.lat, centro.lng], { icon: ICONO_LOCAL, interactive: false }).addTo(mapa)
    if (limiteMetros) {
      L.circle([centro.lat, centro.lng], {
        radius: limiteMetros,
        color: "#9ca3af",
        weight: 1,
        dashArray: "4 6",
        fill: false,
        interactive: false,
      }).addTo(mapa)
    }
    if (referencia && referencia.length >= 3) {
      L.polygon(
        referencia.map((p) => [p.lat, p.lng] as [number, number]),
        { color: "#6b7280", weight: 1, dashArray: "6 6", fillOpacity: 0.03, interactive: false }
      ).addTo(mapa)
    }
    capaEditableRef.current = L.layerGroup().addTo(mapa)
    if (!soloLectura) {
      mapa.on("click", (e: L.LeafletMouseEvent) => {
        onChangeRef.current?.([...verticesRef.current, { lat: e.latlng.lat, lng: e.latlng.lng }])
      })
    }
    mapaRef.current = mapa
    const puntos = vertices.length >= 3 ? vertices : (referencia ?? [])
    if (puntos.length >= 3) {
      const limites = L.latLngBounds(puntos.map((p) => [p.lat, p.lng] as [number, number]))
      mapa.fitBounds(limites.extend([centro.lat, centro.lng]), { padding: [24, 24] })
    }
    return () => {
      mapa.remove()
      mapaRef.current = null
      capaEditableRef.current = null
    }
    // Se recrea sólo si cambia el centro o el modo; los vértices se dibujan aparte.
  }, [centro.lat, centro.lng, soloLectura, limiteMetros])

  // Polígono editable y vértices.
  useEffect(() => {
    const capa = capaEditableRef.current
    if (!capa) return
    capa.clearLayers()
    if (vertices.length >= 2) {
      const latlngs = vertices.map((p) => [p.lat, p.lng] as [number, number])
      if (vertices.length >= 3) {
        L.polygon(latlngs, { color, weight: 2, fillOpacity: 0.12, interactive: false }).addTo(capa)
      } else {
        L.polyline(latlngs, { color, weight: 2, dashArray: "4 4", interactive: false }).addTo(capa)
      }
    }
    if (soloLectura) return
    vertices.forEach((p, indice) => {
      const marcador = L.marker([p.lat, p.lng], { icon: ICONO_VERTICE, draggable: true, title: `Vértice ${indice + 1}` })
      marcador.on("dragend", () => {
        const { lat, lng } = marcador.getLatLng()
        const siguientes = verticesRef.current.map((v, i) => (i === indice ? { lat, lng } : v))
        onChangeRef.current?.(siguientes)
      })
      marcador.on("click", (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e)
        if (verticesRef.current.length <= 3) return
        onChangeRef.current?.(verticesRef.current.filter((_, i) => i !== indice))
      })
      marcador.addTo(capa)
    })
  }, [vertices, color, soloLectura, centro.lat, centro.lng, limiteMetros])

  return <div ref={contenedorRef} className={className ?? "h-72 w-full rounded-xl overflow-hidden border border-border"} />
}
