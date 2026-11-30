"use client"

// ============================================
// T7-F2 — Terminal de Caja: contexto, identificación del responsable y confirmaciones con PIN
// ============================================
// Envuelve todas las pantallas /operaciones/caja/*. Usa SÓLO la sesión de terminal (cookie
// deligo_operaciones_terminal): nunca la cuenta personal ni la del dueño.
//   1. GET /api/operaciones/caja/contexto → negocio, terminal, responsable identificado y nombres.
//   2. Sin responsable → «¿Quién atiende?»: el empleado elige su nombre y escribe SU PIN; el servidor
//      lo valida (POST /api/operaciones/caja/identificacion). Elegir el nombre no alcanza.
//   3. Con responsable → monta las pantallas de Caja con la clave de ESA identificación: al cambiar
//      de responsable todo se vuelve a montar (carritos, inicios de venta e intentos nunca se mezclan;
//      cada intento pendiente queda guardado bajo terminal + empleado).
//   4. Mientras está montado, instala el transporte de terminal (encabezados de contexto e
//      identificación) y el diálogo de confirmación con PIN para operaciones sensibles.
// El PIN sólo vive en el estado del formulario mientras se escribe; nunca se guarda en el navegador.
//
// Aislamiento entre responsables (revisión independiente):
//   - La identificación queda FIJA por carga de página («identidad de la página»). El transporte la recibe
//     por valor. Cualquier cambio de identidad — identificar a alguien, «Salir», o descubrir que en el
//     servidor ya es otra (otra pestaña, revocación, cierre de turno) — RECARGA el documento: ninguna
//     operación asincrónica del responsable anterior sobrevive con el transporte del nuevo.
//   - Sin identificación, las rutas de Caja no salen de la terminal (el transporte responde 401 local).
//   - Al desmontarse, el transporte queda CERRADO hasta recargar (nunca vuelve a viajar sin encabezados).
//   - Confirmaciones con PIN en cola: una por vez; pedidos simultáneos del MISMO contexto comparten la
//     misma confirmación.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { Loader2, LogOut, Monitor, ShieldAlert, Store, UserRound, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { instalarFetchCajaTerminal } from "@/lib/caja-terminal-fetch"
import { QueryProvider } from "@/providers/query-provider"
import { readPendingAttempt } from "@/lib/caja-checkout-attempt"
import { readPendingRetiro } from "@/components/business/caja-retiro-personal"

export interface CajaTerminalContexto {
  negocio: { id: string; nombre: string; slug: string; colorPrincipal: string; logoUrl: string | null }
  terminal: { id: string; nombre: string }
  responsable: { identificacionId: string; empleadoId: string; nombre: string; desde: string }
  /** Alcance de intentos pendientes: terminal + empleado (nunca se mezcla entre responsables). */
  attemptScope: string
  /** Vuelve a leer el contexto (p. ej. tras un 401 de una ruta de Caja); si la identidad cambió, recarga. */
  recargar: () => void
}

const Ctx = createContext<CajaTerminalContexto | null>(null)

export function useCajaTerminal(): CajaTerminalContexto {
  const v = useContext(Ctx)
  if (!v) throw new Error("useCajaTerminal fuera de CajaTerminalProvider")
  return v
}

interface Contexto {
  negocio: CajaTerminalContexto["negocio"]
  terminal: CajaTerminalContexto["terminal"]
  responsable: CajaTerminalContexto["responsable"] | null
  empleados: Array<{ id: string; nombre: string }>
}

type Estado = { tipo: "cargando" } | { tipo: "recargando" } | { tipo: "no_disponible"; mensaje: string } | { tipo: "listo"; ctx: Contexto }

const CONTEXTO_TEXTO: Record<string, string> = {
  cierre_turno: "Cerrar tu turno",
  egreso: "Registrar una salida de dinero",
  retiro_personal: "Registrar un retiro personal",
  devolucion_cambio: "Registrar una devolución, cambio o reintegro",
  anticipo_efectivo: "Entregar un anticipo en efectivo",
  pago_proveedor: "Pagar a un proveedor",
}

export const scopeIntentosTerminal = (terminalId: string, empleadoId: string) => `terminal:${terminalId}:${empleadoId}`

/** Recarga del documento: corta toda operación asincrónica de la identidad anterior. */
const recargarDocumento = () => window.location.reload()

type PedidoConfirmacion = { contexto: string; resolver: (ok: boolean) => void }

export function CajaTerminalProvider({ children, recargarPagina = recargarDocumento }: { children: ReactNode; recargarPagina?: () => void }) {
  const router = useRouter()
  const [estado, setEstado] = useState<Estado>({ tipo: "cargando" })
  const [cambiando, setCambiando] = useState(false)
  const [errorSalida, setErrorSalida] = useState<string | null>(null)
  const [confirmacion, setConfirmacion] = useState<PedidoConfirmacion | null>(null)
  // Identidad de la página: se fija con la PRIMERA lectura del contexto y no cambia sin recargar.
  // undefined = todavía no leída; null = nadie identificado al cargar.
  const [identidadPagina, setIdentidadPagina] = useState<string | null | undefined>(undefined)
  const identidadRef = useRef<string | null | undefined>(undefined)
  const recargandoRef = useRef(false)

  const recargar = useCallback(() => {
    if (recargandoRef.current) return
    recargandoRef.current = true
    setEstado({ tipo: "recargando" })
    recargarPagina()
  }, [recargarPagina])

  const cargar = useCallback(async () => {
    try {
      const res = await fetch("/api/operaciones/caja/contexto", { cache: "no-store" })
      if (res.status === 401) {
        router.replace("/operaciones/activar")
        return
      }
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) {
        setEstado({ tipo: "no_disponible", mensaje: data?.error || "La Caja no está habilitada en esta terminal." })
        return
      }
      const actual: string | null = data.responsable?.identificacionId ?? null
      if (identidadRef.current === undefined) {
        identidadRef.current = actual
        setIdentidadPagina(actual)
      } else if (identidadRef.current !== actual) {
        // Otra identidad en el servidor (otra pestaña, revocación, cierre de turno…): recargar, nunca adoptarla.
        recargar()
        return
      }
      setEstado({ tipo: "listo", ctx: { negocio: data.negocio, terminal: data.terminal, responsable: data.responsable, empleados: data.empleados } })
    } catch {
      setEstado((prev) => (prev.tipo === "listo" ? prev : { tipo: "no_disponible", mensaje: "Sin conexión. Reintentá en unos segundos." }))
    }
  }, [router, recargar])

  useEffect(() => {
    let vigente = true
    void Promise.resolve().then(() => {
      if (vigente) void cargar()
    })
    return () => {
      vigente = false
    }
  }, [cargar])

  // Confirmaciones con PIN: en cola, una a la vez; el mismo contexto en curso se comparte.
  const colaRef = useRef<Promise<unknown>>(Promise.resolve())
  const enCursoRef = useRef(new Map<string, Promise<boolean>>())
  const confirmar = useCallback((contexto: string) => {
    const existente = enCursoRef.current.get(contexto)
    if (existente) return existente
    const pedido = colaRef.current.then(() => new Promise<boolean>((resolver) => setConfirmacion({ contexto, resolver })))
    enCursoRef.current.set(contexto, pedido)
    colaRef.current = pedido.catch(() => false)
    void pedido.finally(() => enCursoRef.current.delete(contexto))
    return pedido
  }, [])

  const slug = estado.tipo === "listo" ? estado.ctx.negocio.slug : null

  // Layout effect: corre ANTES de los efectos de las pantallas hijas (donde arrancan sus pedidos), así ninguna
  // petición de Caja sale sin el contexto de terminal. La identidad viaja por VALOR (fija para esta página).
  useLayoutEffect(() => {
    if (!slug || identidadPagina === undefined) return
    const transporte = instalarFetchCajaTerminal({ slug, identificacionId: identidadPagina, confirmar, alCerrado: recargar })
    if (!transporte) {
      // Ya hubo una Caja de terminal en este documento (navegación interna): empezar limpio.
      recargar()
      return
    }
    return () => transporte.cerrar()
  }, [slug, identidadPagina, confirmar, recargar])

  const salir = useCallback(async () => {
    setErrorSalida(null)
    try {
      const res = await fetch("/api/operaciones/caja/identificacion", { method: "DELETE", cache: "no-store" })
      if (!res.ok) throw new Error("salir")
      recargar()
    } catch {
      // Sin conexión: el servidor sigue con el mismo responsable; no se finge una salida.
      setErrorSalida("No se pudo salir: sin conexión. El responsable sigue identificado; reintentá.")
    }
  }, [recargar])

  const ctx = estado.tipo === "listo" ? estado.ctx : null
  const valor = useMemo<CajaTerminalContexto | null>(() => {
    if (!ctx?.responsable || !identidadPagina || ctx.responsable.identificacionId !== identidadPagina) return null
    return {
      negocio: ctx.negocio,
      terminal: ctx.terminal,
      responsable: ctx.responsable,
      attemptScope: scopeIntentosTerminal(ctx.terminal.id, ctx.responsable.empleadoId),
      recargar: () => void cargar(),
    }
  }, [ctx, identidadPagina, cargar])

  if (estado.tipo === "cargando" || estado.tipo === "recargando") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background" data-testid="terminal-caja-cargando">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
      </main>
    )
  }
  if (estado.tipo === "no_disponible") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="max-w-sm space-y-3 rounded-2xl border border-border bg-card p-6 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="text-sm font-semibold">{estado.mensaje}</p>
          <Button variant="outline" className="rounded-xl" onClick={() => void cargar()}>Reintentar</Button>
          <Button variant="ghost" className="w-full rounded-xl" onClick={() => router.push("/operaciones/terminal")}>Volver a la terminal</Button>
        </div>
      </main>
    )
  }

  const c = estado.ctx
  const mostrarIdentificacion = !valor || cambiando

  return (
    <>
      {mostrarIdentificacion ? (
        <IdentificarResponsable
          ctx={c}
          puedeCancelar={Boolean(valor)}
          onCancelar={() => setCambiando(false)}
          // Nueva identidad ⇒ documento nuevo: las pantallas del responsable anterior no siguen vivas.
          onIdentificado={recargar}
        />
      ) : (
        valor && (
          <Ctx.Provider value={valor}>
            <EncabezadoTerminal ctx={valor} onCambiar={() => setCambiando(true)} onSalir={() => void salir()} errorSalida={errorSalida} />
            {/* Caché de datos PROPIA de esta identidad (además, cada identidad nueva es un documento nuevo). */}
            <QueryProvider key={valor.responsable.identificacionId}>{children}</QueryProvider>
          </Ctx.Provider>
        )
      )}
      <ConfirmacionPin
        abierta={confirmacion}
        identificacionId={identidadPagina ?? null}
        nombre={valor?.responsable.nombre ?? ""}
        onFin={(ok) => {
          confirmacion?.resolver(ok)
          setConfirmacion(null)
          if (!ok) void cargar()
        }}
      />
    </>
  )
}

function EncabezadoTerminal({ ctx, onCambiar, onSalir, errorSalida }: { ctx: CajaTerminalContexto; onCambiar: () => void; onSalir: () => void; errorSalida: string | null }) {
  const advertirPendientes = (accion: () => void) => {
    const pendiente = readPendingAttempt(ctx.attemptScope) || readPendingRetiro(ctx.attemptScope)
    const texto = pendiente
      ? `${ctx.responsable.nombre} tiene una operación sin confirmar. Queda guardada SÓLO para ${ctx.responsable.nombre} en esta computadora: la va a ver cuando vuelva a identificarse. Si tiene un turno abierto, sigue siendo suyo (no se cierra ni se transfiere). ¿Continuar?`
      : `Si ${ctx.responsable.nombre} tiene un turno abierto, sigue siendo suyo: no se cierra ni se transfiere. ¿Continuar?`
    if (window.confirm(texto)) accion()
  }
  return (
    <header className="sticky top-0 z-30 border-b border-border/60 bg-background/95 backdrop-blur" data-testid="terminal-caja-encabezado">
      <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 sm:px-4">
        <p className="flex min-w-0 items-center gap-1.5 text-sm font-bold">
          <Store className="h-4 w-4 shrink-0" /> <span className="truncate">{ctx.negocio.nombre}</span>
        </p>
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Monitor className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{ctx.terminal.nombre}</span>
        </p>
        <p className="flex min-w-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100" data-testid="terminal-caja-responsable">
          <UserRound className="h-3.5 w-3.5 shrink-0" /> Atiende: <span className="truncate">{ctx.responsable.nombre}</span>
        </p>
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" className="h-9 gap-1.5 rounded-xl" onClick={() => advertirPendientes(onCambiar)}>
            <Users className="h-4 w-4" /> Cambiar responsable
          </Button>
          <Button size="sm" variant="ghost" className="h-9 gap-1.5 rounded-xl" onClick={() => advertirPendientes(onSalir)}>
            <LogOut className="h-4 w-4" /> Salir
          </Button>
        </div>
      </div>
      {errorSalida && (
        <p role="alert" className="mx-auto w-full max-w-[1600px] px-3 pb-2 text-xs text-red-600 dark:text-red-400 sm:px-4">{errorSalida}</p>
      )}
    </header>
  )
}

function CampoPin({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <Input
      type="password"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      maxLength={6}
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      placeholder="PIN de 6 dígitos"
      className="h-12 rounded-xl text-center font-mono text-2xl tracking-[0.4em]"
      aria-label="PIN personal de Caja"
      data-testid="campo-pin"
    />
  )
}

function IdentificarResponsable({ ctx, puedeCancelar, onCancelar, onIdentificado }: { ctx: Contexto; puedeCancelar: boolean; onCancelar: () => void; onIdentificado: () => void }) {
  const [elegido, setElegido] = useState<{ id: string; nombre: string } | null>(null)
  const [pin, setPin] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const enviar = async () => {
    if (!elegido || pin.length !== 6) return
    setEnviando(true)
    setError(null)
    try {
      const res = await fetch("/api/operaciones/caja/identificacion", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ empleadoId: elegido.id, pin }),
      })
      const data = await res.json().catch(() => ({}))
      setPin("")
      if (!res.ok || !data.ok) {
        setError(data.error || "No se pudo identificar.")
        return
      }
      onIdentificado()
    } catch {
      setError("Sin conexión. Reintentá.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-lg space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm" data-testid="terminal-caja-identificar">
        <div>
          <p className="text-xs text-muted-foreground">{ctx.negocio.nombre} · {ctx.terminal.nombre}</p>
          <h1 className="text-lg font-bold">{elegido ? `Hola, ${elegido.nombre}` : "¿Quién atiende la Caja?"}</h1>
          <p className="text-sm text-muted-foreground">
            {elegido ? "Escribí tu PIN personal de Caja." : "Elegí tu nombre. Después te vamos a pedir tu PIN personal."}
          </p>
        </div>
        {!elegido ? (
          ctx.empleados.length === 0 ? (
            <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
              Todavía nadie del área Caja tiene su PIN. Cada empleado lo obtiene desde «Mi cuenta» en DeliGO Operaciones.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {ctx.empleados.map((e) => (
                <Button key={e.id} variant="outline" className="h-12 justify-start rounded-xl text-sm" onClick={() => { setElegido(e); setError(null) }}>
                  <UserRound className="mr-2 h-4 w-4" /> {e.nombre}
                </Button>
              ))}
            </div>
          )
        ) : (
          <form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); void enviar() }}>
            <CampoPin value={pin} onChange={setPin} autoFocus />
            {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="h-11 rounded-xl" onClick={() => { setElegido(null); setPin(""); setError(null) }}>Elegir otro nombre</Button>
              <Button type="submit" className="h-11 flex-1 rounded-xl" disabled={pin.length !== 6 || enviando}>
                {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Ingresar a la Caja"}
              </Button>
            </div>
          </form>
        )}
        {puedeCancelar && (
          <Button variant="ghost" className="w-full rounded-xl text-muted-foreground" onClick={onCancelar}>Cancelar (sigue el responsable actual)</Button>
        )}
      </div>
    </main>
  )
}

function ConfirmacionPin({ abierta, identificacionId, nombre, onFin }: { abierta: { contexto: string } | null; identificacionId: string | null; nombre: string; onFin: (ok: boolean) => void }) {
  const [pin, setPin] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (abierta) {
      setPin("")
      setError(null)
    }
  }, [abierta])

  const confirmar = async () => {
    if (!abierta || !identificacionId || pin.length !== 6) return
    setEnviando(true)
    setError(null)
    try {
      const res = await fetch("/api/operaciones/caja/identificacion/confirmacion", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identificacionId, contexto: abierta.contexto, pin }),
      })
      const data = await res.json().catch(() => ({}))
      setPin("")
      if (!res.ok || !data.ok) {
        if (res.status === 401) onFin(false)
        else setError(data.error || "No se pudo confirmar.")
        return
      }
      onFin(true)
    } catch {
      setError("Sin conexión. Reintentá.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Dialog open={Boolean(abierta)} onOpenChange={(open) => { if (!open) onFin(false) }}>
      <DialogContent className="rounded-2xl sm:max-w-sm" data-testid="terminal-caja-confirmacion">
        <DialogHeader>
          <DialogTitle>Confirmá con tu PIN</DialogTitle>
          <DialogDescription>
            {abierta ? CONTEXTO_TEXTO[abierta.contexto] ?? "Operación sensible" : ""} — {nombre}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); void confirmar() }}>
          <CampoPin value={pin} onChange={setPin} autoFocus />
          {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="h-11 rounded-xl" onClick={() => onFin(false)}>Cancelar</Button>
            <Button type="submit" className="h-11 flex-1 rounded-xl" disabled={pin.length !== 6 || enviando}>
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirmar"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
