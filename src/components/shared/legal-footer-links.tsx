import Link from "next/link"
import { cn } from "@/lib/utils"

// LEGAL-PAGINAS-PUBLICAS (2026-12): enlaces públicos a los documentos legales.
// No dependen de la sesión: se muestran igual a visitantes y a cuentas.
export const LEGAL_PUBLIC_LINKS = [
  { href: "/legal/terminos", label: "Términos y condiciones" },
  { href: "/legal/privacidad", label: "Privacidad" },
  { href: "/legal/cookies", label: "Cookies" },
] as const

export const LEGAL_CONTACT_EMAIL = "contacto@deligo.ar"

/**
 * Qué es DeliGO, visible sin sesión en la portada (/cliente): la verificación de marca de Google exige que la página
 * de inicio identifique la aplicación, explique su finalidad y enlace a la Política de Privacidad.
 */
export function DeligoAboutBlurb({ className }: { className?: string }) {
  return (
    <p className={cn("mx-auto max-w-md text-center text-xs text-muted-foreground", className)}>
      <strong className="font-semibold text-foreground">DeliGO</strong> es una plataforma para pedir a restaurantes y
      comercios de tu zona, con envío a domicilio o retiro en el local. Los negocios usan DeliGO para recibir y
      gestionar sus pedidos y entregas. Podés registrarte con tu email o ingresar con Google; en la{" "}
      <Link href="/legal/privacidad" className="underline underline-offset-2 hover:text-foreground">
        Política de Privacidad
      </Link>{" "}
      explicamos qué datos usamos y para qué.
    </p>
  )
}

/**
 * Pie público de la portada (/cliente): descripción de DeliGO y enlaces legales. Se usa en el contenido y también en
 * el esqueleto de carga de la página, que es lo único que trae su HTML estático (la página lee los parámetros de la URL
 * dentro de un Suspense): así la descripción y los enlaces están en el HTML inicial sin depender de JavaScript. El
 * esqueleto se reemplaza por el contenido, de modo que nunca hay dos pies en pantalla.
 */
export function PortadaLegalFooter() {
  return (
    <footer className="px-4 pt-2 pb-6">
      <DeligoAboutBlurb className="mb-2" />
      <LegalFooterLinks />
    </footer>
  )
}

export function LegalFooterLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Documentos legales" className={cn("text-[11px] text-muted-foreground", className)}>
      <ul className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
        {LEGAL_PUBLIC_LINKS.map((link, i) => (
          <li key={link.href} className="flex items-center gap-x-1.5">
            {i > 0 && <span aria-hidden="true">·</span>}
            <Link href={link.href} className="underline-offset-2 hover:underline hover:text-foreground">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
