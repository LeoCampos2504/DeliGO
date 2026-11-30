import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { listarEtiquetasHttp, resolverEtiquetasHttp } from "@/lib/precios-etiquetas-http"

// F10-C2c — etiquetas de góndola (cajero, área caja): ve la lista y SÓLO confirma que cambió la etiqueta.
// Nunca elige ni modifica un precio: activar sin etiqueta y descartar son del dueño (el servicio lo rechaza).
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return listarEtiquetasHttp(req, auth.negocio.id, false)
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return resolverEtiquetasHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id })
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
