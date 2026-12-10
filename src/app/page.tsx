import { redirect } from "next/navigation"
import { rutaClienteDesdeRaiz } from "@/lib/mis-pedidos-navegacion"

type RootPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

// ============================================
// Root page — redirects to the cliente PWA at /cliente/
//
// The cliente PWA lives under /cliente/ (scope: "/cliente/") so that it
// doesn't capture the entire origin and block the installation of the
// negocio, repartidor, salon, mozo, empleado and admin PWAs.
//
// Any internal link pointing to "/" will land here and be redirected to
// /cliente/ — this preserves backwards compatibility with existing links.
// T7-F19-C2: the known deep-link params (`tab`, `pedidoId`, `review`,
// `focusPedido`, `chat`) are forwarded; before, `/?tab=pedidos` (review reply
// notification) lost its query. Any other param is still dropped.
// ============================================
export default async function RootPage({ searchParams }: RootPageProps) {
  const params = await searchParams
  const rawRegister = Array.isArray(params?.register)
    ? params.register[0]
    : params?.register
  const register = rawRegister === "delivery" ? "repartidor" : rawRegister

  if (register === "repartidor") {
    redirect("/repartidor/registro/")
  }

  if (register === "negocio") {
    redirect("/cliente/?register=negocio")
  }

  redirect(rutaClienteDesdeRaiz(params))
}
