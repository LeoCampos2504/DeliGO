// T7-F19-C3-A1: pool del procesador en el padre (diseño §3.5 y §13.10).
// - Un proceso simultáneo por réplica y un trabajo a la vez (la admisión de la ruta limita la cola).
// - Inicio bajo demanda, apagado tras 60 s inactivo y reciclado cada 200 trabajos.
// - Tiempo máximo por trabajo (imagen 15 s, PDF 10 s) y vigilancia de VmRSS en Linux: al exceder, SIGKILL.
// - Entorno vacío y sólo stdin/stdout: el hijo no recibe credenciales ni variables del servidor. NO es una frontera de
//   seguridad (DC-4 abierta): mismo usuario y contenedor que el servidor.
// - Rechazo cerrado: respuesta malformada, salida inesperada, tiempo o memoria excedidos → procesamiento_fallido.
// - Verificación SHA-256 en el padre de los bytes recibidos.
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { EstadoAislamiento } from "./aislamiento"
import { LIMITES_POOL, LIMITES_PROCESADOR, RechazoProcesador, type MotivoRechazoProcesador } from "./limites"
import { detectarTipo, sha256Hex, type ResultadoProcesado } from "./procesar"
import { LectorTramas, tramaPedido } from "./protocolo"

export type ResultadoPool =
  | { ok: true; resultado: ResultadoProcesado }
  | { ok: false; motivo: MotivoRechazoProcesador; detalle: string }

type Hijo = { proceso: ChildProcess; lector: LectorTramas; trabajos: number; vivo: boolean }

export type OpcionesPool = {
  rutaHijo?: string
  ejecutable?: string
  ocioMs?: number
  trabajosPorHijo?: number
  tiempoImagenMs?: number
  tiempoPdfMs?: number
  rssMaxBytes?: number
}

/** Ubicación del hijo: el empaquetado de la salida standalone o, en desarrollo y pruebas, la fuente TypeScript. */
export function resolverRutaHijo(): string {
  const candidatos = [
    join(process.cwd(), "procesador-adjuntos", "hijo.js"),
    join(process.cwd(), "src", "lib", "adjuntos-chat", "procesador", "hijo.ts"),
  ]
  const ruta = candidatos.find((c) => existsSync(c))
  if (!ruta) throw new RechazoProcesador("hijo_ausente")
  return ruta
}

function leerVmRssBytes(pid: number): number | null {
  if (process.platform !== "linux") return null
  try {
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(readFileSync(`/proc/${pid}/status`, "latin1"))
    return m ? Number(m[1]) * 1024 : null
  } catch {
    return null
  }
}

/** Estado del aislamiento informado por el hijo (DC-4), validado campo por campo. */
function leerAislamiento(j: unknown): EstadoAislamiento | null {
  const a = (j as { aislamiento?: Record<string, unknown> } | null)?.aislamiento
  if (!a || typeof a !== "object") return null
  return {
    plataforma: typeof a.plataforma === "string" ? a.plataforma.slice(0, 40) : "desconocida",
    noNewPrivs: a.noNewPrivs === true,
    landlockAbi: typeof a.landlockAbi === "number" ? a.landlockAbi : null,
    landlock: a.landlock === true,
    seccomp: a.seccomp === true,
    error: typeof a.error === "string" ? a.error.slice(0, 120) : null,
  }
}

function validarMeta(j: unknown, binario: Uint8Array): ResultadoPool {
  if (!j || typeof j !== "object") throw new RechazoProcesador("respuesta_malformada")
  const o = j as Record<string, unknown>
  if (o.ok === false) {
    const motivo = o.motivo === "formato_no_permitido" ? "formato_no_permitido" : "procesamiento_fallido"
    const detalle = typeof o.detalle === "string" && /^[a-z_]{1,40}$/.test(o.detalle) ? o.detalle : "rechazo"
    return { ok: false, motivo, detalle }
  }
  if (o.ok !== true) throw new RechazoProcesador("respuesta_malformada")
  const entero = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null)
  const tipo = o.tipo === "imagen" || o.tipo === "pdf" ? o.tipo : null
  const mime = o.mimeType === "image/jpeg" || o.mimeType === "image/webp" || o.mimeType === "application/pdf" ? o.mimeType : null
  if (!tipo || !mime || (tipo === "pdf") !== (mime === "application/pdf")) throw new RechazoProcesador("respuesta_malformada")
  if (binario.length < 1 || binario.length > LIMITES_PROCESADOR.salida) throw new RechazoProcesador("respuesta_malformada")
  // El tipo de la salida se vuelve a comprobar por sus bytes, y el hash se calcula en el padre.
  if (detectarTipo(binario) !== tipo) throw new RechazoProcesador("respuesta_malformada")
  const sha256 = sha256Hex(binario)
  if (o.sha256 !== sha256) throw new RechazoProcesador("sha256_distinto")
  const ancho = entero(o.ancho)
  const alto = entero(o.alto)
  const paginas = entero(o.paginas)
  if (tipo === "imagen" && (!ancho || !alto || ancho > LIMITES_PROCESADOR.ladoSalida || alto > LIMITES_PROCESADOR.ladoSalida)) {
    throw new RechazoProcesador("respuesta_malformada")
  }
  if (tipo === "pdf" && (!paginas || paginas > LIMITES_PROCESADOR.paginas)) throw new RechazoProcesador("respuesta_malformada")
  return {
    ok: true,
    resultado: {
      tipo,
      mimeType: mime,
      ancho: tipo === "imagen" ? ancho : null,
      alto: tipo === "imagen" ? alto : null,
      paginas: tipo === "pdf" ? paginas : null,
      sha256,
      bytes: binario,
    },
  }
}

export class PoolProcesador {
  private hijo: Hijo | null = null
  private cola: Promise<unknown> = Promise.resolve()
  private temporizadorOcio: ReturnType<typeof setTimeout> | null = null
  private readonly o: Required<Omit<OpcionesPool, "rutaHijo" | "ejecutable">> & { rutaHijo?: string; ejecutable?: string }
  /** Contadores de observación (sin contenido): arranques, apagados por ocio, reciclados y muertes forzadas. */
  readonly metricas = { arranques: 0, apagadosPorOcio: 0, reciclados: 0, forzados: 0 }
  /** Último estado de aislamiento informado por el hijo (DC-4). */
  ultimoAislamiento: EstadoAislamiento | null = null

  constructor(opciones: OpcionesPool = {}) {
    this.o = {
      ocioMs: LIMITES_POOL.ocioMs,
      trabajosPorHijo: LIMITES_POOL.trabajosPorHijo,
      tiempoImagenMs: LIMITES_POOL.tiempoImagenMs,
      tiempoPdfMs: LIMITES_POOL.tiempoPdfMs,
      rssMaxBytes: LIMITES_POOL.rssMaxBytes,
      ...opciones,
    }
  }

  get activo(): boolean {
    return !!this.hijo?.vivo
  }

  get pid(): number | null {
    return this.hijo?.vivo ? (this.hijo.proceso.pid ?? null) : null
  }

  private iniciar(): Hijo {
    const ruta = this.o.rutaHijo ?? resolverRutaHijo()
    const ejecutable = this.o.ejecutable ?? (process.versions.bun ? process.execPath : "bun")
    // Entorno vacío: el hijo no hereda variables del servidor (credenciales, URL de base, interruptores).
    const entornoVacio = {} as NodeJS.ProcessEnv
    const proceso: ChildProcess = spawn(ejecutable, [ruta], { env: entornoVacio, stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
    const lector = new LectorTramas()
    const hijo: Hijo = { proceso, lector, trabajos: 0, vivo: true }
    proceso.stdout?.on("data", (t: Buffer) => lector.empujar(new Uint8Array(t.buffer, t.byteOffset, t.length)))
    const fin = () => {
      hijo.vivo = false
      lector.cerrar()
      if (this.hijo === hijo) this.hijo = null
    }
    proceso.on("exit", fin)
    proceso.on("error", fin)
    proceso.stdin?.on("error", () => {})
    this.metricas.arranques++
    return hijo
  }

  private matar(hijo: Hijo): void {
    hijo.vivo = false
    if (this.hijo === hijo) this.hijo = null
    try {
      hijo.proceso.kill("SIGKILL")
    } catch {}
    hijo.lector.cerrar()
  }

  /** Apaga el hijo de forma ordenada (cierre de stdin). Un trabajo posterior arranca otro. */
  async apagar(): Promise<void> {
    const h = this.hijo
    if (!h) return
    this.hijo = null
    if (this.temporizadorOcio) clearTimeout(this.temporizadorOcio)
    const salida = new Promise<void>((resolve) => {
      if (h.proceso.exitCode !== null || h.proceso.signalCode !== null) resolve()
      else h.proceso.once("exit", () => resolve())
    })
    h.proceso.stdin?.end()
    const t = setTimeout(() => this.matar(h), 2000)
    await salida
    clearTimeout(t)
    h.vivo = false
  }

  /** Procesa un archivo. Serializado: un único trabajo a la vez por pool. */
  procesar(entrada: Uint8Array): Promise<ResultadoPool> {
    const r = this.cola.then(() => this.ejecutar(entrada))
    this.cola = r.catch(() => {})
    return r
  }

  private async ejecutar(entrada: Uint8Array): Promise<ResultadoPool> {
    if (this.temporizadorOcio) clearTimeout(this.temporizadorOcio)
    const tipo = detectarTipo(entrada)
    if (!tipo) return { ok: false, motivo: "formato_no_permitido", detalle: "formato" }
    if (entrada.length > (tipo === "pdf" ? LIMITES_PROCESADOR.pdfBytes : LIMITES_PROCESADOR.imagenBytes)) {
      return { ok: false, motivo: "formato_no_permitido", detalle: "tamano" }
    }
    let hijo: Hijo
    try {
      hijo = this.hijo?.vivo ? this.hijo : (this.hijo = this.iniciar())
    } catch {
      return { ok: false, motivo: "procesamiento_fallido", detalle: "hijo_ausente" }
    }
    hijo.trabajos++
    const limiteMs = tipo === "pdf" ? this.o.tiempoPdfMs : this.o.tiempoImagenMs
    let motivoForzado: string | null = null
    const temporizador = setTimeout(() => {
      motivoForzado = "tiempo"
      this.metricas.forzados++
      this.matar(hijo)
    }, limiteMs)
    const sondeo = setInterval(() => {
      const pid = hijo.proceso.pid
      const rss = pid ? leerVmRssBytes(pid) : null
      if (rss !== null && rss > this.o.rssMaxBytes) {
        motivoForzado = "memoria"
        this.metricas.forzados++
        this.matar(hijo)
      }
    }, LIMITES_POOL.sondeoRssMs)
    try {
      hijo.proceso.stdin?.write(tramaPedido(entrada))
      const largoJson = await hijo.lector.leerU32()
      if (largoJson === null || largoJson > 4096) throw new RechazoProcesador("respuesta_malformada")
      const json = await hijo.lector.leer(largoJson)
      const largoBin = await hijo.lector.leerU32()
      if (!json || largoBin === null || largoBin > LIMITES_PROCESADOR.salida) throw new RechazoProcesador("respuesta_malformada")
      const binario = await hijo.lector.leer(largoBin)
      if (!binario) throw new RechazoProcesador("respuesta_malformada")
      let meta: unknown
      try {
        meta = JSON.parse(new TextDecoder().decode(json))
      } catch {
        throw new RechazoProcesador("respuesta_malformada")
      }
      this.ultimoAislamiento = leerAislamiento(meta)
      return validarMeta(meta, binario)
    } catch (e) {
      // Cualquier desvío del protocolo deja al hijo en un estado desconocido: se descarta.
      this.matar(hijo)
      if (motivoForzado) return { ok: false, motivo: "procesamiento_fallido", detalle: motivoForzado }
      return { ok: false, motivo: "procesamiento_fallido", detalle: e instanceof RechazoProcesador ? e.detalle : "error_interno" }
    } finally {
      clearTimeout(temporizador)
      clearInterval(sondeo)
      if (motivoForzado === null && hijo.vivo) {
        if (hijo.trabajos >= this.o.trabajosPorHijo) {
          this.metricas.reciclados++
          void this.apagar()
        } else {
          this.temporizadorOcio = setTimeout(() => {
            this.metricas.apagadosPorOcio++
            void this.apagar()
          }, this.o.ocioMs)
          this.temporizadorOcio.unref?.()
        }
      }
    }
  }
}

let poolCompartido: PoolProcesador | null = null

/** Pool único por réplica (proceso del servidor). */
export function poolProcesador(): PoolProcesador {
  if (!poolCompartido) poolCompartido = new PoolProcesador()
  return poolCompartido
}
