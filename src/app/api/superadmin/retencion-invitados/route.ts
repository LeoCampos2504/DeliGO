import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { getClientIp } from "@/lib/rate-limit"
import { cambiarModo, configurarPlazos, MODOS } from "@/lib/retencion-invitados/control"
import { autorizarRetencion, errorRetencion, limitarRetencion, retencionJson } from "@/lib/retencion-invitados/http"
import { estadoRetencion } from "@/lib/retencion-invitados/panel"

// ============================================
// T7-F19-C7 etapa 3 — /api/superadmin/retencion-invitados
// ============================================
// GET: modo, plazos, última simulación válida, pedidos abiertos, incidencias, registro externo e historial. Sin datos personales.
// PATCH: cambiar los plazos o el modo. Cada cambio lleva motivo, queda auditado en la misma transacción y nombra la versión que vio quien lo pide:
// si otra persona cambió algo, 409. `confirmacion` repite el modo elegido, también para quien llame sin la pantalla.
// Apagar es siempre posible: no mira la versión, no exige motivo y no tiene límite de pedidos.
// Que se pueda encender lo decide la base (M85, M90 y M91); en Production, nunca.

const dias = (min: number) => z.number().int().min(min).max(3650).nullable()
const motivo = z.string().trim().min(10).max(500)
const version = z.number().int().min(1)
const esquema = z.discriminatedUnion("accion", [
  z.strictObject({
    accion: z.literal("plazos"), version, motivo,
    plazos: z.strictObject({ diasAcceso: dias(30), diasDatos: dias(1), diasVinculos: dias(1), diasAuditoria: dias(0), enmascararNegocio: z.boolean().nullable() }),
  }),
  z.strictObject({ accion: z.literal("modo"), desde: z.enum(MODOS), hasta: z.enum(MODOS), version, motivo: motivo.or(z.literal("")).optional(), confirmacion: z.string().max(20) }),
])
/** ACTIVO sólo sale hacia APAGADO: volver a contar exige haber parado antes. */
const TRANSICIONES: Record<(typeof MODOS)[number], ReadonlyArray<(typeof MODOS)[number]>> = { APAGADO: ["SIMULACION"], SIMULACION: ["ACTIVO", "APAGADO"], ACTIVO: ["APAGADO"] }

export async function GET(req: NextRequest) {
  try {
    const a = await autorizarRetencion(req)
    if ("respuesta" in a) return a.respuesta
    return retencionJson(await estadoRetencion(db))
  } catch (error) {
    return errorRetencion(error, "GET")
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const a = await autorizarRetencion(req)
    if ("respuesta" in a) return a.respuesta
    const input = esquema.safeParse(await req.json().catch(() => null))
    const apaga = input.success && input.data.accion === "modo" && input.data.hasta === "APAGADO"
    const limite = apaga ? null : limitarRetencion(req, a.admin.id)
    if (limite) return limite
    if (!input.success) return retencionJson({ error: "Cambio inválido", code: "CAMBIO_INVALIDO" }, 400)
    const c = input.data
    const ip = getClientIp(req)
    if (c.accion === "plazos") {
      await configurarPlazos(db, c.plazos, a.admin.id, { version: c.version, motivo: c.motivo, ip })
    } else {
      if (c.confirmacion !== c.hasta) return retencionJson({ error: "Falta confirmar el cambio de modo", code: "SIN_CONFIRMACION" }, 400)
      if (!apaga && !c.motivo) return retencionJson({ error: "El motivo es obligatorio", code: "SIN_MOTIVO" }, 400)
      if (!apaga && !TRANSICIONES[c.desde].includes(c.hasta)) return retencionJson({ error: "Ese cambio de modo no está permitido", code: "TRANSICION_INVALIDA" }, 409)
      await cambiarModo(db, c.hasta, a.admin.id, { desde: c.desde, version: c.version, motivo: c.motivo || undefined, ip })
    }
    return retencionJson({ ok: true })
  } catch (error) {
    return errorRetencion(error, "PATCH")
  }
}
