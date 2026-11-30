"use client"

// ============================================
// T7-F2 — «PIN de Caja» en «Mi cuenta» (sección privada del titular)
// ============================================
// El PIN lo genera DeliGO. El empleado lo obtiene, lo muestra / oculta y lo regenera desde acá,
// con su sesión personal y una identidad confirmada en los últimos 10 minutos (contraseña o
// Google; a una cuenta de Google nunca se le pide crear contraseña). El PIN vive sólo en el estado
// de esta pantalla mientras está visible: nunca en localStorage, sessionStorage ni cookies, y se
// oculta solo al minuto.

import { useCallback, useEffect, useRef, useState } from "react"
import { Chrome, Eye, EyeOff, KeyRound, Loader2, RefreshCw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

interface Empleo {
  empleadoId: string
  negocioNombre: string
  tienePin: boolean
  generadoEn: string | null
}

interface Estado {
  disponible: boolean
  identidadReciente: boolean
  metodosReverificacion: { contrasena: boolean; google: boolean }
  empleos: Empleo[]
}

const OCULTAR_EN_MS = 60_000

export function PinCajaCuenta() {
  const [estado, setEstado] = useState<Estado | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [visible, setVisible] = useState<{ empleadoId: string; pin: string } | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [pidiendoIdentidad, setPidiendoIdentidad] = useState<{ empleadoId: string; accion: "generar" | "mostrar" } | null>(null)
  const [password, setPassword] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cargar = useCallback(async () => {
    try {
      const res = await fetch("/api/operativo/pin-caja", { cache: "no-store" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) throw new Error(data.error || "No se pudo cargar tu PIN de Caja.")
      setEstado(data as Estado)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void cargar()
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [cargar])

  const ocultar = () => {
    if (timer.current) clearTimeout(timer.current)
    setVisible(null)
  }

  const ejecutar = async (empleadoId: string, accion: "generar" | "mostrar") => {
    setError(null)
    setOcupado(empleadoId)
    try {
      const res = await fetch("/api/operativo/pin-caja", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion, empleadoId }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 403 && data.code === "REVERIFICACION_REQUERIDA") {
        setPidiendoIdentidad({ empleadoId, accion })
        return
      }
      if (!res.ok || !data.ok) throw new Error(data.error || "No se pudo completar la operación.")
      if (timer.current) clearTimeout(timer.current)
      setVisible({ empleadoId, pin: data.pin })
      timer.current = setTimeout(() => setVisible(null), OCULTAR_EN_MS)
      if (accion === "generar") void cargar()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setOcupado(null)
    }
  }

  const reverificarConContrasena = async () => {
    if (!pidiendoIdentidad) return
    setError(null)
    setOcupado("reverificar")
    try {
      const res = await fetch("/api/operativo/pin-caja/reverificar", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) throw new Error(data.error || "No se pudo confirmar tu identidad.")
      setPassword("")
      const pendiente = pidiendoIdentidad
      setPidiendoIdentidad(null)
      await ejecutar(pendiente.empleadoId, pendiente.accion)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setOcupado(null)
    }
  }

  if (!estado && !error) return null
  if (estado && estado.empleos.length === 0) return null

  return (
    <div className="space-y-3 rounded-2xl border border-border/50 p-4" data-testid="pin-caja-cuenta">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-muted-foreground" />
        <p className="text-xs font-semibold text-muted-foreground">PIN de Caja</p>
      </div>
      <p className="text-xs text-muted-foreground">
        Con este PIN te identificás en las computadoras de Caja del negocio. Es personal: no lo compartas. No sirve para entrar a tu
        cuenta.
      </p>
      {estado && !estado.disponible && <p className="text-xs text-amber-700 dark:text-amber-300">El PIN de Caja no está disponible en este momento.</p>}

      {estado?.empleos.map((e) => {
        const mostrado = visible?.empleadoId === e.empleadoId ? visible.pin : null
        return (
          <div key={e.empleadoId} className="space-y-2 rounded-xl bg-muted/40 p-3">
            <p className="text-sm font-semibold">{e.negocioNombre}</p>
            {e.tienePin ? (
              <>
                <p className="font-mono text-2xl tracking-[0.35em]" aria-live="polite" data-testid="pin-caja-valor">
                  {mostrado ?? "••••••"}
                </p>
                <div className="flex flex-wrap gap-2">
                  {mostrado ? (
                    <Button size="sm" variant="outline" className="h-10 gap-1.5 rounded-xl" onClick={ocultar}>
                      <EyeOff className="h-4 w-4" /> Ocultar PIN
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" className="h-10 gap-1.5 rounded-xl" disabled={ocupado !== null || !estado.disponible} onClick={() => void ejecutar(e.empleadoId, "mostrar")}>
                      {ocupado === e.empleadoId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />} Mostrar PIN
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-10 gap-1.5 rounded-xl"
                    disabled={ocupado !== null || !estado.disponible}
                    onClick={() => {
                      if (window.confirm("¿Regenerar tu PIN de Caja? El PIN anterior deja de servir en el acto y, si estás identificado en una computadora de Caja, vas a tener que volver a identificarte.")) {
                        void ejecutar(e.empleadoId, "generar")
                      }
                    }}
                  >
                    <RefreshCw className="h-4 w-4" /> Regenerar
                  </Button>
                </div>
                {e.generadoEn && <p className="text-[11px] text-muted-foreground">Generado el {new Date(e.generadoEn).toLocaleDateString("es-AR")}.</p>}
              </>
            ) : (
              <Button size="sm" className="h-10 gap-1.5 rounded-xl" disabled={ocupado !== null || !estado.disponible} onClick={() => void ejecutar(e.empleadoId, "generar")}>
                {ocupado === e.empleadoId ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Obtener mi PIN
              </Button>
            )}
          </div>
        )
      })}

      {pidiendoIdentidad && estado && (
        <div className="space-y-2 rounded-xl border border-border/60 p-3" data-testid="pin-caja-reverificar">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4" /> Confirmá que sos vos
          </p>
          {estado.metodosReverificacion.contrasena && (
            <form
              className="flex gap-2"
              onSubmit={(ev) => {
                ev.preventDefault()
                void reverificarConContrasena()
              }}
            >
              <Input type="password" autoComplete="current-password" placeholder="Tu contraseña" value={password} onChange={(ev) => setPassword(ev.target.value)} className="h-10 rounded-xl" />
              <Button type="submit" className="h-10 rounded-xl" disabled={!password || ocupado === "reverificar"}>
                {ocupado === "reverificar" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirmar"}
              </Button>
            </form>
          )}
          {estado.metodosReverificacion.google && (
            <Button asChild variant="outline" className="h-10 w-full gap-2 rounded-xl">
              <a href="/api/operativo/auth/google?mode=reverificar">
                <Chrome className="h-4 w-4" /> Confirmar con Google
              </a>
            </Button>
          )}
          <Button variant="ghost" size="sm" className="h-9 rounded-xl" onClick={() => setPidiendoIdentidad(null)}>
            Cancelar
          </Button>
        </div>
      )}

      {error && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
    </div>
  )
}
