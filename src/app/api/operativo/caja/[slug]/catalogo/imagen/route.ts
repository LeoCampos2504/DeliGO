import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { subirImagenCatalogoEmpleadoHttp } from "@/lib/catalogo-empleado-http"

// T7-F4: foto de producto del catálogo del empleado. Identidad de la sesión personal o de la identificación vigente
// de la terminal (resolveCajaOperador); permiso de crear/editar revalidado en el servidor; sólo categoría productos.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return subirImagenCatalogoEmpleadoHttp(req, auth.negocio.id, auth.empleado.id)
}

export const POST = conContextoCaja(handlePOST)
