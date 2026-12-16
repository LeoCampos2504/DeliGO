"use client"

import { useEffect, useState } from "react"
import { Copy, KeyRound, Loader2 } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { consultarClaveRecuperacion, emitirClaveRecuperacionCliente, type EstadoClaveCliente } from "@/lib/recuperacion-invitado-cliente"

// T7-F19-C5 (D-C5-1): botón opcional «Guardar clave de recuperación» en el detalle del pedido invitado y en el recibo
// de la compra. La clave se muestra UNA vez en el diálogo; «Ya la guardé» la borra de la memoria del componente.
// Nunca se guarda en almacenamiento del navegador ni en la URL. Generar una nueva invalida la anterior.

export function ClaveRecuperacionPedido({ pedidoId, alPerderAcceso }: { pedidoId: string; alPerderAcceso?: () => void }) {
  const [estado, setEstado] = useState<EstadoClaveCliente | null>(null)
  const [emitiendo, setEmitiendo] = useState(false)
  const [confirmarNueva, setConfirmarNueva] = useState(false)
  const [clave, setClave] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    void consultarClaveRecuperacion(pedidoId).then((r) => { if (vigente) setEstado(r) })
    return () => { vigente = false }
  }, [pedidoId])

  const emitir = async () => {
    if (emitiendo) return
    setEmitiendo(true)
    const r = await emitirClaveRecuperacionCliente(pedidoId)
    setEmitiendo(false)
    if (r.ok) {
      setClave(r.clave)
      setEstado({ emitida: true, emitidaEn: r.emitidaEn })
      return
    }
    toast.error(r.mensaje)
    if (r.noDisponible) alPerderAcceso?.()
  }

  const copiar = async () => {
    if (!clave) return
    try {
      await navigator.clipboard.writeText(clave)
      toast.success("Clave copiada")
    } catch {
      toast.error("No se pudo copiar. Anotala a mano.")
    }
  }

  return (
    <section className="rounded-lg border border-border p-3 space-y-2" aria-labelledby={`clave-recuperacion-${pedidoId}`}>
      <h4 id={`clave-recuperacion-${pedidoId}`} className="flex items-center gap-1.5 text-sm font-semibold">
        <KeyRound className="h-4 w-4 text-primary" /> Clave de recuperación
      </h4>
      {estado?.emitida && estado.emitidaEn ? (
        <p className="text-xs text-muted-foreground">
          Clave emitida el {new Date(estado.emitidaEn).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}.
          Con ella podés abrir este pedido en otro dispositivo.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Opcional: te permite abrir este pedido en otro dispositivo.</p>
      )}
      <Button
        type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={emitiendo}
        onClick={() => (estado?.emitida ? setConfirmarNueva(true) : void emitir())}
      >
        {emitiendo ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
        {estado?.emitida ? "Generar una nueva" : "Guardar clave de recuperación"}
      </Button>

      <AlertDialog open={confirmarNueva} onOpenChange={setConfirmarNueva}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Generar una clave nueva?</AlertDialogTitle>
            <AlertDialogDescription>La clave anterior dejará de funcionar.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void emitir()}>Generar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={clave !== null} onOpenChange={(abierto) => { if (!abierto) setClave(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tu clave de recuperación</AlertDialogTitle>
            <AlertDialogDescription>
              Guardala en un lugar seguro: se muestra una sola vez. Quien la tenga puede abrir este pedido en otro
              dispositivo, y entonces este navegador dejará de verlo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="font-mono text-sm font-bold tracking-wide break-all select-all rounded-md bg-muted p-3 text-center" data-testid="clave-recuperacion">
            {clave}
          </p>
          <AlertDialogFooter>
            <Button type="button" variant="outline" onClick={() => void copiar()}>
              <Copy className="h-4 w-4 mr-1.5" /> Copiar
            </Button>
            <AlertDialogAction onClick={() => setClave(null)}>Ya la guardé</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
