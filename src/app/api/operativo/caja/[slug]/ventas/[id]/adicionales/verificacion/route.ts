import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { verificarVentaAdicionalHttp } from "@/lib/caja-cambios-http"

// F4-C5 — cashier: verification of an uncertain linked additional sale attempt (POST, the SAME
// Idempotency-Key and body as the confirmation). Never registers the operation.
// Business and employee come ONLY from the personal operational session.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await verificarVentaAdicionalHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, id))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
