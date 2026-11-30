"use client"

// T7-F2 — importación de productos (permiso «Importar productos» VIGENTE del responsable) en la terminal.
import { useCajaTerminal } from "@/components/operaciones/caja-terminal-provider"
import { ImportarProductos } from "@/components/business/importar-productos"

export default function TerminalImportarProductosPage() {
  const { negocio } = useCajaTerminal()
  return (
    <main className="min-h-screen bg-background">
      <ImportarProductos api={`/api/operativo/caja/${encodeURIComponent(negocio.slug)}/catalogo/importar`} volverHref="/operaciones/caja/productos" volverTexto="Volver a Productos" />
    </main>
  )
}
