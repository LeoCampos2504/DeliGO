"use client"

// ============================================
// T7-F4 — Selector de categoría con búsqueda (dueño y empleado)
// ============================================
// Muestra las categorías del negocio, filtra mientras se escribe y permite crear una nueva desde el mismo formulario.
// Una categoría escrita que equivale a una existente (mayúsculas, espacios, acentos) se convierte en la EXISTENTE con
// su grafía, así no se crean duplicados. El servidor vuelve a resolver la equivalencia al guardar (autoridad).

import { useId, useMemo, useState } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { cleanCategoryLabel, findEquivalentCategory, normalizeCategoryKey, SIN_CATEGORIA } from "@/lib/category-normalization"

/** Valor a guardar para lo que escribió el usuario: la categoría existente equivalente o el texto limpio (nueva). */
export function resolverCategoriaEscrita(categorias: readonly string[], texto: string): { categoria: string; nueva: boolean } {
  const limpio = cleanCategoryLabel(texto)
  if (!limpio || normalizeCategoryKey(limpio) === normalizeCategoryKey(SIN_CATEGORIA)) return { categoria: SIN_CATEGORIA, nueva: false }
  const existente = findEquivalentCategory([...categorias], limpio)
  return existente ? { categoria: existente, nueva: false } : { categoria: limpio, nueva: true }
}

export function CategoriaSelector({
  id,
  value,
  onChange,
  categorias,
  puedeCrear,
  disabled,
  className,
}: {
  id?: string
  value: string
  onChange: (categoria: string) => void
  categorias: readonly string[]
  puedeCrear: boolean
  disabled?: boolean
  className?: string
}) {
  const listaId = useId()
  const [texto, setTexto] = useState(value === SIN_CATEGORIA ? "" : value)
  const [abierto, setAbierto] = useState(false)
  const clave = normalizeCategoryKey(texto)
  const coincidencias = useMemo(
    () => categorias.filter((c) => c !== SIN_CATEGORIA && (!clave || normalizeCategoryKey(c).includes(clave))).slice(0, 8),
    [categorias, clave]
  )
  const resuelta = resolverCategoriaEscrita(categorias, texto)
  const elegir = (categoria: string) => {
    setTexto(categoria === SIN_CATEGORIA ? "" : categoria)
    onChange(categoria)
    setAbierto(false)
  }
  const confirmarTexto = () => {
    if (!texto.trim()) return elegir(SIN_CATEGORIA)
    if (resuelta.nueva && !puedeCrear) {
      setTexto(value === SIN_CATEGORIA ? "" : value)
      return setAbierto(false)
    }
    elegir(resuelta.categoria)
  }
  return (
    <div className={cn("relative", className)}>
      <Input
        id={id}
        role="combobox"
        aria-expanded={abierto}
        aria-controls={listaId}
        aria-autocomplete="list"
        autoComplete="off"
        disabled={disabled}
        placeholder={puedeCrear ? "Buscar o crear categoría…" : "Buscar categoría…"}
        value={texto}
        onFocus={() => setAbierto(true)}
        onChange={(e) => {
          setTexto(e.target.value)
          setAbierto(true)
        }}
        onKeyDown={(e) => {
          // Enter confirma la categoría y nunca envía ni cierra el formulario.
          if (e.key === "Enter") {
            e.preventDefault()
            confirmarTexto()
          } else if (e.key === "Escape") {
            setAbierto(false)
          }
        }}
        onBlur={() => window.setTimeout(confirmarTexto, 120)}
        className="h-11 rounded-xl"
        data-testid="categoria-selector"
      />
      {abierto && !disabled && (
        <ul id={listaId} role="listbox" className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border bg-popover p-1 text-sm shadow-md">
          <li role="option" aria-selected={value === SIN_CATEGORIA}>
            <button type="button" className="w-full rounded-lg px-3 py-2 text-left text-muted-foreground hover:bg-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(SIN_CATEGORIA)}>
              Sin categoría
            </button>
          </li>
          {coincidencias.map((c) => (
            <li key={c} role="option" aria-selected={normalizeCategoryKey(c) === normalizeCategoryKey(value)}>
              <button type="button" className="w-full rounded-lg px-3 py-2 text-left hover:bg-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(c)}>
                {c}
              </button>
            </li>
          ))}
          {texto.trim() && resuelta.nueva && puedeCrear && (
            <li role="option" aria-selected={false}>
              <button type="button" className="w-full rounded-lg px-3 py-2 text-left font-medium text-primary hover:bg-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(resuelta.categoria)} data-testid="categoria-crear">
                Crear «{resuelta.categoria}»
              </button>
            </li>
          )}
          {texto.trim() && resuelta.nueva && !puedeCrear && <li className="px-3 py-2 text-xs text-muted-foreground">No existe esa categoría.</li>}
        </ul>
      )}
    </div>
  )
}
