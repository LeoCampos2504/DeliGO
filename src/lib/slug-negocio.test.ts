// T7-F5 (F-T7-17) — el slug generado al registrar un negocio siempre es aceptado por las rutas públicas de
// mesa (mismo límite compartido), con nombres largos, colisiones y nombres sin caracteres utilizables. Puro,
// más un contrato estático del cableado en el registro (único generador de slugs de la aplicación).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"
import {
  SLUG_BASE_FALLBACK,
  SLUG_BASE_MAX_LENGTH,
  SLUG_SUFIJO_COLISION_MAX_LENGTH,
  slugBaseNegocio,
  slugNegocioConSufijo,
} from "./slug-negocio"
import { SLUG_PUBLICO_MAX_LENGTH, parseSlugPublico } from "./slug-publico"
import { generateSlug } from "./utils"

const sufijoReal = () => Date.now().toString(36)
const aceptado = (slug: string) => parseSlugPublico(slug) === slug

describe("T7-F5 F-T7-17 — longitud compartida", () => {
  test("la base reserva lugar para «-» + sufijo dentro del máximo público", () => {
    expect(SLUG_PUBLICO_MAX_LENGTH).toBe(160)
    expect(SLUG_BASE_MAX_LENGTH + 1 + SLUG_SUFIJO_COLISION_MAX_LENGTH).toBe(SLUG_PUBLICO_MAX_LENGTH)
    expect(sufijoReal().length).toBeLessThanOrEqual(SLUG_SUFIJO_COLISION_MAX_LENGTH)
  })

  test("nombres normales: idéntico a generateSlug (los slugs de siempre no cambian)", () => {
    for (const nombre of ["Burger King", "Paola Viñal", "Café La Esquiná 24", "Pizza   Tradizionale!!", "--Moda Urbana--"]) {
      expect(slugBaseNegocio(nombre)).toBe(generateSlug(nombre))
    }
  })
})

describe("T7-F5 F-T7-17 — nombres largos", () => {
  test("nombre de 300 caracteres: base ≤ 148, sin «-» final, aceptada por el validador público", () => {
    const nombre = "Parrilla y Restaurante de los Hermanos García ".repeat(7) // 322 caracteres
    const base = slugBaseNegocio(nombre)
    expect(base.length).toBeLessThanOrEqual(SLUG_BASE_MAX_LENGTH)
    expect(base.endsWith("-")).toBe(false)
    expect(base.startsWith(generateSlug(nombre).slice(0, 40))).toBe(true)
    expect(aceptado(base)).toBe(true)
  })

  test("el recorte nunca deja un «-» colgando aunque el corte caiga en un separador", () => {
    for (let n = 140; n <= 160; n++) {
      const nombre = `${"a".repeat(n)} b c d e f g h`
      const base = slugBaseNegocio(nombre)
      expect(base.endsWith("-")).toBe(false)
      expect(base.length).toBeLessThanOrEqual(SLUG_BASE_MAX_LENGTH)
    }
  })

  test("nombre largo con acentos y símbolos: sigue en el alfabeto público", () => {
    const base = slugBaseNegocio(`${"Ñandú & Compañía — Almacén Güemes ".repeat(10)}`)
    expect(aceptado(base)).toBe(true)
  })
})

describe("T7-F5 F-T7-17 — colisiones", () => {
  test("base máxima + sufijo real: ≤ 160 y aceptada", () => {
    const base = slugBaseNegocio("x".repeat(500))
    expect(base.length).toBe(SLUG_BASE_MAX_LENGTH)
    const slug = slugNegocioConSufijo(base, sufijoReal())
    expect(slug.length).toBeLessThanOrEqual(SLUG_PUBLICO_MAX_LENGTH)
    expect(aceptado(slug)).toBe(true)
  })

  test("sufijo más largo que el reservado: se acota y el slug nunca supera 160", () => {
    const slug = slugNegocioConSufijo("y".repeat(SLUG_BASE_MAX_LENGTH), "z".repeat(40))
    expect(slug.length).toBe(SLUG_PUBLICO_MAX_LENGTH)
    expect(aceptado(slug)).toBe(true)
  })

  test("dos nombres largos que comparten los primeros 148 caracteres colisionan en la base y se distinguen por el sufijo", () => {
    const prefijo = "Restaurante ".repeat(20)
    const a = slugBaseNegocio(`${prefijo} Sucursal Norte`)
    const b = slugBaseNegocio(`${prefijo} Sucursal Sur`)
    expect(a).toBe(b) // el registro detecta la colisión (findUnique por slug) …
    const conSufijo = slugNegocioConSufijo(b, sufijoReal())
    expect(conSufijo).not.toBe(a) // … y el segundo recibe un slug distinto
    expect(aceptado(conSufijo)).toBe(true)
  })
})

describe("T7-F5 F-T7-17 — nombres sin caracteres utilizables", () => {
  test("sólo símbolos o espacios: base «negocio» (nunca slug vacío), con sufijo ante colisión", () => {
    for (const nombre of ["¡¡¡!!!", "   ", "— — —", "🍕🍔"]) {
      expect(slugBaseNegocio(nombre)).toBe(SLUG_BASE_FALLBACK)
    }
    expect(aceptado(slugNegocioConSufijo(SLUG_BASE_FALLBACK, sufijoReal()))).toBe(true)
  })
})

describe("T7-F5 F-T7-17 — el registro (único generador de slugs) usa la regla compartida", () => {
  const src = readFileSync(join(process.cwd(), "src/app/api/auth/register/route.ts"), "utf8")

  test("base y sufijo vienen de slug-negocio; el nombre comercial se guarda completo", () => {
    expect(src).toContain('import { slugBaseNegocio, slugNegocioConSufijo } from "@/lib/slug-negocio"')
    expect(src).toContain("let slug = slugBaseNegocio(nombre_local)")
    expect(src).toContain("slug = slugNegocioConSufijo(slug, Date.now().toString(36))")
    expect(src).not.toContain("generateSlug(")
    expect(src).toContain("nombre: nombre_local.trim(),")
  })

  test("se conserva la comprobación de unicidad antes de crear", () => {
    expect(src).toMatch(/const existingSlug = await db\.negocio\.findUnique\(\{ where: \{ slug \} \}\)\s*if \(existingSlug\) \{/)
  })
})
