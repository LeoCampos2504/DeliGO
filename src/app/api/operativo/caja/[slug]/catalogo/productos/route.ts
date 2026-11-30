import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { crearProductoEmpleadoHttp } from "@/lib/catalogo-empleado-http"

// Alta de producto por un empleado con permiso de catálogo VIGENTE (se verifica en cada operación). Nunca stock.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return crearProductoEmpleadoHttp(req, auth.negocio.id, auth.empleado.id)
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
