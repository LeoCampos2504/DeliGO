"use client"

import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { KeyRound, Loader2 } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { avisarCambioPedidosInvitado } from "@/lib/pedidos-invitado-cliente"
import { MAX_ENTRADA_CLAVE, normalizarClaveRecuperacion } from "@/lib/recuperacion-invitado-formato"
import {
  confirmarRecuperacionInvitada, reservarRecuperacionInvitada, type ReservaRecuperacion, type ResultadoPasoRecuperacion,
} from "@/lib/recuperacion-invitado-cliente"

// T7-F19-C5: «¿Compraste en otro dispositivo? Ingresá tu clave». Paso 1 (reserva) → advertencia (precisión 1: el otro
// dispositivo pierde SÓLO este pedido) → paso 2 (confirmación). La clave queda sólo en el estado de este componente
// y se borra al terminar o cancelar. D-C5-2: también funciona con una cuenta abierta, sin vincular el pedido.

export function RecuperarPedidoInvitado({ alRecuperar, inicialAbierto = false }: { alRecuperar: (pedidoId: string) => void; inicialAbierto?: boolean }) {
  const queryClient = useQueryClient()
  const [abierto, setAbierto] = useState(inicialAbierto)
  const [clave, setClave] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [enCurso, setEnCurso] = useState(false)
  const [reserva, setReserva] = useState<ReservaRecuperacion | null>(null)

  const terminar = (pedidoId: string) => {
    setClave("")
    setReserva(null)
    setAbierto(inicialAbierto)
    avisarCambioPedidosInvitado(queryClient)
    toast.success("Pedido abierto en este dispositivo")
    alRecuperar(pedidoId)
  }

  const aplicar = (r: ResultadoPasoRecuperacion) => {
    if (r.tipo === "autorizado") terminar(r.pedidoId)
    else if (r.tipo === "reservado") setReserva(r.datos)
    else { setReserva(null); setError(r.mensaje) }
  }

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (enCurso) return
    if (!normalizarClaveRecuperacion(clave)) {
      setError("Revisá la clave: algún carácter no coincide.")
      return
    }
    setError(null)
    setEnCurso(true)
    aplicar(await reservarRecuperacionInvitada(clave))
    setEnCurso(false)
  }

  const confirmar = async () => {
    if (!reserva || enCurso) return
    setEnCurso(true)
    aplicar(await confirmarRecuperacionInvitada(clave, reserva.reserva))
    setEnCurso(false)
  }

  const cancelar = () => {
    setReserva(null)
    setClave("")
  }

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="flex items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline">
        <KeyRound className="h-4 w-4" /> ¿Compraste en otro dispositivo? Ingresá tu clave
      </button>
    )
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="rounded-lg border border-border p-3 space-y-2" aria-label="Recuperar un pedido con su clave">
      <label htmlFor="clave-recuperacion-entrada" className="text-sm font-semibold">Clave de recuperación</label>
      <Input
        id="clave-recuperacion-entrada" name="clave-recuperacion" value={clave} maxLength={MAX_ENTRADA_CLAVE}
        onChange={(e) => { setClave(e.target.value); setError(null) }}
        placeholder="DG1-XXXX-XXXX-…" autoComplete="off" spellCheck={false} autoCapitalize="characters" autoCorrect="off"
        data-lpignore="true" data-1p-ignore className="font-mono"
        aria-invalid={error !== null} aria-describedby={error ? "clave-recuperacion-error" : undefined}
      />
      {error && <p id="clave-recuperacion-error" role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={enCurso || clave.trim() === ""}>
          {enCurso && !reserva ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null} Verificar
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => { cancelar(); setError(null); setAbierto(false) }}>Cancelar</Button>
      </div>

      <AlertDialog open={reserva !== null} onOpenChange={(o) => { if (!o && !enCurso) cancelar() }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Abrir el pedido #{reserva?.codigo} en este dispositivo?</AlertDialogTitle>
            <AlertDialogDescription>
              Pedido en {reserva?.negocioNombre}. El dispositivo donde lo tenías dejará de ver únicamente este pedido; sus
              demás pedidos no cambian. La clave se usa una sola vez.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={enCurso}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={enCurso} onClick={(e) => { e.preventDefault(); void confirmar() }}>
              {enCurso ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null} Abrir aquí
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  )
}
