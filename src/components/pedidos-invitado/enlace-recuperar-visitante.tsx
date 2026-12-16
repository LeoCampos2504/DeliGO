"use client"

import Link from "next/link"
import { KeyRound } from "lucide-react"
import { useResumenInvitadoPasivo } from "@/hooks/use-pedidos-invitado"
import { useAuthStore } from "@/store/auth-store"

// T7-F19-C5 (F-C5-03): acceso visible a la recuperación con clave para un visitante sin cuenta que todavía no tiene
// pedidos invitados en este navegador (el caso típico del dispositivo nuevo): sin pedidos, la burbuja «Mis pedidos»
// no aparece y no había otra forma de llegar al formulario.
// - Lee el resumen invitado de forma PASIVA (H-FC5-03-01): la burbuja, montada en el layout, sigue siendo la única
//   autoridad de la consulta; el enlace nunca consulta (ni al remontar con la caché vencida) y reacciona a sus cambios.
// - Con pedidos invitados se oculta (la burbuja lleva a «Mis pedidos», que ya ofrece la recuperación); mientras el
//   resumen carga, tampoco se muestra. Si el resumen falla, se muestra: la recuperación no depende de él.
// - Independiente de las compras invitadas (funciona con OFF). Sólo navega: no vincula nada con una cuenta (C6).
// - Con cualquier sesión de cuenta no se muestra: la cuenta cliente tiene su enlace en el panel de pedidos (H-C5-03).
export function EnlaceRecuperarPedidoVisitante() {
  const conSesion = useAuthStore((s) => s.user !== null)
  const resumen = useResumenInvitadoPasivo()
  if (conSesion || resumen.isPending || resumen.data?.hayPedidos) return null
  return (
    <Link
      href="/cliente/recuperar-pedido"
      className="mt-1.5 inline-flex min-h-11 max-w-full items-center gap-1.5 text-xs font-semibold text-primary underline-offset-4 hover:underline"
    >
      <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>¿Compraste sin cuenta en otro dispositivo? Recuperar un pedido</span>
    </Link>
  )
}
