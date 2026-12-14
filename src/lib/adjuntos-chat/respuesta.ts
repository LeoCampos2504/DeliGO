// T7-F19-C3-A1: respuesta HTTP de un fallo de la subida privada, común a las cuatro rutas (sin dependencias de push,
// realtime ni base, para que cada ruta pueda probarse por separado).
import { NextResponse } from "next/server"
import type { ResultadoSubida } from "./subida"

const NO_STORE = { "Cache-Control": "private, no-store" }

/** Estado, código y mensaje del fallo; Retry-After cuando la subida indica reintentar. */
export function respuestaFalloSubida(r: Extract<ResultadoSubida, { ok: false }>): NextResponse {
  const headers: Record<string, string> = { ...NO_STORE }
  if (r.reintentarEn) headers["Retry-After"] = String(r.reintentarEn)
  return NextResponse.json({ ok: false, error: r.error, code: r.codigo }, { status: r.status, headers })
}
