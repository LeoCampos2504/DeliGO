import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador, exigirConfirmacionCaja } from "@/lib/operativo-caja"
import { crearDevolucionHttp, detalleVentaHttp } from "@/lib/caja-devoluciones-http"

// F4-A — cashier: a sale with its returns (GET) and a full void or partial
// return (POST, Idempotency-Key required). No prior owner authorization; the
// owner gets a persistent notice. Business and employee come ONLY from the
// personal operational session (área "caja"). There is no edit route.
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await detalleVentaHttp(auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, id))
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  // T7-F2: desde la terminal, confirmación con PIN del mismo responsable (no reemplaza permisos).
  const confirmacion = exigirConfirmacionCaja(auth, "devolucion_cambio")
  if (confirmacion) return confirmacion
  return noStore(await crearDevolucionHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, id))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
