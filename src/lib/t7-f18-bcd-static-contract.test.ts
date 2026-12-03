/// <reference types="bun-types" />

// ============================================
// T7-F18-B/C/D — contrato estático de la cobertura comercial
// ============================================
// Prueba de texto sobre el código fuente real: fija las invariantes que no se
// pueden ejercitar fácilmente en ejecución (orden de la compuerta en la
// transacción, ausencia de controles para la política fija, privacidad de
// respuestas y logs, migración aditiva, separación exploración/entrega,
// inclusión en el CI obligatorio).
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "fs"
import { join } from "path"

const leer = (...partes: string[]) => readFileSync(join(process.cwd(), ...partes), "utf-8").replace(/\r\n/g, "\n")
const plano = (s: string) => s.replace(/\s+/g, " ")

const PEDIDOS = leer("src", "app", "api", "pedidos", "route.ts")
const SERVICIO = leer("src", "lib", "cobertura-servicio.ts")
const GATE = leer("src", "lib", "cobertura-pedido.ts")
const SCHEMA = leer("prisma", "schema.prisma")
const WORKFLOW = leer(".github", "workflows", "f10-b2-2-e-testing.yml")
const dirMigracion = readdirSync(join(process.cwd(), "prisma", "migrations")).find((d) => d.endsWith("_t7_f18_bcd_cobertura_comercial"))
const MIGRACION = dirMigracion ? leer("prisma", "migrations", dirMigracion, "migration.sql") : ""

describe("compuerta transaccional de pedidos (§2.2)", () => {
  test("se evalúa sólo en la rama de creación: después del replay y antes del stock", () => {
    const replay = PEDIDOS.indexOf('return { status: "idempotent" as const')
    const gate = PEDIDOS.indexOf("evaluarCoberturaEnTransaccion(tx")
    const stock = PEDIDOS.indexOf("reservarStockPedido(tx")
    expect(replay).toBeGreaterThan(0)
    expect(gate).toBeGreaterThan(replay)
    expect(stock).toBeGreaterThan(gate)
  })

  test("sólo retiro y domicilio; mesa nunca pasa por la cobertura comercial", () => {
    expect(PEDIDOS).toContain('const pedidoComercial = pedidoInput.metodoEntrega === "retiro" || pedidoInput.metodoEntrega === "domicilio"')
    expect(PEDIDOS).toContain('if (lecturaGps && (pedidoInput.metodoEntrega === "retiro" || pedidoInput.metodoEntrega === "domicilio")) {')
  })

  test("lectura coherente: FOR SHARE para pedidos, FOR UPDATE para escritores; sin rechazo temprano", () => {
    expect((SERVICIO.match(/FOR SHARE/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect((SERVICIO.match(/FOR UPDATE/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(GATE).toContain("resolveDeliveryQuoteConOrigen(negocio")
    expect(GATE).toContain("throw new CoberturaConfiguracionCambioError()")
    // El único lugar que lanza el rechazo comercial es la compuerta en la transacción.
    expect(PEDIDOS).not.toContain("new CoberturaRechazadaError(")
  })

  test("la cotización histórica F18-A se conserva intacta en la ruta", () => {
    expect(PEDIDOS).toContain("resolveDeliveryQuote(negocio, pedidoInput.lat, pedidoInput.lng)")
  })

  test("la lectura GPS nunca entra en la huella de idempotencia ni en logs", () => {
    const log = GATE.slice(GATE.indexOf("export function logCoberturaPedido"), GATE.indexOf("export async function registrarIntentoCobertura"))
    expect(log).not.toMatch(/\blat\b|\blng\b|direccion|idempotency/i)
    expect(PEDIDOS).not.toMatch(/fingerprint[^\n]*ubicacionActual/)
  })
})

describe("política fija sin controles (§2.1)", () => {
  test("los parámetros no son columnas ni se aceptan en SuperAdmin", () => {
    expect(SCHEMA).not.toMatch(/cobertura(Radio|DistanciaMax|Vertices|Precision)/)
    const superadmin = leer("src", "app", "api", "superadmin", "cobertura", "route.ts")
    expect(superadmin).toContain('new Set(["desde", "hasta", "motivo", "confirmaPrecondiciones"])')
    const cfg = leer("src", "lib", "cobertura-comercial.ts")
    expect(cfg).toContain("export const COBERTURA_RADIO_METROS = 10000")
    expect(cfg).toContain("export const COBERTURA_DISTANCIA_MAX_METROS = 20000")
    expect(cfg).toContain("export const COBERTURA_VERTICES_AUTOMATICOS = 32")
    expect(cfg).toContain("export const COBERTURA_PRECISION_MAX_METROS = 200")
  })
})

describe("migración aditiva (§5)", () => {
  test("atómica, OFF por defecto, sin UPDATE/DELETE/DROP/INSERT", () => {
    expect(MIGRACION).toContain("BEGIN;")
    expect(MIGRACION).toContain("COMMIT;")
    expect(MIGRACION).toContain(`"coberturaModo" TEXT NOT NULL DEFAULT 'OFF'`)
    // Las acciones referenciales de la FK (ON DELETE/UPDATE CASCADE) no son sentencias.
    const sinComentarios = MIGRACION.split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .replace(/ON (DELETE|UPDATE) CASCADE/g, "")
    expect(sinComentarios).not.toMatch(/\b(UPDATE|DELETE|DROP|INSERT|TRUNCATE)\b/)
  })
})

describe("privacidad de respuestas públicas", () => {
  test("la ficha pública expone sólo booleanos de cobertura", () => {
    const ficha = leer("src", "app", "api", "negocios", "[slug]", "route.ts")
    expect(ficha).toContain("      cobertura,\n")
    expect(ficha).not.toContain("coberturaPoligono")
    const lib = leer("src", "lib", "cobertura-comercial.ts")
    const estado = lib.slice(lib.indexOf("export interface EstadoPublicoCobertura"), lib.indexOf("export function estadoPublicoCobertura"))
    expect(estado).not.toMatch(/Date|poligono|lat|lng/)
  })

  test("el lote de exploración no registra coordenadas ni devuelve polígonos", () => {
    const lote = leer("src", "app", "api", "negocios", "cobertura", "route.ts")
    expect(lote).not.toMatch(/console\.(log|info)/)
    expect(lote).toContain("coberturaJson(")
  })

  test("favoritos y promociones quitan los campos server-only antes de responder", () => {
    const fav = leer("src", "app", "api", "cliente", "favoritos", "route.ts")
    expect(fav).toContain("const { lat, lng, ubicacionCalibradaEn, createdAt, coberturaAltaEnEnforce, ...negocio } = f.negocio")
    const promos = plano(leer("src", "app", "api", "cliente", "promociones", "route.ts"))
    expect(promos).toContain("negocio: { id: p.negocio.id, nombre: p.negocio.nombre, slug: p.negocio.slug,")
  })
})

describe("P5 — contratos de alta y canales internos", () => {
  test("migración 75 aditiva e inmutable, sin reconstruir cohortes", () => {
    const sql = leer("prisma", "migrations", "20261203130000_t7_f18_p5_alta_en_enforce", "migration.sql")
    expect(sql.trim().startsWith("BEGIN;")).toBe(true)
    expect(sql.trim().endsWith("COMMIT;")).toBe(true)
    expect(sql).toContain('ADD COLUMN "coberturaAltaEnEnforce" BOOLEAN NOT NULL DEFAULT false;')
    expect(sql).toContain('AFTER UPDATE ON "negocios"')
    expect(sql).toContain('WHEN (OLD."coberturaAltaEnEnforce" IS DISTINCT FROM NEW."coberturaAltaEnEnforce")')
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE|DROP|INSERT|TRUNCATE)\b/im)
  })

  test("el alta toma la autoridad bajo bloqueo dentro de la transacción legal", () => {
    const registro = leer("src", "app", "api", "auth", "register", "route.ts")
    const alta = registro.slice(registro.indexOf("const negocio = await db.$transaction"), registro.indexOf("// Send verification email (non-blocking)", registro.indexOf("const negocio = await db.$transaction")))
    expect(alta.indexOf("leerConfigCoberturaConBloqueo(tx, { requerida: true })")).toBeGreaterThan(0)
    expect(alta.indexOf("leerConfigCoberturaConBloqueo")).toBeLessThan(alta.indexOf("tx.negocio.create"))
    expect(alta.indexOf("tx.negocio.create")).toBeLessThan(alta.indexOf("tx.legalAcceptance.create"))
    expect(alta).toContain('coberturaAltaEnEnforce: modo === "ENFORCE"')
    expect(SERVICIO).toMatch(/FROM "config_plataforma"\s+WHERE "clave" = .*\s+FOR SHARE/)
  })

  test("Caja, Terminal y Mozo conservan las autoridades operativas separadas", () => {
    for (const ruta of [
      ["operativo", "caja", "[slug]", "ventas", "route.ts"],
      ["operativo", "mozo", "panel", "[slug]", "pedidos", "route.ts"],
    ]) {
      const rutaInterna = leer("src", "app", "api", ...ruta)
      expect(rutaInterna).not.toMatch(/coberturaAltaEnEnforce|evaluarCoberturaEnTransaccion|autorizarPedido\(/)
    }
    expect(leer("src", "app", "api", "operativo", "caja", "[slug]", "ventas", "route.ts")).toContain("conContextoCaja")
  })
})

describe("geolocalización del cliente (§2.3)", () => {
  test("capturadaEn sale de position.timestamp, nunca de la hora de envío", () => {
    expect(leer("src", "lib", "client-geolocation.ts")).toContain("timestamp: position.timestamp,")
    const cliente = leer("src", "lib", "cobertura-cliente.ts")
    expect(cliente).toContain("capturadaEn: lectura.timestamp,")
    expect(cliente).not.toMatch(/capturadaEn:\s*(enviadaEn|Date\.now)/)
  })

  test("el carrito sólo espera al GPS fuera de OFF y nunca en mesa", () => {
    const cart = leer("src", "components", "cart", "cart-panel.tsx")
    expect(plano(cart)).toContain("if (!isMesaOrder && requiereLecturaGpsCobertura({ metodoEntrega, cobertura: negocio.cobertura, gpsRequeridoPorServidor: intentoRequiereGpsRef.current === idempotencyKey, })) {")
    expect(cart).toContain("intentoRequiereGpsRef.current = idempotencyKey")
  })
})

describe("exploración separada de la entrega (§2.4)", () => {
  test("el store de exploración y el selector nunca tocan la dirección de entrega", () => {
    const store = leer("src", "store", "exploracion-store.ts")
    expect(store).toContain('name: "deligo-exploracion-v1"')
    const selector = leer("src", "components", "location", "exploration-location-selector.tsx")
    expect(selector).not.toMatch(/setDeliveryAddress|addSavedAddress|useCartStore/)
    expect(selector).toContain("LOCALIDADES_DATASET_URL")
    expect(leer("src", "components", "cart", "cart-panel.tsx")).not.toMatch(/exploracion-store|useExploracionStore/)
  })

  test("sin consultas externas en tiempo de ejecución para localidades", () => {
    const busqueda = leer("src", "lib", "localidades-busqueda.ts")
    expect(busqueda).toContain('export const LOCALIDADES_DATASET_URL = "/data/localidades-ar.json"')
    expect(busqueda).not.toMatch(/https?:\/\//)
  })
})

describe("mantenimiento y protecciones", () => {
  test("la purga de 180 días también corre al invocar el cleanup y queda aislada", () => {
    const cleanup = plano(leer("src", "app", "api", "chat", "cleanup", "route.ts"))
    expect(cleanup).toContain("try { coberturaEvaluacionesPurgadas = await purgarEvaluacionesVencidas(db) } catch (error) {")
  })

  test("la ruta del dueño tiene protección de Origin", () => {
    expect(leer("src", "proxy.ts")).toContain('"/api/negocio/cobertura",')
  })

  test("las pruebas nuevas forman parte del CI obligatorio", () => {
    for (const archivo of [
      "src/lib/cobertura-comercial.test.ts",
      "src/lib/cobertura-exploracion.test.ts",
      "src/lib/localidades-busqueda.test.ts",
      "src/lib/t7-f18-bcd-static-contract.test.ts",
      "src/lib/t7-f18-bcd-cobertura.integration.test.ts",
      "src/components/location/exploration-location-selector.test.tsx",
      "scripts/qa/t7-f18-bcd-fechas-testing.test.ts",
    ]) {
      expect(WORKFLOW).toContain(archivo)
    }
  })
})
