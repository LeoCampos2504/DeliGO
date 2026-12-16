"use client"

import React, { useState, useMemo, useRef, useCallback, useEffect, useSyncExternalStore } from "react"
import { motion } from "framer-motion"

import {
  ShoppingBag,
  Minus,
  Plus,
  Trash2,
  Banknote,
  CreditCard,
  Bike,
  Store,
  ChevronUp,
  MapPin,
  X,
  Check,
  Sparkles,
  Pencil,
  ArrowLeft,
  Receipt,
  Clock,
  Armchair,
  ExternalLink,
} from "lucide-react"
import { RubroIcono } from "@/components/shared/rubro-icono"
import { Button } from "@/components/ui/button"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { cn, formatPrice } from "@/lib/utils"
import { formatOptionalPriceDelta } from "@/lib/product-own-sections"
import { useCartStore, type CartItem, type DeliveryAddress } from "@/store/cart-store"
import { toast } from "sonner"
import { useQueryClient } from "@tanstack/react-query"
import { avisarCambioPedidosInvitado } from "@/lib/pedidos-invitado-cliente"
import { RAIZ_PEDIDOS_CUENTA } from "@/hooks/use-pedidos-cuenta"
import { useBarraInferiorInvitado, useCapaBloqueanteInvitado } from "@/store/capas-invitado-store"
import { ControlSesionInvitadaError, escucharIntentosInvitados, enviarCompraInvitada, estadoIntentoInvitado, huboCambiosTrasCompraInvitada, navegadorAdmiteCompraInvitada, NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE, puedeReintentarCompraInvitada, recuperarBorradorCompraInvitada, restablecerSesionInvitadaCaducada, ultimoCierreCompraInvitada, verificarReciboInvitado } from "@/lib/compra-invitado-cliente"
import { leerAliasInvitado, MAX_ALIAS_INVITADO, type ReciboInvitado } from "@/lib/compra-invitado-contrato"
import { ClaveRecuperacionPedido } from "@/components/pedidos-invitado/clave-recuperacion"
import { clasificarRechazoPedidoMesa } from "@/lib/mesa-acceso-pedido"
import { getFreshClientLocation, type ClientGeolocationResult, type PosicionCliente } from "@/lib/client-geolocation"
import { GPS_ANTIGUEDAD_MAX_MS, type LecturaGps } from "@/lib/cobertura-comercial"
import { UbicacionInvitadaCheckout } from "./ubicacion-invitada-checkout"
import {
  camposUbicacionPedido,
  evaluarUbicacionCliente,
  esCambioConfiguracionNegocio,
  esRechazoCobertura,
  rechazoCoberturaReintentable,
  requiereLecturaGpsCobertura,
  type EstadoCoberturaNegocio,
} from "@/lib/cobertura-cliente"
import { defaultMetodoEntregaManual, resolveMetodoEntrega } from "@/lib/mesa-checkout-transition"
import { useDeliveryQuote, destinoCotizacion } from "@/hooks/use-delivery-quote"
import {
  debeCambiarARetiro,
  deliveryNoDisponible,
  puedeConfirmarDelivery,
  type EstadoCotizacionDelivery,
} from "@/lib/delivery-quote-client"
import { etiquetaPrecioDelivery } from "@/lib/delivery-quote-label"
import {
  STOCK_LIMIT_MESSAGE,
  buildCatalogAvailability,
  nombresDeLineasRechazadas,
  unidadesAgregables,
  validarCarritoDisponibilidad,
  type CartStockIssue,
  type CatalogStockProduct,
} from "@/lib/cart-stock-availability"

// ============================================
// Types
// ============================================
interface NegocioAPI {
  id: string
  slug: string
  nombre: string
  rubro: string
  colorPrincipal: string
  logoUrl: string | null
  ofreceDelivery: boolean
  // T20-DK1: booleano sanitizado del contrato público (negocios/[slug]) —
  // mismo patrón que salonHabilitado. `undefined` (llamador viejo/objeto de
  // test incompleto) se trata como disponible, igual que el default `true`
  // en DB.
  retiroHabilitado?: boolean
  precioDelivery: number
  tarifaServicio: number
  deliveryMode?: string
  tiempoEntrega: number
  aceptaTransferencia: boolean
  aliasBancario: string
  lat?: number | null
  lng?: number | null
  direccion?: string | null
  // T7-F18-B/C/D: estado público de cobertura comercial (sólo booleanos).
  // `undefined` (contrato viejo) = OFF: nunca se pide GPS.
  cobertura?: EstadoCoberturaNegocio
  // P2-T56-R3A-I4: catálogo público vigente (stockDisponible por producto /
  // variante) para validar el carrito en negocio genérico.
  productos?: ReadonlyArray<CatalogStockProduct>
}

type CatalogSnapshot = Pick<NegocioAPI, "rubro" | "productos">

interface CartPanelProps {
  negocio: NegocioAPI
  isOpen?: boolean
  mesaNumero?: number | null  // If set, cart is in salon mode
  mesaId?: string | null
  // P0-C.1: viene de negocio.mesaGeofenceReady (nunca coordenadas) — solo
  // decide si vale la pena pedir una lectura fresca de ubicación al
  // confirmar el pedido. Nunca solicita ubicación para Mozo/delivery/retiro.
  mesaGeofenceReady?: boolean
  // T7-F5 (F-T7-16): el servidor rechazó el pedido por credencial de ocupación de
  // mesa inválida/ausente (MESA_OCCUPANCY_INVALID / MESA_OCCUPANCY_REQUIRED). La
  // página muestra el aviso de cuenta y descarta la cuenta anterior.
  onMesaAccesoPerdido?: () => void
  // Acción consciente del cliente: volver a verificar la ubicación (flujo de geocerca existente).
  onVerificarUbicacionMesa?: () => void
  canOrder?: boolean
  comprasInvitadas?: boolean
  onRequireAuth?: () => boolean
  onRequireLocation?: () => boolean
  // P2-T56-R3A-I4: vuelve a pedir la disponibilidad pública (catálogo) y
  // devuelve la versión fresca. Se usa al abrir el carrito, antes del
  // checkout y después de un 409 de stock.
  onRefreshAvailability?: () => Promise<CatalogSnapshot | null | undefined>
}

type CartStep = "items" | "checkout"

async function direccionDePosicionInvitada(posicion: PosicionCliente, signal: AbortSignal): Promise<string> {
  try {
    const query = new URLSearchParams({ lat: String(posicion.lat), lon: String(posicion.lng), format: "json", "accept-language": "es" })
    const respuesta = await fetch(`https://nominatim.openstreetmap.org/reverse?${query}`, { signal })
    if (!respuesta.ok) return ""
    const { display_name } = await respuesta.json()
    return typeof display_name === "string" ? display_name.split(",").slice(0, 3).join(",").trim() : ""
  } catch {
    return ""
  }
}

// P0-C.2: distingue el bloqueo server-side de geocerca (mensaje sanitizado ya
// listo para mostrar) de cualquier otro error de red/servidor.
class MesaGeofenceBlockedError extends Error {}

// P0-D.2: bloqueo server-side de ocupación de mesa (MESA_OCCUPANCY_REQUIRED /
// MESA_OCCUPANCY_INVALID) — mismo tratamiento que MesaGeofenceBlockedError:
// nunca limpia el carrito, siempre permite reintentar.
class MesaOccupancyBlockedError extends Error {}

// P2-T56-R3A-I4: 409 STOCK_INSUFFICIENT del servidor — nunca limpia el
// carrito; identifica los productos afectados y permite corregir.
// T7-F18-B/C/D: 403 COBERTURA_* (sólo ENFORCE). El carrito nunca se vacía y
// la Idempotency-Key se conserva (el servidor revirtió todo: la clave no quedó
// consumida y un reintento es el mismo intento).
class CoberturaRechazadaError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
  }
}

class CartStockConflictError extends Error {
  constructor(readonly productos: string[]) {
    super("No hay stock suficiente para uno o más productos del pedido")
  }
}

// ============================================
// Custom hook: drag-to-dismiss from handle only
// Uses document-level move/end listeners so the
// scrollable content area is never blocked.
// ============================================
function useDragToDismiss(onDismiss: () => void) {
  const [dragY, setDragY] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const startYRef = useRef(0)
  const handleRef = useRef<HTMLDivElement>(null)
  const isDraggingRef = useRef(false)
  const dragYRef = useRef(0)

  // Attach document-level move/end when dragging starts
  useEffect(() => {
    if (!isDragging) return

    const onTouchMove = (e: TouchEvent) => {
      if (!isDraggingRef.current) return
      const touch = e.touches[0]
      const delta = touch.clientY - startYRef.current
      // Only allow dragging DOWN (positive delta)
      const clampedDelta = Math.max(0, delta)
      dragYRef.current = clampedDelta
      setDragY(clampedDelta)
    }

    const onTouchEnd = () => {
      if (!isDraggingRef.current) return
      isDraggingRef.current = false
      setIsDragging(false)
      const threshold = Math.min(120, window.innerHeight * 0.25)
      if (dragYRef.current > threshold) {
        onDismiss()
      }
      dragYRef.current = 0
      setDragY(0)
    }

    document.addEventListener('touchmove', onTouchMove, { passive: true })
    document.addEventListener('touchend', onTouchEnd)
    document.addEventListener('touchcancel', onTouchEnd)

    return () => {
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend', onTouchEnd)
      document.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [isDragging, onDismiss])

  // Handler for the drag handle only
  const onHandleTouchStart = useCallback((e: React.TouchEvent) => {
    e.stopPropagation() // prevent it from reaching scrollable content
    const touch = e.touches[0]
    startYRef.current = touch.clientY
    isDraggingRef.current = true
    setIsDragging(true)
  }, [])

  return { dragY, isDragging, handleRef, onHandleTouchStart }
}

// ============================================
// Main Cart Panel Component
// ============================================
export function CartPanel({
  negocio, isOpen = true, mesaNumero, mesaGeofenceReady, onMesaAccesoPerdido, onVerificarUbicacionMesa,
  canOrder = true, comprasInvitadas = false,
  onRequireAuth, onRequireLocation, onRefreshAvailability,
}: CartPanelProps) {
  const items = useCartStore((s) => s.items)
  const removeItem = useCartStore((s) => s.removeItem)
  const updateQuantity = useCartStore((s) => s.updateQuantity)
  const clearCart = useCartStore((s) => s.clearCart)
  const totalProductos = useCartStore((s) => s.totalProductos())
  const tarifaServicio = negocio.tarifaServicio
  const activeNegocioId = useCartStore((s) => s.activeNegocioId)
  const carritoId = useCartStore((s) => s.compraCarritoId)
  const revisionCarrito = useCartStore((s) => s.compraCarritoRevision)

  const isMesaOrder = !!mesaNumero
  // T7-F18-B/C/D (P1): ENFORCE + adaptación vencida sin ubicación confirmada.
  // Mesa no depende de la cobertura comercial.
  const pedidosOnlineSuspendidos = !isMesaOrder && negocio.cobertura?.pedidosOnlineSuspendidos === true
  // Service fee disabled for mesa orders
  const displayTarifaServicio = isMesaOrder ? 0 : tarifaServicio

  const [sheetOpen, setSheetOpen] = useState(false)
  const [step, setStep] = useState<CartStep>("items")
  const [eligeInvitado, setEligeInvitado] = useState(false)
  const [aliasInvitado, setAliasInvitado] = useState("")
  const [referenciaInvitada, setReferenciaInvitada] = useState("")
  const [capturaInvitada, setCapturaInvitada] = useState<{ posicion: PosicionCliente; cierre: string | null } | null>(null)
  const [capturandoPosicion, setCapturandoPosicion] = useState(false)
  const [errorPosicion, setErrorPosicion] = useState<LecturaGps | null>(null)
  const [direccionCapturada, setDireccionCapturada] = useState<{ posicion: PosicionCliente; texto: string } | null>(null)
  const [reciboInvitado, setReciboInvitado] = useState<ReciboInvitado | null>(null)
  const [puedeRestablecerInvitado, setPuedeRestablecerInvitado] = useState(false)
  const carritoInvitado = { negocioId: negocio.id, carritoId, revision: revisionCarrito }
  const estadoInvitado = useSyncExternalStore(
    escucharIntentosInvitados,
    () => estadoIntentoInvitado(carritoInvitado),
    () => null,
  )
  const cierreVisto = useSyncExternalStore(escucharIntentosInvitados, () => ultimoCierreCompraInvitada(carritoInvitado), () => null)
  const posicionInvitada = capturaInvitada?.cierre === cierreVisto ? capturaInvitada.posicion : null
  const borradorEditadoRef = useRef(false)
  const intentoPorResolver = estadoInvitado === "pendiente" || estadoInvitado === "confirmado"
  const ofreceInvitado = !isMesaOrder && !canOrder && comprasInvitadas
  const compraComoInvitado = ofreceInvitado && eligeInvitado
  const ambitoBorrador = ofreceInvitado ? `${negocio.id}:${carritoId}` : null
  const ambitoBorradorRef = useRef(ambitoBorrador)
  useEffect(() => {
    ambitoBorradorRef.current = ambitoBorrador
    borradorEditadoRef.current = false
  }, [ambitoBorrador])
  const marcarEdicionInvitada = () => {
    if (compraComoInvitado) borradorEditadoRef.current = true
    if (compraComoInvitado && intentoPorResolver) useCartStore.getState().marcarEdicionInvitada(carritoInvitado)
  }

  // TAREA-20-CORRECCIÓN-2: `mesaNumero` llega de forma asíncrona (depende de
  // `negocio.salonHabilitado`, resuelto recién cuando termina la query del
  // padre) y puede transicionar en cualquier dirección mientras este panel
  // ya está montado (null -> mesa real, mesa real -> null si el Salón se
  // desactiva). Guardar `metodoEntrega` como un `useState` inicializado una
  // sola vez desde `isMesaOrder` quedaría desincronizado apenas ese prop
  // cambia — el payload podría terminar mezclando `metodoEntrega:"retiro"`
  // (estado viejo) con un `mesaNumero` fresco, o viceversa. En vez de
  // resincronizar con un efecto, `metodoEntrega` se DERIVA en cada render a
  // partir de `isMesaOrder` (siempre al día) y de la elección manual del
  // usuario para el caso no-mesa — nunca puede quedar stale, porque nunca se
  // guarda una copia de "mesa" en estado.
  const [metodoEntregaManual, setMetodoEntregaManual] = useState<"retiro" | "domicilio">(
    defaultMetodoEntregaManual(negocio.ofreceDelivery)
  )
  const metodoEntrega = resolveMetodoEntrega({
    isMesaOrder,
    metodoEntregaManual,
    ofreceDelivery: negocio.ofreceDelivery,
    ofreceRetiro: negocio.retiroHabilitado,
  })
  const setMetodoEntrega = (v: "retiro" | "domicilio" | "mesa") => {
    if (v !== "mesa" && v !== metodoEntregaManual) {
      marcarEdicionInvitada()
      setMetodoEntregaManual(v)
    }
  }

  const [metodoPago, setMetodoPago] = useState<"efectivo" | "transferencia">("efectivo")
  const [notas, setNotas] = useState("")

  const restaurarBorradorInvitado = (borrador: Awaited<ReturnType<typeof recuperarBorradorCompraInvitada>>) => {
    if (!borrador || !ambitoBorrador || ambitoBorradorRef.current !== ambitoBorrador || borradorEditadoRef.current) return
    setAliasInvitado(borrador.alias)
    setNotas(borrador.notas)
    setMetodoPago(borrador.metodoPago)
  }
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showSuccess, setShowSuccess] = useState(false)
  const [isVisible, setIsVisible] = useState(false)
  // T7-F19-C2: la barra informa su altura a la burbuja de pedidos invitados y la hoja del carrito
  // (incluido el checkout) es una capa bloqueante: oculta la burbuja y pospone los avisos.
  const queryClient = useQueryClient()
  const barraCarritoRef = useRef<HTMLDivElement>(null)

  // Idempotency-Key del intento de checkout en curso (Seguridad-5C.2). Se genera
  // una sola vez por intento y se reutiliza en reintentos del mismo submit — nunca
  // se regenera en cada render ni justo antes de un retry. Vive solo en memoria
  // (ref), nunca en localStorage/sessionStorage, y nunca se loguea.
  const idempotencyKeyRef = useRef<string | null>(null)
  const intentoRequiereGpsRef = useRef<string | null>(null)

  const direccionGuardada = useCartStore((s) => s.deliveryAddress)
  const direccionInvitada = direccionCapturada?.posicion === posicionInvitada ? direccionCapturada.texto : ""
  const deliveryAddress = ofreceInvitado ? posicionInvitada : direccionGuardada
  const setActiveNegocio = useCartStore((s) => s.setActiveNegocio)

  useEffect(() => {
    if (!posicionInvitada || !ofreceInvitado) return
    const timer = setTimeout(() => {
      setErrorPosicion("vencida")
      setCapturaInvitada(null)
    }, Math.max(0, posicionInvitada.timestamp + GPS_ANTIGUEDAD_MAX_MS - Date.now() + 1))
    return () => clearTimeout(timer)
  }, [ofreceInvitado, posicionInvitada])

  useEffect(() => {
    if (!posicionInvitada || !compraComoInvitado || metodoEntrega !== "domicilio") return
    const controlador = new AbortController()
    void direccionDePosicionInvitada(posicionInvitada, controlador.signal).then(texto => {
      if (!controlador.signal.aborted) setDireccionCapturada({ posicion: posicionInvitada, texto })
    })
    return () => controlador.abort()
  }, [posicionInvitada, compraComoInvitado, metodoEntrega])

  const capturarPosicionInvitada = async () => {
    if (!compraComoInvitado || intentoPorResolver || capturandoPosicion || isSubmitting) return
    setCapturandoPosicion(true)
    setErrorPosicion(null)
    setCapturaInvitada(null)
    setDireccionCapturada(null)
    try {
      const posicion = await getFreshClientLocation()
      const resultado = evaluarUbicacionCliente(posicion, Date.now())
      if (posicion.ok && resultado.lectura === "valida") setCapturaInvitada({ posicion, cierre: cierreVisto })
      else setErrorPosicion(resultado.lectura)
    } catch {
      setErrorPosicion("no_disponible")
    } finally {
      setCapturandoPosicion(false)
    }
  }

  // Si el usuario cambia algo que define el contenido del pedido después de un
  // intento fallido, la key vieja queda invalidada — el próximo submit debe ser
  // un intento nuevo, no un reintento del anterior (evita un 409 evitable contra
  // el fingerprint del backend).
  useEffect(() => {
    idempotencyKeyRef.current = null
  }, [items, metodoEntrega, metodoPago, notas, deliveryAddress])

  // T7-F18-A (F-T7-25): cotización de delivery para la dirección vigente.
  // Sólo una respuesta válida (2xx con forma correcta) es una cotización; un
  // error HTTP/de red queda como `error` y se puede reintentar. Una respuesta
  // de una dirección anterior nunca se aplica (clave slug+coordenadas). Se
  // consulta aunque el método sea retiro, para saber si el delivery existe.
  const destinoDelivery = destinoCotizacion(
    negocio.slug,
    deliveryAddress?.lat,
    deliveryAddress?.lng,
    negocio.ofreceDelivery && (!ofreceInvitado || metodoEntrega === "domicilio")
  )
  const { estado: cotizacion, reintentar: reintentarCotizacion } = useDeliveryQuote(
    destinoDelivery,
    useCallback(
      (resultado: EstadoCotizacionDelivery) => {
        // El invitado corrige el destino aquí mismo. El cliente registrado
        // conserva el cambio automático a retiro cuando el negocio lo ofrece.
        if (!ofreceInvitado && debeCambiarARetiro(resultado, metodoEntrega, negocio.retiroHabilitado)) {
          setMetodoEntregaManual("retiro")
        }
        if (resultado.estado === "valida") {
          setActiveNegocio(negocio.id, negocio.slug, negocio.nombre, resultado.precioDelivery)
        }
      },
      [ofreceInvitado, metodoEntrega, negocio.retiroHabilitado, negocio.id, negocio.slug, negocio.nombre, setActiveNegocio]
    )
  )
  const checkingZone = cotizacion.estado === "consultando"
  const deliveryUnavailable = deliveryNoDisponible(cotizacion)
  const cotizacionDeliveryValida = puedeConfirmarDelivery(cotizacion, destinoDelivery)
  // Formato histórico que muestra DeliveryOptions (sólo con una respuesta final).
  const deliveryZoneInfo =
    cotizacion.estado === "valida"
      ? { checked: true, delivery: true, precioDelivery: cotizacion.precioDelivery, zonaNombre: cotizacion.zonaNombre, reason: null, mode: cotizacion.mode }
      : cotizacion.estado === "fuera_de_zona"
        ? { checked: true, delivery: false, precioDelivery: 0, zonaNombre: null, reason: "outside_zones", mode: "expert" }
        : null
  // El invitado también necesita cotizar cuando todavía está eligiendo el destino.
  const requiereCotizacionDelivery = metodoEntrega === "domicilio" && (ofreceInvitado || destinoDelivery !== null)
  const faltaReferenciaInvitada = compraComoInvitado && metodoEntrega === "domicilio" && !direccionInvitada && !referenciaInvitada.trim()
  // Nunca se muestra como confirmado un precio que no salió de una cotización
  // válida de la dirección vigente (ni el plano ni uno anterior).
  const deliveryFee = metodoEntrega === "domicilio" && cotizacion.estado === "valida" ? cotizacion.precioDelivery : 0
  // Texto del costo (selector y resumen): `deliveryFee` vale 0 también sin
  // cotización válida, así que nunca se usa para decidir «Gratis».
  const etiquetaDelivery = etiquetaPrecioDelivery(cotizacion, formatPrice)
  const isOutsideDeliveryZone = cotizacion.estado === "fuera_de_zona"
  const finalTotal = totalProductos + displayTarifaServicio + deliveryFee
  const totalItems = items.reduce((sum, i) => sum + i.cantidad, 0)

  // Only show when there are items for this negocio
  const hasItems = items.length > 0 && activeNegocioId === negocio.id
  useBarraInferiorInvitado("carrito", barraCarritoRef, !sheetOpen && hasItems)
  useCapaBloqueanteInvitado("carrito", sheetOpen || isVisible)

  // P2-T56-R3A-I4: carrito desactualizado (negocio genérico). Nunca se
  // modifica en silencio: se advierte, se identifica el producto y se bloquea
  // el checkout hasta que el cliente corrija.
  const stockAvailability = useMemo(() => buildCatalogAvailability(negocio), [negocio])
  const stockIssues = useMemo(
    () => validarCarritoDisponibilidad(items, stockAvailability),
    [items, stockAvailability]
  )
  const hasStockIssues = stockIssues.length > 0

  // Lock body scroll when sheet is open
  useEffect(() => {
    if (sheetOpen) {
      const originalOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = originalOverflow
      }
    }
  }, [sheetOpen])

  const handleOpenChange = (open: boolean) => {
    if (open) {
      // P2-T56-R3A-I4: revalidar disponibilidad al abrir el carrito.
      void onRefreshAvailability?.()
      setStep("items")
      setShowSuccess(false)
      setReciboInvitado(null)
      setEligeInvitado(false)
      setPuedeRestablecerInvitado(false)
      setIsVisible(true)
      // Small delay so the visibility triggers before animation
      requestAnimationFrame(() => {
        setSheetOpen(true)
      })
    } else {
      setSheetOpen(false)
      // Wait for animation to finish before hiding
      setTimeout(() => setIsVisible(false), 300)
    }
  }

  const { dragY, isDragging, handleRef, onHandleTouchStart } =
    useDragToDismiss(() => handleOpenChange(false))

  const verificarIntentoInvitado = async () => {
    setIsSubmitting(true)
    try {
      const resultado = await verificarReciboInvitado(carritoInvitado, estadoInvitado === "pendiente")
      if (resultado.estado === "cerrado_sin_pedido") {
        restaurarBorradorInvitado(resultado.borrador)
        setCapturaInvitada(null)
        setDireccionCapturada(null)
        setErrorPosicion(null)
        toast.info("El intento se cerró sin pedido. Cuando puedas comprar, obtené tu ubicación y revisá el total antes de confirmar.")
        return
      }
      if (resultado.estado !== "confirmado") {
        toast.info(resultado.estado === "rechazado"
          ? "El servidor rechazó ese envío. Podés revisar el carrito y volver a intentar."
          : "No pudimos comprobar qué pasó con ese intento. Conservamos su clave. Evitá volver a cargar el mismo pedido.")
        return
      }
      mostrarReciboInvitado(resultado.recibo)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No pudimos verificar el pedido.")
    } finally {
      setIsSubmitting(false)
    }
  }

  const mostrarReciboInvitado = (recibo: ReciboInvitado) => {
    setReciboInvitado(recibo)
    // T7-F19-C2: compra confirmada o recibo recuperado: «Mis pedidos» aparece sin esperar el sondeo
    // (la cookie ya es la nueva) y las demás pestañas se enteran por la señal sin datos.
    avisarCambioPedidosInvitado(queryClient)
    if (useCartStore.getState().conciliarCompraInvitada(carritoInvitado)) {
      setAliasInvitado("")
      setReferenciaInvitada("")
      setDireccionCapturada(null)
      setCapturaInvitada(null)
    }
  }

  const reintentarEnvioInvitado = async () => {
    setIsSubmitting(true)
    try {
      const res = await enviarCompraInvitada(carritoInvitado)
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "No pudimos resolver el intento anterior.")
      mostrarReciboInvitado(await res.json() as ReciboInvitado)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No pudimos resolver el intento anterior.")
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleCheckout = async () => {
    if (pedidosOnlineSuspendidos) {
      toast.error("Este negocio no está tomando pedidos online por el momento.")
      return
    }
    if (!isMesaOrder && intentoPorResolver) {
      toast.error("Verificá el último intento del carrito como invitado antes de cambiar de sesión.")
      return
    }
    if (compraComoInvitado && !navegadorAdmiteCompraInvitada()) {
      setEligeInvitado(false)
      toast.info(NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE)
      return
    }
    if (!compraComoInvitado && !canOrder && onRequireAuth) {
      if (!onRequireAuth()) return
    }
    const alias = compraComoInvitado ? leerAliasInvitado(aliasInvitado) : null
    if (compraComoInvitado && !alias) {
      toast.error("Ingresá un nombre o alias para el pedido.")
      return
    }
    if (compraComoInvitado && (capturandoPosicion || evaluarUbicacionCliente(posicionInvitada, Date.now()).lectura !== "valida")) {
      toast.error("Obtené tu ubicación actual para continuar.")
      return
    }
    if (faltaReferenciaInvitada) {
      toast.error("Agregá una referencia de entrega.")
      return
    }
    if (!compraComoInvitado && !canOrder && onRequireLocation) {
      if (!onRequireLocation()) return
    }
    // T7-F18-A (F-T7-25): delivery con dirección sólo con cotización válida
    // para esa dirección (el botón ya lo impide; esto cubre carreras).
    if (requiereCotizacionDelivery && !cotizacionDeliveryValida) {
      toast.error(
        cotizacion.estado === "consultando"
          ? "Estamos calculando el costo del delivery. Esperá un momento."
          : "No pudimos confirmar el delivery para tu dirección. Reintentá o elegí retiro."
      )
      return
    }
    // Se genera una sola vez por intento — si ya existe (reintento del mismo
    // submit tras un error de red/timeout), se reutiliza tal cual.
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID()
    }
    const idempotencyKey = idempotencyKeyRef.current

    // P0-C.1A: marcar "enviando" ANTES de esperar la ubicación — la lectura
    // de GPS puede tardar hasta el timeout configurado en
    // getFreshClientLocation (varios segundos). Si se marcara después, el
    // botón de confirmar quedaría habilitado y sin feedback visual durante
    // toda esa espera para pedidos de mesa (regresión real introducida por
    // P0-C.1, corregida acá sin cambiar ninguna lógica de datos/idempotencia).
    setIsSubmitting(true)

    // P2-T56-R3A-I4: revalidar disponibilidad justo antes de confirmar (el
    // servidor vuelve a validar dentro de su transacción de todos modos). Si
    // el refresco falla se usa el último catálogo conocido.
    const freshCatalog = onRefreshAvailability ? await onRefreshAvailability().catch(() => null) : null
    const checkoutIssues = freshCatalog
      ? validarCarritoDisponibilidad(items, buildCatalogAvailability(freshCatalog))
      : stockIssues
    if (checkoutIssues.length > 0) {
      setIsSubmitting(false)
      setStep("items")
      toast.error("Revisá tu carrito", {
        description: `Sin unidades suficientes: ${checkoutIssues.map((issue) => issue.nombre).join(", ")}`,
      })
      return
    }

    // P0-C.2: lectura fresca de ubicación justo antes de confirmar un pedido
    // de mesa — nunca se reutiliza la lectura inicial (la de abrir el QR).
    // Modo enforce para negocio calibrado: si la lectura falla, no se envía
    // el pedido (nunca se inventa 0,0 ni se reutilizan coordenadas de
    // delivery) — se libera isSubmitting, se conserva el carrito tal cual, y
    // se permite reintentar. El servidor igual volvería a bloquear un intento
    // sin ubicación, pero evitamos el viaje de red inútil.
    let mesaGeolocation: { lat: number; lng: number; accuracy: number } | undefined
    if (isMesaOrder && mesaGeofenceReady) {
      const location = await getFreshClientLocation()
      if (location.ok) {
        mesaGeolocation = { lat: location.lat, lng: location.lng, accuracy: location.accuracy }
      } else {
        setIsSubmitting(false)
        if (location.reason === "denied") {
          toast.error("Necesitamos permiso de ubicación para aceptar pedidos desde esta mesa.", {
            description: "Permití la ubicación del sitio y volvé a intentarlo. También podés pedirle al Mozo que cargue tu pedido.",
          })
        } else if (location.reason === "timeout") {
          toast.error("La ubicación tardó demasiado en responder. Volvé a intentarlo.")
        } else if (location.reason === "unsupported") {
          toast.error("Este dispositivo no permite verificar la ubicación desde el navegador. Pedile al Mozo que cargue tu pedido.")
        } else {
          toast.error("No pudimos verificar tu ubicación. Volvé a intentarlo.")
        }
        return
      }
    }
    // T7-F18-B/C/D (§2.3): retiro/delivery fuera de OFF — una lectura fresca
    // justo antes de confirmar. Nunca bloquea en el cliente (en OBSERVE un
    // problema de GPS no impide el pedido; en ENFORCE decide el servidor), y
    // la dirección de entrega nunca se usa como ubicación del cliente. En OFF
    // no se espera al GPS.
    let lecturaCobertura: ClientGeolocationResult | null = null
    if (compraComoInvitado) {
      lecturaCobertura = posicionInvitada
    } else if (!isMesaOrder && requiereLecturaGpsCobertura({
      metodoEntrega,
      cobertura: negocio.cobertura,
      gpsRequeridoPorServidor: intentoRequiereGpsRef.current === idempotencyKey,
    })) {
      lecturaCobertura = await getFreshClientLocation()
    }
    try {
      if (compraComoInvitado && evaluarUbicacionCliente(lecturaCobertura, Date.now()).lectura !== "valida") {
        setErrorPosicion("vencida")
        setCapturaInvitada(null)
        return
      }
      if (!isMesaOrder && !compraComoInvitado) {
        const estadoActual = estadoIntentoInvitado(carritoInvitado)
        if (estadoActual === "pendiente" || estadoActual === "confirmado") {
          throw new ControlSesionInvitadaError("Hay un intento invitado para este carrito. Verificalo antes de enviar otro pedido.")
        }
      }
      const body = {
          negocioId: negocio.id,
          items: items.map((item) => ({
            productoId: item.productoId,
            varianteId: item.varianteId ?? null,
            nombre: item.nombre,
            precio: item.precio,
            cantidad: item.cantidad,
            agregados: item.agregados,
            secciones: item.secciones,
            ingredientesQuitados: item.ingredientesQuitados,
            talle: item.talle,
            color: item.color,
          })),
          metodoEntrega,
          metodoPago,
          notas,
          totalProductos,
          precioDelivery: deliveryFee,
          deliveryMode: negocio.deliveryMode,
          total: finalTotal,
          direccion: metodoEntrega === "domicilio" ? (compraComoInvitado ? direccionInvitada : direccionGuardada?.direccion) ?? null : null,
          referencia: metodoEntrega === "domicilio" ? (compraComoInvitado ? referenciaInvitada : direccionGuardada?.referencia) ?? null : null,
          lat: metodoEntrega === "domicilio" && deliveryAddress ? deliveryAddress.lat : null,
          lng: metodoEntrega === "domicilio" && deliveryAddress ? deliveryAddress.lng : null,
          mesaNumero: isMesaOrder ? mesaNumero : undefined,
          mesaGeolocation,
          ...camposUbicacionPedido(lecturaCobertura, Date.now()),
      }
      const res = compraComoInvitado
        ? await enviarCompraInvitada(carritoInvitado, { ...body, aliasInvitado: alias }, cierreVisto)
        : await fetch("/api/pedidos", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
            body: JSON.stringify(body),
          })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        if (compraComoInvitado) {
          if (data.code === "COMPRA_INVITADA_GPS_REQUERIDO") {
            setErrorPosicion("vencida")
            setCapturaInvitada(null)
          }
          if (data.code === "COMPRA_INVITADA_COTIZACION_CAMBIO") reintentarCotizacion()
        }
        // T7-F18-B/C/D: rechazo por cobertura comercial (ENFORCE). Se conserva
        // la key: el contenido del pedido no cambió.
        if (esRechazoCobertura(res.status, data.code)) {
          // Una ficha abierta en OFF puede estar atrasada. El próximo envío
          // manual de este intento pide GPS aunque falle el refresco.
          if (rechazoCoberturaReintentable(data.code)) {
            intentoRequiereGpsRef.current = idempotencyKey
            void onRefreshAvailability?.()
          }
          throw new CoberturaRechazadaError(data.error || "Este negocio no toma pedidos desde tu ubicación actual.", data.code)
        }
        if (!compraComoInvitado && (res.status === 409 || res.status === 400)) {
          // Conflicto de idempotencia o key inválida: reintentar con la misma
          // key no serviría de nada — se libera para que el próximo intento
          // del usuario arranque limpio, sin dejarlo bloqueado.
          idempotencyKeyRef.current = null
        }
        // P0-C.2: bloqueo de geocerca (403) — la misma key se conserva a
        // propósito: el contenido del pedido no cambió, solo la ubicación, así
        // que un reintento tras corregirla debe tratarse como el mismo intento.
        if (res.status === 403 && typeof data.code === "string" && data.code.startsWith("MESA_GEOFENCE_")) {
          throw new MesaGeofenceBlockedError(data.error || "No pudimos confirmar tu ubicación.")
        }
        // P0-D.2: bloqueo de ocupación de mesa (403) — misma razón que arriba
        // para conservar la key: solo cambia si el acceso a la mesa vuelve a
        // ser válido, nunca el contenido del pedido.
        // T7-F5 (F-T7-16): sólo estos dos códigos son pérdida de la credencial de
        // ocupación (clasificarRechazoPedidoMesa); cualquier otro 403 sigue su camino.
        if (clasificarRechazoPedidoMesa(res.status, data.code) === "credencial_ocupacion") {
          throw new MesaOccupancyBlockedError(
            data.code === "MESA_OCCUPANCY_REQUIRED"
              ? "Necesitamos volver a validar tu acceso a esta mesa. Verificá tu ubicación antes de enviar el pedido."
              : "Tu acceso a esta mesa ya no está vigente en este dispositivo. Volvé a verificar tu ubicación."
          )
        }
        // P2-T56-R3A-I4: el servidor rechazó por stock. Se identifican los
        // productos con el detalle del 409; el carrito nunca se vacía.
        // T7-F18-B/C/D: la configuración del negocio cambió mientras se
        // confirmaba (precio/zona/cobertura). Nada quedó registrado: se
        // refresca la ficha y el cliente revisa y vuelve a confirmar.
        if (esCambioConfiguracionNegocio(res.status, data.code)) {
          void onRefreshAvailability?.()
          throw new Error("El negocio actualizó su configuración. Revisá el pedido y confirmá de nuevo.")
        }
        if (res.status === 409 && data.code === "STOCK_INSUFFICIENT") {
          const lineas = Array.isArray(data.details?.lineas) ? data.details.lineas : null
          throw new CartStockConflictError(nombresDeLineasRechazadas(items, lineas))
        }
        // Para el resto de los errores (429, 500, red/timeout) se conserva la
        // misma key: un reintento del mismo submit debe ser tratado como el
        // mismo intento, nunca crear un segundo pedido.
        throw new Error(data.error || "Error al crear pedido")
      }
      // 200 (replay idempotente) y 201 (pedido creado) son ambos éxito.
      idempotencyKeyRef.current = null // listo para el próximo pedido
      if (compraComoInvitado) {
        mostrarReciboInvitado(await res.json() as ReciboInvitado)
        return
      }
      setShowSuccess(true)
      // T7-F19-C2 (acceso unificado): compra de cuenta registrada: la burbuja «Mis pedidos» y el panel
      // actualizan los activos al instante (una sola consulta compartida), sin esperar foco ni sondeo.
      void queryClient.invalidateQueries({ queryKey: [RAIZ_PEDIDOS_CUENTA] })
      const cerrarCompra = () => {
        clearCart()
        handleOpenChange(false)
        toast.success("¡Pedido realizado con éxito! 🎉", {
          description: `Tu pedido a ${negocio.nombre} fue recibido`,
          duration: 4000,
        })
      }
      setTimeout(cerrarCompra, 2200)
    } catch (err: unknown) {
      if (err instanceof ControlSesionInvitadaError) {
        setPuedeRestablecerInvitado(err.permiteRestablecer)
        toast.error(err.message)
      } else if (err instanceof MesaGeofenceBlockedError) {
        // Carrito, productos y notas quedan intactos — el usuario solo
        // necesita corregir su ubicación (o pedirle al Mozo) y reintentar.
        toast.error(err.message, {
          description: "También podés pedirle al Mozo que cargue tu pedido.",
        })
      } else if (err instanceof CartStockConflictError) {
        // P2-T56-R3A-I4: refrescar disponibilidad, conservar los ítems válidos
        // y volver a la lista para que el cliente corrija; nunca vaciar.
        void onRefreshAvailability?.()
        setStep("items")
        toast.error("Algunos productos ya no tienen unidades suficientes", {
          description: err.productos.length > 0
            ? `Revisá: ${err.productos.join(", ")}`
            : "Revisá las cantidades de tu carrito.",
        })
      } else if (err instanceof CoberturaRechazadaError) {
        // Carrito, productos y notas intactos. Los problemas de GPS se
        // corrigen y se reintenta; fuera de cobertura no hay reintento útil.
        toast.error(err.message, {
          description: rechazoCoberturaReintentable(err.code)
            ? "Tu carrito se conserva. Cuando la ubicación esté disponible, confirmá de nuevo."
            : "Tu carrito se conserva. Podés elegir otro negocio cercano.",
        })
      } else if (err instanceof MesaOccupancyBlockedError) {
        // Mismo tratamiento no destructivo: carrito, productos, cantidades y
        // notas intactos — el usuario vuelve a comprobar ubicación (lo que
        // reemplaza la cookie de ocupación) y reintenta. T7-F5 (F-T7-16): la
        // página muestra el aviso de cuenta; el pedido NUNCA se reenvía solo
        // (la Idempotency-Key se conserva para el reintento manual).
        onMesaAccesoPerdido?.()
        toast.error(err.message, {
          description: "También podés pedirle al Mozo que cargue tu pedido.",
          ...(onVerificarUbicacionMesa
            ? { action: { label: "Verificar ubicación", onClick: () => onVerificarUbicacionMesa() } }
            : {}),
        })
      } else {
        const message = err instanceof Error ? err.message : "Error al procesar el pedido"
        toast.error("Error al procesar el pedido", { description: message })
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  if (!hasItems && !(isVisible && reciboInvitado)) return null

  return (
    <>
      {/* ===== COLLAPSED BAR - visible when drawer is closed ===== */}
      {!sheetOpen && (
        <div ref={barraCarritoRef} className="ios-keyboard-hide keyboard-hide-when-editing fixed bottom-0 left-0 right-0 z-40">
          <div className="max-w-lg md:max-w-2xl mx-auto px-3 pb-3">
            <button
              onClick={() => handleOpenChange(true)}
              className="w-full group relative overflow-hidden"
            >
              {/* Main bar */}
              <div
                className="relative flex items-center justify-between pl-4 pr-3 py-3.5 rounded-2xl text-white font-bold shadow-2xl hover:brightness-105 transition-all active:scale-[0.98]"
                style={{
                  backgroundColor: negocio.colorPrincipal,
                  boxShadow: `0 8px 30px ${negocio.colorPrincipal}40`,
                }}
              >
                {/* Shimmer effect */}
                <div className="absolute inset-0 overflow-hidden rounded-2xl">
                  <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000" />
                </div>

                <div className="relative flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center">
                    <ShoppingBag className="h-4.5 w-4.5" />
                  </div>
                  <div className="text-left">
                    <span className="text-sm font-extrabold block leading-tight">
                      {totalItems} {totalItems === 1 ? "producto" : "productos"}
                    </span>
                    <span className="text-[11px] text-white/70 font-medium flex items-center gap-1">
                      Ver carrito
                      <ChevronUp className="h-3 w-3" />
                    </span>
                  </div>
                </div>
                <div className="relative flex items-center gap-2">
                  <span className="text-lg font-extrabold">
                    {formatPrice(totalProductos)}
                  </span>
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* ===== CUSTOM SHEET DRAWER ===== */}
      {isVisible && (
        <>
          {/* Backdrop - blocks all touches from reaching background */}
          <div
            className={cn(
              "fixed inset-0 z-50 bg-black/50 transition-opacity duration-300",
              sheetOpen ? "opacity-100" : "opacity-0"
            )}
            onClick={() => handleOpenChange(false)}
            onTouchStart={(e) => {
              // Prevent scroll from propagating to background
              e.preventDefault()
              handleOpenChange(false)
            }}
          />

          {/* Sheet panel */}
          <div
            className={cn(
              "ios-keyboard-bottom fixed inset-x-0 bottom-0 z-50 max-w-lg md:max-w-2xl mx-auto transition-transform duration-300 ease-out touch-none",
              sheetOpen && !isDragging ? "translate-y-0" : !sheetOpen ? "translate-y-full" : undefined
            )}
            style={isDragging ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
          >
            <div className="bg-background rounded-t-2xl border-t border-border shadow-2xl flex flex-col h-[96dvh] ios-viewport-height overflow-hidden">
              {/* Drag handle - only this area triggers drag-to-dismiss */}
              <div
                ref={handleRef}
                className="shrink-0 flex justify-center pt-3 pb-1 cursor-grab active:cursor-grabbing touch-none"
                onTouchStart={onHandleTouchStart}
              >
                <div className="w-12 h-1.5 rounded-full bg-muted" />
              </div>

              {showSuccess || reciboInvitado ? (
                <SuccessAnimation negocioNombre={negocio.nombre} recibo={reciboInvitado} onCerrar={() => handleOpenChange(false)} />
              ) : (
                <>
                  {/* ===== HEADER ===== */}
                  <div className="shrink-0 border-b border-border px-5 pt-1 pb-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {step === "checkout" ? (
                          <button
                            onClick={() => setStep("items")}
                            disabled={isSubmitting}
                            className="p-1.5 rounded-full hover:bg-muted transition-colors disabled:opacity-50 disabled:pointer-events-none"
                          >
                            <ArrowLeft className="h-5 w-5" />
                          </button>
                        ) : (
                          <button
                            onClick={() => handleOpenChange(false)}
                            className="p-1.5 rounded-full hover:bg-muted transition-colors"
                          >
                            <X className="h-5 w-5" />
                          </button>
                        )}
                        <div>
                          <h2 className="font-extrabold text-lg leading-tight">
                            {step === "items" ? "Tu pedido" : isMesaOrder ? "Pedir a la mesa" : "Confirmar pedido"}
                          </h2>
                          <p className="text-xs text-muted-foreground">
                            {negocio.nombre}
                            {isMesaOrder && mesaNumero ? ` · Mesa ${mesaNumero}` : ""}
                          </p>
                        </div>
                      </div>
                      <Badge variant="secondary" className="text-xs font-bold rounded-lg">
                        {totalItems} item{totalItems !== 1 ? "s" : ""}
                      </Badge>
                    </div>

                    {/* Step indicator */}
                    <div className="flex mt-3 gap-1.5">
                      <div
                        className="h-1 rounded-full flex-1 transition-all duration-500"
                        style={{ backgroundColor: negocio.colorPrincipal }}
                      />
                      <div
                        className={cn(
                          "h-1 rounded-full flex-1 transition-all duration-500",
                          step === "checkout" ? "" : "bg-muted"
                        )}
                        style={
                          step === "checkout"
                            ? { backgroundColor: negocio.colorPrincipal }
                            : undefined
                        }
                      />
                    </div>
                  </div>

                  {/* ===== CONTENT - scrollable ===== */}
                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
                    {step === "items" ? (
                      <CartItemsStep
                        items={items}
                        negocio={negocio}
                        onRemove={removeItem}
                        onUpdateQuantity={updateQuantity}
                        disabled={isSubmitting}
                        stockIssues={stockIssues}
                        canIncrease={(item) =>
                          (unidadesAgregables(stockAvailability, items, item.productoId, item.varianteId) ?? 1) >= 1
                        }
                      />
                    ) : (
                      <>
                        {ofreceInvitado && (
                          <div className="px-4 mb-4 space-y-3">
                            <div className="grid grid-cols-2 gap-2">
                              <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => onRequireAuth?.()}>
                                Iniciar sesión
                              </Button>
                              <Button type="button" variant={eligeInvitado ? "default" : "outline"} disabled={isSubmitting} onClick={() => {
                                if (!navegadorAdmiteCompraInvitada()) return toast.info(NAVEGADOR_COMPRA_INVITADA_NO_COMPATIBLE)
                                setEligeInvitado(true)
                                void recuperarBorradorCompraInvitada(carritoInvitado).then(restaurarBorradorInvitado).catch(() => {})
                              }}>
                                Como invitado
                              </Button>
                            </div>
                            {eligeInvitado && (
                              <label className="block text-sm font-medium">
                                Nombre o alias
                                <input className="mt-1 w-full rounded-md border bg-background px-3 py-2" value={aliasInvitado}
                                  autoComplete="nickname" maxLength={MAX_ALIAS_INVITADO} disabled={isSubmitting}
                                  onChange={e => { marcarEdicionInvitada(); setAliasInvitado(e.target.value) }} />
                              </label>
                            )}
                            {puedeRestablecerInvitado && (
                              <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => {
                                setIsSubmitting(true)
                                void restablecerSesionInvitadaCaducada(carritoInvitado)
                                  .then(() => setPuedeRestablecerInvitado(false))
                                  .catch(error => toast.error(error instanceof Error ? error.message : "No pudimos restablecer la sesión."))
                                  .finally(() => setIsSubmitting(false))
                              }}>Restablecer sesión invitada</Button>
                            )}
                          </div>
                        )}
                      <CartCheckoutStep
                        negocio={negocio}
                        metodoEntrega={metodoEntrega}
                        setMetodoEntrega={setMetodoEntrega}
                        metodoPago={metodoPago}
                        setMetodoPago={value => { if (value !== metodoPago) marcarEdicionInvitada(); setMetodoPago(value) }}
                        notas={notas}
                        setNotas={value => { if (value !== notas) marcarEdicionInvitada(); setNotas(value) }}
                        etiquetaDelivery={etiquetaDelivery}
                        deliveryAddress={direccionGuardada}
                        ubicacionInvitada={compraComoInvitado && (
                          <UbicacionInvitadaCheckout posicion={posicionInvitada} error={errorPosicion} capturando={capturandoPosicion}
                            delivery={metodoEntrega === "domicilio"} direccion={direccionInvitada} referencia={referenciaInvitada}
                            disabled={isSubmitting || intentoPorResolver} onCapturar={capturarPosicionInvitada}
                            onReferencia={setReferenciaInvitada} onIniciarSesion={onRequireAuth} />
                        )}
                        isMesaOrder={isMesaOrder}
                        mesaNumero={mesaNumero}
                        deliveryZoneInfo={deliveryZoneInfo}
                        isOutsideDeliveryZone={isOutsideDeliveryZone ?? false}
                        checkingZone={checkingZone}
                        deliveryUnavailable={deliveryUnavailable}
                        cotizacionEstado={cotizacion.estado}
                        onReintentarCotizacion={reintentarCotizacion}
                        disabled={isSubmitting}
                      />
                      </>
                    )}
                  </div>

                  {/* ===== FOOTER (fixed at bottom) ===== */}
                  <div className="shrink-0 border-t border-border/50 bg-card/95 backdrop-blur-md">
                    {!isMesaOrder && intentoPorResolver && (
                      <div className="px-4 pt-3 space-y-2">
                        <Button type="button" variant="outline" className="w-full" disabled={isSubmitting} onClick={verificarIntentoInvitado}>
                          {estadoInvitado === "pendiente" ? "Resolver pedido pendiente" : "Verificar último pedido invitado"}
                        </Button>
                        {estadoInvitado === "pendiente" && !canOrder && puedeReintentarCompraInvitada(carritoInvitado) && (
                          <Button type="button" variant="outline" className="w-full" disabled={isSubmitting} onClick={reintentarEnvioInvitado}>
                            Reintentar el mismo envío
                          </Button>
                        )}
                        {estadoInvitado === "confirmado" && huboCambiosTrasCompraInvitada(carritoInvitado) ? (
                          <Button type="button" variant="ghost" className="w-full" disabled={isSubmitting} onClick={() => {
                            useCartStore.getState().separarCarritoConfirmado(carritoInvitado)
                          }}>Usar los cambios en otro pedido</Button>
                        ) : estadoInvitado !== "pendiente" || canOrder ? (
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button type="button" variant="ghost" className="w-full" disabled={isSubmitting}>Vaciar carrito para otro pedido</Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>¿Vaciar el carrito actual?</AlertDialogTitle>
                                <AlertDialogDescription>Esto conserva el intento anterior y no cancela el pedido si se confirmó. Evitá volver a cargar el mismo pedido.</AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Volver</AlertDialogCancel>
                                <AlertDialogAction onClick={clearCart}>Vaciar carrito</AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        ) : null}
                      </div>
                    )}
                    {step === "items" ? (
                      <div className="p-4 space-y-3">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground flex items-center gap-1.5">
                            <Receipt className="h-3.5 w-3.5" />
                            Subtotal
                          </span>
                          <span className="font-bold">{formatPrice(totalProductos)}</span>
                        </div>
                        {pedidosOnlineSuspendidos ? (
                          <div className="w-full h-13 py-3.5 rounded-2xl font-bold text-sm text-center bg-muted text-muted-foreground flex items-center justify-center gap-2 px-3">
                            <X className="h-4 w-4 shrink-0" />
                            Pedidos online no disponibles por el momento
                          </div>
                        ) : !isOpen ? (
                          <div className="w-full h-13 py-3.5 rounded-2xl font-bold text-base text-center bg-muted text-muted-foreground flex items-center justify-center gap-2">
                            <Clock className="h-4 w-4" />
                            Local cerrado
                          </div>
                        ) : (
                          <Button
                            onClick={() => {
                              if (!ofreceInvitado && !canOrder && onRequireAuth) {
                                if (!onRequireAuth()) return
                              }
                              if (!ofreceInvitado && !canOrder && onRequireLocation) {
                                if (!onRequireLocation()) return
                              }
                              if (hasStockIssues) {
                                toast.error("Revisá tu carrito antes de continuar")
                                return
                              }
                              setStep("checkout")
                            }}
                            className="w-full h-13 py-3.5 rounded-2xl font-bold text-white text-base shadow-lg transition-all hover:brightness-105 active:scale-[0.98]"
                            style={{
                              backgroundColor: negocio.colorPrincipal,
                              boxShadow: `0 6px 24px ${negocio.colorPrincipal}35`,
                            }}
                            disabled={items.length === 0 || hasStockIssues}
                          >
                            {isMesaOrder && mesaNumero
                              ? `Pedir a la mesa ${mesaNumero} · ${formatPrice(totalProductos)}`
                              : `Continuar · ${formatPrice(totalProductos)}`
                            }
                          </Button>
                        )}
                      </div>
                    ) : (
                      <div className="p-4 space-y-3">
                        <div className="space-y-1 text-sm">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Subtotal</span>
                            <span>{formatPrice(totalProductos)}</span>
                          </div>
                          {!isMesaOrder && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Servicio</span>
                              <span>{formatPrice(tarifaServicio)}</span>
                            </div>
                          )}
                          {metodoEntrega === "domicilio" && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">
                                Delivery
                              </span>
                              <span>{etiquetaDelivery}</span>
                            </div>
                          )}
                          <Separator />
                          <div className="flex justify-between font-extrabold text-base pt-1">
                            <span>Total</span>
                            <span style={{ color: negocio.colorPrincipal }}>
                              {requiereCotizacionDelivery && !cotizacionDeliveryValida ? "A confirmar" : formatPrice(finalTotal)}
                            </span>
                          </div>
                        </div>
                        {!isMesaOrder && !pedidosOnlineSuspendidos && requiereLecturaGpsCobertura({ metodoEntrega, cobertura: negocio.cobertura }) && (
                          <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                            <MapPin className="h-3 w-3 shrink-0" />
                            Al confirmar vamos a verificar tu ubicación actual.
                          </p>
                        )}
                        {pedidosOnlineSuspendidos ? (
                          <div className="w-full h-13 py-3.5 rounded-2xl font-bold text-sm text-center bg-muted text-muted-foreground flex items-center justify-center gap-2 px-3">
                            <X className="h-4 w-4 shrink-0" />
                            Pedidos online no disponibles por el momento
                          </div>
                        ) : !isOpen ? (
                          <div className="w-full h-13 py-3.5 rounded-2xl font-bold text-base text-center bg-muted text-muted-foreground flex items-center justify-center gap-2">
                            <Clock className="h-4 w-4" />
                            Local cerrado
                          </div>
                        ) : isOutsideDeliveryZone && metodoEntrega === "domicilio" ? (
                          <div className="w-full h-13 py-3.5 rounded-2xl font-bold text-base text-center bg-destructive/10 text-destructive flex items-center justify-center gap-2">
                            <X className="h-4 w-4" />
                            Fuera de zona de delivery
                          </div>
                        ) : requiereCotizacionDelivery && cotizacion.estado === "no_disponible" ? (
                          <div className="w-full h-13 py-3.5 rounded-2xl font-bold text-base text-center bg-destructive/10 text-destructive flex items-center justify-center gap-2">
                            <X className="h-4 w-4" />
                            Delivery no disponible
                          </div>
                        ) : requiereCotizacionDelivery && cotizacion.estado === "error" ? (
                          <Button
                            onClick={reintentarCotizacion}
                            variant="outline"
                            className="w-full h-13 py-3.5 rounded-2xl font-bold text-base"
                          >
                            Reintentar cálculo del delivery
                          </Button>
                        ) : requiereCotizacionDelivery && !cotizacionDeliveryValida ? (
                          <div role="status" className="w-full h-13 py-3.5 rounded-2xl font-bold text-base text-center bg-muted text-muted-foreground flex items-center justify-center gap-2">
                            {destinoDelivery ? (
                              <>
                                <span className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                                Calculando costo de delivery…
                              </>
                            ) : "Obtené tu ubicación para cotizar"}
                          </div>
                        ) : (
                          <Button
                            onClick={handleCheckout}
                            disabled={isSubmitting || (!isMesaOrder && intentoPorResolver) || (ofreceInvitado &&
                              (!eligeInvitado || !leerAliasInvitado(aliasInvitado) || !posicionInvitada || capturandoPosicion || faltaReferenciaInvitada))}
                            className="w-full h-13 py-3.5 rounded-2xl font-bold text-white text-base shadow-lg transition-all hover:brightness-105 active:scale-[0.98]"
                            style={{
                              backgroundColor: negocio.colorPrincipal,
                              boxShadow: `0 6px 24px ${negocio.colorPrincipal}35`,
                            }}
                          >
                            {isSubmitting ? (
                              <span className="flex items-center gap-2">
                                <span className="animate-spin">
                                  <Sparkles className="h-5 w-5" />
                                </span>
                                Procesando...
                              </span>
                            ) : (
                              isMesaOrder
                                ? `Confirmar pedido · Mesa ${mesaNumero}`
                                : `Confirmar pedido · ${formatPrice(finalTotal)}`
                            )}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}


    </>
  )
}

// ============================================
// Success Animation
// ============================================
function SuccessAnimation({ negocioNombre, recibo, onCerrar }: { negocioNombre: string; recibo: ReciboInvitado | null; onCerrar: () => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center py-16 px-6">
      <div
        className="w-24 h-24 rounded-full bg-emerald-500 flex items-center justify-center mb-6 shadow-xl shadow-emerald-500/30 animate-in zoom-in duration-300"
      >
        <Check className="h-12 w-12 text-white" strokeWidth={3} />
      </div>
      <h2
        className="text-2xl font-extrabold mb-2 animate-in fade-in slide-in-from-bottom-2 duration-300"
      >
        ¡Pedido confirmado!
      </h2>
      <p
        className="text-muted-foreground text-sm animate-in fade-in slide-in-from-bottom-2 duration-300 delay-150"
      >
        {negocioNombre} ya lo recibió
      </p>
      {recibo ? (
        <div className="mt-4 space-y-3 text-center">
          <p className="font-semibold">Pedido {recibo.codigo} · {formatPrice(recibo.total)}</p>
          {/* T7-F19-C5 (D-C5-1): clave de recuperación opcional desde el recibo. */}
          {recibo.pedidoId ? <div className="text-left"><ClaveRecuperacionPedido pedidoId={recibo.pedidoId} /></div> : null}
          <Button type="button" onClick={onCerrar}>Cerrar</Button>
        </div>
      ) : null}
    </div>
  )
}

// ============================================
// Cart Items Step
// ============================================
/**
 * P2-T56-R3A-I4: aviso de carrito desactualizado. Identifica cada producto
 * afectado sin mostrar cantidades exactas de stock.
 */
export function CartStockWarning({ issues }: { issues: ReadonlyArray<CartStockIssue> }) {
  if (issues.length === 0) return null
  return (
    <div
      role="alert"
      data-testid="cart-stock-warning"
      className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p className="font-bold">Tu carrito necesita cambios</p>
      <p className="mt-0.5">Corregí estos productos para poder continuar:</p>
      <ul className="mt-1.5 space-y-0.5">
        {issues.map((issue) => (
          <li key={`${issue.productoId}::${issue.varianteId ?? ""}`}>
            <span className="font-semibold">{issue.nombre}</span>
            {" — "}
            {issue.tipo === "SIN_STOCK" ? "sin stock: quitalo del carrito" : "no hay suficientes unidades: reducí la cantidad"}
          </li>
        ))}
      </ul>
    </div>
  )
}

function CartItemsStep({
  items,
  negocio,
  onRemove,
  onUpdateQuantity,
  disabled,
  stockIssues = [],
  canIncrease,
}: {
  items: CartItem[]
  negocio: NegocioAPI
  onRemove: (key: string) => void
  onUpdateQuantity: (key: string, cantidad: number) => void
  disabled?: boolean
  stockIssues?: ReadonlyArray<CartStockIssue>
  canIncrease?: (item: CartItem) => boolean
}) {
  if (items.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-12">
        <div
          className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-4 animate-in zoom-in duration-300"
        >
          <ShoppingBag className="h-10 w-10 text-muted-foreground" />
        </div>
        <h3 className="font-bold text-lg">Tu carrito está vacío</h3>
        <p className="text-sm text-muted-foreground mt-1 text-center">
          Agregá productos desde el menú para empezar
        </p>
      </div>
    )
  }

  return (
    <div className="px-4 py-3 space-y-2.5">
      <CartStockWarning issues={stockIssues} />
      {items.map((item, idx) => (
        <CartItemCard
          key={item.key}
          item={item}
          negocio={negocio}
          onRemove={() => onRemove(item.key)}
          onUpdateQuantity={(qty) => onUpdateQuantity(item.key, qty)}
          index={idx}
          disabled={disabled}
          stockIssue={stockIssues.find((issue) => issue.itemKeys.includes(item.key)) ?? null}
          canIncrease={canIncrease ? canIncrease(item) : true}
        />
      ))}
    </div>
  )
}

// ============================================
// Cart Item Card
// ============================================
function CartItemCard({
  item,
  negocio,
  onRemove,
  onUpdateQuantity,
  index,
  disabled,
  stockIssue = null,
  canIncrease = true,
}: {
  item: CartItem
  negocio: NegocioAPI
  onRemove: () => void
  onUpdateQuantity: (qty: number) => void
  index: number
  disabled?: boolean
  stockIssue?: CartStockIssue | null
  canIncrease?: boolean
}) {
  const [isRemoving, setIsRemoving] = useState(false)

  const itemTotalPrice = useMemo(() => {
    const agregadosTotal = item.agregados.reduce((s, a) => s + a.precio, 0)
    // OWN-PRODUCT-OPTION-PRICES-R1: seccionesPrecios values already have
    // quantity multiplied in — sum directly, same as agregados.
    const seccionesTotal = Object.values(item.seccionesPrecios ?? {}).reduce((s, p) => s + p, 0)
    return (item.precio + agregadosTotal + seccionesTotal) * item.cantidad
  }, [item.precio, item.agregados, item.seccionesPrecios, item.cantidad])

  const handleRemove = () => {
    setIsRemoving(true)
    setTimeout(() => onRemove(), 200)
  }

  // Collect all detail chips
  const details: string[] = []
  if (item.varianteNombre) details.push(item.varianteNombre)
  if (item.talle) details.push(`Talle: ${item.talle}`)
  if (item.color) details.push(`Color: ${item.color}`)
  item.agregados.forEach((a) => details.push(`+ ${a.nombre}`))
  // OWN-PRODUCT-OPTION-PRICES-R1 §47: zero-price options show no
  // suffix at all — only a positive delta from item.seccionesPrecios
  // (already quantity-multiplied) gets appended, formatted the same way
  // as every other price on this page.
  const seccionPriceSuffix = (sectionName: string, optionName: string): string => {
    const precio = item.seccionesPrecios?.[`${sectionName}::${optionName}`]
    return precio && precio > 0 ? ` ${formatOptionalPriceDelta(precio, formatPrice)}` : ""
  }
  Object.entries(item.secciones).forEach(([k, v]) => {
    if (!v) return
    if (typeof v === "string") {
      details.push(`${k}: ${v}${seccionPriceSuffix(k, v)}`)
    } else {
      // Multi-select: { optionName: quantity }
      const parts = Object.entries(v as Record<string, number>)
        .filter(([, qty]) => qty > 0)
        .map(([opt, qty]) => `${qty > 1 ? `${opt} x${qty}` : opt}${seccionPriceSuffix(k, opt)}`)
      if (parts.length > 0) details.push(`${k}: ${parts.join(", ")}`)
    }
  })
  item.ingredientesQuitados.forEach((ing) => details.push(`Sin ${ing}`))

  return (
    <div
      className={cn(
        "rounded-2xl bg-card border border-border/60 p-3.5 shadow-sm transition-all duration-200",
        stockIssue && "border-amber-400 dark:border-amber-700",
        isRemoving && "opacity-0 -translate-x-24 scale-90"
      )}
    >
      <div className="flex gap-3">
        {/* Product icon */}
        <div
          className="w-14 h-14 rounded-xl shrink-0 flex items-center justify-center"
          style={{
            background: `linear-gradient(135deg, ${negocio.colorPrincipal}18, ${negocio.colorPrincipal}08)`,
          }}
        >
          <RubroIcono rubro={negocio.rubro} className="h-6 w-6 opacity-30" strokeWidth={1.5} />
        </div>

        {/* Item info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h4 className="font-bold text-sm leading-tight">{item.nombre}</h4>
            <button
              onClick={handleRemove}
              disabled={disabled}
              className="p-1 rounded-full hover:bg-red-50 dark:hover:bg-red-950/30 text-muted-foreground hover:text-red-500 transition-colors shrink-0 disabled:opacity-40 disabled:pointer-events-none"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Detail chips */}
          {details.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {details.map((d, i) => (
                <span
                  key={i}
                  className="text-[10px] bg-muted/80 px-1.5 py-0.5 rounded-md text-muted-foreground"
                >
                  {d}
                </span>
              ))}
            </div>
          )}

          {/* P2-T56-R3A-I4: marca de disponibilidad (sin cantidades exactas) */}
          {stockIssue && (
            <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              {stockIssue.tipo === "SIN_STOCK" ? "Sin stock" : STOCK_LIMIT_MESSAGE}
            </p>
          )}

          {/* Notes */}
          {item.notas && (
            <div className="flex items-center gap-1 mt-1">
              <Pencil className="h-2.5 w-2.5 text-muted-foreground" />
              <span className="text-[10px] text-muted-foreground italic truncate">
                {item.notas}
              </span>
            </div>
          )}

          {/* Quantity controls & price */}
          <div className="flex items-center justify-between mt-2.5">
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => {
                  if (item.cantidad <= 1) {
                    handleRemove()
                  } else {
                    onUpdateQuantity(item.cantidad - 1)
                  }
                }}
                disabled={disabled}
                className="w-8 h-8 rounded-xl border border-border flex items-center justify-center hover:bg-muted transition-colors active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
              >
                {item.cantidad <= 1 ? (
                  <Trash2 className="h-3.5 w-3.5 text-red-400" />
                ) : (
                  <Minus className="h-3.5 w-3.5" />
                )}
              </button>
              <span
                className="font-bold text-sm w-8 text-center tabular-nums"
              >
                {item.cantidad}
              </span>
              <button
                onClick={() => {
                  // P2-T56-R3A-I4: no superar el disponible publicado.
                  if (!canIncrease) {
                    toast.error(STOCK_LIMIT_MESSAGE)
                    return
                  }
                  onUpdateQuantity(item.cantidad + 1)
                }}
                aria-disabled={!canIncrease}
                disabled={disabled}
                className="w-8 h-8 rounded-xl border border-border flex items-center justify-center hover:bg-muted transition-colors active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <span
              className="font-extrabold text-sm"
              style={{ color: negocio.colorPrincipal }}
            >
              {formatPrice(itemTotalPrice)}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

// ============================================
// Cart Checkout Step
// ============================================
function CartCheckoutStep({
  negocio,
  metodoEntrega,
  setMetodoEntrega,
  metodoPago,
  setMetodoPago,
  notas,
  setNotas,
  etiquetaDelivery,
  deliveryAddress,
  ubicacionInvitada,
  isMesaOrder,
  mesaNumero,
  deliveryZoneInfo,
  isOutsideDeliveryZone,
  checkingZone,
  deliveryUnavailable = false,
  cotizacionEstado,
  onReintentarCotizacion,
  disabled,
}: {
  negocio: NegocioAPI
  metodoEntrega: "retiro" | "domicilio" | "mesa"
  setMetodoEntrega: (v: "retiro" | "domicilio" | "mesa") => void
  metodoPago: "efectivo" | "transferencia"
  setMetodoPago: (v: "efectivo" | "transferencia") => void
  notas: string
  setNotas: (v: string) => void
  /** Texto del costo de delivery según la cotización vigente (etiquetaPrecioDelivery). */
  etiquetaDelivery: string
  deliveryAddress: DeliveryAddress | null
  ubicacionInvitada?: React.ReactNode
  isMesaOrder?: boolean
  mesaNumero?: number | null
  deliveryZoneInfo: {
    checked: boolean
    delivery: boolean
    precioDelivery: number
    zonaNombre: string | null
    reason: string | null
    mode: string | null
  } | null
  isOutsideDeliveryZone: boolean
  checkingZone: boolean
  deliveryUnavailable?: boolean
  cotizacionEstado?: EstadoCotizacionDelivery["estado"]
  onReintentarCotizacion?: () => void
  disabled?: boolean
}) {
  // El invitado conserva Delivery para poder corregir su dirección. Para el
  // cliente registrado se mantiene el selector de métodos anterior.
  const showRetiroButton = negocio.retiroHabilitado !== false
  const showDeliveryButton = negocio.ofreceDelivery && (!!ubicacionInvitada || !showRetiroButton || !deliveryUnavailable)
  const hayDestino = !!ubicacionInvitada || deliveryAddress !== null
  const visibleMethodCount = (showRetiroButton ? 1 : 0) + (showDeliveryButton ? 1 : 0)

  return (
    <div className="px-4 py-4 space-y-5">
      {/* ===== DELIVERY METHOD ===== */}
      {isMesaOrder ? (
        <section>
          <div
            className="p-4 rounded-2xl border-2 flex items-center gap-3"
            style={{
              borderColor: `${negocio.colorPrincipal}40`,
              backgroundColor: `${negocio.colorPrincipal}08`,
            }}
          >
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center"
              style={{ backgroundColor: `${negocio.colorPrincipal}15` }}
            >
              <Armchair
                className="h-5 w-5"
                style={{ color: negocio.colorPrincipal }}
              />
            </div>
            <div>
              <p className="font-bold text-sm">
                Pedido para Mesa {mesaNumero ?? ""}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Te serviremos en esta mesa
              </p>
            </div>
          </div>
        </section>
      ) : (
      <section>
        <h3 className="font-bold text-sm mb-3 flex items-center gap-2">
          Método de entrega
        </h3>
        <div className={cn("grid gap-2.5", visibleMethodCount >= 2 ? "grid-cols-2" : "grid-cols-1")}>
          {showRetiroButton && (
          <button
            onClick={() => setMetodoEntrega("retiro")}
            disabled={disabled}
            className={cn(
              "relative flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none",
              metodoEntrega === "retiro"
                ? "border-foreground shadow-md"
                : "border-border bg-card hover:border-foreground/20"
            )}
            style={
              metodoEntrega === "retiro"
                ? { borderColor: negocio.colorPrincipal, backgroundColor: `${negocio.colorPrincipal}08`, boxShadow: `0 4px 14px ${negocio.colorPrincipal}15` }
                : undefined
            }
          >
            <div
              className={cn(
                "w-10 h-10 rounded-xl flex items-center justify-center transition-colors",
                metodoEntrega === "retiro" ? "bg-foreground/10" : "bg-muted"
              )}
              style={
                metodoEntrega === "retiro"
                  ? { backgroundColor: `${negocio.colorPrincipal}15` }
                  : undefined
              }
            >
              <Store
                className="h-5 w-5"
                style={
                  metodoEntrega === "retiro"
                    ? { color: negocio.colorPrincipal }
                    : undefined
                }
              />
            </div>
            <span
              className={cn(
                "font-bold text-sm",
                metodoEntrega === "retiro" ? "text-foreground" : "text-muted-foreground"
              )}
            >
              Retiro en local
            </span>
            <span className="text-[10px] text-muted-foreground">Gratis</span>
            {metodoEntrega === "retiro" && (
              <div
                className="absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center animate-in zoom-in duration-200"
                style={{ backgroundColor: negocio.colorPrincipal }}
              >
                <Check className="h-3 w-3 text-white" strokeWidth={3} />
              </div>
            )}
          </button>
          )}

          {showDeliveryButton && (
            <button
              onClick={() => setMetodoEntrega("domicilio")}
              disabled={disabled}
              className={cn(
                "relative flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none",
                metodoEntrega === "domicilio"
                  ? "border-foreground shadow-md"
                  : "border-border bg-card hover:border-foreground/20"
              )}
              style={
                metodoEntrega === "domicilio"
                  ? { borderColor: negocio.colorPrincipal, backgroundColor: `${negocio.colorPrincipal}08`, boxShadow: `0 4px 14px ${negocio.colorPrincipal}15` }
                  : undefined
              }
            >
              <div
                className={cn(
                  "w-10 h-10 rounded-xl flex items-center justify-center transition-colors",
                  metodoEntrega === "domicilio" ? "bg-foreground/10" : "bg-muted"
                )}
                style={
                  metodoEntrega === "domicilio"
                    ? { backgroundColor: `${negocio.colorPrincipal}15` }
                    : undefined
                }
              >
                <Bike
                  className="h-5 w-5"
                  style={
                    metodoEntrega === "domicilio"
                      ? { color: negocio.colorPrincipal }
                      : undefined
                  }
                />
              </div>
              <span
                className={cn(
                  "font-bold text-sm",
                  metodoEntrega === "domicilio" ? "text-foreground" : "text-muted-foreground"
                )}
              >
                Delivery
              </span>
              <span className="text-[10px] text-muted-foreground">
                {etiquetaDelivery}
                {!deliveryUnavailable && <> · ~{negocio.tiempoEntrega} min</>}
              </span>
              {metodoEntrega === "domicilio" && (
                <div
                  className="absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center animate-in zoom-in duration-200"
                  style={{ backgroundColor: negocio.colorPrincipal }}
                >
                  <Check className="h-3 w-3 text-white" strokeWidth={3} />
                </div>
              )}
            </button>
          )}
        </div>

        {/* Outside zone notice — delivery not available */}
        {deliveryUnavailable && (
          <div className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
            <Store className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
              {cotizacionEstado === "no_disponible"
                ? showRetiroButton
                  ? "El delivery no está disponible en este momento. Podés retirar en local."
                  : "El delivery no está disponible en este momento."
                : showRetiroButton
                  ? "Tu ubicación está fuera de la zona de delivery. Solo podés retirar en local."
                  : "El delivery no está disponible para esta ubicación."}
            </p>
          </div>
        )}

        {ubicacionInvitada}
        {metodoEntrega === "domicilio" && (
          <>
          {!ubicacionInvitada && <div
            className={cn(
              "w-full mt-3 flex items-center gap-3 p-3.5 rounded-2xl text-left animate-in fade-in slide-in-from-top-1 duration-200",
              isOutsideDeliveryZone
                ? "border-2 border-destructive/40 bg-destructive/5"
                : deliveryAddress
                  ? "border-2 border-primary/20 bg-primary/5"
                  : "border-2 border-dashed border-border bg-muted/30"
            )}
          >
            <div className={cn(
              "w-9 h-9 rounded-xl flex items-center justify-center shrink-0",
              isOutsideDeliveryZone ? "bg-destructive/10" : "bg-primary/10"
            )}>
              {checkingZone ? (
                <span className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              ) : isOutsideDeliveryZone ? (
                <X className="h-4 w-4 text-destructive" />
              ) : (
                <MapPin className="h-4 w-4 text-primary" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              {deliveryAddress ? (
                <>
                  <p className={cn("text-sm font-semibold truncate", isOutsideDeliveryZone && "text-destructive")}>
                    {deliveryAddress.alias || deliveryAddress.direccion || "Ubicación seleccionada"}
                  </p>
                  {deliveryAddress.referencia && (
                    <p className="text-[10px] text-muted-foreground truncate">
                      {deliveryAddress.referencia}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold">Sin dirección de entrega</p>
                  <p className="text-[10px] text-muted-foreground">
                    Volvé al inicio para setear tu ubicación
                  </p>
                </>
              )}
            </div>
          </div>}

          {/* Zone info / warning */}
          {hayDestino && deliveryZoneInfo?.checked && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="mt-2"
            >
              {isOutsideDeliveryZone ? (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-destructive/5 border border-destructive/20">
                  <X className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-destructive">
                      Fuera de la zona de delivery
                    </p>
                    <p className="text-[11px] text-destructive/70 mt-0.5">
                      {ubicacionInvitada
                        ? "Podés actualizar la lectura de tu dispositivo o iniciar sesión para usar otra dirección."
                        : showRetiroButton
                        ? "Tu ubicación no está dentro de las zonas de cobertura. Elegí retirar en local o cambiá tu dirección desde el inicio."
                        : "Tu ubicación no está dentro de las zonas de cobertura. Cambiá tu dirección desde el inicio para continuar."}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800">
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    Delivery: {deliveryZoneInfo.precioDelivery > 0 ? formatPrice(deliveryZoneInfo.precioDelivery) : "Gratis"}
                  </p>
                </div>
              )}
            </motion.div>
          )}

          {/* Checking zone loading */}
          {hayDestino && checkingZone && (
            <div className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-muted/50">
              <span className="h-3.5 w-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              <p className="text-[11px] text-muted-foreground">Verificando zona de delivery...</p>
            </div>
          )}

          {/* T7-F18-A (F-T7-25): error al cotizar — nunca se asume cobertura ni precio */}
          {hayDestino && cotizacionEstado === "error" && (
            <div className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-destructive/5 border border-destructive/20">
              <X className="h-3.5 w-3.5 text-destructive shrink-0" />
              <p className="flex-1 text-[11px] font-medium text-destructive">No pudimos calcular el costo del delivery.</p>
              {onReintentarCotizacion && (
                <button
                  type="button"
                  onClick={onReintentarCotizacion}
                  disabled={disabled}
                  className="text-[11px] font-semibold text-primary underline-offset-2 hover:underline"
                >
                  Reintentar
                </button>
              )}
            </div>
          )}
          </>
        )}
      </section>
      )}

      {/* Business location for retiro orders */}
      {metodoEntrega === "retiro" && negocio.lat && negocio.lng && (
        <section>
          <a
            href={`https://www.google.com/maps?q=${negocio.lat},${negocio.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center gap-3 p-3.5 rounded-2xl text-left border-2 border-primary/20 bg-primary/5 hover:bg-primary/10 transition-colors"
          >
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-primary/10">
              <MapPin className="h-4 w-4 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold">Ver ubicación del local</p>
              <p className="text-[10px] text-muted-foreground">
                Tocá para abrir en Google Maps
              </p>
            </div>
            <ExternalLink className="h-4 w-4 text-muted-foreground shrink-0" />
          </a>
        </section>
      )}
      {/* ===== PAYMENT METHOD ===== */}
      {!isMesaOrder && <section>
        <h3 className="font-bold text-sm mb-3">Método de pago</h3>
        <div className="grid grid-cols-2 gap-2.5">
          <button
            onClick={() => setMetodoPago("efectivo")}
            disabled={disabled}
            className={cn(
              "relative flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none",
              metodoPago === "efectivo"
                ? "border-emerald-500 shadow-md bg-emerald-50/50 dark:bg-emerald-950/20"
                : "border-border bg-card hover:border-emerald-200 dark:hover:border-emerald-900"
            )}
          >
            <div
              className={cn(
                "w-10 h-10 rounded-xl flex items-center justify-center",
                metodoPago === "efectivo" ? "bg-emerald-500/10" : "bg-muted"
              )}
            >
              <Banknote
                className={cn(
                  "h-5 w-5",
                  metodoPago === "efectivo" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
                )}
              />
            </div>
            <span className={cn(
              "font-bold text-sm",
              metodoPago === "efectivo"
                ? "text-emerald-700 dark:text-emerald-300"
                : "text-muted-foreground"
            )}>
              Efectivo
            </span>
            {metodoPago === "efectivo" && (
              <div
                className="absolute top-2 right-2 w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center animate-in zoom-in duration-200"
              >
                <Check className="h-3 w-3 text-white" strokeWidth={3} />
              </div>
            )}
          </button>

          {negocio.aceptaTransferencia && (
            <button
              onClick={() => setMetodoPago("transferencia")}
              disabled={disabled}
              className={cn(
                "relative flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none",
                metodoPago === "transferencia"
                  ? "border-sky-500 shadow-md bg-sky-50/50 dark:bg-sky-950/20"
                  : "border-border bg-card hover:border-sky-200 dark:hover:border-sky-900"
              )}
            >
              <div
                className={cn(
                  "w-10 h-10 rounded-xl flex items-center justify-center",
                  metodoPago === "transferencia" ? "bg-sky-500/10" : "bg-muted"
                )}
              >
                <CreditCard
                  className={cn(
                    "h-5 w-5",
                    metodoPago === "transferencia" ? "text-sky-600 dark:text-sky-400" : "text-muted-foreground"
                  )}
                />
              </div>
              <span className={cn(
                "font-bold text-sm",
                metodoPago === "transferencia"
                  ? "text-sky-700 dark:text-sky-300"
                  : "text-muted-foreground"
              )}>
                Transferencia
              </span>
              {metodoPago === "transferencia" && (
                <div
                  className="absolute top-2 right-2 w-5 h-5 rounded-full bg-sky-500 flex items-center justify-center animate-in zoom-in duration-200"
                >
                  <Check className="h-3 w-3 text-white" strokeWidth={3} />
                </div>
              )}
            </button>
          )}
        </div>

        {/* Transfer alias */}
        {metodoPago === "transferencia" && negocio.aliasBancario && (
          <div
            className="mt-3 p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-900 animate-in fade-in slide-in-from-top-1 duration-200"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                  Alias bancario
                </p>
                <p className="text-sm font-bold text-sky-800 dark:text-sky-200 mt-0.5">
                  {negocio.aliasBancario}
                </p>
              </div>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(negocio.aliasBancario)
                  toast.success("Alias copiado al portapapeles")
                }}
                className="px-3 py-1.5 rounded-lg bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-200 dark:hover:bg-sky-900 transition-colors"
              >
                Copiar
              </button>
            </div>
            <p className="text-[10px] text-sky-600/70 dark:text-sky-400/70 mt-2">
              Enviá el comprobante por el chat de la app al confirmar tu pedido
            </p>
          </div>
        )}
      </section>}

      {/* ===== ORDER NOTES ===== */}
      <section>
        <h3 className="font-bold text-sm mb-3">Notas del pedido</h3>
        <div className="relative">
          <textarea
            value={notas}
            onChange={(e) => setNotas(e.target.value.slice(0, 200))}
            placeholder="Instrucciones especiales, alergias, sin cebolla..."
            disabled={disabled}
            className="w-full min-h-[80px] p-4 rounded-2xl border-2 border-border bg-card text-sm resize-none focus:outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/10 transition-all placeholder:text-muted-foreground/60 disabled:opacity-50 disabled:cursor-not-allowed"
            rows={3}
          />
          <span className="absolute bottom-3 right-3 text-[10px] text-muted-foreground/50">
            {notas.length}/200
          </span>
        </div>
      </section>
    </div>
  )
}
