import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador, exigirConfirmacionCaja } from "@/lib/operativo-caja"
import { pagarAlRecibirHttp, pagosRecepcionCajeroHttp } from "@/lib/recepcion-pagos-http"

// F10-C2b / D-7 v2 — pago en efectivo hecho AL RECIBIR, desde SU recepción abierta.
// El dinero sale UNA vez por la salida PAGO_PROVEEDOR de F10-C1 (turno propio, Idempotency-Key) y queda
// asociado a la recepción en la misma transacción. El cajero nunca ve créditos, deuda ni saldos.
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await pagosRecepcionCajeroHttp(auth.negocio.id, auth.empleado.id, p.id))
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  // T7-F2: desde la terminal, confirmación con PIN del mismo responsable (no reemplaza permisos).
  const confirmacion = exigirConfirmacionCaja(auth, "pago_proveedor")
  if (confirmacion) return confirmacion
  return noStore(await pagarAlRecibirHttp(req, auth.negocio.id, auth.empleado.id, p.id))
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const GET = conContextoCaja(handleGET)
export const POST = conContextoCaja(handlePOST)
