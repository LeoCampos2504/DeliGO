"use client"

import { useState, useCallback, useEffect, useMemo } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { motion, AnimatePresence } from "framer-motion"
import {
  UtensilsCrossed,
  Plus,
  Trash2,
  QrCode,
  Check,
  Loader2,
  Users,
  Link2,
  Power,
  PowerOff,
  X,
  UserPlus,
  Download,
  Clock,
  Flame,
  CheckCircle2,
  Armchair,
  Pencil,
  ChevronRight,
  CircleDot,
  AlertCircle,
  MapPin,
  Copy,
  RefreshCw,
  TrendingUp,
  UserCheck,
  BarChart3,
  DollarSign,
  ShoppingBag,
  Calendar,
  ClipboardList,
  MessageSquare,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerFooter,
} from "@/components/ui/drawer"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn, formatPrice } from "@/lib/utils"
import { esAreaMozoEfectiva } from "@/lib/area-operativa"
import { toast } from "sonner"
import { estadoEnlacesMesa, generarQrMesaDataUrl, MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO, nombreArchivoQrMesa, rutaEnlaceMesa, urlEnlaceMesa } from "@/lib/mesa-enlace"
import { TAB_COUNTS_KEY } from "./business-panel"
import { MesaOccupancyControl } from "@/components/operativo/mesa-occupancy-control"
import { MesaCuentaDialog } from "@/components/operativo/mesa-cuenta-dialog"
import { CancelarPedidoMesaDialog } from "@/components/operativo/cancelar-pedido-mesa-dialog"
import { getIngredientesQuitadosNombres } from "@/lib/pedido-item-personalizacion"
import { getPedidoItemVarianteNombre } from "@/lib/pedido-item-variante"
import type { CuentaMesaHistorialResult } from "@/lib/mesa-historial"
import { MesaAccountDetail } from "@/components/shared/mesa-account-detail"
import { MesaAccountTicketDialog } from "@/components/shared/mesa-account-ticket-dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Calendar as StatsDatePicker } from "@/components/ui/calendar"
import type { DateRange } from "react-day-picker"

// ============================================
// Types
// ============================================
interface Mesa {
  id: string
  numero: number
  nombre: string
  zona: string
  capacidad: number
  activa: boolean
  negocioId: string
  empleadoId: string | null
  empleado?: { id: string; nombre: string; codigo: string } | null
}

interface Empleado {
  id: string
  nombre: string
  codigo: string
  rol: string
  areaOperativa?: string
  asignacionVersion?: number
  activo: boolean
  negocioId: string
  token: string | null
  tokenMasked?: string | null
  tokenRevealed?: boolean
  cuentaOperativa?: {
    id: string
    nombre: string
    activo: boolean
    eliminado: boolean
  } | null
  displayName?: string | null
  identityLinked?: boolean
}

interface MozoInvitation {
  id: string
  empleadoObjetivoId: string | null
  empleadoNombre: string
  codePrefix: string
  expiresAt: string
  createdAt: string
  estado: "pendiente" | "vencido" | "usado" | "revocado"
}

interface GeneratedMozoInvitation extends MozoInvitation {
  codigo: string
}

interface PedidoMesa {
  id: string
  clienteNombre: string
  total: number
  estado: string
  fecha: string
  metodoEntrega: string
  mesaNumero: number | null
  notas?: string | null
  metodoPagoCuenta?: "efectivo" | "transferencia" | null
  pagoConfirmadoEnCuenta?: string | null
  items: Array<{
    id: string
    nombre: string
    cantidad: number
    precio: number
    agregados: Array<{ id?: string; nombre: string; precio: number }>
    secciones: Record<string, string | Record<string, number>>
    seccionesPrecios: Record<string, number>
    ingredientes: string[]
    /** P1-A.2A-i: puede venir en formato histórico (string[]) o estructurado — nunca se asume la forma acá, se normaliza con getIngredientesQuitadosNombres antes de renderizar. */
    ingredientesQuitados: unknown
    talle?: string
    color?: string
    /** P2-T56-R3A-P0-F1: snapshot PedidoItem.varianteNombre (null si no tiene variante). */
    varianteNombre?: string | null
  }>
}

interface NegocioSalonConfig {
  salonActivo: boolean
  empleadosActivos: boolean
  // P0-B: gate de generación de QR — viene de la misma API protegida de
  // Negocio ya usada arriba (GET /api/negocio/config), nunca de una API
  // pública. `ubicacionCalibradaEn` null = todavía sin confirmar.
  lat: number | null
  lng: number | null
  ubicacionCalibradaEn: string | null
}

interface SalonTabProps {
  negocio: {
    id: string
    slug: string
    nombre: string
    colorPrincipal: string
    /** F10-B1: only a generic business ("negocio") can assign the Caja area. */
    rubro?: string
  }
}

interface SalonStatsResumen {
  totalMesaOrders: number
  totalMesaRevenue: number
  totalAllOrders: number
  totalAllRevenue: number
}

interface SalonStatsMozo {
  id: string
  nombre: string
  codigo: string
  mesasAsignadas: number
  pedidosHoy: number
  montoHoy: number
}

interface SalonStats {
  periodo: string
  resumen: SalonStatsResumen
  mozos: SalonStatsMozo[]
}

type SubTab = "mesas" | "mozos" | "estadisticas" | "historial"

// Área operativa (configuración administrativa para la futura PWA DeliGO Operaciones).
const AREA_OPERATIVA_OPTIONS = [
  { value: "sin_asignar", label: "Sin área asignada" },
  { value: "mozo", label: "Mozo" },
  { value: "salon", label: "Salón" },
  { value: "pyr", label: "Pedidos y reseñas" },
  { value: "caja", label: "Caja" },
] as const

const areaOperativaLabel = (area?: string) =>
  AREA_OPERATIVA_OPTIONS.find((a) => a.value === area)?.label ?? "Sin área asignada"

// F10-B1: "Caja" is offered only to generic businesses (the server enforces it too).
const areaOperativaOptionsFor = (rubro?: string) =>
  AREA_OPERATIVA_OPTIONS.filter((a) => a.value !== "caja" || rubro === "negocio")

// Status config for mesa orders
const MESA_STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; icon: typeof Clock }> = {
  recibido: { label: "Recibido", color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800", icon: AlertCircle },
  preparando: { label: "Preparando", color: "text-orange-600 dark:text-orange-400", bg: "bg-orange-50 dark:bg-orange-950/30 border-orange-200 dark:border-orange-800", icon: Flame },
  listo_para_retirar: { label: "Listo para servir", color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800", icon: CheckCircle2 },
  entregado: { label: "Entregado", color: "text-muted-foreground", bg: "bg-muted/30 border-border/30", icon: CheckCircle2 },
  cancelado: { label: "Cancelado", color: "text-red-500", bg: "bg-red-50 dark:bg-red-950/20 border-red-200 dark:border-red-800", icon: X },
}

// ============================================
// Salon Tab Component
// ============================================
export function SalonTab({ negocio }: SalonTabProps) {
  const queryClient = useQueryClient()
  const [subTab, setSubTab] = useState<SubTab>("mesas")

  const { data: config, isLoading: configLoading } = useQuery<NegocioSalonConfig>({
    queryKey: ["negocio-config", negocio.id],
    queryFn: async () => {
      const res = await fetch(`/api/negocio/config?negocioId=${negocio.id}`)
      if (!res.ok) throw new Error("Error cargando configuración")
      const json = await res.json()
      return json.data ?? json
    },
  })

  const salonActivo = config?.salonActivo ?? false
  const empleadosActivos = config?.empleadosActivos ?? false

  // Tarea 20 (Dark Kitchen): desactivar Salón puede quedar bloqueado
  // server-side (mesas ocupadas / pedidos de mesa pendientes) — el mensaje
  // real del servidor (nunca genérico) se propaga hasta el toast. Activar
  // nunca tiene reglas de bloqueo.
  const [confirmDisableSalonOpen, setConfirmDisableSalonOpen] = useState(false)

  const toggleSalonMutation = useMutation({
    mutationFn: async (value: boolean) => {
      const res = await fetch("/api/negocio/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ salonActivo: value }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(typeof body?.error === "string" ? body.error : "Error actualizando configuración")
      }
      return res.json()
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["negocio-config", negocio.id], (old: NegocioSalonConfig | undefined) =>
        old ? { ...old, salonActivo: data.salonActivo } : data
      )
      queryClient.invalidateQueries({ queryKey: ["negocio-config", negocio.id] })
      toast.success(data.salonActivo ? "Salón activado" : "Salón desactivado")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al actualizar la configuración")
    },
  })

  const toggleEmpleadosMutation = useMutation({
    mutationFn: async (value: boolean) => {
      const res = await fetch("/api/negocio/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ empleadosActivos: value }),
      })
      if (!res.ok) throw new Error("Error actualizando configuración")
      return res.json()
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["negocio-config", negocio.id], (old: NegocioSalonConfig | undefined) =>
        old ? { ...old, empleadosActivos: data.empleadosActivos } : data
      )
      queryClient.invalidateQueries({ queryKey: ["negocio-config", negocio.id] })
      toast.success(data.empleadosActivos ? "Empleados activados" : "Empleados desactivados")
    },
    onError: () => {
      toast.error("Error al actualizar la configuración")
    },
  })

  if (configLoading) {
    return <SalonSkeleton />
  }

  return (
    <div className="space-y-4">
      {/* ===== SUB-TAB BAR ===== */}
      <div className="flex bg-muted/60 rounded-xl p-1">
        <button
          onClick={() => setSubTab("mesas")}
          className={cn(
            "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-semibold transition-all",
            subTab === "mesas"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Armchair className="h-3.5 w-3.5" />
          Mesas
        </button>
        <button
          onClick={() => setSubTab("mozos")}
          className={cn(
            "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-semibold transition-all",
            subTab === "mozos"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Users className="h-3.5 w-3.5" />
          Empleados
        </button>
        <button
          onClick={() => setSubTab("estadisticas")}
          className={cn(
            "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-semibold transition-all",
            subTab === "estadisticas"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          Estadísticas
        </button>
        <button
          onClick={() => setSubTab("historial")}
          className={cn(
            "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-semibold transition-all",
            subTab === "historial"
              ? "bg-background shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <ClipboardList className="h-3.5 w-3.5" />
          Historial
        </button>
      </div>

      {/* ===== SUB-TAB CONTENT ===== */}
      <AnimatePresence mode="wait">
        {subTab === "mesas" && (
          <motion.div
            key="mesas"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.15 }}
          >
            {/* Salon toggle at top */}
            <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50 mb-4">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg" style={{ backgroundColor: `${negocio.colorPrincipal}15` }}>
                  <UtensilsCrossed className="h-4 w-4" style={{ color: negocio.colorPrincipal }} />
                </div>
                <div>
                  <p className="text-sm font-semibold">Activar salón</p>
                  <p className="text-xs text-muted-foreground">
                    Permite que los clientes pidan desde una mesa con QR
                  </p>
                </div>
              </div>
              <Switch
                checked={salonActivo}
                onCheckedChange={(v) => {
                  // Activar nunca tiene reglas de bloqueo — se aplica directo.
                  // Desactivar SIEMPRE se confirma antes (el servidor puede
                  // igual bloquearlo si hay actividad de mesa real).
                  if (v) {
                    toggleSalonMutation.mutate(true)
                  } else {
                    setConfirmDisableSalonOpen(true)
                  }
                }}
                disabled={toggleSalonMutation.isPending}
              />
            </div>

            <Dialog open={confirmDisableSalonOpen} onOpenChange={(open) => !toggleSalonMutation.isPending && setConfirmDisableSalonOpen(open)}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>¿Desactivar el salón?</DialogTitle>
                  <DialogDescription>
                    Dejarás de recibir pedidos desde mesas con código QR. Tus mesas, números y
                    códigos QR se conservan — podés volver a habilitar el salón más adelante y
                    todo seguirá funcionando igual.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirmDisableSalonOpen(false)}
                    disabled={toggleSalonMutation.isPending}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => {
                      toggleSalonMutation.mutate(false, {
                        onSettled: () => setConfirmDisableSalonOpen(false),
                      })
                    }}
                    disabled={toggleSalonMutation.isPending}
                  >
                    {toggleSalonMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Desactivar salón"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {!salonActivo ? (
              <div className="text-center py-8 px-4">
                <div
                  className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center"
                  style={{ backgroundColor: `${negocio.colorPrincipal}12` }}
                >
                  <UtensilsCrossed className="h-7 w-7" style={{ color: negocio.colorPrincipal }} />
                </div>
                <p className="text-sm text-muted-foreground max-w-sm mx-auto">
                  Activá el salón para crear mesas, generar códigos QR y permitir que tus clientes
                  hagan pedidos directamente desde su mesa.
                </p>
              </div>
            ) : (
              // Bugfix-2 [4]: se quitó la tarjeta "Vista de salón" (mensaje de
              // migración del link /s/[token] retirado en Seguridad-5G) — ya no
              // tenía ninguna función real, solo texto estático sin datos vivos.
              <SalonFloorPlan negocio={negocio} />
            )}
          </motion.div>
        )}

        {subTab === "mozos" && (
          <motion.div
            key="mozos"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.15 }}
          >
            {/* Mozos toggle at top */}
            <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50 mb-4">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg" style={{ backgroundColor: `${negocio.colorPrincipal}15` }}>
                  <Users className="h-4 w-4" style={{ color: negocio.colorPrincipal }} />
                </div>
                <div>
                  <p className="text-sm font-semibold">Registrar empleados</p>
                  <p className="text-xs text-muted-foreground">
                    Gestioná los empleados del salón
                  </p>
                </div>
              </div>
              <Switch
                checked={empleadosActivos}
                onCheckedChange={(v) => toggleEmpleadosMutation.mutate(v)}
                disabled={toggleEmpleadosMutation.isPending}
              />
            </div>

            <AnimatePresence>
              {empleadosActivos ? (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <EmpleadosSection negocio={negocio} slug={negocio.slug} />
                </motion.div>
              ) : (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="text-center py-8 px-4"
                >
                  <div
                    className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center"
                    style={{ backgroundColor: `${negocio.colorPrincipal}12` }}
                  >
                    <Users className="h-7 w-7" style={{ color: negocio.colorPrincipal }} />
                  </div>
                  <p className="text-sm text-muted-foreground max-w-sm mx-auto">
                    Activá esta función para registrar a los empleados del salón.
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}

        {subTab === "estadisticas" && (
          <motion.div
            key="estadisticas"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.15 }}
          >
            <EstadisticasSubTab negocio={negocio} />
          </motion.div>
        )}

        {subTab === "historial" && (
          <motion.div
            key="historial"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.15 }}
          >
            <HistorialSubTab negocio={negocio} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ============================================
// Estadísticas Sub-Tab
// ============================================

// P2-T50-R1: modelo de filtro de estadísticas de Salón. Sólo un modo
// puede estar activo a la vez — el filtro custom (día/mes/rango)
// reemplaza por completo al quick filter cuando está aplicado, y
// viceversa (ver §18-20 del task spec).
export type QuickPeriodo = "hoy" | "semana" | "mes" | "todo"
export type StatsFilter =
  | { kind: "quick"; periodo: QuickPeriodo }
  | { kind: "day"; fecha: string }
  | { kind: "month"; mes: string }
  | { kind: "range"; desde: string; hasta: string }

const MONTH_LABELS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]

// Nunca `date.toISOString()` (desplaza a UTC) — siempre componentes
// locales, igual que el parseo del backend en route.ts.
export function dateToIsoDateString(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

export function isoDateStringToDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day)
}

export function buildStatsQuery(filter: StatsFilter): string {
  const params = new URLSearchParams()
  switch (filter.kind) {
    case "quick":
      params.set("periodo", filter.periodo)
      break
    case "day":
      params.set("fecha", filter.fecha)
      break
    case "month":
      params.set("mes", filter.mes)
      break
    case "range":
      params.set("desde", filter.desde)
      params.set("hasta", filter.hasta)
      break
  }
  return params.toString()
}

export function getStatsFilterQueryKey(negocioId: string, filter: StatsFilter): (string)[] {
  switch (filter.kind) {
    case "quick":
      return ["salon-stats", negocioId, "quick", filter.periodo]
    case "day":
      return ["salon-stats", negocioId, "day", filter.fecha]
    case "month":
      return ["salon-stats", negocioId, "month", filter.mes]
    case "range":
      return ["salon-stats", negocioId, "range", filter.desde, filter.hasta]
  }
}

export function formatDayLabel(fecha: string): string {
  const [year, month, day] = fecha.split("-")
  return `${day}/${month}/${year}`
}

export function formatMonthLabel(mes: string): string {
  const [year, month] = mes.split("-").map(Number)
  return `${MONTH_LABELS[month - 1] ?? mes} ${year}`
}

const QUICK_PERIODO_LABELS: Record<QuickPeriodo, string> = {
  hoy: "Hoy",
  semana: "Semana",
  mes: "Mes",
  todo: "Todo",
}

export function getStatsFilterLabel(filter: StatsFilter): string {
  switch (filter.kind) {
    case "quick":
      return QUICK_PERIODO_LABELS[filter.periodo]
    case "day":
      return formatDayLabel(filter.fecha)
    case "month":
      return formatMonthLabel(filter.mes)
    case "range":
      return `${formatDayLabel(filter.desde)} – ${formatDayLabel(filter.hasta)}`
  }
}

export function validateStatsRangeDraft(
  desde: string | null | undefined,
  hasta: string | null | undefined
): { valid: true } | { valid: false; reason: "incomplete" | "reversed" } {
  if (!desde || !hasta) return { valid: false, reason: "incomplete" }
  if (desde > hasta) return { valid: false, reason: "reversed" }
  return { valid: true }
}

function EstadisticasSubTab({ negocio }: { negocio: SalonTabProps["negocio"] }) {
  const [appliedFilter, setAppliedFilter] = useState<StatsFilter>({ kind: "quick", periodo: "hoy" })
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [draftMode, setDraftMode] = useState<"day" | "month" | "range">("day")
  const [draftDate, setDraftDate] = useState<Date | undefined>(undefined)
  const now = new Date()
  const [draftYear, setDraftYear] = useState<number>(now.getFullYear())
  const [draftMonth, setDraftMonth] = useState<number>(now.getMonth() + 1)
  const [draftRange, setDraftRange] = useState<DateRange | undefined>(undefined)

  const { data: stats, isLoading } = useQuery<SalonStats>({
    queryKey: getStatsFilterQueryKey(negocio.id, appliedFilter),
    queryFn: async () => {
      const res = await fetch(`/api/negocio/salon/stats?${buildStatsQuery(appliedFilter)}`)
      if (!res.ok) throw new Error("Error cargando estadísticas")
      return res.json()
    },
    refetchInterval: 30000,
  })

  const periodos = [
    { value: "hoy" as const, label: "Hoy" },
    { value: "semana" as const, label: "Semana" },
    { value: "mes" as const, label: "Mes" },
    { value: "todo" as const, label: "Todo" },
  ]

  const yearOptions = Array.from({ length: 6 }, (_, i) => now.getFullYear() - i)

  const handleQuickFilterClick = (periodo: QuickPeriodo) => {
    setAppliedFilter({ kind: "quick", periodo })
  }

  const handlePopoverOpenChange = (open: boolean) => {
    setPopoverOpen(open)
    if (!open) return
    if (appliedFilter.kind === "day") {
      setDraftMode("day")
      setDraftDate(isoDateStringToDate(appliedFilter.fecha))
    } else if (appliedFilter.kind === "month") {
      setDraftMode("month")
      const [y, m] = appliedFilter.mes.split("-").map(Number)
      setDraftYear(y)
      setDraftMonth(m)
    } else if (appliedFilter.kind === "range") {
      setDraftMode("range")
      setDraftRange({
        from: isoDateStringToDate(appliedFilter.desde),
        to: isoDateStringToDate(appliedFilter.hasta),
      })
    } else {
      setDraftMode("day")
      setDraftDate(undefined)
      setDraftRange(undefined)
    }
  }

  const rangeValidation = validateStatsRangeDraft(
    draftRange?.from ? dateToIsoDateString(draftRange.from) : undefined,
    draftRange?.to ? dateToIsoDateString(draftRange.to) : undefined
  )

  const canApply =
    draftMode === "day" ? Boolean(draftDate) : draftMode === "month" ? true : rangeValidation.valid

  const handleApplyCustomFilter = () => {
    if (draftMode === "day" && draftDate) {
      setAppliedFilter({ kind: "day", fecha: dateToIsoDateString(draftDate) })
      setPopoverOpen(false)
    } else if (draftMode === "month") {
      setAppliedFilter({ kind: "month", mes: `${draftYear}-${String(draftMonth).padStart(2, "0")}` })
      setPopoverOpen(false)
    } else if (draftMode === "range" && rangeValidation.valid) {
      setAppliedFilter({
        kind: "range",
        desde: dateToIsoDateString(draftRange!.from!),
        hasta: dateToIsoDateString(draftRange!.to!),
      })
      setPopoverOpen(false)
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full rounded-xl" />
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
        </div>
        <Skeleton className="h-20 rounded-2xl" />
        <Skeleton className="h-20 rounded-2xl" />
      </div>
    )
  }

  const resumen = stats?.resumen ?? { totalMesaOrders: 0, totalMesaRevenue: 0, totalAllOrders: 0, totalAllRevenue: 0 }
  const mozos = stats?.mozos ?? []

  return (
    <div className="space-y-4">
      {/* Period selector pills + custom date filter */}
      <div className="flex items-center gap-2">
        <div className="flex bg-muted/60 rounded-xl p-1 flex-1 min-w-0">
          {periodos.map((p) => {
            const isActive = appliedFilter.kind === "quick" && appliedFilter.periodo === p.value
            return (
              <button
                key={p.value}
                onClick={() => handleQuickFilterClick(p.value)}
                className={cn(
                  "flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all",
                  isActive
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {p.label}
              </button>
            )
          })}
        </div>

        <Popover open={popoverOpen} onOpenChange={handlePopoverOpenChange}>
          <PopoverTrigger asChild>
            <button
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border shrink-0 max-w-[128px]",
                appliedFilter.kind !== "quick"
                  ? "border-transparent"
                  : "border-border/50 text-muted-foreground hover:text-foreground bg-background"
              )}
              style={
                appliedFilter.kind !== "quick"
                  ? { backgroundColor: `${negocio.colorPrincipal}15`, color: negocio.colorPrincipal }
                  : undefined
              }
            >
              <Calendar className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {appliedFilter.kind === "quick" ? "Elegir fecha" : getStatsFilterLabel(appliedFilter)}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="w-[min(320px,calc(100vw-2rem))] p-3 space-y-3"
          >
            <div className="flex bg-muted/60 rounded-lg p-1">
              {(["day", "month", "range"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setDraftMode(m)}
                  className={cn(
                    "flex-1 py-1 rounded-md text-[11px] font-semibold transition-all",
                    draftMode === m
                      ? "bg-background shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {m === "day" ? "Día" : m === "month" ? "Mes" : "Rango"}
                </button>
              ))}
            </div>

            {draftMode === "day" && (
              <div className="flex justify-center">
                <StatsDatePicker mode="single" selected={draftDate} onSelect={setDraftDate} />
              </div>
            )}

            {draftMode === "month" && (
              <div className="flex gap-2">
                <Select value={String(draftMonth)} onValueChange={(v) => setDraftMonth(Number(v))}>
                  <SelectTrigger className="flex-1 h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTH_LABELS.map((label, idx) => (
                      <SelectItem key={label} value={String(idx + 1)}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={String(draftYear)} onValueChange={(v) => setDraftYear(Number(v))}>
                  <SelectTrigger className="w-24 h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {yearOptions.map((year) => (
                      <SelectItem key={year} value={String(year)}>
                        {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {draftMode === "range" && (
              <div className="space-y-2">
                <div className="flex justify-center">
                  <StatsDatePicker
                    mode="range"
                    numberOfMonths={1}
                    selected={draftRange}
                    onSelect={setDraftRange}
                  />
                </div>
                {draftRange?.from && draftRange?.to && (
                  <p className="text-[11px] text-muted-foreground text-center">
                    {formatDayLabel(dateToIsoDateString(draftRange.from))} –{" "}
                    {formatDayLabel(dateToIsoDateString(draftRange.to))}
                  </p>
                )}
                {!rangeValidation.valid && rangeValidation.reason === "reversed" && (
                  <p className="text-[11px] text-red-500 text-center">
                    &quot;Desde&quot; no puede ser posterior a &quot;Hasta&quot;
                  </p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs"
                onClick={() => setPopoverOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                size="sm"
                className="h-8 text-xs"
                onClick={handleApplyCustomFilter}
                disabled={!canApply}
              >
                Aplicar
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Revenue cards */}
      <div className="grid grid-cols-2 gap-3">
        <div className="p-4 rounded-2xl border border-border/50 bg-background">
          <div className="flex items-center gap-2 mb-3">
            <div
              className="p-1.5 rounded-lg"
              style={{ backgroundColor: `${negocio.colorPrincipal}15` }}
            >
              <Armchair className="h-4 w-4" style={{ color: negocio.colorPrincipal }} />
            </div>
            <span className="text-xs font-semibold text-muted-foreground">Salón</span>
          </div>
          <p className="text-xl font-bold" style={{ color: negocio.colorPrincipal }}>
            {formatPrice(resumen.totalMesaRevenue)}
          </p>
          <p className="text-[11px] text-muted-foreground mt-1">
            {resumen.totalMesaOrders} {resumen.totalMesaOrders === 1 ? "pedido" : "pedidos"} en mesas
          </p>
        </div>
        <div className="p-4 rounded-2xl border border-border/50 bg-background">
          <div className="flex items-center gap-2 mb-3">
            <div className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30">
              <ShoppingBag className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <span className="text-xs font-semibold text-muted-foreground">Total</span>
          </div>
          <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
            {formatPrice(resumen.totalAllRevenue)}
          </p>
          <p className="text-[11px] text-muted-foreground mt-1">
            {resumen.totalAllOrders} {resumen.totalAllOrders === 1 ? "pedido" : "pedidos"} totales
          </p>
        </div>
      </div>

      {/* Mesa share bar */}
      {resumen.totalAllRevenue > 0 && (
        <div className="p-3 rounded-xl bg-muted/30 border border-border/30">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-muted-foreground">Proporción del salón</span>
            <span className="text-xs font-bold" style={{ color: negocio.colorPrincipal }}>
              {Math.round((resumen.totalMesaRevenue / resumen.totalAllRevenue) * 100)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.round((resumen.totalMesaRevenue / resumen.totalAllRevenue) * 100)}%`,
                backgroundColor: negocio.colorPrincipal,
              }}
            />
          </div>
        </div>
      )}

      {/* Per-mozo stats */}
      {mozos.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
            <p className="text-xs font-semibold text-muted-foreground">Estadísticas por empleado</p>
          </div>
          <div className="space-y-2">
            {mozos.map((mozo) => (
              <motion.div
                key={mozo.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-3 rounded-xl border border-border/50 bg-background"
              >
                <div className="flex items-center gap-3">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 font-bold text-xs"
                    style={{
                      backgroundColor: `${negocio.colorPrincipal}15`,
                      color: negocio.colorPrincipal,
                    }}
                  >
                    {mozo.codigo.substring(0, 2)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold truncate">{mozo.nombre}</p>
                      <Badge variant="outline" className="text-[10px] font-mono h-4 px-1.5">
                        {mozo.codigo}
                      </Badge>
                      {mozo.mesasAsignadas > 0 && (
                        <Badge className="text-[9px] h-4 px-1.5 border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400">
                          {mozo.mesasAsignadas} {mozo.mesasAsignadas === 1 ? "mesa" : "mesas"}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-1.5">
                      <div className="flex items-center gap-1">
                        <ShoppingBag className="h-3 w-3 text-muted-foreground/50" />
                        <span className={cn(
                          "text-[11px] font-semibold",
                          mozo.pedidosHoy > 0 ? "text-foreground" : "text-muted-foreground"
                        )}>
                          {mozo.pedidosHoy} {mozo.pedidosHoy === 1 ? "pedido" : "pedidos"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <DollarSign className="h-3 w-3 text-emerald-500" />
                        <span className={cn(
                          "text-[11px] font-bold",
                          mozo.montoHoy > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
                        )}>
                          {formatPrice(mozo.montoHoy)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      ) : (
        <div className="text-center py-8">
          <div className="w-12 h-12 rounded-xl mx-auto mb-3 flex items-center justify-center bg-muted/30">
            <BarChart3 className="h-6 w-6 text-muted-foreground/40" />
          </div>
          <p className="text-sm font-semibold text-muted-foreground">Sin datos</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Las estadísticas aparecerán cuando haya pedidos en el salón
          </p>
        </div>
      )}
    </div>
  )
}

// ============================================
// Salon Floor Plan — Visual Mesa Map
// ============================================
function SalonFloorPlan({ negocio }: { negocio: SalonTabProps["negocio"] }) {
  const queryClient = useQueryClient()
  const [selectedMesa, setSelectedMesa] = useState<Mesa | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [occupationRefreshKey, setOccupationRefreshKey] = useState(0)
  const [addFormOpen, setAddFormOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [qrModalMesa, setQrModalMesa] = useState<Mesa | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [qrLoading, setQrLoading] = useState(false)

  // Add form state
  const [formNumero, setFormNumero] = useState("")
  const [formNombre, setFormNombre] = useState("")
  const [formZona, setFormZona] = useState("")
  const [newZoneInput, setNewZoneInput] = useState("")
  const [formCapacidad, setFormCapacidad] = useState("4")

  // P0-B/Hotfix-Salón-1: SalonFloorPlan es un componente hermano de SalonTab,
  // no un hijo — no hereda el `config` declarado allí. El gate de calibración
  // de QR necesita su propia lectura de la misma config (misma queryKey que
  // SalonTab, así React Query reutiliza el cache en vez de duplicar el fetch).
  const { data: negocioConfig, isLoading: negocioConfigLoading } = useQuery<NegocioSalonConfig>({
    queryKey: ["negocio-config", negocio.id],
    queryFn: async () => {
      const res = await fetch(`/api/negocio/config?negocioId=${negocio.id}`)
      if (!res.ok) throw new Error("Error cargando configuración")
      const json = await res.json()
      return json.data ?? json
    },
  })

  // Fetch mesas
  const { data: mesas = [], isLoading: mesasLoading } = useQuery<Mesa[]>({
    queryKey: ["mesas", negocio.id],
    queryFn: async () => {
      const res = await fetch("/api/negocio/mesas")
      if (!res.ok) throw new Error("Error cargando mesas")
      return res.json()
    },
  })

  // Fetch active mesa orders
  const { data: mesaOrdersData } = useQuery({
    queryKey: ["mesa-orders", negocio.id],
    queryFn: async () => {
      const res = await fetch(`/api/negocio/pedidos?metodoEntrega=mesa&estado=activos&limit=100`)
      if (!res.ok) throw new Error("Error cargando pedidos")
      return res.json()
    },
    refetchInterval: 5000, // Auto-refresh every 5s
  })

  const mesaOrders: PedidoMesa[] = mesaOrdersData?.pedidos ?? []
  const mesaOrdersAnteriores: PedidoMesa[] = mesaOrdersData?.pedidosAnteriores ?? []

  const applyMesaUpdate = useCallback((updatedMesa: Mesa) => {
    queryClient.setQueryData<Mesa[]>(["mesas", negocio.id], (old) =>
      old ? old.map((m) => m.id === updatedMesa.id ? { ...m, ...updatedMesa } : m) : [updatedMesa]
    )
    setSelectedMesa((current) =>
      current?.id === updatedMesa.id ? { ...current, ...updatedMesa } : current
    )
  }, [negocio.id, queryClient])

  // Build a map of mesaNumero → active orders
  const mesaOrdersMap = useMemo(() => {
    const map = new Map<number, PedidoMesa[]>()
    for (const order of mesaOrders) {
      const num = order.mesaNumero
      if (!num) continue
      if (!map.has(num)) map.set(num, [])
      map.get(num)!.push(order)
    }
    return map
  }, [mesaOrders])

  // Get the worst (most urgent) status for a mesa
  const getMesaWorstStatus = (mesaNumero: number): string | null => {
    const orders = mesaOrdersMap.get(mesaNumero)
    if (!orders || orders.length === 0) return null
    const priority = ["recibido", "preparando", "listo_para_retirar"]
    for (const status of priority) {
      if (orders.some((o) => o.estado === status)) return status
    }
    return null
  }

  // Stats
  const mesasConPedidos = mesaOrdersMap.size

  // Add mesa mutation
  const addMutation = useMutation({
    mutationFn: async (data: { numero: number; nombre: string; zona: string; capacidad: number }) => {
      const res = await fetch("/api/negocio/mesas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || "Error creando mesa")
      }
      return res.json()
    },
    onSuccess: (newMesa) => {
      queryClient.setQueryData<Mesa[]>(["mesas", negocio.id], (old) =>
        old ? [...old, newMesa].sort((a, b) => a.numero - b.numero) : [newMesa]
      )
      queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })
      toast.success("Mesa creada correctamente")
      resetForm()
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  // Delete mesa mutation
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/negocio/mesas/${id}`, { method: "DELETE" })
      if (!res.ok) throw new Error("Error eliminando mesa")
      return res.json()
    },
    onSuccess: (_, deletedId) => {
      queryClient.setQueryData<Mesa[]>(["mesas", negocio.id], (old) =>
        old ? old.filter((m) => m.id !== deletedId) : []
      )
      queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })
      toast.success("Mesa eliminada")
      setDeleteConfirm(null)
    },
    onError: () => {
      toast.error("Error al eliminar la mesa")
    },
  })

  // Toggle mesa activa mutation
  const toggleMesaMutation = useMutation({
    mutationFn: async ({ id, activa }: { id: string; activa: boolean }) => {
      const res = await fetch(`/api/negocio/mesas/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activa }),
      })
      if (!res.ok) throw new Error("Error actualizando mesa")
      return res.json()
    },
    onSuccess: (updatedMesa) => {
      applyMesaUpdate(updatedMesa)
      queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })
    },
    onError: () => {
      toast.error("Error al actualizar la mesa")
    },
  })

  // Bugfix-2 [10]: lista de empleados para poblar el selector de mozo — misma
  // query key que EmpleadosSection, así React Query comparte caché en vez de
  // duplicar el fetch si esa sub-tab ya se visitó.
  const { data: empleados = [] } = useQuery<Empleado[]>({
    queryKey: ["empleados", negocio.id],
    queryFn: async () => {
      const res = await fetch("/api/negocio/empleados")
      if (!res.ok) throw new Error("Error cargando empleados")
      return res.json()
    },
  })

  // Solo empleados cuya área operativa efectiva es Mozo (misma regla que el
  // resto de la plataforma, vía esAreaMozoEfectiva) y que sigan activos.
  const mozosDisponibles = useMemo(
    () => empleados.filter((e) => e.activo && esAreaMozoEfectiva({ areaOperativa: e.areaOperativa, rol: e.rol })),
    [empleados]
  )

  // Bugfix-2 [10]: asignar, reasignar o quitar el mozo de una mesa desde el
  // panel del negocio. Reusa POST /api/negocio/mesas-assign (ya usado por el
  // propio mozo desde su selector personal) con sesión de negocio.
  const assignMozoMutation = useMutation({
    mutationFn: async (vars: { empleadoCodigo: string } | { unassign: true }) => {
      if (!selectedMesa) throw new Error("Ninguna mesa seleccionada")
      const res = await fetch("/api/negocio/mesas-assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mesaId: selectedMesa.id, ...vars }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Error al asignar mozo")
      return data as { id: string; numero: number; nombre: string; zona: string; capacidad: number; mozoAsignado: { id: string; nombre: string; codigo: string } | null }
    },
    onSuccess: (data) => {
      applyMesaUpdate({
        id: data.id,
        numero: data.numero,
        nombre: data.nombre,
        zona: data.zona,
        capacidad: data.capacidad,
        activa: selectedMesa?.activa ?? true,
        negocioId: selectedMesa?.negocioId ?? negocio.id,
        empleadoId: data.mozoAsignado?.id ?? null,
        empleado: data.mozoAsignado,
      })
      queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })
      toast.success(data.mozoAsignado ? `Mesa asignada a ${data.mozoAsignado.nombre}` : "Mozo quitado de la mesa")
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  // P0-B (T7-F5 / F-T7-12): una sola regla para el QR y el «Link» de la mesa — sin la ubicación del local confirmada
  // no se genera, descarga ni copia nada desde la interfaz (misma regla que la Terminal y la cuenta personal de
  // Salón: src/lib/mesa-enlace.ts). QR ya impresos, mesas y pedidos existentes no se ven afectados. Es un control de
  // interfaz: no impide escribir la URL pública a mano.
  const enlacesMesa = estadoEnlacesMesa(negocioConfig, negocioConfigLoading)
  const verificarEnlacesMesa = useCallback((): boolean => {
    if (enlacesMesa === "cargando") {
      toast.error("Cargando configuración del local, probá de nuevo en un momento.")
      return false
    }
    if (enlacesMesa === "sin_ubicacion") {
      toast.error(MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO)
      return false
    }
    return true
  }, [enlacesMesa])

  // Generate QR code
  const generateQR = useCallback(async (mesa: Mesa) => {
    if (!verificarEnlacesMesa()) return

    setQrLoading(true)
    setQrModalMesa(mesa)
    try {
      // T7-F5: mismo formato (/n/{slug}?mesa={numero}) y mismas opciones de QR, desde la fuente compartida.
      const url = urlEnlaceMesa(window.location.origin, rutaEnlaceMesa(negocio.slug, mesa.numero))
      const dataUrl = await generarQrMesaDataUrl(url)
      setQrDataUrl(dataUrl)
    } catch {
      toast.error("Error generando código QR")
      setQrModalMesa(null)
    } finally {
      setQrLoading(false)
    }
  }, [negocio.slug, verificarEnlacesMesa])

  const downloadQR = useCallback(() => {
    if (!qrDataUrl || !qrModalMesa) return
    const link = document.createElement("a")
    link.download = nombreArchivoQrMesa(qrModalMesa.numero)
    link.href = qrDataUrl
    link.click()
  }, [qrDataUrl, qrModalMesa])

  const resetForm = () => {
    setFormNumero("")
    setFormNombre("")
    setFormZona("")
    setNewZoneInput("")
    setFormCapacidad("4")
    setAddFormOpen(false)
  }

  const handleAddMesa = () => {
    const numero = parseInt(formNumero)
    if (isNaN(numero) || numero < 1) {
      toast.error("Ingresá un número de mesa válido")
      return
    }
    addMutation.mutate({
      numero,
      nombre: formNombre.trim(),
      zona: formZona === "__none__" ? "" : formZona === "__new__" ? newZoneInput.trim() : formZona.trim(),
      capacidad: parseInt(formCapacidad) || 4,
    })
  }

  const copyMesaLink = async (mesaNumero: number, mesaId: string) => {
    // F-T7-12: misma regla P0-B que el QR (antes la copia no la exigía).
    if (!verificarEnlacesMesa()) return
    const url = urlEnlaceMesa(window.location.origin, rutaEnlaceMesa(negocio.slug, mesaNumero))
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(mesaId)
      toast.success("Link copiado al portapapeles")
      setTimeout(() => setCopiedId(null), 2000)
    } catch {
      toast.error("No se pudo copiar el link")
    }
  }

  // Open mesa detail
  const openMesaDetail = (mesa: Mesa) => {
    setSelectedMesa(mesa)
    setDetailOpen(true)
  }

  if (mesasLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full rounded-xl" />
        <div className="grid grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="aspect-square rounded-2xl" />
          ))}
        </div>
      </div>
    )
  }

  const activeMesas = mesas.filter((m) => m.activa)
  const inactiveMesas = mesas.filter((m) => !m.activa)

  return (
    <div className="space-y-4">
      {mesaOrdersAnteriores.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
          <span className="font-semibold">{mesaOrdersAnteriores.length} pedido(s) fuera de la ocupación actual.</span>{" "}
          Quedan separados para revisión y no se mezclan con el salón operativo.
        </div>
      )}
      {/* Status summary bar */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50">
          <div className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" />
          <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
            {mesaOrders.filter(o => o.estado === "recibido").length} nuevos
          </span>
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-orange-50 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-800/50">
          <div className="w-2.5 h-2.5 rounded-full bg-orange-500" />
          <span className="text-xs font-semibold text-orange-700 dark:text-orange-400">
            {mesaOrders.filter(o => o.estado === "preparando").length} preparando
          </span>
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            {mesaOrders.filter(o => o.estado === "listo_para_retirar").length} listos
          </span>
        </div>
        <div className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <Armchair className="h-3.5 w-3.5" />
          {mesasConPedidos}/{activeMesas.length} mesas con pedidos
        </div>
      </div>

      {/* Visual floor plan — grouped by zona */}
      {activeMesas.length > 0 ? (
        (() => {
          // Group mesas by zona
          const zonaGroups = new Map<string, Mesa[]>()
          for (const mesa of activeMesas) {
            const key = mesa.zona || ""
            if (!zonaGroups.has(key)) zonaGroups.set(key, [])
            zonaGroups.get(key)!.push(mesa)
          }
          // Sort: named zones first, then "Sin zona"
          const sortedZonas = [...zonaGroups.keys()].sort((a, b) => {
            if (!a) return 1
            if (!b) return -1
            return a.localeCompare(b)
          })

          return (
            <div className="space-y-4">
              {sortedZonas.map((zona) => {
                const zoneMesas = zonaGroups.get(zona)!
                return (
                  <div key={zona || "__no_zona__"}>
                    {zona && (
                      <div className="flex items-center gap-2 mb-2">
                        <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="text-xs font-semibold text-muted-foreground">{zona}</span>
                        <span className="text-[10px] text-muted-foreground/60">({zoneMesas.length})</span>
                      </div>
                    )}
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
                      <AnimatePresence mode="popLayout">
                        {zoneMesas.map((mesa) => {
                          const status = getMesaWorstStatus(mesa.numero)
                          const orders = mesaOrdersMap.get(mesa.numero) ?? []
                          const hasOrders = orders.length > 0

                          return (
                            <motion.button
                              key={mesa.id}
                              layout
                              initial={{ opacity: 0, scale: 0.8 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.8 }}
                              whileHover={{ scale: 1.04 }}
                              whileTap={{ scale: 0.97 }}
                              onClick={() => openMesaDetail(mesa)}
                              className={cn(
                                "relative flex flex-col items-center justify-center aspect-square rounded-2xl border-2 transition-all duration-300 cursor-pointer group",
                                !status && "border-border/50 bg-card hover:border-primary/30 hover:shadow-md",
                                status === "recibido" && "border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/30 shadow-md shadow-amber-200/50 dark:shadow-amber-900/30",
                                status === "preparando" && "border-orange-400 dark:border-orange-600 bg-orange-50 dark:bg-orange-950/30 shadow-md shadow-orange-200/50 dark:shadow-orange-900/30",
                                status === "listo_para_retirar" && "border-emerald-400 dark:border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 shadow-md shadow-emerald-200/50 dark:shadow-emerald-900/30",
                              )}
                            >
                              {status === "recibido" && (
                                <span className="absolute -top-1 -right-1 flex h-3 w-3">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                                  <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500" />
                                </span>
                              )}
                              <span className={cn(
                                "text-2xl font-extrabold leading-none",
                                !status && "text-foreground/80",
                                status === "recibido" && "text-amber-700 dark:text-amber-300",
                                status === "preparando" && "text-orange-700 dark:text-orange-300",
                                status === "listo_para_retirar" && "text-emerald-700 dark:text-emerald-300",
                              )}>
                                {mesa.numero}
                              </span>
                              {mesa.nombre && (
                                <span className={cn(
                                  "text-[10px] font-medium mt-0.5 truncate max-w-[90%]",
                                  !status && "text-muted-foreground",
                                  status === "recibido" && "text-amber-600 dark:text-amber-400",
                                  status === "preparando" && "text-orange-600 dark:text-orange-400",
                                  status === "listo_para_retirar" && "text-emerald-600 dark:text-emerald-400",
                                )}>
                                  {mesa.nombre}
                                </span>
                              )}
                              {!hasOrders && !mesa.empleado && (
                                <span className="text-[9px] text-muted-foreground mt-1 flex items-center gap-0.5">
                                  <Users className="h-2.5 w-2.5" />
                                  {mesa.capacidad}
                                </span>
                              )}
                              {mesa.empleado && (
                                <span className="text-[9px] mt-1 flex items-center gap-0.5 text-blue-600 dark:text-blue-400 font-semibold">
                                  <UserCheck className="h-2.5 w-2.5" />
                                  {mesa.empleado.nombre.split(" ")[0]}
                                </span>
                              )}
                              {hasOrders && (
                                <div className="flex items-center gap-1 mt-1">
                                  <span className={cn(
                                    "text-[10px] font-bold px-1.5 py-0.5 rounded-full",
                                    status === "recibido" && "bg-amber-200/60 dark:bg-amber-800/40 text-amber-800 dark:text-amber-200",
                                    status === "preparando" && "bg-orange-200/60 dark:bg-orange-800/40 text-orange-800 dark:text-orange-200",
                                    status === "listo_para_retirar" && "bg-emerald-200/60 dark:bg-emerald-800/40 text-emerald-800 dark:text-emerald-200",
                                  )}>
                                    {orders.length} {orders.length === 1 ? "pedido" : "pedidos"}
                                  </span>
                                </div>
                              )}
                              <div className="absolute inset-0 rounded-2xl bg-black/0 group-hover:bg-black/5 dark:group-hover:bg-white/5 transition-colors flex items-end justify-center pb-2 opacity-0 group-hover:opacity-100">
                                <span className="text-[9px] font-semibold text-muted-foreground flex items-center gap-0.5">
                                  Ver detalle <ChevronRight className="h-2.5 w-2.5" />
                                </span>
                              </div>
                            </motion.button>
                          )
                        })}
                      </AnimatePresence>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        })()
      ) : (
        <div className="text-center py-8 px-4 rounded-2xl border-2 border-dashed border-border/50 bg-muted/10">
          <Armchair className="h-10 w-10 mx-auto mb-2 text-muted-foreground/30" />
          <p className="text-sm font-semibold text-muted-foreground">Sin mesas activas</p>
          <p className="text-xs text-muted-foreground mt-0.5">Agregá mesas para ver el mapa del salón</p>
        </div>
      )}

      {/* Inactive mesas */}
      {inactiveMesas.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-muted-foreground mb-2 flex items-center gap-1.5">
            <PowerOff className="h-3 w-3" />
            Mesas inactivas ({inactiveMesas.length})
          </p>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2">
            {inactiveMesas.map((mesa) => (
              <button
                key={mesa.id}
                onClick={() => openMesaDetail(mesa)}
                className="flex flex-col items-center justify-center aspect-square rounded-2xl border border-border/30 bg-muted/20 opacity-50 hover:opacity-70 transition-opacity cursor-pointer"
              >
                <span className="text-lg font-bold text-muted-foreground">{mesa.numero}</span>
                {mesa.nombre && (
                  <span className="text-[9px] text-muted-foreground truncate max-w-[90%]">{mesa.nombre}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Add mesa button */}
      <AnimatePresence mode="wait">
        {!addFormOpen ? (
          <motion.div key="add-btn" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Button
              variant="outline"
              size="sm"
              className="w-full rounded-xl gap-2 border-dashed font-semibold"
              style={{ borderColor: `${negocio.colorPrincipal}40`, color: negocio.colorPrincipal }}
              onClick={() => setAddFormOpen(true)}
            >
              <Plus className="h-4 w-4" />
              Agregar mesa
            </Button>
          </motion.div>
        ) : (
          <motion.div
            key="add-form"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="p-3 rounded-xl border border-border/50 bg-muted/20 space-y-3"
          >
            <p className="text-xs font-semibold">Nueva mesa</p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-[11px] font-semibold mb-1 block">Número *</Label>
                <Input
                  type="number" min={1}
                  value={formNumero}
                  onChange={(e) => setFormNumero(e.target.value)}
                  className="rounded-xl h-8 text-sm"
                  placeholder="1"
                  autoFocus
                />
              </div>
              <div>
                <Label className="text-[11px] font-semibold mb-1 block">Capacidad</Label>
                <Input
                  type="number" min={1}
                  value={formCapacidad}
                  onChange={(e) => setFormCapacidad(e.target.value)}
                  className="rounded-xl h-8 text-sm"
                  placeholder="4"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-[11px] font-semibold mb-1 block">Nombre</Label>
                <Input
                  value={formNombre}
                  onChange={(e) => setFormNombre(e.target.value)}
                  className="rounded-xl h-8 text-sm"
                  placeholder="Patio 1"
                />
              </div>
              <div>
                <Label className="text-[11px] font-semibold mb-1 block">Zona</Label>
                {(() => {
                  const existingZonas = [...new Set(mesas.map(m => m.zona).filter(Boolean))]
                  if (existingZonas.length === 0) {
                    return (
                      <Input
                        value={formZona}
                        onChange={(e) => setFormZona(e.target.value)}
                        className="rounded-xl h-8 text-sm"
                        placeholder="Patio, Adentro..."
                      />
                    )
                  }
                  return (
                    <div className="space-y-1.5">
                      <Select value={formZona === "__new__" ? "__new__" : formZona} onValueChange={(v) => { setFormZona(v); if (v !== "__new__") setNewZoneInput("") }}>
                        <SelectTrigger className="rounded-xl h-8 text-sm">
                          <SelectValue placeholder="Sin zona" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">Sin zona</SelectItem>
                          {existingZonas.map((z) => (
                            <SelectItem key={z} value={z}>{z}</SelectItem>
                          ))}
                          <SelectItem value="__new__">+ Nueva zona...</SelectItem>
                        </SelectContent>
                      </Select>
                      {formZona === "__new__" && (
                        <Input
                          value={newZoneInput}
                          onChange={(e) => setNewZoneInput(e.target.value)}
                          className="rounded-xl h-8 text-sm"
                          placeholder="Nombre de la zona"
                          autoFocus
                        />
                      )}
                    </div>
                  )
                })()}
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                className="rounded-xl gap-1.5 font-semibold h-7 text-xs flex-1"
                style={{ backgroundColor: negocio.colorPrincipal }}
                onClick={handleAddMesa}
                disabled={addMutation.isPending}
              >
                {addMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                Crear mesa
              </Button>
              <Button size="sm" variant="outline" className="rounded-xl h-7 text-xs" onClick={resetForm} disabled={addMutation.isPending}>
                Cancelar
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===== MESA DETAIL DRAWER ===== */}
      <Drawer open={detailOpen} onOpenChange={(open) => { if (!open) { setDetailOpen(false); setSelectedMesa(null) } }}>
        {/* Vaul keeps this drawer in a transform compositor layer via will-change.
            Keep its translate3d animation/drag behavior, but avoid persistent
            compositing of the mesa detail content that can soften text on mobile. */}
        <DrawerContent className="max-h-[85vh]" style={{ willChange: "auto" }}>
          {selectedMesa && (
            <MesaDetailDrawer
              key={selectedMesa.id}
              mesa={selectedMesa}
              negocio={negocio}
              allMesas={mesas}
              orders={mesaOrdersMap.get(selectedMesa.numero) ?? []}
              occupationRefreshKey={occupationRefreshKey}
              onOccupationClosed={() => {
                void queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })
                setOccupationRefreshKey((current) => current + 1)
              }}
              onClose={() => { setDetailOpen(false); setSelectedMesa(null) }}
              onToggleActiva={(activa) => toggleMesaMutation.mutate({ id: selectedMesa.id, activa })}
              onDelete={() => deleteMutation.mutate(selectedMesa.id)}
              onGenerateQR={() => generateQR(selectedMesa)}
              onCopyLink={() => copyMesaLink(selectedMesa.numero, selectedMesa.id)}
              enlacesMesaBloqueados={enlacesMesa === "sin_ubicacion"}
              copiedId={copiedId}
              isToggling={toggleMesaMutation.isPending}
              isDeleting={deleteMutation.isPending}
              mozos={mozosDisponibles}
              onAssignMozo={(empleadoCodigo) => assignMozoMutation.mutate({ empleadoCodigo })}
              onUnassignMozo={() => assignMozoMutation.mutate({ unassign: true })}
              isAssigningMozo={assignMozoMutation.isPending}
            />
          )}
        </DrawerContent>
      </Drawer>

      {/* ===== QR MODAL ===== */}
      <Dialog open={!!qrModalMesa} onOpenChange={(open) => { if (!open) { setQrModalMesa(null); setQrDataUrl(null) } }}>
        <DialogContent className="sm:max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="h-5 w-5" style={{ color: negocio.colorPrincipal }} />
              Mesa {qrModalMesa?.numero}
              {qrModalMesa?.nombre && ` — ${qrModalMesa.nombre}`}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-2">
            {qrLoading ? (
              <div className="w-[300px] h-[300px] flex items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : qrDataUrl ? (
              <>
                <img
                  src={qrDataUrl}
                  alt={`QR Mesa ${qrModalMesa?.numero}`}
                  className="w-[260px] h-[260px] rounded-xl border border-border/50"
                />
                <p className="text-xs text-muted-foreground text-center">
                  Los clientes escanean este código para pedir desde la mesa {qrModalMesa?.numero}
                </p>
                <Button
                  className="rounded-xl gap-2 font-semibold w-full"
                  style={{ backgroundColor: negocio.colorPrincipal }}
                  onClick={downloadQR}
                >
                  <Download className="h-4 w-4" />
                  Descargar QR
                </Button>
              </>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== DELETE CONFIRM DIALOG ===== */}
      <Dialog open={!!deleteConfirm} onOpenChange={() => setDeleteConfirm(null)}>
        <DialogContent className="rounded-2xl max-w-xs">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-4 w-4" />
              Eliminar mesa
            </DialogTitle>
            <DialogDescription>
              ¿Seguro que querés eliminar esta mesa? Esta acción no se puede deshacer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="rounded-xl" onClick={() => setDeleteConfirm(null)}>Cancelar</Button>
            <Button variant="destructive" className="rounded-xl" onClick={() => deleteConfirm && deleteMutation.mutate(deleteConfirm)} disabled={deleteMutation.isPending}>
              {deleteMutation.isPending ? "Eliminando..." : "Eliminar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ============================================
// Mesa Detail Drawer
// ============================================
function MesaDetailDrawer({
  mesa,
  negocio,
  allMesas,
  orders,
  occupationRefreshKey,
  onOccupationClosed,
  onClose,
  onToggleActiva,
  onDelete,
  onGenerateQR,
  onCopyLink,
  enlacesMesaBloqueados,
  copiedId,
  isToggling,
  isDeleting,
  mozos,
  onAssignMozo,
  onUnassignMozo,
  isAssigningMozo,
}: {
  mesa: Mesa
  negocio: SalonTabProps["negocio"]
  allMesas: Mesa[]
  orders: PedidoMesa[]
  occupationRefreshKey: number
  onOccupationClosed: () => void
  onClose: () => void
  onToggleActiva: (activa: boolean) => void
  onDelete: () => void
  onGenerateQR: () => void
  onCopyLink: () => void
  /** P0-B: true con la configuración cargada y la ubicación del local sin confirmar. */
  enlacesMesaBloqueados: boolean
  copiedId: string | null
  isToggling: boolean
  isDeleting: boolean
  mozos: Empleado[]
  onAssignMozo: (empleadoCodigo: string) => void
  onUnassignMozo: () => void
  isAssigningMozo: boolean
}) {
  const queryClient = useQueryClient()
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editNumero, setEditNumero] = useState(String(mesa.numero))
  const [editNombre, setEditNombre] = useState(mesa.nombre)
  const [editZona, setEditZona] = useState(mesa.zona || "__none__")
  const [editNewZoneInput, setEditNewZoneInput] = useState("")
  const [editCapacidad, setEditCapacidad] = useState(String(mesa.capacidad))

  // Note: key={mesa.id} on the component forces full remount when mesa changes,
  // so editing state is automatically reset and no useEffect is needed

  const activeOrders = orders.filter((o) => ["recibido", "preparando", "listo_para_retirar"].includes(o.estado))

  // Edit mesa mutation
  const editMesaMutation = useMutation({
    mutationFn: async (data: { numero: number; nombre: string; zona: string; capacidad: number }) => {
      const res = await fetch(`/api/negocio/mesas/${mesa.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || "Error actualizando mesa")
      }
      return res.json()
    },
    onSuccess: (updatedMesa) => {
      queryClient.setQueryData<Mesa[]>(["mesas", negocio.id], (old) =>
        old ? old.map((m) => m.id === updatedMesa.id ? updatedMesa : m) : []
      )
      queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })
      toast.success("Mesa actualizada")
      setIsEditing(false)
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const handleSaveEdit = () => {
    const numero = parseInt(editNumero)
    if (isNaN(numero) || numero < 1) {
      toast.error("Ingresá un número de mesa válido")
      return
    }
    editMesaMutation.mutate({
      numero,
      nombre: editNombre.trim(),
      zona: editZona === "__none__" ? "" : editZona === "__new__" ? editNewZoneInput.trim() : editZona.trim(),
      capacidad: parseInt(editCapacidad) || 4,
    })
  }

  // Update order status mutation
  const updateStatusMutation = useMutation({
    mutationFn: async ({ pedidoId, estado }: { pedidoId: string; estado: string }) => {
      const res = await fetch("/api/negocio/pedidos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pedidoId, estado }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || "Error actualizando pedido")
      }
      return res.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mesa-orders", negocio.id] })
      queryClient.invalidateQueries({ queryKey: ["negocio-pedidos", negocio.id] })
      // Invalidate tab counts so Pedidos badge updates instantly
      queryClient.invalidateQueries({ queryKey: [TAB_COUNTS_KEY] })
      // Invalidate mozo stats so mozo order counts update
      queryClient.invalidateQueries({ queryKey: ["mozo-stats", negocio.id] })
      // Invalidate salon stats so Estadísticas sub-tab updates instantly
      queryClient.invalidateQueries({ queryKey: ["salon-stats", negocio.id] })
      toast.success("Estado actualizado")
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const getNextAction = (estado: string): { label: string; nextEstado: string; color: string } | null => {
    switch (estado) {
      case "recibido": return { label: "Preparar", nextEstado: "preparando", color: "bg-orange-500 hover:bg-orange-600" }
      case "preparando": return { label: "Listo para servir", nextEstado: "listo_para_retirar", color: "bg-emerald-500 hover:bg-emerald-600" }
      case "listo_para_retirar": return { label: "Entregado", nextEstado: "entregado", color: "bg-primary hover:bg-primary/90" }
      default: return null
    }
  }

  const status = activeOrders.length > 0
    ? (["recibido", "preparando", "listo_para_retirar"].find(s => activeOrders.some(o => o.estado === s)) ?? null)
    : null

  // Existing zonas from all mesas (for zone selector)
  const existingZonas = [...new Set(allMesas.map(m => m.zona).filter(Boolean))]

  return (
    <>
      <DrawerHeader className="text-left shrink-0">
        <DrawerTitle className="flex items-center gap-3">
          <div className={cn(
            "w-10 h-10 rounded-xl flex items-center justify-center font-extrabold text-lg shrink-0",
            !status && "bg-muted text-foreground",
            status === "recibido" && "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
            status === "preparando" && "bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300",
            status === "listo_para_retirar" && "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300",
          )}>
            {mesa.numero}
          </div>
          <div className="flex-1 min-w-0">
            <span className="text-base font-bold">
              Mesa {mesa.numero}
              {mesa.nombre && ` — ${mesa.nombre}`}
            </span>
            <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
              <Users className="h-3 w-3" />
              <span>{mesa.capacidad} personas</span>
              {mesa.zona && (
                <>
                  <MapPin className="h-3 w-3" />
                  <span>{mesa.zona}</span>
                </>
              )}
              {mesa.empleado && (
                <>
                  <UserCheck className="h-3 w-3 text-blue-500" />
                  <span className="text-blue-600 dark:text-blue-400 font-medium">{mesa.empleado.nombre}</span>
                </>
              )}
              {!mesa.activa && (
                <Badge variant="secondary" className="text-[9px] h-4 px-1.5">Inactiva</Badge>
              )}
            </div>
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 rounded-lg shrink-0"
            onClick={() => {
              if (isEditing) {
                setIsEditing(false)
              } else {
                setEditNumero(String(mesa.numero))
                setEditNombre(mesa.nombre)
                setEditZona(mesa.zona || "__none__")
                setEditCapacidad(String(mesa.capacidad))
                setIsEditing(true)
              }
            }}
          >
            {isEditing ? <X className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
          </Button>
        </DrawerTitle>
      </DrawerHeader>

      <div className="flex-1 overflow-y-auto px-4 pb-4 min-h-0 overscroll-contain" style={{ WebkitOverflowScrolling: "touch" }}>
        {/* Edit form */}
        <AnimatePresence>
          {isEditing && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="mb-4 p-3 rounded-xl border border-border/50 bg-muted/20 space-y-3"
            >
              <p className="text-xs font-semibold">Editar mesa</p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[11px] font-semibold mb-1 block">Número *</Label>
                  <Input
                    type="number" min={1}
                    value={editNumero}
                    onChange={(e) => setEditNumero(e.target.value)}
                    className="rounded-xl h-8 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[11px] font-semibold mb-1 block">Capacidad</Label>
                  <Input
                    type="number" min={1}
                    value={editCapacidad}
                    onChange={(e) => setEditCapacidad(e.target.value)}
                    className="rounded-xl h-8 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[11px] font-semibold mb-1 block">Nombre</Label>
                  <Input
                    value={editNombre}
                    onChange={(e) => setEditNombre(e.target.value)}
                    className="rounded-xl h-8 text-sm"
                    placeholder="Patio 1"
                  />
                </div>
                <div>
                  <Label className="text-[11px] font-semibold mb-1 block">Zona</Label>
                  {existingZonas.length === 0 ? (
                    <Input
                      value={editZona === "__none__" ? "" : editZona}
                      onChange={(e) => setEditZona(e.target.value || "__none__")}
                      className="rounded-xl h-8 text-sm"
                      placeholder="Patio, Adentro..."
                    />
                  ) : (
                    <div className="space-y-1.5">
                      <Select value={editZona === "__new__" ? "__new__" : editZona} onValueChange={(v) => { setEditZona(v); if (v !== "__new__") setEditNewZoneInput("") }}>
                        <SelectTrigger className="rounded-xl h-8 text-sm">
                          <SelectValue placeholder="Sin zona" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">Sin zona</SelectItem>
                          {existingZonas.map((z) => (
                            <SelectItem key={z} value={z}>{z}</SelectItem>
                          ))}
                          <SelectItem value="__new__">+ Nueva zona...</SelectItem>
                        </SelectContent>
                      </Select>
                      {editZona === "__new__" && (
                        <Input
                          value={editNewZoneInput}
                          onChange={(e) => setEditNewZoneInput(e.target.value)}
                          className="rounded-xl h-8 text-sm"
                          placeholder="Nombre de la zona"
                          autoFocus
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="rounded-xl gap-1.5 font-semibold h-7 text-xs flex-1"
                  style={{ backgroundColor: negocio.colorPrincipal }}
                  onClick={handleSaveEdit}
                  disabled={editMesaMutation.isPending}
                >
                  {editMesaMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                  Guardar cambios
                </Button>
                <Button size="sm" variant="outline" className="rounded-xl h-7 text-xs" onClick={() => setIsEditing(false)} disabled={editMesaMutation.isPending}>
                  Cancelar
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Mesa actions toolbar */}
        <div className="flex items-center gap-2 mb-4 flex-wrap">
          <Button size="sm" variant="outline" className="rounded-xl gap-1.5 h-8 text-xs" onClick={onGenerateQR}>
            <QrCode className="h-3.5 w-3.5" />
            QR
          </Button>
          <Button size="sm" variant="outline" className="rounded-xl gap-1.5 h-8 text-xs" onClick={onCopyLink}>
            {copiedId === mesa.id ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Link2 className="h-3.5 w-3.5" />}
            {copiedId === mesa.id ? "Copiado" : "Link"}
          </Button>
          {enlacesMesaBloqueados && (
            <p
              className="order-last basis-full flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300"
              data-testid="mesa-enlace-bloqueado-dueno"
            >
              <MapPin className="mt-px h-3.5 w-3.5 shrink-0" />
              {MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO}
            </p>
          )}
          <Button
            size="sm"
            variant="outline"
            className={cn("rounded-xl gap-1.5 h-8 text-xs", !mesa.activa && "text-emerald-600 border-emerald-200 dark:border-emerald-800")}
            onClick={() => onToggleActiva(!mesa.activa)}
            disabled={isToggling}
          >
            {mesa.activa ? <PowerOff className="h-3.5 w-3.5" /> : <Power className="h-3.5 w-3.5" />}
            {mesa.activa ? "Desactivar" : "Activar"}
          </Button>
          {!deleteConfirm ? (
            <Button size="sm" variant="outline" className="rounded-xl gap-1.5 h-8 text-xs text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20" onClick={() => setDeleteConfirm(true)}>
              <Trash2 className="h-3.5 w-3.5" />
              Eliminar
            </Button>
          ) : (
            <div className="flex items-center gap-1">
              <Button size="sm" variant="destructive" className="rounded-xl h-8 text-xs" onClick={onDelete} disabled={isDeleting}>
                {isDeleting ? "..." : "Confirmar"}
              </Button>
              <Button size="sm" variant="outline" className="rounded-xl h-8 text-xs" onClick={() => setDeleteConfirm(false)}>
                No
              </Button>
            </div>
          )}
        </div>

        {/* P0-D.3B: estado técnico de ocupación de mesa y cierre seguro */}
        <div className="mb-4 p-3 rounded-xl border border-border/50 bg-muted/20 flex items-center justify-between gap-2 flex-wrap">
          <MesaOccupancyControl
            mesaId={mesa.id}
            mesaNumero={mesa.numero}
            refreshKey={occupationRefreshKey}
            onClosed={() => queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })}
            onAccessDenied={() => queryClient.invalidateQueries({ queryKey: ["mesas", negocio.id] })}
            allowClose={false}
            actorFamily="negocio"
          />
          {/* P2: única acción normal de cierre — "Cerrar cuenta" (comercial, con bloqueo por pendientes). El cierre técnico de MesaOccupancyControl queda oculto (allowClose=false) para no ofrecer un bypass junto a esta acción. */}
          <MesaCuentaDialog mesaId={mesa.id} mesaNumero={mesa.numero} onClosed={onOccupationClosed} actorFamily="negocio" />
        </div>

        {/* Bugfix-2 [10]: asignar, reasignar o quitar el mozo de esta mesa */}
        <div className="flex items-center gap-2 mb-4 p-3 rounded-xl border border-border/50 bg-muted/20">
          <UserCheck className="h-4 w-4 text-muted-foreground shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-semibold text-muted-foreground mb-1">Mozo asignado</p>
            <Select
              value={mesa.empleadoId ?? "__none__"}
              onValueChange={(v) => {
                if (v === "__none__") {
                  onUnassignMozo()
                } else {
                  const mozo = mozos.find((m) => m.id === v)
                  if (mozo) onAssignMozo(mozo.codigo)
                }
              }}
              disabled={isAssigningMozo}
            >
              <SelectTrigger className="rounded-xl h-8 text-sm">
                <SelectValue placeholder="Sin asignar" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Sin asignar</SelectItem>
                {mozos.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.displayName ?? m.nombre} ({m.codigo})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {isAssigningMozo && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />}
        </div>

        {/* Active orders */}
        {activeOrders.length > 0 ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-bold">Pedidos activos</h4>
              <Badge className="text-[10px] h-5 px-1.5 bg-primary/10 text-primary border-0">
                {activeOrders.length}
              </Badge>
            </div>

            {activeOrders.map((order) => {
              const config = MESA_STATUS_CONFIG[order.estado]
              const nextAction = getNextAction(order.estado)
              const StatusIcon = config?.icon ?? Clock
              const timeAgo = getTimeAgo(order.fecha)

              return (
                <motion.div
                  key={order.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={cn(
                    "rounded-xl border p-3 space-y-2.5",
                    config?.bg ?? "bg-card border-border/50"
                  )}
                >
                  {/* Order header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <StatusIcon className={cn("h-4 w-4", config?.color ?? "text-muted-foreground")} />
                      <span className={cn("text-xs font-bold", config?.color ?? "text-muted-foreground")}>
                        {config?.label ?? order.estado}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground">{timeAgo}</span>
                  </div>

                  {/* Client & total */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">{order.clienteNombre || "Cliente"}</span>
                    <span className="text-sm font-bold">{formatPrice(order.total)}</span>
                  </div>

                  {/* Items detail */}
                  <div className="space-y-2">
                    {order.items.map((item) => {
                      const ingredientesQuitados = getIngredientesQuitadosNombres(item.ingredientesQuitados)
                      const varianteNombre = getPedidoItemVarianteNombre(item)
                      const hasDetails = (item.agregados?.length > 0) || (Object.keys(item.secciones || {}).length > 0) || (ingredientesQuitados.length > 0) || item.talle || item.color
                      return (
                        <div key={item.id}>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                              {item.cantidad > 1 && <span className="font-semibold">{item.cantidad}x </span>}
                              {item.nombre}
                              {/* P2-T56-R3A-P0-F1: variante del snapshot, sólo en render. */}
                              {varianteNombre && <span className="font-medium text-foreground"> · {varianteNombre}</span>}
                            </span>
                            <span className="text-muted-foreground font-medium">
                              {formatPrice(item.precio * item.cantidad)}
                            </span>
                          </div>
                          {hasDetails && (
                            <div className="ml-4 mt-1 space-y-1">
                              {(item.talle || item.color) && (
                                <div className="flex flex-wrap gap-1">
                                  {item.talle && <span className="text-[9px] px-1.5 py-0.5 rounded bg-muted font-medium">Talle: {item.talle}</span>}
                                  {item.color && <span className="text-[9px] px-1.5 py-0.5 rounded bg-muted font-medium">Color: {item.color}</span>}
                                </div>
                              )}
                              {Object.keys(item.secciones || {}).length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {Object.entries(item.secciones).map(([k, v]) => {
                                    let display: string
                                    if (typeof v === "string") {
                                      display = `${k}: ${v}`
                                    } else {
                                      const parts = Object.entries(v as Record<string, number>)
                                        .filter(([, qty]) => qty > 0)
                                        .map(([opt, qty]) => qty > 1 ? `${opt} x${qty}` : opt)
                                      display = `${k}: ${parts.join(", ")}`
                                    }
                                    return <span key={k} className="text-[9px] px-1.5 py-0.5 rounded bg-primary/10 text-primary font-medium">{display}</span>
                                  })}
                                </div>
                              )}
                              {item.agregados?.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {item.agregados.map((a, i) => (
                                    <span key={a.id ?? i} className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300 font-medium">+ {a.nombre}{a.precio > 0 ? ` ($${a.precio})` : ""}</span>
                                  ))}
                                </div>
                              )}
                              {ingredientesQuitados.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {ingredientesQuitados.map((ing, i) => (
                                    <span key={i} className="text-[9px] px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 dark:bg-orange-950/30 dark:text-orange-300 font-medium">Sin {ing}</span>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  {/* Action buttons */}
                  <div className="flex items-center gap-2">
                    {nextAction && (
                      <Button
                        size="sm"
                        className={cn("flex-1 rounded-xl gap-1.5 font-semibold h-8 text-xs text-white", nextAction.color)}
                        onClick={() => updateStatusMutation.mutate({ pedidoId: order.id, estado: nextAction.nextEstado })}
                        disabled={updateStatusMutation.isPending}
                      >
                        {updateStatusMutation.isPending ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        {nextAction.label}
                      </Button>
                    )}
                    <CancelarPedidoMesaDialog
                      pedidoId={order.id}
                      estado={order.estado}
                      metodoEntrega={order.metodoEntrega}
                      referencia={order.mesaNumero != null ? `Mesa ${order.mesaNumero}` : undefined}
                      actorFamily="negocio"
                      onCancelled={() => {
                        queryClient.invalidateQueries({ queryKey: ["mesa-orders", negocio.id] })
                        queryClient.invalidateQueries({ queryKey: ["negocio-pedidos", negocio.id] })
                        queryClient.invalidateQueries({ queryKey: [TAB_COUNTS_KEY] })
                        queryClient.invalidateQueries({ queryKey: ["salon-stats", negocio.id] })
                      }}
                      className={cn("h-8", nextAction ? "flex-1" : "w-full")}
                    />
                  </div>
                </motion.div>
              )
            })}
          </div>
        ) : (
          <div className="text-center py-8">
            <div className="w-12 h-12 rounded-xl mx-auto mb-3 flex items-center justify-center bg-muted/30">
              <Armchair className="h-6 w-6 text-muted-foreground/40" />
            </div>
            <p className="text-sm font-semibold text-muted-foreground">Sin pedidos activos</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Cuando un cliente haga un pedido desde esta mesa, aparecerá aquí
            </p>
          </div>
        )}

      </div>

      <DrawerFooter className="border-t pt-3">
        <Button variant="outline" className="rounded-xl" onClick={onClose}>
          Cerrar
        </Button>
      </DrawerFooter>
    </>
  )
}

// ============================================
// Historial Sub-Tab
// ============================================
// P2-T55-R1: modelo de filtro de historial de Salón. Mismo patrón que
// `StatsFilter` (T50) — el filtro custom (día/mes/rango) reemplaza por
// completo al quick filter cuando está aplicado, y viceversa — pero SIN
// el modo "todo": decisión de producto explícita, no agregar un nuevo
// quick filter "Todo" a Historial (ver P2_T55_R1 task spec §2).
export type HistorialQuickPeriodo = "hoy" | "semana" | "mes"
export type HistorialFilter =
  | { kind: "quick"; periodo: HistorialQuickPeriodo }
  | { kind: "day"; fecha: string }
  | { kind: "month"; mes: string }
  | { kind: "range"; desde: string; hasta: string }

export function buildHistorialQuery(filter: HistorialFilter): string {
  const params = new URLSearchParams()
  switch (filter.kind) {
    case "quick":
      params.set("periodo", filter.periodo)
      break
    case "day":
      params.set("fecha", filter.fecha)
      break
    case "month":
      params.set("mes", filter.mes)
      break
    case "range":
      params.set("desde", filter.desde)
      params.set("hasta", filter.hasta)
      break
  }
  return params.toString()
}

export function getHistorialFilterQueryKey(
  negocioId: string,
  mesaNumero: number | undefined,
  filter: HistorialFilter
): (string | number)[] {
  const base: (string | number)[] = ["mesa-history", negocioId, mesaNumero ?? "none"]
  switch (filter.kind) {
    case "quick":
      return [...base, "quick", filter.periodo]
    case "day":
      return [...base, "day", filter.fecha]
    case "month":
      return [...base, "month", filter.mes]
    case "range":
      return [...base, "range", filter.desde, filter.hasta]
  }
}

const HISTORIAL_QUICK_PERIODO_LABELS: Record<HistorialQuickPeriodo, string> = {
  hoy: "Hoy",
  semana: "Semana",
  mes: "Mes",
}

export function getHistorialFilterLabel(filter: HistorialFilter): string {
  switch (filter.kind) {
    case "quick":
      return HISTORIAL_QUICK_PERIODO_LABELS[filter.periodo]
    case "day":
      return formatDayLabel(filter.fecha)
    case "month":
      return formatMonthLabel(filter.mes)
    case "range":
      return `${formatDayLabel(filter.desde)} – ${formatDayLabel(filter.hasta)}`
  }
}

function HistorialSubTab({ negocio }: { negocio: SalonTabProps["negocio"] }) {
  const [appliedFilter, setAppliedFilter] = useState<HistorialFilter>({ kind: "quick", periodo: "hoy" })
  const [selectedMesa, setSelectedMesa] = useState<Mesa | null>(null)
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false)
  const [selectedHistoryAccount, setSelectedHistoryAccount] = useState<CuentaMesaHistorialResult | null>(null)

  const [popoverOpen, setPopoverOpen] = useState(false)
  const [draftMode, setDraftMode] = useState<"day" | "month" | "range">("day")
  const [draftDate, setDraftDate] = useState<Date | undefined>(undefined)
  const now = new Date()
  const [draftYear, setDraftYear] = useState<number>(now.getFullYear())
  const [draftMonth, setDraftMonth] = useState<number>(now.getMonth() + 1)
  const [draftRange, setDraftRange] = useState<DateRange | undefined>(undefined)
  const yearOptions = Array.from({ length: 6 }, (_, i) => now.getFullYear() - i)

  // Fetch mesas
  const { data: mesas = [], isLoading: mesasLoading } = useQuery<Mesa[]>({
    queryKey: ["mesas", negocio.id],
    queryFn: async () => {
      const res = await fetch("/api/negocio/mesas")
      if (!res.ok) throw new Error("Error cargando mesas")
      return res.json()
    },
  })

  // Fetch history for selected mesa
  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: getHistorialFilterQueryKey(negocio.id, selectedMesa?.numero, appliedFilter),
    queryFn: async () => {
      const res = await fetch(`/api/negocio/pedidos?metodoEntrega=mesa&mesaNumero=${selectedMesa!.numero}&estado=historial&limit=50&${buildHistorialQuery(appliedFilter)}`)
      if (!res.ok) throw new Error("Error cargando historial")
      return res.json() as Promise<{ cuentas: CuentaMesaHistorialResult[]; pagination: { total: number } }>
    },
    enabled: !!selectedMesa && historyDrawerOpen,
  })

  const handleMesaClick = (mesa: Mesa) => {
    setSelectedMesa(mesa)
    setHistoryDrawerOpen(true)
  }

  const handleQuickFilterClick = (periodo: HistorialQuickPeriodo) => {
    setAppliedFilter({ kind: "quick", periodo })
  }

  const handlePopoverOpenChange = (open: boolean) => {
    setPopoverOpen(open)
    if (!open) return
    if (appliedFilter.kind === "day") {
      setDraftMode("day")
      setDraftDate(isoDateStringToDate(appliedFilter.fecha))
    } else if (appliedFilter.kind === "month") {
      setDraftMode("month")
      const [y, m] = appliedFilter.mes.split("-").map(Number)
      setDraftYear(y)
      setDraftMonth(m)
    } else if (appliedFilter.kind === "range") {
      setDraftMode("range")
      setDraftRange({
        from: isoDateStringToDate(appliedFilter.desde),
        to: isoDateStringToDate(appliedFilter.hasta),
      })
    } else {
      setDraftMode("day")
      setDraftDate(undefined)
      setDraftRange(undefined)
    }
  }

  const rangeValidation = validateStatsRangeDraft(
    draftRange?.from ? dateToIsoDateString(draftRange.from) : undefined,
    draftRange?.to ? dateToIsoDateString(draftRange.to) : undefined
  )

  const canApply =
    draftMode === "day" ? Boolean(draftDate) : draftMode === "month" ? true : rangeValidation.valid

  const handleApplyCustomFilter = () => {
    if (draftMode === "day" && draftDate) {
      setAppliedFilter({ kind: "day", fecha: dateToIsoDateString(draftDate) })
      setPopoverOpen(false)
    } else if (draftMode === "month") {
      setAppliedFilter({ kind: "month", mes: `${draftYear}-${String(draftMonth).padStart(2, "0")}` })
      setPopoverOpen(false)
    } else if (draftMode === "range" && rangeValidation.valid) {
      setAppliedFilter({
        kind: "range",
        desde: dateToIsoDateString(draftRange!.from!),
        hasta: dateToIsoDateString(draftRange!.to!),
      })
      setPopoverOpen(false)
    }
  }

  // P2-T55-R1 §2: "Limpiar" dentro del selector custom vuelve siempre al
  // quick filter histórico por defecto (Hoy) — nunca a "ausencia total de
  // periodo" (eso sería un comportamiento de producto nuevo, no pedido).
  const handleClearCustomFilter = () => {
    setAppliedFilter({ kind: "quick", periodo: "hoy" })
    setPopoverOpen(false)
  }

  if (mesasLoading) {
    return (
      <div className="space-y-3">
        <div className="flex gap-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8 w-20 rounded-full" />
          ))}
        </div>
        <div className="grid grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="aspect-square rounded-2xl" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Period filter + custom date filter — mismo patrón visual de
          segmented control que EstadisticasSubTab (P2-T55-R1B: paridad
          visual, misma lógica, sin agregar el modo "todo" de T50). */}
      <div className="flex items-center gap-2">
        <div className="flex bg-muted/60 rounded-xl p-1 flex-1 min-w-0">
          {(["hoy", "semana", "mes"] as const).map((p) => {
            const isActive = appliedFilter.kind === "quick" && appliedFilter.periodo === p
            return (
              <button
                key={p}
                onClick={() => handleQuickFilterClick(p)}
                className={cn(
                  "flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all",
                  isActive
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {p === "hoy" ? "Hoy" : p === "semana" ? "Semana" : "Mes"}
              </button>
            )
          })}
        </div>

        <Popover open={popoverOpen} onOpenChange={handlePopoverOpenChange}>
          <PopoverTrigger asChild>
            <button
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border shrink-0 max-w-[128px]",
                appliedFilter.kind !== "quick"
                  ? "border-transparent"
                  : "border-border/50 text-muted-foreground hover:text-foreground bg-background"
              )}
              style={
                appliedFilter.kind !== "quick"
                  ? { backgroundColor: `${negocio.colorPrincipal}15`, color: negocio.colorPrincipal }
                  : undefined
              }
            >
              <Calendar className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {appliedFilter.kind === "quick" ? "Elegir fecha" : getHistorialFilterLabel(appliedFilter)}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="w-[min(320px,calc(100vw-2rem))] p-3 space-y-3"
          >
            <div className="flex bg-muted/60 rounded-lg p-1">
              {(["day", "month", "range"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setDraftMode(m)}
                  className={cn(
                    "flex-1 py-1 rounded-md text-[11px] font-semibold transition-all",
                    draftMode === m
                      ? "bg-background shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {m === "day" ? "Día" : m === "month" ? "Mes" : "Rango"}
                </button>
              ))}
            </div>

            {draftMode === "day" && (
              <div className="flex justify-center">
                <StatsDatePicker mode="single" selected={draftDate} onSelect={setDraftDate} />
              </div>
            )}

            {draftMode === "month" && (
              <div className="flex gap-2">
                <Select value={String(draftMonth)} onValueChange={(v) => setDraftMonth(Number(v))}>
                  <SelectTrigger className="flex-1 h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTH_LABELS.map((label, idx) => (
                      <SelectItem key={label} value={String(idx + 1)}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={String(draftYear)} onValueChange={(v) => setDraftYear(Number(v))}>
                  <SelectTrigger className="w-24 h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {yearOptions.map((year) => (
                      <SelectItem key={year} value={String(year)}>
                        {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {draftMode === "range" && (
              <div className="space-y-2">
                <div className="flex justify-center">
                  <StatsDatePicker
                    mode="range"
                    numberOfMonths={1}
                    selected={draftRange}
                    onSelect={setDraftRange}
                  />
                </div>
                {draftRange?.from && draftRange?.to && (
                  <p className="text-[11px] text-muted-foreground text-center">
                    {formatDayLabel(dateToIsoDateString(draftRange.from))} –{" "}
                    {formatDayLabel(dateToIsoDateString(draftRange.to))}
                  </p>
                )}
                {!rangeValidation.valid && rangeValidation.reason === "reversed" && (
                  <p className="text-[11px] text-red-500 text-center">
                    &quot;Desde&quot; no puede ser posterior a &quot;Hasta&quot;
                  </p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              {appliedFilter.kind !== "quick" && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs mr-auto"
                  onClick={handleClearCustomFilter}
                >
                  Limpiar
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs"
                onClick={() => setPopoverOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                size="sm"
                className="h-8 text-xs"
                onClick={handleApplyCustomFilter}
                disabled={!canApply}
              >
                Aplicar
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Mesa grid — grouped by zona */}
      {mesas.length === 0 ? (
        <div className="text-center py-12">
          <Armchair className="h-10 w-10 mx-auto text-muted-foreground/30" />
          <p className="text-sm text-muted-foreground mt-2">No hay mesas creadas</p>
        </div>
      ) : (() => {
        // Group mesas by zona
        const zonaGroups = new Map<string, Mesa[]>()
        for (const mesa of mesas) {
          const key = mesa.zona || ""
          if (!zonaGroups.has(key)) zonaGroups.set(key, [])
          zonaGroups.get(key)!.push(mesa)
        }
        // Sort: named zones first, then "Sin zona"
        const sortedZonas = [...zonaGroups.keys()].sort((a, b) => {
          if (!a) return 1
          if (!b) return -1
          return a.localeCompare(b)
        })

        return (
          <div className="space-y-4">
            {sortedZonas.map((zona) => {
              const zoneMesas = zonaGroups.get(zona)!
              return (
                <div key={zona || "__no_zona__"}>
                  {zona && (
                    <div className="flex items-center gap-2 mb-2">
                      <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-xs font-semibold text-muted-foreground">{zona}</span>
                      <span className="text-[10px] text-muted-foreground/60">({zoneMesas.length})</span>
                    </div>
                  )}
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                    {zoneMesas.map((mesa) => (
                      <button
                        key={mesa.id}
                        onClick={() => handleMesaClick(mesa)}
                        className={cn(
                          "flex flex-col items-center justify-center gap-1.5 p-3 rounded-2xl border transition-all",
                          mesa.activa
                            ? "border-border/50 bg-card hover:bg-accent/50 hover:border-primary/30"
                            : "border-border/30 bg-muted/30 opacity-50"
                        )}
                      >
                        <Armchair className={cn("h-5 w-5", mesa.activa ? "text-foreground" : "text-muted-foreground/50")} />
                        <span className="text-sm font-bold">{mesa.numero}</span>
                        {mesa.nombre && (
                          <span className="text-[10px] text-muted-foreground truncate max-w-full">{mesa.nombre}</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )
      })()}

      {/* History Drawer */}
      <Drawer open={historyDrawerOpen} onOpenChange={setHistoryDrawerOpen}>
        <DrawerContent>
          <DrawerHeader className="text-left">
            <DrawerTitle className="flex items-center gap-2">
              <Armchair className="h-4 w-4" />
              Mesa {selectedMesa?.numero}{selectedMesa?.nombre ? ` · ${selectedMesa.nombre}` : ""}
            </DrawerTitle>
          </DrawerHeader>
          <div className="px-4 pb-8">
            {historyLoading ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-12 rounded-lg bg-muted/30 animate-pulse" />
                ))}
              </div>
            ) : historyData?.cuentas && historyData.cuentas.length > 0 ? (
              <div className="space-y-2">
                {historyData.cuentas.map((account) => (
                  <div
                    key={account.ocupacionId ?? `legacy-${account.pedidos[0]?.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/40 bg-card/50 px-3 py-2"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-muted-foreground">{getTimeAgo(account.pedidos[0]?.fecha ?? "")}</span>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "text-[9px] h-4 px-1.5 font-medium border-0",
                            account.legacy
                              ? "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                              : "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
                          )}
                        >
                          {account.legacy ? "Sin ocupación vinculada" : account.estadoOcupacion === "cerrada" ? "Cerrada" : "Histórica"}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                        {account.pedidos.length} {account.pedidos.length === 1 ? "pedido" : "pedidos"} · {account.pedidos.reduce((sum, pedido) => sum + pedido.items.length, 0)} ítems
                      </p>
                      {account.metodoPago && account.pagoConfirmadoEn && (
                        <p className="text-[10px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                          Pago: {account.metodoPago === "efectivo" ? "Efectivo" : "Transferencia"}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-xs font-bold">{formatPrice(account.totalGeneral)}</span>
                      <Button type="button" variant="ghost" size="sm" className="h-7 rounded-lg px-2 text-[10px]" onClick={() => setSelectedHistoryAccount(account)}>
                        Ver detalle
                      </Button>
                    </div>
                  </div>
                ))}
                {historyData.pagination.total > 50 && (
                  <p className="text-[10px] text-muted-foreground text-center pt-1">
                    Mostrando los últimos 50 de {historyData.pagination.total} pedidos
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground text-center py-4">No hay pedidos anteriores</p>
            )}
          </div>
        </DrawerContent>
      </Drawer>

      <Dialog open={selectedHistoryAccount != null} onOpenChange={(open) => !open && setSelectedHistoryAccount(null)}>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto rounded-2xl">
          {selectedHistoryAccount && (
            <>
              <DialogHeader>
                <DialogTitle>Cuenta histórica{selectedHistoryAccount.mesaNumero != null ? ` · Mesa ${selectedHistoryAccount.mesaNumero}` : ""}</DialogTitle>
                <DialogDescription>Detalle completo de la ocupación, solo lectura.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/50 bg-card p-3 text-xs text-muted-foreground">
                  <span>{selectedHistoryAccount.pedidos.length} {selectedHistoryAccount.pedidos.length === 1 ? "pedido" : "pedidos"} · Total {formatPrice(selectedHistoryAccount.totalGeneral)}</span>
                  {!selectedHistoryAccount.legacy && selectedHistoryAccount.mesaNumero != null && selectedHistoryAccount.iniciadaEn && (
                    <MesaAccountTicketDialog
                      input={{
                        negocio: { nombre: negocio.nombre },
                        mesa: { numero: selectedHistoryAccount.mesaNumero },
                        ocupacion: { iniciadaEn: selectedHistoryAccount.iniciadaEn, cerradaEn: selectedHistoryAccount.cerradaEn, estado: selectedHistoryAccount.estadoOcupacion ?? "cerrada" },
                        cuenta: selectedHistoryAccount,
                      }}
                    />
                  )}
                </div>
                <MesaAccountDetail cuenta={selectedHistoryAccount} />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ============================================
// Empleados Section
// ============================================
function EmpleadosSection({ negocio, slug }: { negocio: SalonTabProps["negocio"]; slug: string }) {
  const queryClient = useQueryClient()
  const areaOptions = areaOperativaOptionsFor(negocio.rubro)
  const [showAddForm, setShowAddForm] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [copiedInvitationId, setCopiedInvitationId] = useState<string | null>(null)
  const [generatedInvitation, setGeneratedInvitation] = useState<GeneratedMozoInvitation | null>(null)

  const [formCodigo, setFormCodigo] = useState("")
  const [formArea, setFormArea] = useState<string>("sin_asignar")

  const [editCodigo, setEditCodigo] = useState("")
  const [editArea, setEditArea] = useState<string>("sin_asignar")

  const { data: empleados, isLoading: empleadosLoading } = useQuery<Empleado[]>({
    queryKey: ["empleados", negocio.id],
    queryFn: async () => {
      const res = await fetch("/api/negocio/empleados")
      if (!res.ok) throw new Error("Error cargando empleados")
      return res.json()
    },
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  })

  const { data: invitationsData, isLoading: invitationsLoading } = useQuery<{ invitaciones: MozoInvitation[] }>({
    queryKey: ["mozo-invitaciones", negocio.id],
    queryFn: async () => {
      const res = await fetch("/api/negocio/mozos/invitaciones", { cache: "no-store" })
      if (!res.ok) throw new Error("Error cargando invitaciones")
      return res.json()
    },
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  })

  // Fetch mesas to show assigned mesas per mozo
  const { data: mesas = [] } = useQuery<Mesa[]>({
    queryKey: ["mesas", negocio.id],
    queryFn: async () => {
      const res = await fetch("/api/negocio/mesas")
      if (!res.ok) throw new Error("Error cargando mesas")
      return res.json()
    },
  })

  // Fetch mozo stats
  const { data: mozoStatsData } = useQuery<{ stats: Array<{ id: string; nombre: string; codigo: string; totalPedidos: number; pedidosHoy: number; pedidosSemana: number; totalRevenue: number }> }>({
    queryKey: ["mozo-stats", negocio.id],
    queryFn: async () => {
      const res = await fetch("/api/negocio/mozos/stats")
      if (!res.ok) throw new Error("Error cargando estadísticas")
      return res.json()
    },
    refetchInterval: 15000,
  })

  // Build map of empleadoId → assigned mesa numbers
  const mozoMesasMap = useMemo(() => {
    const map = new Map<string, number[]>()
    for (const mesa of mesas) {
      if (mesa.empleadoId) {
        if (!map.has(mesa.empleadoId)) map.set(mesa.empleadoId, [])
        map.get(mesa.empleadoId)!.push(mesa.numero)
      }
    }
    return map
  }, [mesas])

  const invitationByEmpleado = useMemo(() => {
    const map = new Map<string, MozoInvitation>()
    const invitaciones = invitationsData?.invitaciones ?? []
    for (const invitation of invitaciones) {
      if (!invitation.empleadoObjetivoId) continue
      const current = map.get(invitation.empleadoObjetivoId)
      if (!current || new Date(invitation.createdAt).getTime() > new Date(current.createdAt).getTime()) {
        map.set(invitation.empleadoObjetivoId, invitation)
      }
    }
    return map
  }, [invitationsData])

  const addMutation = useMutation({
    mutationFn: async (data: { codigo: string; rol: string; areaOperativa: string }) => {
      const res = await fetch("/api/negocio/empleados", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || "Error creando empleado")
      }
      return res.json()
    },
    onSuccess: (newEmpleado) => {
      queryClient.setQueryData<Empleado[]>(["empleados", negocio.id], (old) =>
        old ? [...old, newEmpleado] : [newEmpleado]
      )
      queryClient.invalidateQueries({ queryKey: ["empleados", negocio.id] })
      toast.success("Empleado creado correctamente")
      resetAddForm()
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const editMutation = useMutation({
    mutationFn: async (data: { id: string; codigo: string; rol: string; areaOperativa: string }) => {
      const res = await fetch(`/api/negocio/empleados/${data.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo: data.codigo, rol: data.rol, areaOperativa: data.areaOperativa }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || "Error actualizando mozo")
      }
      return res.json()
    },
    onSuccess: (updatedEmpleado) => {
      queryClient.setQueryData<Empleado[]>(["empleados", negocio.id], (old) =>
        old ? old.map((e) => e.id === updatedEmpleado.id ? updatedEmpleado : e) : []
      )
      queryClient.invalidateQueries({ queryKey: ["empleados", negocio.id] })
      toast.success("Empleado actualizado")
      setEditingId(null)
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/negocio/empleados/${id}`, { method: "DELETE" })
      if (!res.ok) throw new Error("Error eliminando empleado")
      return res.json()
    },
    onSuccess: (_, deletedId) => {
      queryClient.setQueryData<Empleado[]>(["empleados", negocio.id], (old) =>
        old ? old.filter((e) => e.id !== deletedId) : []
      )
      queryClient.invalidateQueries({ queryKey: ["empleados", negocio.id] })
      queryClient.invalidateQueries({ queryKey: ["mozo-invitaciones", negocio.id] })
      toast.success("Empleado eliminado")
      setDeleteConfirm(null)
    },
    onError: () => {
      toast.error("Error al eliminar el empleado")
    },
  })

  const toggleActivoMutation = useMutation({
    mutationFn: async ({ id, activo }: { id: string; activo: boolean }) => {
      const res = await fetch(`/api/negocio/empleados/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activo }),
      })
      if (!res.ok) throw new Error("Error actualizando empleado")
      return res.json()
    },
    onSuccess: (updatedEmpleado) => {
      queryClient.setQueryData<Empleado[]>(["empleados", negocio.id], (old) =>
        old ? old.map((e) => e.id === updatedEmpleado.id ? updatedEmpleado : e) : []
      )
      queryClient.invalidateQueries({ queryKey: ["empleados", negocio.id] })
    },
    onError: () => {
      toast.error("Error al actualizar el empleado")
    },
  })

  const generateInvitationMutation = useMutation({
    mutationFn: async (empleadoId: string) => {
      const res = await fetch("/api/negocio/mozos/invitaciones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ empleadoId }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || "Error generando código")
      }
      return data.invitacion as GeneratedMozoInvitation
    },
    onSuccess: (invitacion) => {
      setGeneratedInvitation(invitacion)
      queryClient.invalidateQueries({ queryKey: ["mozo-invitaciones", negocio.id] })
      toast.success("Código de unión generado")
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const revokeInvitationMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/negocio/mozos/invitaciones/${id}`, {
        method: "DELETE",
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Error revocando código")
      }
      return id
    },
    onSuccess: (id) => {
      if (generatedInvitation?.id === id) {
        setGeneratedInvitation(null)
      }
      queryClient.invalidateQueries({ queryKey: ["mozo-invitaciones", negocio.id] })
      toast.success("Código revocado")
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const resetAddForm = () => {
    setFormCodigo("")
    setFormArea("sin_asignar")
    setShowAddForm(false)
  }

  const copyInvitationCode = async (codigo: string, invitationId: string) => {
    try {
      await navigator.clipboard.writeText(codigo)
      setCopiedInvitationId(invitationId)
      toast.success("Código de unión copiado")
      setTimeout(() => setCopiedInvitationId(null), 2000)
    } catch {
      toast.error("No se pudo copiar el código")
    }
  }

  const handleAddEmpleado = () => {
    if (!formCodigo.trim()) {
      toast.error("Ingresá el código del empleado")
      return
    }
    addMutation.mutate({
      codigo: formCodigo.trim(),
      rol: "mozo",
      areaOperativa: formArea,
    })
  }

  const startEditing = (empleado: Empleado) => {
    setEditingId(empleado.id)
    setEditCodigo(empleado.codigo)
    setEditArea(empleado.areaOperativa ?? "sin_asignar")
  }

  const handleSaveEdit = (id: string) => {
    if (!editCodigo.trim()) {
      toast.error("El código es obligatorio")
      return
    }
    editMutation.mutate({
      id,
      codigo: editCodigo.trim(),
      rol: "mozo",
      areaOperativa: editArea,
    })
  }

  if (empleadosLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full rounded-xl" />
        <Skeleton className="h-14 w-full rounded-xl" />
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <AnimatePresence mode="wait">
        {!showAddForm ? (
          <motion.div key="add-button" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Button
              variant="outline"
              size="sm"
              className="w-full rounded-xl gap-2 border-dashed font-semibold"
              style={{ borderColor: `${negocio.colorPrincipal}40`, color: negocio.colorPrincipal }}
              onClick={() => setShowAddForm(true)}
            >
              <Plus className="h-4 w-4" />
              Agregar empleado
            </Button>
          </motion.div>
        ) : (
          <motion.div
            key="add-form"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="p-3 rounded-xl border border-border/50 bg-muted/20 space-y-3"
          >
            <p className="text-xs font-semibold">Nuevo empleado</p>
            <div>
              <Label className="text-[11px] font-semibold mb-1 block">Código interno *</Label>
              <Input
                value={formCodigo}
                onChange={(e) => setFormCodigo(e.target.value.toUpperCase())}
                className="rounded-xl h-8 text-sm font-mono"
                placeholder="MOZO1"
                maxLength={10}
                autoFocus
              />
              <p className="text-[10px] text-muted-foreground mt-1 leading-snug">
                La identidad personal la declara el empleado al vincular su CuentaOperativa.
              </p>
            </div>
            <div>
              <Label className="text-[11px] font-semibold mb-1 block">Área operativa</Label>
              <Select value={formArea} onValueChange={setFormArea}>
                <SelectTrigger className="rounded-xl h-8 text-sm">
                  <SelectValue placeholder="Sin área asignada" />
                </SelectTrigger>
                <SelectContent>
                  {areaOptions.map((a) => (
                    <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground mt-1 leading-snug">
                Define qué área verá el empleado en DeliGO Operaciones. Solo el administrador puede modificarla.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                className="rounded-xl gap-1.5 font-semibold h-7 text-xs flex-1"
                style={{ backgroundColor: negocio.colorPrincipal }}
                onClick={handleAddEmpleado}
                disabled={addMutation.isPending}
              >
                {addMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                Crear empleado
              </Button>
              <Button size="sm" variant="outline" className="rounded-xl h-7 text-xs" onClick={resetAddForm} disabled={addMutation.isPending}>
                Cancelar
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {empleados && empleados.length > 0 ? (
        <div className="space-y-2 max-h-96 overflow-y-auto scrollbar-thin">
          {empleados.map((empleado) => {
            const assignedMesas = mozoMesasMap.get(empleado.id) ?? []
            const stats = mozoStatsData?.stats?.find((s) => s.id === empleado.id)
            const totalPedidos = stats?.totalPedidos ?? 0
            const pedidosHoy = stats?.pedidosHoy ?? 0
            const linkedAccount = empleado.identityLinked === true || (empleado.cuentaOperativa && !empleado.cuentaOperativa.eliminado)
              ? empleado.cuentaOperativa
              : null
            const displayName = linkedAccount?.nombre ?? empleado.displayName ?? "Pendiente de vinculación"
            const pendingInvitation = invitationByEmpleado.get(empleado.id) ?? null
            const generatedForEmpleado = generatedInvitation?.empleadoObjetivoId === empleado.id
              ? generatedInvitation
              : null
            const currentInvitation = generatedForEmpleado ?? pendingInvitation
            const invitationExpired = currentInvitation
              ? currentInvitation.estado === "vencido" || new Date(currentInvitation.expiresAt).getTime() <= Date.now()
              : false
            const invitationPending = !!currentInvitation && !invitationExpired && currentInvitation.estado === "pendiente"

            return (
              <motion.div
                key={empleado.id}
                layout
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className={cn(
                  "p-3 rounded-xl border transition-colors",
                  empleado.activo
                    ? "border-border/50 bg-background"
                    : "border-border/30 bg-muted/30 opacity-60"
                )}
              >
                {editingId === empleado.id ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <Label className="text-[11px] font-semibold mb-1 block">Identidad</Label>
                        <div className="rounded-xl border border-border/50 bg-muted/30 px-3 py-1.5 min-h-7">
                          <p className="text-sm truncate">{displayName}</p>
                          <p className="text-[10px] text-muted-foreground">
                            {linkedAccount ? "CuentaOperativa · sólo lectura" : "Pendiente de vinculación · sólo lectura"}
                          </p>
                        </div>
                      </div>
                      <div>
                        <Label className="text-[11px] font-semibold mb-1 block">Código</Label>
                        <Input
                          value={editCodigo}
                          onChange={(e) => setEditCodigo(e.target.value.toUpperCase())}
                          className="rounded-xl h-7 text-sm font-mono"
                          maxLength={10}
                        />
                      </div>
                    </div>
                    <div>
                      <Label className="text-[11px] font-semibold mb-1 block">Área operativa</Label>
                      <Select value={editArea} onValueChange={setEditArea}>
                        <SelectTrigger className="rounded-xl h-7 text-sm">
                          <SelectValue placeholder="Sin área asignada" />
                        </SelectTrigger>
                        <SelectContent>
                          {areaOptions.map((a) => (
                            <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-[10px] text-muted-foreground mt-1 leading-snug">
                        Define qué área verá el empleado en DeliGO Operaciones. Solo el administrador puede modificarla.
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        className="rounded-xl gap-1.5 font-semibold h-7 text-xs"
                        style={{ backgroundColor: negocio.colorPrincipal }}
                        onClick={() => handleSaveEdit(empleado.id)}
                        disabled={editMutation.isPending}
                      >
                        {editMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                        Guardar
                      </Button>
                      <Button
                        size="sm" variant="outline" className="rounded-xl h-7 text-xs gap-1.5"
                        onClick={() => setEditingId(null)}
                        disabled={editMutation.isPending}
                      >
                        <X className="h-3 w-3" />
                        Cancelar
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 font-bold text-xs cursor-pointer hover:opacity-80 transition-opacity"
                      style={{
                        backgroundColor: empleado.activo ? `${negocio.colorPrincipal}15` : "transparent",
                        color: empleado.activo ? negocio.colorPrincipal : "hsl(var(--muted-foreground))",
                        border: empleado.activo ? "none" : "1px solid hsl(var(--border))",
                      }}
                      onClick={() => startEditing(empleado)}
                      title="Editar empleado"
                    >
                      {empleado.codigo.substring(0, 2)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold truncate">{displayName}</p>
                        <Badge variant="outline" className="text-[10px] font-mono h-4 px-1.5">
                          {empleado.codigo}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[9px] h-4 px-1.5",
                            (!empleado.areaOperativa || empleado.areaOperativa === "sin_asignar") && "text-muted-foreground"
                          )}
                        >
                          {areaOperativaLabel(empleado.areaOperativa)}
                        </Badge>
                        {assignedMesas.length > 0 && (
                          <Badge className="text-[9px] h-4 px-1.5 border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400">
                            {assignedMesas.length} {assignedMesas.length === 1 ? "mesa" : "mesas"}
                          </Badge>
                        )}
                      </div>
                      {/* Assigned mesa numbers */}
                      {assignedMesas.length > 0 && (
                        <div className="flex items-center gap-1 mt-1 flex-wrap">
                          <Armchair className="h-3 w-3 text-muted-foreground/50" />
                          {assignedMesas.sort((a, b) => a - b).map((num) => (
                            <span key={num} className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-muted/50 text-muted-foreground">
                              {num}
                            </span>
                          ))}
                        </div>
                      )}
                      {/* Mozo stats */}
                      <div className="flex items-center gap-3 mt-1.5">
                        <div className="flex items-center gap-1">
                          <TrendingUp className="h-3 w-3 text-emerald-500" />
                          <span className={cn(
                            "text-[11px] font-semibold",
                            totalPedidos > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
                          )}>
                            {totalPedidos} {totalPedidos === 1 ? "pedido" : "pedidos"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Flame className={cn("h-3 w-3", pedidosHoy > 0 ? "text-orange-500" : "text-muted-foreground/50")} />
                          <span className={cn(
                            "text-[11px] font-semibold",
                            pedidosHoy > 0 ? "text-orange-600 dark:text-orange-400" : "text-muted-foreground"
                          )}>
                            {pedidosHoy} hoy
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 rounded-lg border border-border/50 bg-muted/20 p-2 space-y-1.5">
                        {linkedAccount ? (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <UserCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  Cuenta vinculada
                                </span>
                              </div>
                              <Badge className={cn(
                                "text-[9px] h-4 px-1.5 border-0",
                                empleado.activo
                                  ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400"
                                  : "bg-muted text-muted-foreground"
                              )}>
                                {empleado.activo ? "Activo" : "Inactivo"}
                              </Badge>
                            </div>
                            <p className="text-[10px] text-muted-foreground truncate">
                              Identidad personal de CuentaOperativa
                            </p>
                          </>
                        ) : currentInvitation ? (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {invitationPending ? (
                                  <Clock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                                ) : (
                                  <AlertCircle className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                )}
                                <span className={cn(
                                  "text-[11px] font-semibold",
                                  invitationPending
                                    ? "text-amber-700 dark:text-amber-400"
                                    : "text-muted-foreground"
                                )}>
                                  {invitationPending ? "Código pendiente" : "Código vencido"}
                                </span>
                              </div>
                              <span className="text-[10px] font-mono text-muted-foreground">
                                {currentInvitation.codePrefix}
                              </span>
                            </div>
                            <p className="text-[10px] text-muted-foreground">
                              {invitationPending
                                ? `Vence ${formatInvitationExpiry(currentInvitation.expiresAt)} (${getInvitationTimeLeft(currentInvitation.expiresAt)})`
                                : `Venció ${formatInvitationExpiry(currentInvitation.expiresAt)}`}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {generatedForEmpleado && invitationPending && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 rounded-lg text-[10px] gap-1 px-2"
                                  onClick={() => copyInvitationCode(generatedForEmpleado.codigo, generatedForEmpleado.id)}
                                >
                                  {copiedInvitationId === generatedForEmpleado.id ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  {copiedInvitationId === generatedForEmpleado.id ? "Copiado" : "Copiar código"}
                                </Button>
                              )}
                              {invitationPending && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 rounded-lg text-[10px] gap-1 px-2"
                                  onClick={() => revokeInvitationMutation.mutate(currentInvitation.id)}
                                  disabled={revokeInvitationMutation.isPending}
                                >
                                  {revokeInvitationMutation.isPending ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <X className="h-3 w-3" />
                                  )}
                                  Revocar
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 rounded-lg text-[10px] gap-1 px-2"
                                onClick={() => generateInvitationMutation.mutate(empleado.id)}
                                disabled={generateInvitationMutation.isPending || !empleado.activo}
                              >
                                {generateInvitationMutation.isPending ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RefreshCw className="h-3 w-3" />
                                )}
                                Generar nuevo
                              </Button>
                            </div>
                          </>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <AlertCircle className="h-3.5 w-3.5 text-muted-foreground/60" />
                              <span className="text-[11px] font-semibold text-muted-foreground">
                                Pendiente de vinculación
                              </span>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 rounded-lg text-[10px] gap-1 px-2"
                              onClick={() => generateInvitationMutation.mutate(empleado.id)}
                              disabled={generateInvitationMutation.isPending || invitationsLoading || !empleado.activo}
                            >
                              {generateInvitationMutation.isPending ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <UserPlus className="h-3 w-3" />
                              )}
                              {empleado.activo ? "Generar código de unión" : "Empleado inactivo"}
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="icon" variant="ghost"
                        className="h-8 w-8 rounded-lg"
                        onClick={() => toggleActivoMutation.mutate({ id: empleado.id, activo: !empleado.activo })}
                        title={empleado.activo ? "Desactivar" : "Activar"}
                        disabled={toggleActivoMutation.isPending}
                      >
                        {empleado.activo ? (
                          <PowerOff className="h-3.5 w-3.5 text-muted-foreground" />
                        ) : (
                          <Power className="h-3.5 w-3.5 text-emerald-500" />
                        )}
                      </Button>
                      {deleteConfirm === empleado.id ? (
                        <div className="flex items-center gap-1">
                          <Button
                            size="icon" variant="ghost"
                            className="h-8 w-8 rounded-lg text-red-500 hover:text-red-600 hover:bg-red-50"
                            onClick={() => deleteMutation.mutate(empleado.id)}
                            disabled={deleteMutation.isPending}
                          >
                            {deleteMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          </Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg" onClick={() => setDeleteConfirm(null)}>
                            <X className="h-3 w-3" />
                          </Button>
                        </div>
                      ) : (
                        <Button
                          size="icon" variant="ghost"
                          className="h-8 w-8 rounded-lg text-muted-foreground hover:text-red-500"
                          onClick={() => setDeleteConfirm(empleado.id)}
                          title="Eliminar empleado"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </motion.div>
            )
          })}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground text-center py-4">
          No hay empleados registrados. Agregá tu primer empleado.
        </p>
      )}
      <Dialog open={!!generatedInvitation} onOpenChange={(open) => {
        if (!open) setGeneratedInvitation(null)
      }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Código de unión generado</DialogTitle>
            <DialogDescription>
              Mostrá este código al empleado. No se podrá recuperar después de cerrar esta ventana.
            </DialogDescription>
          </DialogHeader>
          {generatedInvitation && (
            <div className="space-y-3">
              <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
                <p className="text-[11px] font-semibold text-muted-foreground mb-1">
                  {generatedInvitation.empleadoNombre}
                </p>
                <p className="font-mono text-sm break-all">{generatedInvitation.codigo}</p>
              </div>
              <p className="text-xs text-muted-foreground">
                Vence {formatInvitationExpiry(generatedInvitation.expiresAt)} ({getInvitationTimeLeft(generatedInvitation.expiresAt)}).
              </p>
            </div>
          )}
          <DialogFooter className="gap-2">
            {generatedInvitation && (
              <Button
                variant="outline"
                className="gap-2"
                onClick={() => copyInvitationCode(generatedInvitation.codigo, generatedInvitation.id)}
              >
                {copiedInvitationId === generatedInvitation.id ? (
                  <Check className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {copiedInvitationId === generatedInvitation.id ? "Copiado" : "Copiar código"}
              </Button>
            )}
            <Button onClick={() => setGeneratedInvitation(null)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ============================================
// Helpers
// ============================================
function getTimeAgo(dateStr: string): string {
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 1) return "Ahora"
  if (diffMins < 60) return `${diffMins} min`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours}h`
  return `${Math.floor(diffHours / 24)}d`
}

function formatInvitationExpiry(dateStr: string): string {
  return new Intl.DateTimeFormat("es-AR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(dateStr))
}

function getInvitationTimeLeft(dateStr: string): string {
  const diffMs = new Date(dateStr).getTime() - Date.now()
  if (diffMs <= 0) return "vencido"
  const diffMins = Math.ceil(diffMs / 60000)
  if (diffMins <= 1) return "vence en 1 min"
  if (diffMins < 60) return `vence en ${diffMins} min`
  const diffHours = Math.floor(diffMins / 60)
  const remainingMins = diffMins % 60
  if (remainingMins === 0) return `vence en ${diffHours}h`
  return `vence en ${diffHours}h ${remainingMins}m`
}

// ============================================
// Skeleton
// ============================================
function SalonSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-full rounded-xl" />
      <Card className="rounded-2xl border-border/50">
        <CardContent className="p-4 space-y-4">
          <Skeleton className="h-12 w-full rounded-xl" />
          <div className="grid grid-cols-4 gap-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="aspect-square rounded-2xl" />
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
