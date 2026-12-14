// T7-F19-C3-A1: orquestación de la subida privada (diseño §3.2 y §3.9), común a cuenta, dueño, Terminal y personal
// PyR. La ruta resuelve la autoridad barata y el pedido; este módulo hace admisión, T0, lectura acotada, proceso,
// T1, subida privada con verificación SHA-256, T2 y devuelve el mensaje vinculado. Nunca crea URLs públicas.
import { createHash } from "node:crypto"
import type { AutoridadSubida } from "./actores"
import { contentLengthExcedido, interpretarMultipart, leerClaveIdempotencia, leerCuerpoAcotado, tomarRanura } from "./admision"
import { AlmacenAdjuntosNoDisponible, obtenerAlmacenAdjuntos, type AlmacenAdjuntos } from "./almacen"
import { anotarBytesLeidos, calcularHuella, descartar, liberarLease, rechazar, renovarLease, t0, t1, t2, type Procesado } from "./autoridad"
import { detectarTipo } from "./procesador/procesar"
import { poolProcesador } from "./procesador/pool"

export const MENSAJE_PDF_NO_PROCESADO = "No pudimos procesar este PDF. Enviá una captura de pantalla del comprobante."

export type CodigoSubida =
  | "ADJUNTO_DEMASIADO_GRANDE"
  | "IDEMPOTENCIA_REQUERIDA"
  | "MULTIPART_INVALIDO"
  | "ADJUNTO_OCUPADO"
  | "ADJUNTO_TIEMPO_AGOTADO"
  | "ADJUNTO_NO_DISPONIBLE"
  | "IDEMPOTENCIA_CONFLICTO"
  | "ADJUNTO_EN_CURSO"
  | "ADJUNTO_VENCIDO"
  | "ADJUNTO_NO_ADMITIDO"
  | "ADJUNTO_CUOTA"
  | "ADJUNTO_LIMITE_PEDIDO"
  | "SIN_ACCESO"

export type ResultadoSubida =
  | { ok: true; mensajeId: string; nuevo: boolean; texto: string; tipo: "imagen" | "pdf" | null }
  | { ok: false; status: number; codigo: CodigoSubida; error: string; reintentarEn?: number }

const MENSAJES: Record<CodigoSubida, [number, string]> = {
  ADJUNTO_DEMASIADO_GRANDE: [413, "El archivo supera el tamaño permitido."],
  IDEMPOTENCIA_REQUERIDA: [400, "Actualizá la app para enviar archivos."],
  MULTIPART_INVALIDO: [400, "Solicitud inválida."],
  ADJUNTO_OCUPADO: [503, "Estamos procesando otros archivos. Probá de nuevo en unos segundos."],
  ADJUNTO_TIEMPO_AGOTADO: [408, "El envío tardó demasiado. Probá de nuevo con una conexión más estable."],
  ADJUNTO_NO_DISPONIBLE: [503, "Por ahora no se pueden enviar archivos. Podés seguir escribiendo mensajes."],
  IDEMPOTENCIA_CONFLICTO: [409, "Este envío no coincide con el original. Volvé a adjuntar el archivo."],
  ADJUNTO_EN_CURSO: [409, "El archivo se está enviando."],
  ADJUNTO_VENCIDO: [410, "Este envío ya no es válido. Volvé a adjuntar el archivo."],
  ADJUNTO_NO_ADMITIDO: [422, "Formato no admitido. Enviá una imagen JPG, PNG o WebP, o un PDF."],
  ADJUNTO_CUOTA: [429, "Enviaste demasiados archivos. Esperá un momento."],
  ADJUNTO_LIMITE_PEDIDO: [409, "Este pedido alcanzó el máximo de archivos."],
  SIN_ACCESO: [403, "Sin acceso a este chat."],
}

function fallo(codigo: CodigoSubida, error?: string, reintentarEn?: number): ResultadoSubida {
  const [status, mensaje] = MENSAJES[codigo]
  return { ok: false, status, codigo, error: error ?? mensaje, ...(reintentarEn ? { reintentarEn } : {}) }
}

/** Nombre visible de un PDF: sin rutas ni controles, 1–120 caracteres, terminado en .pdf. */
export function nombrePresentacion(nombre: string | null): string {
  const base = (nombre ?? "").split(/[\\/]/).pop() ?? ""
  const limpio = base.replace(/[\u0000-\u001f\u007f<>"]/g, "").trim().slice(0, 100)
  const sinExt = limpio.replace(/\.pdf$/i, "")
  return sinExt ? `${sinExt}.pdf` : "Comprobante.pdf"
}

/** Sube el objeto privado y comprueba en el proveedor que lo guardado es exactamente lo procesado. */
async function subirVerificado(almacen: AlmacenAdjuntos, storageKey: string, bytes: Uint8Array, mimeType: string, sha256: string): Promise<boolean> {
  try {
    await almacen.put({ storageKey, bytes, mimeType })
  } catch {
    // El resultado pudo perderse con el objeto ya guardado: se decide por lo que hay en el proveedor.
  }
  return verificarObjeto(almacen, storageKey, sha256, bytes.length)
}

async function verificarObjeto(almacen: AlmacenAdjuntos, storageKey: string, sha256: string, bytes: number): Promise<boolean> {
  try {
    await almacen.get({ storageKey, sha256, maxBytes: bytes })
    return true
  } catch {
    return false
  }
}

export async function subirAdjuntoChat(req: Request, p: { pedidoId: string; autoridad: AutoridadSubida }): Promise<ResultadoSubida> {
  const { pedidoId, autoridad } = p
  if (contentLengthExcedido(req)) return fallo("ADJUNTO_DEMASIADO_GRANDE")
  const idempotencyKey = leerClaveIdempotencia(req)
  if (!idempotencyKey) return fallo("IDEMPOTENCIA_REQUERIDA")
  let almacen: AlmacenAdjuntos
  try {
    almacen = obtenerAlmacenAdjuntos()
  } catch (e) {
    if (e instanceof AlmacenAdjuntosNoDisponible) return fallo("ADJUNTO_NO_DISPONIBLE")
    throw e
  }
  // DC-4: sin el aislamiento obligatorio no se admiten archivos (503 controlado, sin leer el cuerpo ni contar cuota).
  // El chat de texto y las descargas no dependen del procesador.
  if (!poolProcesador().disponible) return fallo("ADJUNTO_NO_DISPONIBLE", undefined, 60)
  const ranura = tomarRanura()
  if (!ranura) return fallo("ADJUNTO_OCUPADO", undefined, 5)
  try {
    const r0 = await t0({ autoridad, pedidoId, idempotencyKey })
    switch (r0.tipo) {
      case "sin_acceso": return fallo("SIN_ACCESO")
      case "cuota": return fallo("ADJUNTO_CUOTA")
      case "limite_pedido": return fallo("ADJUNTO_LIMITE_PEDIDO")
      case "en_curso": return fallo("ADJUNTO_EN_CURSO", undefined, 2)
      case "vencido": return fallo("ADJUNTO_VENCIDO")
    }
    // Toda rama siguiente leyó el cuerpo (operación contada) y, salvo el replay vinculado, tiene el lease.
    const propio = r0.tipo === "replay_vinculado" ? null : { adjuntoId: r0.adjuntoId, token: r0.token }
    const enAdmitido = r0.tipo === "nuevo" || (r0.tipo === "reanudar" && r0.fila.estado === "admitido")
    const abandonar = async (motivo: Parameters<typeof rechazar>[2]) => {
      if (propio && enAdmitido) await rechazar(propio.adjuntoId, propio.token, motivo)
      else if (propio) await liberarLease(propio.adjuntoId, propio.token)
    }

    const lectura = await leerCuerpoAcotado(req, ranura)
    if (!lectura.ok) {
      await abandonar(lectura.motivo === "cuerpo_excedido" ? "cuerpo_excedido" : "abandono")
      if (lectura.motivo === "cuerpo_excedido") return fallo("ADJUNTO_DEMASIADO_GRANDE")
      if (lectura.motivo === "tiempo") return fallo("ADJUNTO_TIEMPO_AGOTADO")
      return fallo("ADJUNTO_OCUPADO", undefined, 5)
    }
    await anotarBytesLeidos(r0.operacionId, lectura.bytes.length)
    const form = await interpretarMultipart(lectura.bytes, req.headers.get("content-type"))
    if (!form.ok) {
      await abandonar("multipart_invalido")
      return fallo("MULTIPART_INVALIDO")
    }
    const huella = calcularHuella({
      autorTipo: autoridad.autorTipo,
      autorRef: autoridad.autorRef,
      pedidoId,
      sha256Original: createHash("sha256").update(form.archivo).digest("hex"),
      texto: form.texto,
    })

    if (r0.tipo === "replay_vinculado") {
      if (r0.fila.huella !== huella || !r0.fila.mensajeId) return fallo("IDEMPOTENCIA_CONFLICTO")
      return { ok: true, mensajeId: r0.fila.mensajeId, nuevo: false, texto: form.texto, tipo: null }
    }
    const { adjuntoId, token } = propio as { adjuntoId: string; token: string }

    // Reanudación de un pendiente: mismo contenido; si el objeto ya está, se vincula sin volver a subir.
    if (r0.tipo === "reanudar" && r0.fila.estado === "pendiente") {
      const f = r0.fila
      if (f.huella !== huella) {
        await liberarLease(adjuntoId, token)
        return fallo("IDEMPOTENCIA_CONFLICTO")
      }
      let listo = !!f.storageKey && !!f.sha256 && (await verificarObjeto(almacen, f.storageKey, f.sha256, f.bytes ?? 0))
      if (!listo) {
        const rp = await poolProcesador().procesar(form.archivo)
        if (!rp.ok && rp.detalle === "aislamiento") {
          // No se procesó nada: el pendiente queda reanudable con la misma clave.
          await liberarLease(adjuntoId, token)
          return fallo("ADJUNTO_NO_DISPONIBLE", undefined, 60)
        }
        if (!rp.ok || rp.resultado.sha256 !== f.sha256 || !f.storageKey) {
          // El contenido ya no se puede reproducir igual: el objeto (si existe) se borra y la clave vence.
          await descartar(adjuntoId, token)
          return fallo("ADJUNTO_VENCIDO")
        }
        if (!(await renovarLease(adjuntoId, token))) return fallo("ADJUNTO_EN_CURSO", undefined, 2)
        listo = await subirVerificado(almacen, f.storageKey, rp.resultado.bytes, rp.resultado.mimeType, rp.resultado.sha256)
        if (!listo) {
          await liberarLease(adjuntoId, token)
          return fallo("ADJUNTO_NO_DISPONIBLE", undefined, 5)
        }
      }
      return vincular()
    }

    // Admisión nueva o reanudación de un admitido: procesar en el hijo y pasar a pendiente.
    const tipoOriginal = detectarTipo(form.archivo)
    const rp = await poolProcesador().procesar(form.archivo)
    if (!rp.ok && rp.detalle === "aislamiento") {
      // El archivo no llegó al hijo: el admitido queda reanudable con la misma clave cuando vuelva el aislamiento.
      await liberarLease(adjuntoId, token)
      return fallo("ADJUNTO_NO_DISPONIBLE", undefined, 60)
    }
    if (!rp.ok) {
      await rechazar(adjuntoId, token, rp.motivo)
      if (tipoOriginal === "pdf") return fallo("ADJUNTO_NO_ADMITIDO", MENSAJE_PDF_NO_PROCESADO)
      if (tipoOriginal === "imagen") return fallo("ADJUNTO_NO_ADMITIDO", "Imagen no admitida.")
      return fallo("ADJUNTO_NO_ADMITIDO")
    }
    const res = rp.resultado
    const procesado: Procesado = {
      tipo: res.tipo,
      mimeType: res.mimeType,
      bytes: res.bytes.length,
      sha256: res.sha256,
      ancho: res.ancho,
      alto: res.alto,
      paginas: res.paginas,
      nombre: res.tipo === "pdf" ? nombrePresentacion(form.nombre) : null,
    }
    const r1 = await t1({ autoridad, pedidoId, adjuntoId, token, huella, procesado })
    if (r1.tipo === "sin_acceso") return fallo("SIN_ACCESO")
    if (r1.tipo === "lease_perdido") return fallo("ADJUNTO_EN_CURSO", undefined, 2)
    if (!(await subirVerificado(almacen, r1.storageKey, res.bytes, res.mimeType, res.sha256))) {
      // Queda pendiente con el lease liberado: un reintento con la misma clave reanuda; si nadie reintenta, el
      // barrido lo descarta y borra lo que haya quedado.
      await liberarLease(adjuntoId, token)
      return fallo("ADJUNTO_NO_DISPONIBLE", undefined, 5)
    }
    return vincular(res.tipo)

    async function vincular(tipo: "imagen" | "pdf" | null = null): Promise<ResultadoSubida> {
      const r2 = await t2({ autoridad, pedidoId, adjuntoId, token, texto: (form as { texto: string }).texto })
      if (r2.tipo === "sin_acceso") return fallo("SIN_ACCESO")
      if (r2.tipo === "lease_perdido") return fallo("ADJUNTO_EN_CURSO", undefined, 2)
      return { ok: true, mensajeId: r2.mensajeId, nuevo: true, texto: (form as { texto: string }).texto, tipo }
    }
  } finally {
    ranura.liberar()
  }
}
