"use client"

import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Bike, CheckCircle2, Clock, Loader2, MapPin, RefreshCw, ShoppingBag, XCircle } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { LineaTiempoPedido } from "@/components/pedidos/linea-tiempo-pedido"
import { itemsDesdeInvitado, ListaItemsPedido } from "@/components/pedidos/lista-items-pedido"
import { useDetalleInvitado, useGeneracionInvitado } from "@/hooks/use-pedidos-invitado"
import { useDocumentoVisibleInvitado } from "@/hooks/use-documento-visible-invitado"
import { ChatPedidoInvitado } from "./chat-invitado"
import { ClaveRecuperacionPedido } from "./clave-recuperacion"
import { VincularPedidoInvitado } from "@/components/vinculacion/vincular-pedido-invitado"
import {
  accionPedidoInvitado, avisarCambioPedidosInvitado, claveInvitado, puedeCancelarInvitado, puedeConfirmarInvitado,
  type AccionPedidoInvitado, type DetalleInvitadoCliente, marcaRevisionInvitado, marcarRevisadoInvitado, MAXIMO_INTENTOS_REVISION,
  olvidarPedidoInvitado, useIdentidadInvitado, type DetalleNoDisponibleInvitado,
} from "@/lib/pedidos-invitado-cliente"
import { formatPrice, statusLabel, timeAgo } from "@/lib/utils"
import { EstadoPedidoIcono } from "@/components/shared/estado-pedido-icono"

// T7-F19-C2: detalle de un pedido invitado. Sin mapa ni posición del repartidor (D-C2-6).
// T7-F19-C3-B: «Cancelar pedido» y «Confirmar recepción» con las mismas condiciones visibles y textos
// que el panel de la cuenta (funcionan con compras invitadas OFF). Cuando el detalle se MOSTRÓ con un cambio sin revisar, informa el estado mostrado
// (`POST …/revisado`); el servidor sólo lo marca si sigue siendo el vigente.
//
// Sólo se informa con una consulta exitosa del pedido abierto obtenida tras montar, de la identidad
// vigente, con el detalle renderizado y la pestaña visible (`marcaRevisionInvitado`): nunca desde
// datos conservados tras un error ni desde una pestaña oculta. Al volver la visibilidad se reevalúa.
// Una marca por generación, ámbito, pedido y estado; como máximo dos intentos y sin temporizadores.
// T7-F19-C3-C: «Chat con el negocio» con los mensajes sin leer (también con compras invitadas OFF y en pedidos
// cerrados dentro de la ventana, para releer la conversación; la hoja indica si el chat quedó cerrado).
// T7-F19-C6 etapa 7: con una cuenta cliente abierta ofrece «Vincular a mi cuenta» (src/components/vinculacion). Después
// de vincular, el detalle invitado queda vacío y `alPasarACuenta` abre el pedido en la cuenta.

function AccionesPedidoInvitado({ data, alPerderAcceso }: { data: DetalleInvitadoCliente; alPerderAcceso: () => void }) {
  const queryClient = useQueryClient()
  const [enCurso, setEnCurso] = useState<AccionPedidoInvitado | null>(null)
  const canCancel = puedeCancelarInvitado(data)
  const canConfirm = puedeConfirmarInvitado(data)
  const confirmado = data.clienteConfirmaRecibido && data.estado !== "entregado" && data.estado !== "cancelado"
  if (!canCancel && !canConfirm && !confirmado) return null

  const ejecutar = async (accion: AccionPedidoInvitado) => {
    if (enCurso) return
    setEnCurso(accion)
    const resultado = await accionPedidoInvitado(data.id, accion)
    setEnCurso(null)
    if (resultado.ok) {
      toast.success(accion === "cancelar" ? "Pedido cancelado" : "¡Recepción confirmada! El local será notificado.")
      avisarCambioPedidosInvitado(queryClient)
      return
    }
    toast.error(resultado.mensaje)
    if (resultado.noDisponible) alPerderAcceso()
    else avisarCambioPedidosInvitado(queryClient)
  }

  return (
    <div className="flex flex-wrap gap-2">
      {canCancel && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="outline" size="sm" disabled={enCurso !== null}
              className="h-9 gap-1.5 text-xs flex-1 text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancelar pedido
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>¿Cancelar pedido?</AlertDialogTitle>
              <AlertDialogDescription>
                Si cancelás tu pedido de {data.negocioNombre}, el negocio será notificado.{" "}
                {data.estado === "confirmado"
                  ? "Como el negocio ya confirmó tu pedido, la cancelación puede no ser aceptada."
                  : "El pedido será cancelado inmediatamente."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>No, seguir</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => void ejecutar("cancelar")}
                disabled={enCurso !== null}
              >
                {enCurso === "cancelar" ? "Cancelando..." : "Sí, cancelar"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {canConfirm && (
        <Button size="sm" className="h-9 gap-1.5 text-xs flex-1" onClick={() => void ejecutar("confirmar")} disabled={enCurso !== null}>
          <CheckCircle2 className="h-3.5 w-3.5" />
          {enCurso === "confirmar" ? "Confirmando..." : "Confirmar recepción"}
        </Button>
      )}
      {confirmado && (
        <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 py-1.5 px-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/20">
          <CheckCircle2 className="h-3 w-3 shrink-0" />
          Recepción confirmada. Esperando confirmación del {data.metodoEntrega === "domicilio" ? "delivery" : "local"}.
        </div>
      )}
    </div>
  )
}


export function DetallePedidoInvitadoVista({ id, abrirHojaChat = false, abrirVinculacion = false, alPasarACuenta }: {
  id: string
  abrirHojaChat?: boolean
  /** Vuelve de iniciar sesión: reabre el diálogo de vinculación (nunca vincula). */
  abrirVinculacion?: boolean
  /** El pedido ya es de la cuenta. `listo` termina con el resumen invitado al día. */
  alPasarACuenta?: (id: string, listo: Promise<void>) => void
}) {
  const queryClient = useQueryClient()
  const generacion = useGeneracionInvitado()
  const identidad = useIdentidadInvitado()
  const consulta = useDetalleInvitado(id)
  const { data: respuesta, error, isPending, refetch, isFetching } = consulta
  const visible = useDocumentoVisibleInvitado()
  const [articulo, setArticulo] = useState<HTMLElement | null>(null)
  const intentos = useRef(new Map<string, number>())
  const [vinculado, setVinculado] = useState(false)
  const sinAcceso = !!respuesta?.noDisponible
  const data = respuesta && !respuesta.noDisponible ? respuesta : undefined

  const marca = marcaRevisionInvitado({
    id, generacion, identidad, estado: consulta.status, obtenidoTrasMontar: consulta.isFetchedAfterMount,
    datos: respuesta, visible, mostrado: !!articulo?.isConnected,
  })

  useEffect(() => {
    if (!marca || !data) return
    const previos = intentos.current.get(marca) ?? 0
    if (previos >= MAXIMO_INTENTOS_REVISION) return
    intentos.current.set(marca, previos + 1)
    const { id: pedidoId, estado } = data
    void marcarRevisadoInvitado(pedidoId, estado).then((resultado) => {
      if (resultado === "error") return // admite un reintento al próximo cambio o al volver la visibilidad
      intentos.current.set(marca, MAXIMO_INTENTOS_REVISION)
      if (resultado === "revisado") avisarCambioPedidosInvitado(queryClient)
      else if (resultado === "desactualizado") void refetch()
      else {
        // Sin acceso: los datos privados del detalle se reemplazan y el pedido sale de las listas.
        olvidarPedidoInvitado(queryClient, generacion, pedidoId)
        const noDisponible: DetalleNoDisponibleInvitado = { noDisponible: true, id: pedidoId }
        queryClient.setQueryData(claveInvitado(generacion, "detalle", pedidoId), noDisponible)
      }
    })
    // Depende sólo de `marca`: ya incluye generación, ámbito, pedido y estado de `data`.
  }, [marca])

  if (vinculado) {
    return (
      <div className="py-10 text-center space-y-2" role="status">
        <CheckCircle2 className="h-8 w-8 mx-auto text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        <p className="text-sm font-semibold">El pedido ya está en tu cuenta</p>
        <p className="text-xs text-muted-foreground">Lo encontrás en «Mis pedidos», pestaña Cuenta.</p>
      </div>
    )
  }
  if (sinAcceso || (!data && error)) {
    return (
      <div className="py-10 text-center space-y-3" role="status">
        <p className="text-sm font-semibold">{sinAcceso ? "Este pedido ya no está disponible" : "No pudimos cargar el pedido"}</p>
        {sinAcceso && (
          // T7-F19-C5: el 404 sigue siendo uniforme; el texto cubre el caso de un pedido abierto en otro dispositivo.
          <p className="text-xs text-muted-foreground">Si lo abriste en otro dispositivo con tu clave de recuperación, seguí desde allí.</p>
        )}
        {!sinAcceso && (
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className="h-4 w-4 mr-1.5" /> Reintentar
          </Button>
        )}
      </div>
    )
  }
  if (isPending || !data) {
    return (
      <div className="py-10 flex justify-center" role="status" aria-label="Cargando pedido">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const esDomicilio = data.metodoEntrega === "domicilio"
  const perderAcceso = () => {
    olvidarPedidoInvitado(queryClient, generacion, data.id)
    const noDisponible: DetalleNoDisponibleInvitado = { noDisponible: true, id: data.id }
    queryClient.setQueryData(claveInvitado(generacion, "detalle", data.id), noDisponible)
  }
  return (
    <article ref={setArticulo} className="space-y-4" aria-labelledby={`pedido-invitado-${data.id}`}>
      <header className="space-y-1">
        <h3 id={`pedido-invitado-${data.id}`} className="font-bold text-base">{data.negocioNombre}</h3>
        <p className="text-xs text-muted-foreground">Pedido #{data.codigo}</p>
        <p className="flex items-center gap-1.5 text-sm font-semibold" aria-live="polite">
          <EstadoPedidoIcono estado={data.estado} className="h-4 w-4 text-primary" />
          {statusLabel(data.estado)}
        </p>
      </header>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5 font-medium">
          {esDomicilio ? <Bike className="h-3.5 w-3.5 text-primary" /> : <ShoppingBag className="h-3.5 w-3.5 text-primary" />}
          {esDomicilio ? "Delivery" : "Retiro en local"}
        </span>
        <span className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5" /> {timeAgo(new Date(data.fecha))}
        </span>
      </div>

      {data.estado !== "cancelado" && <LineaTiempoPedido estado={data.estado} metodoEntrega={data.metodoEntrega} />}

      {data.estado === "cancelado" && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm">
          <p className="font-semibold">Pedido cancelado</p>
          {data.canceladoMotivo && <p className="text-xs text-muted-foreground mt-1">{data.canceladoMotivo}</p>}
        </div>
      )}

      <AccionesPedidoInvitado data={data} alPerderAcceso={perderAcceso} />

      {data.metodoEntrega !== "mesa" && (
        <ChatPedidoInvitado pedidoId={data.id} noLeidos={data.chatNoLeidos ?? 0} alPerderAcceso={perderAcceso} abrirAlMontar={abrirHojaChat} />
      )}

      {esDomicilio && data.direccion && (
        <p className="text-xs text-muted-foreground">
          Entrega en: <span className="text-foreground">{data.direccion}</span>
          {data.referencia ? ` · ${data.referencia}` : ""}
        </p>
      )}

      {data.ubicacionLocal && (
        <a
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
          href={`https://www.google.com/maps/search/?api=1&query=${data.ubicacionLocal.lat},${data.ubicacionLocal.lng}`}
          target="_blank" rel="noopener noreferrer"
        >
          <MapPin className="h-4 w-4" /> Ver ubicación del local para retirar
        </a>
      )}

      <ClaveRecuperacionPedido pedidoId={data.id} alPerderAcceso={perderAcceso} />

      {data.metodoEntrega !== "mesa" && (
        <VincularPedidoInvitado
          pedidoId={data.id} enCurso={data.activo} abrirAlMontar={abrirVinculacion} alPerderAcceso={perderAcceso}
          alVincular={(listo) => { setVinculado(true); alPasarACuenta?.(data.id, listo) }}
        />
      )}

      <ListaItemsPedido items={itemsDesdeInvitado(data.items)} />

      <Separator />
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between"><dt className="text-muted-foreground">Productos</dt><dd>{formatPrice(data.totalProductos)}</dd></div>
        {data.precioDelivery > 0 && (
          <div className="flex justify-between"><dt className="text-muted-foreground">Envío</dt><dd>{formatPrice(data.precioDelivery)}</dd></div>
        )}
        {data.tarifaServicio > 0 && (
          <div className="flex justify-between"><dt className="text-muted-foreground">Servicio</dt><dd>{formatPrice(data.tarifaServicio)}</dd></div>
        )}
        <div className="flex justify-between font-bold"><dt>Total</dt><dd>{formatPrice(data.total)}</dd></div>
      </dl>
      {data.accesoHasta && (
        <p className="text-[11px] text-muted-foreground">
          Podés consultarlo en este navegador hasta el {new Date(data.accesoHasta).toLocaleDateString("es-AR")}.
        </p>
      )}
    </article>
  )
}
