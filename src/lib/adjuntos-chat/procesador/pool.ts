// T7-F19-C3-A1: pool del procesador en el padre (diseño §3.5 y §13.10).
// - Un proceso simultáneo por réplica y un trabajo a la vez (la admisión de la ruta limita la cola).
// - Inicio bajo demanda, apagado tras 60 s inactivo y reciclado cada 200 trabajos.
// - Tiempo máximo por trabajo (imagen 15 s, PDF 10 s) y vigilancia de VmRSS en Linux: al exceder, SIGKILL.
// - Entorno vacío y sólo stdin/stdout: el hijo no recibe credenciales ni variables del servidor. NO es una frontera de
//   seguridad (DC-4 abierta): mismo usuario y contenedor que el servidor.
// - Rechazo cerrado: respuesta malformada, salida inesperada, tiempo o memoria excedidos → procesamiento_fallido.
// - Verificación SHA-256 en el padre de los bytes recibidos.
// - DC-4 (opción A): antes del primer hijo el servidor deja de ser volcable (`padre.ts`). Cada hijo saluda con su
//   aislamiento ANTES de recibir bytes; si falta algo obligatorio (Linux / producción), no se le envía el archivo, se
//   rechaza con `aislamiento` y durante 60 s no se lanza otro. El chat de texto no pasa por aquí.
// - Nunca hay dos hijos vivos: antes de lanzar uno se espera la salida del anterior (apagado o forzado).
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { EstadoAislamiento } from "./aislamiento"
import { protegerServidor } from "./padre"
import { aislamientoObligatorio, faltantesAislamiento } from "./requisitos"
import { LIMITES_POOL, LIMITES_PROCESADOR, RechazoProcesador, type MotivoRechazoProcesador } from "./limites"
import { detectarTipo, sha256Hex, type ResultadoProcesado } from "./procesar"
import { LectorTramas, tramaPedido } from "./protocolo"

export type ResultadoPool =
  | { ok: true; resultado: ResultadoProcesado }
  | { ok: false; motivo: MotivoRechazoProcesador; detalle: string }

type Hijo = { proceso: ChildProcess; lector: LectorTramas; trabajos: number; vivo: boolean; salida: Promise<void> }

export type OpcionesPool = {
  rutaHijo?: string
  ejecutable?: string
  ocioMs?: number
  trabajosPorHijo?: number
  tiempoImagenMs?: number
  tiempoPdfMs?: number
  rssMaxBytes?: number
  arranqueMs?: number
  /** Sólo endurece: exige el aislamiento también fuera de Linux (pruebas). */
  exigirAislamiento?: true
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
    entornoPadreBloqueado: typeof a.entornoPadreBloqueado === "boolean" ? a.entornoPadreBloqueado : null,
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
  private readonly o: Required<Omit<OpcionesPool, "rutaHijo" | "ejecutable" | "exigirAislamiento">> & { rutaHijo?: string; ejecutable?: string }
  private readonly obligatorio: boolean
  private anterior: Hijo | null = null
  private bloqueadoHasta = 0
  /** Contadores de observación (sin contenido). `vivosMax`: máximo de hijos vivos a la vez (debe ser 1). */
  readonly metricas = { arranques: 0, apagadosPorOcio: 0, reciclados: 0, forzados: 0, sinAislamiento: 0, enviados: 0, vivosMax: 0 }
  /** Aislamiento informado por el último hijo en su saludo, antes de recibir archivos (DC-4). */
  ultimoAislamiento: EstadoAislamiento | null = null
  /** Faltantes del último rechazo por aislamiento (códigos, sin contenido). */
  ultimosFaltantes: string[] = []
  private vivos = 0

  constructor(opciones: OpcionesPool = {}) {
    this.o = {
      ocioMs: LIMITES_POOL.ocioMs,
      trabajosPorHijo: LIMITES_POOL.trabajosPorHijo,
      tiempoImagenMs: LIMITES_POOL.tiempoImagenMs,
      tiempoPdfMs: LIMITES_POOL.tiempoPdfMs,
      rssMaxBytes: LIMITES_POOL.rssMaxBytes,
      arranqueMs: LIMITES_POOL.arranqueMs,
      ...opciones,
    }
    this.obligatorio = aislamientoObligatorio(opciones.exigirAislamiento === true)
  }

  /** False mientras rige un rechazo reciente por falta de aislamiento: la ruta responde 503 sin leer el cuerpo. */
  get disponible(): boolean {
    return Date.now() >= this.bloqueadoHasta
  }

  get activo(): boolean {
    return !!this.hijo?.vivo
  }

  get pid(): number | null {
    return this.hijo?.vivo ? (this.hijo.proceso.pid ?? null) : null
  }

  private async iniciar(): Promise<Hijo> {
    const ruta = this.o.rutaHijo ?? resolverRutaHijo()
    const ejecutable = this.o.ejecutable ?? (process.versions.bun ? process.execPath : "bun")
    // Opción A antes de que exista ningún hijo; fuera de Linux no aplica (sólo cuenta si es obligatorio).
    const padreProtegido = this.obligatorio ? await protegerServidor() : false
    // Nunca dos hijos: se espera la salida del anterior (ya apagado o forzado) con un tope.
    const previo = this.anterior
    if (previo && previo.proceso.exitCode === null && previo.proceso.signalCode === null) {
      try {
        previo.proceso.kill("SIGKILL")
      } catch {}
      const t = new Promise<"tope">((r) => setTimeout(() => r("tope"), LIMITES_POOL.esperaSalidaMs).unref?.())
      if ((await Promise.race([previo.salida, t])) === "tope") throw new RechazoProcesador("hijo_pendiente")
    }
    // Entorno vacío: el hijo no hereda variables del servidor (credenciales, URL de base, interruptores).
    const entornoVacio = {} as NodeJS.ProcessEnv
    const args = this.obligatorio && process.platform !== "linux" ? [ruta, "--exigir-aislamiento"] : [ruta]
    const proceso: ChildProcess = spawn(ejecutable, args, { env: entornoVacio, stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
    const lector = new LectorTramas()
    let terminar: () => void = () => {}
    const salida = new Promise<void>((r) => (terminar = r))
    const hijo: Hijo = { proceso, lector, trabajos: 0, vivo: true, salida }
    this.anterior = hijo
    this.vivos++
    this.metricas.vivosMax = Math.max(this.metricas.vivosMax, this.vivos)
    proceso.stdout?.on("data", (t: Buffer) => lector.empujar(new Uint8Array(t.buffer, t.byteOffset, t.length)))
    let terminado = false
    const fin = () => {
      hijo.vivo = false
      lector.cerrar()
      if (this.hijo === hijo) this.hijo = null
      if (!terminado) {
        terminado = true
        this.vivos--
        terminar()
      }
    }
    proceso.on("exit", fin)
    proceso.on("error", fin)
    proceso.stdin?.on("error", () => {})
    this.metricas.arranques++
    // Saludo con el aislamiento, antes de enviar ningún archivo.
    const tope = setTimeout(() => this.matar(hijo), this.o.arranqueMs)
    let estado: EstadoAislamiento | null = null
    try {
      const largo = await lector.leerU32()
      const json = largo !== null && largo <= 4096 ? await lector.leer(largo) : null
      const largoBin = json ? await lector.leerU32() : null
      if (!json || largoBin !== 0) throw new RechazoProcesador("respuesta_malformada")
      const meta = JSON.parse(new TextDecoder().decode(json)) as { hola?: unknown }
      if (meta?.hola !== true) throw new RechazoProcesador("respuesta_malformada")
      estado = leerAislamiento(meta)
    } catch (e) {
      this.matar(hijo)
      throw e instanceof RechazoProcesador ? e : new RechazoProcesador("respuesta_malformada")
    } finally {
      clearTimeout(tope)
    }
    this.ultimoAislamiento = estado
    const faltan = faltantesAislamiento({ obligatorio: this.obligatorio, padreProtegido, hijo: estado })
    if (faltan.length > 0) {
      this.matar(hijo)
      this.ultimosFaltantes = faltan
      this.metricas.sinAislamiento++
      this.bloqueadoHasta = Date.now() + LIMITES_POOL.reintentoAislamientoMs
      console.error(`[adjuntos-chat] procesador sin aislamiento obligatorio; adjuntos rechazados: ${faltan.join(",")}`)
      throw new RechazoProcesador("aislamiento")
    }
    if (this.metricas.arranques === 1 || this.ultimosFaltantes.length > 0) {
      // Evidencia no sensible para TESTING (sonda B): runtime y estado del aislamiento.
      console.info(`[adjuntos-chat] procesador aislado: ${JSON.stringify({ runtime: process.versions.bun ? "bun" : "otro", obligatorio: this.obligatorio, padreProtegido, ...estado })}`)
    }
    this.ultimosFaltantes = []
    this.hijo = hijo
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
    if (!this.disponible) return { ok: false, motivo: "procesamiento_fallido", detalle: "aislamiento" }
    let hijo: Hijo
    try {
      hijo = this.hijo?.vivo ? this.hijo : await this.iniciar()
    } catch (e) {
      const detalle = e instanceof RechazoProcesador ? e.detalle : "hijo_ausente"
      return { ok: false, motivo: "procesamiento_fallido", detalle }
    }
    hijo.trabajos++
    this.metricas.enviados++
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
      // El estado que el hijo informa DESPUÉS de procesar no es confiable: vale el del saludo.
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

/** Sólo pruebas: reemplaza el pool compartido (null vuelve al predeterminado). */
export function reemplazarPoolProcesador(pool: PoolProcesador | null): void {
  poolCompartido = pool
}
