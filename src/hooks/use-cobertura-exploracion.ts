"use client"

import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import type { EstadoExploracion, ModoCobertura } from "@/lib/cobertura-comercial"
import { fetchExploracionEnLotes, redondearPuntoExploracion, type UbicacionExploracion } from "@/lib/cobertura-exploracion"

// ============================================
// DeliGO — Hook de exploración por cobertura comercial (T7-F18-B/C/D)
// ============================================
// - El modo se pide aparte (GET, sin datos) para decidir si se muestra el
//   selector: en OFF no se muestra nada y no se consulta ningún lote.
// - Los estados se piden por lotes con clave (punto redondeado + ids
//   ordenados). React Query guarda cada respuesta bajo SU clave: si la
//   localidad cambia rápido, una respuesta vieja nunca se aplica al punto
//   nuevo (mientras tanto, todo queda "desconocido" = visible, sin etiqueta).
// - Error de red/servidor = desconocido, nunca "fuera".

export function useModoCobertura() {
  const { data } = useQuery<ModoCobertura | null>({
    queryKey: ["cobertura-modo"],
    queryFn: async () => {
      try {
        const res = await fetch("/api/negocios/cobertura", { cache: "no-store" })
        if (!res.ok) return null
        const json = (await res.json()) as { modo?: ModoCobertura }
        return json.modo ?? null
      } catch {
        return null
      }
    },
    staleTime: 60_000,
  })
  return data ?? null
}

export function useCoberturaExploracion(params: { negocioIds: string[]; ubicacion: UbicacionExploracion | null; modo: ModoCobertura | null }) {
  const { negocioIds, ubicacion, modo } = params
  const ids = useMemo(() => [...new Set(negocioIds)].sort(), [negocioIds])
  const idsKey = ids.join(",")
  const punto = ubicacion ? redondearPuntoExploracion(ubicacion) : null
  const activo = !!punto && !!modo && modo !== "OFF" && ids.length > 0

  const { data, isLoading } = useQuery<Record<string, EstadoExploracion>>({
    queryKey: ["cobertura-exploracion", punto?.lat, punto?.lng, idsKey],
    queryFn: async () => {
      if (!punto) return {}
      const r = await fetchExploracionEnLotes(punto, ids)
      return r.estados
    },
    enabled: activo,
    staleTime: 30_000,
  })

  return useMemo(
    () => ({
      estados: activo ? (data ?? {}) : {},
      hayExploracion: !!ubicacion,
      cargando: activo && isLoading,
    }),
    [activo, data, ubicacion, isLoading]
  )
}
