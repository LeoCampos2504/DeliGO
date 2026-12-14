"use client"

import { useEffect, useState } from "react"

// T7-F19-C2/C3-C: visibilidad de la pestaña para el detalle y el chat del invitado (la revisión del detalle y el
// sondeo del chat sólo corren con la pestaña visible).
export function useDocumentoVisibleInvitado() {
  const [visible, setVisible] = useState(() => typeof document !== "undefined" && document.visibilityState === "visible")
  useEffect(() => {
    const alCambiar = () => setVisible(document.visibilityState === "visible")
    alCambiar()
    document.addEventListener("visibilitychange", alCambiar)
    return () => document.removeEventListener("visibilitychange", alCambiar)
  }, [])
  return visible
}
