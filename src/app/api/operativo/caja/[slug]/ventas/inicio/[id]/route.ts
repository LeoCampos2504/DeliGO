import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { estadoInicioVentaHttp } from "@/lib/precios-etiquetas-http"

// F10-C2c — plazo del inicio del cajero y precios que su venta conserva (sólo un inicio propio).
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return estadoInicioVentaHttp(auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, id)
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
