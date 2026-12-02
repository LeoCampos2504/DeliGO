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
// P0-B: no se generan QR nuevos hasta que el negocio confirme la ubicación de su local (lat, lng y fecha de
// calibración). Es la misma condición que ya aplicaba el dueño; la geocerca de los pedidos de mesa
// (src/lib/mesa-geofence.ts) sólo se exige con el negocio calibrado.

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

/** P0-B: true sólo con la ubicación del local confirmada (lat, lng y fecha de calibración). */
export function qrMesasDisponible(ubicacion: UbicacionLocal | null | undefined): boolean {
  return ubicacion?.lat != null && ubicacion?.lng != null && !!ubicacion?.ubicacionCalibradaEn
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

export const MENSAJE_QR_SIN_UBICACION =
  "El dueño todavía no confirmó la ubicación del local. Hasta entonces no se pueden generar ni compartir el QR ni el enlace de las mesas."
