"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link2, Loader2, ShieldCheck, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuth } from "@/hooks/use-auth"
import { useCuentaRetenida, useIdClienteCuenta } from "@/hooks/use-pedidos-cuenta"
import { useGeneracionInvitado } from "@/hooks/use-pedidos-invitado"
import {
  aplicarVinculacionEnCache, borrarVinculacionPendiente, confirmarIdentidadConContrasena, consultarCuentaAbierta,
  guardarVinculacionPendiente, RUTA_CREAR_CONTRASENA, RUTA_INICIAR_SESION_VINCULACION, vincularPedidoACuenta,
} from "@/lib/vinculacion-invitado-cliente"

// T7-F19-C6 etapa 7 (diseño C6 §3.4, §3.5 y §10): «Vincular a mi cuenta» en el detalle de un pedido invitado.
// - Sólo con una cuenta cliente abierta (P7). Sin cuenta, o con la cuenta retenida, no aparece nada.
// - La vinculación sale ÚNICAMENTE del botón «Vincular pedido» del diálogo. Ni al volver de iniciar sesión, ni al
//   confirmar la contraseña, ni al montar: en todos esos casos se muestra el diálogo y hay que confirmar otra vez.
// - El diálogo muestra la cuenta que reconoce el servidor, y cada solicitud la nombra: si la sesión cambió en otra pestaña
//   el servidor rechaza (H-C6-13). Entonces se borran la contraseña y la identidad confirmada, se muestra la cuenta nueva
//   y hay que confirmar otra vez. Nada se reintenta solo.
// - Cuenta sólo Google (G1-B): crear una contraseña, iniciar sesión con ella y volver. La reautenticación con Google
//   (G1-A) está apagada y no se ofrece.
// - Un envío a la vez. Reintentar es seguro: el servidor responde lo mismo si el pedido ya es de esta cuenta.

type Paso = "confirmar" | "identidad" | "sin_contrasena" | "sin_sesion"
const PEDIDO_NO_DISPONIBLE = "Este pedido ya no está disponible"
const SIN_COMPROBAR = "No pudimos comprobar tu cuenta. Revisá la conexión e intentá de nuevo."
const CUENTA_CAMBIO = "La cuenta abierta en este navegador cambió. Revisá a qué cuenta va el pedido y confirmá otra vez."

export function VincularPedidoInvitado({ pedidoId, enCurso: pedidoEnCurso, abrirAlMontar = false, alVincular, alPerderAcceso }: {
  pedidoId: string
  /** El pedido todavía no terminó: la cuenta no se podrá borrar hasta que termine. */
  enCurso: boolean
  /** Vuelve de iniciar sesión: reabre el diálogo, nunca vincula. */
  abrirAlMontar?: boolean
  /** `listo` termina cuando el resumen invitado quedó al día. */
  alVincular: (listo: Promise<void>) => void
  alPerderAcceso: () => void
}) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  const idCliente = useIdClienteCuenta()
  const retenida = useCuentaRetenida()
  const { syncSession } = useAuth({ autoSync: false })
  const [paso, setPaso] = useState<Paso | null>(null)
  const [cuenta, setCuenta] = useState<{ id: string; etiqueta: string } | null>(null)
  const [identidadConfirmada, setIdentidadConfirmada] = useState(false)
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const enviando = useRef(false)
  const montado = useRef(true)
  useEffect(() => {
    montado.current = true
    return () => { montado.current = false }
  }, [])

  const irA = (siguiente: Paso) => {
    setPassword("")
    setError(null)
    // Pasos de los que se sale de la página: al volver se reabre este diálogo.
    if (siguiente !== "confirmar") guardarVinculacionPendiente(pedidoId)
    setPaso(siguiente)
  }
  const cerrar = () => {
    borrarVinculacionPendiente()
    setPassword("")
    setError(null)
    setIdentidadConfirmada(false)
    setPaso(null)
  }

  const comprobarCuenta = useCallback(async () => {
    const abierta = await consultarCuentaAbierta()
    if (!montado.current) return abierta
    if (abierta.tipo === "cuenta") {
      setCuenta({ id: abierta.id, etiqueta: abierta.etiqueta })
      // La pestaña mostraba otra cuenta: se actualiza con la autoridad existente de sesión.
      if (idCliente !== abierta.id) void syncSession("cliente", { actorEsperado: idCliente ? `cliente:${idCliente}` : null })
    }
    return abierta
  }, [idCliente, syncSession])

  /** Empieza la confirmación de cero, con la cuenta que reconoce el servidor. Nunca envía nada. */
  const abrir = async (aviso: string | null = null) => {
    setCuenta(null)
    setPassword("")
    setIdentidadConfirmada(false)
    setError(null)
    setPaso("confirmar")
    const abierta = await comprobarCuenta()
    if (!montado.current) return
    if (abierta.tipo === "sin_sesion") irA("sin_sesion")
    else setError(abierta.tipo === "error" ? SIN_COMPROBAR : aviso)
  }

  const abiertoAlMontar = useRef(false)
  useEffect(() => {
    if (!abrirAlMontar || abiertoAlMontar.current) return
    abiertoAlMontar.current = true
    void abrir()
    // Una sola vez, al montar con el regreso de iniciar sesión.
  }, [abrirAlMontar])

  const conEnvioUnico = async (accion: () => Promise<void>) => {
    if (enviando.current) return
    enviando.current = true
    setOcupado(true)
    try {
      await accion()
    } finally {
      enviando.current = false
      setOcupado(false)
    }
  }

  const vincular = () => conEnvioUnico(async () => {
    if (!cuenta) return
    setError(null)
    const confirmada = cuenta.id
    const abierta = await comprobarCuenta()
    if (!montado.current) return
    if (abierta.tipo === "sin_sesion") return irA("sin_sesion")
    if (abierta.tipo === "error") return setError(SIN_COMPROBAR)
    if (abierta.id !== confirmada) {
      setIdentidadConfirmada(false)
      return setError(CUENTA_CAMBIO)
    }
    // Entre esa consulta y este envío la cuenta todavía puede cambiar: el servidor exige la confirmada (H-C6-13).
    const r = await vincularPedidoACuenta(pedidoId, confirmada)
    if (r.tipo === "vinculado") {
      borrarVinculacionPendiente()
      const listo = aplicarVinculacionEnCache(queryClient, generacion, pedidoId)
      toast.success("Pedido vinculado a tu cuenta")
      if (!montado.current) return
      cerrar()
      return alVincular(listo)
    }
    if (!montado.current) return
    if (r.tipo === "cuenta_cambiada") return abrir(CUENTA_CAMBIO)
    if (r.tipo === "reautenticar") return irA("identidad")
    if (r.tipo === "sin_sesion") return irA("sin_sesion")
    if (r.tipo === "no_disponible") {
      cerrar()
      toast.error(PEDIDO_NO_DISPONIBLE)
      return alPerderAcceso()
    }
    setError(r.mensaje)
  })

  const confirmarIdentidad = (e: FormEvent) => {
    e.preventDefault()
    if (!password || !cuenta) return
    void conEnvioUnico(async () => {
      setError(null)
      const r = await confirmarIdentidadConContrasena(password, cuenta.id)
      if (!montado.current) return
      setPassword("")
      if (r.tipo === "cuenta_cambiada") return abrir(CUENTA_CAMBIO)
      if (r.tipo === "ok") {
        // Vuelve al diálogo de vinculación: nunca vincula por sí sola.
        setIdentidadConfirmada(true)
        return setPaso("confirmar")
      }
      if (r.tipo === "error") return setError(r.mensaje)
      irA(r.tipo)
    })
  }

  if (!idCliente || retenida) return null
  return (
    <section className="rounded-xl border border-border p-3 space-y-2" aria-label="Vincular a mi cuenta">
      <p className="text-sm font-semibold flex items-center gap-1.5">
        <Link2 className="h-4 w-4 text-primary" aria-hidden="true" /> Tenelo en tu cuenta
      </p>
      <p className="text-xs text-muted-foreground">Este pedido lo hiciste como invitado. Podés pasarlo a la cuenta que tenés abierta.</p>
      <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => void abrir()}>
        Vincular a mi cuenta
      </Button>

      <AlertDialog open={paso !== null} onOpenChange={(abierto) => { if (!abierto && !enviando.current) cerrar() }}>
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto" data-paso-vinculacion={paso ?? undefined}>
          {paso === "confirmar" && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>¿Vincular este pedido a tu cuenta?</AlertDialogTitle>
                <AlertDialogDescription>
                  {cuenta ? <>El pedido pasa a la cuenta <strong className="text-foreground inline-block max-w-full break-words">{cuenta.etiqueta}</strong>.</> : "Comprobando tu cuenta…"}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {identidadConfirmada && (
                <p className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-400" role="status">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" /> Identidad confirmada. Falta que confirmes la vinculación.
                </p>
              )}
              <ul className="list-disc pl-5 space-y-1.5 text-sm text-muted-foreground">
                <li>Deja de verse como invitado en este y en cualquier otro dispositivo.</li>
                <li>Si guardaste una clave de recuperación, deja de funcionar.</li>
                <li>No cambian el estado, los importes ni la tarifa.</li>
                <li>Los mensajes que ya mandaste quedan marcados como enviados como invitado.</li>
                <li>
                  Lo que cargaste como invitado (nombre, dirección, notas y mensajes) sigue sujeto a la política de conservación de datos de
                  invitados: un tiempo después de que el pedido termine se puede retirar, y tampoco lo verías desde tu cuenta. El pedido y sus importes quedan.
                </li>
                {pedidoEnCurso && <li>Mientras el pedido siga en curso no vas a poder borrar tu cuenta.</li>}
              </ul>
              <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 p-2.5 text-sm font-semibold text-amber-900 dark:text-amber-200">
                <TriangleAlert className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" /> Es irreversible: no se puede deshacer ni pasar a otra cuenta.
              </p>
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={ocupado}>Cancelar</AlertDialogCancel>
                {cuenta || !error ? (
                  <Button type="button" onClick={() => void vincular()} disabled={ocupado || !cuenta}>
                    {ocupado && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
                    {ocupado ? "Vinculando…" : "Vincular pedido"}
                  </Button>
                ) : (
                  <Button type="button" onClick={() => void abrir()}>Reintentar</Button>
                )}
              </AlertDialogFooter>
            </>
          )}

          {paso === "identidad" && (
            <form onSubmit={confirmarIdentidad} className="space-y-4">
              <AlertDialogHeader>
                <AlertDialogTitle>Confirmá que sos vos</AlertDialogTitle>
                <AlertDialogDescription>
                  Como vincular es irreversible, ingresá la contraseña de {cuenta?.etiqueta}. Después vas a tener que confirmar la vinculación.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="vinculacion-password">Contraseña</Label>
                <Input
                  id="vinculacion-password" type="password" autoComplete="current-password" autoFocus
                  value={password} onChange={(e) => setPassword(e.target.value)} readOnly={ocupado}
                  aria-invalid={error ? true : undefined} aria-describedby={error ? "vinculacion-error" : undefined}
                />
                {error && <p id="vinculacion-error" className="text-sm text-destructive" role="alert">{error}</p>}
              </div>
              <div className="flex flex-col items-start text-xs font-medium">
                <a href={RUTA_CREAR_CONTRASENA} className="py-1.5 text-primary hover:underline">¿Olvidaste tu contraseña?</a>
                <button type="button" className="py-1.5 text-primary hover:underline" disabled={ocupado} onClick={() => irA("sin_contrasena")}>
                  Entro con Google y no tengo contraseña
                </button>
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel type="button" disabled={ocupado}>Cancelar</AlertDialogCancel>
                <Button type="submit" disabled={ocupado || !password}>
                  {ocupado && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
                  {ocupado ? "Confirmando…" : "Continuar"}
                </Button>
              </AlertDialogFooter>
            </form>
          )}

          {paso === "sin_contrasena" && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Primero creá una contraseña</AlertDialogTitle>
                <AlertDialogDescription>
                  Para vincular necesitamos confirmar que sos vos con una contraseña. Vas a poder seguir entrando con Google.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <ol className="list-decimal pl-5 space-y-1.5 text-sm text-muted-foreground">
                <li>Pedí el correo para crear la contraseña y elegila. Por seguridad se cierran las sesiones abiertas de tu cuenta.</li>
                <li>En este mismo navegador, iniciá sesión con tu correo y la contraseña nueva (no con Google).</li>
                <li>Volvé a este pedido en «Mis pedidos», pestaña Invitado, y confirmá la vinculación.</li>
              </ol>
              <p className="text-xs text-muted-foreground">Mientras tanto el pedido sigue acá, como invitado.</p>
              <AlertDialogFooter>
                <AlertDialogCancel>Ahora no</AlertDialogCancel>
                <Button asChild><a href={RUTA_CREAR_CONTRASENA}>Crear contraseña</a></Button>
              </AlertDialogFooter>
            </>
          )}

          {paso === "sin_sesion" && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Iniciá sesión de nuevo</AlertDialogTitle>
                <AlertDialogDescription>
                  La sesión de tu cuenta se cerró. El pedido no se vinculó: iniciá sesión con tu correo y contraseña y volvemos a este paso para que lo confirmes.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Ahora no</AlertDialogCancel>
                <Button asChild><a href={RUTA_INICIAR_SESION_VINCULACION}>Iniciar sesión</a></Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
