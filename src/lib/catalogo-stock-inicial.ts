// ============================================
// T7-F4 — Catálogo de empleados: idempotencia de altas y stock inicial
// ============================================
// Idempotencia (AltaCatalogoEmpleado): cada alta de producto o de variantes nuevas hecha por un empleado lleva una
// clave por envío. La clave es única por negocio; la huella (empleado + operación + producto + contenido) decide si un
// reintento es el MISMO pedido (se devuelve el resultado guardado sin crear nada) o una reutilización de la clave para
// otro contenido (se rechaza). La fila se inserta dentro de la transacción del alta, así que dos pedidos simultáneos
// con la misma clave nunca crean dos productos: el segundo choca con la restricción única y repite el resultado.
//
// Stock inicial (CargaStockInicial): sólo en el ALTA de un producto simple o de una variante nueva, con el permiso
// «Cargar stock inicial». La cantidad entra por la autoridad R3A (planificarMovimientoManual + registrarMovimientoManual,
// ENTRADA) en la misma transacción que crea el producto/variante; nunca se escribe stockCantidad por fuera. UNIQUE
// (negocioId, clave) — clave = productoId | productoId:varianteId, nunca NULL — impide una segunda carga inicial.

import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { auditLogWithClient, origenAuditoriaActual } from "@/lib/audit"
import { planificarMovimientoManual, registrarMovimientoManual } from "@/lib/stock-lifecycle"

type Tx = Prisma.TransactionClient
type Reader = Pick<Tx, "altaCatalogoEmpleado">

export type OperacionAlta = "ALTA_PRODUCTO" | "ALTA_VARIANTES"
export type StockInicial = { cantidad: number; stockMinimo: number }
export const MOTIVO_STOCK_INICIAL = "Stock inicial (catálogo del empleado)"
const MAXIMO = 1e9

/** Clave de idempotencia aceptada: 8 a 128 caracteres seguros (p. ej. un UUID generado por el navegador). */
export function claveIdempotencia(v: unknown): string | null {
  return typeof v === "string" && /^[A-Za-z0-9_:-]{8,128}$/.test(v) ? v : null
}

const numeroValido = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < MAXIMO

/** `stockInicial` de la solicitud: ausente → null; si viene, cantidad y mínimo finitos, ≥ 0 y razonables. */
export function leerStockInicial(raw: unknown): { ok: true; value: StockInicial | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "El stock inicial no es válido." }
  const r = raw as Record<string, unknown>
  if (!numeroValido(r.cantidad)) return { ok: false, error: "La cantidad inicial tiene que ser un número mayor o igual a 0." }
  const minimo = r.stockMinimo === undefined || r.stockMinimo === null ? 0 : r.stockMinimo
  if (!numeroValido(minimo)) return { ok: false, error: "El stock mínimo tiene que ser un número mayor o igual a 0." }
  return { ok: true, value: { cantidad: r.cantidad, stockMinimo: minimo } }
}

function canonico(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonico)
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v as Record<string, unknown>).filter((k) => k !== "idempotencyKey").sort().map((k) => [k, canonico((v as Record<string, unknown>)[k])]))
  }
  return v
}

/** Huella de la solicitud: empleado + operación + producto (si es sobre uno existente) + contenido sin la clave. */
export function huellaAlta(p: { empleadoId: string; operacion: OperacionAlta; productoId: string | null; body: unknown }): string {
  const c = JSON.stringify({ e: p.empleadoId, o: p.operacion, p: p.productoId, b: canonico(p.body) })
  return createHash("sha256").update(`T7-F4-ALTA\n${c}`).digest("hex")
}

export type AltaPrevia = { estado: "NUEVA" } | { estado: "REPETIDA"; productoId: string; resultado: Record<string, unknown> } | { estado: "CLAVE_REUTILIZADA" }

/** ¿Ya existe un alta con esta clave en el negocio? Mismo contenido → repetir; otro contenido → rechazar. */
export async function altaPrevia(db: Reader, negocioId: string, idempotencyKey: string, huella: string): Promise<AltaPrevia> {
  const previa = await db.altaCatalogoEmpleado.findUnique({ where: { negocioId_idempotencyKey: { negocioId, idempotencyKey } }, select: { huella: true, productoId: true, resultado: true } })
  if (!previa) return { estado: "NUEVA" }
  if (previa.huella !== huella) return { estado: "CLAVE_REUTILIZADA" }
  let resultado: Record<string, unknown> = {}
  try { resultado = JSON.parse(previa.resultado) as Record<string, unknown> } catch { resultado = {} }
  return { estado: "REPETIDA", productoId: previa.productoId, resultado }
}

/** ¿El error es el choque de la restricción única de la clave (otro pedido con la misma clave ganó la carrera)? */
export function esChoqueDeClave(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false
  const target = (error.meta?.target ?? []) as unknown
  const campos = Array.isArray(target) ? target.map(String) : [String(target)]
  return campos.some((c) => c.includes("idempotencyKey") || c.includes("altas_catalogo_empleado"))
}

export async function registrarAlta(tx: Tx, p: { negocioId: string; empleadoId: string; idempotencyKey: string; operacion: OperacionAlta; huella: string; productoId: string; resultado: Record<string, unknown> }) {
  return tx.altaCatalogoEmpleado.create({ data: { negocioId: p.negocioId, empleadoId: p.empleadoId, idempotencyKey: p.idempotencyKey, operacion: p.operacion, huella: p.huella, productoId: p.productoId, resultado: JSON.stringify(p.resultado) }, select: { id: true } })
}

/** Origen real de la operación: la terminal (con su identificación) o la cuenta personal. */
function origenActual(): { origen: "PERSONAL" | "TERMINAL"; terminalOperativaId: string | null; identificacionId: string | null } {
  const o = origenAuditoriaActual()
  if (o && o.tipo === "terminal" && typeof o.terminalOperativaId === "string" && typeof o.identificacionId === "string") {
    return { origen: "TERMINAL", terminalOperativaId: o.terminalOperativaId, identificacionId: o.identificacionId }
  }
  return { origen: "PERSONAL", terminalOperativaId: null, identificacionId: null }
}

export class StockInicialError extends Error {
  constructor(public mensaje: string) {
    super(mensaje)
  }
}

/**
 * Carga inicial de un producto/variante RECIÉN creado en esta misma transacción. La cantidad entra por la autoridad
 * R3A (ENTRADA); 0 no genera movimiento pero ocupa la clave. Nunca se usa sobre stock existente: la restricción única
 * rechaza una segunda carga del mismo producto/variante.
 */
export async function registrarCargaInicial(tx: Tx, p: { negocioId: string; empleadoId: string; altaId: string; productoId: string; productoVarianteId: string | null; stock: StockInicial }) {
  const key = { productoId: p.productoId, productoVarianteId: p.productoVarianteId }
  let movimientoInventarioId: string | null = null
  let stockDespues = 0
  if (p.stock.cantidad > 0) {
    const plan = await planificarMovimientoManual(tx, { negocioId: p.negocioId, key, tipo: "ENTRADA", cantidad: p.stock.cantidad })
    if (plan.kind !== "apply" || plan.stockAntes !== 0) throw new StockInicialError("El stock inicial sólo se carga al crear el producto o la variante.")
    const r = await registrarMovimientoManual(tx, { negocioId: p.negocioId, key, tipo: "ENTRADA", cantidad: p.stock.cantidad, motivo: MOTIVO_STOCK_INICIAL, plan })
    movimientoInventarioId = r.movimiento.id
    stockDespues = plan.stockDespues
  }
  const origen = origenActual()
  const carga = await tx.cargaStockInicial.create({
    data: {
      negocioId: p.negocioId, productoId: p.productoId, productoVarianteId: p.productoVarianteId,
      clave: p.productoVarianteId ? `${p.productoId}:${p.productoVarianteId}` : p.productoId,
      empleadoId: p.empleadoId, altaId: p.altaId, cantidad: p.stock.cantidad, stockMinimo: p.stock.stockMinimo,
      movimientoInventarioId, ...origen,
    },
    select: { id: true },
  })
  await auditLogWithClient(tx, {
    userId: p.empleadoId, userType: "empleado", accion: "inventario.stock_inicial", recurso: "producto", recursoId: p.productoId,
    detalle: { negocioId: p.negocioId, productoVarianteId: p.productoVarianteId, cantidad: p.stock.cantidad, stockMinimo: p.stock.stockMinimo, stockDespues, movimientoInventarioId, cargaStockInicialId: carga.id, origenCatalogo: "CATALOGO_EMPLEADO" },
  })
  return { cargaId: carga.id, movimientoInventarioId }
}
