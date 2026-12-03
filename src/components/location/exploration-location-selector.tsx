"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { Compass, Crosshair, Home, Loader2, Map, MapPin, Search, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { getFreshClientLocation } from "@/lib/client-geolocation"
import type { UbicacionExploracion } from "@/lib/cobertura-exploracion"
import {
  crearIndiceLocalidades,
  validarDatasetLocalidades,
  LOCALIDADES_ATRIBUCION,
  LOCALIDADES_CONSULTA_MIN,
  LOCALIDADES_DATASET_URL,
  type IndiceLocalidades,
} from "@/lib/localidades-busqueda"
import { useExploracionStore } from "@/store/exploracion-store"
import type { DeliveryAddress } from "@/store/cart-store"

// ============================================
// DeliGO — Selector «Explorando en» (T7-F18-B/C/D, §11–§12)
// ============================================
// Separado de «Entregar en». Elegir dónde explorar nunca modifica la
// dirección de entrega ni las direcciones guardadas; no pide permiso de
// ubicación para navegar (el GPS de exploración es una opción explícita).
// El dataset de localidades se descarga sólo al abrir el buscador.

let indiceCache: Promise<IndiceLocalidades> | null = null

const ExplorationMap = dynamic(() => import("./exploration-map").then((module) => module.ExplorationMap), {
  ssr: false,
  loading: () => <p className="grid h-64 place-items-center text-sm text-muted-foreground">Cargando mapa…</p>,
})

function cargarIndice(): Promise<IndiceLocalidades> {
  if (!indiceCache) {
    indiceCache = fetch(LOCALIDADES_DATASET_URL)
      .then((r) => {
        if (!r.ok) throw new Error("dataset")
        return r.json()
      })
      .then((raw) => {
        const dataset = validarDatasetLocalidades(raw)
        if (!dataset) throw new Error("dataset")
        return crearIndiceLocalidades(dataset)
      })
      .catch((error) => {
        indiceCache = null // permite reintentar
        throw error
      })
  }
  return indiceCache
}

export function ExplorationLocationSelector({ deliveryAddress }: { deliveryAddress: DeliveryAddress | null }) {
  const ubicacion = useExploracionStore((s) => s.ubicacion)
  const setUbicacion = useExploracionStore((s) => s.setUbicacion)
  const limpiar = useExploracionStore((s) => s.limpiar)
  const [abierto, setAbierto] = useState(false)

  return (
    <>
      <div className="mx-4 mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setAbierto(true)}
          className="flex-1 min-w-0 flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left hover:bg-accent/50 transition-colors"
        >
          <Compass className="h-4 w-4 text-primary shrink-0" />
          {ubicacion ? (
            <span className="text-xs min-w-0">
              <span className="text-muted-foreground">Explorando en: </span>
              <span className="font-semibold truncate">{ubicacion.etiqueta}</span>
            </span>
          ) : (
            <span className="text-xs min-w-0">
              <span className="font-semibold">Elegí dónde explorar</span>
              <span className="text-muted-foreground"> · para ver qué negocios toman pedidos en tu zona</span>
            </span>
          )}
        </button>
        {ubicacion && (
          <button
            type="button"
            onClick={limpiar}
            aria-label="Dejar de explorar por zona"
            className="h-8 w-8 shrink-0 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-accent"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {abierto && (
        <ExplorationDialog
          deliveryAddress={deliveryAddress}
          ubicacion={ubicacion}
          onClose={() => setAbierto(false)}
          onElegir={(u) => {
            setUbicacion(u)
            setAbierto(false)
          }}
        />
      )}
    </>
  )
}

function ExplorationDialog({
  deliveryAddress,
  ubicacion,
  onClose,
  onElegir,
}: {
  deliveryAddress: DeliveryAddress | null
  ubicacion: UbicacionExploracion | null
  onClose: () => void
  onElegir: (u: UbicacionExploracion) => void
}) {
  const [indice, setIndice] = useState<IndiceLocalidades | null>(null)
  const [errorCarga, setErrorCarga] = useState(false)
  const [intento, setIntento] = useState(0)
  const [consulta, setConsulta] = useState("")
  const [leyendoGps, setLeyendoGps] = useState(false)
  const [mostrarMapa, setMostrarMapa] = useState(false)
  const montado = useRef(true)

  useEffect(() => {
    montado.current = true
    cargarIndice()
      .then((i) => {
        if (montado.current) setIndice(i)
      })
      .catch(() => {
        if (montado.current) setErrorCarga(true)
      })
    return () => {
      montado.current = false
    }
  }, [intento])

  const resultados = useMemo(() => (indice ? indice.buscar(consulta) : []), [indice, consulta])

  const usarGps = async () => {
    setLeyendoGps(true)
    const lectura = await getFreshClientLocation()
    if (!montado.current) return
    setLeyendoGps(false)
    if (!lectura.ok) {
      toast.error(
        lectura.reason === "denied"
          ? "No tenemos permiso de ubicación. Podés buscar tu localidad."
          : "No pudimos obtener tu ubicación. Podés buscar tu localidad."
      )
      return
    }
    onElegir({ lat: lectura.lat, lng: lectura.lng, etiqueta: "Mi ubicación actual", origen: "gps" })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={mostrarMapa ? "max-h-[90dvh] overflow-y-auto sm:max-w-2xl" : "max-h-[90dvh] overflow-y-auto sm:max-w-md"}>
        <DialogHeader>
          <DialogTitle>¿Dónde querés explorar?</DialogTitle>
          <DialogDescription>
            Sólo sirve para ver qué negocios toman pedidos en esa zona. No cambia tu dirección de entrega.
          </DialogDescription>
        </DialogHeader>

        {mostrarMapa ? (
          <ExplorationMap
            centro={ubicacion ?? deliveryAddress}
            onConfirmar={(punto) => onElegir({ ...punto, etiqueta: "Punto en el mapa", origen: "mapa" })}
            onCancelar={() => setMostrarMapa(false)}
          />
        ) : <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              autoFocus
              value={consulta}
              onChange={(e) => setConsulta(e.target.value)}
              placeholder="Buscá tu localidad"
              className="pl-9"
              aria-label="Buscar localidad"
            />
          </div>

          <div className="max-h-64 overflow-y-auto rounded-xl border border-border divide-y divide-border">
            {errorCarga ? (
              <div className="p-3 text-xs text-muted-foreground flex items-center justify-between gap-2">
                No pudimos cargar las localidades.
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setErrorCarga(false)
                    setIntento((n) => n + 1)
                  }}
                >
                  Reintentar
                </Button>
              </div>
            ) : !indice ? (
              <div className="p-3 text-xs text-muted-foreground flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando localidades…
              </div>
            ) : consulta.trim().length < LOCALIDADES_CONSULTA_MIN ? (
              <p className="p-3 text-xs text-muted-foreground">Escribí al menos {LOCALIDADES_CONSULTA_MIN} letras.</p>
            ) : resultados.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">No encontramos esa localidad.</p>
            ) : (
              resultados.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => onElegir({ lat: l.lat, lng: l.lng, etiqueta: l.etiqueta, origen: "localidad" })}
                  className="w-full text-left px-3 py-2 hover:bg-accent/60 flex items-start gap-2"
                >
                  <MapPin className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
                  <span className="text-sm">{l.etiqueta}</span>
                </button>
              ))
            )}
          </div>

          <div className="grid gap-2">
            <Button type="button" variant="outline" onClick={() => setMostrarMapa(true)} disabled={leyendoGps} className="justify-start">
              <Map className="h-4 w-4" />
              Elegir ubicación en el mapa
            </Button>
            <Button type="button" variant="outline" onClick={usarGps} disabled={leyendoGps} className="justify-start">
              {leyendoGps ? <Loader2 className="h-4 w-4 animate-spin" /> : <Crosshair className="h-4 w-4" />}
              Usar mi ubicación actual
            </Button>
            {deliveryAddress && (
              <Button
                type="button"
                variant="outline"
                className="justify-start"
                onClick={() =>
                  onElegir({
                    lat: deliveryAddress.lat,
                    lng: deliveryAddress.lng,
                    etiqueta: `Alrededor de ${deliveryAddress.alias || deliveryAddress.direccion || "mi dirección de entrega"}`.slice(0, 200),
                    origen: "direccion",
                  })
                }
              >
                <Home className="h-4 w-4" />
                Explorar alrededor de mi dirección de entrega
              </Button>
            )}
          </div>

          <p className="text-[10px] text-muted-foreground">Fuente: {LOCALIDADES_ATRIBUCION}</p>
        </div>}
      </DialogContent>
    </Dialog>
  )
}
