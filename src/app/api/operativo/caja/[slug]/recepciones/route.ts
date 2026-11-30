import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { crearRecepcionHttp, listarRecepcionesHttp } from "@/lib/compras-recepciones-http"

// F10-C2a — el cajero prepara recepciones: sus recepciones (GET) y alta de borrador (POST).
// Cajero (área caja): sólo SUS borradores; nunca aprueba, rechaza ni ve la cuenta del proveedor.

async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await listarRecepcionesHttp(req, auth.negocio.id, { tipo: "EMPLEADO" as const, empleadoId: auth.empleado.id }))
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await crearRecepcionHttp(req, auth.negocio.id, { tipo: "EMPLEADO" as const, empleadoId: auth.empleado.id }))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
