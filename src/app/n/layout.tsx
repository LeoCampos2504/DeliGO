import { BurbujaMisPedidos } from "@/components/mis-pedidos/burbuja-mis-pedidos"

// T7-F19-C2: el enlace público directo a un negocio también muestra la burbuja «Mis pedidos»
// (cuenta o invitado). Sólo agrega la burbuja: no cambia metadatos ni el contenido de la página.
export default function NegocioPublicoLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {children}
      <BurbujaMisPedidos />
    </>
  )
}
