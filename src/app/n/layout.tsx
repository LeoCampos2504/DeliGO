import { BurbujaPedidosInvitado } from "@/components/pedidos-invitado/burbuja-pedidos-invitado"

// T7-F19-C2: el enlace público directo a un negocio también muestra la burbuja «Mis pedidos» del
// invitado. Sólo agrega la burbuja: no cambia metadatos ni el contenido de la página.
export default function NegocioPublicoLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {children}
      <BurbujaPedidosInvitado />
    </>
  )
}
