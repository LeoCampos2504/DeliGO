"use client"

import { useEffect, useState } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { ArrowLeft, LogIn } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useResumenInvitado, useSenalPedidosInvitado } from "@/hooks/use-pedidos-invitado"
import { useCuentaRetenida, useIdClienteCuenta } from "@/hooks/use-pedidos-cuenta"
import { usePestanaMisPedidos, useSeccionMisPedidosVisible, type PestanaMisPedidos } from "@/store/capas-invitado-store"
import { cn } from "@/lib/utils"
import { DetallePedidoInvitadoVista } from "./detalle-pedido-invitado"
import { ListaPedidosInvitado } from "./lista-pedidos-invitado"
import { RecuperarPedidoInvitado } from "./recuperar-pedido"
import { borrarVinculacionPendiente, leerVinculacionPendiente } from "@/lib/vinculacion-invitado-cliente"

// T7-F19-C2 (D-C2-2, D-C2-7): sección unificada «Mis pedidos». Dos pestañas con familias de
// autorización separadas:
// - Cuenta: `ClientOrdersPanel` sin cambios (consultas `["cliente-pedidos", …]`, acciones, tracking).
// - Invitado: consultas `["invitado", …]`; sin mapa ni acciones.
// No comparten consultas, claves de caché, selección ni permisos. Ninguna vincula pedidos por sí sola: desde C6 el
// detalle invitado ofrece «Vincular a mi cuenta» y, si el usuario lo confirma, el pedido pasa a la pestaña Cuenta.
// Con cuenta y sin pedidos invitados se ve exactamente el panel de la cuenta, como antes.
// T7-F19-C2 (correcciones): `ClientOrdersPanel` se monta con la identidad de la cuenta como `key`: un
// cambio de actor (A → B, logout o sincronización tras una identidad no confirmada) lo remonta, así que
// se cierran la selección, el detalle, el mapa de seguimiento y los diálogos de la cuenta anterior.
// T7-F19-C2 (ajustes finales): con la cuenta retenida (el servidor rechazó su acceso) no se monta: se
// cierran en ese instante su detalle, mapa y diálogos, sin esperar a la sincronización de sesión.

const ClientOrdersPanel = dynamic(
  () => import("@/components/client/client-orders-panel").then((mod) => mod.ClientOrdersPanel),
  { ssr: false, loading: () => <Skeleton className="h-40 m-4 rounded-2xl" /> },
)

export { usePestanaMisPedidos, type PestanaMisPedidos }

// T7-F19-C3-C: `?chatInvitado=<id>` (enlace de compartir comprobante) abre ese pedido con la hoja del chat. Se lee
// una sola vez al montar y se quita de la URL, para que volver o recargar no la reabra. Un id ajeno o inválido sólo
// produce el «ya no está disponible» uniforme del detalle.
const ID_PEDIDO_ENLACE = /^[A-Za-z0-9_-]{1,64}$/

function chatInvitadoPedido(): string | null {
  if (typeof window === "undefined") return null
  const id = new URLSearchParams(window.location.search).get("chatInvitado")
  return id && ID_PEDIDO_ENLACE.test(id) ? id : null
}

/**
 * T7-F19-C6: el pedido recién vinculado se abre en la pestaña Cuenta con la ruta de la cuenta. La URL se fija primero
 * (`ClientOrdersPanel` la lee al montar) y la pestaña cambia con el resumen invitado al día: si no quedan pedidos
 * invitados, la sección ya mostró el panel de la cuenta con ese mismo enlace.
 */
function pasarPedidoACuenta(pedidoId: string, listo: Promise<void>) {
  const params = new URLSearchParams({ pestana: "cuenta", pedidoId, focusPedido: "1" })
  window.history.replaceState(window.history.state, "", `${window.location.pathname}?${params.toString()}`)
  void listo.then(() => usePestanaMisPedidos.getState().solicitar("cuenta"))
}

function MisPedidosInvitado({ conCuenta }: { conCuenta: boolean }) {
  // `chatPendiente`: el pedido del enlace cuyo chat todavía debe abrirse; al volver a la lista se descarta.
  const [chatPendiente, setChatPendiente] = useState(chatInvitadoPedido)
  // T7-F19-C6: vuelve de iniciar sesión para vincular. Reabre ese pedido con el diálogo; hay que confirmar otra vez.
  // Sin cuenta abierta todavía no se consume. Se lee una sola vez.
  const [porVincular, setPorVincular] = useState(() => (conCuenta && !chatPendiente ? leerVinculacionPendiente() : null))
  useEffect(() => { if (porVincular) borrarVinculacionPendiente() }, [porVincular])
  const [abierto, setAbierto] = useState<string | null>(chatPendiente ?? porVincular)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (!params.has("chatInvitado")) return
    params.delete("chatInvitado")
    const resto = params.toString()
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${resto ? `?${resto}` : ""}${window.location.hash}`)
  }, [])
  return (
    <div className="flex-1 flex flex-col">
      <header className="bg-gradient-to-br from-primary via-primary/90 to-primary/70 px-4 pt-[calc(env(safe-area-inset-top,0px)+3.5rem)] pb-6 text-primary-foreground">
        <h1 className="text-xl font-extrabold">Pedidos como invitado</h1>
        <p className="text-xs opacity-80 mt-1">Hechos sin cuenta en este navegador</p>
      </header>
      <main className="flex-1 max-w-lg w-full mx-auto px-4 py-4 pb-28">
        {abierto ? (
          <div className="space-y-3">
            <Button variant="ghost" size="sm" className="-ml-2" onClick={() => { setAbierto(null); setChatPendiente(null); setPorVincular(null) }}>
              <ArrowLeft className="h-4 w-4 mr-1" /> Volver
            </Button>
            <DetallePedidoInvitadoVista
              id={abierto} abrirHojaChat={abierto === chatPendiente} abrirVinculacion={abierto === porVincular}
              alPasarACuenta={pasarPedidoACuenta}
            />
          </div>
        ) : (
          <div className="space-y-4">
            {/* T7-F19-C5: recuperación con clave de un pedido hecho en otro dispositivo. */}
            <RecuperarPedidoInvitado alRecuperar={setAbierto} />
            <ListaPedidosInvitado onAbrir={setAbierto} />
          </div>
        )}
      </main>
    </div>
  )
}

function VerificandoCuenta() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-2 px-6 pt-[calc(env(safe-area-inset-top,0px)+4rem)] text-center" role="status">
      <Skeleton className="h-10 w-10 rounded-full" />
      <p className="text-sm font-semibold">Verificando tu sesión…</p>
    </div>
  )
}

function CuentaSinSesion() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 px-6 pt-[calc(env(safe-area-inset-top,0px)+4rem)] text-center">
      <p className="text-sm font-semibold">Iniciá sesión para ver los pedidos de tu cuenta</p>
      <Button asChild variant="outline">
        <Link href="/cliente"><LogIn className="h-4 w-4 mr-1.5" /> Iniciar sesión</Link>
      </Button>
    </div>
  )
}

export function SeccionMisPedidos({ conCuenta }: { conCuenta: boolean }) {
  useSeccionMisPedidosVisible("seccion-mis-pedidos", true)
  useSenalPedidosInvitado()
  const resumen = useResumenInvitado()
  const idCliente = useIdClienteCuenta()
  const claveCuenta = idCliente ?? "sin-cuenta"
  const retenida = useCuentaRetenida()
  // Una pestaña pedida (parámetro `pestana` o enlace de pedido de /cliente/mis-pedidos, o «Ver» del aviso
  // con la sección visible) gana sobre la elegida y se consume.
  const [elegida, setElegida] = useState<PestanaMisPedidos | null>(() => usePestanaMisPedidos.getState().solicitada)
  useEffect(() => {
    const desuscribir = usePestanaMisPedidos.subscribe((estado) => {
      if (!estado.solicitada) return
      setElegida(estado.solicitada)
      estado.solicitar(null)
    })
    usePestanaMisPedidos.getState().solicitar(null)
    return desuscribir
  }, [])
  const conInvitado = !conCuenta || !!resumen.data?.hayPedidos
  const pestana: PestanaMisPedidos = !conCuenta ? (elegida ?? "invitado") : conInvitado ? (elegida ?? "cuenta") : "cuenta"

  if (conCuenta && !conInvitado) return retenida ? <VerificandoCuenta /> : <ClientOrdersPanel key={claveCuenta} />

  const opciones: Array<{ id: PestanaMisPedidos; etiqueta: string }> = [
    { id: "cuenta", etiqueta: "Cuenta" },
    { id: "invitado", etiqueta: "Invitado" },
  ]
  return (
    <div className="relative flex-1 flex flex-col">
      <div
        role="tablist"
        aria-label="Origen de los pedidos"
        className="absolute z-30 left-1/2 -translate-x-1/2 top-[calc(env(safe-area-inset-top,0px)+0.5rem)] flex rounded-full bg-background/90 backdrop-blur p-1 shadow-md border border-border"
      >
        {opciones.map((opcion) => (
          <button
            key={opcion.id}
            type="button"
            role="tab"
            id={`pestana-pedidos-${opcion.id}`}
            aria-selected={pestana === opcion.id}
            aria-controls={`panel-pedidos-${opcion.id}`}
            onClick={() => setElegida(opcion.id)}
            className={cn(
              "px-4 py-1.5 rounded-full text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              pestana === opcion.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opcion.etiqueta}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-pedidos-${pestana}`} aria-labelledby={`pestana-pedidos-${pestana}`} className="flex-1 flex flex-col">
        {pestana === "invitado" ? <MisPedidosInvitado conCuenta={conCuenta} /> : !conCuenta ? <CuentaSinSesion /> : retenida ? <VerificandoCuenta /> : <ClientOrdersPanel key={claveCuenta} />}
      </div>
    </div>
  )
}
