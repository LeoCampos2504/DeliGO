import { NextRequest } from "next/server"
import { noStore } from "@/lib/operativo-mozo"
import { cajaAuthFailure, conContextoCaja, resolveCajaOperador } from "@/lib/operativo-caja"
import { estadoAltaEmpleadoHttp } from "@/lib/catalogo-empleado-http"

// T7-F4: ¿quedó registrada un alta propia con esta clave? Sólo lectura, para reconciliar un guardado cuya respuesta se
// perdió. Identidad de la sesión personal o de la identificación vigente de la terminal; nunca ve altas de otro
// empleado ni de otro negocio y no permite crear ni modificar nada.
async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string; clave: string }> }) {
  const p = await params
  const auth = await resolveCajaOperador(req, p.slug)
  if (!auth.ok) return cajaAuthFailure(auth)
  return noStore(await estadoAltaEmpleadoHttp(auth.negocio.id, auth.empleado.id, p.clave))
}

export const GET = conContextoCaja(handleGET)
