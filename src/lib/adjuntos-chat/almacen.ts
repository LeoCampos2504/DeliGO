// T7-F19-C3-A1: almacén privado de adjuntos de chat (diseño §3.1 y §3.10). Reutiliza private-evidence-storage
// (entrega authenticated, recurso raw, sin sobrescritura) con el prefijo fijo chat-adjuntos/. Sin configuración
// privada → AlmacenAdjuntosNoDisponible (503 ADJUNTO_NO_DISPONIBLE); nunca hay respaldo público.
import { getPrivateEvidenceStorage, PrivateEvidenceStorageNotConfiguredError } from "@/lib/private-evidence-storage-runtime"

export const PREFIJO_ADJUNTOS_CHAT = "chat-adjuntos/"
export const PROVEEDOR_PRIVADO = "cloudinary_privado"
export const RECURSO_PRIVADO = "raw"
const CLAVE = /^chat-adjuntos\/[A-Za-z0-9_-]{1,64}$/

export class AlmacenAdjuntosNoDisponible extends Error {
  constructor() {
    super("Almacén privado de adjuntos no configurado")
    this.name = "AlmacenAdjuntosNoDisponible"
  }
}

export interface AlmacenAdjuntos {
  put(p: { storageKey: string; bytes: Uint8Array; mimeType: string }): Promise<void>
  get(p: { storageKey: string; sha256?: string; maxBytes?: number }): Promise<Uint8Array>
  exists(p: { storageKey: string }): Promise<boolean>
  delete(p: { storageKey: string }): Promise<void>
  list(p: { cursor?: string }): Promise<{ items: Array<{ storageKey: string; createdAt: Date | null }>; cursor: string | null }>
}

export function claveAdjunto(adjuntoId: string): string {
  const clave = `${PREFIJO_ADJUNTOS_CHAT}${adjuntoId}`
  if (!CLAVE.test(clave)) throw new Error("Identificador de adjunto no admitido")
  return clave
}

export function esClaveAdjunto(clave: string): boolean {
  return CLAVE.test(clave)
}

function exigirClave(clave: string): string {
  if (!CLAVE.test(clave)) throw new Error("Clave fuera del prefijo de adjuntos")
  return clave
}

let reemplazo: AlmacenAdjuntos | null = null

/** Sólo pruebas: sustituye el almacén (sin red ni credenciales). */
export function usarAlmacenAdjuntosParaPruebas(almacen: AlmacenAdjuntos | null): void {
  reemplazo = almacen
}

export function obtenerAlmacenAdjuntos(): AlmacenAdjuntos {
  if (reemplazo) return reemplazo
  let base: ReturnType<typeof getPrivateEvidenceStorage>
  try {
    base = getPrivateEvidenceStorage()
  } catch (e) {
    if (e instanceof PrivateEvidenceStorageNotConfiguredError) throw new AlmacenAdjuntosNoDisponible()
    throw e
  }
  return {
    async put({ storageKey, bytes, mimeType }) {
      await base.put({ storageKey: exigirClave(storageKey), bytes, mimeType })
    },
    get: ({ storageKey, sha256, maxBytes }) => base.get({ storageKey: exigirClave(storageKey), sha256, maxBytes }),
    exists: ({ storageKey }) => base.exists({ storageKey: exigirClave(storageKey) }),
    delete: ({ storageKey }) => base.delete({ storageKey: exigirClave(storageKey) }),
    list: ({ cursor }) => base.list({ prefix: PREFIJO_ADJUNTOS_CHAT, cursor }),
  }
}
