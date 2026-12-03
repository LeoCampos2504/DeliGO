// T7-F18-A — regresión de la observación visual de la certificación de 31686b6e:
// el selector de método de entrega mostraba «Gratis» durante el error de red y
// en el negocio solo delivery fuera de zona (deliveryFee vale 0 sin cotización
// válida). Sólo una cotización VÁLIDA de $0 es «Gratis».
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { etiquetaPrecioDelivery } from "@/lib/delivery-quote-label"
import type { EstadoCotizacionDelivery } from "@/lib/delivery-quote-client"
import { formatPrice } from "@/lib/utils"

const clave = "paola-vinal|-34.6|-58.4"
const valida = (precioDelivery: number): EstadoCotizacionDelivery => ({ estado: "valida", clave, precioDelivery, zonaNombre: null, mode: "simple" })
const fmt = (n: number) => `$${n}`

describe("etiquetaPrecioDelivery — texto del costo según el estado de la cotización", () => {
  test("consultando → «Calculando…»", () => {
    expect(etiquetaPrecioDelivery({ estado: "consultando", clave }, fmt)).toBe("Calculando…")
  })

  test("error → «A confirmar»", () => {
    expect(etiquetaPrecioDelivery({ estado: "error", clave }, fmt)).toBe("A confirmar")
  })

  test("fuera de zona y delivery no disponible → «No disponible»", () => {
    expect(etiquetaPrecioDelivery({ estado: "fuera_de_zona", clave }, fmt)).toBe("No disponible")
    expect(etiquetaPrecioDelivery({ estado: "no_disponible", clave }, fmt)).toBe("No disponible")
  })

  test("cotización válida de $0 → «Gratis»; mayor a $0 → importe formateado", () => {
    expect(etiquetaPrecioDelivery(valida(0), fmt)).toBe("Gratis")
    expect(etiquetaPrecioDelivery(valida(100), fmt)).toBe("$100")
    expect(etiquetaPrecioDelivery(valida(300), formatPrice)).toBe(formatPrice(300))
  })

  test("sin cotización (sin dirección) → «A confirmar»", () => {
    expect(etiquetaPrecioDelivery({ estado: "inactiva" }, fmt)).toBe("A confirmar")
  })

  test("una cotización desconocida, fallida o inexistente NUNCA se muestra como gratuita", () => {
    const noValidas: EstadoCotizacionDelivery[] = [
      { estado: "inactiva" },
      { estado: "consultando", clave },
      { estado: "error", clave },
      { estado: "fuera_de_zona", clave },
      { estado: "no_disponible", clave },
      { estado: "desconocido", clave } as unknown as EstadoCotizacionDelivery,
    ]
    for (const estado of noValidas) expect(etiquetaPrecioDelivery(estado, fmt)).not.toBe("Gratis")
  })
})

describe("el carrito usa la etiqueta en el selector y en el resumen", () => {
  const fuente = readFileSync(join(import.meta.dir, "..", "components", "cart", "cart-panel.tsx"), "utf8")

  test("la etiqueta sale de la cotización vigente", () => {
    expect(fuente).toContain('import { etiquetaPrecioDelivery } from "@/lib/delivery-quote-label"')
    expect(fuente).toContain("const etiquetaDelivery = etiquetaPrecioDelivery(cotizacion, formatPrice)")
    expect(fuente).toContain("etiquetaDelivery={etiquetaDelivery}")
    expect(fuente).toContain("<span>{etiquetaDelivery}</span>")
  })

  test("ningún texto decide «Gratis» a partir de deliveryFee (vale 0 sin cotización válida)", () => {
    expect(fuente).not.toMatch(/deliveryFee\s*>\s*0\s*\?/)
  })

  test("sin delivery disponible no se muestra el tiempo estimado junto a «No disponible»", () => {
    expect(fuente).toContain("{!deliveryUnavailable && <> · ~{negocio.tiempoEntrega} min</>}")
  })
})
