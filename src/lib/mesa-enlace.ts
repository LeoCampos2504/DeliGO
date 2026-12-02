// ============================================
// DeliGO — Enlace y QR de una mesa (T7-F5)
// ============================================
// Fuente ÚNICA del enlace público de una mesa y de la regla que habilita generar su QR, compartida por el dueño
// (salon-tab.tsx), la Terminal Operativa de Salón y la cuenta operativa personal de Salón. Funciones puras, sin
// base de datos, sin sesión ni red: el servidor decide QUIÉN puede verlas y con QUÉ negocio (slug del contexto
// seguro), acá sólo vive el formato.
//
// Formato vigente, sin cambios: /n/{slug}?mesa={numero}. Los QR impresos antes de T7-F5 codifican exactamente esta
// URL y siguen siendo válidos (no hay tokens ni accesos nuevos: la mesa y el negocio se validan como siempre del
// lado del servidor al abrir el menú y al crear el pedido).
//
// P0-B: ni el dueño, ni la Terminal de Salón, ni la cuenta personal de Salón generan, copian, descargan o comparten
// QR/enlaces de mesa desde la interfaz hasta que el negocio confirme la ubicación de su local (lat, lng y fecha de
// calibración); la geocerca de los pedidos de mesa (src/lib/mesa-geofence.ts) sólo se exige con el negocio
// calibrado. LÍMITE: es un control de la INTERFAZ. La URL pública /n/{slug}?mesa={numero} se puede escribir a mano
// y los QR ya impresos siguen funcionando; esta regla NO impide por sí sola un pedido remoto con el negocio sin
// calibrar — la autoridad sobre los pedidos sigue siendo el servidor (POST /api/pedidos), sin cambios.

export type UbicacionLocal = {
  lat: number | null | undefined
  lng: number | null | undefined
  ubicacionCalibradaEn: Date | string | null | undefined
}

/** Ruta relativa del enlace de la mesa: /n/{slug}?mesa={numero} (formato de los QR existentes). */
export function rutaEnlaceMesa(slug: string, numero: number): string {
  return `/n/${slug}?mesa=${numero}`
}

/** URL absoluta del enlace de la mesa sobre el origen actual (igual que el dueño: window.location.origin). */
export function urlEnlaceMesa(origin: string, ruta: string): string {
  return `${origin}${ruta}`
}

/** P0-B: true sólo con la ubicación del local confirmada (lat, lng y fecha de calibración). Única regla, para el
 *  dueño (QR y «Link»), la Terminal de Salón y la cuenta personal de Salón. */
export function qrMesasDisponible(ubicacion: UbicacionLocal | null | undefined): boolean {
  return ubicacion?.lat != null && ubicacion?.lng != null && !!ubicacion?.ubicacionCalibradaEn
}

export type EstadoEnlacesMesa = "cargando" | "sin_ubicacion" | "disponible"

/** Estado de los QR/enlaces de mesa en la interfaz del dueño (F-T7-12): mientras carga la configuración no se
 *  habilita nada; después decide la MISMA regla qrMesasDisponible. Aplica igual al QR y al «Link». */
export function estadoEnlacesMesa(
  ubicacion: UbicacionLocal | null | undefined,
  cargando: boolean,
): EstadoEnlacesMesa {
  if (cargando) return "cargando"
  return qrMesasDisponible(ubicacion) ? "disponible" : "sin_ubicacion"
}

/** Opciones del QR de mesa (las mismas que usaba el dueño antes de T7-F5). */
export const QR_MESA_OPCIONES = {
  width: 300,
  margin: 2,
  color: { dark: "#000000", light: "#ffffff" },
} as const

/** PNG (data URL) del QR que codifica exactamente `url`. */
export async function generarQrMesaDataUrl(url: string): Promise<string> {
  const QRCode = (await import("qrcode")).default
  return QRCode.toDataURL(url, { ...QR_MESA_OPCIONES, color: { ...QR_MESA_OPCIONES.color } })
}

/** Nombre del archivo descargado (el mismo que usaba el dueño). */
export function nombreArchivoQrMesa(numero: number): string {
  return `mesa-${numero}-qr.png`
}

/** Aviso del dueño (F-T7-12): qué falta y dónde se habilita. */
export const MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO =
  "Para generar el QR o copiar el enlace de una mesa, primero confirmá la ubicación de tu local en Config → «Confirmar ubicación del local»."

export const MENSAJE_QR_SIN_UBICACION =
  "El dueño todavía no confirmó la ubicación del local. Hasta entonces no se pueden generar ni compartir el QR ni el enlace de las mesas."
