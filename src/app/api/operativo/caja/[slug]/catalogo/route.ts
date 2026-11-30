import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { catalogoEmpleadoHttp } from "@/lib/catalogo-empleado-http"

// Catálogo del empleado (área caja): permisos vigentes y productos. Sin permiso vigente no ve ni modifica nada.
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await catalogoEmpleadoHttp(auth.negocio.id, auth.empleado.id, req.nextUrl.searchParams.get("soloPermisos") === "1"))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
