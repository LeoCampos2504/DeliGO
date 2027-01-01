/// <reference types="bun-types" />
// ============================================
// T7-F2 — contrato estático: una sola autoridad de Caja, terminal sólo por el resolver, PIN nunca expuesto
// ============================================
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "fs"
import { join } from "path"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n")
/** Código sin comentarios de línea ni de bloque (un comentario puede nombrar lo que el código ya no usa). */
const code = (p: string) => read(p).replace(/^\s*\/\/.*$/gm, "").replace(/^\s*\*.*$/gm, "")
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(process.cwd(), dir))) {
    const rel = `${dir}/${entry}`
    if (statSync(join(process.cwd(), rel)).isDirectory()) walk(rel, out)
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) out.push(rel)
  }
  return out
}

const CAJA_ROUTES = walk("src/app/api/operativo/caja").filter((p) => p.endsWith("/route.ts"))
const TERMINAL_CAJA_ROUTES = walk("src/app/api/operaciones/caja").filter((p) => p.endsWith("/route.ts"))
const ALL_SRC = walk("src")

describe("T7-F2 — autoridad única de las rutas de Caja", () => {
  // T7-F4 agrega dos, con la misma autoridad: catalogo/imagen (foto subida por el empleado) y catalogo/altas/[clave]
  // (estado de un alta propia, sólo lectura).
  test("las 31 rutas de Caja autorizan SÓLO con resolveCajaOperador y envuelven cada handler con conContextoCaja", () => {
    expect(CAJA_ROUTES.length).toBe(31)
    expect(CAJA_ROUTES).toContain("src/app/api/operativo/caja/[slug]/catalogo/imagen/route.ts")
    expect(CAJA_ROUTES).toContain("src/app/api/operativo/caja/[slug]/catalogo/altas/[clave]/route.ts")
    for (const r of CAJA_ROUTES) {
      const src = code(r)
      expect({ r, ok: src.includes("await resolveCajaOperador(req, ") && src.includes("if (!auth.ok) return cajaAuthFailure(auth)") }).toEqual({ r, ok: true })
      expect({ r, viejo: src.includes("resolveOperativoAreaForSlug") }).toEqual({ r, viejo: false })
      expect({ r, exportsSinEnvolver: /export async function (GET|POST|PUT|PATCH|DELETE)\(/.test(src) }).toEqual({ r, exportsSinEnvolver: false })
      for (const m of src.match(/^async function handle(GET|POST|PUT|PATCH|DELETE)\(/gm) ?? []) {
        const metodo = m.replace("async function handle", "").replace("(", "")
        expect({ r, metodo, envuelto: src.includes(`export const ${metodo} = conContextoCaja(handle${metodo})`) }).toEqual({ r, metodo, envuelto: true })
      }
      // Ninguna ruta lee la cookie del dueño ni la de terminal por su cuenta, ni el encabezado de contexto.
      expect({ r, directo: /SESSION_COOKIE_NAME|getUserFromToken|TERMINAL_SESSION_COOKIE_NAME|resolveTerminalSession|x-deligo-contexto/i.test(src) }).toEqual({ r, directo: false })
    }
  })

  test("el resolver: camino personal = resolveOperativoAreaForSlug sin cambios; terminal sólo con el encabezado, sin caer a la personal", () => {
    const src = read("src/lib/operativo-caja.ts")
    const fn = src.slice(src.indexOf("export async function resolveCajaOperador("), src.indexOf("export function exigirConfirmacionCaja("))
    expect(fn).toContain('if (req.headers.get(CAJA_CONTEXTO_HEADER)?.trim().toLowerCase() !== "terminal") {')
    expect(fn).toContain('const personal = await resolveOperativoAreaForSlug(req, slug, "caja")')
    // Después de elegir terminal no hay ninguna otra llamada al resolver personal ni a la cookie del dueño.
    const terminal = fn.slice(fn.indexOf("const ctx = await resolveTerminalSession(req)"))
    expect(terminal).not.toMatch(/resolveOperativoAreaForSlug|OPERATIONAL_SESSION_COOKIE_NAME|SESSION_COOKIE_NAME|getUserFromToken/)
    expect(terminal).toContain('hasTerminalArea(ctx, "caja")')
    expect(terminal).toContain("ctx.negocio.slug !== slug")
    expect(terminal).toContain("const identificacion = await identificacionVigente(ctx)")
    expect(terminal).toContain("req.headers.get(CAJA_IDENTIFICACION_HEADER)?.trim() !== identificacion.id")
    expect(terminal).toContain("fijarOrigenAuditoria(")
    expect(terminal).toContain('areaOperativaEfectiva: "caja"')
    expect(terminal).not.toMatch(/tipo:\s*"NEGOCIO"/)
  })

  test("sólo las rutas de Caja y las de identificación conocen el contexto de terminal de Caja", () => {
    const usan = ALL_SRC.filter((p) => /resolveCajaOperador\(|CAJA_CONTEXTO_HEADER|identificacionVigente\(/.test(read(p)))
    for (const p of usan) {
      expect({ p, permitido: p.startsWith("src/app/api/operativo/caja/") || p.startsWith("src/app/api/operaciones/caja/") || ["src/lib/operativo-caja.ts", "src/lib/caja-terminal-identificacion.ts"].includes(p) }).toEqual({ p, permitido: true })
    }
  })

  test("operaciones sensibles piden la confirmación con PIN del contexto correcto", () => {
    const sensibles: Record<string, string> = {
      "egresos": "egreso",
      "retiros-personales": "retiro_personal",
      "devoluciones/[id]/reintegro": "devolucion_cambio",
      "ventas/[id]/devoluciones": "devolucion_cambio",
      "ventas/[id]/cambios": "devolucion_cambio",
      "pedidos/[id]/anticipo-efectivo": "anticipo_efectivo",
      "recepciones/[id]/pagos": "pago_proveedor",
      "turno": "cierre_turno",
    }
    for (const [ruta, ctx] of Object.entries(sensibles)) {
      const src = read(`src/app/api/operativo/caja/[slug]/${ruta}/route.ts`)
      const post = src.slice(src.indexOf("async function handlePOST("))
      expect({ ruta, ok: post.includes(`exigirConfirmacionCaja(auth, "${ctx}")`) && post.includes("if (confirmacion) return confirmacion") }).toEqual({ ruta, ok: true })
    }
    // Ventas y cobros comunes nunca piden PIN.
    expect(read("src/app/api/operativo/caja/[slug]/ventas/route.ts")).not.toContain("exigirConfirmacionCaja")
  })

  test("la auditoría agrega el origen de terminal a TODO lo que se escribe durante ese request (y nada en el personal)", () => {
    const audit = read("src/lib/audit.ts")
    expect(audit).toContain("detalle: JSON.stringify(detalleConOrigen(params.detalle)),")
    expect(audit).toContain("return origen && !(\"origen\" in base) ? { ...base, origen } : base")
  })
})

describe("T7-F2 — rutas nuevas de la terminal y del PIN", () => {
  test("identificación y confirmación: sólo sesión de terminal con área caja; nunca la personal ni la del dueño", () => {
    expect(TERMINAL_CAJA_ROUTES.length).toBe(3)
    for (const r of TERMINAL_CAJA_ROUTES) {
      const src = read(r)
      for (const h of src.match(/export async function (GET|POST|DELETE)\([^]*?\n}\n/g) ?? []) expect({ r, ok: h.includes('await requireOperacionesArea(req, "caja")') }).toEqual({ r, ok: true })
      expect({ r, otras: /OPERATIONAL_SESSION_COOKIE_NAME|SESSION_COOKIE_NAME|getUserFromToken|getOperationalAccountFromRequest/.test(src) }).toEqual({ r, otras: false })
    }
  })

  test("PIN del titular: sesión personal + identidad reciente; el dueño sólo revoca", () => {
    const titular = read("src/app/api/operativo/pin-caja/route.ts")
    expect(titular).toContain("getOperationalAccountFromRequest(req)")
    expect(titular).toContain('code: "REVERIFICACION_REQUERIDA"')
    expect(titular).not.toMatch(/TERMINAL_SESSION_COOKIE_NAME|getUserFromToken/)
    const dueno = read("src/app/api/negocio/empleados/pin-caja/route.ts")
    expect(dueno).toContain("requireNegocioCajaGenerico(req)")
    expect(dueno).not.toMatch(/generarPinTitular|mostrarPinTitular|descifrarPinCaja/)
    expect(dueno.match(/export async function (\w+)/g)).toEqual(["export async function GET", "export async function DELETE"])
  })

  test("el PIN nunca se escribe en logs ni en almacenamiento del navegador", () => {
    for (const p of ["src/lib/caja-pin.ts", "src/lib/caja-pin-service.ts", "src/lib/caja-terminal-identificacion.ts", "src/app/api/operativo/pin-caja/route.ts", "src/app/api/operaciones/caja/identificacion/route.ts", "src/app/api/operaciones/caja/identificacion/confirmacion/route.ts"]) {
      const src = read(p)
      expect({ p, log: /console\.(log|info|warn|error)\([^)]*\bpin\b/i.test(src) }).toEqual({ p, log: false })
    }
    for (const p of ["src/components/operativo/pin-caja-cuenta.tsx", "src/components/operaciones/caja-terminal-provider.tsx", "src/lib/caja-terminal-fetch.ts", "src/components/business/pines-caja-dueno.tsx"]) {
      expect({ p, storage: /localStorage|sessionStorage\.setItem|document\.cookie/.test(code(p)) }).toEqual({ p, storage: false })
    }
    // Auditorías del PIN sin el PIN ni el hash.
    const svc = read("src/lib/caja-pin-service.ts")
    for (const d of svc.match(/detalle: \{[^}]*\}/g) ?? []) expect(d).not.toMatch(/\bpin\b|pinHash|pinCifrado/)
  })

  test("migración T7-F2: la 72.ª, aditiva (sólo tablas nuevas), sin PIN para nadie ni permisos", () => {
    const dirs = readdirSync(join(process.cwd(), "prisma/migrations")).filter((d) => /^\d+_/.test(d)).sort()
    expect(dirs.slice(dirs.indexOf("20261130120000_t7_f2_terminal_caja"))).toEqual(["20261130120000_t7_f2_terminal_caja", "20261201120000_t7_f4_stock_inicial", "20261203120000_t7_f18_bcd_cobertura_comercial", "20261203130000_t7_f18_p5_alta_en_enforce", "20261204190000_t7_f19_a_fundamentos_invitado", "20261205000000_t7_f19_a_limite_y_renovacion", "20261205150000_t7_f19_b_resolver_intentos", "20261210000000_t7_f19_c2_estado_revisado", "20261213000000_t7_f19_c3_a0_adjuntos_privados", "20261213120000_t7_f19_c3_a1_endurecimiento_borrado", "20261214200000_t7_f19_c3_c_chat_invitado", "20261216200000_t7_f19_c5_recuperacion_invitado", "20261220120000_t7_f19_c6_vinculacion_invitado", "20261229150000_t7_f19_c7_retencion_y_registro", "20261230120000_t7_f19_c7_apertura_y_bajas", "20261231120000_t7_f19_c7_integridad_registro", "20270101120000_t7_f19_c7_orden_del_bloqueo", "20270102120000_t7_f19_c7_sobres_y_reposicion", "20270103120000_t7_f19_c7_guarda_de_activacion", "20270104120000_t7_f19_c7_simulacion_y_denuncias"])
    expect(dirs[70]).toBe("20261127200000_t7_retiros_personales")
    const sql = read("prisma/migrations/20261130120000_t7_f2_terminal_caja/migration.sql").replace(/--.*$/gm, "")
    // Sin DROP, sin escribir datos (UPDATE / DELETE / INSERT como sentencias) y sin restricciones NOT VALID.
    expect(sql).not.toMatch(/\bDROP\b|^\s*UPDATE\b|^\s*DELETE\b|\bINSERT\b|NOT VALID/im)
    for (const alter of sql.match(/ALTER TABLE "(\w+)"/g) ?? []) expect(['ALTER TABLE "pines_caja_empleado"', 'ALTER TABLE "identificaciones_caja_terminal"']).toContain(alter)
    expect(sql).toContain('CREATE UNIQUE INDEX "pines_caja_empleado_vigente_key" ON "pines_caja_empleado"("empleadoId") WHERE "revocadoEn" IS NULL;')
    expect(sql).toContain('CREATE UNIQUE INDEX "identificaciones_caja_terminal_activa_sesion_key" ON "identificaciones_caja_terminal"("sesionTerminalId") WHERE "finalizadaEn" IS NULL;')
  })
})

describe("T7-F2 — interfaz", () => {
  test("la terminal reutiliza VenderView con el lector USB y sólo usa rutas de Caja / de terminal", () => {
    const page = read("src/app/operaciones/caja/page.tsx")
    expect(page).toContain("<VenderView negocioId={negocio.id} source={source} />")
    expect(page).toContain("lectorUsbGlobal: true")
    expect(page).not.toMatch(/\/api\/negocio\//)
    const provider = read("src/components/operaciones/caja-terminal-provider.tsx")
    expect(provider).toContain("<QueryProvider key={valor.responsable.identificacionId}>{children}</QueryProvider>")
    expect(provider).not.toMatch(/\/api\/negocio\/|\/api\/operativo\/(login|me|auth)/)
    // La Caja personal del celular no activa el lector global ni el transporte de terminal.
    const personal = read("src/app/operaciones/mi-panel/[slug]/caja/page.tsx")
    expect(personal).not.toMatch(/lectorUsbGlobal|instalarFetchCajaTerminal|x-deligo-contexto/i)
  })

  test("el lector USB nunca actúa en campos editables ni con un diálogo abierto", () => {
    const tab = read("src/components/business/caja-tab.tsx")
    expect(tab).toContain("if (esElementoEditable(document.activeElement) || document.querySelector('[role=\"dialog\"]')) {")
    expect(tab).toContain("const lectorUsbGlobal = Boolean(source.lectorUsbGlobal && !seleccion)")
  })
})

describe("T7-F2 — correcciones de la revisión independiente", () => {
  test("intentos de PIN: una sola autoridad atómica (reserva) antes de verificar; sin lectura previa separada", () => {
    const pin = code("src/lib/caja-pin.ts")
    expect(pin).toContain('WHERE "login_throttle"."reset_at" <= (NOW() AT TIME ZONE \'UTC\') OR "login_throttle"."count" < ${limite}')
    expect(pin).toContain("await reservarEn(tx, claves[0], PIN_FALLOS_EMPLEADO)")
    expect(pin).toContain("await reservarEn(tx, claves[1], PIN_FALLOS_TERMINAL)")
    expect(pin).not.toMatch(/intentosPinPermitidos|registrarFalloPin|limpiarFallosPinEmpleado/)
    const ident = code("src/lib/caja-terminal-identificacion.ts")
    const fn = ident.slice(ident.indexOf("async function verificarPin("), ident.indexOf("export type ResultadoIdentificacion"))
    expect(fn.indexOf("reservarIntentoPin(")).toBeGreaterThan(-1)
    expect(fn.indexOf("reservarIntentoPin(")).toBeLessThan(fn.indexOf("pinCoincide("))
    expect(fn).toContain("if (!cifradoPinDisponible()) return PIN_NO_DISPONIBLE")
  })

  test("verificador con secreto de servidor derivado por HKDF, separado del cifrado", () => {
    const pin = code("src/lib/caja-pin.ts")
    expect(pin).toContain("const key = derivar(PROPOSITO_VERIFICADOR)")
    expect(pin).toContain("const key = derivar(PROPOSITO_CIFRADO)")
    expect(pin).toContain('return hashPassword(p)')
    expect(pin).not.toMatch(/hashPassword\(pin\)|evaluatePasswordHash\(pin,/)
  })

  test("transporte: identidad por VALOR, bloqueo sin identificación y transporte cerrado al salir; el proveedor recarga ante cualquier cambio", () => {
    const t = code("src/lib/caja-terminal-fetch.ts")
    expect(t).toContain("identificacionId: string | null")
    expect(t).toContain("const identificacionId = adaptador.identificacionId // FIJA: nunca se vuelve a leer")
    expect(t).toContain('if (!identificacionId) return bloqueada("identificacion_requerida")')
    expect(t).toContain('return bloqueada("terminal_cerrada")')
    const p = code("src/components/operaciones/caja-terminal-provider.tsx")
    expect(p).not.toMatch(/identificacionId:\s*\(\)\s*=>/)
    expect(p).toContain("identificacionId: identidadPagina")
    expect(p).toContain("return () => transporte.cerrar()")
    expect(p).toContain("onIdentificado={recargar}")
    expect(p).toContain("} else if (identidadRef.current !== actual) {")
  })
})
