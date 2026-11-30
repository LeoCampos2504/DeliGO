import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { cadenaVentaHttp } from "@/lib/caja-cambios-http"

// F4-C5 — cashier: the chain of exchanges and linked additional sales of a sale
// of their business (read only; the same privacy as the sale history).
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await cadenaVentaHttp(auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, id))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
