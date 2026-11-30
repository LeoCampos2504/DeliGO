import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { proveedoresProductoEmpleadoHttp } from "@/lib/catalogo-empleado-http"

// Proveedores del producto (misma relación que la ficha del proveedor): ver / asociar / quitar con permiso vigente.
// Exportaciones explícitas por método (no alias de una constante) para que el enrutador de Next las detecte siempre.
type Ctx = { params: Promise<{ slug: string; id: string }> }
async function manejar(req: NextRequest, ctx: Ctx) {
  const p = await ctx.params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return proveedoresProductoEmpleadoHttp(req, auth.negocio.id, auth.empleado.id, p.id)
}
async function handleGET(req: NextRequest, ctx: Ctx) { return manejar(req, ctx) }
async function handlePOST(req: NextRequest, ctx: Ctx) { return manejar(req, ctx) }
async function handleDELETE(req: NextRequest, ctx: Ctx) { return manejar(req, ctx) }

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
export const DELETE = conContextoCaja(handleDELETE)
