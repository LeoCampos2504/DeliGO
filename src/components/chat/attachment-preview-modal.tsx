"use client"

import { Download, FileText, Paperclip } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

// ============================================
// DeliGO - Visor interno de adjuntos (compartido: Terminal PyR + panel personal PyR)
// ============================================
// Componente presentacional compartido: abre imagenes en un Dialog interno. T7-F19-C3-A0 (§3.10): un PDF ya no se
// muestra dentro de la app (la ruta lo entrega como attachment con CSP sandbox); el Dialog ofrece descargarlo con un
// enlace a la misma ruta autorizada - sin ventanas nuevas, sin target="_blank", sin window.open.
// Solo recibe una URL ya autorizada (el endpoint interno de adjunto correspondiente,
// personal o de Terminal segun quien lo use) - nunca decide autorizacion ni construye
// URLs de storage. No renderiza SVG, HTML ni ningun tipo fuera de "imagen"/"pdf".

export type AttachmentPreview =
  | {
      tipo: "imagen"
      src: string
      nombre: string
    }
  | {
      tipo: "pdf"
      src: string
      nombre: string
    }
  | null

interface AttachmentPreviewModalProps {
  preview: AttachmentPreview
  onClose: () => void
}

export function AttachmentPreviewModal({ preview, onClose }: AttachmentPreviewModalProps) {
  return (
    <Dialog open={preview !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg p-4">
        <DialogHeader>
          <DialogTitle className="text-sm truncate">{preview?.nombre || "Comprobante"}</DialogTitle>
        </DialogHeader>
        {preview?.tipo === "imagen" && (
          <div className="flex items-center justify-center">
            <img
              src={preview.src}
              alt={preview.nombre}
              className="max-w-full max-h-[70vh] rounded-lg object-contain"
            />
          </div>
        )}
        {preview?.tipo === "pdf" && (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <FileText className="h-10 w-10 text-muted-foreground" />
            <p className="text-xs text-muted-foreground">
              Por seguridad, los PDF se descargan y se abren fuera de DeliGO.
            </p>
            <a
              href={preview.src}
              download={preview.nombre}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              <Download className="h-4 w-4" />
              Descargar PDF
            </a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ============================================
// Fallback para tipos no permitidos (sin enlace, sin descarga automatica)
// ============================================
export function AttachmentUnavailableNotice() {
  return (
    <p className="text-[11px] italic flex items-center gap-1">
      <Paperclip className="h-3 w-3" />
      Adjunto no disponible para vista previa.
    </p>
  )
}
