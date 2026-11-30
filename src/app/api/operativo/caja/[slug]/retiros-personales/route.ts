import { NextRequest } from "next/server"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador, exigirConfirmacionCaja } from "@/lib/operativo-caja"
import { crearRetiroHttp } from "@/lib/retiros-personales-http"

// T7-F1 — cajero: registro de un retiro personal de mercadería. Sesión operativa personal de Caja; el permiso
// individual (empleados.retiroPersonalHabilitado) se relee dentro de la transacción. Respuesta sin costos.
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const auth = await resolveCajaOperador(req, slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  // T7-F2: desde la terminal, confirmación con PIN del mismo responsable (no reemplaza permisos).
  const confirmacion = exigirConfirmacionCaja(auth, "retiro_personal")
  if (confirmacion) return confirmacion
  return crearRetiroHttp(req, { negocioId: auth.negocio.id, actor: { tipo: "EMPLEADO", empleadoId: auth.empleado.id }, vista: "cajero" })
}

// T7-F2: mismo handler para la Caja personal y la de terminal (origen en la auditoría).
export const POST = conContextoCaja(handlePOST)
