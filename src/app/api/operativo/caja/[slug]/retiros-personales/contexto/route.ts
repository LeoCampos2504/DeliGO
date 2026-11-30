import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { contextoRetiroHttp } from "@/lib/retiros-personales-http"

// T7-F1 — cajero: si puede registrar retiros y los beneficiarios elegibles (sin costos ni datos financieros).
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return contextoRetiroHttp(auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id })
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
