import type { ReactNode } from "react"
import Image from "next/image"
import Link from "next/link"
import { LegalFooterLinks, LEGAL_CONTACT_EMAIL } from "@/components/shared/legal-footer-links"

// LEGAL-PAGINAS-PUBLICAS (2026-12): páginas legales públicas, sin cuenta ni
// sesión. Reutilizan los mismos componentes que los diálogos de registro y el
// perfil (src/components/shared/legal-content.tsx), así el texto es uno solo.
export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <Link href="/cliente" className="flex items-center gap-2" aria-label="Ir al inicio de DeliGO">
            <Image src="/icon-cliente-192x192.png" alt="" width={32} height={32} className="rounded-lg" priority />
            <span className="font-extrabold tracking-tight text-xl">
              <span className="text-foreground">Deli</span>
              <span className="text-primary">GO</span>
            </span>
          </Link>
          <Link href="/cliente" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
            Volver al inicio
          </Link>
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-6">{children}</main>
      <footer className="border-t">
        <div className="max-w-2xl mx-auto px-4 py-4 space-y-2 text-center">
          <LegalFooterLinks />
          <p className="text-[11px] text-muted-foreground">
            Contacto: <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="underline-offset-2 hover:underline">{LEGAL_CONTACT_EMAIL}</a>
          </p>
        </div>
      </footer>
    </div>
  )
}
