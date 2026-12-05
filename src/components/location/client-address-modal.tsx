"use client"

import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { MapPin } from "lucide-react"
import { AddressForm, type AddressFormInitialValues, type AddressFormProps, type DireccionRecord } from "./address-form"

// ============================================
// P2-T32 — Modal de checkout para agregar dirección (Problema B)
// ============================================
// Preserva la UX de modal flotante ya existente (nunca redirige a
// Perfil), pero por dentro usa la MISMA autoridad de formulario que
// Perfil (AddressForm) — nunca un formulario reducido/divergente.
// Reemplaza el uso de LocationPickerModal en el flujo de checkout
// (src/app/n/[slug]/page.tsx); LocationPickerModal/LocationMapPicker
// quedan sin tocar (preservados por un test estático de contrato iOS
// que referencia su archivo por path — fuera de alcance de esta tarea).
// ============================================

type ClientAddressModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  colorPrincipal?: string
} & (
  | { onCreated: (direccion: DireccionRecord) => void; onUseForOrder?: never; direccionInvitada?: never }
  | { onCreated?: never; onUseForOrder: Extract<AddressFormProps, { mode: "guest" }>["onUseForOrder"]; direccionInvitada?: Omit<AddressFormInitialValues, "alias"> }
)

export function ClientAddressModal({
  open,
  onOpenChange,
  onCreated,
  onUseForOrder,
  direccionInvitada,
  colorPrincipal = "#FB8C00",
}: ClientAddressModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl">
        <DialogTitle className="flex items-center gap-2 text-lg font-extrabold">
          <MapPin className="h-5 w-5" style={{ color: colorPrincipal }} />
          {direccionInvitada ? "Cambiar dirección" : "Agregar dirección"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Agregá una dirección de entrega con su ubicación en el mapa para continuar tu pedido
        </DialogDescription>
        {onUseForOrder ? (
          <AddressForm mode="guest" colorPrincipal={colorPrincipal} initialValues={direccionInvitada && { ...direccionInvitada, alias: "" }} onUseForOrder={(direccion) => {
            onUseForOrder(direccion)
            onOpenChange(false)
          }} onCancel={() => onOpenChange(false)} />
        ) : (
        <AddressForm
          mode="create"
          colorPrincipal={colorPrincipal}
          onSuccess={(direccion) => {
            onCreated(direccion)
            onOpenChange(false)
          }}
          onCancel={() => onOpenChange(false)}
        />
        )}
      </DialogContent>
    </Dialog>
  )
}
