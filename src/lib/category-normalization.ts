// P2-T47-R1: autoridad compartida y mínima para tratar nombres de
// categoría (Agregado.categoria / Ingrediente.categoria / categorías de
// catálogo) como equivalentes cuando sólo difieren en mayúsculas/
// minúsculas o espacios. Nunca normaliza los datos guardados — sólo
// agrupamiento/comparación en memoria, del lado del cliente.

/**
 * Clave de comparación de un nombre de categoría: ignora mayúsculas, espacios al inicio/fin, espacios consecutivos y
 * acentos/diéresis (T7-F4: «Bebidas», « bebidas », «BEBIDAS» y «Bébidas» son la misma categoría).
 */
export function normalizeCategoryKey(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase()
}

/** Texto visible de una categoría escrita a mano: sin espacios sobrantes (nunca cambia mayúsculas ni acentos). */
export function cleanCategoryLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

/**
 * Busca, dentro de una lista de categorías existentes, una que sea
 * equivalente (misma clave normalizada) a `candidate`. Devuelve el
 * string EXISTENTE (nunca `candidate`) para que el llamador reutilice
 * la grafía ya persistida en vez de introducir una variante nueva.
 */
export function findEquivalentCategory(categories: string[], candidate: string): string | undefined {
  const key = normalizeCategoryKey(candidate)
  return categories.find((category) => normalizeCategoryKey(category) === key)
}

/** Valor canónico para un producto sin categoría asignada (Producto.categoria @default). */
export const SIN_CATEGORIA = "Sin Categoria"

// P2-T56-R2B-F1: un filtro de categoría (Inventario/Caja) debe comparar
// case/espacio-insensible, igual que el resto de esta autoridad — de lo
// contrario un producto legacy con una grafía distinta a la categoría
// administrada (p. ej. "bebidas" vs "Bebidas") desaparece silenciosamente
// del filtro aunque ya se haya reconciliado visualmente en el mismo pill
// vía mergeManagedCategories.
export function matchesCategoryFilter(productCategoria: string, filterCategoria: string): boolean {
  return normalizeCategoryKey(productCategoria) === normalizeCategoryKey(filterCategoria)
}

// P2-T56-R2B: merges the negocio's managed category list (Negocio.categorias,
// persisted order = the order the merchant chose) with whatever category
// strings actually appear on its products, so a legacy/orphaned
// Producto.categoria value (created before R2B, or left behind by a direct
// data change) never disappears from the filter/selector — same
// reconciliation products-tab.tsx already does for Restaurante/Ropa
// (CATALOG-CATEGORY-PILL-REORDER-R1), but case/space-insensitive so it
// doesn't double-list "Bebidas" and "bebidas" as two separate options.
export function mergeManagedCategories(
  managed: readonly string[],
  productCategorias: readonly string[]
): string[] {
  const result: string[] = []
  const seenKeys = new Set<string>()

  for (const category of managed) {
    if (!category) continue
    const key = normalizeCategoryKey(category)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    result.push(category)
  }

  for (const category of productCategorias) {
    if (!category || category === "Sin Categoria") continue
    const key = normalizeCategoryKey(category)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    result.push(category)
  }

  return result
}

export interface NormalizedCategoryGroup<T> {
  /** Primer label no vacío (trimmed) visto para este grupo — nunca se reescribe. */
  label: string
  items: T[]
}

/**
 * Agrupa `items` por una categoría case/espacio-insensible, preservando
 * el primer label no vacío encontrado como texto visible del grupo y
 * sin perder ningún item (categorías equivalentes con distinta grafía
 * se consolidan en un único grupo). El orden de los grupos es el orden
 * de primera aparición, igual que el `Map` que reemplaza.
 */
export function groupByNormalizedCategory<T>(
  items: readonly T[],
  getCategoria: (item: T) => string | null | undefined,
  fallbackLabel: string
): NormalizedCategoryGroup<T>[] {
  const order: string[] = []
  const groups = new Map<string, NormalizedCategoryGroup<T>>()

  for (const item of items) {
    const raw = (getCategoria(item) || "").trim()
    const label = raw || fallbackLabel
    const key = normalizeCategoryKey(label)

    let group = groups.get(key)
    if (!group) {
      group = { label, items: [] }
      groups.set(key, group)
      order.push(key)
    }
    group.items.push(item)
  }

  return order.map((key) => groups.get(key)!)
}
