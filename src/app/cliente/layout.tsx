import type { Metadata, Viewport } from "next"
import {
  getPwaIdentityMetadata,
  getPwaIdentityViewport,
} from "@/lib/pwa-identity"
import { PushDebugTraceBootstrap } from "@/components/shared/push-debug-trace-bootstrap"
import { BurbujaMisPedidos } from "@/components/mis-pedidos/burbuja-mis-pedidos"

export const metadata: Metadata = getPwaIdentityMetadata("cliente")
export const viewport: Viewport = getPwaIdentityViewport("cliente")

export default function ClienteLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {children}
      <PushDebugTraceBootstrap />
      {/* T7-F19-C2: burbuja única «Mis pedidos» (cuenta e invitado); persiste entre /cliente, /cliente/n/[slug] y la sección. */}
      <BurbujaMisPedidos />
    </>
  )
}
