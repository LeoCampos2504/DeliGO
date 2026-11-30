"use client"

// ============================================
// Catálogo — «Productos» del empleado (celular primero)
// ============================================
// El contenido vive en CatalogoEmpleado (components/business/caja-catalogo-empleado.tsx), compartido con la
// terminal de Caja (T7-F2). Esta página resuelve el negocio y la navegación personal exactamente como antes.

import { useCallback } from "react"
import { useParams, useRouter } from "next/navigation"
import { useOperativoNav } from "@/components/operativo/use-operativo-nav"
import { CatalogoEmpleado } from "@/components/business/caja-catalogo-empleado"

export default function CatalogoEmpleadoPage() {
  const { slug } = useParams<{ slug: string }>()
  const router = useRouter()
  const nav = useOperativoNav()
  const onSinSesion = useCallback(() => router.replace(nav.loginHref), [router, nav.loginHref])
  return (
    <CatalogoEmpleado
      slug={slug}
      volverHref={`${nav.homeHref}/${encodeURIComponent(slug)}/caja`}
      importarHref={`${nav.homeHref}/${encodeURIComponent(slug)}/productos/importar`}
      onSinSesion={onSinSesion}
    />
  )
}
