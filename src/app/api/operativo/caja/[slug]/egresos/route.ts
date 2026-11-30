import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador, exigirConfirmacionCaja } from "@/lib/operativo-caja"
import { egresosCajeroHttp, registrarEgresoHttp } from "@/lib/caja-egresos-http"

// F10-C1a — cashier: cash outflows of their OWN open shift only. Registration
// needs no prior authorization (the owner reviews afterwards); the response
// never carries expected cash, alerts or totals (blind close).
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await egresosCajeroHttp(auth.negocio.id, auth.empleado.id))
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  // T7-F2: desde la terminal, confirmación con PIN del mismo responsable (no reemplaza permisos).
  const confirmacion = exigirConfirmacionCaja(auth, "egreso")
  if (confirmacion) return confirmacion
  return noStore(await registrarEgresoHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
