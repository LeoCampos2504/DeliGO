import { createHash, randomUUID } from "crypto"
import { v2 as cloudinary } from "cloudinary"

const PRIVATE_RESOURCE_TYPE = "raw"
const PRIVATE_DELIVERY_TYPE = "authenticated"
const PRIVATE_DOWNLOAD_TTL_SECONDS = 60
// T7-F19-C3-A0 (§3.8): la descarga interna no sigue redirecciones abiertas. Acepta una sola redirección, sólo
// https, sólo al CDN fijo del proveedor y sólo dentro de la cuenta configurada; con tiempo y bytes acotados.
export const PRIVATE_DOWNLOAD_ALLOWED_REDIRECT_HOSTS: ReadonlySet<string> = new Set(["res.cloudinary.com"])
export const PRIVATE_DOWNLOAD_TIMEOUT_MS = 10_000
// Tope por defecto: el mayor adjunto aceptado por cualquier consumidor (imagen de chat de 10 MB) con margen. Cada
// consumidor puede pasar uno menor (p. ej., los bytes exactos registrados).
export const PRIVATE_DOWNLOAD_DEFAULT_MAX_BYTES = 10 * 1024 * 1024 + 512 * 1024

export type PrivateEvidenceStorageConfig = {
  cloudName: string
  apiKey: string
  apiSecret: string
}

type CloudinaryOperationOptions = {
  cloud_name: string
  api_key: string
  api_secret: string
  secure: true
  resource_type: typeof PRIVATE_RESOURCE_TYPE
  type: typeof PRIVATE_DELIVERY_TYPE
}

export type PrivateEvidenceStorageClient = {
  uploader: {
    upload: (source: string, options: Record<string, unknown>) => Promise<{ public_id: string }>
    destroy: (storageKey: string, options: Record<string, unknown>) => Promise<{ result?: string }>
  }
  utils: {
    private_download_url: (storageKey: string, format: string, options: Record<string, unknown>) => string
  }
  /** API de administración (listado para la reconciliación de adjuntos de chat, T7-F19-C3-A1). */
  api?: {
    resources: (options: Record<string, unknown>) => Promise<{
      resources?: Array<{ public_id?: unknown; created_at?: unknown }>
      next_cursor?: unknown
    }>
  }
}

type PrivateEvidenceStorageFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

type PrivateEvidenceStorageDependencies = {
  client?: PrivateEvidenceStorageClient
  fetcher?: PrivateEvidenceStorageFetcher
  now?: () => number
}

export class PrivateEvidenceStorageError extends Error {
  constructor(operation: "put" | "get" | "delete" | "exists" | "list", options?: { cause?: unknown }) {
    super(`Private evidence storage ${operation} failed`, options)
    this.name = "PrivateEvidenceStorageError"
  }
}

function isRedirectStatus(status: number) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

function allowedRedirectTarget(location: string | null, base: string, cloudName: string): string | null {
  if (!location) return null
  let target: URL
  try {
    target = new URL(location, base)
  } catch {
    return null
  }
  if (target.protocol !== "https:") return null
  if (!PRIVATE_DOWNLOAD_ALLOWED_REDIRECT_HOSTS.has(target.hostname)) return null
  if (target.port !== "" || target.username !== "" || target.password !== "") return null
  if (!target.pathname.startsWith(`/${encodeURIComponent(cloudName)}/`)) return null
  return target.toString()
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = response.headers.get("content-length")
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    throw new Error("Private storage object exceeds the allowed size")
  }
  if (!response.body) return new Uint8Array(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new Error("Private storage object exceeds the allowed size")
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export function generatePrivateEvidenceStorageKey() {
  return `review-moderation/${randomUUID()}`
}

function operationOptions(config: PrivateEvidenceStorageConfig): CloudinaryOperationOptions {
  return {
    cloud_name: config.cloudName,
    api_key: config.apiKey,
    api_secret: config.apiSecret,
    secure: true,
    resource_type: PRIVATE_RESOURCE_TYPE,
    type: PRIVATE_DELIVERY_TYPE,
  }
}

export function createPrivateEvidenceStorage(
  config: PrivateEvidenceStorageConfig,
  dependencies: PrivateEvidenceStorageDependencies = {},
) {
  const client = dependencies.client ?? (cloudinary as unknown as PrivateEvidenceStorageClient)
  const fetcher = dependencies.fetcher ?? fetch
  const now = dependencies.now ?? Date.now
  const options = operationOptions(config)

  /** Solicitud firmada de 60 s con a lo sumo una redirección al CDN fijo (§12.3). */
  async function requestPrivate(storageKey: string): Promise<Response> {
    const privateDownloadUrl = client.utils.private_download_url(storageKey, "", {
      ...options,
      expires_at: Math.floor(now() / 1000) + PRIVATE_DOWNLOAD_TTL_SECONDS,
      attachment: false,
    })
    const request = (url: string) =>
      fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(PRIVATE_DOWNLOAD_TIMEOUT_MS) })

    let response = await request(privateDownloadUrl)
    if (isRedirectStatus(response.status)) {
      const target = allowedRedirectTarget(response.headers.get("location"), privateDownloadUrl, config.cloudName)
      await response.body?.cancel().catch(() => undefined)
      if (!target) throw new Error("Private storage redirect rejected")
      response = await request(target)
      if (isRedirectStatus(response.status)) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error("Private storage redirect rejected")
      }
    }
    return response
  }

  return {
    async put({ bytes, storageKey, mimeType }: { bytes: Uint8Array; storageKey: string; mimeType: string }) {
      try {
        const result = await client.uploader.upload(`data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`, {
          ...options,
          public_id: storageKey,
          overwrite: false,
          unique_filename: false,
          use_filename: false,
        })

        if (result.public_id !== storageKey) {
          throw new Error("Unexpected private storage key")
        }

        return { storageKey }
      } catch (error) {
        throw new PrivateEvidenceStorageError("put", { cause: error })
      }
    },

    /**
     * Obtiene los bytes con una URL firmada de 60 s generada en el servidor. Nunca sigue una redirección abierta:
     * a lo sumo una, https, al CDN fijo del proveedor y dentro de la cuenta configurada. Corta por tiempo y por
     * tamaño (`maxBytes`, por defecto el mayor adjunto aceptado) y, si se informa `sha256`, verifica la integridad.
     */
    async get({
      storageKey,
      maxBytes = PRIVATE_DOWNLOAD_DEFAULT_MAX_BYTES,
      sha256,
    }: {
      storageKey: string
      maxBytes?: number
      sha256?: string
    }): Promise<Uint8Array> {
      try {
        const response = await requestPrivate(storageKey)
        if (response.status !== 200) {
          await response.body?.cancel().catch(() => undefined)
          throw new Error(`Private storage retrieval returned HTTP ${response.status}`)
        }

        const bytes = await readBodyWithLimit(response, maxBytes)
        if (sha256 !== undefined && createHash("sha256").update(bytes).digest("hex") !== sha256) {
          throw new Error("Private storage object integrity mismatch")
        }
        return bytes
      } catch (error) {
        throw new PrivateEvidenceStorageError("get", { cause: error })
      }
    },

    /**
     * T7-F19-C3-A1: comprobación efectiva en el proveedor. true con HTTP 200, false sólo con HTTP 404; cualquier
     * otra respuesta es un error (nunca se presume la ausencia).
     */
    async exists({ storageKey }: { storageKey: string }): Promise<boolean> {
      try {
        const response = await requestPrivate(storageKey)
        await response.body?.cancel().catch(() => undefined)
        if (response.status === 200) return true
        if (response.status === 404) return false
        throw new Error(`Private storage probe returned HTTP ${response.status}`)
      } catch (error) {
        throw new PrivateEvidenceStorageError("exists", { cause: error })
      }
    },

    /** T7-F19-C3-A1: una página del listado por prefijo (reconciliación). Sólo claves y fechas de creación. */
    async list({ prefix, cursor }: { prefix: string; cursor?: string }): Promise<{ items: Array<{ storageKey: string; createdAt: Date | null }>; cursor: string | null }> {
      try {
        if (!client.api) throw new Error("Private storage listing unavailable")
        const result = await client.api.resources({ ...options, prefix, max_results: 500, ...(cursor ? { next_cursor: cursor } : {}) })
        const items = (result.resources ?? []).flatMap((r) => {
          if (typeof r.public_id !== "string") return []
          const created = typeof r.created_at === "string" ? new Date(r.created_at) : null
          return [{ storageKey: r.public_id, createdAt: created && !Number.isNaN(created.getTime()) ? created : null }]
        })
        return { items, cursor: typeof result.next_cursor === "string" && result.next_cursor ? result.next_cursor : null }
      } catch (error) {
        throw new PrivateEvidenceStorageError("list", { cause: error })
      }
    },

    async delete({ storageKey }: { storageKey: string }) {
      try {
        const result = await client.uploader.destroy(storageKey, {
          ...options,
          invalidate: true,
        })

        if (result.result !== "ok" && result.result !== "not found") {
          throw new Error("Unexpected private storage delete result")
        }
      } catch (error) {
        throw new PrivateEvidenceStorageError("delete", { cause: error })
      }
    },
  }
}
