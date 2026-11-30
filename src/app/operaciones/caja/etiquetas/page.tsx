"use client"

// T7-F2 — «Etiquetas de góndola» en la terminal de Caja: la MISMA lista que el celular del cajero.
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EtiquetasPrecioLista } from "@/components/business/etiquetas-precio-lista"
import { useCajaTerminal } from "@/components/operaciones/caja-terminal-provider"

export default function TerminalEtiquetasPage() {
  const { negocio, recargar } = useCajaTerminal()
  return (
    <main className="min-h-screen bg-background">
      <div className="mx-auto w-full max-w-3xl space-y-3 p-3 sm:p-4">
        <header className="flex items-center gap-2">
          <Button asChild variant="ghost" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label="Volver a la Caja">
            <Link href="/operaciones/caja"><ArrowLeft className="h-5 w-5" /></Link>
          </Button>
          <p className="text-sm font-bold">Caja · Etiquetas</p>
        </header>
        <EtiquetasPrecioLista url={`/api/operativo/caja/${encodeURIComponent(negocio.slug)}/etiquetas-precio`} esDueno={false} onAccesoPerdido={() => recargar()} />
      </div>
    </main>
  )
}
