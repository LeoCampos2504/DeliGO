import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { crearInicioVentaHttp } from "@/lib/precios-etiquetas-http"

// F10-C2c — inicio de una venta del cajero (área caja): el servidor fija la hora; la persona sale de la sesión.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return crearInicioVentaHttp(auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id })
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
