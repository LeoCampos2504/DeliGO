import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { auditLog } from "@/lib/audit"
import type { Prisma } from "@prisma/client"
import { conPrecioDeCatalogoEnTx } from "@/lib/etiquetas-precio-service"
import { getUserFromToken, SESSION_COOKIE_NAME } from "@/lib/auth"
import { validateImageUrlArray, validateOptionalImageUrl } from "@/lib/resource-url"
import { safeErrorForLog } from "@/lib/log-safe-error"
import {
  readSharedOptionConfigList,
  readStringIdList,
  validateNegocioResourceOwnership,
} from "@/lib/access-control"
import { validateProductSectionsForSave } from "@/lib/product-own-sections"
import { isValidUnidadMedida } from "@/lib/inventario"
import { contarReservasActivasProducto } from "@/lib/stock-lifecycle"
import { barcodeLookupKey, normalizeBarcodeForStorage } from "@/lib/barcode"
import { mapBarcodeWriteError, runBarcodeGuardedWrite, type BarcodeClaim } from "@/lib/barcode-uniqueness"
import { resolverCategoriaProducto } from "@/lib/categorias-negocio"

// Helper to parse JSON fields safely
function safeParseJSON(value: unknown, fallback: unknown = []) {
  if (!value) return fallback
  if (typeof value === "string") {
    try {
      return JSON.parse(value)
    } catch {
      return fallback
    }
  }
  return value
}

// Helper to normalize opcionesCompartidasIds (old: string[], new: {id, obligatorio, maximo}[])
function normalizeOpcionesCompartidasIds(raw: unknown): Array<{ id: string; obligatorio: boolean; maximo: number }> {
  const parsed = safeParseJSON(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed.map((item: unknown) => {
    if (typeof item === "string") return { id: item, obligatorio: false, maximo: 0 }
    const obj = item as { id?: string; obligatorio?: boolean; maximo?: number }
    return { id: obj.id ?? "", obligatorio: obj.obligatorio ?? false, maximo: obj.maximo ?? 0 }
  }).filter((c) => c.id)
}

// PUT - Update a product
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
    if (!token) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 })
    }

    const user = await getUserFromToken(token)
    if (!user || user.type !== "negocio") {
      return NextResponse.json({ error: "Acceso denegado" }, { status: 403 })
    }

    const negocioId = user.id
    const { id } = await params

    // Verify ownership
    const existing = await db.producto.findUnique({ where: { id } })
    if (!existing || existing.negocioId !== negocioId) {
      return NextResponse.json(
        { error: "Producto no encontrado" },
        { status: 404 }
      )
    }

    const body = await req.json()
    const {
      nombre,
      precio,
      categoria,
      imagenUrl,
      imagenesExtra,
      stock,
      descuentoActivo,
      tipoDescuento,
      valorDescuento,
      descripcion,
      talles,
      colores,
      material,
      genero,
      secciones,
      agregadoIds,
      ingredienteIds,
      opcionesCompartidasIds,
      sku,
      codigoBarras,
      costo,
      marca,
      unidadMedida,
      controlStock,
      stockCantidad,
      stockMinimo,
      eliminado,
    } = body

    // Validation
    if (nombre !== undefined && !nombre?.trim()) {
      return NextResponse.json(
        { error: "El nombre es obligatorio" },
        { status: 400 }
      )
    }

    if (precio !== undefined && precio <= 0) {
      return NextResponse.json(
        { error: "El precio debe ser mayor a 0" },
        { status: 400 }
      )
    }

    if (Object.prototype.hasOwnProperty.call(body, "orden")) {
      return NextResponse.json(
        { error: "El orden se modifica únicamente desde el endpoint dedicado de reordenamiento" },
        { status: 400 }
      )
    }

    // Build update data
    const finalPrecio = precio !== undefined ? precio : existing.precio
    const finalDescuentoActivo = descuentoActivo !== undefined ? descuentoActivo : existing.descuentoActivo
    const finalTipoDescuento = tipoDescuento || existing.tipoDescuento
    const finalValorDescuento = valorDescuento !== undefined ? valorDescuento : existing.valorDescuento

    // Validate discount limits
    if (finalDescuentoActivo && finalValorDescuento > 0) {
      if (finalTipoDescuento === "porcentaje") {
        if (finalValorDescuento < 1 || finalValorDescuento > 100) {
          return NextResponse.json(
            { error: "El descuento por porcentaje debe estar entre 1% y 100%" },
            { status: 400 }
          )
        }
      } else {
        if (finalValorDescuento >= finalPrecio) {
          return NextResponse.json(
            { error: "El descuento en monto no puede ser igual o superior al precio del producto" },
            { status: 400 }
          )
        }
      }
    }

    // Calculate precioPromo if descuentoActivo
    let precioPromo: number | null = null
    if (finalDescuentoActivo && finalValorDescuento > 0) {
      if (finalTipoDescuento === "porcentaje") {
        precioPromo = finalPrecio * (1 - finalValorDescuento / 100)
      } else {
        precioPromo = finalPrecio - finalValorDescuento
      }
      if (precioPromo < 0) precioPromo = 0
    }

    const updateData: Record<string, unknown> = {}

    if (nombre !== undefined) updateData.nombre = nombre.trim()
    if (precio !== undefined) updateData.precio = precio
    if (categoria !== undefined) updateData.categoria = categoria
    if (imagenUrl !== undefined) {
      const validImagenUrl = validateOptionalImageUrl(imagenUrl)
      if (!validImagenUrl.ok) return NextResponse.json({ error: validImagenUrl.error }, { status: 400 })
      updateData.imagenUrl = validImagenUrl.value
    }
    if (imagenesExtra !== undefined) {
      const validImagenesExtra = validateImageUrlArray(imagenesExtra)
      if (!validImagenesExtra.ok) return NextResponse.json({ error: validImagenesExtra.error }, { status: 400 })
      updateData.imagenesExtra = JSON.stringify(validImagenesExtra.value)
    }

    const validAgregadoIds = readStringIdList(agregadoIds, "agregadoIds")
    if (!validAgregadoIds.ok) {
      return NextResponse.json({ error: validAgregadoIds.error }, { status: 400 })
    }

    const validIngredienteIds = readStringIdList(ingredienteIds, "ingredienteIds")
    if (!validIngredienteIds.ok) {
      return NextResponse.json({ error: validIngredienteIds.error }, { status: 400 })
    }

    const validOpcionesCompartidasIds = readSharedOptionConfigList(
      opcionesCompartidasIds,
      "opcionesCompartidasIds"
    )
    if (!validOpcionesCompartidasIds.ok) {
      return NextResponse.json({ error: validOpcionesCompartidasIds.error }, { status: 400 })
    }

    const ownsCatalogRefs = await validateNegocioResourceOwnership(negocioId, {
      agregados: validAgregadoIds.ids,
      ingredientes: validIngredienteIds.ids,
      opcionesCompartidas: validOpcionesCompartidasIds.ids,
    })
    if (!ownsCatalogRefs) {
      return NextResponse.json({ error: "Sin acceso a este recurso" }, { status: 403 })
    }

    // P2-T56-R1 Inventario fields: same additive validation as POST.
    if (unidadMedida !== undefined && !isValidUnidadMedida(unidadMedida)) {
      return NextResponse.json({ error: "Unidad de medida inválida" }, { status: 400 })
    }
    if (costo !== undefined && costo !== null && (typeof costo !== "number" || !Number.isFinite(costo) || costo < 0)) {
      return NextResponse.json({ error: "El costo no puede ser negativo" }, { status: 400 })
    }
    if (stockMinimo !== undefined && (typeof stockMinimo !== "number" || !Number.isFinite(stockMinimo) || stockMinimo < 0)) {
      return NextResponse.json({ error: "El stock mínimo no puede ser negativo" }, { status: 400 })
    }
    // F9: same storage normalization as POST (trimmed string, never a number).
    let codigoBarrasValue: string | null = null
    if (codigoBarras !== undefined) {
      const validCodigoBarras = normalizeBarcodeForStorage(codigoBarras)
      if (!validCodigoBarras.ok) {
        return NextResponse.json({ error: validCodigoBarras.error }, { status: 400 })
      }
      codigoBarrasValue = validCodigoBarras.value
    }
    // stockCantidad is intentionally NOT accepted here — adjusting it must go
    // through POST /api/negocio/inventario/movimientos so every change stays
    // traced (section 11). This route can toggle controlStock/stockMinimo/
    // metadata, but never writes stockCantidad directly.

    // OWN-PRODUCT-OPTION-PRICES-R1 §50: reject a malformed/negative option
    // price outright rather than silently coercing it.
    let validSecciones: ReturnType<typeof validateProductSectionsForSave> | null = null
    if (secciones !== undefined) {
      validSecciones = validateProductSectionsForSave(secciones)
      if (!validSecciones.ok) {
        return NextResponse.json({ error: validSecciones.error }, { status: 400 })
      }
    }

    if (stock !== undefined) updateData.stock = stock
    if (descuentoActivo !== undefined) updateData.descuentoActivo = descuentoActivo
    if (tipoDescuento !== undefined) updateData.tipoDescuento = tipoDescuento
    if (valorDescuento !== undefined) updateData.valorDescuento = valorDescuento
    if (descripcion !== undefined) updateData.descripcion = descripcion || null
    if (talles !== undefined) updateData.talles = JSON.stringify(talles)
    if (colores !== undefined) updateData.colores = JSON.stringify(colores)
    if (material !== undefined) updateData.material = material
    if (genero !== undefined) updateData.genero = genero
    if (validSecciones && validSecciones.ok) updateData.secciones = JSON.stringify(validSecciones.value)
    if (opcionesCompartidasIds !== undefined) {
      updateData.opcionesCompartidasIds = JSON.stringify(validOpcionesCompartidasIds.configs)
    }
    if (sku !== undefined) updateData.sku = sku || null
    if (codigoBarras !== undefined) updateData.codigoBarras = codigoBarrasValue
    if (costo !== undefined) updateData.costo = costo === null ? null : costo
    if (marca !== undefined) updateData.marca = marca || null
    if (unidadMedida !== undefined) updateData.unidadMedida = unidadMedida
    if (controlStock !== undefined) updateData.controlStock = controlStock === true
    if (stockMinimo !== undefined) updateData.stockMinimo = stockMinimo
    // Activo/Inactivo (section 27): reuses the existing soft-delete flag —
    // an inactivated product keeps its full sale/order history intact and
    // simply stops appearing in the active catalog/Caja, same as it already
    // does for every other vertical's `eliminado` semantics.
    if (eliminado !== undefined) updateData.eliminado = eliminado === true

    // F9 (D3): claim a code only when this write INTRODUCES one — a changed
    // non-empty base code, or reactivating a deleted product (its codes and
    // its variants' codes re-enter the live set). Keeping the same code, or
    // editing anything else, never runs the guard, so historical duplicates
    // never block unrelated edits.
    const barcodeClaims: BarcodeClaim[] = []
    const reactivating = existing.eliminado && eliminado === false
    const finalCodigoBarras = codigoBarras !== undefined ? codigoBarrasValue : existing.codigoBarras
    if (
      finalCodigoBarras &&
      (reactivating || (codigoBarras !== undefined && barcodeLookupKey(codigoBarrasValue) !== barcodeLookupKey(existing.codigoBarras)))
    ) {
      barcodeClaims.push({ code: finalCodigoBarras, exclude: { productoId: id } })
    }
    if (reactivating) {
      const variantes = await db.productoVariante.findMany({ where: { productoId: id }, select: { id: true, codigoBarras: true } })
      for (const v of variantes) {
        if (v.codigoBarras && v.codigoBarras.trim()) barcodeClaims.push({ code: v.codigoBarras, exclude: { varianteId: v.id } })
      }
    }

    // Update product
    // F10-C2c: a price edited here is an immediate activation (history for sales already started) and replaces a
    // pending shelf-label price of this product — same transaction as the update.
    const actualizarConPrecio = async (tx: Prisma.TransactionClient) => {
      // T7-F4: una categoría equivalente a una existente (mayúsculas/espacios/acentos) reutiliza la existente.
      if (typeof categoria === "string") {
        const cat = await resolverCategoriaProducto(tx, negocioId, categoria)
        if (cat.ok) updateData.categoria = cat.categoria
      }
      return conPrecioDeCatalogoEnTx(tx, { negocioId, productoId: id, varianteId: null }, () => tx.producto.update({ where: { id }, data: updateData }), null, { etiquetas: "precio" in updateData ? "DUEÑO" : "NINGUNA" })
    }
    const producto = barcodeClaims.length > 0
      ? await runBarcodeGuardedWrite(db, { negocioId, claims: barcodeClaims }, (tx) => actualizarConPrecio(tx))
      : await db.$transaction((tx) => actualizarConPrecio(tx))

    // Sync agregadoIds (delete old, create new)
    if (agregadoIds !== undefined) {
      await db.productoAgregado.deleteMany({
        where: { productoId: id },
      })
      if (validAgregadoIds.ids.length > 0) {
        await db.productoAgregado.createMany({
          data: validAgregadoIds.ids.map((agregadoId) => ({
            productoId: id,
            agregadoId,
          })),
        })
      }
    }

    // Sync ingredienteIds (delete old, create new)
    if (ingredienteIds !== undefined) {
      await db.productoIngrediente.deleteMany({
        where: { productoId: id },
      })
      if (validIngredienteIds.ids.length > 0) {
        await db.productoIngrediente.createMany({
          data: validIngredienteIds.ids.map((ingredienteId) => ({
            productoId: id,
            ingredienteId,
          })),
        })
      }
    }

    // Update Promocion
    if (finalDescuentoActivo && precioPromo !== null) {
      const negocio = await db.negocio.findUnique({
        where: { id: negocioId },
        select: { slug: true, nombre: true },
      })

      await db.promocion.upsert({
        where: { productoId: id },
        update: {
          negocioId,
          negocioSlug: negocio?.slug || "",
          negocioNombre: negocio?.nombre || "",
          precioOriginal: finalPrecio,
          precioPromo,
          descuento: finalTipoDescuento === "porcentaje" ? `${finalValorDescuento}%` : `$${finalValorDescuento}`,
          activa: true,
        },
        create: {
          productoId: id,
          negocioId,
          negocioSlug: negocio?.slug || "",
          negocioNombre: negocio?.nombre || "",
          precioOriginal: finalPrecio,
          precioPromo,
          descuento: finalTipoDescuento === "porcentaje" ? `${finalValorDescuento}%` : `$${finalValorDescuento}`,
          activa: true,
        },
      })
    } else {
      // Deactivate promotion if discount is no longer active
      await db.promocion.updateMany({
        where: { productoId: id },
        data: { activa: false },
      })
    }

    // Fetch updated product with relations
    // Catálogo: el dueño también queda en la auditoría de modificaciones (quién creó / modificó cada producto).
    await auditLog({ userId: negocioId, userType: "negocio", accion: precio !== undefined && precio !== existing.precio ? "producto.precio_cambiado" : "producto.modificado", recurso: "producto", recursoId: id, detalle: { negocioId, campos: Object.keys(updateData) } })
    const updated = await db.producto.findUnique({
      where: { id },
      include: {
        agregados: { include: { agregado: true } },
        ingredientes: { include: { ingrediente: true } },
        variantes: { orderBy: { createdAt: "asc" } },
      },
    })

    return NextResponse.json({
      ...updated,
      talles: safeParseJSON(updated?.talles, []),
      colores: safeParseJSON(updated?.colores, []),
      secciones: safeParseJSON(updated?.secciones, []),
      recomendados: safeParseJSON(updated?.recomendados, []),
      imagenesExtra: safeParseJSON(updated?.imagenesExtra, []),
      opcionesCompartidasIds: normalizeOpcionesCompartidasIds(updated?.opcionesCompartidasIds),
      precioPromo,
    })
  } catch (error) {
    const barcodeError = mapBarcodeWriteError(error)
    if (barcodeError) return NextResponse.json(barcodeError.body, { status: barcodeError.status })
    console.error("Error updating producto:", safeErrorForLog(error))
    return NextResponse.json(
      { error: "Error al actualizar producto" },
      { status: 500 }
    )
  }
}

// DELETE - Delete a product
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
    if (!token) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 })
    }

    const user = await getUserFromToken(token)
    if (!user || user.type !== "negocio") {
      return NextResponse.json({ error: "Acceso denegado" }, { status: 403 })
    }

    const negocioId = user.id
    const { id } = await params

    // Verify ownership
    const existing = await db.producto.findUnique({ where: { id } })
    if (!existing || existing.negocioId !== negocioId) {
      return NextResponse.json(
        { error: "Producto no encontrado" },
        { status: 404 }
      )
    }

    // P2-T56-R3A-I2 (A0.1-8): una reserva ACTIVA nunca puede desaparecer en
    // silencio — mientras haya pedidos abiertos que reservaron este producto, el
    // borrado se rechaza. Las reservas históricas (CONSUMIDA/LIBERADA) no
    // bloquean: el FK SET NULL las conserva con productoId=null.
    const reservasActivas = await contarReservasActivasProducto(db, { negocioId, productoId: id })
    if (reservasActivas > 0) {
      return NextResponse.json(
        {
          error: "Este producto tiene pedidos abiertos que lo reservaron. Esperá a que se preparen o cancelen antes de eliminarlo.",
          code: "PRODUCT_HAS_ACTIVE_RESERVATIONS",
        },
        { status: 409 }
      )
    }

    // Delete related junction records first (cascade should handle this but be explicit)
    await db.productoAgregado.deleteMany({ where: { productoId: id } })
    await db.productoIngrediente.deleteMany({ where: { productoId: id } })
    await db.seccionProducto.deleteMany({ where: { productoId: id } })

    // Deactivate any promotions
    await db.promocion.updateMany({
      where: { productoId: id },
      data: { activa: false },
    })

    // Delete the product
    await db.producto.delete({ where: { id } })

    return NextResponse.json({ ok: true, message: "Producto eliminado" })
  } catch (error) {
    console.error("Error deleting producto:", safeErrorForLog(error))
    return NextResponse.json(
      { error: "Error al eliminar producto" },
      { status: 500 }
    )
  }
}
