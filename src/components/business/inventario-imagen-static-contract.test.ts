// T7-F3 — the owner's Inventario editor uploads the product image through the
// existing ImageUpload → POST /api/upload → Cloudinary pipeline. No free-text
// URL field (resource-url.ts rejects external hosts) and no per-variant image.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const INVENTARIO = readFileSync(resolve(import.meta.dir, "inventario-tab.tsx"), "utf8")
const UPLOAD = readFileSync(resolve(import.meta.dir, "../shared/image-upload.tsx"), "utf8")
const UPLOAD_ROUTE = readFileSync(resolve(import.meta.dir, "../../app/api/upload/route.ts"), "utf8")

describe("T7-F3 — Inventario product image uses the existing upload component", () => {
  test("ImageUpload with category productos replaces the manual URL input", () => {
    expect(INVENTARIO).toContain('import { ImageUpload } from "@/components/shared/image-upload"')
    expect(INVENTARIO).toContain('category="productos"')
    expect(INVENTARIO).toContain('onRemove={() => setImagenUrl("")}')
    expect(INVENTARIO).not.toContain('id="inv-imagen"')
    expect(INVENTARIO).not.toContain("Imagen (URL)")
    expect(INVENTARIO.match(/<ImageUpload\b/g) ?? []).toHaveLength(1) // product only, never per variant
  })

  test("saving is blocked while the photo is still uploading", () => {
    expect(INVENTARIO).toContain("onUploadingChange={setSubiendoImagen}")
    expect(INVENTARIO).toContain("disabled={mutation.isPending || subiendoImagen}")
    expect(UPLOAD).toContain("onUploadingChange?.(true)")
    expect(UPLOAD).toContain("onUploadingChange?.(false)")
  })

  test("a failed upload keeps the previous image: onChange only runs after a successful response", () => {
    const upload = UPLOAD.slice(UPLOAD.indexOf("const handleUpload"), UPLOAD.indexOf("const handleFileChange"))
    expect(upload.indexOf("if (!res.ok)")).toBeGreaterThan(-1)
    expect(upload.indexOf("onChange(data.url)")).toBeGreaterThan(upload.indexOf("if (!res.ok)"))
    expect(upload.match(/onChange\(/g) ?? []).toHaveLength(1)
  })

  test("the saved value is still the uploaded URL, validated server-side by resource-url.ts", () => {
    expect(INVENTARIO).toContain("imagenUrl: imagenUrl.trim() || null,")
  })

  test("the reused pipeline keeps its checks: images only, owner session decides the folder, signature validated", () => {
    expect(UPLOAD).toContain('accept = "image/png,image/jpeg,image/webp"')
    expect(UPLOAD).toContain('return category === "chat" ? "/api/upload" : "/api/upload?actorFamily=negocio"')
    // T7-F4: an explicit endpoint (employee catalog) overrides it; the owner pickers pass none.
    expect(UPLOAD).toContain("fetch(endpoint ?? uploadEndpoint(category)")
    expect(UPLOAD_ROUTE).toContain('if (session.userType !== "negocio")')
    // T7-F4: the checks moved to the shared src/lib/subida-imagen.ts (same checks, one implementation).
    expect(UPLOAD_ROUTE).toContain("slug: segmentoSeguro(negocio.slug)")
    expect(UPLOAD_ROUTE).toContain("firmaValida(file, scope.type)")
  })
})
