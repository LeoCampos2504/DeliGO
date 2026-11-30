import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getUserFromToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { auditLog } from "@/lib/audit"
import { safeErrorForLog } from "@/lib/log-safe-error"
import {
  DEFAULT_OPERACIONES_PROFILE,
  isOperacionesProfile,
  resolveEffectiveGrant,
  parseStoredGrant,
} from "@/lib/operaciones-terminal-permissions"
import { tieneSalonHabilitado } from "@/lib/negocio-salon-contract"
import { AREA_CAJA_RUBRO } from "@/lib/area-operativa"
import { nombreVisibleEmpleado } from "@/lib/empleado-identidad"
import { checkRateLimit, createRateLimitKey, getClientIp, rateLimitResponse } from "@/lib/rate-limit"

const MAX_NOMBRE_LENGTH = 60

function noStore<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

async function getNegocioAuth(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!token) return null

  const user = await getUserFromToken(token)
  if (!user || user.type !== "negocio") return null

  return user
}

type TerminalRow = {
  id: string
  nombre: string
  estado: string
  perfil: string
  areas: string
  scopes: string
  lastUsedAt: Date | null
  revokedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** Devuelve solo datos seguros para la UI (sin hashes, tokens ni sesiones). */
function serializeTerminal(terminal: TerminalRow) {
  const grant = parseStoredGrant(terminal.areas, terminal.scopes)
  return {
    id: terminal.id,
    nombre: terminal.nombre,
    estado: terminal.estado,
    perfil: terminal.perfil,
    areas: grant.areas,
    scopes: grant.scopes,
    lastUsedAt: terminal.lastUsedAt,
    revokedAt: terminal.revokedAt,
    createdAt: terminal.createdAt,
    updatedAt: terminal.updatedAt,
  }
}

const SAFE_SELECT = {
  id: true,
  nombre: true,
  estado: true,
  perfil: true,
  areas: true,
  scopes: true,
  lastUsedAt: true,
  revokedAt: true,
  createdAt: true,
  updatedAt: true,
} as const

// GET — Listar terminales operativas del negocio autenticado
export async function GET(req: NextRequest) {
  try {
    const user = await getNegocioAuth(req)
    if (!user) {
      return noStore(NextResponse.json({ error: "No autenticado" }, { status: 401 }))
    }

    const terminales = await db.terminalOperativa.findMany({
      where: { negocioId: user.id },
      orderBy: { createdAt: "desc" },
      select: SAFE_SELECT,
    })

    // T7-F2: responsable identificado ahora en la Caja de cada terminal (nombre visible y desde
    // cuándo). Nunca PINs ni datos de la identificación más allá de eso.
    const activas = await db.identificacionCajaTerminal.findMany({
      where: { negocioId: user.id, finalizadaEn: null },
      select: {
        terminalOperativaId: true,
        iniciadaEn: true,
        empleado: { select: { nombre: true, cuentaOperativaId: true, cuentaOperativa: { select: { nombre: true, eliminado: true } } } },
      },
    })
    const responsablePorTerminal = new Map(
      activas.map((a) => [a.terminalOperativaId, { nombre: nombreVisibleEmpleado(a.empleado), desde: a.iniciadaEn }])
    )

    return noStore(
      NextResponse.json({
        ok: true,
        terminales: terminales.map((t) => ({ ...serializeTerminal(t), responsableCaja: responsablePorTerminal.get(t.id) ?? null })),
      })
    )
  } catch (error) {
    console.error("[TerminalesOperativas] Error listing:", safeErrorForLog(error))
    return noStore(
      NextResponse.json({ error: "Error al obtener terminales" }, { status: 500 })
    )
  }
}

// POST — Crear una terminal (queda en estado "pendiente" hasta una futura activación)
export async function POST(req: NextRequest) {
  try {
    const user = await getNegocioAuth(req)
    if (!user) {
      return noStore(NextResponse.json({ error: "No autenticado" }, { status: 401 }))
    }

    const limit = checkRateLimit("terminalAdminMutation", createRateLimitKey(getClientIp(req), user.id))
    if (!limit.allowed) return noStore(rateLimitResponse(limit))

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return noStore(NextResponse.json({ error: "Body inválido" }, { status: 400 }))
    }

    // Solo se aceptan estos campos del frontend. Cualquier otro (negocioId, estado, etc.) se ignora.
    const nombre = typeof body.nombre === "string" ? body.nombre.trim() : ""
    if (!nombre) {
      return noStore(NextResponse.json({ error: "El nombre es obligatorio" }, { status: 400 }))
    }
    if (nombre.length > MAX_NOMBRE_LENGTH) {
      return noStore(
        NextResponse.json({ error: "El nombre es demasiado largo" }, { status: 400 })
      )
    }

    const perfil = isOperacionesProfile(body.perfil) ? body.perfil : DEFAULT_OPERACIONES_PROFILE
    // Áreas/scopes se recalculan/normalizan server-side (nunca se confía en el frontend;
    // `mozo` y delivery quedan descartados por el helper).
    const { areas, scopes } = resolveEffectiveGrant(perfil, body.areas, body.scopes)

    // Tarea 20 (Dark Kitchen): defensa en profundidad — el gate autoritativo
    // es la activación (operaciones/terminal/activar), pero tampoco tiene
    // sentido dejar crear una terminal de área "salon" mientras el negocio
    // no tenga Salón habilitado. Una terminal exclusivamente "pyr" se crea
    // sin esta restricción.
    if (areas.includes("salon")) {
      const negocio = await db.negocio.findUnique({ where: { id: user.id }, select: { salonActivo: true } })
      if (!tieneSalonHabilitado(negocio)) {
        return noStore(
          NextResponse.json({ error: "El negocio no tiene Salón habilitado" }, { status: 409 })
        )
      }
    }

    // T7-F2: el área Caja sólo existe para negocios genéricos (misma regla que la Caja
    // personal). NO exige Salón. `activar` y cada request la vuelven a exigir.
    if (areas.includes("caja")) {
      const negocio = await db.negocio.findUnique({ where: { id: user.id }, select: { rubro: true } })
      if (negocio?.rubro !== AREA_CAJA_RUBRO) {
        return noStore(NextResponse.json({ error: "La Caja en terminal sólo está disponible para negocios genéricos" }, { status: 409 }))
      }
    }

    const terminal = await db.terminalOperativa.create({
      data: {
        negocioId: user.id,
        nombre,
        estado: "pendiente",
        perfil,
        areas: JSON.stringify(areas),
        scopes: JSON.stringify(scopes),
      },
      select: SAFE_SELECT,
    })

    await auditLog({
      userId: user.id,
      userType: "negocio",
      accion: "terminal_operativa.creada",
      recurso: "terminal_operativa",
      recursoId: terminal.id,
      detalle: { nombre: terminal.nombre, perfil: terminal.perfil, areas, scopesCount: scopes.length },
    })

    return noStore(NextResponse.json({ ok: true, terminal: serializeTerminal(terminal) }, { status: 201 }))
  } catch (error) {
    console.error("[TerminalesOperativas] Error creating:", safeErrorForLog(error))
    return noStore(
      NextResponse.json({ error: "Error al crear la terminal" }, { status: 500 })
    )
  }
}
