import type { Metadata } from "next"
import { TermsContent } from "@/components/shared/legal-content"

export const metadata: Metadata = {
  title: "Términos y Condiciones — DeliGO",
  description: "Condiciones de uso de DeliGO.",
}

export default function Page() {
  return (
    <article>
      <h1 className="text-2xl font-bold mb-4">Términos y Condiciones</h1>
      <TermsContent />
    </article>
  )
}
