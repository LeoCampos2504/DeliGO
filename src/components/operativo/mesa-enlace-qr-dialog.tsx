"use client"

// ============================================
// T7-F5 — QR y enlace de una mesa para el personal (Terminal Operativa de Salón y cuenta personal de Salón)
// ============================================
// Sólo consulta: muestra el QR, descarga el PNG, copia o comparte el enlace. No llama a ninguna API ni modifica
// mesas, ocupaciones o pedidos. El enlace (`/n/{slug}?mesa={numero}`) lo arma el SERVIDOR con el negocio del
// contexto seguro de la sesión; si viene null es porque la ubicación del local no está confirmada (P0-B) y no hay
// nada que generar ni compartir. Formato, opciones del QR y nombre del archivo: src/lib/mesa-enlace.ts (los mismos
// del dueño).

import { useCallback, useEffect, useRef, useState } from "react"
import { Check, Copy, Download, Loader2, MapPinOff, QrCode, Share2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import {
  generarQrMesaDataUrl,
  MENSAJE_QR_SIN_UBICACION,
  nombreArchivoQrMesa,
  urlEnlaceMesa,
} from "@/lib/mesa-enlace"

export interface MesaEnlaceQrDialogProps {
  mesa: { numero: number; nombre?: string | null }
  /** Ruta relativa entregada por el servidor, o null sin ubicación calibrada (P0-B). */
  enlace: string | null
  accent?: string
  className?: string
}

/** Copia texto con la API del portapapeles y, si no está disponible (contexto no seguro), con un textarea. */
export async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texto)
      return true
    }
  } catch {
    // sigue con la alternativa
  }
  try {
    const area = document.createElement("textarea")
    area.value = texto
    area.setAttribute("readonly", "")
    area.style.position = "fixed"
    area.style.opacity = "0"
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand("copy")
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}

export function MesaEnlaceQrDialog({ mesa, enlace, accent, className }: MesaEnlaceQrDialogProps) {
  const [open, setOpen] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [qrError, setQrError] = useState(false)
  const [copiado, setCopiado] = useState(false)

  const url = enlace && typeof window !== "undefined" ? urlEnlaceMesa(window.location.origin, enlace) : null
  const titulo = `Mesa ${mesa.numero}${mesa.nombre ? ` — ${mesa.nombre}` : ""}`

  // El QR se genera al abrir (en el navegador, sin red); una generación vieja nunca pisa a la última.
  const generacion = useRef(0)
  const abrir = useCallback(() => {
    setOpen(true)
    setQrDataUrl(null)
    setQrError(false)
    if (!url) return
    const actual = ++generacion.current
    generarQrMesaDataUrl(url)
      .then((dataUrl) => {
        if (generacion.current === actual) setQrDataUrl(dataUrl)
      })
      .catch(() => {
        if (generacion.current === actual) setQrError(true)
      })
  }, [url])

  useEffect(() => {
    if (!copiado) return
    const t = setTimeout(() => setCopiado(false), 2000)
    return () => clearTimeout(t)
  }, [copiado])

  const handleCopiar = useCallback(async () => {
    if (!url) return
    if (await copiarTexto(url)) {
      setCopiado(true)
      toast.success("Enlace copiado")
    } else {
      toast.error("No se pudo copiar el enlace. Seleccionalo y copialo a mano.")
    }
  }, [url])

  const handleCompartir = useCallback(async () => {
    if (!url) return
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: titulo, text: `Pedí desde la ${titulo}`, url })
        return
      } catch (error) {
        // El usuario canceló la hoja de compartir: no es un error ni hace falta copiar.
        if (error instanceof DOMException && error.name === "AbortError") return
      }
    }
    if (await copiarTexto(url)) {
      setCopiado(true)
      toast.success("Este dispositivo no permite compartir: el enlace se copió.")
    } else {
      toast.error("No se pudo compartir ni copiar el enlace.")
    }
  }, [url, titulo])

  const handleDescargar = useCallback(() => {
    if (!qrDataUrl) return
    const link = document.createElement("a")
    link.download = nombreArchivoQrMesa(mesa.numero)
    link.href = qrDataUrl
    link.click()
  }, [qrDataUrl, mesa.numero])

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className={cn("rounded-xl gap-1.5 h-8 text-xs", className)}
        onClick={abrir}
        aria-label={`QR y enlace de la mesa ${mesa.numero}`}
      >
        <QrCode className="h-3.5 w-3.5" />
        QR y enlace
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm rounded-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="h-5 w-5 shrink-0" style={accent ? { color: accent } : undefined} />
              <span className="min-w-0 break-words">{titulo}</span>
            </DialogTitle>
            <DialogDescription>
              {url ? "Los clientes escanean este código o abren el enlace para pedir desde esta mesa." : "QR y enlace no disponibles."}
            </DialogDescription>
          </DialogHeader>

          {!url ? (
            <div
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300"
              data-testid="mesa-qr-sin-ubicacion"
            >
              <MapPinOff className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{MENSAJE_QR_SIN_UBICACION}</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3">
              <div className="flex h-[240px] w-[240px] items-center justify-center rounded-xl border border-border/50 bg-white">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt={`QR de la mesa ${mesa.numero}`} className="h-[236px] w-[236px] rounded-xl" />
                ) : qrError ? (
                  <p className="px-4 text-center text-xs text-red-600">No se pudo generar el código QR. Podés copiar o compartir el enlace.</p>
                ) : (
                  <Loader2 className="h-7 w-7 animate-spin text-neutral-400" aria-label="Generando QR" />
                )}
              </div>
              <p className="w-full break-all rounded-lg bg-muted/50 px-3 py-2 text-center text-xs text-muted-foreground select-all" data-testid="mesa-enlace-url">
                {url}
              </p>
              <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
                <Button
                  className="rounded-xl gap-1.5 text-white"
                  style={accent ? { backgroundColor: accent } : undefined}
                  onClick={handleDescargar}
                  disabled={!qrDataUrl}
                >
                  <Download className="h-4 w-4" />
                  Descargar
                </Button>
                <Button variant="outline" className="rounded-xl gap-1.5" onClick={() => void handleCopiar()}>
                  {copiado ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                  {copiado ? "Copiado" : "Copiar"}
                </Button>
                <Button variant="outline" className="rounded-xl gap-1.5" onClick={() => void handleCompartir()}>
                  <Share2 className="h-4 w-4" />
                  Compartir
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
