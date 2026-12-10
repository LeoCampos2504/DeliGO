import type { Metadata, Viewport } from "next"
import {
  getPwaIdentityMetadata,
  getPwaIdentityViewport,
} from "@/lib/pwa-identity"
import { PushDebugTraceBootstrap } from "@/components/shared/push-debug-trace-bootstrap"
import { BurbujaPedidosInvitado } from "@/components/pedidos-invitado/burbuja-pedidos-invitado"

export const metadata: Metadata = getPwaIdentityMetadata("cliente")
export const viewport: Viewport = getPwaIdentityViewport("cliente")

export default function ClienteLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {children}
      <PushDebugTraceBootstrap />
      {/* T7-F19-C2: burbuja «Mis pedidos» del invitado; persiste entre /cliente y /cliente/n/[slug]. */}
      <BurbujaPedidosInvitado />
    </>
  )
}
