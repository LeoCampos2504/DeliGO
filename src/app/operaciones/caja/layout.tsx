"use client"

// T7-F2 — Terminal de Caja: todas las pantallas /operaciones/caja/* comparten el contexto de la
// terminal (identificación del responsable, transporte de terminal y confirmaciones con PIN).
import { CajaTerminalProvider } from "@/components/operaciones/caja-terminal-provider"

export default function CajaTerminalLayout({ children }: { children: React.ReactNode }) {
  return <CajaTerminalProvider>{children}</CajaTerminalProvider>
}
