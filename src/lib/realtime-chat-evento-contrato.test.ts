/// <reference types="bun-types" />

// T7-F19-C3-C (corrección MC3-11): contrato cruzado entre la web y el servicio de chat en vivo. El servicio valida el
// payload de chat.message.created con claves exactas; en TESTING rechazó todos los mensajes (SCHEMA_UNKNOWN_FIELD)
// porque la proyección HTTP ganó `autorInvitado`. Acá el cuerpo que realmente sale de publishRealtimeEvent se pasa
// por el validador real del servicio, con mensajes de cuenta, de negocio e invitados, con y sin adjunto.
import { beforeEach, describe, expect, test } from "bun:test"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { proyectarMensajeChat, type MensajeFuente } from "@/lib/adjuntos-chat/proyeccion"
import { CLAVES_EVENTO_MENSAJE_CHAT, publishRealtimeEvent } from "@/lib/realtime-publish"

const requerir = createRequire(import.meta.url)
const { parseAndValidateEnvelope } = requerir(
  resolve(import.meta.dir, "..", "..", "mini-services", "chat-service", "internal-publish-schema.js"),
) as { parseAndValidateEnvelope: (raw: string) => { payload: Record<string, unknown> } }

const FECHA = new Date("2026-12-14T23:00:00.000Z")

function fuente(extra: Partial<MensajeFuente>): MensajeFuente {
  return {
    id: "msg-1",
    pedidoId: "ped-1",
    remitente: "cliente",
    texto: "hola",
    fecha: FECHA,
    leido: false,
    clienteId: null,
    imagenUrl: null,
    archivoUrl: null,
    archivoNombre: null,
    archivoTipo: null,
    autorInvitado: false,
    enmascaradoEn: null,
    adjunto: null,
    ...extra,
  }
}

const ADJUNTO = { id: "adj-1", estado: "vinculado", tipo: "pdf", nombrePresentacion: "Comprobante.pdf", bytes: 2048, ancho: null, alto: null }

const CASOS: Array<[string, MensajeFuente]> = [
  ["texto del invitado", fuente({ autorInvitado: true })],
  ["comprobante del invitado", fuente({ autorInvitado: true, texto: "", adjunto: ADJUNTO })],
  ["texto de la cuenta Cliente", fuente({ clienteId: "cli-1" })],
  ["texto del negocio", fuente({ remitente: "vendedor" })],
  ["adjunto heredado", fuente({ clienteId: "cli-1", imagenUrl: "https://res.cloudinary.com/x/foto.png" })],
]

async function cuerpoPublicado(payload: ReturnType<typeof proyectarMensajeChat>): Promise<string> {
  let cuerpo = ""
  const resultado = await publishRealtimeEvent(
    { version: 1, type: "chat.message.created", eventId: payload.id, resourceId: payload.pedidoId, occurredAt: payload.fecha, payload },
    {
      fetchImpl: async (_url, init = {}) => {
        cuerpo = String(init.body)
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
    },
  )
  expect(resultado.status).toBe("success")
  return cuerpo
}

beforeEach(() => {
  process.env.REALTIME_INTERNAL_SERVICE_URL = "http://internal-chat.test"
  process.env.REALTIME_INTERNAL_PUBLISH_SECRET = "test-only-internal-publish-secret-01234567890123456789"
})

describe("chat.message.created — la web publica lo que el servicio de chat en vivo acepta", () => {
  for (const [nombre, m] of CASOS) {
    test(nombre, async () => {
      const proyectado = proyectarMensajeChat(m)
      const cuerpo = await cuerpoPublicado(proyectado)
      const enviado = JSON.parse(cuerpo).payload as Record<string, unknown>
      expect(Object.keys(enviado).sort()).toEqual([...CLAVES_EVENTO_MENSAJE_CHAT].sort())
      expect("autorInvitado" in enviado).toBe(false)
      const { payload } = parseAndValidateEnvelope(cuerpo)
      expect(payload).toEqual({
        id: proyectado.id,
        pedidoId: proyectado.pedidoId,
        remitente: proyectado.remitente,
        texto: proyectado.texto,
        leido: proyectado.leido,
        fecha: proyectado.fecha,
        adjunto: proyectado.adjunto,
      })
    })
  }

  test("el servicio sigue rechazando claves desconocidas (la protección no se relajó)", () => {
    const sobre = JSON.stringify({
      version: 1, type: "chat.message.created", eventId: "msg-1", resourceId: "ped-1", occurredAt: FECHA.toISOString(),
      payload: { ...proyectarMensajeChat(fuente({ autorInvitado: true })) },
    })
    expect(() => parseAndValidateEnvelope(sobre)).toThrow("SCHEMA_UNKNOWN_FIELD")
  })
})
