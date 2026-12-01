// ============================================
// T7-F4 — Categoría de un producto: reutilizar la existente equivalente, nunca crear duplicados
// ============================================
// Conjunto de categorías del negocio = las administradas por el dueño (Negocio.categorias, su orden) + las que ya usan
// sus productos (mergeManagedCategories, la misma autoridad que Inventario y Caja). Dueño y empleados comparten ese
// conjunto; nunca se mezcla con otros negocios. Si la categoría escrita equivale (mayúsculas, espacios, acentos) a una
// existente, se usa la EXISTENTE con su grafía; si no existe, es una categoría nueva del producto (aparece en el
// conjunto apenas se guarda). Nunca renombra, fusiona ni mueve categorías ni productos existentes, y nunca reescribe
// Negocio.categorias (eso sigue siendo sólo del dueño, con su administrador de categorías).

import type { Prisma, PrismaClient } from "@prisma/client"
import { cleanCategoryLabel, findEquivalentCategory, mergeManagedCategories, SIN_CATEGORIA } from "@/lib/category-normalization"

type Reader = PrismaClient | Prisma.TransactionClient
export const MAX_LARGO_CATEGORIA = 60

function parseLista(raw: unknown): string[] {
  if (typeof raw !== "string") return []
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
  } catch {
    return []
  }
}

/** Categorías del negocio (administradas + usadas por sus productos activos), sin equivalentes repetidas. */
export async function categoriasDelNegocio(db: Reader, negocioId: string): Promise<string[]> {
  const [negocio, usadas] = await Promise.all([
    db.negocio.findUnique({ where: { id: negocioId }, select: { categorias: true } }),
    db.producto.groupBy({ by: ["categoria"], where: { negocioId, eliminado: false } }),
  ])
  return mergeManagedCategories(parseLista(negocio?.categorias), usadas.map((u) => u.categoria))
}

export type CategoriaResuelta = { ok: true; categoria: string; nueva: boolean } | { ok: false; error: string }

/**
 * Resuelve la categoría a guardar. Dentro de la transacción de escritura del producto: un candado por negocio
 * serializa dos altas simultáneas de la misma categoría nueva («bebidas» y «Bebidas») para que la segunda reutilice
 * la primera.
 */
export async function resolverCategoriaProducto(tx: Prisma.TransactionClient, negocioId: string, candidato: unknown): Promise<CategoriaResuelta> {
  const texto = typeof candidato === "string" ? cleanCategoryLabel(candidato) : ""
  if (!texto) return { ok: true, categoria: SIN_CATEGORIA, nueva: false }
  if (texto.length > MAX_LARGO_CATEGORIA) return { ok: false, error: `El nombre de la categoría es demasiado largo (máximo ${MAX_LARGO_CATEGORIA} caracteres).` }
  if (findEquivalentCategory([SIN_CATEGORIA], texto)) return { ok: true, categoria: SIN_CATEGORIA, nueva: false }
  // $executeRaw: pg_advisory_xact_lock devuelve void (igual que barcode-uniqueness).
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`deligo:categorias:${negocioId}`}, 0))`
  const existente = findEquivalentCategory(await categoriasDelNegocio(tx, negocioId), texto)
  return existente ? { ok: true, categoria: existente, nueva: false } : { ok: true, categoria: texto, nueva: true }
}
