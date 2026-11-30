"use client"

// ============================================
// F10-C2b — DeliGO Operaciones: «Recibir mercadería» (cajero, mobile-first)
// ============================================
// El contenido vive en RecibirMercaderia (components/business/caja-recepciones-cajero.tsx), compartido con
// la terminal de Caja (T7-F2). Esta página sólo resuelve el negocio, la navegación personal y el acceso
// perdido exactamente como antes: 401 → ingresar; área perdida → mi panel; otro → mensaje.

import { useCallback } from "react"
import { useParams, useRouter } from "next/navigation"
import { useOperativoNav } from "@/components/operativo/use-operativo-nav"
import { RecibirMercaderia } from "@/components/business/caja-recepciones-cajero"

export default function RecibirMercaderiaPage() {
  const { slug } = useParams<{ slug: string }>()
  const router = useRouter()
  const nav = useOperativoNav()
  const onAccesoPerdido = useCallback((status?: number, estado?: string) => {
    if (status === 401 || estado === "sin_sesion") { router.replace(nav.loginHref); return true }
    if (estado === "area_no_habilitada") { router.replace(nav.homeHref); return true }
    return false
  }, [router, nav.loginHref, nav.homeHref])
  return <RecibirMercaderia slug={slug} volverHref={`${nav.homeHref}/${encodeURIComponent(slug)}/caja`} onAccesoPerdido={onAccesoPerdido} />
}
