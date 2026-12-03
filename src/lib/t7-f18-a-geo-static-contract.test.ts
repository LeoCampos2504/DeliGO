// T7-F18-A — contrato estático de la base geográfica compartida.
// Impide que reaparezcan copias de la geometría o reglas de delivery propias,
// que la validación de configuración quede después de una escritura y que
// las pruebas geográficas salgan del CI obligatorio.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const RAIZ = join(import.meta.dir, "..", "..")
const leer = (ruta: string) => readFileSync(join(RAIZ, ruta), "utf8")

function archivosFuente(dir: string): string[] {
  const salida: string[] = []
  for (const nombre of readdirSync(join(RAIZ, dir))) {
    const rel = `${dir}/${nombre}`
    if (statSync(join(RAIZ, rel)).isDirectory()) salida.push(...archivosFuente(rel))
    else if (/\.(ts|tsx)$/.test(nombre) && !/\.test\.(ts|tsx)$/.test(nombre)) salida.push(rel)
  }
  return salida
}

describe("T7-F18-A — una sola geometría", () => {
  test("pointInPolygon sólo se implementa en src/lib/geo.ts", () => {
    const conImplementacion = archivosFuente("src").filter((f) => /function\s+pointInPolygon\s*\(/.test(leer(f)))
    expect(conImplementacion).toEqual(["src/lib/geo.ts"])
  })

  test("haversine sólo se implementa en src/lib/geo.ts (mesa-geofence la re-exporta; el seguimiento del repartidor delega)", () => {
    // La trigonometría (radio terrestre) sólo puede vivir en geo.ts; los demás
    // módulos re-exportan o delegan.
    const conImplementacion = archivosFuente("src").filter((f) => /6371000|6371e3|6378137/.test(leer(f)))
    expect(conImplementacion).toEqual(["src/lib/geo.ts"])
    expect(leer("src/lib/mesa-geofence.ts")).toContain('import { haversineDistanceMeters } from "@/lib/geo"')
    expect(leer("src/lib/tracking-movement.ts")).toContain('import { haversineDistanceMeters as haversineCompartida } from "@/lib/geo"')
  })
})

describe("T7-F18-A — una sola autoridad comercial de delivery (F-T7-19)", () => {
  test("POST /api/pedidos y la vista previa del checkout usan resolveDeliveryQuote", () => {
    for (const ruta of ["src/app/api/pedidos/route.ts", "src/app/api/negocio/delivery-zonas/route.ts"]) {
      const fuente = leer(ruta)
      expect(fuente).toContain('import { resolveDeliveryQuote } from "@/lib/delivery-coverage"')
      expect(fuente).toMatch(/resolveDeliveryQuote\(negocio, /)
      expect(fuente).not.toMatch(/zonaDeliveryActiva\s*&&\s*negocio\.deliveryMode/)
      expect(fuente).not.toContain("zonasDelivery || \"[]\"")
    }
  })

  test("resolveDeliveryCoverage (home/discovery) deriva de resolveDeliveryQuote", () => {
    const fuente = leer("src/lib/delivery-coverage.ts")
    const cuerpo = fuente.slice(fuente.indexOf("export function resolveDeliveryCoverage"))
    expect(cuerpo).toContain("resolveDeliveryQuote(negocio, lat, lng)")
  })
})

describe("T7-F18-A — validación de configuración antes de escribir (F-T7-20)", () => {
  const fuente = leer("src/app/api/negocio/config/route.ts")
  const cuerpo = (desde: string, hasta?: string) => fuente.slice(fuente.indexOf(desde), hasta ? fuente.indexOf(hasta) : undefined)

  test("PUT valida antes de cualquier escritura", () => {
    const put = cuerpo("export async function PUT", "export async function PATCH")
    const validacion = put.indexOf("validarCamposDeliveryDelBody(negocioId, body)")
    expect(validacion).toBeGreaterThan(0)
    expect(validacion).toBeLessThan(put.indexOf("db.negocio.update"))
  })

  test("PATCH valida antes de la calibración, la desactivación de Salón y cualquier escritura", () => {
    const patch = cuerpo("export async function PATCH")
    const validacion = patch.indexOf("validarCamposDeliveryDelBody(negocioId, body)")
    expect(validacion).toBeGreaterThan(0)
    for (const escritura of ["body.calibrarUbicacion === true", "desactivarSalonSiPermitido(negocioId)", "db.repartidorNegocio.deleteMany", "db.negocio.update"]) {
      expect(patch.indexOf(escritura)).toBeGreaterThan(validacion)
    }
  })
})

describe("T7-F18-A (F-T7-25) — cotización pública y consumidores", () => {
  test("el proxy exceptúa SÓLO el GET exacto de la cotización (sin prefijos ni otros métodos)", () => {
    const proxy = leer("src/proxy.ts")
    const bloque = proxy.slice(proxy.indexOf("const PUBLIC_EXACT_API_ROUTES"), proxy.indexOf("function isPublicExactApiRoute"))
    expect(bloque.match(/\{ pathname: "/g)?.length).toBe(1) // una sola entrada literal
    expect(bloque).toContain('{ pathname: "/api/negocio/delivery-zonas", method: "GET" }')
    const prefijosPublicos = proxy.slice(proxy.indexOf("const PUBLIC_API_PREFIXES"), proxy.indexOf("/** Role-specific protected route prefixes"))
    expect(prefijosPublicos).not.toContain("/api/negocio/")
    expect(proxy).toMatch(/ruta\.pathname === pathname && ruta\.method === method/)
  })

  test("carrito y página del negocio consultan con useDeliveryQuote (nunca fetch directo sin res.ok)", () => {
    for (const ruta of ["src/components/cart/cart-panel.tsx", "src/app/n/[slug]/page.tsx"]) {
      const fuente = leer(ruta)
      expect(fuente).toContain('from "@/hooks/use-delivery-quote"')
      expect(fuente).toMatch(/useDeliveryQuote\(/)
      expect(fuente).not.toContain("fetch(`/api/negocio/delivery-zonas")
    }
  })

  test("el carrito no confirma delivery sin cotización válida de la dirección vigente ni usa el precio plano como confirmado", () => {
    const fuente = leer("src/components/cart/cart-panel.tsx")
    const checkout = fuente.slice(fuente.indexOf("const handleCheckout = async"))
    const guarda = checkout.indexOf("if (requiereCotizacionDelivery && !cotizacionDeliveryValida)")
    expect(guarda).toBeGreaterThan(0)
    expect(guarda).toBeLessThan(checkout.indexOf('fetch("/api/pedidos"'))
    expect(fuente).toContain("puedeConfirmarDelivery(cotizacion, destinoDelivery)")
    expect(fuente).not.toContain("storePrecioDelivery")
  })
})

describe("T7-F18-A — pruebas geográficas en el CI obligatorio (F-T7-21)", () => {
  const workflow = leer(".github/workflows/f10-b2-2-e-testing.yml")
  const requeridas = [
    "src/lib/geo.test.ts",
    "src/lib/mesa-geofence.test.ts",
    "src/lib/delivery-coverage.test.ts",
    "src/lib/delivery-quote-coherence.test.ts",
    "src/lib/delivery-config-validation.test.ts",
    "src/lib/delivery-precios-batch.test.ts",
    "src/lib/business-discovery-visibility.test.ts",
    "src/hooks/use-solo-delivery-coverage.test.ts",
    "src/lib/tracking-movement.test.ts",
    "src/lib/delivery-navigation.test.ts",
    "src/lib/delivery-navigation-static-contract.test.ts",
    "src/hooks/use-repartidor-tracking.test.ts",
    "src/lib/negocio-canales-pedido.test.ts",
    "src/lib/t7-f18-a-geo-static-contract.test.ts",
    "src/app/api/negocio/delivery-zonas/route.test.ts",
    "src/app/api/negocio/config/route.delivery-validation.test.ts",
    "src/app/api/public/mesa-geofence/route.slug.test.ts",
    "src/lib/discovery-solo-delivery-coverage.integration.test.ts",
    "src/lib/dark-kitchen-solo-delivery.integration.test.ts",
    "src/app/api/pedidos/route.test.ts",
    // F-T7-25: autoridad efectiva del proxy y manejo de errores de la cotización.
    "src/proxy.test.ts",
    "src/lib/delivery-quote-client.test.ts",
    // Observación visual de la certificación de 31686b6e: texto del costo por estado.
    "src/lib/delivery-quote-label.test.ts",
  ]
  for (const prueba of requeridas) {
    test(prueba, () => {
      expect(workflow).toContain(prueba)
    })
  }
})
