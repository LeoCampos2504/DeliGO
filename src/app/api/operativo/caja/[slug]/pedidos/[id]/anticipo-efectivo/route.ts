import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador, exigirConfirmacionCaja } from "@/lib/operativo-caja"
import { registrarAnticipoEfectivoHttp } from "@/lib/anticipos-pedido-http"

// Pagos E3 — anticipo en efectivo del pedido desde el turno PROPIO del cajero (área caja), sólo con permiso individual
// y dentro de sus límites (el servicio lo controla). Nunca transferencias del dueño.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  // T7-F2: desde la terminal, confirmación con PIN del mismo responsable (no reemplaza permisos).
  const confirmacion = exigirConfirmacionCaja(auth, "anticipo_efectivo")
  if (confirmacion) return confirmacion
  return registrarAnticipoEfectivoHttp(req, auth.negocio.id, { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, p.id)
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
