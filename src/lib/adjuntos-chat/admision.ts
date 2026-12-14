// T7-F19-C3-A1: admisión acotada antes de materializar el cuerpo (diseño §3.2 y §12.4 condición 1).
// - Content-Length declarado mayor que 10,5 MB → 413 sin leer.
// - Por réplica: como máximo 3 solicitudes en curso (1 procesando + 2 en espera) y 24 MB reservados. La reserva se
//   hace por bytes realmente leídos, trozo a trozo, nunca por Content-Length; al terminar se libera.
// - Lectura en flujo con tope real; el multipart se interpreta sólo después, sobre el buffer ya acotado.
// - Tope de tiempo propio (revisión de ChatGPT, 2026-12-14): ni la ruta ni el servidor standalone imponen uno
//   verificable. 60 s en total y 15 s sin datos, dentro del lease de 90 s; también se corta si el cliente se
//   desconecta. Al cortar se cancela el flujo y la ruta libera ranura, reserva y lease.

// Mismas reglas de texto que el POST de texto del chat y que pyr-adjunto (escape de HTML y filtro de teléfonos).
const PHONE_PATTERN =
  /(?:(?:\+?54|0)?(?:11|[2-9]\d{2,4})[\s\-]?\d{4,}[\s\-]?\d{0,4})|(?:whatsapp\.com|wa\.me|\/send\?phone)/gi

function sanitizeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;")
}

function filterPhoneNumbers(text: string): string {
  return text.replace(PHONE_PATTERN, "[***]")
}

/** T7-F19-C3-C: el mismo saneado y filtro de teléfonos del chat de texto, con la marca de filtrado. */
export function sanearTextoChat(crudo: string): { texto: string; telefonoFiltrado: boolean } {
  const escapado = sanitizeHtml(crudo)
  const texto = filterPhoneNumbers(escapado)
  return { texto, telefonoFiltrado: texto !== escapado }
}

export const CUERPO_MAX_BYTES = 10.5 * 1024 * 1024
export const MEMORIA_MAX_BYTES = 24 * 1024 * 1024
export const EN_CURSO_MAX = 3
export const TEXTO_MAX = 2000
export const LECTURA_TOTAL_MS = 60_000
export const LECTURA_INACTIVIDAD_MS = 15_000
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

let enCurso = 0
let reservado = 0

export type Ranura = {
  /** Reserva `n` bytes más; false si se excede el presupuesto de la réplica. */
  reservar(n: number): boolean
  liberar(): void
}

/** Toma una ranura de admisión, o null si la réplica está ocupada (503 ADJUNTO_OCUPADO). */
export function tomarRanura(): Ranura | null {
  if (enCurso >= EN_CURSO_MAX) return null
  enCurso++
  let propio = 0
  let liberada = false
  return {
    reservar(n: number) {
      if (liberada || reservado + n > MEMORIA_MAX_BYTES) return false
      reservado += n
      propio += n
      return true
    },
    liberar() {
      if (liberada) return
      liberada = true
      reservado -= propio
      enCurso--
    },
  }
}

/** Estado de la admisión (pruebas y observación). */
export function estadoAdmision(): { enCurso: number; reservado: number } {
  return { enCurso, reservado }
}

export function contentLengthExcedido(req: Request): boolean {
  const v = req.headers.get("content-length")
  return v !== null && /^\d+$/.test(v) && Number(v) > CUERPO_MAX_BYTES
}

export function leerClaveIdempotencia(req: Request): string | null {
  const v = req.headers.get("idempotency-key")?.trim().toLowerCase() ?? ""
  return UUID_V4.test(v) ? v : null
}

export type LecturaCuerpo =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; motivo: "cuerpo_excedido" | "memoria" | "lectura" | "tiempo" }

type Paso = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>> | "tiempo" | "desconectado"

/** Un `read()` con tope de espera y corte por desconexión del cliente. */
function leerConTope(lector: ReadableStreamDefaultReader<Uint8Array>, ms: number, senal: AbortSignal | null): Promise<Paso> {
  if (senal?.aborted) return Promise.resolve("desconectado")
  let temporizador: ReturnType<typeof setTimeout> | undefined
  let alAbortar: (() => void) | undefined
  const corte = new Promise<Paso>((resolve) => {
    temporizador = setTimeout(() => resolve("tiempo"), ms)
    alAbortar = () => resolve("desconectado")
    senal?.addEventListener("abort", alAbortar, { once: true })
  })
  return Promise.race([lector.read(), corte]).finally(() => {
    clearTimeout(temporizador)
    if (alAbortar) senal?.removeEventListener("abort", alAbortar)
  })
}

/** Lee el cuerpo en flujo con tope real de bytes y de tiempo, y reserva de memoria por bytes leídos. */
export async function leerCuerpoAcotado(
  req: Request,
  ranura: Ranura,
  max = CUERPO_MAX_BYTES,
  tiempos: { totalMs: number; inactividadMs: number } = { totalMs: LECTURA_TOTAL_MS, inactividadMs: LECTURA_INACTIVIDAD_MS },
): Promise<LecturaCuerpo> {
  if (!req.body) return { ok: true, bytes: new Uint8Array(0) }
  const lector = req.body.getReader()
  const trozos: Uint8Array[] = []
  let total = 0
  const inicio = Date.now()
  try {
    for (;;) {
      const restante = Math.min(tiempos.inactividadMs, tiempos.totalMs - (Date.now() - inicio))
      const paso = restante > 0 ? await leerConTope(lector, restante, req.signal ?? null) : "tiempo"
      if (paso === "tiempo" || paso === "desconectado") {
        await lector.cancel().catch(() => undefined)
        return { ok: false, motivo: paso === "tiempo" ? "tiempo" : "lectura" }
      }
      const { done, value } = paso
      if (done) break
      total += value.byteLength
      if (total > max) {
        await lector.cancel().catch(() => undefined)
        return { ok: false, motivo: "cuerpo_excedido" }
      }
      if (!ranura.reservar(value.byteLength)) {
        await lector.cancel().catch(() => undefined)
        return { ok: false, motivo: "memoria" }
      }
      trozos.push(value)
    }
  } catch {
    return { ok: false, motivo: "lectura" }
  }
  const bytes = new Uint8Array(total)
  let o = 0
  for (const t of trozos) {
    bytes.set(t, o)
    o += t.byteLength
  }
  return { ok: true, bytes }
}

export type MultipartAdjunto =
  | { ok: true; archivo: Uint8Array; nombre: string | null; texto: string }
  | { ok: false; error: string }

/**
 * Interpreta el multipart ya leído: exactamente un campo `file` (archivo) y, opcional, `texto` (≤ 2000 caracteres,
 * mismo saneamiento y filtro de teléfonos del chat). El tipo declarado y la extensión no deciden nada.
 */
export async function interpretarMultipart(bytes: Uint8Array, contentType: string | null): Promise<MultipartAdjunto> {
  if (!contentType || !contentType.toLowerCase().startsWith("multipart/form-data")) return { ok: false, error: "multipart" }
  let datos: FormData
  try {
    datos = await new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { "content-type": contentType } }).formData()
  } catch {
    return { ok: false, error: "multipart" }
  }
  const archivos = datos.getAll("file")
  if (archivos.length !== 1 || typeof archivos[0] === "string") return { ok: false, error: "archivo" }
  for (const clave of datos.keys()) if (clave !== "file" && clave !== "texto") return { ok: false, error: "campo" }
  const textos = datos.getAll("texto")
  if (textos.length > 1 || (textos.length === 1 && typeof textos[0] !== "string")) return { ok: false, error: "texto" }
  const crudo = ((textos[0] as string | undefined) ?? "").trim()
  if (crudo.length > TEXTO_MAX) return { ok: false, error: "texto" }
  const texto = crudo ? filterPhoneNumbers(sanitizeHtml(crudo)) : ""
  const archivo = archivos[0] as File
  const nombre = typeof archivo.name === "string" && archivo.name.trim() ? archivo.name.trim() : null
  return { ok: true, archivo: new Uint8Array(await archivo.arrayBuffer()), nombre, texto }
}
