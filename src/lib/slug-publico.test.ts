// T7-F5 (F-T7-15) — validador compartido del slug público (mesa-cuenta y mesa-geofence). Puro.
import { describe, expect, test } from "bun:test"
import { SLUG_PUBLICO_MAX_LENGTH, parseSlugPublico } from "./slug-publico"
import { generateSlug } from "./utils"

describe("T7-F5 F-T7-15 — parseSlugPublico: formatos legítimos", () => {
  test("1. slug normal generado por el registro", () => {
    expect(parseSlugPublico("burgerking")).toBe("burgerking")
    expect(parseSlugPublico("paola-vinal")).toBe("paola-vinal")
    expect(parseSlugPublico(generateSlug("Café La Esquiná 24"))).toBe("cafe-la-esquina-24")
    // sufijo de colisión del registro: `${slug}-${Date.now().toString(36)}`
    expect(parseSlugPublico(`la-esquina-${(1_790_000_000_000).toString(36)}`)).toBe(`la-esquina-${(1_790_000_000_000).toString(36)}`)
  })

  test("2. slug legítimo con guiones bajos (negocios existentes en TESTING)", () => {
    expect(parseSlugPublico("test_t44_r1d_negocio_b_4135ea7a")).toBe("test_t44_r1d_negocio_b_4135ea7a")
    expect(parseSlugPublico("test_t24_physical_negocio_9e1bb8b9")).toBe("test_t24_physical_negocio_9e1bb8b9")
  })

  test("3. slug legítimo de más de 80 caracteres, dentro del límite (89 observado en TESTING, 160 exacto)", () => {
    const largo89 = `negocio-${"a".repeat(81)}`
    expect(largo89.length).toBe(89)
    expect(parseSlugPublico(largo89)).toBe(largo89)
    expect(parseSlugPublico("b".repeat(SLUG_PUBLICO_MAX_LENGTH))).toBe("b".repeat(160))
    expect(SLUG_PUBLICO_MAX_LENGTH).toBe(160)
  })

  test("sin normalización: sólo se recortan espacios exteriores; mayúsculas se conservan (búsqueda exacta)", () => {
    expect(parseSlugPublico("  burgerking  ")).toBe("burgerking")
    expect(parseSlugPublico("Burgerking")).toBe("Burgerking")
    expect(parseSlugPublico("Burgerking")).not.toBe("burgerking")
  })
})

describe("T7-F5 F-T7-15 — parseSlugPublico: rechazos", () => {
  test("4a. longitudes inválidas: vacío, sólo espacios, 161 caracteres, texto absurdamente largo", () => {
    expect(parseSlugPublico("")).toBeNull()
    expect(parseSlugPublico("   ")).toBeNull()
    expect(parseSlugPublico("a".repeat(161))).toBeNull()
    expect(parseSlugPublico("a".repeat(100_000))).toBeNull()
  })

  test("4b. caracteres inválidos: espacios internos, separadores de ruta, puntos, símbolos, acentos, control, unicode", () => {
    for (const invalido of [
      "slug con espacio",
      "slug/../otro",
      "slug\\otro",
      "..",
      "slug.otro",
      "slug<script>",
      "slug%00nulo",
      "slug\u0000nulo",
      "slug\nlinea",
      "café",
      "ｓｌｕｇ",
      "slug:mesa",
      "slug?x=1",
      "slug#frag",
    ]) {
      expect(parseSlugPublico(invalido)).toBeNull()
    }
  })

  test("4c. tipos no string (body JSON de mesa-geofence) → null", () => {
    for (const valor of [undefined, null, 42, true, {}, [], ["burgerking"]]) {
      expect(parseSlugPublico(valor)).toBeNull()
    }
  })
})
