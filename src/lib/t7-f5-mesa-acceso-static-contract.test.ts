// T7-F5 (F-T7-15 / F-T7-16) — contrato estático del cableado que no se puede montar sin el resto de la página:
// carrito (pedido rechazado por credencial: carrito intacto, sin reenvío, misma Idempotency-Key), página
// pública (éxito sólo con occupancyReady, recuperación sólo por acción del cliente, sin dependencia del
// rubro) y rutas públicas (validador compartido de slug antes del rate limiter y la base).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")
const CART = "src/components/cart/cart-panel.tsx"
const PAGE = "src/app/n/[slug]/page.tsx"
const PANEL = "src/components/shared/mesa-cliente-cuenta-panel.tsx"
const CUENTA = "src/app/api/public/mesa-cuenta/route.ts"
const GEOFENCE = "src/app/api/public/mesa-geofence/route.ts"

function bloque(src: string, desde: string, hasta: string): string {
  const i = src.indexOf(desde)
  expect(i).toBeGreaterThan(-1)
  const j = src.indexOf(hasta, i + desde.length)
  expect(j).toBeGreaterThan(i)
  return src.slice(i, j)
}

describe("T7-F5 F-T7-16 — 12. pedido rechazado por credencial de ocupación inválida", () => {
  const src = read(CART)
  const rama = bloque(src, "} else if (err instanceof MesaOccupancyBlockedError) {", "} else {")

  test("sólo la clasificación de credencial de ocupación lanza MesaOccupancyBlockedError (otros 403 no)", () => {
    expect(src).toContain('import { clasificarRechazoPedidoMesa } from "@/lib/mesa-acceso-pedido"')
    expect(src).toMatch(/if \(clasificarRechazoPedidoMesa\(res\.status, data\.code\) === "credencial_ocupacion"\) \{\s*throw new MesaOccupancyBlockedError\(/)
    expect(src).not.toMatch(/res\.status === 403\s*\)\s*\{?\s*throw new MesaOccupancyBlockedError/)
    expect(src).not.toContain('data.code === "MESA_OCCUPANCY_INVALID") {')
  })

  test("avisa a la página y ofrece verificar ubicación; conserva el carrito y nunca reenvía", () => {
    expect(rama).toContain("onMesaAccesoPerdido?.()")
    expect(rama).toContain('label: "Verificar ubicación"')
    expect(rama).toContain("onVerificarUbicacionMesa()")
    expect(rama).not.toContain("clearCart")
    expect(rama).not.toContain("fetch(")
    expect(rama).not.toContain("handleSubmit")
    expect(rama).not.toContain("idempotencyKeyRef.current = null")
  })

  test("409/400 libera la clave histórica, con el intento invitado fuera de esa rama", () => {
    const liberaciones = src.match(/idempotencyKeyRef\.current = null/g) ?? []
    expect(liberaciones.length).toBe(3) // reset por cambio de carrito, 409/400 y éxito (igual que antes)
    expect(src).toMatch(/if \(!compraComoInvitado && \(res\.status === 409 \|\| res\.status === 400\)\) \{[\s\S]{0,300}idempotencyKeyRef\.current = null/)
  })
})

describe("T7-F5 F-T7-16 — página pública", () => {
  const src = read(PAGE)

  test("9. inside sólo es «confirmado» con occupancyReady === true; si no, estado propio con reintento", () => {
    expect(src).toMatch(/if \(status === "inside"\) \{\s*[\s\S]{0,200}if \(data\.occupancyReady === true\) \{\s*setMesaGeofenceState\("confirmed"\)/)
    expect(src).toContain('setMesaGeofenceState("occupancy_unavailable")')
    expect(src).not.toContain('if (status === "inside") setMesaGeofenceState("confirmed")')
    expect(src).toMatch(/mesaGeofenceState === "error" \|\|\s*mesaGeofenceState === "occupancy_unavailable"\) && \(/)
  })

  test("8. la verificación confirmada avisa al panel (recarga inmediata) con la clave de ESTA mesa", () => {
    expect(src).toContain("setMesaVerificacion((prev) => ({ sessionKey, nonce: (prev?.nonce ?? 0) + 1 }))")
    expect(src).toContain("verificacionConfirmada={mesaVerificacion}")
    expect(src).toContain("accesoPerdido={mesaAccesoPerdido}")
    expect(src).toContain("onMesaAccesoPerdido={avisarMesaAccesoPerdido}")
  })

  test("la recuperación es SIEMPRE una acción del cliente: el panel nunca llama a la geocerca", () => {
    const panel = read(PANEL)
    expect(panel).not.toContain("mesa-geofence")
    expect(panel).not.toContain("getFreshClientLocation")
    expect(panel).toMatch(/onClick=\{onVerificarUbicacion\}/)
    // la única comprobación automática de la página sigue siendo la inicial por mesa (una vez por clave)
    expect(src).toContain("if (lastCheckedMesaGeofenceKeyRef.current === mesaGeofenceKey) return")
  })

  test("13. restaurante y negocio común: el montaje del panel y del aviso no depende del rubro", () => {
    const montaje = bloque(src, "{isEffectiveMesaOrder && effectiveMesaNumero && (", "/>")
    expect(montaje).not.toMatch(/rubro|isRopa|restaurante/)
    expect(read(CUENTA)).not.toContain("rubro")
    expect(read(GEOFENCE)).not.toContain("rubro")
    expect(read(PANEL)).not.toContain("rubro")
  })
})

describe("T7-F5 F-T7-15 — validador compartido en ambas rutas públicas", () => {
  test("mesa-cuenta y mesa-geofence usan parseSlugPublico ANTES de cualquier rate limiter o consulta", () => {
    for (const ruta of [CUENTA, GEOFENCE]) {
      const src = read(ruta)
      expect(src).toContain('import { parseSlugPublico } from "@/lib/slug-publico"')
      const iParse = src.indexOf("parseSlugPublico(")
      expect(iParse).toBeGreaterThan(-1)
      expect(iParse).toBeLessThan(src.indexOf("checkRateLimit("))
      expect(iParse).toBeLessThan(src.indexOf("db.negocio.findUnique"))
      expect(src).not.toContain(".toLowerCase()")
    }
    expect(read(GEOFENCE)).not.toContain('typeof body.slug === "string" ? body.slug.trim()')
  })

  test("mesa-geofence: límite grueso por IP antes del fino por slug/mesa; mesa-cuenta conserva el suyo", () => {
    const geo = read(GEOFENCE)
    expect(geo.indexOf('checkRateLimit("mesaGeofenceIp", ip)')).toBeGreaterThan(-1)
    expect(geo.indexOf('checkRateLimit("mesaGeofenceIp", ip)')).toBeLessThan(geo.indexOf('checkRateLimit("mesaGeofence", '))
    const cuenta = read(CUENTA)
    expect(cuenta.indexOf('checkRateLimit("mesaCuentaPublicaIp", ip)')).toBeLessThan(cuenta.indexOf('checkRateLimit("mesaCuentaPublica", '))
  })

  test("la autorización de la cuenta sigue siendo sólo la cookie de ocupación", () => {
    const cuenta = read(CUENTA)
    expect(cuenta).toContain("request.cookies.get(MESA_OCCUPANCY_COOKIE_NAME)")
    expect(cuenta).toContain("resolveMesaClienteCuenta({ negocioId: negocio.id, mesaId: mesa.id, token })")
  })
})
