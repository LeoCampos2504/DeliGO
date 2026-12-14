// T7-F19-C3-A1: límites del procesador privado (diseño §3.2–§3.6 y §13.9). Sólo importaciones relativas: el hijo
// corre con Bun fuera de Next y sin la configuración de rutas `@/`.

export const LIMITES_PROCESADOR = {
  imagenBytes: 10 * 1024 * 1024,
  pdfBytes: 5 * 1024 * 1024,
  pixeles: 25_000_000,
  lado: 8000,
  ladoSalida: 2560,
  calidad: 82,
  objetos: 20_000,
  paginas: 20,
  profundidad: 64,
  /** Presupuesto acumulado de descompresión por PDF (carga + copia). */
  descompresion: 50 * 1024 * 1024,
  /** Sublímite de lo que la biblioteca decodifica al cargar (ObjStm y xref de flujo), dentro del presupuesto total. */
  descompresionCarga: 8 * 1024 * 1024,
  salida: 10 * 1024 * 1024,
  formasAnidadas: 8,
} as const

/** Pool (§3.5 y §13.10): un proceso por réplica, bajo demanda, con apagado por inactividad y reciclado. */
export const LIMITES_POOL = {
  ocioMs: 60_000,
  trabajosPorHijo: 200,
  tiempoImagenMs: 15_000,
  tiempoPdfMs: 10_000,
  rssMaxBytes: 300 * 1024 * 1024,
  sondeoRssMs: 50,
  /** Saludo del hijo con su aislamiento (DC-4), antes de enviarle ningún archivo. */
  arranqueMs: 10_000,
  /** Sin el aislamiento obligatorio, los adjuntos se rechazan sin lanzar otro hijo durante este lapso. */
  reintentoAislamientoMs: 60_000,
  /** Espera máxima a que termine el hijo anterior antes de lanzar otro (nunca dos a la vez). */
  esperaSalidaMs: 3_000,
} as const

/** Motivos persistibles en `adjuntos_chat.motivoRechazo` (CHECK de M80). */
export type MotivoRechazoProcesador = "formato_no_permitido" | "procesamiento_fallido"

/** Rechazo tipificado del procesador. `detalle` es un código interno sin contenido del archivo. */
export class RechazoProcesador extends Error {
  constructor(
    readonly detalle: string,
    readonly motivo: MotivoRechazoProcesador = "procesamiento_fallido",
  ) {
    super(detalle)
    this.name = "RechazoProcesador"
  }
}
