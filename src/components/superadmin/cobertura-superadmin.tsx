"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, MapPinned, ShieldAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { MOTIVO_MAX, MOTIVO_MIN, type ModoCobertura } from "@/lib/cobertura-comercial"

// ============================================
// DeliGO — Cobertura comercial en SuperAdmin (T7-F18-B/C/D)
// ============================================
// Sólo el MODO es operable (con motivo y transición validada en el servidor);
// los parámetros (10 km / 20 km / 32 vértices / GPS 200 m) son política fija
// y no tienen controles. El resumen es exclusivamente agregado.
//
// Precondiciones de ENFORCE:
// - comprobadas por el servidor: transición permitida, motivo, ≥ 7 días
//   efectivos en OBSERVE y la confirmación explícita de abajo;
// - procedimiento del operador (no comprobables por el servidor): revisión
//   de las métricas, autorización expresa y verificación de los negocios
//   reales (ubicación confirmada) antes de activarlo en Production.

interface ResumenCobertura {
  modo: ModoCobertura
  adaptacionInicio: string | null
  diasObserveEfectivos: number
  observeDiasMinimosEnforce: number
  negociosAprobadosSinUbicacionConfirmada: number
  ventanaDias: number
  intentos: number
  pedidosEfectivos: number
  replays: number
  rechazosComerciales: number
  rechazosHistoricos: number
  pedidosNuevosObserve: number
  pedidosHabriaRechazadoObserve: number
  porcentajeHabriaRechazado: number | null
  porMotivo: Array<{ resultado: string; motivo: string; cantidad: number }>
  porLectura: Array<{ lectura: string; cantidad: number }>
  porNegocio: Array<{ negocioId: string; negocio: string; resultado: string; cantidad: number }>
  historialModos: Array<{ fecha: string; desde: ModoCobertura; hasta: ModoCobertura }>
}

const TRANSICIONES: Record<ModoCobertura, ModoCobertura[]> = {
  OFF: ["OBSERVE"],
  OBSERVE: ["OFF", "ENFORCE"],
  ENFORCE: ["OBSERVE", "OFF"],
}

const ETIQUETA_MODO: Record<ModoCobertura, string> = {
  OFF: "OFF — sin cobertura comercial",
  OBSERVE: "OBSERVE — sólo mide, no bloquea",
  ENFORCE: "ENFORCE — aplica la cobertura",
}

export function CoberturaSuperadminSection() {
  const queryClient = useQueryClient()
  const [dias, setDias] = useState(7)
  const [destino, setDestino] = useState<ModoCobertura | null>(null)
  const [motivo, setMotivo] = useState("")
  const [confirma, setConfirma] = useState(false)

  const resumen = useQuery<ResumenCobertura>({
    queryKey: ["superadmin-cobertura", dias],
    queryFn: async () => {
      const res = await fetch(`/api/superadmin/cobertura?dias=${dias}`, { cache: "no-store" })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? "No se pudo cargar la cobertura")
      return data
    },
  })

  const cambiarModo = useMutation({
    mutationFn: async (input: { desde: ModoCobertura; hasta: ModoCobertura }) => {
      const res = await fetch("/api/superadmin/cobertura", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, motivo, confirmaPrecondiciones: input.hasta === "ENFORCE" ? confirma : undefined }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? "No se pudo cambiar el modo")
      return data as { modo: ModoCobertura; fijaInicioAdaptacion: boolean }
    },
    onSuccess: (data) => {
      toast.success(`Modo de cobertura: ${data.modo}`, {
        description: data.fijaInicioAdaptacion ? "Comenzó el plazo de adaptación de 14 días." : undefined,
      })
      setDestino(null)
      setMotivo("")
      setConfirma(false)
      void queryClient.invalidateQueries({ queryKey: ["superadmin-cobertura"] })
      void queryClient.invalidateQueries({ queryKey: ["cobertura-modo"] })
    },
    onError: (error: Error) => {
      toast.error("No se cambió el modo", { description: error.message })
      void queryClient.invalidateQueries({ queryKey: ["superadmin-cobertura"] })
    },
  })

  if (resumen.isLoading) {
    return (
      <section className="max-w-xl rounded-2xl border bg-card p-5 shadow-sm flex items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin" />
      </section>
    )
  }
  if (resumen.isError || !resumen.data) {
    return (
      <section className="max-w-xl rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        No se pudo cargar la cobertura comercial.
      </section>
    )
  }

  const r = resumen.data
  const motivoOk = motivo.trim().length >= MOTIVO_MIN && motivo.trim().length <= MOTIVO_MAX
  const faltanDias = destino === "ENFORCE" && r.diasObserveEfectivos < r.observeDiasMinimosEnforce

  return (
    <section className="max-w-xl rounded-2xl border bg-card p-5 shadow-sm space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/10">
          <MapPinned className="h-5 w-5 text-blue-600" />
        </div>
        <div>
          <h3 className="font-bold">Cobertura comercial</h3>
          <p className="text-sm text-muted-foreground">Modo actual: {ETIQUETA_MODO[r.modo]}</p>
          <p className="text-xs text-muted-foreground">
            Política fija: 10 km automáticos, máximo 20 km, GPS ≤ 200 m. No se edita desde acá.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <Dato titulo="Días efectivos en OBSERVE" valor={`${r.diasObserveEfectivos} / ${r.observeDiasMinimosEnforce}`} />
        <Dato titulo="Negocios sin ubicación confirmada" valor={String(r.negociosAprobadosSinUbicacionConfirmada)} />
        <Dato titulo={`Intentos registrados (${r.ventanaDias} d)`} valor={String(r.intentos)} />
        <Dato titulo={`Pedidos nuevos (${r.ventanaDias} d)`} valor={String(r.pedidosEfectivos)} />
        <Dato titulo="Reintentos idempotentes" valor={String(r.replays)} />
        <Dato titulo="Rechazos comerciales" valor={String(r.rechazosComerciales)} />
        <Dato titulo="Rechazos históricos registrados" valor={String(r.rechazosHistoricos)} />
        <Dato titulo="Pedidos nuevos en OBSERVE" valor={String(r.pedidosNuevosObserve)} />
        <Dato
          titulo="Habría rechazado en OBSERVE (informativo)"
          valor={r.porcentajeHabriaRechazado === null ? "—" : `${r.pedidosHabriaRechazadoObserve} de ${r.pedidosNuevosObserve} pedidos nuevos · ${r.porcentajeHabriaRechazado.toLocaleString("es-AR")} %`}
        />
        <Dato titulo="Inicio de adaptación" valor={r.adaptacionInicio ? new Date(r.adaptacionInicio).toLocaleDateString("es-AR") : "—"} />
      </div>

      <div className="flex items-center gap-2 text-xs">
        Ventana:
        {[1, 7, 30].map((d) => (
          <Button key={d} size="sm" variant={d === dias ? "default" : "outline"} className="h-7 text-xs" onClick={() => setDias(d)}>
            {d} d
          </Button>
        ))}
      </div>

      {r.porMotivo.length > 0 && (
        <Tabla
          titulo="Por resultado y motivo"
          filas={r.porMotivo.map((f) => [`${f.resultado} · ${f.motivo}`, f.cantidad])}
        />
      )}
      {r.porLectura.length > 0 && <Tabla titulo="Lecturas de GPS" filas={r.porLectura.map((f) => [f.lectura, f.cantidad])} />}
      {r.porNegocio.length > 0 && (
        <Tabla titulo="Por negocio" filas={r.porNegocio.map((f) => [`${f.negocio} · ${f.resultado}`, f.cantidad])} />
      )}

      <div className="flex flex-wrap gap-2">
        {TRANSICIONES[r.modo].map((hasta) => (
          <Button key={hasta} variant="outline" size="sm" onClick={() => setDestino(hasta)} disabled={cambiarModo.isPending}>
            Pasar a {hasta}
          </Button>
        ))}
      </div>

      {r.historialModos.length > 0 && (
        <Tabla
          titulo="Historial de modos"
          filas={r.historialModos
            .slice(-10)
            .reverse()
            .map((h) => [`${new Date(h.fecha).toLocaleString("es-AR")} · ${h.desde} → ${h.hasta}`, ""])}
        />
      )}

      <Dialog open={destino !== null} onOpenChange={(open) => !open && setDestino(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Cambiar cobertura de {r.modo} a {destino}
            </DialogTitle>
            <DialogDescription>
              {destino === "OBSERVE" && !r.adaptacionInicio
                ? "Es la primera activación: comienza el plazo de adaptación de 14 días para todos los negocios y se les avisa en la app."
                : destino === "ENFORCE"
                ? "Los pedidos de retiro y delivery fuera de cobertura (o sin ubicación válida) se rechazarán. Mesa no cambia."
                : "El cambio queda auditado con tu motivo."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder={`Motivo (${MOTIVO_MIN} a ${MOTIVO_MAX} caracteres)`}
              maxLength={MOTIVO_MAX}
            />
            {destino === "ENFORCE" && (
              <>
                {faltanDias && (
                  <p className="text-xs text-destructive flex items-center gap-1.5">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Faltan días de OBSERVE ({r.diasObserveEfectivos} de {r.observeDiasMinimosEnforce}); el servidor lo rechazará.
                  </p>
                )}
                <label className="flex items-start gap-2 text-xs">
                  <Checkbox checked={confirma} onCheckedChange={(v) => setConfirma(v === true)} />
                  <span>
                    Confirmo que revisé las métricas de OBSERVE, que existe autorización expresa para ENFORCE y que verifiqué la
                    ubicación confirmada de los negocios reales según el procedimiento del operador.
                  </span>
                </label>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDestino(null)} disabled={cambiarModo.isPending}>
              Cancelar
            </Button>
            <Button
              disabled={!destino || !motivoOk || cambiarModo.isPending || (destino === "ENFORCE" && !confirma)}
              onClick={() => destino && cambiarModo.mutate({ desde: r.modo, hasta: destino })}
            >
              {cambiarModo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Confirmar cambio
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function Dato({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="rounded-xl bg-muted/50 p-2">
      <p className="text-muted-foreground">{titulo}</p>
      <p className="font-bold text-sm">{valor}</p>
    </div>
  )
}

function Tabla({ titulo, filas }: { titulo: string; filas: Array<[string, number | string]> }) {
  return (
    <div className="text-xs">
      <p className="font-semibold mb-1">{titulo}</p>
      <div className="rounded-xl border divide-y">
        {filas.map(([etiqueta, valor], i) => (
          <div key={`${etiqueta}-${i}`} className="flex justify-between px-2 py-1">
            <span className="text-muted-foreground">{etiqueta}</span>
            <span className="font-semibold">{valor}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// Excepción de ubicación (§13): UN cambio extra en la ventana de 30 días,
// con motivo auditado. Nunca modifica coordenadas por sí misma.
export function UbicacionExcepcionButton({ negocioId, negocioNombre }: { negocioId: string; negocioNombre: string }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState("")
  const conceder = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/superadmin/negocios/${negocioId}/ubicacion-excepcion`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ motivo }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? "No se pudo conceder la excepción")
      return data
    },
    onSuccess: () => {
      toast.success("Excepción concedida", { description: "El negocio puede hacer un cambio de ubicación adicional." })
      setAbierto(false)
      setMotivo("")
    },
    onError: (error: Error) => toast.error("No se concedió", { description: error.message }),
  })
  const motivoOk = motivo.trim().length >= MOTIVO_MIN && motivo.trim().length <= MOTIVO_MAX
  return (
    <>
      <Button variant="outline" className="gap-2 rounded-xl h-9 text-xs" onClick={() => setAbierto(true)}>
        <MapPinned className="h-3.5 w-3.5" />
        Excepción de ubicación
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Excepción de ubicación — {negocioNombre}</DialogTitle>
            <DialogDescription>
              Concede un único cambio de ubicación adicional dentro de la ventana de 30 días. Queda auditado y se avisa al
              dueño.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder={`Motivo (${MOTIVO_MIN} a ${MOTIVO_MAX} caracteres)`}
            maxLength={MOTIVO_MAX}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAbierto(false)} disabled={conceder.isPending}>
              Cancelar
            </Button>
            <Button disabled={!motivoOk || conceder.isPending} onClick={() => conceder.mutate()}>
              {conceder.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Conceder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
