// ============================================
// T7-F4 — piezas puras: almacenamiento persistente, pertenencia de imágenes y equivalencia de categorías
// ============================================
import { describe, expect, test } from "bun:test"
import { almacenamientoLocalPermitido, conExtensionDelTipo, segmentoSeguro, validarImagenNegocio } from "@/lib/subida-imagen"
import { imagenEnCarpetaDeProductos } from "@/lib/resource-url"
import { cleanCategoryLabel, findEquivalentCategory, mergeManagedCategories, normalizeCategoryKey } from "@/lib/category-normalization"
import { resolverCategoriaEscrita } from "@/components/business/categoria-selector"

describe("T7-F4 — respaldo local sólo en desarrollo", () => {
  test("Railway o producción: nunca disco local (no persistente)", () => {
    expect(almacenamientoLocalPermitido({ NODE_ENV: "development", RAILWAY_ENVIRONMENT_ID: "x" })).toBe(false)
    expect(almacenamientoLocalPermitido({ NODE_ENV: "development", RAILWAY_PROJECT_ID: "x" })).toBe(false)
    expect(almacenamientoLocalPermitido({ NODE_ENV: "production" })).toBe(false)
  })
  test("desarrollo y pruebas locales: el respaldo local sigue disponible", () => {
    expect(almacenamientoLocalPermitido({ NODE_ENV: "development" })).toBe(true)
    expect(almacenamientoLocalPermitido({ NODE_ENV: "test" })).toBe(true)
  })
})

describe("T7-F4 — validación común de imágenes (tipo, tamaño, contenido real)", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])
  test("PNG real aceptado; firma falsa, tipo no permitido, vacío y > 5 MB rechazados", async () => {
    expect(await validarImagenNegocio(new File([png], "a.png", { type: "image/png" }))).toBeNull()
    expect(await validarImagenNegocio(new File([new Uint8Array(16).fill(65)], "a.png", { type: "image/png" }))).toContain("Contenido")
    expect(await validarImagenNegocio(new File([png], "a.gif", { type: "image/gif" }))).toContain("Tipo")
    expect(await validarImagenNegocio(new File([], "a.png", { type: "image/png" }))).toContain("inválido")
    expect(await validarImagenNegocio(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.png", { type: "image/png" }))).toContain("5MB")
  })
  test("la carpeta sólo admite letras, números, guion y guion bajo", () => {
    expect(segmentoSeguro("mi-tienda_1")).toBe("mi-tienda_1")
    expect(segmentoSeguro("../otro negocio")).toBe("---otro-negocio")
  })
})

describe("T7-F4 — una imagen nueva tiene que estar en la carpeta de productos del negocio", () => {
  test("Cloudinary y local de ESTE negocio sí; de otro negocio, otra categoría o rutas raras no", () => {
    expect(imagenEnCarpetaDeProductos("https://res.cloudinary.com/demo/image/upload/v1/productos/tienda-a/foto.jpg", "tienda-a")).toBe(true)
    expect(imagenEnCarpetaDeProductos("/uploads/productos/tienda-a/1_x.png", "tienda-a")).toBe(true)
    expect(imagenEnCarpetaDeProductos("https://res.cloudinary.com/demo/image/upload/v1/productos/tienda-b/foto.jpg", "tienda-a")).toBe(false)
    expect(imagenEnCarpetaDeProductos("https://res.cloudinary.com/demo/image/upload/v1/logos/tienda-a/logo.jpg", "tienda-a")).toBe(false)
    expect(imagenEnCarpetaDeProductos("/uploads/productos/tienda-b/1_x.png", "tienda-a")).toBe(false)
    expect(imagenEnCarpetaDeProductos("/uploads/productos/../tienda-a/x.png", "tienda-a")).toBe(false)
    expect(imagenEnCarpetaDeProductos("https://example.com/productos/tienda-a/x.jpg", "tienda-a")).toBe(false)
    expect(imagenEnCarpetaDeProductos("https://res.cloudinary.com/demo/image/upload/v1/productos/tienda-a/x.jpg", "")).toBe(false)
  })
})

describe("T7-F4 — categorías equivalentes (mayúsculas, espacios, acentos)", () => {
  test("la clave ignora mayúsculas, espacios sobrantes y acentos; el texto visible conserva su grafía", () => {
    for (const v of ["Bebidas", "bebidas", "BEBIDAS", "  Bebidas ", "Bébidas", "BEBÍDAS"]) expect(normalizeCategoryKey(v)).toBe("bebidas")
    expect(normalizeCategoryKey("Limpieza   del  hogar")).toBe("limpieza del hogar")
    expect(cleanCategoryLabel("  Limpieza   del  hogar ")).toBe("Limpieza del hogar")
  })
  test("se reutiliza la existente con su grafía; una distinta es nueva", () => {
    expect(findEquivalentCategory(["Bebidas", "Almacén"], "  BEBIDAS ")).toBe("Bebidas")
    expect(findEquivalentCategory(["Bebidas", "Almacén"], "almacen")).toBe("Almacén")
    expect(resolverCategoriaEscrita(["Bebidas"], "bebidas")).toEqual({ categoria: "Bebidas", nueva: false })
    expect(resolverCategoriaEscrita(["Bebidas"], "  Gaseosas   frías ")).toEqual({ categoria: "Gaseosas frías", nueva: true })
    expect(resolverCategoriaEscrita(["Bebidas"], "")).toEqual({ categoria: "Sin Categoria", nueva: false })
    expect(resolverCategoriaEscrita(["Bebidas"], "sin categoría")).toEqual({ categoria: "Sin Categoria", nueva: false })
  })
  test("la lista compartida no repite equivalentes y respeta el orden del dueño", () => {
    expect(mergeManagedCategories(["Bebidas", "Almacén"], ["bebidas", "BÉBIDAS", "Limpieza", "Sin Categoria"])).toEqual(["Bebidas", "Almacén", "Limpieza"])
  })
})

describe("F-T7-01 — nombre del archivo según el tipo validado (Cloudinary decide por la extensión)", () => {
  const archivo = (nombre: string, tipo: string) => new File([new Uint8Array([1, 2, 3])], nombre, { type: tipo })
  test("sin extensión o con otra: se agrega la del tipo, con el mismo contenido", async () => {
    const png = await conExtensionDelTipo(archivo("captura", "image/png"), "image")
    expect(png.name).toBe("captura.png")
    expect(png.type).toBe("image/png")
    expect(new Uint8Array(await png.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect((await conExtensionDelTipo(archivo("comprobante", "application/pdf"), "file")).name).toBe("comprobante.pdf")
    expect((await conExtensionDelTipo(archivo("foto.bin", "image/webp"), "image")).name).toBe("foto.webp")
  })
  test("con la extensión correcta no se toca (jpeg y mayúsculas aceptadas)", async () => {
    for (const [nombre, tipo, clase] of [["a.png", "image/png", "image"], ["b.JPG", "image/jpeg", "image"], ["c.jpeg", "image/jpeg", "image"], ["d.pdf", "application/pdf", "file"]] as const) {
      const f = archivo(nombre, tipo)
      expect(await conExtensionDelTipo(f, clase)).toBe(f)
    }
  })
})
