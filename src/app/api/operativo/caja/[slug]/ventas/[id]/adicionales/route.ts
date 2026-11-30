import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { crearVentaAdicionalHttp } from "@/lib/caja-cambios-http"

// F4-C4 — cashier: additional sale linked to an earlier sale (POST,
// Idempotency-Key required); the owner gets a persistent notice. Refused on a
// voided or fully returned sale (P2): then a new independent sale is the way.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await crearVentaAdicionalHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, id))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
