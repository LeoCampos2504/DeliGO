"use client"

// ============================================
// T7-F2 — dueño: PIN de Caja de sus empleados (estado y revocación)
// ============================================
// El dueño NO ve, define ni regenera PINs: sólo sabe si cada empleado del área Caja tiene uno
// vigente y puede revocarlo (el empleado obtiene otro desde su propia cuenta operativa).

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { KeyRound, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"

interface EstadoPin {
  empleadoId: string
  nombre: string
  vinculado: boolean
  areaCaja: boolean
  configurado: boolean
  generadoEn: string | null
}

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "No se pudo completar la operación.")
  return data as T
}

export function PinesCajaDueno() {
  const q = useQuery<{ empleados: EstadoPin[] }>({ queryKey: ["pines-caja-dueno"], queryFn: () => pedir("/api/negocio/empleados/pin-caja") })
  const [revocando, setRevocando] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const revocar = async (e: EstadoPin) => {
    if (!window.confirm(`¿Revocar el PIN de Caja de ${e.nombre}? Deja de servir en el acto; tendrá que obtener uno nuevo desde su cuenta.`)) return
    setMsg(null)
    setRevocando(e.empleadoId)
    try {
      await pedir("/api/negocio/empleados/pin-caja", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ empleadoId: e.empleadoId }) })
      setMsg(`PIN de ${e.nombre} revocado.`)
      void q.refetch()
    } catch (err) {
      setMsg((err as Error).message)
    } finally {
      setRevocando(null)
    }
  }

  return (
    <details className="rounded-xl border border-border/50 p-3 text-xs" data-testid="pines-caja-dueno">
      <summary className="flex min-h-9 cursor-pointer items-center gap-2 font-semibold">
        <KeyRound className="h-4 w-4" /> PIN de Caja de los empleados
      </summary>
      <p className="mt-1 text-muted-foreground">
        En una terminal de Caja cada empleado se identifica con su PIN personal. DeliGO lo genera y sólo el empleado lo ve, desde
        «Mi cuenta». Vos podés revocarlo si creés que alguien más lo conoce.
      </p>
      {q.isLoading ? (
        <p className="mt-2 text-muted-foreground">Cargando…</p>
      ) : q.isError ? (
        <p className="mt-2 text-muted-foreground">No se pudo cargar el estado de los PIN.</p>
      ) : (q.data?.empleados.length ?? 0) === 0 ? (
        <p className="mt-2 text-muted-foreground">No hay empleados del área Caja.</p>
      ) : (
        <ul className="mt-2 divide-y">
          {q.data!.empleados.map((e) => (
            <li key={e.empleadoId} className="flex min-h-11 items-center justify-between gap-2">
              <span className="min-w-0">
                <span className="block truncate font-medium">{e.nombre}</span>
                <span className="text-muted-foreground">
                  {!e.vinculado
                    ? "Sin cuenta vinculada: no puede tener PIN"
                    : e.configurado
                      ? `PIN configurado${e.generadoEn ? ` el ${new Date(e.generadoEn).toLocaleDateString("es-AR")}` : ""}`
                      : "Sin PIN: lo obtiene desde su cuenta"}
                  {!e.areaCaja ? " · ya no está en Caja" : ""}
                </span>
              </span>
              {e.configurado && (
                <Button size="sm" variant="outline" className="h-9 shrink-0 rounded-lg text-xs" disabled={revocando === e.empleadoId} onClick={() => void revocar(e)}>
                  {revocando === e.empleadoId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Revocar PIN"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="mt-2" role="status">{msg}</p>}
    </details>
  )
}
