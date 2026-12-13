// T7-F19-C3-A0 (§3.7) — el evento chat.message.created sale con la proyección permitida: nunca reenvía URLs de
// almacenamiento ni clienteId, valida el adjunto con claves exactas y tolera (traduciendo) la forma vieja durante el
// despliegue. El relay heredado del navegador sólo reenvía texto.
const { describe, test } = require("node:test")
const assert = require("node:assert/strict")
const { parseAndValidateEnvelope } = require("../internal-publish-schema")
const { sanitizeLegacyMessage } = require("../index")

const FECHA = "2026-12-13T12:00:00.000Z"
const CLAVES = ["id", "pedidoId", "remitente", "texto", "leido", "fecha", "adjunto"]

function sobre(payload) {
  return JSON.stringify({
    version: 1,
    type: "chat.message.created",
    eventId: "m1",
    resourceId: "ped-1",
    occurredAt: FECHA,
    payload: { id: "m1", pedidoId: "ped-1", remitente: "cliente", texto: "", leido: false, fecha: FECHA, ...payload },
  })
}

const ADJUNTO = { id: "adj-1", tipo: "imagen", nombre: "Comprobante", bytes: 2048, ancho: 640, alto: 480, disponible: true }

describe("C3-A0 — chat.message.created con adjunto proyectado", () => {
  test("acepta la forma nueva y la reemite con claves exactas", () => {
    const { payload } = parseAndValidateEnvelope(sobre({ adjunto: ADJUNTO }))
    assert.deepEqual(Object.keys(payload), CLAVES)
    assert.deepEqual(payload.adjunto, ADJUNTO)
    assert.deepEqual(parseAndValidateEnvelope(sobre({ texto: "hola", adjunto: null })).payload.adjunto, null)
  })

  test("nunca reenvía URLs ni clienteId aunque lleguen en la entrada", () => {
    const { payload } = parseAndValidateEnvelope(
      sobre({ adjunto: ADJUNTO, imagenUrl: "https://res.cloudinary.com/x/foto.png", clienteId: "cli-1" }),
    )
    assert.deepEqual(Object.keys(payload), CLAVES)
    assert.equal(JSON.stringify(payload).includes("cloudinary"), false)
  })

  test("traduce la forma vieja al adjunto heredado opaco h_<id>", () => {
    const img = parseAndValidateEnvelope(sobre({ imagenUrl: "https://res.cloudinary.com/x/foto.png", archivoUrl: null, archivoNombre: null, archivoTipo: null, clienteId: "cli-1" }))
    assert.deepEqual(img.payload.adjunto, { id: "h_m1", tipo: "imagen", nombre: "Imagen", bytes: null, ancho: null, alto: null, disponible: true })
    const pdf = parseAndValidateEnvelope(sobre({ archivoUrl: "https://res.cloudinary.com/x/doc.pdf", archivoNombre: "doc.pdf", archivoTipo: "application/pdf" }))
    assert.deepEqual(pdf.payload.adjunto, { id: "h_m1", tipo: "pdf", nombre: "doc.pdf", bytes: null, ancho: null, alto: null, disponible: true })
    const texto = parseAndValidateEnvelope(sobre({ texto: "hola", imagenUrl: null, archivoUrl: null, clienteId: null }))
    assert.equal(texto.payload.adjunto, null)
    for (const r of [img, pdf, texto]) assert.deepEqual(Object.keys(r.payload), CLAVES)
  })

  test("rechaza adjuntos con claves de más o de menos, tipos o medidas inválidas", () => {
    const malos = [
      { ...ADJUNTO, url: "https://res.cloudinary.com/x" },
      (({ disponible, ...resto }) => resto)(ADJUNTO),
      { ...ADJUNTO, tipo: "svg" },
      { ...ADJUNTO, id: "con espacio" },
      { ...ADJUNTO, nombre: "x".repeat(121) },
      { ...ADJUNTO, bytes: -1 },
      { ...ADJUNTO, ancho: 1.5 },
      { ...ADJUNTO, disponible: "si" },
      "adj-1",
      [],
    ]
    for (const adjunto of malos) {
      assert.throws(() => parseAndValidateEnvelope(sobre({ adjunto })), { code: "SCHEMA_INVALID_ATTACHMENT" })
    }
    assert.throws(() => parseAndValidateEnvelope(sobre({ storageKey: "chat-adjuntos/x" })), { code: "SCHEMA_UNKNOWN_FIELD" })
  })
})

describe("C3-A0 — relay heredado del navegador", () => {
  const actor = { userType: "cliente", userId: "cli-1" }

  test("sólo reenvía texto, sin URLs ni clienteId y con adjunto null", () => {
    const limpio = sanitizeLegacyMessage(
      { id: "m1", texto: "hola", imagenUrl: "https://res.cloudinary.com/x/foto.png", adjunto: ADJUNTO, clienteId: "otro", leido: true, fecha: FECHA },
      "ped-1",
      actor,
    )
    assert.deepEqual(limpio, { id: "m1", pedidoId: "ped-1", remitente: "cliente", texto: "hola", leido: true, fecha: FECHA, adjunto: null })
  })

  test("un mensaje sólo con adjunto no se reenvía por este camino (llega por el puente del servidor)", () => {
    assert.equal(sanitizeLegacyMessage({ id: "m1", texto: "", imagenUrl: "https://res.cloudinary.com/x/foto.png" }, "ped-1", actor), null)
    assert.equal(sanitizeLegacyMessage({ id: "m1", texto: "", adjunto: ADJUNTO }, "ped-1", actor), null)
  })
})
