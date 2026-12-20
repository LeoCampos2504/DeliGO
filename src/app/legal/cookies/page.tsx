import type { Metadata } from "next"
import { CookiesContent } from "@/components/shared/legal-content"

export const metadata: Metadata = {
  title: "Política de Cookies — DeliGO",
  description: "Cookies y almacenamiento local que usa DeliGO.",
}

export default function Page() {
  return (
    <article>
      <h1 className="text-2xl font-bold mb-4">Política de Cookies</h1>
      <CookiesContent />
    </article>
  )
}
