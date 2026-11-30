import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { editarProductoEmpleadoHttp } from "@/lib/catalogo-empleado-http"

// Edición por un empleado: cada campo exige su permiso (precios y costos aparte); nunca stock ni baja.
async function handlePUT(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return editarProductoEmpleadoHttp(req, auth.negocio.id, auth.empleado.id, p.id)
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const PUT = conContextoCaja(handlePUT)
