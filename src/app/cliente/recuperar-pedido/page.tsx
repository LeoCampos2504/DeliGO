"use client"

import { useRouter } from "next/navigation"
import { Skeleton } from "@/components/ui/skeleton"
import { VolverMisPedidos } from "@/components/mis-pedidos/volver-mis-pedidos"
import { RecuperarPedidoInvitado } from "@/components/pedidos-invitado/recuperar-pedido"
import { WrongRoleNotice } from "@/components/shared/wrong-role-notice"
import { useHydrated } from "@/hooks/use-hydrated"
import { useAuthStore } from "@/store/auth-store"

// T7-F19-C5 (D-C5-2): recuperación con clave también desde una cuenta cliente abierta (sin vincular el pedido: eso es
// C6). La pestaña Invitado de «Mis pedidos» ofrece el mismo formulario; esta ruta cubre a quien todavía no tiene
// pedidos invitados en este navegador (con cuenta, esa pestaña no aparece). Al terminar, abre la pestaña Invitado.
export default function RecuperarPedidoPage() {
  const router = useRouter()
  const hydrated = useHydrated()
  const user = useAuthStore((s) => s.user)
  if (!hydrated) return <Skeleton className="h-40 m-4 rounded-2xl" />
  if (user && user.type !== "cliente") return <WrongRoleNotice expectedRole="cliente" currentType={user.type} />
  return (
    <div className="min-h-dvh flex flex-col bg-background">
      <VolverMisPedidos />
      <header className="bg-gradient-to-br from-primary via-primary/90 to-primary/70 px-4 pt-[calc(env(safe-area-inset-top,0px)+3.5rem)] pb-6 text-primary-foreground">
        <h1 className="text-xl font-extrabold">Recuperar un pedido</h1>
        <p className="text-xs opacity-80 mt-1">Con la clave que guardaste en el dispositivo donde compraste como invitado</p>
      </header>
      <main className="flex-1 max-w-lg w-full mx-auto px-4 py-4">
        <RecuperarPedidoInvitado inicialAbierto alRecuperar={() => router.replace("/cliente/mis-pedidos?pestana=invitado")} />
      </main>
    </div>
  )
}
