"use client"

import { Suspense, useEffect } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { WrongRoleNotice } from "@/components/shared/wrong-role-notice"
import { SeccionMisPedidos, usePestanaMisPedidos } from "@/components/pedidos-invitado/seccion-mis-pedidos"
import { VolverMisPedidos } from "@/components/mis-pedidos/volver-mis-pedidos"
import { useAuth } from "@/hooks/use-auth"
import { useHydrated } from "@/hooks/use-hydrated"
import { useAuthStore } from "@/store/auth-store"

// T7-F19-C2 (D-C2-2 y acceso unificado §13): la sección completa «Mis pedidos» es esta ruta para todos.
// - Cuenta cliente: pestañas Cuenta/Invitado (sólo Cuenta si no hay pedidos invitados). Ya no hay
//   pestaña «Pedidos» en /cliente; `?tab=pedidos` se redirige acá (next.config.ts).
// - Sin cuenta: pestaña Invitado (Cuenta invita a iniciar sesión).
// - Sesión de otro rol: el mismo aviso que `/cliente`.
// - Un enlace de pedido de la cuenta (`pedidoId`) siempre selecciona Cuenta, aunque estuviera elegida
//   Invitado; también si llega con la sección ya abierta (foco/visibilidad). Los parámetros del pedido
//   los consume `ClientOrdersPanel`; `chat` lo consume el ChatProvider global.
// - T7-F19-C6: al montar valida la sesión con el servidor, igual que `/cliente`. Quien entra por `/login` y vuelve
//   directo a esta ruta (p. ej. para vincular un pedido) no perdía la cookie, pero al recargar se lo veía sin cuenta.
// - Botón «Volver» visible: al origen registrado por la burbuja o, sin origen, a /cliente.

function pestanaPedida(params: URLSearchParams) {
  if (params.get("pedidoId")) return "cuenta" as const
  const pestana = params.get("pestana")
  return pestana === "invitado" ? "invitado" as const : pestana === "cuenta" ? "cuenta" as const : null
}

function MisPedidos() {
  const hydrated = useHydrated()
  useAuth()
  const user = useAuthStore((s) => s.user)

  useEffect(() => {
    if (!hydrated) return
    // Al montar: `tab` (sólo llega por la redirección de un enlace antiguo) se quita sin navegar, y se
    // aplica la pestaña pedida por `pestana` o por un enlace de pedido.
    const params = new URLSearchParams(window.location.search)
    if (params.has("tab")) {
      params.delete("tab")
      const resto = params.toString()
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${resto ? `?${resto}` : ""}${window.location.hash}`)
    }
    const pestana = pestanaPedida(params)
    if (pestana) usePestanaMisPedidos.getState().solicitar(pestana)
    // Con la sección ya abierta, sólo un enlace de pedido nuevo cambia la pestaña (nunca se repite
    // `pestana`, para no pisar la elección del cliente al volver a la aplicación).
    function enlaceDePedido() {
      if (new URLSearchParams(window.location.search).get("pedidoId")) usePestanaMisPedidos.getState().solicitar("cuenta")
    }
    function alVolverVisible() {
      if (document.visibilityState === "visible") enlaceDePedido()
    }
    window.addEventListener("focus", enlaceDePedido)
    document.addEventListener("visibilitychange", alVolverVisible)
    return () => {
      window.removeEventListener("focus", enlaceDePedido)
      document.removeEventListener("visibilitychange", alVolverVisible)
    }
  }, [hydrated])

  if (!hydrated) return <Skeleton className="h-40 m-4 rounded-2xl" />
  if (user && user.type !== "cliente") return <WrongRoleNotice expectedRole="cliente" currentType={user.type} />
  return (
    <div className="min-h-dvh flex flex-col bg-background">
      <VolverMisPedidos />
      <SeccionMisPedidos conCuenta={user?.type === "cliente"} />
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
