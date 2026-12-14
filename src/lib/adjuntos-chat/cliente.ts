// T7-F19-C3-A1: envío de un adjunto del chat desde el navegador a las rutas privadas (cuenta, Terminal y personal PyR).
// Sin dependencias de servidor. Multipart con el archivo (y texto opcional) y una clave de idempotencia ESTABLE por
// adjunto elegido: la misma clave en cada reintento, así un reintento nunca duplica el mensaje (el servidor devuelve
// el mismo). Reintenta solo, con la misma clave, ante error de red, 409 ADJUNTO_EN_CURSO y 503 (respetando
// Retry-After); el resto (422 formato o contenido, 413, 429 cuota, 401/403) se informa tal cual, sin reintentar ni
// cambiar de sesión. Nunca hay URL de almacenamiento: la respuesta lleva sólo la proyección del mensaje.

export type ResultadoEnvioAdjunto =
  | { ok: true; status: number; data: Record<string, unknown> | null }
  | { ok: false; status: number; error: string; code: string | null; data: Record<string, unknown> | null }

export const TIPOS_IMAGEN_ADMITIDOS = ["image/jpeg", "image/png", "image/webp"] as const
export const MENSAJE_FORMATO_NO_ADMITIDO = "Formato no admitido. Usá una imagen JPG, PNG o WebP, o un PDF."

export function nuevaClaveIdempotencia(): string {
  return crypto.randomUUID()
}

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function reintentable(status: number, code: string | null): boolean {
  return status === 0 || status === 503 || (status === 409 && code === "ADJUNTO_EN_CURSO")
}

type Respuesta = { status: number; cuerpo: string; retryAfter: string | null }

function enviarXhr(url: string, form: FormData, clave: string, onProgress?: (pct: number) => void): Promise<Respuesta> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", url)
    xhr.setRequestHeader("Idempotency-Key", clave)
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
      }
    }
    xhr.onload = () => resolve({ status: xhr.status, cuerpo: xhr.responseText, retryAfter: xhr.getResponseHeader("Retry-After") })
    xhr.onerror = () => resolve({ status: 0, cuerpo: "", retryAfter: null })
    xhr.send(form)
  })
}

async function enviarFetch(url: string, form: FormData, clave: string): Promise<Respuesta> {
  try {
    const res = await fetch(url, { method: "POST", cache: "no-store", headers: { "Idempotency-Key": clave }, body: form })
    return { status: res.status, cuerpo: await res.text().catch(() => ""), retryAfter: res.headers.get("Retry-After") }
  } catch {
    return { status: 0, cuerpo: "", retryAfter: null }
  }
}

export async function enviarAdjuntoPrivado(p: {
  url: string
  archivo: File
  texto?: string
  clave: string
  onProgress?: (pct: number) => void
  intentos?: number
}): Promise<ResultadoEnvioAdjunto> {
  const intentos = p.intentos ?? 3
  let ultimo: ResultadoEnvioAdjunto = { ok: false, status: 0, error: "Error de conexión", code: null, data: null }
  for (let i = 0; i < intentos; i++) {
    const form = new FormData()
    form.append("file", p.archivo, p.archivo.name)
    if (p.texto) form.append("texto", p.texto)
    const r = p.onProgress && typeof XMLHttpRequest !== "undefined"
      ? await enviarXhr(p.url, form, p.clave, p.onProgress)
      : await enviarFetch(p.url, form, p.clave)
    let data: Record<string, unknown> | null = null
    try {
      data = r.cuerpo ? (JSON.parse(r.cuerpo) as Record<string, unknown>) : null
    } catch {
      data = null
    }
    if (r.status >= 200 && r.status < 300) return { ok: true, status: r.status, data }
    const code = typeof data?.code === "string" ? data.code : null
    const error = typeof data?.error === "string" ? data.error : r.status === 0 ? "Error de conexión" : "No se pudo enviar el archivo."
    ultimo = { ok: false, status: r.status, error, code, data }
    if (!reintentable(r.status, code) || i === intentos - 1) break
    const segundos = Number(r.retryAfter)
    await esperar(Number.isFinite(segundos) && segundos > 0 ? Math.min(segundos, 10) * 1000 : 1500 * (i + 1))
  }
  return ultimo
}
