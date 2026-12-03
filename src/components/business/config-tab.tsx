"use client"

import { useState, useEffect, useRef } from "react"
import dynamic from "next/dynamic"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { motion } from "framer-motion"
import {
  Store,
  MessageSquare,
  Palette,
  Truck,
  CreditCard,
  Clock,
  Instagram,
  Facebook,
  Save,
  Loader2,
  Check,
  Camera,
  ImagePlus,
  Bell,
  BellOff,
  Copy,
  RefreshCw,
  Users,
  MapPin,
  ShoppingBag,
  DoorOpen,
  AlertCircle,
  CheckCircle2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Slider } from "@/components/ui/slider"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { ImageUpload } from "@/components/shared/image-upload"
import { usePushNotifications } from "@/hooks/use-push-notifications"
import { PushDebugPanel } from "@/components/shared/push-debug-panel"
import { recordPushDebugEvent } from "@/lib/push-debug-trace"
import { useAuthStore } from "@/store/auth-store"
import { clearPushManualOptOut, setPushManualOptOut } from "@/lib/push-manual-optout"
import { DeliveryZonesSection } from "./delivery-zones-section"
import { CoberturaComercialSection, PolygonMapEditor, useEstadoCoberturaDueno } from "./cobertura-comercial-section"
import type { PuntoMapa } from "@/components/maps/polygon-map-editor"

type AccionCoberturaCalibracion = { accion: "restablecer" } | { accion: "personalizar"; poligono: PuntoMapa[] }
import { TerminalesOperativasSection } from "./terminales-operativas-section"

// ============================================
// Types
// ============================================
interface ConfigTabProps {
  negocio: {
    id: string
    nombre: string
    slug: string
    rubro: string
    colorPrincipal: string
    mostrarVentas?: boolean
  }
  horarioMode?: string
  abiertoManual?: boolean
  onHorarioChange?: (changes: { horarioMode?: string; abiertoManual?: boolean }) => void
}

interface DiaHorario {
  abierto: boolean
  apertura: string
  cierre: string
  turno2: boolean
  apertura2: string
  cierre2: string
}

interface NegocioConfig {
  nombre: string
  whatsapp: string
  mensajeBienvenida: string
  colorPrincipal: string
  ofreceDelivery: boolean
  ofreceRetiro: boolean
  seguimientoDeliveryActivo: boolean
  precioDelivery: number
  tiempoEntrega: number
  aceptaTransferencia: boolean
  aliasBancario: string
  toleranciaCancelacion: number
  mostrarVentas: boolean
  horarios?: Record<string, DiaHorario>
  timezone?: string
  instagram: string
  facebook: string
  logoUrl: string | null
  bannerUrl: string | null
  repartidorCodigo: string | null
  lat: number | null
  lng: number | null
  // P0-B: fecha de la última confirmación explícita de ubicación (ISO string
  // vía JSON), null = todavía sin calibrar. Nunca se edita vía el estado
  // local `info` (no es un campo de formulario) — solo cambia como reflejo
  // directo de la respuesta del servidor (ver calibrarUbicacion).
  ubicacionCalibradaEn: string | null
  horarioMode?: string
  abiertoManual?: boolean
}

// ============================================
// Config Tab Component
// ============================================
export function ConfigTab({ negocio, horarioMode: horarioModeProp, abiertoManual: abiertoManualProp, onHorarioChange }: ConfigTabProps) {
  const queryClient = useQueryClient()

  // Fetch config
  const { data: config, isLoading } = useQuery<NegocioConfig>({
    queryKey: ["negocio-config", negocio.id],
    queryFn: async () => {
      const res = await fetch(`/api/negocio/config?negocioId=${negocio.id}`)
      if (!res.ok) throw new Error("Error cargando configuración")
      const json = await res.json()
      return json.data ?? json
    },
  })

  // Use prop-driven values with config query as fallback
  const effectiveHorarioMode = horarioModeProp ?? config?.horarioMode ?? "experto"
  const effectiveAbiertoManual = abiertoManualProp ?? config?.abiertoManual ?? true

  // Local state for each section
  const [info, setInfo] = useState<Partial<NegocioConfig>>({})
  const [delivery, setDelivery] = useState<Partial<NegocioConfig>>({})
  const [payments, setPayments] = useState<Partial<NegocioConfig>>({})
  const [orders, setOrders] = useState<Partial<NegocioConfig>>({})
  const [horarios, setHorarios] = useState<Record<string, DiaHorario> | null>(null)
  const [social, setSocial] = useState<Partial<NegocioConfig>>({})
  const [images, setImages] = useState<Partial<NegocioConfig>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [regeneratingCode, setRegeneratingCode] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  // Bugfix-3 [3]: solo afecta cómo se muestran/editan los horarios acá (los
  // valores siguen guardándose como string "HH:mm" 24h, igual que siempre).
  const [horaFormato, setHoraFormato] = useState<"24h" | "ampm">("24h")

  // Days map for horarios
  const dayLabels: Record<string, string> = {
    "1": "Lunes",
    "2": "Martes",
    "3": "Miércoles",
    "4": "Jueves",
    "5": "Viernes",
    "6": "Sábado",
    "7": "Domingo",
  }

  // Default horarios
  const defaultHorarios: Record<string, DiaHorario> = Object.fromEntries(
    Object.keys(dayLabels).map((d) => [d, { abierto: true, apertura: "09:00", cierre: "22:00", turno2: false, apertura2: "", cierre2: "" }])
  )

  // Initialize local state from fetched config
  const initialized = config !== undefined
  const mergedInfo = { ...config, ...info }
  const mergedDelivery = { ...config, ...delivery }
  const mergedPayments = { ...config, ...payments }
  const mergedOrders = { ...config, ...orders }
  const mergedSocial = { ...config, ...social }
  const mergedImages = { ...config, ...images }
  const mergedHorarios = horarios ?? config?.horarios ?? defaultHorarios

  // Real-time name availability check
  const [nameAvailable, setNameAvailable] = useState<boolean | null>(null)
  const [nameChecking, setNameChecking] = useState(false)
  const nameCheckTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const currentNombre = mergedInfo.nombre ?? ""

  useEffect(() => {
    const trimmed = currentNombre.trim()
    // Don't check if name hasn't changed from original
    if (!trimmed || trimmed === negocio.nombre) {
      setNameAvailable(null)
      setNameChecking(false)
      return
    }

    setNameChecking(true)
    setNameAvailable(null)

    if (nameCheckTimer.current) clearTimeout(nameCheckTimer.current)

    nameCheckTimer.current = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/auth/check-negocio-name?nombre=${encodeURIComponent(trimmed)}`
        )
        const data = await res.json()
        setNameAvailable(data.available)
      } catch {
        setNameAvailable(null)
      } finally {
        setNameChecking(false)
      }
    }, 400)

    return () => {
      if (nameCheckTimer.current) clearTimeout(nameCheckTimer.current)
    }
  }, [currentNombre, negocio.nombre])

  // Helper to update a single day's horario safely
  const updateDia = (dayNum: string, update: Partial<DiaHorario>) => {
    setHorarios((prev) => {
      const current = prev ?? config?.horarios ?? defaultHorarios
      return {
        ...current,
        [dayNum]: { ...(current[dayNum] ?? defaultHorarios[dayNum]), ...update },
      }
    })
  }

  // Save mutation
  const saveSection = async (section: string, data: Partial<NegocioConfig>) => {
    setSaving(section)
    try {
      // Excluir metadatos locales del formulario antes de enviar.
      const cleanData = Object.fromEntries(
        Object.entries(data).filter(([key]) => !key.startsWith("_"))
      ) as Partial<NegocioConfig>

      const res = await fetch(`/api/negocio/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...cleanData, negocioId: negocio.id }),
      })
      if (!res.ok) {
        let errorMsg = "Error al guardar la configuración"
        try {
          const errBody = await res.json()
          if (errBody.error) errorMsg = errBody.error
        } catch {}
        throw new Error(errorMsg)
      }
      // Reset local state so server data is used after refetch
      if (section === "horarios") setHorarios(null)
      queryClient.invalidateQueries({ queryKey: ["negocio-config", negocio.id] })
      toast.success("Configuración guardada")
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al guardar la configuración"
      toast.error(msg)
    } finally {
      setSaving(null)
    }
  }

  // P0-B/P0-B.1: confirmación explícita de la ubicación del local — única
  // acción que persiste lat/lng/ubicacionCalibradaEn (nunca reutiliza
  // saveSection, que no debe poder tocar la calibración como efecto
  // colateral de guardar otra cosa). El picker permanece abierto y las
  // coordenadas elegidas no se pierden si la request falla — solo se cierra
  // y solo se muestra éxito tras una respuesta HTTP exitosa.
  const [calibrating, setCalibrating] = useState(false)
  const [sesionCalibracion, setSesionCalibracion] = useState<{
    version: string | null
    lat?: number
    lng?: number
    logoUrl?: string
  } | null>(null)
  const [reparacion, setReparacion] = useState<{ punto: PuntoMapa; poligono: PuntoMapa[]; editando: boolean } | null>(null)
  const [conflictoCalibracion, setConflictoCalibracion] = useState(false)
  const coberturaDueno = useEstadoCoberturaDueno(negocio.id)

  const abrirCalibracion = () => {
    if (!coberturaDueno.data) return
    setSesionCalibracion({
      version: coberturaDueno.data.version,
      lat: mergedInfo.lat ?? undefined,
      lng: mergedInfo.lng ?? undefined,
      logoUrl: mergedImages.logoUrl ?? undefined,
    })
    setConflictoCalibracion(false)
  }
  const cerrarCalibracion = () => {
    setSesionCalibracion(null)
    setReparacion(null)
    setConflictoCalibracion(false)
  }
  const recargarCalibracion = async () => {
    await queryClient.invalidateQueries({ queryKey: ["negocio-config", negocio.id] })
    const vigente = await coberturaDueno.refetch()
    if (vigente.isSuccess) {
      setSesionCalibracion((previa) => previa?.version === null ? { ...previa, version: vigente.data.version } : previa)
    }
  }

  const calibrarUbicacion = async (lat: number, lng: number, cobertura?: AccionCoberturaCalibracion) => {
    if (calibrating || !sesionCalibracion?.version) return
    const version = sesionCalibracion.version
    setCalibrating(true)
    setConflictoCalibracion(false)
    try {
      const res = await fetch(`/api/negocio/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ calibrarUbicacion: true, lat, lng, version, negocioId: negocio.id, ...(cobertura ? { cobertura } : {}) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 409 && data.code === "CONFIGURACION_DESACTUALIZADA") {
          setSesionCalibracion((previa) => previa && { ...previa, version: null })
          setReparacion(null)
          setConflictoCalibracion(true)
          await recargarCalibracion()
          return
        }
        if (res.status === 409 && data.code === "COBERTURA_INVALIDA_CON_NUEVA_UBICACION") {
          setReparacion({
            punto: { lat, lng },
            poligono: coberturaDueno.data?.version === version ? coberturaDueno.data.poligono ?? [] : [],
            editando: false,
          })
          return
        }
        throw new Error(data.error || "No se pudo confirmar la ubicación")
      }

      queryClient.setQueryData(["negocio-config", negocio.id], (old: NegocioConfig | undefined) =>
        old
          ? {
              ...old,
              lat: data.lat ?? lat,
              lng: data.lng ?? lng,
              ubicacionCalibradaEn: data.ubicacionCalibradaEn ?? null,
            }
          : old
      )
      queryClient.invalidateQueries({ queryKey: ["negocio-config", negocio.id] })
      queryClient.invalidateQueries({ queryKey: ["negocio-cobertura", negocio.id] })

      // Cerrar el picker solo tras una confirmación real del servidor.
      cerrarCalibracion()
      const calibracion = data.calibracion as
        | { sinCambios?: boolean; tipo?: string; distanciaMetros?: number | null; coberturaAccion?: string | null; alertas?: string[] }
        | undefined
      if (calibracion?.sinCambios) {
        toast.success("La ubicación no cambió", { description: "No se consumió ningún cambio de ubicación." })
      } else if (calibracion?.tipo === "correccion") {
        toast.success("Ubicación corregida", { description: `Corrección de ${calibracion.distanciaMetros ?? 0} m.` })
      } else if (calibracion?.tipo === "cambio") {
        toast.success("Ubicación cambiada", {
          description: `Desplazamiento de ${calibracion.distanciaMetros ?? 0} m. Cuenta como uno de los cambios permitidos en 30 días.`,
        })
      } else {
        toast.success("Ubicación del local confirmada")
      }
      if (calibracion?.coberturaAccion === "restablecida") {
        toast.info("Se restableció la cobertura automática de 10 km.")
      }
    } catch (err) {
      // No cerrar el picker ni descartar la posición elegida: el admin puede
      // reintentar sin volver a buscar/arrastrar el marcador.
      const msg = err instanceof Error ? err.message : "No se pudo confirmar la ubicación"
      toast.error(msg)
    } finally {
      setCalibrating(false)
    }
  }

  // Regenerate repartidor code
  const regenerateCode = async () => {
    setRegeneratingCode(true)
    try {
      const newCode = `NF-${Math.random().toString(36).substring(2, 8).toUpperCase()}`
      const res = await fetch(`/api/negocio/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repartidorCodigo: newCode, negocioId: negocio.id }),
      })
      if (!res.ok) throw new Error("Error regenerando código")
      queryClient.invalidateQueries({ queryKey: ["negocio-config", negocio.id] })
      toast.success("Código regenerado correctamente")
    } catch {
      toast.error("Error al regenerar el código")
    } finally {
      setRegeneratingCode(false)
    }
  }

  // Copy repartidor code to clipboard
  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedCode(true)
      toast.success("Código copiado al portapapeles")
      setTimeout(() => setCopiedCode(false), 2000)
    } catch {
      toast.error("No se pudo copiar el código")
    }
  }

  if (isLoading || !initialized) {
    return <ConfigSkeleton />
  }

  return (
    <div className="space-y-4">
      {/* ===== LOGO Y BANNER ===== */}
      <ConfigSection
        title="Logo y banner"
        icon={<ImagePlus className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0}
      >
        <div className="space-y-4">
          {/* Banner */}
          <div>
            <Label className="text-sm font-semibold mb-1.5 block">Banner del negocio</Label>
            <ImageUpload
              value={mergedImages.bannerUrl ?? null}
              onChange={(url) => {
                setImages((p) => ({ ...p, bannerUrl: url }))
                saveSection("images", { bannerUrl: url })
              }}
              onRemove={() => {
                setImages((p) => ({ ...p, bannerUrl: null }))
                saveSection("images", { bannerUrl: null as unknown as string })
              }}
              category="banners"
              slug={negocio.slug}
              variant="banner"
              placeholder="Subir banner (recomendado 1200x400)"
            />
          </div>

          {/* Logo */}
          <div>
            <Label className="text-sm font-semibold mb-1.5 block">Logo del negocio</Label>
            <ImageUpload
              value={mergedImages.logoUrl ?? null}
              onChange={(url) => {
                setImages((p) => ({ ...p, logoUrl: url }))
                saveSection("images", { logoUrl: url })
              }}
              onRemove={() => {
                setImages((p) => ({ ...p, logoUrl: null }))
                saveSection("images", { logoUrl: null as unknown as string })
              }}
              category="logos"
              slug={negocio.slug}
              variant="avatar"
              placeholder="Subir logo"
            />
          </div>
        </div>
      </ConfigSection>

      {/* ===== INFO GENERAL ===== */}
      <ConfigSection
        title="Info general"
        icon={<Store className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.025}
      >
        <div className="space-y-4">
          <div>
            <Label className="text-sm font-semibold mb-1.5 block">Nombre del negocio</Label>
            <div className="relative">
              <Input
                value={mergedInfo.nombre ?? ""}
                onChange={(e) => setInfo((p) => ({ ...p, nombre: e.target.value }))}
                className={`rounded-xl pr-9 ${
                  currentNombre.trim() && currentNombre.trim() !== negocio.nombre
                    ? nameAvailable === false
                      ? "border-red-400 focus-visible:ring-red-400"
                      : nameAvailable === true
                      ? "border-emerald-400 focus-visible:ring-emerald-400"
                      : ""
                    : ""
                }`}
                placeholder="Mi negocio"
              />
              {currentNombre.trim() && currentNombre.trim() !== negocio.nombre && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2">
                  {nameChecking ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  ) : nameAvailable === false ? (
                    <AlertCircle className="h-4 w-4 text-red-500" />
                  ) : nameAvailable === true ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : null}
                </span>
              )}
            </div>
            {currentNombre.trim() && currentNombre.trim() !== negocio.nombre && !nameChecking && nameAvailable === false && (
              <p className="text-xs text-red-500 font-medium mt-1">
                Ya existe un local con ese nombre. Elegí otro.
              </p>
            )}
            {currentNombre.trim() && currentNombre.trim() !== negocio.nombre && !nameChecking && nameAvailable === true && (
              <p className="text-xs text-emerald-600 font-medium mt-1">
                Nombre disponible
              </p>
            )}
          </div>
          <div>
            <Label className="text-sm font-semibold mb-1.5 block">WhatsApp</Label>
            <div className="relative">
              <MessageSquare className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={mergedInfo.whatsapp ?? ""}
                onChange={(e) => setInfo((p) => ({ ...p, whatsapp: e.target.value }))}
                className="rounded-xl pl-10"
                placeholder="+549 11 1234-5678"
              />
            </div>
          </div>
          <div>
            <Label className="text-sm font-semibold mb-1.5 block">Mensaje de bienvenida</Label>
            <Textarea
              value={mergedInfo.mensajeBienvenida ?? ""}
              onChange={(e) => setInfo((p) => ({ ...p, mensajeBienvenida: e.target.value }))}
              className="rounded-xl min-h-[80px] resize-none"
              placeholder="¡Bienvenido a nuestro catálogo!"
            />
          </div>
          {/* Ubicación del local (P0-B.1: sección única — la única acción
              disponible es la calibración explícita; no existe ningún
              guardado genérico de lat/lng en esta interfaz). */}
          <div className="rounded-xl border border-border/50 p-3 space-y-2.5">
            <Label className="text-sm font-semibold flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5" />
              Ubicación del local
            </Label>
            <p className="text-xs text-muted-foreground">
              La ubicación se utiliza para el rastreo y para validar los pedidos realizados desde las mesas.
            </p>
            {config?.ubicacionCalibradaEn ? (
              <>
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      Ubicación calibrada
                    </p>
                    <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                      {new Date(config.ubicacionCalibradaEn).toLocaleString("es-AR", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-xl text-xs gap-1.5"
                  disabled={calibrating || !coberturaDueno.data || !!sesionCalibracion}
                  onClick={abrirCalibracion}
                >
                  {calibrating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5" />
                  )}
                  Recalibrar ubicación
                </Button>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
                  <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                    Todavía no confirmaste la ubicación de tu local.
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="rounded-xl text-xs gap-1.5 w-full"
                  disabled={calibrating || !coberturaDueno.data || !!sesionCalibracion}
                  onClick={abrirCalibracion}
                >
                  {calibrating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5" />
                  )}
                  Confirmar ubicación del local
                </Button>
              </>
            )}
          </div>

          {/* T7-F18-B/C/D: cobertura comercial (independiente de las zonas de delivery). */}
          <CoberturaComercialSection negocioId={negocio.id} colorPrincipal={negocio.colorPrincipal} />

          {sesionCalibracion && (
            <>
              {conflictoCalibracion && (
                <div role="status" className="space-y-2 rounded-xl border p-3 text-sm">
                  <p>La ubicación o la cobertura cambió en otra sesión. Revisá los datos del local y volvé a confirmar el punto elegido.</p>
                  {!sesionCalibracion.version && !calibrating && (
                    <Button type="button" variant="outline" size="sm" disabled={coberturaDueno.isFetching} onClick={() => void recargarCalibracion()}>
                      Recargar configuración
                    </Button>
                  )}
                </div>
              )}
              <div hidden={!!reparacion}>
                <LocationPickerInline
                  initialLat={sesionCalibracion.lat}
                  initialLng={sesionCalibracion.lng}
                  colorPrincipal={negocio.colorPrincipal}
                  logoUrl={sesionCalibracion.logoUrl}
                  bloqueado={calibrating}
                  confirmacionBloqueada={!sesionCalibracion.version}
                  onConfirm={(lat, lng) => void calibrarUbicacion(lat, lng)}
                  onCancel={cerrarCalibracion}
                />
              </div>
              {reparacion && (
                <div className="space-y-3 rounded-xl border p-3">
                  <p className="text-sm">La cobertura personalizada ya no es válida con la ubicación elegida.</p>
                  {reparacion.editando && (
                    <>
                      <PolygonMapEditor
                        centro={reparacion.punto}
                        vertices={reparacion.poligono}
                        onChange={(poligono) => setReparacion((actual) => actual && { ...actual, poligono })}
                        limiteMetros={coberturaDueno.data?.parametros.distanciaMaxMetros}
                        color={negocio.colorPrincipal}
                      />
                      <p className="text-xs text-muted-foreground">Agregá, mové o quitá vértices. El local debe quedar dentro del polígono.</p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={calibrating || reparacion.poligono.length < 3}
                          onClick={() => void calibrarUbicacion(reparacion.punto.lat, reparacion.punto.lng, {
                            accion: "personalizar",
                            poligono: reparacion.poligono,
                          })}
                        >
                          Guardar ubicación y cobertura
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={calibrating || reparacion.poligono.length === 0}
                          onClick={() => setReparacion({ ...reparacion, poligono: [] })}
                        >
                          Dibujar desde cero
                        </Button>
                      </div>
                    </>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {!reparacion.editando && (
                      <Button type="button" size="sm" disabled={calibrating} onClick={() => setReparacion({ ...reparacion, editando: true })}>
                        Corregir polígono
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={calibrating}
                      onClick={() => void calibrarUbicacion(reparacion.punto.lat, reparacion.punto.lng, { accion: "restablecer" })}
                    >
                      Restablecer automática y confirmar
                    </Button>
                    <Button type="button" variant="outline" size="sm" disabled={calibrating} onClick={cerrarCalibracion}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}

          <div>
            <Label className="text-sm font-semibold mb-1.5 flex items-center gap-1.5">
              <Palette className="h-3.5 w-3.5" />
              Color principal
            </Label>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={mergedInfo.colorPrincipal ?? "#FB8C00"}
                onChange={(e) => setInfo((p) => ({ ...p, colorPrincipal: e.target.value }))}
                className="w-10 h-10 rounded-xl border border-border cursor-pointer"
              />
              <Input
                value={mergedInfo.colorPrincipal ?? "#FB8C00"}
                onChange={(e) => setInfo((p) => ({ ...p, colorPrincipal: e.target.value }))}
                className="rounded-xl max-w-[120px]"
                maxLength={7}
              />
              <div
                className="w-8 h-8 rounded-full shrink-0 border"
                style={{ backgroundColor: mergedInfo.colorPrincipal ?? "#FB8C00" }}
              />
            </div>
          </div>
        </div>
        <SectionSaveButton
          onClick={() => saveSection("info", info)}
          loading={saving === "info"}
          disabled={nameAvailable === false}
        />
      </ConfigSection>

      {/* ===== DELIVERY ===== */}
      <ConfigSection
        title="Delivery"
        icon={<Truck className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.05}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
            <div>
              <p className="text-sm font-semibold">Ofrecer delivery</p>
              <p className="text-xs text-muted-foreground">Permitir envíos a domicilio</p>
            </div>
            <Switch
              checked={mergedDelivery.ofreceDelivery ?? false}
              onCheckedChange={(v) => {
                setDelivery((p) => ({ ...p, ofreceDelivery: v }))
                saveSection("delivery", { ...delivery, ofreceDelivery: v })
              }}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
            <div>
              <p className="text-sm font-semibold">Retiro en el local</p>
              <p className="text-xs text-muted-foreground">Permití que tus clientes retiren sus pedidos en el negocio.</p>
            </div>
            <Switch
              aria-label="Retiro en el local"
              checked={mergedDelivery.ofreceRetiro ?? true}
              onCheckedChange={(v) => {
                setDelivery((p) => ({ ...p, ofreceRetiro: v }))
                saveSection("delivery", { ...delivery, ofreceRetiro: v })
              }}
            />
          </div>

          {(mergedDelivery.ofreceDelivery ?? false) && (
            <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
              <div>
                <p className="text-sm font-semibold">Seguimiento en tiempo real</p>
                <p className="text-xs text-muted-foreground">
                  Los clientes podrán ver al repartidor en el mapa. Se aplica a los pedidos que
                  inicien después de activarlo, no a los que ya están en camino.
                </p>
              </div>
              <Switch
                checked={mergedDelivery.seguimientoDeliveryActivo ?? true}
                onCheckedChange={(v) => {
                  setDelivery((p) => ({ ...p, seguimientoDeliveryActivo: v }))
                  saveSection("delivery", { ...delivery, seguimientoDeliveryActivo: v })
                }}
              />
            </div>
          )}

          {(mergedDelivery.ofreceDelivery ?? false) && (
            <>
              <DeliveryZonesSection negocio={negocio} />

              <div>
                <Label className="text-sm font-semibold mb-1.5 block">
                  Tiempo de entrega: {mergedDelivery.tiempoEntrega ?? 30} min
                </Label>
                <Slider
                  value={[mergedDelivery.tiempoEntrega ?? 30]}
                  onValueChange={([v]) => setDelivery((p) => ({ ...p, tiempoEntrega: v }))}
                  min={10}
                  max={120}
                  step={5}
                  className="mt-2"
                />
                <div className="flex justify-between text-[10px] text-muted-foreground mt-1">
                  <span>10 min</span>
                  <span>120 min</span>
                </div>
              </div>

              {/* Código de repartidor */}
              <div className="p-3 rounded-xl bg-muted/50 border border-border/50">
                <div className="flex items-center gap-2 mb-2">
                  <Users className="h-4 w-4 text-muted-foreground" />
                  <p className="text-sm font-semibold">Código para repartidores</p>
                </div>
                <p className="text-xs text-muted-foreground mb-3">
                  Compartí este código con los repartidores para que se unan a tu local
                </p>
                {mergedDelivery.repartidorCodigo ? (
                  <div className="flex items-center gap-2">
                    <div className="flex-1 flex items-center gap-2 px-3 py-2.5 rounded-xl bg-background border border-border/80">
                      <code className="text-sm font-mono font-bold tracking-wider flex-1">
                        {mergedDelivery.repartidorCodigo}
                      </code>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="rounded-xl h-10 px-3 shrink-0"
                      onClick={() => copyCode(mergedDelivery.repartidorCodigo!)}
                    >
                      {copiedCode ? (
                        <Check className="h-4 w-4 text-green-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="rounded-xl h-10 px-3 shrink-0"
                      onClick={regenerateCode}
                      disabled={regeneratingCode}
                    >
                      <RefreshCw className={cn("h-4 w-4", regeneratingCode && "animate-spin")} />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <p className="text-xs text-muted-foreground flex-1 italic">
                      No se generó un código aún
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="rounded-xl h-8 px-3 gap-1.5"
                      onClick={regenerateCode}
                      disabled={regeneratingCode}
                    >
                      {regeneratingCode ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Generar código
                    </Button>
                  </div>
                )}
                <p className="text-[10px] text-muted-foreground mt-2">
                  Al regenerar el código, el anterior dejará de funcionar y los repartidores asociados tendrán que volver a vincularse con el nuevo código
                </p>
              </div>
            </>
          )}
        </div>
        {(mergedDelivery.ofreceDelivery ?? false) && (
          <SectionSaveButton
            onClick={() => saveSection("delivery", delivery)}
            loading={saving === "delivery"}
          />
        )}
      </ConfigSection>

      {/* ===== PAGOS ===== */}
      <ConfigSection
        title="Métodos de pago"
        icon={<CreditCard className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.1}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
            <div>
              <p className="text-sm font-semibold">Efectivo</p>
              <p className="text-xs text-muted-foreground">Siempre habilitado</p>
            </div>
            <Switch checked disabled />
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
            <div>
              <p className="text-sm font-semibold">Transferencia</p>
              <p className="text-xs text-muted-foreground">Pagos por transferencia bancaria</p>
            </div>
            <Switch
              checked={mergedPayments.aceptaTransferencia ?? false}
              onCheckedChange={(v) => setPayments((p) => ({ ...p, aceptaTransferencia: v }))}
            />
          </div>

          {(mergedPayments.aceptaTransferencia ?? false) && (
            <div>
              <Label className="text-sm font-semibold mb-1.5 block">Alias bancario</Label>
              <Input
                value={mergedPayments.aliasBancario ?? ""}
                onChange={(e) => setPayments((p) => ({ ...p, aliasBancario: e.target.value }))}
                className="rounded-xl"
                placeholder="MI.ALIAS.CBU"
              />
            </div>
          )}
        </div>
        <SectionSaveButton
          onClick={() => saveSection("payments", payments)}
          loading={saving === "payments"}
        />
      </ConfigSection>

      {/* ===== PEDIDOS ===== */}
      <ConfigSection
        title="Configuración de pedidos"
        icon={<Clock className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.15}
      >
        <div className="space-y-4">
          <div>
            <Label className="text-sm font-semibold mb-1.5 block">
              Tolerancia de cancelación: {mergedOrders.toleranciaCancelacion ?? 5} min
            </Label>
            <p className="text-xs text-muted-foreground mb-2">
              Tiempo que tiene el cliente para cancelar un pedido
            </p>
            <Slider
              value={[mergedOrders.toleranciaCancelacion ?? 5]}
              onValueChange={([v]) => setOrders((p) => ({ ...p, toleranciaCancelacion: v }))}
              min={0}
              max={30}
              step={1}
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-1">
              <span>0 min</span>
              <span>30 min</span>
            </div>
          </div>
        </div>
        <SectionSaveButton
          onClick={() => saveSection("orders", orders)}
          loading={saving === "orders"}
        />
      </ConfigSection>

      {/* ===== VISIBILIDAD ===== */}
      <ConfigSection
        title="Visibilidad"
        icon={<ShoppingBag className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.16}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
            <div>
              <p className="text-sm font-semibold">Mostrar ventas</p>
              <p className="text-xs text-muted-foreground">
                Los clientes verán cuántos pedidos completados tuvo tu local
              </p>
            </div>
            <Switch
              checked={mergedOrders.mostrarVentas ?? false}
              onCheckedChange={(v) => {
                setOrders((p) => ({ ...p, mostrarVentas: v }))
                saveSection("visibility", { mostrarVentas: v })
              }}
            />
          </div>
        </div>
      </ConfigSection>

      {/* ===== NOTIFICACIONES ===== */}
      <ConfigSection
        title="Notificaciones push"
        icon={<Bell className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.175}
      >
        <PushNotificationsConfig color={negocio.colorPrincipal} />
      </ConfigSection>

      {/* ===== HORARIOS ===== */}
      <ConfigSection
        title="Horarios"
        icon={<Clock className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.175}
      >
        <div className="space-y-3">
          {/* Mode selector */}
          <div className="p-3 rounded-xl bg-muted/40 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-sm font-semibold">Modo de horarios</span>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {effectiveHorarioMode === "simple"
                    ? "Abrís y cerrás manualmente con un botón"
                    : "Configurás los horarios por día de la semana"}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                className={cn(
                  "flex-1 py-2 px-3 rounded-xl text-xs font-semibold border-2 transition-all text-center",
                  effectiveHorarioMode !== "simple"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground hover:border-primary/40"
                )}
                style={effectiveHorarioMode !== "simple" ? { borderColor: negocio.colorPrincipal, backgroundColor: `${negocio.colorPrincipal}15`, color: negocio.colorPrincipal } : undefined}
                onClick={() => {
                  if (onHorarioChange) {
                    onHorarioChange({ horarioMode: "experto" })
                  } else {
                    saveSection("horarioMode", { horarioMode: "experto" } as unknown as Partial<NegocioConfig>)
                  }
                }}
              >
                <Clock className="h-3.5 w-3.5 mx-auto mb-1" />
                Experto
              </button>
              <button
                className={cn(
                  "flex-1 py-2 px-3 rounded-xl text-xs font-semibold border-2 transition-all text-center",
                  effectiveHorarioMode === "simple"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground hover:border-primary/40"
                )}
                style={effectiveHorarioMode === "simple" ? { borderColor: negocio.colorPrincipal, backgroundColor: `${negocio.colorPrincipal}15`, color: negocio.colorPrincipal } : undefined}
                onClick={() => {
                  if (onHorarioChange) {
                    onHorarioChange({ horarioMode: "simple" })
                  } else {
                    saveSection("horarioMode", { horarioMode: "simple" } as unknown as Partial<NegocioConfig>)
                  }
                }}
              >
                <DoorOpen className="h-3.5 w-3.5 mx-auto mb-1" />
                Simple
              </button>
            </div>
          </div>

          {/* Simple mode notice */}
          {effectiveHorarioMode === "simple" && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50">
              <p className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                Modo simple activado: usá el botón "Abierto/Cerrado" en la parte superior del panel para cambiar tu estado en tiempo real.
              </p>
            </div>
          )}

          {/* Expert mode: show schedule config */}
          {effectiveHorarioMode !== "simple" && (
          <>
          {/* Bugfix-3 [3]: elegir cómo se muestran/editan los horarios — el
              formato guardado sigue siendo "HH:mm" 24h en ambos casos. */}
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] text-muted-foreground">Formato de hora</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                className={cn(
                  "px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all",
                  horaFormato === "24h"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground hover:border-primary/40"
                )}
                style={horaFormato === "24h" ? { borderColor: negocio.colorPrincipal, backgroundColor: `${negocio.colorPrincipal}15`, color: negocio.colorPrincipal } : undefined}
                onClick={() => setHoraFormato("24h")}
              >
                24h (00:00–23:59)
              </button>
              <button
                type="button"
                className={cn(
                  "px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all",
                  horaFormato === "ampm"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground hover:border-primary/40"
                )}
                style={horaFormato === "ampm" ? { borderColor: negocio.colorPrincipal, backgroundColor: `${negocio.colorPrincipal}15`, color: negocio.colorPrincipal } : undefined}
                onClick={() => setHoraFormato("ampm")}
              >
                AM/PM
              </button>
            </div>
          </div>
          {Object.entries(dayLabels).map(([dayNum, dayName]) => {
            const dia = mergedHorarios[dayNum] ?? { abierto: true, apertura: "09:00", cierre: "22:00", turno2: false, apertura2: "", cierre2: "" }
            return (
              <div key={dayNum} className="p-3 rounded-xl bg-muted/40 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{dayName}</span>
                  <Switch
                    checked={dia.abierto}
                    onCheckedChange={(v) => updateDia(dayNum, { abierto: v })}
                  />
                </div>
                {dia.abierto && (
                  <>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <Label className="text-xs text-muted-foreground w-14 shrink-0">Apertura</Label>
                        <TimeField
                          value={dia.apertura}
                          onChange={(v) => updateDia(dayNum, { apertura: v })}
                          format={horaFormato}
                        />
                      </div>
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <Label className="text-xs text-muted-foreground w-14 shrink-0">Cierre</Label>
                        <TimeField
                          value={dia.cierre}
                          onChange={(v) => updateDia(dayNum, { cierre: v })}
                          format={horaFormato}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-muted-foreground w-14 shrink-0">2do turno</Label>
                      <Switch
                        checked={dia.turno2}
                        onCheckedChange={(v) => updateDia(dayNum, { turno2: v })}
                      />
                    </div>
                    {dia.turno2 && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <Label className="text-xs text-muted-foreground w-14 shrink-0">Apertura</Label>
                          <TimeField
                            value={dia.apertura2}
                            onChange={(v) => updateDia(dayNum, { apertura2: v })}
                            format={horaFormato}
                          />
                        </div>
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <Label className="text-xs text-muted-foreground w-14 shrink-0">Cierre</Label>
                          <TimeField
                            value={dia.cierre2}
                            onChange={(v) => updateDia(dayNum, { cierre2: v })}
                            format={horaFormato}
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
                {!dia.abierto && (
                  <p className="text-xs text-muted-foreground italic">Cerrado</p>
                )}
              </div>
            )
          })}
          </>
          )}
        </div>
        {effectiveHorarioMode !== "simple" && (
        <SectionSaveButton
          onClick={() => saveSection("horarios", { horarios: mergedHorarios } as unknown as Partial<NegocioConfig>)}
          loading={saving === "horarios"}
        />
        )}
      </ConfigSection>

      {/* ===== REDES SOCIALES ===== */}
      <ConfigSection
        title="Redes sociales"
        icon={<Instagram className="h-4 w-4" />}
        color={negocio.colorPrincipal}
        delay={0.225}
      >
        <div className="space-y-4">
          <div>
            <Label className="text-sm font-semibold mb-1.5 flex items-center gap-1.5">
              <Instagram className="h-3.5 w-3.5" />
              Instagram
            </Label>
            <Input
              value={mergedSocial.instagram ?? ""}
              onChange={(e) => setSocial((p) => ({ ...p, instagram: e.target.value }))}
              className="rounded-xl"
              placeholder="@mi_negocio"
            />
          </div>
          <div>
            <Label className="text-sm font-semibold mb-1.5 flex items-center gap-1.5">
              <Facebook className="h-3.5 w-3.5" />
              Facebook
            </Label>
            <Input
              value={mergedSocial.facebook ?? ""}
              onChange={(e) => setSocial((p) => ({ ...p, facebook: e.target.value }))}
              className="rounded-xl"
              placeholder="facebook.com/mi.negocio"
            />
          </div>
        </div>
        <SectionSaveButton
          onClick={() => saveSection("social", social)}
          loading={saving === "social"}
        />
      </ConfigSection>

      {/* ===== TERMINALES OPERATIVAS ===== */}
      <TerminalesOperativasSection negocio={{ id: negocio.id, colorPrincipal: negocio.colorPrincipal, rubro: negocio.rubro }} />
    </div>
  )
}

// ============================================
// Config Section Card
// ============================================
function ConfigSection({
  title,
  icon,
  color,
  delay,
  children,
}: {
  title: string
  icon: React.ReactNode
  color: string
  delay: number
  children: React.ReactNode
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay }}
    >
      <Card className="rounded-2xl border-border/50 overflow-hidden">
        <CardContent className="p-0">
          {/* Section header */}
          <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border/30 bg-muted/20">
            <div className="hidden sm:flex p-1.5 rounded-lg items-center justify-center" style={{ backgroundColor: `${color}15` }}>
              <span style={{ color }}>{icon}</span>
            </div>
            <h3 className="font-semibold text-sm">{title}</h3>
          </div>

          {/* Section content */}
          <div className="p-4">
            {children}
          </div>
        </CardContent>
      </Card>
    </motion.div>
  )
}

// ============================================
// Save Button
// ============================================
function SectionSaveButton({
  onClick,
  loading,
  disabled,
}: {
  onClick: () => void
  loading: boolean
  disabled?: boolean
}) {
  return (
    <div className="mt-4 pt-3 border-t border-border/30">
      <Button
        size="sm"
        className="rounded-xl w-full gap-2 font-semibold"
        onClick={onClick}
        disabled={loading || disabled}
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Save className="h-3.5 w-3.5" />
        )}
        {loading ? "Guardando..." : "Guardar cambios"}
      </Button>
    </div>
  )
}

// ============================================
// Time Field (Bugfix-3 [3]: 24h vs AM/PM)
// ============================================
const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"))
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"))

// Siempre recibe/entrega el valor como string "HH:mm" (mismo formato que ya
// se guarda en la base). En modo "ampm" se mantiene el <input type="time">
// nativo tal cual estaba antes; en modo "24h" se reemplaza por selects de
// hora/minuto para que no dependa del locale del navegador/SO.
function TimeField({
  value,
  onChange,
  format,
}: {
  value: string
  onChange: (value: string) => void
  format: "24h" | "ampm"
}) {
  if (format === "ampm") {
    return (
      <Input
        type="time"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-xl h-9 text-sm flex-1 min-w-0"
      />
    )
  }

  const [hh, mm] = value ? value.split(":") : ["00", "00"]

  return (
    <div className="flex items-center gap-1 flex-1 min-w-0">
      <select
        value={hh}
        onChange={(e) => onChange(`${e.target.value}:${mm}`)}
        className="rounded-xl h-9 text-sm border border-input bg-background px-2 flex-1 min-w-0"
        aria-label="Hora"
      >
        {HOURS_24.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
      <span className="text-sm text-muted-foreground">:</span>
      <select
        value={mm}
        onChange={(e) => onChange(`${hh}:${e.target.value}`)}
        className="rounded-xl h-9 text-sm border border-input bg-background px-2 flex-1 min-w-0"
        aria-label="Minuto"
      >
        {MINUTES_60.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
    </div>
  )
}

// ============================================
// Push Notifications Config
// ============================================
function PushNotificationsConfig({ color }: { color: string }) {
  const push = usePushNotifications()
  const authUser = useAuthStore((s) => s.user)
  const [enabled, setEnabled] = useState(push.isSubscribed)
  // Sync enabled state with the async isSubscribed value from the hook.
  // Ajustada durante el render (patrón de React para "adjusting state when a
  // prop changes") en vez de en un useEffect, para evitar el setState
  // síncrono dentro de un efecto.
  const [prevIsSubscribed, setPrevIsSubscribed] = useState(push.isSubscribed)
  if (push.isSubscribed !== prevIsSubscribed) {
    recordPushDebugEvent("UI_SWITCH_CHANGED", {
      role: "negocio",
      oldValue: prevIsSubscribed,
      newValue: push.isSubscribed,
      hookValue: push.isSubscribed,
    })
    setPrevIsSubscribed(push.isSubscribed)
    setEnabled(push.isSubscribed)
  }

  const handleToggle = async (val: boolean) => {
    setEnabled(val)
    if (val) {
      // P2-T31: antes se releía `push.isSubscribed` acá después del
      // `await push.subscribe()`, un closure stale que siempre reflejaba
      // el valor PREVIO al click (el mismo patrón ya eliminado en
      // client-profile-panel.tsx vía F-P2-T05-23) — por eso el toggle
      // podía terminar activado en pantalla aunque `subscribe()` hubiera
      // fallado, o mostrar el feedback equivocado tras togglear rápido
      // varias veces. `result.current`/`result.subscribed` vienen SIEMPRE
      // frescos del propio hook, nunca de este closure.
      const result = await push.subscribe()
      if (result.current) {
        setEnabled(result.subscribed)
        if (result.subscribed && authUser?.id) clearPushManualOptOut("negocio", authUser.id)
      }
    } else {
      const result = await push.unsubscribe()
      if (result.current) {
        setEnabled(result.subscribed)
        if (!result.subscribed && authUser?.id) setPushManualOptOut("negocio", authUser.id)
      }
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: `${color}15` }}>
            {!push.statusResolved ? (
              // P2-T31-R7: mientras no haya conclusión autoritativa todavía,
              // ni el ícono ON ni el OFF son correctos — usar el estado
              // neutral (mismo Bell que ON, pero atenuado) en vez de BellOff.
              <Bell className="h-5 w-5 text-muted-foreground" />
            ) : enabled ? (
              <Bell className="h-5 w-5" style={{ color }} />
            ) : (
              <BellOff className="h-5 w-5 text-muted-foreground" />
            )}
          </div>
          <div>
            <p className="text-sm font-semibold">Notificaciones de pedidos</p>
            <p className="text-xs text-muted-foreground">
              {push.loading
                ? "Procesando..."
                : !push.isSupported
                ? "No disponibles en este navegador"
                : !push.statusResolved
                ? push.statusCheckError
                  ? "No se pudo comprobar"
                  : "Comprobando estado..."
                : enabled
                ? "Recibirás notificaciones de nuevos pedidos"
                : "No recibirás notificaciones"}
            </p>
          </div>
        </div>
        {push.isSupported && !push.statusResolved ? (
          // P2-T31-R7 (PUSH-INITIAL-UNKNOWN-STATE-FLICKER-FIX): nunca mostrar
          // el Switch en "Desactivado" mientras no exista una conclusión
          // autoritativa — sería un OFF falso que después cambia solo a ON.
          // P2-T31-R8: un chequeo ya concluido de forma inconclusa (p.ej. 429)
          // usa el mismo ícono de alerta ya disponible acá, quieto — un
          // spinner girando sugeriría falsamente que sigue en curso.
          push.statusCheckError ? (
            <AlertCircle className="h-5 w-5 text-muted-foreground" aria-label="No se pudo comprobar el estado de notificaciones" />
          ) : (
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Comprobando estado de notificaciones" />
          )
        ) : (
          <Switch
            checked={enabled}
            onCheckedChange={handleToggle}
            disabled={!push.isSupported || push.loading}
          />
        )}
      </div>

      {!push.isSupported && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
          <p className="text-xs text-amber-700 dark:text-amber-400">
            Las notificaciones push no están disponibles en este navegador. Probá con Chrome o Firefox.
          </p>
        </div>
      )}

      {enabled && push.permission !== "granted" && (
        <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800">
          <p className="text-xs text-blue-700 dark:text-blue-400">
            Necesitás permitir las notificaciones en tu navegador. Hacé clic en el ícono de candado en la barra de direcciones.
          </p>
        </div>
      )}
      <PushDebugPanel
        actorFamily="negocio"
        hookIsSubscribed={push.isSubscribed}
        hookLoading={push.loading}
        uiSwitch={enabled}
      />
    </div>
  )
}

// ============================================
// Skeleton
// ============================================
function ConfigSkeleton() {
  return (
    <div className="space-y-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Card key={i} className="rounded-2xl border-border/50">
          <CardContent className="p-0">
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border/30 bg-muted/20">
              <Skeleton className="h-7 w-7 rounded-lg" />
              <Skeleton className="h-4 w-28" />
            </div>
            <div className="p-4 space-y-4">
              <Skeleton className="h-10 w-full rounded-xl" />
              <Skeleton className="h-10 w-full rounded-xl" />
              <Skeleton className="h-8 w-full rounded-xl" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ============================================
// Dynamic import for LocationPickerInline (Leaflet requires window)
// ============================================
const LocationPickerInline = dynamic(
  () => import("./location-picker-inline").then((mod) => mod.LocationPickerInline),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-3">
        <div className="rounded-xl overflow-hidden border border-border/50 bg-muted/30 animate-pulse" style={{ height: 250 }}>
          <div className="flex items-center justify-center h-full">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        </div>
        <p className="text-xs text-muted-foreground text-center">Cargando mapa...</p>
      </div>
    ),
  }
)
