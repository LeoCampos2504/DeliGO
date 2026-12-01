// ============================================
// Catálogo para negocios reales — carga y edición de productos por EMPLEADOS con permisos temporales
// ============================================
// El dueño habilita a un empleado con una VIGENCIA (catalogoHasta) y permisos independientes: crear, editar datos
// descriptivos, asociar proveedores, precios de venta y costos (estos dos desactivados por defecto). La vigencia y cada
// permiso se verifican en CADA operación (sin procesos programados): vencido o revocado, el servidor rechaza aunque
// la pestaña siga abierta. No da stock general ni permisos financieros: T7-F4 suma sólo el permiso independiente
// «Cargar stock inicial» (alta de productos/variantes nuevos, por la autoridad R3A; ver catalogo-stock-inicial.ts). Reutiliza las validaciones existentes (códigos de barras únicos con runBarcodeGuardedWrite, unidades,
// imágenes, variantes) y el historial de precios (conPrecioDeCatalogoEnTx). Cada alta y modificación queda auditada a
// nombre del empleado. Un producto creado sin permiso de precios queda «sin precio» (precio 0, no disponible online)
// y Caja rechaza venderlo hasta que alguien autorizado cargue el precio.

import { Prisma, type PrismaClient } from "@prisma/client"
import { auditLogWithClient } from "@/lib/audit"
import { barcodeLookupKey, normalizeBarcodeForStorage } from "@/lib/barcode"
import { BarcodeDuplicateError, runBarcodeGuardedWrite, type BarcodeClaim } from "@/lib/barcode-uniqueness"
import { isValidUnidadMedida } from "@/lib/inventario"
import { imagenEnCarpetaDeProductos, validateOptionalImageUrl } from "@/lib/resource-url"
import { segmentoSeguro } from "@/lib/subida-imagen"
import { categoriasDelNegocio, resolverCategoriaProducto } from "@/lib/categorias-negocio"
import { SIN_CATEGORIA } from "@/lib/category-normalization"
import { contarReservasActivasProducto } from "@/lib/stock-lifecycle"
import { altaPrevia, claveIdempotencia, esChoqueDeClave, huellaAlta, leerStockInicial, registrarAlta, registrarCargaInicial, StockInicialError, type AltaPrevia, type StockInicial } from "@/lib/catalogo-stock-inicial"
import { conPrecioDeCatalogoEnTx } from "@/lib/etiquetas-precio-service"
import { EMPLEADO_NOMBRE_SELECT, mapaNombresVisibles, nombreVisibleEmpleado } from "@/lib/empleado-identidad"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
type Fallo = { ok: false; status: 400 | 403 | 404 | 409; error: string; code: string }
const fail = (status: Fallo["status"], error: string, code: string): Fallo => ({ ok: false, status, error, code })
export type PermisosCatalogo = { vigente: boolean; hasta: Date | null; crear: boolean; editar: boolean; proveedores: boolean; precios: boolean; costos: boolean; importar: boolean; stockInicial: boolean }

export async function permisosCatalogo(client: Db | Tx, negocioId: string, empleadoId: string): Promise<PermisosCatalogo> {
  const e = await client.empleado.findFirst({ where: { id: empleadoId, negocioId, activo: true, eliminado: false }, select: { catalogoHasta: true, catalogoCrear: true, catalogoEditar: true, catalogoProveedores: true, catalogoPrecios: true, catalogoCostos: true, catalogoImportar: true, catalogoStockInicial: true } })
  const vigente = Boolean(e?.catalogoHasta && e.catalogoHasta.getTime() > Date.now())
  // T7-F4: «Cargar stock inicial» es independiente; sólo sirve junto con crear (productos) o editar (variantes nuevas).
  return { vigente, hasta: e?.catalogoHasta ?? null, crear: vigente && !!e?.catalogoCrear, editar: vigente && !!e?.catalogoEditar, proveedores: vigente && !!e?.catalogoProveedores, precios: vigente && !!e?.catalogoPrecios, costos: vigente && !!e?.catalogoCostos, importar: vigente && !!e?.catalogoImportar, stockInicial: vigente && !!e?.catalogoStockInicial }
}
const SIN_PERMISO = fail(403, "Tu permiso para el catálogo no está vigente o no incluye esta acción. Pedíselo al dueño.", "CATALOGO_SIN_PERMISO")
const ETIQUETA_PENDIENTE = fail(409, "Este producto tiene un precio autorizado esperando el cambio de etiqueta. Que el dueño lo resuelva desde «Etiquetas» antes de cambiar el precio.", "ETIQUETA_PENDIENTE")

const precioValido = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e9
const costoValido = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e9)
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export async function listarCatalogoEmpleado(db: Db, negocioId: string, p: PermisosCatalogo) {
  const productos = await db.producto.findMany({
    where: { negocioId, eliminado: false }, orderBy: [{ categoria: "asc" }, { nombre: "asc" }], take: 2000,
    select: { id: true, nombre: true, categoria: true, codigoBarras: true, marca: true, unidadMedida: true, imagenUrl: true, precio: true, costo: true, variantes: { orderBy: { createdAt: "asc" }, select: { id: true, nombre: true, precio: true, codigoBarras: true, activo: true } } },
  })
  return {
    // T7-F4: el mismo conjunto que usa el dueño (administradas + usadas), sin equivalentes repetidas.
    categorias: await categoriasDelNegocio(db, negocioId),
    // Sin permiso de costos el empleado no ve costos.
    productos: productos.map((x) => ({ ...x, costo: p.costos ? x.costo : undefined })),
  }
}

type VarianteNueva = { nombre: string; codigoBarras: string | null; precio: number; stockInicial: StockInicial | null }

const STOCK_NO_PERMITIDO = fail(403, "El stock no se modifica desde el catálogo: sólo se puede cargar el stock inicial al crear un producto o una variante, con el permiso «Cargar stock inicial».", "STOCK_NO_PERMITIDO")
const STOCK_INICIAL_SIN_PERMISO = fail(403, "No tenés permiso para cargar stock inicial.", "STOCK_INICIAL_SIN_PERMISO")
const CLAVE_REQUERIDA = fail(400, "Falta la clave de la operación. Volvé a intentarlo desde el formulario.", "IDEMPOTENCIA_REQUERIDA")
const CLAVE_REUTILIZADA = fail(409, "Esta operación ya se usó para otro contenido. Volvé a intentarlo desde el formulario.", "IDEMPOTENCIA_REUTILIZADA")

/** Variantes nuevas (alta o agregado): nombre, código, precio con su permiso y stock inicial con el suyo. */
function leerVariantesNuevas(lista: unknown[], p: PermisosCatalogo): { ok: true; value: VarianteNueva[] } | Fallo {
  const out: VarianteNueva[] = []
  for (const raw of lista) {
    const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
    if ("stockCantidad" in v || "controlStock" in v || "stockMinimo" in v) return STOCK_NO_PERMITIDO
    const vn = texto(v.nombre, 80)
    if (!vn) return fail(400, "Cada variante necesita un nombre.", "VARIANTE_INVALIDA")
    if (v.precio !== undefined && v.precio !== null && !p.precios) return fail(403, "No tenés permiso para cargar precios de venta.", "PRECIO_SIN_PERMISO")
    if (v.precio !== undefined && v.precio !== null && !precioValido(v.precio)) return fail(400, `Precio inválido en la variante «${vn}».`, "PRECIO_INVALIDO")
    const vcb = normalizeBarcodeForStorage(v.codigoBarras ?? null)
    if (!vcb.ok) return fail(400, vcb.error, "CODIGO_INVALIDO")
    const si = leerStockInicial(v.stockInicial)
    if (!si.ok) return fail(400, `${si.error} (variante «${vn}»)`, "STOCK_INICIAL_INVALIDO")
    if (si.value && !p.stockInicial) return STOCK_INICIAL_SIN_PERMISO
    out.push({ nombre: vn, codigoBarras: vcb.value, precio: typeof v.precio === "number" ? v.precio : 0, stockInicial: si.value })
  }
  return { ok: true, value: out }
}

/** Resultado de un reintento de alta ya registrada (no crea ni suma nada). */
async function repetirAlta(db: Db, negocioId: string, previa: Extract<AltaPrevia, { estado: "REPETIDA" }>) {
  const producto = await db.producto.findFirst({ where: { id: previa.productoId, negocioId }, select: { id: true, nombre: true } })
  return { ok: true as const, value: { producto: producto ?? { id: previa.productoId, nombre: "" }, sinPrecio: previa.resultado.sinPrecio === true, repetido: true } }
}

/**
 * Alta: sólo los campos permitidos. Stock únicamente como `stockInicial` (producto simple) o `variantes[].stockInicial`,
 * con el permiso «Cargar stock inicial» Y el de crear. Idempotente por `idempotencyKey` (obligatoria).
 */
export async function crearProductoEmpleado(db: Db, input: { negocioId: string; empleadoId: string; body: unknown }) {
  const { negocioId, empleadoId } = input
  const p = await permisosCatalogo(db, negocioId, empleadoId)
  if (!p.crear) return SIN_PERMISO
  const b = (input.body && typeof input.body === "object" ? input.body : {}) as Record<string, unknown>
  if ("stockCantidad" in b || "controlStock" in b || "stockMinimo" in b) return STOCK_NO_PERMITIDO
  const idempotencyKey = claveIdempotencia(b.idempotencyKey)
  if (!idempotencyKey) return CLAVE_REQUERIDA
  const huella = huellaAlta({ empleadoId, operacion: "ALTA_PRODUCTO", productoId: null, body: b })
  const previa = await altaPrevia(db, negocioId, idempotencyKey, huella)
  if (previa.estado === "CLAVE_REUTILIZADA") return CLAVE_REUTILIZADA
  if (previa.estado === "REPETIDA") return repetirAlta(db, negocioId, previa)
  if (b.precio !== undefined && b.precio !== null && !p.precios) return fail(403, "No tenés permiso para cargar precios de venta.", "PRECIO_SIN_PERMISO")
  if (b.costo !== undefined && b.costo !== null && !p.costos) return fail(403, "No tenés permiso para cargar costos.", "COSTO_SIN_PERMISO")
  const nombre = texto(b.nombre, 160)
  if (!nombre) return fail(400, "El nombre es obligatorio.", "NOMBRE_REQUERIDO")
  if (b.precio !== undefined && b.precio !== null && !precioValido(b.precio)) return fail(400, "El precio debe ser mayor a 0.", "PRECIO_INVALIDO")
  if (b.costo !== undefined && !costoValido(b.costo)) return fail(400, "El costo no es válido.", "COSTO_INVALIDO")
  const unidad = b.unidadMedida === undefined ? "unidad" : b.unidadMedida
  if (!isValidUnidadMedida(unidad)) return fail(400, "Unidad de medida inválida.", "UNIDAD_INVALIDA")
  const img = validateOptionalImageUrl(b.imagenUrl ?? null)
  if (!img.ok) return fail(400, img.error, "IMAGEN_INVALIDA")
  if (!(await imagenPropiaDelNegocio(db, negocioId, img.value))) return IMAGEN_AJENA
  const cb = normalizeBarcodeForStorage(b.codigoBarras ?? null)
  if (!cb.ok) return fail(400, cb.error, "CODIGO_INVALIDO")
  const vs = leerVariantesNuevas(Array.isArray(b.variantes) ? b.variantes.slice(0, 50) : [], p)
  if (!vs.ok) return vs
  const variantes = vs.value
  const si = leerStockInicial(b.stockInicial)
  if (!si.ok) return fail(400, si.error, "STOCK_INICIAL_INVALIDO")
  if (si.value && !p.stockInicial) return STOCK_INICIAL_SIN_PERMISO
  // Un producto con variantes lleva el stock en cada variante: el stock inicial del producto base no aplica.
  if (si.value && variantes.length) return fail(400, "Con variantes, el stock inicial se carga en cada variante.", "STOCK_INICIAL_INVALIDO")
  const stockProducto = si.value
  const usaStock = Boolean(stockProducto) || variantes.some((v) => v.stockInicial)
  const precio = typeof b.precio === "number" ? b.precio : 0
  const sinPrecio = variantes.length ? variantes.some((v) => v.precio <= 0) : precio <= 0
  const claims: BarcodeClaim[] = [...(cb.value ? [{ code: cb.value }] : []), ...variantes.flatMap((v) => (v.codigoBarras ? [{ code: v.codigoBarras }] : []))]
  try {
    const resultado = await runBarcodeGuardedWrite(db, { negocioId, claims }, async (tx) => {
      // Revalida dentro de la transacción: si el permiso venció o se revocó mientras tanto, no se crea nada.
      // Serializa frente a revocaciones y vuelve a verificar todos los permisos usados.
      await tx.$queryRaw`SELECT "id" FROM "empleados" WHERE "id" = ${empleadoId} AND "negocioId" = ${negocioId} FOR SHARE`
      const ahora = await permisosCatalogo(tx, negocioId, empleadoId)
      if (!ahora.crear || ((precio > 0 || variantes.some((v) => v.precio > 0)) && !ahora.precios) || (typeof b.costo === "number" && !ahora.costos) || (usaStock && !ahora.stockInicial)) throw new CatalogoError(SIN_PERMISO)
      // Un reintento que llegó mientras el primero se confirmaba (reintento de la transacción): se repite.
      const yaHecha = await altaPrevia(tx, negocioId, idempotencyKey, huella)
      if (yaHecha.estado !== "NUEVA") return yaHecha
      // T7-F4: categoría equivalente existente (mayúsculas/espacios/acentos) o una nueva, sin duplicados.
      const cat = await resolverCategoriaProducto(tx, negocioId, b.categoria)
      if (!cat.ok) throw new CatalogoError(fail(400, cat.error, "CATEGORIA_INVALIDA"))
      const creado = await tx.producto.create({
        data: {
          negocioId, nombre, categoria: cat.categoria, precio, costo: p.costos && typeof b.costo === "number" ? b.costo : null,
          codigoBarras: cb.value, marca: texto(b.marca, 80) || null, unidadMedida: unidad as string, imagenUrl: img.value,
          // Sin precio no se ofrece online; Caja también lo rechaza hasta que tenga precio. El stock empieza en 0 y la
          // cantidad inicial entra por la autoridad R3A más abajo.
          stock: !sinPrecio, controlStock: Boolean(stockProducto), stockCantidad: 0, stockMinimo: stockProducto?.stockMinimo ?? 0,
        },
        select: { id: true, nombre: true },
      })
      const variantesCreadas: Array<{ id: string; v: VarianteNueva }> = []
      for (const v of variantes) {
        const fila = await tx.productoVariante.create({ data: { productoId: creado.id, nombre: v.nombre, codigoBarras: v.codigoBarras, precio: v.precio, controlStock: Boolean(v.stockInicial), stockCantidad: 0, stockMinimo: v.stockInicial?.stockMinimo ?? 0 }, select: { id: true } })
        variantesCreadas.push({ id: fila.id, v })
      }
      const alta = await registrarAlta(tx, { negocioId, empleadoId, idempotencyKey, operacion: "ALTA_PRODUCTO", huella, productoId: creado.id, resultado: { sinPrecio, variantes: variantesCreadas.map((x) => x.id) } })
      if (stockProducto) await registrarCargaInicial(tx, { negocioId, empleadoId, altaId: alta.id, productoId: creado.id, productoVarianteId: null, stock: stockProducto })
      for (const { id, v } of variantesCreadas) if (v.stockInicial) await registrarCargaInicial(tx, { negocioId, empleadoId, altaId: alta.id, productoId: creado.id, productoVarianteId: id, stock: v.stockInicial })
      await auditLogWithClient(tx, { userId: empleadoId, userType: "empleado", accion: "producto.creado", recurso: "producto", recursoId: creado.id, detalle: { negocioId, nombre, categoria: cat.categoria, categoriaNueva: cat.nueva, precio: precio || null, sinPrecio, variantes: variantes.length, stockInicial: usaStock, origen: "CATALOGO_EMPLEADO" } })
      return { estado: "CREADA" as const, producto: creado }
    })
    if (resultado.estado === "CLAVE_REUTILIZADA") return CLAVE_REUTILIZADA
    if (resultado.estado === "REPETIDA") return repetirAlta(db, negocioId, resultado)
    return { ok: true as const, value: { producto: resultado.producto, sinPrecio, repetido: false } }
  } catch (error) {
    if (error instanceof StockInicialError) return fail(409, error.mensaje, "STOCK_INICIAL_NO_PERMITIDO")
    // Dos pedidos simultáneos con la misma clave: el que perdió repite el resultado del que ganó. Con códigos de barras
    // el perdedor choca antes con el control de códigos (que corre antes de la transacción del alta) y ve SU PROPIO
    // código como «duplicado»: si la clave ya quedó registrada con esta misma huella se repite ese resultado; si no, el
    // conflicto de código es real y se mantiene (la autoridad de unicidad no cambia).
    if (!esChoqueDeClave(error) && !(error instanceof BarcodeDuplicateError)) throw error
    const ganadora = await altaPrevia(db, negocioId, idempotencyKey, huella)
    if (ganadora.estado === "REPETIDA") return repetirAlta(db, negocioId, ganadora)
    if (ganadora.estado === "CLAVE_REUTILIZADA") return CLAVE_REUTILIZADA
    throw error
  }
}

export class CatalogoError extends Error { constructor(public resultado: Fallo) { super("catalogo") } }

/**
 * T7-F4: estado de un alta previa de ESTE empleado en ESTE negocio (reconciliación de un guardado cuya respuesta se
 * perdió). Sólo lee: no exige permiso de catálogo vigente porque no crea ni modifica nada, y nunca muestra altas de otro
 * empleado ni de otro negocio (para ellos responde NO_REGISTRADA).
 */
export async function estadoAltaEmpleado(db: Db, input: { negocioId: string; empleadoId: string; idempotencyKey: unknown }): Promise<{ estado: "REGISTRADA"; productoId: string; operacion: string } | { estado: "NO_REGISTRADA" } | { estado: "CLAVE_INVALIDA" }> {
  const idempotencyKey = claveIdempotencia(input.idempotencyKey)
  if (!idempotencyKey) return { estado: "CLAVE_INVALIDA" }
  const alta = await db.altaCatalogoEmpleado.findUnique({ where: { negocioId_idempotencyKey: { negocioId: input.negocioId, idempotencyKey } }, select: { empleadoId: true, productoId: true, operacion: true } })
  if (!alta || alta.empleadoId !== input.empleadoId) return { estado: "NO_REGISTRADA" }
  return { estado: "REGISTRADA", productoId: alta.productoId, operacion: alta.operacion }
}

/**
 * T7-F4: ¿puede este empleado subir una foto de producto? Producto nuevo → permiso de crear; existente → permiso de
 * editar y el producto debe ser de ESTE negocio. Devuelve el segmento de carpeta (decidido por el servidor).
 */
export async function autorizarImagenEmpleado(db: Db, input: { negocioId: string; empleadoId: string; productoId: string | null }): Promise<Fallo | { ok: true; slug: string }> {
  const p = await permisosCatalogo(db, input.negocioId, input.empleadoId)
  if (input.productoId) {
    if (!p.editar) return fail(403, "No tenés permiso para editar productos.", "EDITAR_SIN_PERMISO")
    const prod = await db.producto.findFirst({ where: { id: input.productoId, negocioId: input.negocioId, eliminado: false }, select: { id: true } })
    if (!prod) return fail(404, "Producto no encontrado.", "PRODUCTO_NO_ENCONTRADO")
  } else if (!p.crear) return SIN_PERMISO
  const negocio = await db.negocio.findUnique({ where: { id: input.negocioId }, select: { slug: true } })
  if (!negocio) return fail(404, "Negocio no encontrado.", "NEGOCIO_NO_ENCONTRADO")
  return { ok: true, slug: segmentoSeguro(negocio.slug) }
}

/** Una imagen NUEVA asociada por un empleado tiene que estar en la carpeta de productos de su negocio. */
async function imagenPropiaDelNegocio(db: Db | Tx, negocioId: string, url: string | null): Promise<boolean> {
  if (!url) return true
  const negocio = await db.negocio.findUnique({ where: { id: negocioId }, select: { slug: true } })
  return Boolean(negocio && imagenEnCarpetaDeProductos(url, segmentoSeguro(negocio.slug)))
}
const IMAGEN_AJENA = fail(400, "Esa imagen no pertenece a los productos de este negocio. Subila desde el formulario.", "IMAGEN_AJENA")

/** Edición: cada campo exige su permiso; stock nunca. Variantes existentes: nombre / código (editar) y precio (precios). */
export async function editarProductoEmpleado(db: Db, input: { negocioId: string; empleadoId: string; productoId: string; body: unknown }) {
  const { negocioId, empleadoId, productoId } = input
  const p = await permisosCatalogo(db, negocioId, empleadoId)
  if (!p.vigente) return SIN_PERMISO
  const b = (input.body && typeof input.body === "object" ? input.body : {}) as Record<string, unknown>
  // El stock de un producto existente nunca se modifica desde el catálogo (tampoco con el permiso de stock inicial).
  if ("stockCantidad" in b || "controlStock" in b || "stockMinimo" in b || "stockInicial" in b || "eliminado" in b) return fail(403, "El stock y la baja de productos no se modifican desde el catálogo del empleado.", "STOCK_NO_PERMITIDO")
  if (Array.isArray(b.variantes) && (b.variantes as unknown[]).some((v) => v && typeof v === "object" && ("stockInicial" in v || "stockCantidad" in v || "controlStock" in v || "stockMinimo" in v))) return STOCK_NO_PERMITIDO
  // T7-F4: agregar variantes es un alta → idempotente por clave (reintentos, doble toque, simultáneos).
  const conNuevas = Array.isArray(b.variantesNuevas) && (b.variantesNuevas as unknown[]).length > 0
  const idempotencyKey = conNuevas ? claveIdempotencia(b.idempotencyKey) : null
  if (conNuevas && !idempotencyKey) return CLAVE_REQUERIDA
  const huella = conNuevas ? huellaAlta({ empleadoId, operacion: "ALTA_VARIANTES", productoId, body: b }) : ""
  if (idempotencyKey) {
    const previa = await altaPrevia(db, negocioId, idempotencyKey, huella)
    if (previa.estado === "CLAVE_REUTILIZADA") return CLAVE_REUTILIZADA
    if (previa.estado === "REPETIDA") return { ok: true as const, value: { productoId: previa.productoId, repetido: true } }
  }
  const descriptivos = ["nombre", "categoria", "codigoBarras", "marca", "unidadMedida", "imagenUrl"].filter((k) => k in b)
  const variantes = Array.isArray(b.variantes) ? (b.variantes as Array<Record<string, unknown>>).slice(0, 100) : []
  if ((descriptivos.length || variantes.some((v) => "nombre" in v || "codigoBarras" in v)) && !p.editar) return fail(403, "No tenés permiso para editar datos del producto.", "EDITAR_SIN_PERMISO")
  if (("precio" in b || variantes.some((v) => "precio" in v)) && !p.precios) return fail(403, "No tenés permiso para modificar precios de venta.", "PRECIO_SIN_PERMISO")
  if ("costo" in b && !p.costos) return fail(403, "No tenés permiso para modificar costos.", "COSTO_SIN_PERMISO")
  const actual = await db.producto.findFirst({ where: { id: productoId, negocioId, eliminado: false }, select: { id: true, codigoBarras: true, precio: true, costo: true, imagenUrl: true, controlStock: true, stockCantidad: true, variantes: { select: { id: true, codigoBarras: true } } } })
  if (!actual) return fail(404, "Producto no encontrado.", "PRODUCTO_NO_ENCONTRADO")
  const data: Record<string, unknown> = {}
  if ("nombre" in b) { const n = texto(b.nombre, 160); if (!n) return fail(400, "El nombre es obligatorio.", "NOMBRE_REQUERIDO"); data.nombre = n }
  // La categoría se resuelve dentro de la transacción (equivalente existente o nueva, sin duplicados).
  if ("categoria" in b) data.categoria = SIN_CATEGORIA
  if ("marca" in b) data.marca = texto(b.marca, 80) || null
  if ("unidadMedida" in b) { if (!isValidUnidadMedida(b.unidadMedida)) return fail(400, "Unidad de medida inválida.", "UNIDAD_INVALIDA"); data.unidadMedida = b.unidadMedida }
  if ("imagenUrl" in b) {
    const img = validateOptionalImageUrl(b.imagenUrl)
    if (!img.ok) return fail(400, img.error, "IMAGEN_INVALIDA")
    // Quitar la foto o dejar la que ya tenía siempre se puede; una foto NUEVA tiene que ser de este negocio.
    if (img.value && img.value !== actual.imagenUrl && !(await imagenPropiaDelNegocio(db, negocioId, img.value))) return IMAGEN_AJENA
    data.imagenUrl = img.value
  }
  const claims: BarcodeClaim[] = []
  if ("codigoBarras" in b) {
    const cb = normalizeBarcodeForStorage(b.codigoBarras)
    if (!cb.ok) return fail(400, cb.error, "CODIGO_INVALIDO")
    data.codigoBarras = cb.value
    if (cb.value && barcodeLookupKey(cb.value) !== barcodeLookupKey(actual.codigoBarras)) claims.push({ code: cb.value, exclude: { productoId } })
  }
  if ("precio" in b) { if (!precioValido(b.precio)) return fail(400, "El precio debe ser mayor a 0.", "PRECIO_INVALIDO"); data.precio = b.precio; data.stock = true }
  if ("costo" in b) { if (!costoValido(b.costo)) return fail(400, "El costo no es válido.", "COSTO_INVALIDO"); data.costo = b.costo }
  const cambiosVariantes: Array<{ id: string; data: Record<string, unknown> }> = []
  const variantesIds = new Set(actual.variantes.map((v) => v.id))
  for (const v of variantes) {
    if (typeof v.id !== "string" || !variantesIds.has(v.id)) return fail(400, "Esa variante no es de este producto.", "VARIANTE_INVALIDA")
    const d: Record<string, unknown> = {}
    if ("nombre" in v) { const n = texto(v.nombre, 80); if (!n) return fail(400, "La variante necesita un nombre.", "VARIANTE_INVALIDA"); d.nombre = n }
    if ("codigoBarras" in v) {
      const cb = normalizeBarcodeForStorage(v.codigoBarras)
      if (!cb.ok) return fail(400, cb.error, "CODIGO_INVALIDO")
      d.codigoBarras = cb.value
      const previo = actual.variantes.find((x) => x.id === v.id)?.codigoBarras ?? null
      if (cb.value && barcodeLookupKey(cb.value) !== barcodeLookupKey(previo)) claims.push({ code: cb.value, exclude: { varianteId: v.id } })
    }
    if ("precio" in v) { if (!precioValido(v.precio)) return fail(400, "El precio debe ser mayor a 0.", "PRECIO_INVALIDO"); d.precio = v.precio }
    if (Object.keys(d).length) cambiosVariantes.push({ id: v.id, data: d })
  }
  // T7-F4: variantes NUEVAS sobre un producto existente (nombre y código con permiso de editar; precio con permiso de
  // precios; sin precio queda «sin precio» y Caja no la vende; stock inicial de CADA variante nueva con el permiso
  // «Cargar stock inicial»). Las variantes anteriores y su stock no se tocan.
  const rawNuevas = Array.isArray(b.variantesNuevas) ? (b.variantesNuevas as unknown[]).slice(0, 50) : []
  if (rawNuevas.length && !p.editar) return fail(403, "No tenés permiso para editar datos del producto.", "EDITAR_SIN_PERMISO")
  const leidas = leerVariantesNuevas(rawNuevas, p)
  if (!leidas.ok) return leidas
  const nuevas = leidas.value
  for (const v of nuevas) if (v.codigoBarras) claims.push({ code: v.codigoBarras })
  const stockEnNuevas = nuevas.some((v) => v.stockInicial)
  // Pasar de producto simple a producto con variantes sólo si no cambia ningún dato de inventario ni de ventas: un
  // producto que controla stock, que ya se vendió o que tiene pedidos reservando stock lo convierte el dueño.
  const conversion = nuevas.length > 0 && actual.variantes.length === 0
  if (conversion) {
    if (actual.controlStock || actual.stockCantidad !== 0) return fail(409, "Este producto controla stock como producto simple: pasarlo a variantes cambiaría su inventario. Pedile al dueño que lo convierta desde Inventario.", "CONVERSION_A_VARIANTES_NO_PERMITIDA")
    const [ventas, reservas] = await Promise.all([
      db.ventaItem.count({ where: { productoId } }),
      contarReservasActivasProducto(db, { negocioId, productoId }),
    ])
    if (ventas || reservas) return fail(409, "Este producto ya tiene ventas o pedidos como producto simple. Pedile al dueño que lo convierta a variantes desde Inventario.", "CONVERSION_A_VARIANTES_NO_PERMITIDA")
  }
  if (!Object.keys(data).length && !cambiosVariantes.length && !nuevas.length) return fail(400, "No hay cambios para guardar.", "SIN_CAMBIOS")
  const tocaPrecio = "precio" in data || cambiosVariantes.some((c) => "precio" in c.data)
  if (tocaPrecio && (await db.etiquetaPrecio.count({ where: { negocioId, productoId, estado: "PENDIENTE" } }))) {
    return ETIQUETA_PENDIENTE
  }
  const actor = { tipo: "EMPLEADO" as const, id: empleadoId }
  try {
  const r = await runBarcodeGuardedWrite(db, { negocioId, claims }, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "empleados" WHERE "id" = ${empleadoId} AND "negocioId" = ${negocioId} FOR SHARE`
    const ahora = await permisosCatalogo(tx, negocioId, empleadoId)
    const tocaDatos = descriptivos.length > 0 || variantes.some((v) => "nombre" in v || "codigoBarras" in v) || nuevas.length > 0
    const preciaNuevas = nuevas.some((v) => v.precio > 0)
    if (!ahora.vigente || (tocaDatos && !ahora.editar) || ((tocaPrecio || preciaNuevas) && !ahora.precios) || ("costo" in data && !ahora.costos) || (stockEnNuevas && !ahora.stockInicial)) throw new CatalogoError(SIN_PERMISO)
    if (idempotencyKey) {
      const yaHecha = await altaPrevia(tx, negocioId, idempotencyKey, huella)
      if (yaHecha.estado !== "NUEVA") return yaHecha
    }
    if ("categoria" in b) {
      const cat = await resolverCategoriaProducto(tx, negocioId, b.categoria)
      if (!cat.ok) throw new CatalogoError(fail(400, cat.error, "CATEGORIA_INVALIDA"))
      data.categoria = cat.categoria
    }
    // El precio pasa por el historial de activaciones (protege las ventas ya iniciadas) a nombre del empleado.
    if (Object.keys(data).length) await conPrecioDeCatalogoEnTx(tx, { negocioId, productoId, varianteId: null }, () => tx.producto.update({ where: { id: productoId }, data }), actor, { etiquetas: tocaPrecio && "precio" in data ? "RECHAZAR" : "NINGUNA", alRechazarEtiqueta: () => { throw new CatalogoError(ETIQUETA_PENDIENTE) } })
    for (const c of cambiosVariantes) await conPrecioDeCatalogoEnTx(tx, { negocioId, productoId, varianteId: c.id }, () => tx.productoVariante.update({ where: { id: c.id }, data: c.data }), actor, { etiquetas: tocaPrecio && "precio" in c.data ? "RECHAZAR" : "NINGUNA", alRechazarEtiqueta: () => { throw new CatalogoError(ETIQUETA_PENDIENTE) } })
    const creadas: Array<{ id: string; nombre: string; precio: number }> = []
    if (conversion) {
      // Revalidado bajo la misma transacción: nadie vendió, reservó ni activó stock mientras tanto.
      const prod = await tx.producto.findUnique({ where: { id: productoId }, select: { controlStock: true, stockCantidad: true, _count: { select: { variantes: true, ventaItems: true } } } })
      const reservas = await contarReservasActivasProducto(tx, { negocioId, productoId })
      if (!prod || prod.controlStock || prod.stockCantidad !== 0 || prod._count.variantes > 0 || prod._count.ventaItems > 0 || reservas > 0) throw new CatalogoError(fail(409, "El producto cambió mientras lo editabas. Volvé a abrirlo.", "CONVERSION_A_VARIANTES_NO_PERMITIDA"))
    }
    const conStock: Array<{ id: string; stock: StockInicial }> = []
    for (const v of nuevas) {
      // Stock en 0 y control según su carga inicial; la cantidad entra por la autoridad R3A más abajo.
      const creada = await tx.productoVariante.create({ data: { productoId, nombre: v.nombre, codigoBarras: v.codigoBarras, precio: v.precio, controlStock: Boolean(v.stockInicial), stockCantidad: 0, stockMinimo: v.stockInicial?.stockMinimo ?? 0 }, select: { id: true, nombre: true, precio: true } })
      creadas.push(creada)
      if (v.stockInicial) conStock.push({ id: creada.id, stock: v.stockInicial })
    }
    // Igual que el alta: si alguna variante quedó sin precio el producto no se ofrece online hasta tenerlo.
    if (conversion && nuevas.some((v) => v.precio <= 0)) await tx.producto.update({ where: { id: productoId }, data: { stock: false } })
    if (idempotencyKey) {
      const alta = await registrarAlta(tx, { negocioId, empleadoId, idempotencyKey, operacion: "ALTA_VARIANTES", huella, productoId, resultado: { variantes: creadas.map((c) => c.id) } })
      for (const c of conStock) await registrarCargaInicial(tx, { negocioId, empleadoId, altaId: alta.id, productoId, productoVarianteId: c.id, stock: c.stock })
    }
    await auditLogWithClient(tx, { userId: empleadoId, userType: "empleado", accion: tocaPrecio ? "producto.precio_cambiado" : "producto.modificado", recurso: "producto", recursoId: productoId, detalle: { negocioId, campos: Object.keys(data), variantes: cambiosVariantes.map((c) => ({ id: c.id, campos: Object.keys(c.data) })), ...(creadas.length ? { variantesNuevas: creadas, conversionAVariantes: conversion } : {}), ...("precio" in data ? { precioAnterior: actual.precio, precioNuevo: data.precio } : {}), ...("costo" in data ? { costoAnterior: actual.costo, costoNuevo: data.costo } : {}), origen: "CATALOGO_EMPLEADO" } })
    for (const c of creadas) await auditLogWithClient(tx, { userId: empleadoId, userType: "empleado", accion: "producto.variante_creada", recurso: "producto", recursoId: productoId, detalle: { negocioId, varianteId: c.id, nombre: c.nombre, precio: c.precio || null, origen: "CATALOGO_EMPLEADO" } })
    return { estado: "HECHA" as const }
  })
  if (r.estado === "CLAVE_REUTILIZADA") return CLAVE_REUTILIZADA
  if (r.estado === "REPETIDA") return { ok: true as const, value: { productoId: r.productoId, repetido: true } }
  return { ok: true as const, value: { productoId, repetido: false } }
  } catch (error) {
    if (error instanceof StockInicialError) return fail(409, error.mensaje, "STOCK_INICIAL_NO_PERMITIDO")
    // Igual que el alta: un reintento simultáneo que choca con su propio código o con la clave repite el resultado.
    if (!idempotencyKey || (!esChoqueDeClave(error) && !(error instanceof BarcodeDuplicateError))) throw error
    const ganadora = await altaPrevia(db, negocioId, idempotencyKey, huella)
    if (ganadora.estado === "REPETIDA") return { ok: true as const, value: { productoId: ganadora.productoId, repetido: true } }
    if (ganadora.estado === "CLAVE_REUTILIZADA") return CLAVE_REUTILIZADA
    throw error
  }
}

/** Dueño: quién creó y quién modificó por última vez el producto (auditoría). */
export async function autoriaProducto(db: Db, negocioId: string, productoId: string) {
  const prod = await db.producto.findFirst({ where: { id: productoId, negocioId }, select: { id: true, createdAt: true } })
  if (!prod) return null
  const eventos = await db.auditLog.findMany({ where: { recurso: "producto", recursoId: productoId, accion: { in: ["producto.creado", "producto.modificado", "producto.precio_cambiado"] } }, orderBy: { fecha: "asc" }, select: { accion: true, userType: true, userId: true, fecha: true } })
  const ids = [...new Set(eventos.filter((e) => e.userType === "empleado").map((e) => e.userId))]
  const nombres = await mapaNombresVisibles(db, negocioId, ids)
  const quien = (e: { userType: string; userId: string }) => (e.userType === "empleado" ? nombres.get(e.userId) ?? "Empleado" : "Dueño")
  const alta = eventos.find((e) => e.accion === "producto.creado")
  const mods = eventos.filter((e) => e.accion !== "producto.creado")
  return {
    creado: alta ? { por: quien(alta), fecha: alta.fecha } : { por: null, fecha: prod.createdAt },
    ultimaModificacion: mods.length ? { por: quien(mods[mods.length - 1]), fecha: mods[mods.length - 1].fecha } : null,
    historial: eventos.slice(-20).reverse().map((e) => ({ accion: e.accion, por: quien(e), fecha: e.fecha })),
  }
}

// ---------- permisos (dueño) ----------
export async function listarPermisosCatalogo(db: Db, negocioId: string) {
  const empleados = await db.empleado.findMany({ where: { negocioId, activo: true, eliminado: false }, select: { id: true, ...EMPLEADO_NOMBRE_SELECT, catalogoHasta: true, catalogoCrear: true, catalogoEditar: true, catalogoProveedores: true, catalogoPrecios: true, catalogoCostos: true, catalogoImportar: true, catalogoStockInicial: true } })
  // Nombre visible (regla única de identidad) y orden por ese nombre; el id y los permisos son siempre los de la fila.
  return empleados
    .map((e) => ({ e, nombre: nombreVisibleEmpleado(e) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es") || a.e.id.localeCompare(b.e.id))
    .map(({ e, nombre }) => ({ id: e.id, nombre, hasta: e.catalogoHasta, vigente: Boolean(e.catalogoHasta && e.catalogoHasta.getTime() > Date.now()), crear: e.catalogoCrear, editar: e.catalogoEditar, proveedores: e.catalogoProveedores, precios: e.catalogoPrecios, costos: e.catalogoCostos, importar: e.catalogoImportar, stockInicial: e.catalogoStockInicial }))
}

/** body: { empleadoId, hasta (ISO) | null (revocar), crear, editar, proveedores, precios, costos, importar, stockInicial } */
export async function guardarPermisosCatalogo(db: Db, negocioId: string, body: unknown) {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  if (typeof b.empleadoId !== "string") return fail(400, "Falta el empleado.", "EMPLEADO_REQUERIDO")
  let hasta: Date | null = null
  if (b.hasta !== null && b.hasta !== undefined) {
    hasta = new Date(String(b.hasta))
    if (Number.isNaN(hasta.getTime())) return fail(400, "Fecha de vencimiento inválida.", "VENCIMIENTO_INVALIDO")
    if (hasta.getTime() <= Date.now()) return fail(400, "El vencimiento tiene que ser futuro (para quitar el acceso usá «Revocar»).", "VENCIMIENTO_INVALIDO")
    if (hasta.getTime() > Date.now() + 366 * 24 * 3600_000) return fail(400, "El plazo máximo es de un año.", "VENCIMIENTO_INVALIDO")
  }
  const flags = { catalogoCrear: b.crear === true, catalogoEditar: b.editar === true, catalogoProveedores: b.proveedores === true, catalogoPrecios: b.precios === true, catalogoCostos: b.costos === true, catalogoImportar: b.importar === true, catalogoStockInicial: b.stockInicial === true }
  return db.$transaction(async (tx) => {
    const e = await tx.empleado.findFirst({ where: { id: b.empleadoId as string, negocioId, eliminado: false }, select: { id: true, catalogoHasta: true, catalogoCrear: true, catalogoEditar: true, catalogoProveedores: true, catalogoPrecios: true, catalogoCostos: true, catalogoImportar: true, catalogoStockInicial: true } })
    if (!e) return fail(404, "Empleado no encontrado.", "EMPLEADO_NO_ENCONTRADO")
    const despues = hasta ? { catalogoHasta: hasta, ...flags } : { catalogoHasta: null, catalogoCrear: false, catalogoEditar: false, catalogoProveedores: false, catalogoPrecios: false, catalogoCostos: false, catalogoImportar: false, catalogoStockInicial: false }
    await tx.empleado.update({ where: { id: e.id }, data: despues })
    await auditLogWithClient(tx, { userId: negocioId, userType: "negocio", accion: hasta ? "empleado.permiso_catalogo" : "empleado.permiso_catalogo_revocado", recurso: "empleado", recursoId: e.id, detalle: { negocioId, empleadoId: e.id, antes: e, despues } })
    return { ok: true as const, value: { vigente: Boolean(hasta) } }
  })
}
