import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { requireSuperadminSession } from "@/lib/superadmin-auth"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { cambiarModoCobertura, resumenCobertura } from "@/lib/cobertura-servicio"
import { coberturaJson, respuestaErrorCobertura } from "@/lib/cobertura-http"

// ============================================
// GET/PATCH /api/superadmin/cobertura (T7-F18-B/C/D)
// ============================================
// GET: SÓLO agregados de los intentos evaluados (modo, resultado, motivo,
// lectura, negocio) en una ventana de 1..90 días, días efectivos de OBSERVE y
// cantidad de negocios aprobados sin ubicación confirmada. Sin coordenadas ni
// datos de clientes.
// PATCH: cambio de modo `{ desde, hasta, motivo, confirmaPrecondiciones? }`
// con transiciones permitidas, `desde` esperado (409 si cambió), FOR UPDATE
// sobre la fila "platform" y auditoría transaccional. El servidor comprueba:
// transición válida, motivo, ≥ 7 días efectivos de OBSERVE para ENFORCE y la
// confirmación explícita de las precondiciones operativas. Los parámetros de
// cobertura NO se editan acá: son política fija.

async function superAdmin(req: NextRequest) {
  const auth = await requireSuperadminSession(req)
  return auth.ok ? auth.admin : null
}

export async function GET(req: NextRequest) {
  try {
    const admin = await superAdmin(req)
    if (!admin) return coberturaJson({ error: "Acceso denegado" }, { status: 403 })
    const diasParam = Number(req.nextUrl.searchParams.get("dias") ?? "7")
    const dias = Number.isInteger(diasParam) && diasParam >= 1 && diasParam <= 90 ? diasParam : 7
    return coberturaJson(await resumenCobertura(db, { dias }))
  } catch (error) {
    return respuestaErrorCobertura(error, "GET superadmin/cobertura")
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await superAdmin(req)
    if (!admin) return coberturaJson({ error: "Acceso denegado" }, { status: 403 })
    const limit = checkRateLimit("superadminConfigMutation", createRateLimitKey(getClientIp(req), admin.id))
    if (!limit.allowed) return rateLimitResponse(limit)
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return coberturaJson({ error: "Body inválido" }, { status: 400 })
    }
    const permitidas = new Set(["desde", "hasta", "motivo", "confirmaPrecondiciones"])
    if (Object.keys(body).some((k) => !permitidas.has(k))) {
      return coberturaJson({ error: "Sólo se admite el cambio de modo (desde, hasta, motivo, confirmaPrecondiciones)" }, { status: 400 })
    }
    const resultado = await cambiarModoCobertura(db, {
      superAdminId: admin.id,
      desde: body.desde,
      hasta: body.hasta,
      motivo: body.motivo,
      confirmaPrecondiciones: body.confirmaPrecondiciones,
      ip: getClientIp(req),
    })
    return coberturaJson({
      ok: true,
      modo: resultado.modo,
      adaptacionInicio: resultado.adaptacionInicio?.toISOString() ?? null,
      fijaInicioAdaptacion: resultado.fijaInicioAdaptacion,
    })
  } catch (error) {
    return respuestaErrorCobertura(error, "PATCH superadmin/cobertura")
  }
}
