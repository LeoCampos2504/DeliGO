/// <reference types="bun-types" />

// T7-F19-C3-A0 — contrato estático de la base de privacidad de adjuntos de chat. Comprueba en el código fuente lo que
// un test de comportamiento no puede cubrir por sí solo: que ninguna respuesta ni evento de chat se arme copiando el
// modelo, que los consumidores no lean URLs de almacenamiento y que la subida pública de chat quede retirada.
import { describe, expect, test } from "bun:test"
import fs from "fs"
import path from "path"

const RAIZ = path.join(__dirname, "..", "..")
const leer = (rel: string) => fs.readFileSync(path.join(RAIZ, rel), "utf8")
// Quita comentarios para que la documentación no dispare ni oculte coincidencias.
const codigo = (fuente: string) => fuente.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")

const RUTAS_LECTURA_CHAT = [
  "src/app/api/chat/mensajes/[pedidoId]/route.ts",
  "src/app/api/operaciones/pyr/mensajes/[pedidoId]/route.ts",
  "src/app/api/operativo/pyr/pedidos/[id]/mensajes/route.ts",
  // T7-F19-C3-C: lectura del chat del comprador invitado.
  "src/lib/chat-invitado.ts",
]

const RUTAS_DESCARGA = [
  "src/app/api/chat/mensajes/[pedidoId]/adjuntos/[adjuntoId]/route.ts",
  "src/app/api/operaciones/pyr/mensajes/[pedidoId]/adjuntos/[adjuntoId]/route.ts",
  "src/app/api/operativo/pyr/pedidos/[id]/mensajes/adjuntos/[adjuntoId]/route.ts",
  "src/app/api/operaciones/pyr/mensajes/[pedidoId]/[messageId]/adjunto/route.ts",
  "src/app/api/operativo/pyr/pedidos/[id]/mensajes/[messageId]/adjunto/route.ts",
  // T7-F19-C3-C: descarga del comprador invitado.
  "src/app/api/invitado/pedidos/[id]/chat/adjuntos/[adjuntoId]/route.ts",
]

describe("T7-F19-C3-A0 — proyecciones con campos permitidos", () => {
  test("las rutas de lectura de chat proyectan con la lista permitida y nunca seleccionan URLs a mano", () => {
    for (const rel of RUTAS_LECTURA_CHAT) {
      const fuente = codigo(leer(rel))
      expect([rel, fuente.includes("MENSAJE_FUENTE_SELECT")]).toEqual([rel, true])
      expect([rel, /imagenUrl:\s*true|archivoUrl:\s*true/.test(fuente)]).toEqual([rel, false])
      expect([rel, /\.\.\.\s*(m|mensaje|msg|fila|created|row)\b/.test(fuente)]).toEqual([rel, false])
    }
  })

  test("el evento realtime del chat lleva la proyección, nunca el modelo esparcido", () => {
    const ruta = codigo(leer("src/app/api/chat/mensajes/[pedidoId]/route.ts"))
    // T7-F19-C3-D: el mensaje confirmado por el núcleo compartido se relee con la proyección permitida (la misma del GET)
    // y esa proyección es el payload; la Terminal y el personal PyR publican por el mismo camino (avisos.ts).
    expect(ruta).toContain("const mensaje = await mensajeProyectado(resultado.mensajeId)")
    // T7-F19-C4: la ruta de la cuenta ya no publica por su cuenta: usa la publicación única de avisos.ts, la misma de
    // todos los productores, con esa proyección como payload.
    expect(ruta).toContain("await publicarMensajeChat(mensaje)")
    expect(ruta).not.toContain("publishRealtimeEvent")
    const avisos = codigo(leer("src/lib/adjuntos-chat/avisos.ts"))
    expect(avisos).toContain("return m ? proyectarMensajeChat(m) : null")
    expect(avisos).toContain("const mensaje = await mensajeProyectado(mensajeId)")
    expect(avisos).toContain("if (mensaje) await publicarMensajeChat(mensaje)")
    expect(avisos).toContain("payload: mensaje,")
    const invitado = codigo(leer("src/lib/realtime-invitado.ts"))
    expect(invitado).toContain("payload: mensaje,")
    expect(ruta).not.toMatch(/payload:\s*\{\s*\.\.\./)
    const publicador = codigo(leer("src/lib/realtime-publish.ts"))
    // T7-F19-C3-C (MC3-11): el payload sale de la proyección y, además, se rearma con las claves exactas del contrato
    // A0 que valida el servicio de chat en vivo, en el único punto por el que pasan todas las publicaciones.
    expect(publicador).toContain("type ChatMessageCreatedPayload = Pick<MensajeChatProyectado, (typeof CLAVES_EVENTO_MENSAJE_CHAT)[number]>")
    expect(publicador).toContain("const rawBody = JSON.stringify(cuerpoPublicable(event))")
    expect(publicador).not.toMatch(/imagenUrl|archivoUrl|clienteId/)
  })

  test("los tipos del cliente no tienen URLs de almacenamiento ni clienteId en el mensaje", () => {
    for (const rel of ["src/store/chat-store.ts", "src/lib/realtime-types.ts", "src/components/chat/chat-view.tsx"]) {
      const fuente = codigo(leer(rel))
      const tipo = rel.endsWith("chat-view.tsx")
        ? fuente.slice(fuente.indexOf("function MessageBubble"))
        : fuente.slice(fuente.search(/export interface (ChatMessage|RealtimeChatMessagePayload) \{/))
      const cuerpo = tipo.slice(0, tipo.indexOf("\n}\n") > 0 ? tipo.indexOf("\n}\n") : undefined)
      expect([rel, /message\.(imagenUrl|archivoUrl|archivoNombre|archivoTipo|clienteId)|\b(imagenUrl|archivoUrl|clienteId)\s*:/.test(cuerpo)]).toEqual([rel, false])
    }
  })

  test("la lista de conversaciones arma la vista previa con la proyección común", () => {
    const fuente = codigo(leer("src/app/api/chat/conversaciones/route.ts"))
    expect(fuente).toContain("select: MENSAJE_FUENTE_SELECT")
    expect(fuente).toContain("vistaPreviaMensaje(lastMsg)")
  })
})

describe("T7-F19-C3-A0 — descargas autorizadas", () => {
  test("toda ruta de descarga usa el resolvedor común y nunca redirige ni arma URLs de almacenamiento", () => {
    for (const rel of RUTAS_DESCARGA) {
      const fuente = codigo(leer(rel))
      expect([rel, /obtenerAdjunto(DeMensaje)?ParaDescarga\(/.test(fuente)]).toEqual([rel, true])
      expect([rel, /NextResponse\.redirect|Response\.redirect|Location|validateChat(Image|Pdf)Url|resolveAdjuntoBytes/.test(fuente)]).toEqual([rel, false])
    }
  })

  test("los heredados se entregan siempre como attachment; el PDF del visor PyR se descarga, no se embebe", () => {
    const stream = codigo(leer("src/lib/chat-adjunto-stream.ts"))
    expect(stream).toContain('cabecerasDescargaAdjunto({ contentType, disposition: "attachment", filename })')
    expect(stream).toContain('"Content-Security-Policy": "default-src \'none\'; sandbox"')
    expect(stream).toContain('"Cross-Origin-Resource-Policy": "same-origin"')
    const visor = codigo(leer("src/components/chat/attachment-preview-modal.tsx"))
    expect(visor).not.toContain("PdfViewerModal")
    expect(visor).toContain("Descargar PDF")
    const chat = codigo(leer("src/components/chat/chat-view.tsx"))
    expect(chat).not.toContain("PdfViewerModal")
    expect(chat).toContain("adjuntoDescargaHref(pedidoId, msg.adjunto.id, user?.type)")
  })

  test("el almacén privado no sigue redirecciones abiertas", () => {
    const fuente = codigo(leer("src/lib/private-evidence-storage.ts"))
    expect(fuente).not.toContain('redirect: "follow"')
    expect(fuente).toContain('redirect: "manual"')
  })
})

describe("T7-F19-C3-A0 — outbox heredado separado del privado", () => {
  test("el procesador público sólo toma jobs heredados (sin adjuntoId, cloudinary/local) con columnas previas a M80", () => {
    const fuente = codigo(leer("src/lib/chat-attachment-deletion.ts"))
    expect(fuente).toContain('const LEGACY_DELETION_JOB_WHERE = { adjuntoId: null, provider: { in: ["cloudinary", "local"] } }')
    const proc = fuente.slice(fuente.indexOf("export async function processPendingChatAttachmentDeletions"))
    expect(proc).toContain("where: LEGACY_DELETION_JOB_WHERE,")
    expect(proc).toContain("select: { id: true, provider: true, resourceType: true, identifier: true },")
    expect(proc).toContain("count({ where: LEGACY_DELETION_JOB_WHERE })")
  })
})

describe("T7-F19-C3-A0 — entrada pública retirada", () => {
  test("/api/upload ya no acepta la categoría chat (410 antes de guardar)", () => {
    const fuente = codigo(leer("src/app/api/upload/route.ts"))
    expect(fuente).toMatch(/const CATEGORIES = new Set<CategoriaSubida>\(\["productos", "agregados", "ingredientes", "logos", "banners", "fondos"\]\)/)
    expect(fuente).toContain('if (formData.get("category") === CATEGORIA_CHAT_RETIRADA)')
    expect(fuente.indexOf("CATEGORIA_CHAT_RETIRADA)")).toBeLessThan(fuente.indexOf("guardarArchivo("))
  })

  test("el POST del chat responde 410 ante campos de URL de adjunto y no persiste URLs", () => {
    const fuente = codigo(leer("src/app/api/chat/mensajes/[pedidoId]/route.ts"))
    expect(fuente).toContain('const CAMPOS_ADJUNTO_URL = ["imagenUrl", "archivoUrl", "archivoNombre", "archivoTipo"] as const')
    expect(fuente).toContain("{ status: 410 }")
    const crear = fuente.slice(fuente.indexOf("tx.chatMensaje.create("), fuente.indexOf("select: MENSAJE_FUENTE_SELECT", fuente.indexOf("tx.chatMensaje.create(")))
    expect(crear).not.toMatch(/imagenUrl|archivoUrl|archivoNombre|archivoTipo/)
  })
})
