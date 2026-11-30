"use client"

// T7-F2 — «Productos» (carga del catálogo con permiso VIGENTE del responsable) en la terminal de Caja: el
// MISMO componente que el celular del empleado; el servidor decide el permiso de quien está identificado.
import { useCajaTerminal } from "@/components/operaciones/caja-terminal-provider"
import { CatalogoEmpleado } from "@/components/business/caja-catalogo-empleado"

export default function TerminalProductosPage() {
  const { negocio, recargar } = useCajaTerminal()
  return <CatalogoEmpleado slug={negocio.slug} volverHref="/operaciones/caja" importarHref="/operaciones/caja/productos/importar" onSinSesion={recargar} />
}
