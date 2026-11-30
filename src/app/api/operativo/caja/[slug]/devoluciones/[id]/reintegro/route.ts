import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador, exigirConfirmacionCaja } from "@/lib/operativo-caja"
import { registrarReintegroHttp } from "@/lib/caja-devoluciones-http"

// F4-A — cashier: register, once, a refund that was left pending. Cash comes
// out of the cashier's OWN open shift (or no shift in OPCIONAL mode).
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  // T7-F2: desde la terminal, confirmación con PIN del mismo responsable (no reemplaza permisos).
  const confirmacion = exigirConfirmacionCaja(auth, "devolucion_cambio")
  if (confirmacion) return confirmacion
  return noStore(await registrarReintegroHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, id))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
