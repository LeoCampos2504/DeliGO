/// <reference types="bun-types" />

// T7-F19-C3-A0 (§3.8) — la descarga interna del almacén privado no sigue redirecciones abiertas, corta por tamaño y
// verifica integridad. Lo usan la moderación de reseñas (sin cambios de contrato: get({ storageKey })) y, desde A0,
// la descarga de adjuntos privados de chat (con maxBytes y sha256 registrados).
import { createHash } from "crypto"
import { describe, expect, test } from "bun:test"
import {
  createPrivateEvidenceStorage,
  PRIVATE_DOWNLOAD_ALLOWED_REDIRECT_HOSTS,
  PRIVATE_DOWNLOAD_DEFAULT_MAX_BYTES,
  PrivateEvidenceStorageError,
  type PrivateEvidenceStorageClient,
} from "./private-evidence-storage"

const config = { cloudName: "test-cloud", apiKey: "test-key", apiSecret: "test-secret" }
const SIGNED = "https://api.cloudinary.com/v1_1/test-cloud/raw/download?signed=1"

function client(): PrivateEvidenceStorageClient {
  return {
    uploader: {
      upload: async (_source, options) => ({ public_id: String(options.public_id) }),
      destroy: async () => ({ result: "ok" }),
    },
    utils: { private_download_url: () => SIGNED },
  }
}

type Call = { url: string; init: RequestInit | undefined }

function storageWith(responses: Array<(url: string) => Response>) {
  const calls: Call[] = []
  const storage = createPrivateEvidenceStorage(config, {
    client: client(),
    fetcher: async (url, init) => {
      calls.push({ url: String(url), init })
      const next = responses.shift()
      if (!next) throw new Error("unexpected extra request")
      return next(String(url))
    },
  })
  return { storage, calls }
}

const redirect = (location: string, status = 302) => () => new Response(null, { status, headers: { location } })
const ok = (bytes: Uint8Array, headers: Record<string, string> = {}) => () =>
  new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers })

describe("T7-F19-C3-A0 — private storage get: redirects, size and integrity", () => {
  test("never follows redirects automatically and always sets a timeout signal", async () => {
    const { storage, calls } = storageWith([ok(new Uint8Array([1, 2]))])
    await expect(storage.get({ storageKey: "review-moderation/k" })).resolves.toEqual(new Uint8Array([1, 2]))
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(SIGNED)
    expect(calls[0].init?.redirect).toBe("manual")
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal)
  })

  test("accepts exactly one https redirect to the fixed CDN host inside the configured account", async () => {
    expect([...PRIVATE_DOWNLOAD_ALLOWED_REDIRECT_HOSTS]).toEqual(["res.cloudinary.com"])
    for (const status of [301, 302, 303, 307, 308]) {
      const { storage, calls } = storageWith([
        redirect("https://res.cloudinary.com/test-cloud/raw/authenticated/s--x--/v1/chat-adjuntos/abc", status),
        ok(new Uint8Array([7])),
      ])
      await expect(storage.get({ storageKey: "chat-adjuntos/abc" })).resolves.toEqual(new Uint8Array([7]))
      expect(calls.map((c) => c.url)).toEqual([
        SIGNED,
        "https://res.cloudinary.com/test-cloud/raw/authenticated/s--x--/v1/chat-adjuntos/abc",
      ])
      expect(calls[1].init?.redirect).toBe("manual")
    }
  })

  test("rejects redirects to another host, http, another account, credentials, ports or a second hop", async () => {
    const malos = [
      "https://evil.example/test-cloud/x",
      "http://res.cloudinary.com/test-cloud/x",
      "https://res.cloudinary.com/otra-cuenta/x",
      "https://res.cloudinary.com.evil.example/test-cloud/x",
      "https://user:pass@res.cloudinary.com/test-cloud/x",
      "https://res.cloudinary.com:8443/test-cloud/x",
      "//evil.example/test-cloud/x",
      "",
    ]
    for (const location of malos) {
      const { storage, calls } = storageWith([redirect(location)])
      await expect(storage.get({ storageKey: "chat-adjuntos/abc" })).rejects.toBeInstanceOf(PrivateEvidenceStorageError)
      expect([location, calls.length]).toEqual([location, 1])
    }
    const doble = storageWith([
      redirect("https://res.cloudinary.com/test-cloud/x"),
      redirect("https://res.cloudinary.com/test-cloud/y"),
    ])
    await expect(doble.storage.get({ storageKey: "chat-adjuntos/abc" })).rejects.toBeInstanceOf(PrivateEvidenceStorageError)
    expect(doble.calls).toHaveLength(2)
  })

  test("any non-200 final status fails (including 204/206)", async () => {
    for (const status of [204, 206, 403, 404, 500]) {
      const { storage } = storageWith([() => new Response(null, { status })])
      await expect(storage.get({ storageKey: "chat-adjuntos/abc" })).rejects.toBeInstanceOf(PrivateEvidenceStorageError)
    }
  })

  test("caps the body by declared Content-Length and by the bytes actually streamed", async () => {
    const declarado = storageWith([ok(new Uint8Array(4), { "content-length": "11" })])
    await expect(declarado.storage.get({ storageKey: "chat-adjuntos/abc", maxBytes: 10 })).rejects.toBeInstanceOf(
      PrivateEvidenceStorageError,
    )
    // Content-Length falso (menor que lo real): el corte ocurre igual al leer.
    const falso = storageWith([ok(new Uint8Array(11), { "content-length": "3" })])
    await expect(falso.storage.get({ storageKey: "chat-adjuntos/abc", maxBytes: 10 })).rejects.toBeInstanceOf(
      PrivateEvidenceStorageError,
    )
    const justo = storageWith([ok(new Uint8Array(10))])
    await expect(justo.storage.get({ storageKey: "chat-adjuntos/abc", maxBytes: 10 })).resolves.toHaveLength(10)
    expect(PRIVATE_DOWNLOAD_DEFAULT_MAX_BYTES).toBeGreaterThanOrEqual(10 * 1024 * 1024)
  })

  test("verifies SHA-256 when given, and fails on mismatch", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const sha = createHash("sha256").update(bytes).digest("hex")
    const bien = storageWith([ok(bytes)])
    await expect(bien.storage.get({ storageKey: "chat-adjuntos/abc", sha256: sha })).resolves.toEqual(bytes)
    const mal = storageWith([ok(new Uint8Array([1, 2, 3, 5]))])
    await expect(mal.storage.get({ storageKey: "chat-adjuntos/abc", sha256: sha })).rejects.toThrow(
      "Private evidence storage get failed",
    )
  })
})
