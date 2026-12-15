const ORDER_ID_PATTERN = /^[^:]{1,128}$/
const IDENTIFIER_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/
const USER_TYPES = new Set(["cliente", "negocio", "repartidor"])
const MESSAGE_SENDERS = new Set(["cliente", "vendedor", "repartidor"])
// T7-F19-C4: "chat.message.created.comprador" es el evento del comprador invitado: mismo payload que el de cuentas y
// un campo de sobre `destinatario` (seudónimo del único permiso invitado vigente, o null). Sólo ese tipo admite el
// campo; el sobre de "chat.message.created" no cambia (un campo nuevo ahí repetiría F-C3-14 con servicios anteriores).
const COMPRADOR_EVENT_TYPE = "chat.message.created.comprador"
const DESTINATARIO_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const EVENT_TYPES = new Set([
  "chat.message.created",
  COMPRADOR_EVENT_TYPE,
  "chat.messages.read",
  "tracking.location.updated",
])

const ENVELOPE_FIELDS = new Set([
  "version",
  "type",
  "eventId",
  "resourceId",
  "occurredAt",
  "payload",
  "traceId",
  "destinatario",
])

// T7-F19-C3-A0 (§3.7): el evento chat.message.created lleva la proyección permitida del mensaje — id, pedidoId,
// remitente, texto, leido, fecha y adjunto (metadatos con id opaco, nunca una URL). Los campos heredados se siguen
// ACEPTANDO en la entrada sólo para tolerar, durante el despliegue, una web anterior que todavía publique la forma
// vieja; nunca se reenvían: la salida se reconstruye campo por campo (ver projectMessagePayload).
const MESSAGE_FIELDS = new Set([
  "id",
  "pedidoId",
  "remitente",
  "texto",
  "leido",
  "fecha",
  "adjunto",
  "imagenUrl",
  "archivoUrl",
  "archivoNombre",
  "archivoTipo",
  "clienteId",
])
const ATTACHMENT_FIELDS = ["id", "tipo", "nombre", "bytes", "ancho", "alto", "disponible"]
const ATTACHMENT_TYPES = new Set(["imagen", "pdf", "archivo"])
const LEGACY_ATTACHMENT_PREFIX = "h_"

const READ_FIELDS = new Set(["pedidoId", "readBy", "userType"])
const TRACKING_FIELDS = new Set(["pedidoId", "lat", "lng", "timestamp", "version"])

function schemaError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function assertOnlyFields(value, fields) {
  for (const key of Object.keys(value)) {
    if (!fields.has(key)) throw schemaError("SCHEMA_UNKNOWN_FIELD")
  }
}

function assertIdentifier(value, code = "SCHEMA_INVALID_IDENTIFIER") {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN.test(value)) throw schemaError(code)
  return value
}

function assertOrderId(value) {
  if (typeof value !== "string" || !ORDER_ID_PATTERN.test(value)) {
    throw schemaError("SCHEMA_INVALID_RESOURCE")
  }
  return value
}

function assertString(value, maxLength, code = "SCHEMA_INVALID_STRING") {
  if (typeof value !== "string" || value.length > maxLength) throw schemaError(code)
  return value
}

function assertNullableString(value, maxLength, code = "SCHEMA_INVALID_STRING") {
  if (value !== null && value !== undefined) assertString(value, maxLength, code)
  return value ?? null
}

function assertIsoDate(value, code = "SCHEMA_INVALID_DATE") {
  if (typeof value !== "string" || value.length > 80 || Number.isNaN(Date.parse(value))) {
    throw schemaError(code)
  }
  return value
}

function assertNullableDimension(value, max) {
  if (value === null) return null
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw schemaError("SCHEMA_INVALID_ATTACHMENT")
  return value
}

function validateAttachment(value) {
  if (value === null) return null
  if (!isPlainObject(value)) throw schemaError("SCHEMA_INVALID_ATTACHMENT")
  const keys = Object.keys(value)
  if (keys.length !== ATTACHMENT_FIELDS.length || !ATTACHMENT_FIELDS.every((key) => keys.includes(key))) {
    throw schemaError("SCHEMA_INVALID_ATTACHMENT")
  }
  if (typeof value.id !== "string" || !IDENTIFIER_PATTERN.test(value.id)) throw schemaError("SCHEMA_INVALID_ATTACHMENT")
  if (!ATTACHMENT_TYPES.has(value.tipo)) throw schemaError("SCHEMA_INVALID_ATTACHMENT")
  if (typeof value.nombre !== "string" || value.nombre.length > 120) throw schemaError("SCHEMA_INVALID_ATTACHMENT")
  if (typeof value.disponible !== "boolean") throw schemaError("SCHEMA_INVALID_ATTACHMENT")
  return {
    id: value.id,
    tipo: value.tipo,
    nombre: value.nombre,
    bytes: assertNullableDimension(value.bytes, 50 * 1024 * 1024),
    ancho: assertNullableDimension(value.ancho, 100000),
    alto: assertNullableDimension(value.alto, 100000),
    disponible: value.disponible,
  }
}

// Forma vieja (web anterior a C3-A0): nunca reenvía la URL; la traduce al adjunto heredado opaco `h_<mensajeId>`,
// que el cliente nuevo descarga por la ruta autorizada.
function legacyAttachment(payload) {
  const id = LEGACY_ATTACHMENT_PREFIX + payload.id
  if (!IDENTIFIER_PATTERN.test(id)) return null
  if (typeof payload.imagenUrl === "string" && payload.imagenUrl) {
    return { id, tipo: "imagen", nombre: "Imagen", bytes: null, ancho: null, alto: null, disponible: true }
  }
  if (typeof payload.archivoUrl === "string" && payload.archivoUrl) {
    const isPdf = payload.archivoTipo === "application/pdf"
    const nombre = typeof payload.archivoNombre === "string" && payload.archivoNombre ? payload.archivoNombre : "Comprobante"
    return { id, tipo: isPdf ? "pdf" : "archivo", nombre, bytes: null, ancho: null, alto: null, disponible: isPdf }
  }
  return null
}

function validateMessagePayload(payload, resourceId) {
  if (!isPlainObject(payload)) throw schemaError("SCHEMA_INVALID_PAYLOAD")
  assertOnlyFields(payload, MESSAGE_FIELDS)
  if (assertIdentifier(payload.id) === "") throw schemaError("SCHEMA_INVALID_PAYLOAD")
  if (assertOrderId(payload.pedidoId) !== resourceId) throw schemaError("SCHEMA_RESOURCE_MISMATCH")
  if (!MESSAGE_SENDERS.has(payload.remitente)) throw schemaError("SCHEMA_INVALID_PAYLOAD")
  assertString(payload.texto, 10000)
  assertNullableString(payload.imagenUrl, 2048)
  assertNullableString(payload.archivoUrl, 2048)
  assertNullableString(payload.archivoNombre, 120)
  assertNullableString(payload.archivoTipo, 120)
  if (typeof payload.leido !== "boolean") throw schemaError("SCHEMA_INVALID_PAYLOAD")
  assertIsoDate(payload.fecha)
  assertNullableString(payload.clienteId, 128)
  const hasAttachment = Object.prototype.hasOwnProperty.call(payload, "adjunto")
  const adjunto = hasAttachment ? validateAttachment(payload.adjunto) : legacyAttachment(payload)
  return projectMessagePayload(payload, adjunto)
}

// Salida exacta del evento: se construye campo por campo, nunca con el objeto recibido.
function projectMessagePayload(payload, adjunto) {
  return {
    id: payload.id,
    pedidoId: payload.pedidoId,
    remitente: payload.remitente,
    texto: payload.texto,
    leido: payload.leido,
    fecha: payload.fecha,
    adjunto,
  }
}

function validateReadPayload(payload, resourceId) {
  if (!isPlainObject(payload)) throw schemaError("SCHEMA_INVALID_PAYLOAD")
  assertOnlyFields(payload, READ_FIELDS)
  if (assertOrderId(payload.pedidoId) !== resourceId) throw schemaError("SCHEMA_RESOURCE_MISMATCH")
  assertIdentifier(payload.readBy)
  if (!USER_TYPES.has(payload.userType)) throw schemaError("SCHEMA_INVALID_PAYLOAD")
  return payload
}

function validateTrackingPayload(payload, resourceId) {
  if (!isPlainObject(payload)) throw schemaError("SCHEMA_INVALID_PAYLOAD")
  assertOnlyFields(payload, TRACKING_FIELDS)
  if (assertOrderId(payload.pedidoId) !== resourceId) throw schemaError("SCHEMA_RESOURCE_MISMATCH")
  if (!Number.isFinite(payload.lat) || payload.lat < -90 || payload.lat > 90) {
    throw schemaError("SCHEMA_INVALID_PAYLOAD")
  }
  if (!Number.isFinite(payload.lng) || payload.lng < -180 || payload.lng > 180) {
    throw schemaError("SCHEMA_INVALID_PAYLOAD")
  }
  assertIsoDate(payload.timestamp)
  if (payload.version !== undefined) {
    if (
      (typeof payload.version !== "number" && typeof payload.version !== "string") ||
      (typeof payload.version === "number" && !Number.isSafeInteger(payload.version)) ||
      (typeof payload.version === "string" && payload.version.length > 128)
    ) {
      throw schemaError("SCHEMA_INVALID_PAYLOAD")
    }
  }
  return payload
}

function parseAndValidateEnvelope(rawBody) {
  let parsed
  try {
    parsed = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody))
  } catch {
    throw schemaError("SCHEMA_INVALID_JSON")
  }

  if (!isPlainObject(parsed)) throw schemaError("SCHEMA_INVALID_ENVELOPE")
  assertOnlyFields(parsed, ENVELOPE_FIELDS)
  if (parsed.version !== 1) throw schemaError("SCHEMA_INVALID_VERSION")
  if (!EVENT_TYPES.has(parsed.type)) throw schemaError("SCHEMA_UNKNOWN_TYPE")
  assertIdentifier(parsed.eventId, "SCHEMA_INVALID_EVENT_ID")
  const resourceId = assertOrderId(parsed.resourceId)
  assertIsoDate(parsed.occurredAt)
  if (parsed.traceId !== undefined) assertIdentifier(parsed.traceId, "SCHEMA_INVALID_TRACE_ID")

  const tieneDestinatario = Object.prototype.hasOwnProperty.call(parsed, "destinatario")
  if (parsed.type === COMPRADOR_EVENT_TYPE) {
    if (!tieneDestinatario) throw schemaError("SCHEMA_INVALID_ENVELOPE")
    if (parsed.destinatario !== null && (typeof parsed.destinatario !== "string" || !DESTINATARIO_PATTERN.test(parsed.destinatario))) {
      throw schemaError("SCHEMA_INVALID_ENVELOPE")
    }
  } else if (tieneDestinatario) {
    throw schemaError("SCHEMA_UNKNOWN_FIELD")
  }

  if (parsed.type === "chat.message.created" || parsed.type === COMPRADOR_EVENT_TYPE) {
    parsed.payload = validateMessagePayload(parsed.payload, resourceId)
  } else if (parsed.type === "chat.messages.read") {
    validateReadPayload(parsed.payload, resourceId)
  } else {
    validateTrackingPayload(parsed.payload, resourceId)
  }

  return parsed
}

module.exports = {
  COMPRADOR_EVENT_TYPE,
  EVENT_TYPES,
  ORDER_ID_PATTERN,
  parseAndValidateEnvelope,
  schemaError,
}
