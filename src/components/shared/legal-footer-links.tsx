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
