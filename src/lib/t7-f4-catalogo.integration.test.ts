/// <reference types="bun-types" />
// ============================================
// T7-F4 — catálogo del empleado: categorías sin duplicados, variantes nuevas, fotos propias del negocio y subida
// ============================================
// PostgreSQL efímero (igual que T2). Cloudinary se reemplaza por un doble que registra la carpeta pedida.
import { afterAll, describe, expect, mock, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"

setDefaultTimeout(180_000)
if (!process.env.DELIGO_TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.DELIGO_TEST_DATABASE_URL || process.env.DELIGO_ENVIRONMENT !== "TESTING" || process.env.DELIGO_EPHEMERAL_TEST_DB !== "1") throw new Error("T7-F4 requiere PostgreSQL efímero declarado")

let cloudinaryFalla = false
const subidas: string[] = []
mock.module("@/lib/cloudinary", () => ({
  uploadImage: async (_file: File, folder: string) => {
    if (cloudinaryFalla) return null
    subidas.push(folder)
    return { url: `https://res.cloudinary.com/demo/image/upload/v1/${folder}/foto.png`, publicId: `${folder}/foto` }
  },
  uploadFile: async () => null,
}))
const envPrevio = { ...process.env }
process.env.CLOUDINARY_CLOUD_NAME = "demo"
process.env.CLOUDINARY_API_KEY = "test-key"
process.env.CLOUDINARY_API_SECRET = "test-secret"
afterAll(() => {
  for (const k of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET", "RAILWAY_ENVIRONMENT_ID"]) {
    if (envPrevio[k] === undefined) delete process.env[k]
    else process.env[k] = envPrevio[k]
  }
})

const { db } = await import("@/lib/db")
const { autorizarImagenEmpleado, crearProductoEmpleado, editarProductoEmpleado, listarCatalogoEmpleado, permisosCatalogo } = await import("@/lib/catalogo-empleado-service")
const { subirImagenCatalogoEmpleadoHttp } = await import("@/lib/catalogo-empleado-http")

const UNA_HORA = () => new Date(Date.now() + 3600_000)
async function negocio(categorias: string[] = []) {
  const id = randomUUID()
  return db.negocio.create({ data: { slug: `t7f4-${id}`, nombre: `T7F4 ${id}`, usuario: `t7f4-${id}`, email: `t7f4-${id}@example.test`, password: "fixture", rubro: "negocio", aprobado: true, categorias: JSON.stringify(categorias) } })
}
async function empleado(negocioId: string, permisos: { crear?: boolean; editar?: boolean; precios?: boolean } = {}) {
  return db.empleado.create({ data: { negocioId, nombre: "Empleado T7-F4", codigo: randomUUID().slice(0, 8), catalogoHasta: UNA_HORA(), catalogoCrear: permisos.crear ?? true, catalogoEditar: permisos.editar ?? true, catalogoPrecios: permisos.precios ?? false } })
}
const foto = (slug: string) => `https://res.cloudinary.com/demo/image/upload/v1/productos/${slug}/foto.png`

describe("T7-F4 — categorías compartidas, sin duplicados y aisladas por negocio", () => {
  test("la categoría creada en un producto se reutiliza en el siguiente aunque se escriba distinto", async () => {
    const a = await negocio(["Almacén"])
    const b = await negocio()
    const e = await empleado(a.id)
    const coca = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Coca-Cola", categoria: "Bebidas" } })
    expect(coca.ok).toBe(true)
    const sprite = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Sprite", categoria: "  bebidas " } })
    const fanta = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Fanta", categoria: "BÉBIDAS" } })
    const yerba = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Yerba", categoria: "almacen" } })
    for (const r of [sprite, fanta, yerba]) expect(r.ok).toBe(true)
    const cats = await db.producto.findMany({ where: { negocioId: a.id }, select: { nombre: true, categoria: true }, orderBy: { nombre: "asc" } })
    expect(cats).toEqual([
      { nombre: "Coca-Cola", categoria: "Bebidas" },
      { nombre: "Fanta", categoria: "Bebidas" },
      { nombre: "Sprite", categoria: "Bebidas" },
      { nombre: "Yerba", categoria: "Almacén" },
    ])
    // Otro negocio con «bebidas»: no se mezcla con A.
    await db.producto.create({ data: { negocioId: b.id, nombre: "Agua", precio: 1, categoria: "bebidas" } })
    const lista = await listarCatalogoEmpleado(db, a.id, await permisosCatalogo(db, a.id, e.id))
    expect(lista.categorias).toEqual(["Almacén", "Bebidas"])
    const listaB = await listarCatalogoEmpleado(db, b.id, await permisosCatalogo(db, b.id, (await empleado(b.id)).id))
    expect(listaB.categorias).toEqual(["bebidas"])
    // Editar reutiliza la existente; Negocio.categorias del dueño nunca se reescribe.
    if (!sprite.ok) throw new Error("fixture")
    const edit = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: sprite.value.producto.id, body: { categoria: "  ALMACÉN " } })
    expect(edit.ok).toBe(true)
    expect((await db.producto.findUniqueOrThrow({ where: { id: sprite.value.producto.id } })).categoria).toBe("Almacén")
    expect((await db.negocio.findUniqueOrThrow({ where: { id: a.id } })).categorias).toBe(JSON.stringify(["Almacén"]))
    // Auditoría del alta con la categoría resuelta.
    const alta = await db.auditLog.findFirstOrThrow({ where: { recursoId: coca.ok ? coca.value.producto.id : "", accion: "producto.creado" } })
    expect(String(alta.detalle)).toContain('"categoriaNueva":true')
  })

  test("dos altas simultáneas de la misma categoría nueva con distinta grafía quedan en una sola", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const [x, y] = await Promise.all([
      crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Papas", categoria: "Snacks" } }),
      crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Maní", categoria: "SNACKS " } }),
    ])
    expect(x.ok && y.ok).toBe(true)
    const distintas = await db.producto.groupBy({ by: ["categoria"], where: { negocioId: a.id } })
    expect(distintas).toHaveLength(1)
  })
})

describe("T7-F4 — variantes nuevas sobre productos existentes", () => {
  test("agregar variantes: código con ceros iniciales, sin precio sin permiso, sin stock, auditado", async () => {
    const a = await negocio()
    const e = await empleado(a.id, { precios: false })
    const prod = await db.producto.create({ data: { negocioId: a.id, nombre: "Coca-Cola", precio: 0, variantes: { create: [{ nombre: "1,5 L", precio: 1500, codigoBarras: "7790001" }] } } })
    const base = { negocioId: a.id, empleadoId: e.id, productoId: prod.id }
    const ok = await editarProductoEmpleado(db, { ...base, body: { idempotencyKey: randomUUID(), variantesNuevas: [{ nombre: "2 L", codigoBarras: "0012345" }, { nombre: "3 L" }] } })
    expect(ok.ok).toBe(true)
    const vs = await db.productoVariante.findMany({ where: { productoId: prod.id }, orderBy: { createdAt: "asc" } })
    expect(vs.map((v) => [v.nombre, v.codigoBarras, v.precio, v.controlStock, v.stockCantidad])).toEqual([
      ["1,5 L", "7790001", 1500, false, 0],
      ["2 L", "0012345", 0, false, 0],
      ["3 L", null, 0, false, 0],
    ])
    expect(await db.auditLog.count({ where: { recursoId: prod.id, accion: "producto.variante_creada" } })).toBe(2)
    const conPrecio = await editarProductoEmpleado(db, { ...base, body: { idempotencyKey: randomUUID(), variantesNuevas: [{ nombre: "500 ml", precio: 900 }] } })
    expect(!conPrecio.ok && conPrecio.code).toBe("PRECIO_SIN_PERMISO")
    const conStock = await editarProductoEmpleado(db, { ...base, body: { idempotencyKey: randomUUID(), variantesNuevas: [{ nombre: "500 ml", stockCantidad: 10 }] } })
    expect(!conStock.ok && conStock.code).toBe("STOCK_NO_PERMITIDO")
    await expect(editarProductoEmpleado(db, { ...base, body: { idempotencyKey: randomUUID(), variantesNuevas: [{ nombre: "Repetida", codigoBarras: "7790001" }] } })).rejects.toBeDefined()
    expect(await db.productoVariante.count({ where: { productoId: prod.id } })).toBe(3)
    const sinEditar = await empleado(a.id, { editar: false })
    const r = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: sinEditar.id, productoId: prod.id, body: { idempotencyKey: randomUUID(), variantesNuevas: [{ nombre: "X" }] } })
    expect(!r.ok && r.code).toBe("EDITAR_SIN_PERMISO")
    expect(await db.movimientoInventario.count({ where: { negocioId: a.id } })).toBe(0)
  })

  test("producto simple → variantes: permitido sin stock ni ventas; rechazado si controla stock, sin tocar nada", async () => {
    const a = await negocio()
    const e = await empleado(a.id, { precios: true })
    const libre = await db.producto.create({ data: { negocioId: a.id, nombre: "Remera", precio: 100, stock: true } })
    const conv = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: libre.id, body: { idempotencyKey: randomUUID(), variantesNuevas: [{ nombre: "S", precio: 100 }, { nombre: "M" }] } })
    expect(conv.ok).toBe(true)
    const tras = await db.producto.findUniqueOrThrow({ where: { id: libre.id }, include: { variantes: true } })
    expect(tras.variantes).toHaveLength(2)
    expect(tras.stock).toBe(false) // una variante quedó sin precio: no se ofrece online hasta tenerlo
    const conStock = await db.producto.create({ data: { negocioId: a.id, nombre: "Arroz", precio: 50, controlStock: true, stockCantidad: 8 } })
    const rech = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: conStock.id, body: { idempotencyKey: randomUUID(), variantesNuevas: [{ nombre: "1 kg", precio: 50 }] } })
    expect(!rech.ok && rech.code).toBe("CONVERSION_A_VARIANTES_NO_PERMITIDA")
    const intacto = await db.producto.findUniqueOrThrow({ where: { id: conStock.id }, include: { variantes: true } })
    expect([intacto.stockCantidad, intacto.controlStock, intacto.variantes.length]).toEqual([8, true, 0])
    expect(await db.movimientoInventario.count({ where: { negocioId: a.id } })).toBe(0)
  })
})

describe("T7-F4 — fotos: sólo de la carpeta del propio negocio, con permiso vigente", () => {
  test("alta y edición aceptan fotos propias; rechazan ajenas; quitar o conservar la anterior siempre se puede", async () => {
    const a = await negocio()
    const b = await negocio()
    const e = await empleado(a.id)
    const propia = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Con foto", imagenUrl: foto(a.slug) } })
    expect(propia.ok).toBe(true)
    const ajena = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: randomUUID(), nombre: "Foto ajena", imagenUrl: foto(b.slug) } })
    expect(!ajena.ok && ajena.code).toBe("IMAGEN_AJENA")
    const legado = await db.producto.create({ data: { negocioId: a.id, nombre: "Legado", precio: 1, imagenUrl: "https://res.cloudinary.com/demo/image/upload/v1/productos/otra-carpeta/vieja.png" } })
    const base = { negocioId: a.id, empleadoId: e.id, productoId: legado.id }
    expect((await editarProductoEmpleado(db, { ...base, body: { nombre: "Legado 2" } })).ok).toBe(true)
    expect((await editarProductoEmpleado(db, { ...base, body: { imagenUrl: legado.imagenUrl } })).ok).toBe(true)
    const cambioAjeno = await editarProductoEmpleado(db, { ...base, body: { imagenUrl: foto(b.slug) } })
    expect(!cambioAjeno.ok && cambioAjeno.code).toBe("IMAGEN_AJENA")
    expect((await editarProductoEmpleado(db, { ...base, body: { imagenUrl: foto(a.slug) } })).ok).toBe(true)
    expect((await editarProductoEmpleado(db, { ...base, body: { imagenUrl: null } })).ok).toBe(true)
    expect((await db.producto.findUniqueOrThrow({ where: { id: legado.id } })).imagenUrl).toBeNull()
  })

  test("autorización de la subida: crear para nuevos, editar para existentes, nunca productos de otro negocio", async () => {
    const a = await negocio()
    const b = await negocio()
    const prodA = await db.producto.create({ data: { negocioId: a.id, nombre: "A", precio: 1 } })
    const prodB = await db.producto.create({ data: { negocioId: b.id, nombre: "B", precio: 1 } })
    const soloCrear = await empleado(a.id, { crear: true, editar: false })
    const soloEditar = await empleado(a.id, { crear: false, editar: true })
    expect((await autorizarImagenEmpleado(db, { negocioId: a.id, empleadoId: soloCrear.id, productoId: null })).ok).toBe(true)
    const r1 = await autorizarImagenEmpleado(db, { negocioId: a.id, empleadoId: soloCrear.id, productoId: prodA.id })
    expect(!r1.ok && r1.status).toBe(403)
    const r2 = await autorizarImagenEmpleado(db, { negocioId: a.id, empleadoId: soloEditar.id, productoId: null })
    expect(!r2.ok && r2.status).toBe(403)
    const r3 = await autorizarImagenEmpleado(db, { negocioId: a.id, empleadoId: soloEditar.id, productoId: prodB.id })
    expect(!r3.ok && r3.status).toBe(404)
    const ok = await autorizarImagenEmpleado(db, { negocioId: a.id, empleadoId: soloEditar.id, productoId: prodA.id })
    expect(ok.ok && ok.slug).toBe(a.slug)
    await db.empleado.update({ where: { id: soloEditar.id }, data: { catalogoHasta: new Date(Date.now() - 1000) } })
    const vencido = await autorizarImagenEmpleado(db, { negocioId: a.id, empleadoId: soloEditar.id, productoId: prodA.id })
    expect(!vencido.ok && vencido.status).toBe(403)
  })
})

describe("T7-F4 — subida HTTP del empleado: carpeta del servidor y almacenamiento persistente", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])
  function req(campos: Record<string, string>, bytes: Uint8Array<ArrayBuffer> = PNG) {
    const form = new FormData()
    form.set("file", new File([bytes], "foto.png", { type: "image/png" }))
    for (const [k, v] of Object.entries(campos)) form.set(k, v)
    return new NextRequest("http://localhost/api/operativo/caja/x/catalogo/imagen", { method: "POST", body: form })
  }

  test("sube a productos/<negocio> aunque pida otra carpeta; rechaza producto ajeno y contenido falso", async () => {
    const a = await negocio()
    const b = await negocio()
    const prodB = await db.producto.create({ data: { negocioId: b.id, nombre: "B", precio: 1 } })
    const e = await empleado(a.id)
    subidas.length = 0
    const ok = await subirImagenCatalogoEmpleadoHttp(req({ slug: b.slug, category: "logos" }), a.id, e.id)
    expect(ok.status).toBe(200)
    expect((await ok.json()).url).toContain(`/productos/${a.slug}/`)
    expect(subidas).toEqual([`productos/${a.slug}`])
    expect((await subirImagenCatalogoEmpleadoHttp(req({ productoId: prodB.id }), a.id, e.id)).status).toBe(404)
    expect((await subirImagenCatalogoEmpleadoHttp(req({}, new Uint8Array(16).fill(65)), a.id, e.id)).status).toBe(400)
    expect(subidas).toHaveLength(1)
  })

  test("en Railway, si Cloudinary falla: 503 visible y nunca un éxito en disco local", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    cloudinaryFalla = true
    process.env.RAILWAY_ENVIRONMENT_ID = "testing"
    try {
      const r = await subirImagenCatalogoEmpleadoHttp(req({}), a.id, e.id)
      expect(r.status).toBe(503)
      const body = await r.json()
      expect(body.code).toBe("ALMACENAMIENTO_NO_DISPONIBLE")
      expect(body.url).toBeUndefined()
    } finally {
      cloudinaryFalla = false
      delete process.env.RAILWAY_ENVIRONMENT_ID
    }
  })
})
