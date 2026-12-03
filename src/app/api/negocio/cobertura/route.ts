import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getUserFromToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { getClientIp } from "@/lib/rate-limit"
import { estadoCoberturaDueno, guardarCoberturaNegocio } from "@/lib/cobertura-servicio"
import { coberturaJson, respuestaErrorCobertura } from "@/lib/cobertura-http"

// ============================================
// GET/PUT /api/negocio/cobertura (T7-F18-B/C/D)
// ============================================
// Sólo la sesión del dueño (`user.type === "negocio"`), igual que la
// calibración. GET: ubicación confirmada, cobertura efectiva (automática o
// personalizada), parámetros fijos, modo, plazo propio y cambios usados.
// PUT: personalizar (polígono validado y normalizado en el servidor) o
// restablecer la automática; transacción con FOR UPDATE + versión (409 si otra
// sesión la cambió) y auditoría transaccional sin coordenadas.

async function negocioAutenticado(req: NextRequest): Promise<string | null> {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!token) return null
  const user = await getUserFromToken(token)
  return user && user.type === "negocio" ? user.id : null
}

export async function GET(req: NextRequest) {
  try {
    const negocioId = await negocioAutenticado(req)
    if (!negocioId) return coberturaJson({ error: "Acceso denegado" }, { status: 403 })
    return coberturaJson(await estadoCoberturaDueno(db, negocioId))
  } catch (error) {
    return respuestaErrorCobertura(error, "GET negocio/cobertura")
  }
}

export async function PUT(req: NextRequest) {
  try {
    const negocioId = await negocioAutenticado(req)
    if (!negocioId) return coberturaJson({ error: "Acceso denegado" }, { status: 403 })
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return coberturaJson({ error: "Body inválido" }, { status: 400 })
    }
    if (body.accion !== "personalizar" && body.accion !== "restablecer") {
      return coberturaJson({ error: "accion debe ser personalizar o restablecer" }, { status: 400 })
    }
    if (typeof body.version !== "string" || body.version.length > 100) {
      return coberturaJson({ error: "Falta la versión de la cobertura" }, { status: 400 })
    }
    const resultado = await guardarCoberturaNegocio(db, {
      negocioId,
      accion: body.accion,
      poligono: body.poligono,
      version: body.version,
      ip: getClientIp(req),
    })
    return coberturaJson({ cambio: resultado.cambio, estado: await estadoCoberturaDueno(db, negocioId) })
  } catch (error) {
    return respuestaErrorCobertura(error, "PUT negocio/cobertura")
  }
}
