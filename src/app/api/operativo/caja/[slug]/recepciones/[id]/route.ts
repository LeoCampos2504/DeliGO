import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { actualizarRecepcionHttp, detalleRecepcionHttp } from "@/lib/compras-recepciones-http"

// F10-C2a — detalle y edición de SU borrador.
// Cajero (área caja): sólo SUS borradores; nunca aprueba, rechaza ni ve la cuenta del proveedor.

async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await detalleRecepcionHttp(auth.negocio.id, { tipo: "EMPLEADO" as const, empleadoId: auth.empleado.id }, p.id))
}

async function handlePUT(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await actualizarRecepcionHttp(req, auth.negocio.id, { tipo: "EMPLEADO" as const, empleadoId: auth.empleado.id }, p.id))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const PUT = conContextoCaja(handlePUT)
