/// <reference types="bun-types" />

// T7-F19-C3-A0 — contratos deterministas de la proyección (§3.7) y del resolvedor de descargas (§3.8). Sin base de
// datos ni red: el lector, el almacén privado y la obtención heredada se inyectan.
import { createHash } from "crypto"
import { describe, expect, test } from "bun:test"
import {
  CLAVES_ADJUNTO,
  CLAVES_MENSAJE_CHAT,
  CLAVES_MENSAJE_PYR_PERSONAL,
  CLAVES_MENSAJE_PYR_TERMINAL,
  MENSAJE_FUENTE_SELECT,
  proyectarAdjunto,
  proyectarMensajeChat,
  proyectarMensajePyrPersonal,
  proyectarMensajePyrTerminal,
  vistaPreviaMensaje,
  type MensajeFuente,
} from "./proyeccion"
import { obtenerAdjuntoDeMensajeParaDescarga, obtenerAdjuntoParaDescarga, type DependenciasDescarga } from "./descarga"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT } from "@/lib/chat-attachment-deletion"

const FECHA = new Date("2026-12-13T12:00:00.000Z")
const IMG_URL = "https://res.cloudinary.com/demo/image/upload/v1/chat/ped-1/foto.png"
const PDF_URL = "https://res.cloudinary.com/demo/raw/upload/v1/chat/ped-1/doc.pdf"
const PROHIBIDAS = ["imagenUrl", "archivoUrl", "archivoNombre", "archivoTipo", "clienteId", "storageKey", "sha256"]

function mensaje(overrides: Partial<MensajeFuente> = {}): MensajeFuente {
  return {
    id: "m1",
    pedidoId: "ped-1",
    remitente: "cliente",
    texto: "hola",
    fecha: FECHA,
    leido: false,
    clienteId: "cli-1",
    imagenUrl: null,
    archivoUrl: null,
    archivoNombre: null,
    archivoTipo: null,
    adjunto: null,
    ...overrides,
  }
}

function privado(overrides: Record<string, unknown> = {}) {
  return {
    id: "adj-1",
    estado: "vinculado",
    tipo: "imagen",
    nombrePresentacion: "Comprobante",
    bytes: 2048,
    ancho: 640,
    alto: 480,
    ...overrides,
  }
}

function sinProhibidas(value: unknown) {
  const texto = JSON.stringify(value)
  for (const campo of PROHIBIDAS) expect([campo, texto.includes(`"${campo}"`)]).toEqual([campo, false])
  expect(texto).not.toContain("cloudinary")
  expect(texto).not.toContain("/uploads/")
}

describe("T7-F19-C3-A0 — proyección con campos permitidos", () => {
  test("la lectura fuente nunca selecciona storageKey, sha256, huella, autorRef ni idempotencyKey del adjunto", () => {
    expect(Object.keys(MENSAJE_FUENTE_SELECT.adjunto.select).sort()).toEqual(
      ["alto", "ancho", "bytes", "estado", "id", "nombrePresentacion", "tipo"].sort(),
    )
  })

  test("chat: claves exactas, fecha ISO, sin URLs ni clienteId", () => {
    const p = proyectarMensajeChat(mensaje({ imagenUrl: IMG_URL }))
    expect(Object.keys(p)).toEqual([...CLAVES_MENSAJE_CHAT])
    expect(p.fecha).toBe("2026-12-13T12:00:00.000Z")
    expect(Object.keys(p.adjunto!)).toEqual([...CLAVES_ADJUNTO])
    sinProhibidas(p)
  })

  test("PyR conserva sus contratos (texto/contenido null si vacío, emisor) con el mismo adjunto", () => {
    const t = proyectarMensajePyrTerminal(mensaje({ remitente: "vendedor", texto: "", archivoUrl: PDF_URL, archivoTipo: "application/pdf", archivoNombre: "doc.pdf" }))
    expect(Object.keys(t)).toEqual([...CLAVES_MENSAJE_PYR_TERMINAL])
    expect([t.remitente, t.texto, t.adjunto?.tipo, t.adjunto?.nombre]).toEqual(["vendedor", null, "pdf", "doc.pdf"])
    const p = proyectarMensajePyrPersonal(mensaje({ texto: "" }))
    expect(Object.keys(p)).toEqual([...CLAVES_MENSAJE_PYR_PERSONAL])
    expect([p.emisor, p.contenido, p.adjunto]).toEqual(["cliente", null, null])
    sinProhibidas([t, p])
  })

  test("heredado: id opaco h_<mensajeId>; imagen y PDF disponibles; otro tipo no disponible", () => {
    expect(proyectarAdjunto(mensaje({ imagenUrl: IMG_URL }))).toEqual({
      id: "h_m1", tipo: "imagen", nombre: "Imagen", bytes: null, ancho: null, alto: null, disponible: true,
    })
    expect(proyectarAdjunto(mensaje({ archivoUrl: PDF_URL, archivoTipo: "application/pdf", archivoNombre: "a/b\\c.pdf" }))).toEqual({
      id: "h_m1", tipo: "pdf", nombre: "abc.pdf", bytes: null, ancho: null, alto: null, disponible: true,
    })
    expect(proyectarAdjunto(mensaje({ archivoUrl: PDF_URL, archivoTipo: "text/html" }))?.disponible).toBe(false)
    expect(proyectarAdjunto(mensaje())).toBeNull()
  })

  test("privado: id de adjuntos_chat; sólo vinculado está disponible", () => {
    expect(proyectarAdjunto(mensaje({ adjunto: privado() }))).toEqual({
      id: "adj-1", tipo: "imagen", nombre: "Comprobante", bytes: 2048, ancho: 640, alto: 480, disponible: true,
    })
    for (const estado of ["eliminando", "eliminado", "pendiente"]) {
      expect(proyectarAdjunto(mensaje({ adjunto: privado({ estado }) }))?.disponible).toBe(false)
    }
    // Un heredado ya migrado a privado se describe por su fila privada, nunca por la URL vieja.
    expect(proyectarAdjunto(mensaje({ imagenUrl: IMG_URL, adjunto: privado({ id: "adj-9" }) }))?.id).toBe("adj-9")
  })

  test("mensaje de cuenta Cliente eliminada: texto enmascarado y sin adjunto, en todas las audiencias", () => {
    const m = mensaje({ clienteId: null, texto: "secreto", imagenUrl: IMG_URL, adjunto: privado() })
    expect(proyectarMensajeChat(m)).toMatchObject({ texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT, adjunto: null })
    expect(proyectarMensajePyrTerminal(m)).toMatchObject({ texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT, adjunto: null })
    expect(proyectarMensajePyrPersonal(m)).toMatchObject({ contenido: DELETED_CLIENT_CHAT_MESSAGE_TEXT, adjunto: null })
    // Un mensaje del negocio con clienteId null no se enmascara.
    expect(proyectarMensajeChat(mensaje({ remitente: "vendedor", clienteId: null })).texto).toBe("hola")
  })

  test("vista previa: texto, o «📷 Imagen» / «📄 nombre»; nunca una URL", () => {
    expect(vistaPreviaMensaje(mensaje())).toBe("hola")
    expect(vistaPreviaMensaje(mensaje({ texto: "", imagenUrl: IMG_URL }))).toBe("📷 Imagen")
    expect(vistaPreviaMensaje(mensaje({ texto: "", adjunto: privado({ tipo: "pdf", nombrePresentacion: "Recibo" }) }))).toBe("📄 Recibo")
    expect(vistaPreviaMensaje(mensaje({ texto: "" }))).toBeNull()
    expect(vistaPreviaMensaje(undefined)).toBeNull()
  })
})

// ============================================
// Resolvedor de descargas
// ============================================
const BYTES = new Uint8Array([1, 2, 3, 4, 5])
const SHA = createHash("sha256").update(BYTES).digest("hex")

type Fila = Record<string, unknown> & { id: string; pedidoId: string }

function lector(mensajes: Fila[], adjuntos: Array<Record<string, unknown>>) {
  const llamadas: Array<{ modelo: string; where: Record<string, unknown> }> = []
  return {
    llamadas,
    lector: {
      chatMensaje: {
        findFirst: async ({ where }: { where: { id: string; pedidoId: string } }) => {
          llamadas.push({ modelo: "chatMensaje", where })
          return mensajes.find((m) => m.id === where.id && m.pedidoId === where.pedidoId) ?? null
        },
      },
      adjuntoChat: {
        findFirst: async ({ where }: { where: { id: string; pedidoId: string } }) => {
          llamadas.push({ modelo: "adjuntoChat", where })
          return adjuntos.find((a) => a.id === where.id && a.pedidoId === where.pedidoId) ?? null
        },
      },
    } as unknown as DependenciasDescarga["lector"],
  }
}

function filaMensaje(overrides: Record<string, unknown> = {}): Fila {
  return { ...mensaje(), adjunto: null, ...overrides } as Fila
}

function filaPrivada(overrides: Record<string, unknown> = {}) {
  return {
    id: "adj-1",
    pedidoId: "ped-1",
    estado: "vinculado",
    origen: "subida",
    tipo: "imagen",
    mimeType: "image/png",
    bytes: BYTES.length,
    sha256: SHA,
    storageKey: "chat-adjuntos/k1",
    nombrePresentacion: "Comprobante",
    mensaje: filaMensaje(),
    ...overrides,
  }
}

function almacen(respuesta: Uint8Array | Error = BYTES) {
  const pedidos: Array<{ storageKey: string; maxBytes?: number; sha256?: string }> = []
  return {
    pedidos,
    almacen: () => ({
      get: async (input: { storageKey: string; maxBytes?: number; sha256?: string }) => {
        pedidos.push(input)
        if (respuesta instanceof Error) throw respuesta
        return respuesta
      },
    }),
  }
}

describe("T7-F19-C3-A0 — descarga autorizada de adjuntos", () => {
  test("privado: lee con storageKey, bytes y SHA registrados; imagen subida inline con cabeceras exactas", async () => {
    const a = almacen()
    const { lector: l } = lector([], [filaPrivada()])
    const r = await obtenerAdjuntoParaDescarga({ pedidoId: "ped-1", adjuntoId: "adj-1" }, { lector: l, almacen: a.almacen })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(a.pedidos).toEqual([{ storageKey: "chat-adjuntos/k1", maxBytes: BYTES.length, sha256: SHA }])
    expect(r.adjunto.headers).toEqual({
      "Content-Type": "image/png",
      "Content-Disposition": 'inline; filename="Comprobante.png"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    })
  })

  test("privado: PDF y heredado migrado siempre como attachment", async () => {
    const pdf = await obtenerAdjuntoParaDescarga(
      { pedidoId: "ped-1", adjuntoId: "adj-1" },
      { lector: lector([], [filaPrivada({ tipo: "pdf", mimeType: "application/pdf" })]).lector, almacen: almacen().almacen },
    )
    expect(pdf.ok && pdf.adjunto.headers["Content-Disposition"]).toBe('attachment; filename="Comprobante.pdf"')
    const migrado = await obtenerAdjuntoParaDescarga(
      { pedidoId: "ped-1", adjuntoId: "adj-1" },
      { lector: lector([], [filaPrivada({ origen: "heredado" })]).lector, almacen: almacen().almacen },
    )
    expect(migrado.ok && migrado.adjunto.headers["Content-Disposition"]).toBe('attachment; filename="Comprobante.png"')
  })

  test("privado: 404 si es de otro pedido, no está vinculado, el mensaje está enmascarado o la conversación no es visible", async () => {
    const casos: Array<[string, Record<string, unknown>, Parameters<typeof obtenerAdjuntoParaDescarga>[0]]> = [
      ["otro pedido", {}, { pedidoId: "ped-2", adjuntoId: "adj-1" }],
      ["pendiente", { estado: "pendiente", mensaje: null }, { pedidoId: "ped-1", adjuntoId: "adj-1" }],
      ["eliminando", { estado: "eliminando" }, { pedidoId: "ped-1", adjuntoId: "adj-1" }],
      ["enmascarado", { mensaje: filaMensaje({ clienteId: null }) }, { pedidoId: "ped-1", adjuntoId: "adj-1" }],
      ["repartidor en PyR", { mensaje: filaMensaje({ remitente: "repartidor" }) }, { pedidoId: "ped-1", adjuntoId: "adj-1", remitentesPermitidos: ["cliente", "vendedor"] }],
      ["mime no permitido", { mimeType: "image/svg+xml" }, { pedidoId: "ped-1", adjuntoId: "adj-1" }],
      ["tipo y mime incoherentes", { tipo: "pdf" }, { pedidoId: "ped-1", adjuntoId: "adj-1" }],
    ]
    for (const [nombre, override, input] of casos) {
      const a = almacen()
      const r = await obtenerAdjuntoParaDescarga(input, { lector: lector([], [filaPrivada(override)]).lector, almacen: a.almacen })
      expect([nombre, r]).toEqual([nombre, { ok: false, motivo: "no_encontrado" }])
      expect([nombre, a.pedidos.length]).toEqual([nombre, 0])
    }
  })

  test("privado: falla del almacén, SHA o tamaño distinto → no_disponible (nunca bytes sin verificar)", async () => {
    for (const respuesta of [new Error("caído"), new Uint8Array([1, 2, 3])]) {
      const r = await obtenerAdjuntoParaDescarga(
        { pedidoId: "ped-1", adjuntoId: "adj-1" },
        { lector: lector([], [filaPrivada()]).lector, almacen: almacen(respuesta).almacen },
      )
      expect(r).toEqual({ ok: false, motivo: "no_disponible" })
    }
  })

  test("heredado: valida la URL guardada, siempre attachment y nunca expone la URL", async () => {
    const recibidos: Array<Record<string, unknown>> = []
    const heredado: DependenciasDescarga["heredado"] = async (input) => {
      recibidos.push({ ...input })
      return {
        bytes: BYTES,
        headers: {
          "Content-Type": "image/png",
          "Content-Disposition": 'attachment; filename="imagen.png"',
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      }
    }
    const { lector: l } = lector([filaMensaje({ imagenUrl: IMG_URL })], [])
    const r = await obtenerAdjuntoParaDescarga({ pedidoId: "ped-1", adjuntoId: "h_m1" }, { lector: l, heredado })
    expect(r.ok).toBe(true)
    expect(recibidos).toEqual([{ url: IMG_URL, kind: "imagen", nombreDescarga: "imagen" }])
    if (r.ok) sinProhibidas(r.adjunto.headers)
  })

  test("heredado: 404 si es de otro pedido, enmascarado, ya migrado a privado, URL inválida o tipo no permitido", async () => {
    const casos: Array<[string, Fila, string]> = [
      ["otro pedido", filaMensaje({ imagenUrl: IMG_URL }), "ped-2"],
      ["enmascarado", filaMensaje({ imagenUrl: IMG_URL, clienteId: null }), "ped-1"],
      ["migrado", filaMensaje({ imagenUrl: IMG_URL, adjunto: { id: "adj-1" } }), "ped-1"],
      ["url de otro pedido", filaMensaje({ imagenUrl: "https://res.cloudinary.com/demo/image/upload/v1/chat/ped-9/foto.png" }), "ped-1"],
      ["url ajena", filaMensaje({ imagenUrl: "https://evil.example/foto.png" }), "ped-1"],
      ["archivo no pdf", filaMensaje({ archivoUrl: PDF_URL, archivoTipo: "text/html" }), "ped-1"],
      ["sin adjunto", filaMensaje(), "ped-1"],
    ]
    for (const [nombre, fila, pedidoId] of casos) {
      let llamado = false
      const r = await obtenerAdjuntoParaDescarga(
        { pedidoId, adjuntoId: "h_m1" },
        { lector: lector([fila], []).lector, heredado: async () => ((llamado = true), null) },
      )
      expect([nombre, r, llamado]).toEqual([nombre, { ok: false, motivo: "no_encontrado" }, false])
    }
  })

  test("ids malformados no consultan nada", async () => {
    for (const adjuntoId of ["", "h_", "x".repeat(161)]) {
      const l = lector([], [])
      const r = await obtenerAdjuntoParaDescarga({ pedidoId: "ped-1", adjuntoId }, { lector: l.lector })
      expect(r).toEqual({ ok: false, motivo: "no_encontrado" })
      expect(l.llamadas).toHaveLength(0)
    }
  })

  test("alias por mensaje: resuelve el adjunto proyectado del mensaje del mismo pedido", async () => {
    const fila = filaMensaje({ adjunto: { id: "adj-1", estado: "vinculado", tipo: "imagen", nombrePresentacion: "Comprobante", bytes: 5, ancho: 1, alto: 1 } })
    const l = lector([fila], [filaPrivada()])
    const r = await obtenerAdjuntoDeMensajeParaDescarga(
      { pedidoId: "ped-1", mensajeId: "m1", remitentesPermitidos: ["cliente", "vendedor"] },
      { lector: l.lector, almacen: almacen().almacen },
    )
    expect(r.ok).toBe(true)
    const otro = await obtenerAdjuntoDeMensajeParaDescarga({ pedidoId: "ped-2", mensajeId: "m1" }, { lector: l.lector, almacen: almacen().almacen })
    expect(otro).toEqual({ ok: false, motivo: "no_encontrado" })
  })
})
