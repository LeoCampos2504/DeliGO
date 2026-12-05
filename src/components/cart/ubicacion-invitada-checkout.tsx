import { Button } from "@/components/ui/button"
import { MapaDestinoInvitado } from "@/components/location/mapa-destino-invitado"
import type { PosicionCliente } from "@/lib/client-geolocation"
import type { LecturaGps } from "@/lib/cobertura-comercial"

const MENSAJES: Partial<Record<LecturaGps, string>> = {
  denegado: "Permití el acceso a la ubicación en tu navegador y volvé a intentarlo.",
  no_soportado: "Este navegador no puede obtener tu ubicación.",
  timeout: "La ubicación tardó demasiado. Volvé a intentarlo.",
  no_disponible: "No pudimos obtener tu ubicación. Revisá la señal y volvé a intentarlo.",
  invalida: "La lectura de ubicación es inválida. Volvé a obtenerla.",
  vencida: "La lectura de ubicación venció. Actualizala para continuar.",
  imprecisa: "La señal no alcanza la precisión necesaria. Volvé a intentarlo desde un lugar con mejor señal.",
}

export function UbicacionInvitadaCheckout({ posicion, error, capturando, delivery, direccion, referencia,
  disabled, onCapturar, onReferencia, onIniciarSesion }: {
  posicion: PosicionCliente | null
  error: LecturaGps | null
  capturando: boolean
  delivery: boolean
  direccion: string
  referencia: string
  disabled: boolean
  onCapturar: () => void
  onReferencia: (referencia: string) => void
  onIniciarSesion?: () => void
}) {
  return (
    <section className="mt-3 space-y-2 rounded-2xl border p-3">
      <h4 className="text-sm font-semibold">{delivery ? "Destino de entrega" : "Ubicación del dispositivo"}</h4>
      <Button type="button" variant="outline" size="sm" disabled={disabled || capturando} onClick={onCapturar}>
        {capturando ? "Obteniendo ubicación…" : posicion ? "Actualizar mi ubicación" : "Obtener mi ubicación"}
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{MENSAJES[error]}</p>}
      {posicion && delivery && (
        <>
          <MapaDestinoInvitado lat={posicion.lat} lng={posicion.lng} />
          <p className="text-sm">{direccion || "Ubicación capturada. Agregá una referencia para que el repartidor te encuentre."}</p>
          <label className="block text-sm font-medium">
            Referencia de entrega
            <input className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={referencia}
              maxLength={200} disabled={disabled} onChange={e => onReferencia(e.target.value)} />
          </label>
        </>
      )}
      {posicion && !delivery && <p className="text-sm">Ubicación obtenida.</p>}
      {delivery && onIniciarSesion && (
        <p className="text-xs text-muted-foreground">
          Para enviar a otra dirección, {" "}
          <button type="button" className="font-medium underline" disabled={disabled} onClick={onIniciarSesion}>iniciá sesión</button>.
        </p>
      )}
    </section>
  )
}
