"use client"

// T7-F2 — «Recibir mercadería» en la terminal de Caja: el MISMO componente que el celular del cajero, con
// el contexto de terminal (responsable identificado con su PIN). Acceso perdido → se relee la terminal.
import { useCallback } from "react"
import { RecibirMercaderia } from "@/components/business/caja-recepciones-cajero"
import { useCajaTerminal } from "@/components/operaciones/caja-terminal-provider"

export default function TerminalRecepcionesPage() {
  const { negocio, recargar } = useCajaTerminal()
  const onAccesoPerdido = useCallback((status?: number) => {
    if (status === 401) {
      recargar()
      return true
    }
    return false
  }, [recargar])
  return <RecibirMercaderia slug={negocio.slug} volverHref="/operaciones/caja" onAccesoPerdido={onAccesoPerdido} />
}
