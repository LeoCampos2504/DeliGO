import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { importacionHttp } from "@/lib/importacion-productos-http"

// Importación masiva de productos — EMPLEADO: exige «Importar productos» vigente + el permiso de cada operación
// (crear, editar, proveedores, precios, costos), verificados de nuevo en cada grupo de filas.
type Ctx = { params: Promise<{ slug: string }> }
async function manejar(req: NextRequest, ctx: Ctx) {
  const p = await ctx.params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return importacionHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id })
}
async function handleGET(req: NextRequest, ctx: Ctx) { return manejar(req, ctx) }
async function handlePOST(req: NextRequest, ctx: Ctx) { return manejar(req, ctx) }

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
