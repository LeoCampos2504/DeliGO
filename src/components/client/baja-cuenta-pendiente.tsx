"use client"

// T7-F19-C7 (D-C7-21): baja pedida que todavía no se ejecutó. Regla: nunca dice ni sugiere que la cuenta ya se eliminó.
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Clock } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export const BAJA_CUENTA_KEY = ["cliente-baja-cuenta"] as const

type Estado = "PENDIENTE" | "EN_ESPERA" | "A_CONFIRMAR" | "EN_REVISION"
interface Baja { estado: Estado; solicitadaEn: string; enCurso: boolean }

export const TEXTO_BAJA: Record<Estado, string> = {
  PENDIENTE: "Recibimos tu pedido. Lo vamos a reintentar automáticamente; no hace falta que hagas nada.",
  EN_ESPERA: "Tenés un pedido en curso. La vamos a eliminar cuando termine.",
  A_CONFIRMAR: "Para seguir, necesitamos que lo confirmes de nuevo. Sin tu confirmación no se va a eliminar.",
  EN_REVISION: "Está demorando más de lo previsto. Lo estamos revisando.",
}

export function useBajaCuenta() {
  return useQuery({
    queryKey: BAJA_CUENTA_KEY,
    queryFn: async (): Promise<Baja | null> => {
      const res = await fetch("/api/cliente/cuenta/baja", { cache: "no-store" })
      if (!res.ok) return null
      return ((await res.json()) as { baja: Baja | null }).baja
    },
    refetchInterval: (q) => (q.state.data ? 60_000 : false),
  })
}

export function BajaCuentaPendiente({ baja }: { baja: Baja }) {
  const queryClient = useQueryClient()
  const [texto, setTexto] = useState("")
  const accion = useMutation({
    mutationFn: async (cuerpo: { accion: "cancelar" } | { accion: "confirmar"; confirmacion: string }) => {
      const res = await fetch("/api/cliente/cuenta/baja", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) })
      const r = (await res.json().catch(() => ({}))) as { error?: string; resultado?: string }
      if (!res.ok) throw new Error(r.error ?? "No se pudo completar. Probá de nuevo.")
      return r
    },
    onSuccess: (r) => {
      setTexto("")
      if (r.resultado === "cancelada") toast.success("Cancelaste la eliminación. Tu cuenta sigue activa.")
      else if (r.resultado === "pausada") toast.success("Tu cuenta no se va a eliminar, salvo que lo confirmes de nuevo.")
      else toast("Recibimos tu confirmación. Tu cuenta todavía no se eliminó.")
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: BAJA_CUENTA_KEY }),
  })

  return (
    <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 space-y-3">
      <div className="flex gap-3">
        <Clock className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" aria-hidden />
        <div className="space-y-1">
          <p className="text-sm font-medium">Tu cuenta todavía no se eliminó</p>
          <p className="text-xs text-muted-foreground">{TEXTO_BAJA[baja.estado]}</p>
        </div>
      </div>
      {baja.estado === "A_CONFIRMAR" && (
        <div className="space-y-1.5">
          <Label htmlFor="confirmar-baja" className="text-xs font-semibold">
            Escribí <span className="font-mono text-destructive">ELIMINAR</span> para confirmar. No se puede deshacer.
          </Label>
          <Input id="confirmar-baja" value={texto} onChange={(e) => setTexto(e.target.value)} className="h-9 text-sm" autoComplete="off" />
          <Button
            variant="destructive" size="sm" className="w-full" disabled={texto !== "ELIMINAR" || accion.isPending}
            onClick={() => accion.mutate({ accion: "confirmar", confirmacion: texto })}
          >
            Confirmar eliminación
          </Button>
        </div>
      )}
      <Button variant="outline" size="sm" className="w-full" disabled={accion.isPending} onClick={() => accion.mutate({ accion: "cancelar" })}>
        Cancelar y conservar mi cuenta
      </Button>
    </div>
  )
}
