import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthenticatedCliente } from "@/lib/cliente-auth"
import { comparePassword, hashPassword } from "@/lib/auth"
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { validatePassword } from "@/lib/password-policy"

// Seguridad-6B.3: cambio de contraseña — operación sensible, nunca cacheable.
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const

// PUT /api/cliente/password - Change password
export async function PUT(req: NextRequest) {
  try {
    const cliente = await getAuthenticatedCliente(req)
    if (!cliente) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401, headers: NO_STORE_HEADERS })
    }

    // Rate limit password changes
    const ip = getClientIp(req)
    const rl = checkRateLimit("password", `${ip}:${cliente.id}`)
    if (!rl.allowed) {
      return rateLimitResponse(rl, "Demasiados intentos. Esperá un momento.")
    }

    // Google OAuth users can't change password (they don't have one)
    if (!cliente.password) {
      return NextResponse.json(
        { error: "Tu cuenta usa Google. No tenés contraseña configurada." },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const body = await req.json()
    const { passwordActual, passwordNueva } = body

    if (!passwordActual || !passwordNueva) {
      return NextResponse.json(
        { error: "Debés ingresar la contraseña actual y la nueva" },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const passwordCheck = validatePassword(passwordNueva)
    if (!passwordCheck.ok) {
      return NextResponse.json(
        { error: passwordCheck.error },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    // Verify current password
    const isValid = await comparePassword(passwordActual, cliente.password)
    if (!isValid) {
      return NextResponse.json(
        { error: "La contraseña actual es incorrecta" },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    // Hash and save new password.
    // T7-F19-C6 revisión complementaria H2:
    //   - Escritura condicionada al hash que se verificó: si un restablecimiento (o otro cambio) se confirmó en el
    //     medio, este cambio, verificado con la contraseña anterior, no lo pisa (409, se vuelve a intentar).
    //   - Política del cambio normal: las sesiones abiertas se conservan, como antes; las evidencias de autenticación
    //     reciente de TODAS las sesiones de la cuenta se invalidan, porque se obtuvieron con la contraseña anterior.
    //     Para una operación sensible (vinculación) hay que reautenticarse con la nueva.
    const hashedPassword = await hashPassword(passwordNueva)
    const actualizado = await db.$transaction(async (tx) => {
      const { count } = await tx.cliente.updateMany({
        where: { id: cliente.id, password: cliente.password },
        data: { password: hashedPassword },
      })
      if (count !== 1) return false
      await tx.autenticacionReciente.deleteMany({ where: { clienteId: cliente.id } })
      return true
    })
    if (!actualizado) {
      return NextResponse.json(
        { error: "Tu contraseña cambió mientras tanto. Volvé a intentarlo.", code: "CONTRASENA_CAMBIADA" },
        { status: 409, headers: NO_STORE_HEADERS }
      )
    }

    return NextResponse.json({ ok: true, message: "Contraseña actualizada correctamente" }, { headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error("Password PUT error:", safeErrorForLog(error))
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
