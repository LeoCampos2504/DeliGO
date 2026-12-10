"use client"

import { Suspense, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Skeleton } from "@/components/ui/skeleton"
import { WrongRoleNotice } from "@/components/shared/wrong-role-notice"
import { SeccionMisPedidos, usePestanaMisPedidos } from "@/components/pedidos-invitado/seccion-mis-pedidos"
import { useHydrated } from "@/hooks/use-hydrated"
import { useAuthStore } from "@/store/auth-store"
import { useNavStore } from "@/store/nav-store"

// T7-F19-C2 (D-C2-2): sección completa «Mis pedidos» sin autenticación obligatoria.
// - Cuenta cliente: la sección vive en la pestaña «Pedidos» de `/cliente` (un solo lugar). Se fija esa
//   pestaña y la sub-pestaña pedida, y se reemplaza la URL por `/cliente`.
// - Sin cuenta: la sección completa con la pestaña Invitado.
// - Sesión de otro rol: el mismo aviso que `/cliente`.

function MisPedidos() {
  const hydrated = useHydrated()
  const user = useAuthStore((s) => s.user)
  const router = useRouter()
  const pestana = useSearchParams().get("pestana")
  const esCliente = user?.type === "cliente"

  useEffect(() => {
    if (!hydrated || !esCliente) return
    usePestanaMisPedidos.getState().solicitar(pestana === "invitado" ? "invitado" : pestana === "cuenta" ? "cuenta" : null)
    useNavStore.getState().setActiveTab("pedidos")
    router.replace("/cliente")
  }, [hydrated, esCliente, pestana, router])

  if (!hydrated || esCliente) return <Skeleton className="h-40 m-4 rounded-2xl" />
  if (user) return <WrongRoleNotice expectedRole="cliente" currentType={user.type} />
  return (
    <div className="min-h-dvh flex flex-col bg-background">
      <SeccionMisPedidos conCuenta={false} />
    </div>
  )
}

export default function MisPedidosPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 m-4 rounded-2xl" />}>
      <MisPedidos />
    </Suspense>
  )
}
