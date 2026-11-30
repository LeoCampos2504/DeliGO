// ============================================
// T7-F2 — Lector USB de códigos de barras (teclado)
// ============================================
// Los lectores USB comunes "escriben" el código como un teclado, muy rápido, y terminan con Enter.
// Este helper PURO detecta esa ráfaga cuando el foco NO está en un campo editable (así nunca se
// mete en el PIN, cantidades, observaciones, montos ni ningún otro formulario) y entrega el código
// a la misma búsqueda exacta del escáner de cámara (resolveScannedBarcode). Sin DOM global, sin
// almacenamiento: el componente decide dónde escuchar.

/** Mínimo de caracteres de una lectura (EAN-8 = 8; se acepta desde 6 por códigos internos). */
export const LECTOR_USB_MIN_CARACTERES = 6
/** Máximo entre teclas de una misma lectura: una persona no escribe tan rápido. */
export const LECTOR_USB_MAX_INTERVALO_MS = 50

export interface TeclaLector {
  key: string
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
}

/** true si el elemento acepta texto del teclado (inputs, textareas, selects, contenteditable). */
export function esElementoEditable(el: Element | null | undefined): boolean {
  if (!el) return false
  const tag = el.tagName
  if (tag === "TEXTAREA" || tag === "SELECT") return true
  if (tag === "INPUT") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase()
    return !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file", "image"].includes(type)
  }
  return (el as HTMLElement).isContentEditable === true
}

/**
 * Detector de ráfagas. `procesar` devuelve el código leído cuando la tecla es el Enter final de
 * una lectura válida; si no, null. Las teclas con modificadores y las lentas reinician el búfer.
 */
export function crearDetectorLectorUsb(opciones: { minCaracteres?: number; maxIntervaloMs?: number } = {}) {
  const min = opciones.minCaracteres ?? LECTOR_USB_MIN_CARACTERES
  const maxIntervalo = opciones.maxIntervaloMs ?? LECTOR_USB_MAX_INTERVALO_MS
  let buffer = ""
  let ultima = 0
  return {
    procesar(tecla: TeclaLector, ahoraMs: number): string | null {
      if (tecla.ctrlKey || tecla.altKey || tecla.metaKey) {
        buffer = ""
        return null
      }
      const rapido = ahoraMs - ultima <= maxIntervalo
      ultima = ahoraMs
      if (tecla.key === "Enter") {
        const codigo = rapido && buffer.length >= min ? buffer : null
        buffer = ""
        return codigo
      }
      if (tecla.key.length !== 1) {
        buffer = ""
        return null
      }
      buffer = rapido || buffer.length === 0 ? buffer + tecla.key : tecla.key
      return null
    },
    reiniciar() {
      buffer = ""
      ultima = 0
    },
  }
}
