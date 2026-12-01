/// <reference types="bun-types" />
// ============================================
// T7-F4 — permiso «Cargar stock inicial», idempotencia de altas y restricciones de base (PostgreSQL efímero)
// ============================================
import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { conOrigenAuditoria, fijarOrigenAuditoria } from "@/lib/audit"
import { crearProductoEmpleado, editarProductoEmpleado, estadoAltaEmpleado, guardarPermisosCatalogo, listarPermisosCatalogo, permisosCatalogo } from "@/lib/catalogo-empleado-service"
import { MOTIVO_STOCK_INICIAL } from "@/lib/catalogo-stock-inicial"

setDefaultTimeout(180_000)
if (!process.env.DELIGO_TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.DELIGO_TEST_DATABASE_URL || process.env.DELIGO_ENVIRONMENT !== "TESTING" || process.env.DELIGO_EPHEMERAL_TEST_DB !== "1") throw new Error("T7-F4 requiere PostgreSQL efímero declarado")

const UNA_HORA = () => new Date(Date.now() + 3600_000)
async function negocio() {
  const id = randomUUID()
  return db.negocio.create({ data: { slug: `t7f4s-${id}`, nombre: `T7F4S ${id}`, usuario: `t7f4s-${id}`, email: `t7f4s-${id}@example.test`, password: "fixture", rubro: "negocio", aprobado: true } })
}
async function empleado(negocioId: string, p: { crear?: boolean; editar?: boolean; precios?: boolean; costos?: boolean; stock?: boolean } = {}) {
  return db.empleado.create({ data: { negocioId, nombre: "Empleado stock", codigo: randomUUID().slice(0, 8), catalogoHasta: UNA_HORA(), catalogoCrear: p.crear ?? true, catalogoEditar: p.editar ?? true, catalogoPrecios: p.precios ?? false, catalogoCostos: p.costos ?? false, catalogoStockInicial: p.stock ?? true } })
}
const clave = () => randomUUID()
const conteos = async (negocioId: string) => ({
  productos: await db.producto.count({ where: { negocioId } }),
  variantes: await db.productoVariante.count({ where: { producto: { negocioId } } }),
  movimientos: await db.movimientoInventario.count({ where: { negocioId } }),
  cargas: await db.cargaStockInicial.count({ where: { negocioId } }),
  altas: await db.altaCatalogoEmpleado.count({ where: { negocioId } }),
})
const VACIO = { productos: 0, variantes: 0, movimientos: 0, cargas: 0, altas: 0 }

describe("T7-F4 — permiso «Cargar stock inicial»", () => {
  test("desactivado por defecto; el dueño lo otorga aparte y la revocación lo apaga", async () => {
    const a = await negocio()
    const e = await db.empleado.create({ data: { negocioId: a.id, nombre: "Nuevo", codigo: randomUUID().slice(0, 8) } })
    expect(e.catalogoStockInicial).toBe(false)
    const conCatalogo = await db.empleado.create({ data: { negocioId: a.id, nombre: "Catálogo", codigo: randomUUID().slice(0, 8), catalogoHasta: UNA_HORA(), catalogoCrear: true } })
    expect((await permisosCatalogo(db, a.id, conCatalogo.id)).stockInicial).toBe(false)
    expect((await guardarPermisosCatalogo(db, a.id, { empleadoId: conCatalogo.id, hasta: UNA_HORA().toISOString(), crear: true, stockInicial: true })).ok).toBe(true)
    expect((await permisosCatalogo(db, a.id, conCatalogo.id)).stockInicial).toBe(true)
    expect((await listarPermisosCatalogo(db, a.id)).find((x) => x.id === conCatalogo.id)?.stockInicial).toBe(true)
    expect((await guardarPermisosCatalogo(db, a.id, { empleadoId: conCatalogo.id, hasta: null })).ok).toBe(true)
    expect((await db.empleado.findUniqueOrThrow({ where: { id: conCatalogo.id } })).catalogoStockInicial).toBe(false)
  })

  test("solicitudes manipuladas sin permiso: rechazadas sin crear nada", async () => {
    const a = await negocio()
    const sinStock = await empleado(a.id, { stock: false })
    const soloStock = await empleado(a.id, { crear: false, editar: false, stock: true })
    const r1 = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: sinStock.id, body: { idempotencyKey: clave(), nombre: "X", stockInicial: { cantidad: 5 } } })
    expect(!r1.ok && r1.code).toBe("STOCK_INICIAL_SIN_PERMISO")
    const r2 = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: sinStock.id, body: { idempotencyKey: clave(), nombre: "X", variantes: [{ nombre: "A", stockInicial: { cantidad: 1 } }] } })
    expect(!r2.ok && r2.code).toBe("STOCK_INICIAL_SIN_PERMISO")
    const r3 = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: sinStock.id, body: { idempotencyKey: clave(), nombre: "X", stockCantidad: 5, controlStock: true } })
    expect(!r3.ok && r3.code).toBe("STOCK_NO_PERMITIDO")
    // Tener stock inicial no permite crear sin el permiso de crear.
    const r4 = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: soloStock.id, body: { idempotencyKey: clave(), nombre: "X", stockInicial: { cantidad: 5 } } })
    expect(!r4.ok && r4.code).toBe("CATALOGO_SIN_PERMISO")
    const r5 = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: sinStock.id, body: { nombre: "Sin clave" } })
    expect(!r5.ok && r5.code).toBe("IDEMPOTENCIA_REQUERIDA")
    expect(await conteos(a.id)).toEqual(VACIO)
  })

  test("valores inválidos y stock base con variantes: rechazados", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    for (const stockInicial of [{ cantidad: -1 }, { cantidad: "5" }, { cantidad: 1e12 }, { cantidad: 3, stockMinimo: -2 }, { cantidad: Number.NaN }, 7]) {
      const r = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "X", stockInicial } })
      expect(!r.ok && r.code).toBe("STOCK_INICIAL_INVALIDO")
    }
    const r = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "X", stockInicial: { cantidad: 2 }, variantes: [{ nombre: "A" }] } })
    expect(!r.ok && r.code).toBe("STOCK_INICIAL_INVALIDO")
    expect(await conteos(a.id)).toEqual(VACIO)
  })
})

describe("T7-F4 — alta con stock inicial por la autoridad R3A", () => {
  test("producto simple: controla stock, ENTRADA 0→20, mínimo 5, carga única y auditoría del empleado", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const r = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Yerba", unidadMedida: "unidad", stockInicial: { cantidad: 20, stockMinimo: 5 } } })
    if (!r.ok) throw new Error(r.code)
    const p = await db.producto.findUniqueOrThrow({ where: { id: r.value.producto.id } })
    expect([p.controlStock, p.stockCantidad, p.stockMinimo]).toEqual([true, 20, 5])
    const mov = await db.movimientoInventario.findFirstOrThrow({ where: { productoId: p.id } })
    expect([mov.tipo, mov.cantidad, mov.stockAntes, mov.stockDespues, mov.motivo, mov.productoVarianteId]).toEqual(["ENTRADA", 20, 0, 20, MOTIVO_STOCK_INICIAL, null])
    const carga = await db.cargaStockInicial.findFirstOrThrow({ where: { productoId: p.id } })
    expect([carga.clave, carga.cantidad, carga.stockMinimo, carga.empleadoId, carga.movimientoInventarioId, carga.origen, carga.terminalOperativaId]).toEqual([p.id, 20, 5, e.id, mov.id, "PERSONAL", null])
    const audit = await db.auditLog.findFirstOrThrow({ where: { recursoId: p.id, accion: "inventario.stock_inicial" } })
    expect([audit.userId, audit.userType]).toEqual([e.id, "empleado"])
    expect(await conteos(a.id)).toEqual({ productos: 1, variantes: 0, movimientos: 1, cargas: 1, altas: 1 })
  })

  test("variantes con cantidades distintas (Coca-Cola 20/15/10): cada una con su ENTRADA y su carga", async () => {
    const a = await negocio()
    const e = await empleado(a.id, { precios: true })
    const r = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Coca-Cola", variantes: [
      { nombre: "1,5 L", precio: 1500, stockInicial: { cantidad: 20, stockMinimo: 4 } },
      { nombre: "2 L", precio: 2000, stockInicial: { cantidad: 15 } },
      { nombre: "3 L", precio: 2800, stockInicial: { cantidad: 10, stockMinimo: 2 } },
    ] } })
    if (!r.ok) throw new Error(r.code)
    const p = await db.producto.findUniqueOrThrow({ where: { id: r.value.producto.id }, include: { variantes: { orderBy: { createdAt: "asc" } } } })
    expect(p.controlStock).toBe(false)
    expect(p.variantes.map((v) => [v.nombre, v.controlStock, v.stockCantidad, v.stockMinimo])).toEqual([["1,5 L", true, 20, 4], ["2 L", true, 15, 0], ["3 L", true, 10, 2]])
    const cargas = await db.cargaStockInicial.findMany({ where: { productoId: p.id } })
    expect(cargas.map((c) => c.clave).sort()).toEqual(p.variantes.map((v) => `${p.id}:${v.id}`).sort())
    expect(await db.movimientoInventario.count({ where: { productoId: p.id, tipo: "ENTRADA" } })).toBe(3)
  })

  test("stock cero: controla stock, sin movimiento, pero la carga inicial queda usada; sin control: nada de stock", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const cero = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Cero", stockInicial: { cantidad: 0, stockMinimo: 3 } } })
    const libre = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Libre" } })
    if (!cero.ok || !libre.ok) throw new Error("fixture")
    const pc = await db.producto.findUniqueOrThrow({ where: { id: cero.value.producto.id } })
    expect([pc.controlStock, pc.stockCantidad, pc.stockMinimo]).toEqual([true, 0, 3])
    expect((await db.cargaStockInicial.findFirstOrThrow({ where: { productoId: pc.id } })).movimientoInventarioId).toBeNull()
    const pl = await db.producto.findUniqueOrThrow({ where: { id: libre.value.producto.id } })
    expect([pl.controlStock, pl.stockCantidad]).toEqual([false, 0])
    expect(await db.cargaStockInicial.count({ where: { productoId: pl.id } })).toBe(0)
    expect(await db.movimientoInventario.count({ where: { negocioId: a.id } })).toBe(0)
    // Aunque el saldo sea 0, el empleado no puede «reinicializar» ni cambiar existencias de un producto existente.
    for (const body of [{ stockInicial: { cantidad: 9 } }, { stockCantidad: 9 }, { controlStock: false }, { stockMinimo: 1 }]) {
      const r = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: pc.id, body })
      expect(!r.ok && r.code).toBe("STOCK_NO_PERMITIDO")
    }
    expect((await db.producto.findUniqueOrThrow({ where: { id: pc.id } })).stockCantidad).toBe(0)
  })

  test("agregar una variante con stock a un producto existente: no toca las variantes anteriores", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const prod = await db.producto.create({ data: { negocioId: a.id, nombre: "Gaseosa", precio: 0, variantes: { create: [{ nombre: "500 ml", precio: 900, controlStock: true, stockCantidad: 7, stockMinimo: 1 }] } }, include: { variantes: true } })
    const r = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: prod.id, body: { idempotencyKey: clave(), variantesNuevas: [{ nombre: "1 L", stockInicial: { cantidad: 12, stockMinimo: 2 } }] } })
    expect(r.ok).toBe(true)
    const vs = await db.productoVariante.findMany({ where: { productoId: prod.id }, orderBy: { createdAt: "asc" } })
    expect(vs.map((v) => [v.nombre, v.controlStock, v.stockCantidad, v.stockMinimo])).toEqual([["500 ml", true, 7, 1], ["1 L", true, 12, 2]])
    expect(await db.movimientoInventario.count({ where: { productoId: prod.id } })).toBe(1)
    // Stock en una variante EXISTENTE: rechazado.
    const r2 = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: prod.id, body: { variantes: [{ id: prod.variantes[0].id, stockInicial: { cantidad: 3 } }] } })
    expect(!r2.ok && r2.code).toBe("STOCK_NO_PERMITIDO")
    // Variante nueva con stock sin el permiso: rechazada.
    const sinStock = await empleado(a.id, { stock: false })
    const r3 = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: sinStock.id, productoId: prod.id, body: { idempotencyKey: clave(), variantesNuevas: [{ nombre: "2 L", stockInicial: { cantidad: 3 } }] } })
    expect(!r3.ok && r3.code).toBe("STOCK_INICIAL_SIN_PERMISO")
    expect(await db.productoVariante.count({ where: { productoId: prod.id } })).toBe(2)
  })
})

describe("T7-F4 — idempotencia: reintentos, concurrencia y reutilización de claves", () => {
  test("reintentos del alta con y sin stock: mismo producto, sin duplicar ni sumar stock", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    for (const extra of [{ stockInicial: { cantidad: 20 } }, {}]) {
      const body = { idempotencyKey: clave(), nombre: `Reintento ${JSON.stringify(extra)}`, ...extra }
      const r1 = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body })
      const r2 = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { ...body } })
      if (!r1.ok || !r2.ok) throw new Error("fixture")
      expect(r2.value.producto.id).toBe(r1.value.producto.id)
      expect([r1.value.repetido, r2.value.repetido]).toEqual([false, true])
    }
    expect(await conteos(a.id)).toEqual({ productos: 2, variantes: 0, movimientos: 1, cargas: 1, altas: 2 })
    expect((await db.producto.findFirstOrThrow({ where: { negocioId: a.id, controlStock: true } })).stockCantidad).toBe(20)
  })

  test("reintento al agregar variantes: una sola variante y una sola carga", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const prod = await db.producto.create({ data: { negocioId: a.id, nombre: "Agua", precio: 0, variantes: { create: [{ nombre: "500 ml", precio: 500 }] } } })
    const body = { idempotencyKey: clave(), variantesNuevas: [{ nombre: "2 L", stockInicial: { cantidad: 6 } }] }
    expect((await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: prod.id, body })).ok).toBe(true)
    const r = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: prod.id, body: { ...body } })
    expect(r.ok && r.value.repetido).toBe(true)
    expect(await db.productoVariante.count({ where: { productoId: prod.id } })).toBe(2)
    expect(await db.cargaStockInicial.count({ where: { productoId: prod.id } })).toBe(1)
  })

  test("doble toque / pedidos simultáneos con la misma clave: un solo producto, todos ven el mismo resultado", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const body = { idempotencyKey: clave(), nombre: "Simultáneo", stockInicial: { cantidad: 8 } }
    const rs = await Promise.all([0, 1, 2, 3].map(() => crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { ...body } })))
    const ids = new Set(rs.map((r) => (r.ok ? r.value.producto.id : `fallo:${r.code}`)))
    expect(ids.size).toBe(1)
    expect([...ids][0]).not.toStartWith("fallo:")
    expect(await conteos(a.id)).toEqual({ productos: 1, variantes: 0, movimientos: 1, cargas: 1, altas: 1 })
    expect((await db.producto.findFirstOrThrow({ where: { negocioId: a.id } })).stockCantidad).toBe(8)
  })

  test("la misma clave con otro contenido (u otro empleado) se rechaza sin ejecutar nada", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const otro = await empleado(a.id)
    const k = clave()
    expect((await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: k, nombre: "Original", stockInicial: { cantidad: 4 } } })).ok).toBe(true)
    const distinto = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: k, nombre: "Original", stockInicial: { cantidad: 40 } } })
    expect(!distinto.ok && distinto.code).toBe("IDEMPOTENCIA_REUTILIZADA")
    const ajeno = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: otro.id, body: { idempotencyKey: k, nombre: "Original", stockInicial: { cantidad: 4 } } })
    expect(!ajeno.ok && ajeno.code).toBe("IDEMPOTENCIA_REUTILIZADA")
    expect(await conteos(a.id)).toEqual({ productos: 1, variantes: 0, movimientos: 1, cargas: 1, altas: 1 })
  })
})

describe("T7-F4 — reintentos simultáneos con códigos de barras (hallazgo A)", () => {
  test("cuatro altas simultáneas con la misma clave y código: un solo producto y ningún falso «código duplicado»", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const body = { idempotencyKey: clave(), nombre: "Con código", codigoBarras: "0779000111", stockInicial: { cantidad: 3 } }
    const rs = await Promise.all([0, 1, 2, 3].map(() => crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { ...body } }).catch((err: Error) => ({ ok: false as const, code: err.name }))))
    expect(rs.map((r) => (r.ok ? "ok" : r.code))).toEqual(["ok", "ok", "ok", "ok"])
    expect(new Set(rs.map((r) => (r.ok ? r.value.producto.id : ""))).size).toBe(1)
    expect(await conteos(a.id)).toEqual({ productos: 1, variantes: 0, movimientos: 1, cargas: 1, altas: 1 })
  })

  test("cuatro altas simultáneas con variantes con códigos: una sola alta, sin falsos conflictos", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const body = { idempotencyKey: clave(), nombre: "Gaseosa", variantes: [{ nombre: "1 L", codigoBarras: "0779000221" }, { nombre: "2 L", codigoBarras: "0779000222", stockInicial: { cantidad: 6 } }] }
    const rs = await Promise.all([0, 1, 2, 3].map(() => crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { ...body } }).catch((err: Error) => ({ ok: false as const, code: err.name }))))
    expect(rs.map((r) => (r.ok ? "ok" : r.code))).toEqual(["ok", "ok", "ok", "ok"])
    expect(await conteos(a.id)).toEqual({ productos: 1, variantes: 2, movimientos: 1, cargas: 1, altas: 1 })
  })

  test("reintentos simultáneos al agregar una variante con código: una sola variante; otro pedido con ese código sigue rechazado", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const prod = await db.producto.create({ data: { negocioId: a.id, nombre: "Agua", precio: 0, variantes: { create: [{ nombre: "500 ml", precio: 500 }] } } })
    const body = { idempotencyKey: clave(), variantesNuevas: [{ nombre: "2 L", codigoBarras: "0779000333" }] }
    const rs = await Promise.all([0, 1, 2, 3].map(() => editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: prod.id, body: { ...body } }).catch((err: Error) => ({ ok: false as const, code: err.name }))))
    expect(rs.map((r) => (r.ok ? "ok" : r.code))).toEqual(["ok", "ok", "ok", "ok"])
    expect(await db.productoVariante.count({ where: { productoId: prod.id } })).toBe(2)
    // Un pedido realmente distinto (otra clave) con ese código: conflicto real.
    await expect(editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: prod.id, body: { idempotencyKey: clave(), variantesNuevas: [{ nombre: "Otra", codigoBarras: "0779000333" }] } })).rejects.toMatchObject({ name: "BarcodeDuplicateError" })
    await expect(crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Otro", codigoBarras: "0779000333" } })).rejects.toMatchObject({ name: "BarcodeDuplicateError" })
    expect(await db.productoVariante.count({ where: { productoId: prod.id } })).toBe(2)
  })
})

describe("T7-F4 — estado de un alta previa tras perder la respuesta (hallazgo B)", () => {
  test("alta guardada + permiso vencido: el reintento se rechaza, pero el estado consultable la muestra REGISTRADA sin crear nada", async () => {
    const a = await negocio()
    const b = await negocio()
    const e = await empleado(a.id)
    const otro = await empleado(a.id)
    const k = clave()
    const r = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: k, nombre: "Perdida", stockInicial: { cantidad: 2 } } })
    if (!r.ok) throw new Error(r.code)
    await db.empleado.update({ where: { id: e.id }, data: { catalogoHasta: new Date(Date.now() - 1000) } })
    const reintento = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: k, nombre: "Perdida", stockInicial: { cantidad: 2 } } })
    expect(!reintento.ok && reintento.code).toBe("CATALOGO_SIN_PERMISO") // sin permiso no se ejecuta nada nuevo
    expect(await estadoAltaEmpleado(db, { negocioId: a.id, empleadoId: e.id, idempotencyKey: k })).toEqual({ estado: "REGISTRADA", productoId: r.value.producto.id, operacion: "ALTA_PRODUCTO" })
    // Aislamiento: otro empleado, otro negocio o una clave desconocida no ven nada.
    expect((await estadoAltaEmpleado(db, { negocioId: a.id, empleadoId: otro.id, idempotencyKey: k })).estado).toBe("NO_REGISTRADA")
    expect((await estadoAltaEmpleado(db, { negocioId: b.id, empleadoId: e.id, idempotencyKey: k })).estado).toBe("NO_REGISTRADA")
    expect((await estadoAltaEmpleado(db, { negocioId: a.id, empleadoId: e.id, idempotencyKey: clave() })).estado).toBe("NO_REGISTRADA")
    expect((await estadoAltaEmpleado(db, { negocioId: a.id, empleadoId: e.id, idempotencyKey: "corta" })).estado).toBe("CLAVE_INVALIDA")
    expect(await conteos(a.id)).toEqual({ productos: 1, variantes: 0, movimientos: 1, cargas: 1, altas: 1 })
  })
})

describe("T7-F4 — restricciones de base, rollback, permisos, aislamiento y auditoría", () => {
  test("la base impide una segunda carga del mismo producto (también sin variante: clave nunca NULL) y claves incoherentes", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const r = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Único", stockInicial: { cantidad: 1 } } })
    if (!r.ok) throw new Error(r.code)
    const alta = await db.altaCatalogoEmpleado.findFirstOrThrow({ where: { productoId: r.value.producto.id } })
    const base = { negocioId: a.id, productoId: r.value.producto.id, empleadoId: e.id, altaId: alta.id, cantidad: 5, origen: "PERSONAL" }
    // Una PrismaPromise se ejecuta recién al esperarla: se envuelve en una función async para el matcher.
    const insertar = (data: typeof base & { clave: string }) => expect((async () => db.cargaStockInicial.create({ data }))()).rejects.toThrow()
    await insertar({ ...base, clave: r.value.producto.id }) // segunda carga del producto sin variantes (UNIQUE negocioId+clave)
    await insertar({ ...base, clave: "otra-cosa" }) // clave que no corresponde al producto (CHECK)
    await insertar({ ...base, clave: r.value.producto.id, cantidad: -1 }) // cantidad negativa (CHECK)
    expect(await db.cargaStockInicial.count({ where: { productoId: r.value.producto.id } })).toBe(1)
    // Origen TERMINAL sin terminal ni identificación (CHECK de origen), sobre un producto que todavía no tiene carga.
    const otro = await db.producto.create({ data: { negocioId: a.id, nombre: "Otro", precio: 1 } })
    await insertar({ ...base, productoId: otro.id, clave: otro.id, origen: "TERMINAL" })
    expect(await db.cargaStockInicial.count({ where: { productoId: otro.id } })).toBe(0)
  })

  test("evidencia histórica: baja lógica, eliminación física del producto y baja del empleado no borran cargas ni altas", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const r = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Evidencia", variantes: [{ nombre: "A", stockInicial: { cantidad: 4 } }] } })
    if (!r.ok) throw new Error(r.code)
    const id = r.value.producto.id
    await db.producto.update({ where: { id }, data: { eliminado: true } }) // baja ordinaria (lógica)
    await db.empleado.update({ where: { id: e.id }, data: { activo: false, eliminado: true } })
    expect(await db.cargaStockInicial.count({ where: { productoId: id } })).toBe(1)
    await db.producto.delete({ where: { id } }) // eliminación física (DELETE del dueño): el movimiento se va con el producto
    const carga = await db.cargaStockInicial.findFirstOrThrow({ where: { productoId: id } })
    expect([carga.cantidad, carga.empleadoId, carga.movimientoInventarioId]).toEqual([4, e.id, null])
    expect(await db.altaCatalogoEmpleado.count({ where: { productoId: id } })).toBe(1)
    expect(await db.auditLog.count({ where: { recursoId: id, accion: "inventario.stock_inicial" } })).toBe(1)
  })

  test("rollback completo: si falla la carga inicial no queda producto, variante, movimiento, alta ni auditoría", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION t7f4_falla_carga() RETURNS trigger AS $$ BEGIN IF NEW.cantidad = 13 THEN RAISE EXCEPTION 'falla simulada'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
    await db.$executeRawUnsafe(`CREATE TRIGGER t7f4_falla_carga BEFORE INSERT ON "cargas_stock_inicial" FOR EACH ROW EXECUTE FUNCTION t7f4_falla_carga()`)
    try {
      await expect(crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Falla", variantes: [{ nombre: "A", stockInicial: { cantidad: 5 } }, { nombre: "B", stockInicial: { cantidad: 13 } }] } })).rejects.toThrow()
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS t7f4_falla_carga ON "cargas_stock_inicial"`)
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS t7f4_falla_carga()`)
    }
    expect(await conteos(a.id)).toEqual(VACIO)
    expect(await db.auditLog.count({ where: { userId: e.id } })).toBe(0)
  })

  test("permisos vencidos o revocados y aislamiento entre negocios", async () => {
    const a = await negocio()
    const b = await negocio()
    const e = await empleado(a.id)
    const prodB = await db.producto.create({ data: { negocioId: b.id, nombre: "Ajeno", precio: 1, variantes: { create: [{ nombre: "X", precio: 1 }] } } })
    const ajeno = await editarProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, productoId: prodB.id, body: { idempotencyKey: clave(), variantesNuevas: [{ nombre: "Y", stockInicial: { cantidad: 3 } }] } })
    expect(!ajeno.ok && ajeno.status).toBe(404)
    expect(await conteos(b.id)).toMatchObject({ variantes: 1, movimientos: 0, cargas: 0 })
    await db.empleado.update({ where: { id: e.id }, data: { catalogoStockInicial: false } })
    const revocado = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "R", stockInicial: { cantidad: 3 } } })
    expect(!revocado.ok && revocado.code).toBe("STOCK_INICIAL_SIN_PERMISO")
    await db.empleado.update({ where: { id: e.id }, data: { catalogoStockInicial: true, catalogoHasta: new Date(Date.now() - 1000) } })
    const vencido = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "V", stockInicial: { cantidad: 3 } } })
    expect(!vencido.ok && vencido.code).toBe("CATALOGO_SIN_PERMISO")
    expect(await conteos(a.id)).toEqual(VACIO)
  })

  test("independencia de precios y costos: stock inicial sin precio ni costo; precio/costo siguen exigiendo su permiso", async () => {
    const a = await negocio()
    const e = await empleado(a.id, { precios: false, costos: false })
    const ok = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Sin precio", stockInicial: { cantidad: 2 } } })
    expect(ok.ok && ok.value.sinPrecio).toBe(true)
    const precio = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "P", precio: 10, stockInicial: { cantidad: 2 } } })
    expect(!precio.ok && precio.code).toBe("PRECIO_SIN_PERMISO")
    const costo = await crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "C", costo: 5, stockInicial: { cantidad: 2 } } })
    expect(!costo.ok && costo.code).toBe("COSTO_SIN_PERMISO")
    expect(await conteos(a.id)).toMatchObject({ productos: 1, cargas: 1 })
  })

  test("auditoría desde la terminal: la carga guarda terminal e identificación y la auditoría su origen", async () => {
    const a = await negocio()
    const e = await empleado(a.id)
    const enTerminal = conOrigenAuditoria(async () => {
      fijarOrigenAuditoria({ tipo: "terminal", terminalOperativaId: "terminal-t7f4", identificacionId: "identificacion-t7f4" })
      return crearProductoEmpleado(db, { negocioId: a.id, empleadoId: e.id, body: { idempotencyKey: clave(), nombre: "Terminal", stockInicial: { cantidad: 3 } } })
    })
    const r = await enTerminal()
    if (!r.ok) throw new Error(r.code)
    const carga = await db.cargaStockInicial.findFirstOrThrow({ where: { productoId: r.value.producto.id } })
    expect([carga.origen, carga.terminalOperativaId, carga.identificacionId, carga.empleadoId]).toEqual(["TERMINAL", "terminal-t7f4", "identificacion-t7f4", e.id])
    const audit = await db.auditLog.findFirstOrThrow({ where: { recursoId: r.value.producto.id, accion: "inventario.stock_inicial" } })
    expect(audit.userId).toBe(e.id)
    expect(String(audit.detalle)).toContain('"identificacionId":"identificacion-t7f4"')
  })
})
