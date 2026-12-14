/// <reference types="bun-types" />
// T7-F19-C3-A1: autoridad privada de adjuntos contra PostgreSQL REAL efímero, con M80 y M81.
// Almacén en memoria (sin red ni credenciales) y procesador real (hijo con el pool). Datos ficticios con prefijo.
// Cubre: subida y vinculación atómica, idempotencia (replay, conflicto, reanudación tras fallo del almacén),
// verificación SHA-256 del objeto, cuotas por operaciones reales, reservas del pedido, fencing del lease,
// revalidación transaccional (cuenta, dueño, Terminal y personal PyR) y descarte con job ante revocación.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import sharp from "sharp"
import { db } from "@/lib/db"
import { hashSessionToken, OPERATIONAL_SESSION_USER_TYPE } from "@/lib/auth"
import { autoridadCuenta, autoridadPersonal, autoridadTerminal, type AutoridadSubida } from "./actores"
import { usarAlmacenAdjuntosParaPruebas, type AlmacenAdjuntos } from "./almacen"
import { estadoAdmision } from "./admision"
import { t0 } from "./autoridad"
import { PoolProcesador, poolProcesador, reemplazarPoolProcesador } from "./procesador/pool"
import { subirAdjuntoChat } from "./subida"

setDefaultTimeout(120_000)

const testDatabaseUrl = process.env.DELIGO_TEST_DATABASE_URL
const integracion = Boolean(
  testDatabaseUrl &&
    process.env.DATABASE_URL === testDatabaseUrl &&
    process.env.DELIGO_EPHEMERAL_TEST_DB === "1" &&
    (process.env.DELIGO_ENVIRONMENT ?? "").toUpperCase() === "TESTING" &&
    /@(127\.0\.0\.1|localhost)(:\d+)?\//.test(testDatabaseUrl),
)
const it = integracion ? test : test.skip
const P = `c3sub-${randomUUID().slice(0, 8)}-`

// --- almacén en memoria ------------------------------------------------------------------------------------------
const objetos = new Map<string, Uint8Array>()
let falloPut = false
let falloGet = false
const almacen: AlmacenAdjuntos = {
  async put({ storageKey, bytes }) {
    if (falloPut) throw new Error("put caído")
    if (!objetos.has(storageKey)) objetos.set(storageKey, bytes) // overwrite: false
  },
  async get({ storageKey, sha256 }) {
    if (falloGet) throw new Error("get caído")
    const b = objetos.get(storageKey)
    if (!b) throw new Error("404")
    if (sha256 && createHash("sha256").update(b).digest("hex") !== sha256) throw new Error("integridad")
    return b
  },
  async exists({ storageKey }) {
    return objetos.has(storageKey)
  },
  async delete({ storageKey }) {
    objetos.delete(storageKey)
  },
  async list() {
    return { items: [...objetos.keys()].map((storageKey) => ({ storageKey, createdAt: null })), cursor: null }
  },
}

// --- datos ficticios ---------------------------------------------------------------------------------------------
let negocioId = ""
let clienteId = ""
let tokenCliente = ""
let tokenDueno = ""
let jpeg: Buffer

async function pedido(estado = "recibido"): Promise<string> {
  const p = await db.pedido.create({
    data: {
      negocioId,
      clienteId,
      negocioSlug: `${P}negocio`,
      negocioNombre: `${P}negocio`,
      clienteNombre: `${P}cliente`,
      total: 100,
      totalProductos: 100,
      metodoEntrega: "retiro",
      estado,
    },
  })
  return p.id
}

async function sesion(userId: string, userType: string): Promise<string> {
  const token = randomUUID()
  await db.sesion.create({ data: { token: hashSessionToken(token), userId, userType, expiresAt: new Date(Date.now() + 3_600_000) } })
  return token
}

function solicitud(archivo: Uint8Array, opciones: { clave?: string | null; texto?: string; nombre?: string } = {}): Request {
  const form = new FormData()
  form.append("file", new File([archivo as Uint8Array<ArrayBuffer>], opciones.nombre ?? "foto.jpg"))
  if (opciones.texto !== undefined) form.append("texto", opciones.texto)
  const headers: Record<string, string> = {}
  if (opciones.clave !== null) headers["idempotency-key"] = opciones.clave ?? randomUUID()
  return new Request("http://local.test/api/chat/mensajes/x/adjunto", { method: "POST", body: form, headers })
}

const cliente = () => autoridadCuenta({ token: tokenCliente, userId: clienteId, userType: "cliente" })

beforeAll(async () => {
  if (!integracion) return
  usarAlmacenAdjuntosParaPruebas(almacen)
  const negocio = await db.negocio.create({
    data: { nombre: `${P}negocio`, slug: `${P}negocio`, usuario: `${P}negocio`, email: `${P}negocio@example.test`, password: "fixture", aprobado: true, suspendido: false, empleadosActivos: true },
  })
  negocioId = negocio.id
  const c = await db.cliente.create({ data: { nombre: `${P}cliente`, email: `${P}cliente@example.test` } })
  clienteId = c.id
  tokenCliente = await sesion(clienteId, "cliente")
  tokenDueno = await sesion(negocioId, "negocio")
  jpeg = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#3a6" } }).jpeg().toBuffer()
})

afterAll(async () => {
  usarAlmacenAdjuntosParaPruebas(null)
  await poolProcesador().apagar()
  if (integracion) await db.$disconnect()
})

describe("subida privada del Cliente", () => {
  it("sube, verifica y vincula en una transacción; replay devuelve el mismo mensaje", async () => {
    const pedidoId = await pedido()
    const clave = randomUUID()
    const r = await subirAdjuntoChat(solicitud(jpeg, { clave, texto: "Comprobante" }), { pedidoId, autoridad: cliente() })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const a = await db.adjuntoChat.findFirstOrThrow({ where: { pedidoId } })
    expect(a.estado).toBe("vinculado")
    expect(a.mensajeId).toBe(r.mensajeId)
    expect(a.subidaLeaseToken).toBeNull()
    expect(a.bytesReservados).toBe(a.bytes ?? -1)
    expect(a.storageKey).toBe(`chat-adjuntos/${a.id}`)
    const objeto = objetos.get(a.storageKey!)!
    expect(createHash("sha256").update(objeto).digest("hex")).toBe(a.sha256!.trim())
    const m = await db.chatMensaje.findUniqueOrThrow({ where: { id: r.mensajeId } })
    expect([m.remitente, m.texto, m.clienteId, m.imagenUrl, m.archivoUrl]).toEqual(["cliente", "Comprobante", clienteId, null, null])
    expect((await db.pedido.findUniqueOrThrow({ where: { id: pedidoId } })).chatRevision).toBe(1)

    const replay = await subirAdjuntoChat(solicitud(jpeg, { clave, texto: "Comprobante" }), { pedidoId, autoridad: cliente() })
    expect(replay).toMatchObject({ ok: true, mensajeId: r.mensajeId, nuevo: false })
    expect(await db.chatMensaje.count({ where: { pedidoId } })).toBe(1)
    const ops = await db.operacionAdjuntoChat.findMany({ where: { pedidoId }, orderBy: { creadoEn: "asc" } })
    expect(ops.map((o) => o.clase)).toEqual(["admision", "replay"])
    expect(ops.every((o) => (o.bytesLeidos ?? 0) > jpeg.length)).toBe(true)

    const conflicto = await subirAdjuntoChat(solicitud(jpeg, { clave, texto: "Otro texto" }), { pedidoId, autoridad: cliente() })
    expect(conflicto).toMatchObject({ ok: false, status: 409, codigo: "IDEMPOTENCIA_CONFLICTO" })
    expect(estadoAdmision()).toEqual({ enCurso: 0, reservado: 0 })
  })

  it("sin clave de idempotencia, formato no admitido y multipart inválido", async () => {
    const pedidoId = await pedido()
    expect(await subirAdjuntoChat(solicitud(jpeg, { clave: null }), { pedidoId, autoridad: cliente() })).toMatchObject({ status: 400, codigo: "IDEMPOTENCIA_REQUERIDA" })
    const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).gif().toBuffer()
    expect(await subirAdjuntoChat(solicitud(gif), { pedidoId, autoridad: cliente() })).toMatchObject({ status: 422, codigo: "ADJUNTO_NO_ADMITIDO" })
    const malo = new Request("http://local.test/x", { method: "POST", body: "no es multipart", headers: { "idempotency-key": randomUUID(), "content-type": "text/plain" } })
    expect(await subirAdjuntoChat(malo, { pedidoId, autoridad: cliente() })).toMatchObject({ status: 400, codigo: "MULTIPART_INVALIDO" })
    const filas = await db.adjuntoChat.findMany({ where: { pedidoId }, orderBy: { creadoEn: "asc" } })
    expect(filas.map((f) => [f.estado, f.motivoRechazo])).toEqual([["rechazado", "formato_no_permitido"], ["rechazado", "multipart_invalido"]])
    expect(await db.chatMensaje.count({ where: { pedidoId } })).toBe(0)
  })

  it("cuota por operaciones reales: el sexto intento del minuto en el pedido se rechaza (incluye rechazados)", async () => {
    const pedidoId = await pedido()
    const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).gif().toBuffer()
    for (let i = 0; i < 5; i++) await subirAdjuntoChat(solicitud(gif), { pedidoId, autoridad: cliente() })
    expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad: cliente() })).toMatchObject({ status: 429, codigo: "ADJUNTO_CUOTA" })
    expect(await db.operacionAdjuntoChat.count({ where: { pedidoId } })).toBe(5)
  })

  it("reserva de almacenamiento del pedido: 50 MB incluyen las reservas en curso", async () => {
    const pedidoId = await pedido()
    for (let i = 0; i < 4; i++) {
      await db.adjuntoChat.create({
        data: { pedidoId, origen: "subida", autorTipo: "negocio", autorRef: negocioId, idempotencyKey: randomUUID(), estado: "admitido", bytesReservados: 11 * 1024 * 1024 },
      })
    }
    expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad: cliente() })).toMatchObject({ status: 409, codigo: "ADJUNTO_LIMITE_PEDIDO" })
  })

  it("sin acceso: otro Cliente, pedido finalizado o sesión cerrada", async () => {
    const otro = await db.cliente.create({ data: { nombre: `${P}otro`, email: `${P}otro@example.test` } })
    const tokenOtro = await sesion(otro.id, "cliente")
    const pedidoId = await pedido()
    expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad: autoridadCuenta({ token: tokenOtro, userId: otro.id, userType: "cliente" }) })).toMatchObject({ codigo: "SIN_ACCESO" })
    const entregado = await pedido("entregado")
    expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId: entregado, autoridad: cliente() })).toMatchObject({ codigo: "SIN_ACCESO" })
    await db.sesion.deleteMany({ where: { token: hashSessionToken(tokenOtro) } })
    expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad: autoridadCuenta({ token: tokenOtro, userId: otro.id, userType: "cliente" }) })).toMatchObject({ codigo: "SIN_ACCESO" })
    expect(await db.adjuntoChat.count({ where: { pedidoId } })).toBe(0)
  })

  it("almacén caído después de T1: queda pendiente sin lease y la misma clave reanuda y vincula", async () => {
    const pedidoId = await pedido()
    const clave = randomUUID()
    falloPut = true
    falloGet = true
    const r = await subirAdjuntoChat(solicitud(jpeg, { clave }), { pedidoId, autoridad: cliente() })
    falloPut = false
    falloGet = false
    expect(r).toMatchObject({ status: 503, codigo: "ADJUNTO_NO_DISPONIBLE" })
    const a = await db.adjuntoChat.findFirstOrThrow({ where: { pedidoId } })
    expect([a.estado, a.subidaLeaseToken]).toEqual(["pendiente", null])
    const r2 = await subirAdjuntoChat(solicitud(jpeg, { clave }), { pedidoId, autoridad: cliente() })
    expect(r2).toMatchObject({ ok: true, nuevo: true })
    const b = await db.adjuntoChat.findUniqueOrThrow({ where: { id: a.id } })
    expect([b.estado, b.subidaLeaseVersion]).toEqual(["vinculado", 2])
  })

  it("DC-4: sin aislamiento obligatorio responde 503, no procesa y la misma clave reanuda cuando vuelve", async () => {
    const pedidoId = await pedido()
    const clave = randomUUID()
    const dir = mkdtempSync(join(tmpdir(), "deligo-c3-sin-aislar-"))
    const original = poolProcesador()
    try {
      const hijo = join(dir, "sin-aislar.ts")
      const j = JSON.stringify({ hola: true, aislamiento: { plataforma: "linux-x64", noNewPrivs: true, landlockAbi: null, landlock: false, seccomp: true, entornoPadreBloqueado: false, error: null } })
      await Bun.write(hijo, `const j = new TextEncoder().encode(${JSON.stringify(j)}); const s = new Uint8Array(8 + j.length); const d = new DataView(s.buffer); d.setUint32(0, j.length, true); s.set(j, 4); d.setUint32(4 + j.length, 0, true); process.stdout.write(s); setInterval(() => {}, 1000)`)
      const sinAislar = new PoolProcesador({ rutaHijo: hijo, exigirAislamiento: true })
      reemplazarPoolProcesador(sinAislar)
      expect(await subirAdjuntoChat(solicitud(jpeg, { clave }), { pedidoId, autoridad: cliente() })).toMatchObject({ status: 503, codigo: "ADJUNTO_NO_DISPONIBLE" })
      const a = await db.adjuntoChat.findFirstOrThrow({ where: { pedidoId } })
      expect([a.estado, a.subidaLeaseToken, a.storageKey]).toEqual(["admitido", null, null])
      // Durante el rechazo, otra subida responde 503 sin admitir nada nuevo ni contar cuota.
      expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad: cliente() })).toMatchObject({ status: 503, codigo: "ADJUNTO_NO_DISPONIBLE" })
      expect(await db.adjuntoChat.count({ where: { pedidoId } })).toBe(1)
      expect(sinAislar.metricas.enviados).toBe(0)
      await sinAislar.apagar()
    } finally {
      reemplazarPoolProcesador(original)
      rmSync(dir, { recursive: true, force: true })
    }
    const r = await subirAdjuntoChat(solicitud(jpeg, { clave }), { pedidoId, autoridad: cliente() })
    expect(r).toMatchObject({ ok: true, nuevo: true })
  })

  it("fencing: con el lease vigente otra solicitud con la misma clave recibe ADJUNTO_EN_CURSO", async () => {
    const pedidoId = await pedido()
    const clave = randomUUID()
    const r1 = await t0({ autoridad: cliente(), pedidoId, idempotencyKey: clave })
    expect(r1.tipo).toBe("nuevo")
    expect((await t0({ autoridad: cliente(), pedidoId, idempotencyKey: clave })).tipo).toBe("en_curso")
    // Un token ajeno no puede confirmar la fila (trigger de M80).
    const intruso = (async () => db.$executeRawUnsafe(
      `UPDATE "adjuntos_chat" SET "estado" = 'rechazado', "motivoRechazo" = 'abandono', "leaseTokenPresentado" = $1::uuid WHERE "pedidoId" = $2`,
      randomUUID(),
      pedidoId,
    ))()
    await expect(intruso).rejects.toThrow(/DELIGO_C3_LEASE_NO_TITULAR/)
  })

  it("revocación entre T1 y T2: descartado con su job de borrado de la clave exacta", async () => {
    const pedidoId = await pedido()
    const base = cliente()
    let llamadas = 0
    const revocable: AutoridadSubida = { ...base, revalidar: async (tx, p) => (++llamadas >= 3 ? false : base.revalidar(tx, p)) }
    const r = await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad: revocable })
    expect(r).toMatchObject({ codigo: "SIN_ACCESO" })
    const a = await db.adjuntoChat.findFirstOrThrow({ where: { pedidoId } })
    expect(a.estado).toBe("descartado")
    const job = await db.chatAttachmentDeletionJob.findUniqueOrThrow({ where: { adjuntoId: a.id } })
    expect([job.provider, job.resourceType, job.identifier, job.reclamadoEn]).toEqual(["cloudinary_privado", "raw", a.storageKey, null])
    expect(await db.chatMensaje.count({ where: { pedidoId } })).toBe(0)
  })
})

describe("revalidación de las familias del negocio", () => {
  it("dueño con sesión de cuenta", async () => {
    const pedidoId = await pedido()
    const r = await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad: autoridadCuenta({ token: tokenDueno, userId: negocioId, userType: "negocio" }) })
    expect(r.ok).toBe(true)
    if (r.ok) expect((await db.chatMensaje.findUniqueOrThrow({ where: { id: r.mensajeId } })).remitente).toBe("vendedor")
  })

  it("Terminal con scope pyr.mensajes.responder; revocada → sin acceso", async () => {
    const terminal = await db.terminalOperativa.create({
      data: { negocioId, estado: "activo", perfil: "personalizado", areas: JSON.stringify(["pyr"]), scopes: JSON.stringify(["pyr.ver", "pyr.mensajes.responder"]) },
    })
    const crudo = randomUUID()
    const tokenHash = createHash("sha256").update(crudo).digest("hex")
    await db.sesionTerminalOperativa.create({ data: { terminalSalonId: terminal.id, tokenHash, expiresAt: new Date(Date.now() + 3_600_000) } })
    const autoridad = autoridadTerminal({ tokenHash, terminalId: terminal.id, negocioId })
    const pedidoId = await pedido()
    expect((await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad })).ok).toBe(true)
    await db.terminalOperativa.update({ where: { id: terminal.id }, data: { revokedAt: new Date() } })
    expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad })).toMatchObject({ codigo: "SIN_ACCESO" })
  })

  it("personal PyR con área efectiva pyr; cambio de área → sin acceso", async () => {
    const cuenta = await db.cuentaOperativa.create({ data: { nombre: `${P}personal`, email: `${P}personal@example.test` } })
    const empleado = await db.empleado.create({ data: { nombre: `${P}empleado`, codigo: "E1", negocioId, cuentaOperativaId: cuenta.id, areaOperativa: "pyr" } })
    const token = await sesion(cuenta.id, OPERATIONAL_SESSION_USER_TYPE)
    const autoridad = autoridadPersonal({ token, cuentaId: cuenta.id, empleadoId: empleado.id, negocioId })
    const pedidoId = await pedido()
    expect((await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad })).ok).toBe(true)
    await db.empleado.update({ where: { id: empleado.id }, data: { areaOperativa: "salon" } })
    expect(await subirAdjuntoChat(solicitud(jpeg), { pedidoId, autoridad })).toMatchObject({ codigo: "SIN_ACCESO" })
  })
})
