import type { Metadata } from "next"
import { PrivacyContent } from "@/components/shared/legal-content"

export const metadata: Metadata = {
  title: "Política de Privacidad — DeliGO",
  description: "Cómo DeliGO trata tus datos personales.",
}

export default function Page() {
  return (
    <article>
      <h1 className="text-2xl font-bold mb-4">Política de Privacidad</h1>
      <PrivacyContent />
    </article>
  )
}
