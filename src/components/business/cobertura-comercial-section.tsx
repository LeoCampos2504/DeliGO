"use client"

import { useState } from "react"
import dynamic from "next/dynamic"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertCircle, CheckCircle2, Loader2, Map as MapIcon, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import type { PuntoMapa } from "@/components/maps/polygon-map-editor"

// ============================================
// DeliGO — Cobertura comercial del dueño (T7-F18-B/C/D)
// ============================================
// Desde dónde los clientes pueden pedir retiro o delivery. Es independiente
// de las zonas de delivery (adónde se entrega y a qué precio). Los límites
// (10 km automáticos, 20 km máximo, 32 vértices) son política fija de la
// plataforma: no hay controles para cambiarlos. El servidor valida todo y
// exige la `version` leída (409 si otra sesión la cambió).

export const PolygonMapEditor = dynamic(() => import("@/components/maps/polygon-map-editor").then((m) => m.PolygonMapEditor), {
  ssr: false,
  loading: () => (
    <div className="h-72 w-full rounded-xl border border-border flex items-center justify-center text-xs text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin mr-2" /> Cargando mapa…
    </div>
  ),
})

interface EstadoCoberturaDueno {
  modo: "OFF" | "OBSERVE" | "ENFORCE"
  confirmada: boolean
  ubicacion: PuntoMapa | null
  tipo: "automatica" | "personalizada" | null
  invalida: boolean
  poligono: PuntoMapa[] | null
  version: string
  parametros: { radioMetros: number; distanciaMaxMetros: number; vertices: number; precisionMaxMetros: number }
  adaptacion: { iniciada: boolean; vence: string | null; vencida: boolean; sinPlazo?: true }
  cambios: { usados: number; permitidos: number; correccionesMetros: number; correccionMaxMetros: number; ventanaDias: number }
}

function formatearFecha(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR", { dateStyle: "medium" })
}

const avisoSinPlazo = "Podés preparar tu comercio y cargar productos. Confirmá la ubicación del local para habilitar pedidos online cuando tu negocio esté listo."

export function useEstadoCoberturaDueno(negocioId: string, retry?: false) {
  return useQuery<EstadoCoberturaDueno>({
    queryKey: ["negocio-cobertura", negocioId],
    queryFn: async () => {
      const res = await fetch("/api/negocio/cobertura", { cache: "no-store" })
      if (!res.ok) throw new Error("cobertura")
      return res.json()
    },
    retry,
  })
}

export function CoberturaComercialSection({ negocioId, colorPrincipal }: { negocioId: string; colorPrincipal: string }) {
  const queryClient = useQueryClient()
  const { data, isLoading, isError, refetch } = useEstadoCoberturaDueno(negocioId)
  const [editando, setEditando] = useState<PuntoMapa[] | null>(null)
  const [guardando, setGuardando] = useState(false)

  const enviar = async (cuerpo: { accion: "personalizar"; poligono: PuntoMapa[] } | { accion: "restablecer" }) => {
    if (!data || guardando) return
    setGuardando(true)
    try {
      const res = await fetch("/api/negocio/cobertura", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...cuerpo, version: data.version }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 409) {
          toast.error(json.error || "La cobertura cambió en otra sesión. Revisala y volvé a intentar.")
          void queryClient.invalidateQueries({ queryKey: ["negocio-cobertura", negocioId] })
          return
        }
        toast.error(json.error || "No se pudo guardar la cobertura")
        return
      }
      toast.success(cuerpo.accion === "restablecer" ? "Cobertura automática restablecida" : "Cobertura guardada")
      setEditando(null)
      void queryClient.invalidateQueries({ queryKey: ["negocio-cobertura", negocioId] })
    } finally {
      setGuardando(false)
    }
  }

  if (isLoading) {
    return (
      <div className="rounded-xl border border-border/50 p-3 text-xs text-muted-foreground flex items-center gap-2">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando cobertura…
      </div>
    )
  }
  if (isError || !data) {
    return (
      <div className="rounded-xl border border-border/50 p-3 text-xs text-muted-foreground flex items-center justify-between gap-2">
        No pudimos cargar la cobertura.
        <Button size="sm" variant="outline" onClick={() => void refetch()}>
          Reintentar
        </Button>
      </div>
    )
  }

  const km = (m: number) => `${(m / 1000).toLocaleString("es-AR")} km`

  return (
    <div className="rounded-xl border border-border/50 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold flex items-center gap-1.5">
          <MapIcon className="h-3.5 w-3.5" />
          Cobertura comercial
        </p>
        {data.tipo && (
          <Badge variant="outline" className="text-[10px]">
            {data.tipo === "automatica" ? `Automática · ${km(data.parametros.radioMetros)}` : "Personalizada"}
          </Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Desde dónde los clientes pueden pedirte retiro o delivery. No cambia tus zonas ni precios de delivery. Máximo{" "}
        {km(data.parametros.distanciaMaxMetros)} desde el local.
      </p>

      {!data.confirmada ? (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
          <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-800 dark:text-amber-300 space-y-0.5">
            <p className="font-semibold">Confirmá la ubicación del local para activar tu cobertura.</p>
            {data.modo === "ENFORCE" && data.adaptacion.sinPlazo && <p>{avisoSinPlazo}</p>}
            {data.adaptacion.iniciada && data.adaptacion.vence && (
              <p>
                {data.adaptacion.vencida
                  ? "El plazo de adaptación venció: mientras no confirmes la ubicación, los pedidos online de retiro y delivery pueden quedar suspendidos."
                  : `Tenés tiempo hasta el ${formatearFecha(data.adaptacion.vence)}.`}
              </p>
            )}
          </div>
        </div>
      ) : (
        <>
          {data.invalida && (
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-destructive/10 border border-destructive/30 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              La cobertura guardada no es válida. Restablecé la automática o volvé a dibujarla.
            </div>
          )}
          {data.ubicacion && (
            <PolygonMapEditor
              centro={data.ubicacion}
              vertices={editando ?? data.poligono ?? []}
              onChange={editando ? setEditando : undefined}
              soloLectura={!editando}
              limiteMetros={data.parametros.distanciaMaxMetros}
              color={colorPrincipal}
            />
          )}
          {editando ? (
            <div className="space-y-2">
              <p className="text-[11px] text-muted-foreground">
                Tocá el mapa para agregar un punto, arrastrá un punto para moverlo y tocalo para quitarlo. El local tiene que
                quedar adentro y ningún punto puede superar {km(data.parametros.distanciaMaxMetros)}.
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="flex-1 rounded-xl text-xs"
                  disabled={guardando || editando.length < 3}
                  onClick={() => void enviar({ accion: "personalizar", poligono: editando })}
                >
                  {guardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  Guardar cobertura
                </Button>
                <Button size="sm" variant="outline" className="rounded-xl text-xs" disabled={guardando} onClick={() => setEditando(null)}>
                  Cancelar
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="flex-1 rounded-xl text-xs"
                onClick={() => setEditando([...(data.poligono ?? [])])}
              >
                Personalizar
              </Button>
              {data.tipo === "personalizada" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-xl text-xs gap-1"
                  disabled={guardando}
                  onClick={() => void enviar({ accion: "restablecer" })}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restablecer automática
                </Button>
              )}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            Cambios de ubicación en {data.cambios.ventanaDias} días: {data.cambios.usados} de {data.cambios.permitidos} · correcciones
            menores: {data.cambios.correccionesMetros} de {data.cambios.correccionMaxMetros} m.
          </p>
        </>
      )}
    </div>
  )
}

// Aviso compacto del panel del dueño: sólo fuera de OFF y mientras la
// ubicación no esté confirmada. Comparte la consulta con la sección.
export function CoberturaAdaptacionBanner({ negocioId, onIrAConfiguracion }: { negocioId: string; onIrAConfiguracion: () => void }) {
  const { data } = useEstadoCoberturaDueno(negocioId, false)
  if (!data || data.modo === "OFF" || data.confirmada) return null
  const altaSinPlazo = data.modo === "ENFORCE" && data.adaptacion.sinPlazo === true
  if (!altaSinPlazo && !data.adaptacion.iniciada) return null
  return (
    <div className="mx-4 mt-3 p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 flex items-start gap-2">
      <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0 text-xs text-amber-800 dark:text-amber-300">
        <p className="font-semibold">Confirmá la ubicación de tu local</p>
        <p>
          {altaSinPlazo ? avisoSinPlazo : data.adaptacion.vencida || !data.adaptacion.vence
            ? "El plazo venció: tus pedidos online de retiro y delivery pueden quedar suspendidos hasta que la confirmes."
            : `Tenés tiempo hasta el ${formatearFecha(data.adaptacion.vence)} para seguir recibiendo pedidos online sin interrupciones.`}
        </p>
      </div>
      <Button size="sm" variant="outline" className="rounded-xl text-xs shrink-0" onClick={onIrAConfiguracion}>
        Confirmar
      </Button>
    </div>
  )
}
