// T7-F19-C4: tiempo real del comprador invitado en el monolito — seudónimo, tokens con `aut`, evento del comprador con
// destinatario recalculado por intento (G2), fallo de publicación sin efectos, órdenes G3 y publicación única.
import { beforeEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "fs"
import { decodeJwt } from "jose"

mock.module("@/lib/db", () => ({ db: {} }))

process.env.REALTIME_SOCKET_TOKEN_SECRET = "test-only-realtime-secret-01234567890123456789"
process.env.REALTIME_INTERNAL_SERVICE_URL = "http://chat.test"
process.env.REALTIME_INTERNAL_PUBLISH_SECRET = "test-only-internal-publish-secret-01234567890123456789"

const {
  emitirCapacidadInvitado, emitirTokenInvitado, enviarOrdenRevocacionInvitado, publicarMensajeComprador, seudonimoInvitado,
} = await import("./realtime-invitado")

type Llamada = { url: string; body: Record<string, unknown> }
let llamadas: Llamada[]
let respuestas: number[]

const fetchImpl = async (url: RequestInfo | URL, init?: RequestInit) => {
  llamadas.push({ url: String(url), body: JSON.parse(String(init?.body)) })
  const status = respuestas.shift() ?? 200
  return new Response(JSON.stringify({ ok: status < 300 }), { status, headers: { "Content-Type": "application/json" } })
}
const opciones = { fetchImpl, sleep: async () => {} }

const mensaje = {
  id: "msg-1", pedidoId: "pedido-1", remitente: "vendedor", texto: "hola", leido: false, fecha: "2026-12-15T00:00:00.000Z",
  adjunto: null, autorInvitado: false,
} as never

beforeEach(() => {
  llamadas = []
  respuestas = []
})

describe("identidad y tokens del invitado", () => {
  test("el seudónimo es estable, opaco y distinto por sesión", () => {
    const a = seudonimoInvitado("sesion-a")
    expect(a).toBe(seudonimoInvitado("sesion-a"))
    expect(a).not.toBe(seudonimoInvitado("sesion-b"))
    expect(a).toMatch(/^inv_[A-Za-z0-9_-]{32}$/)
    expect(a).not.toContain("sesion-a")
  })

  test("token y capacidad llevan aut, familia invitado, sólo chat:read y chat:typing, y 120 s", async () => {
    const aut = Date.now() - 50
    const t = decodeJwt(await emitirTokenInvitado({ sesionId: "sesion-a", aut }))
    expect(t).toMatchObject({ kind: "socket-actor", userType: "invitado", sub: seudonimoInvitado("sesion-a"), sid: "sesion-a", aut, scopes: [] })
    expect((t.exp as number) - (t.iat as number)).toBe(120)
    const c = decodeJwt(await emitirCapacidadInvitado({ sesionId: "sesion-a", pedidoId: "pedido-1", aut }))
    expect(c).toMatchObject({ kind: "room-capability", userType: "invitado", aut, pedidoId: "pedido-1", room: "pedido:pedido-1", scopes: ["chat:read", "chat:typing"] })
  })
})

describe("evento del comprador (G2)", () => {
  test("sin destinatario vigente no publica nada", async () => {
    const r = await publicarMensajeComprador(mensaje, { ...opciones, destinatario: async () => null })
    expect(r).toBeNull()
    expect(llamadas).toHaveLength(0)
  })

  test("publica el tipo del comprador con el destinatario y sólo las claves del contrato", async () => {
    const r = await publicarMensajeComprador(mensaje, { ...opciones, destinatario: async () => "inv_x" })
    expect(r?.status).toBe("success")
    expect(llamadas).toHaveLength(1)
    expect(llamadas[0].url).toBe("http://chat.test/internal/realtime/publish")
    expect(llamadas[0].body).toMatchObject({ type: "chat.message.created.comprador", eventId: "msg-1", destinatario: "inv_x" })
    expect(Object.keys(llamadas[0].body.payload as object).sort()).toEqual(["adjunto", "fecha", "id", "leido", "pedidoId", "remitente", "texto"])
  })

  test("el reintento recalcula el destinatario: una revocación entre intentos no reutiliza el anterior", async () => {
    respuestas = [503, 200]
    const destinos = ["inv_x", null]
    const r = await publicarMensajeComprador(mensaje, { ...opciones, destinatario: async () => destinos.shift() ?? null })
    expect(r?.status).toBe("success")
    expect(llamadas.map((l) => l.body.destinatario)).toEqual(["inv_x", null])
  })

  test("si falla la consulta del destinatario no lanza (las cuentas ya recibieron su evento)", async () => {
    const r = await publicarMensajeComprador(mensaje, { ...opciones, destinatario: async () => { throw new Error("db") } })
    expect(r).toBeNull()
    expect(llamadas).toHaveLength(0)
  })

  test("fallo de publicación sin conexión: devuelve failed y no lanza", async () => {
    respuestas = [503, 503]
    const r = await publicarMensajeComprador(mensaje, { ...opciones, destinatario: async () => "inv_x" })
    expect(r?.status).toBe("failed")
  })
})

describe("órdenes G3", () => {
  test("revocar-sesion lleva el seudónimo, nunca el id de sesión", async () => {
    await enviarOrdenRevocacionInvitado({ accion: "revocar-sesion", sesionId: "sesion-a" }, { ...opciones, revocadaEn: 1234 })
    expect(llamadas[0].url).toBe("http://chat.test/internal/realtime/revocar")
    const b = llamadas[0].body
    expect(b).toMatchObject({ kind: "revocacion-invitado", accion: "revocar-sesion", sub: seudonimoInvitado("sesion-a"), revocadaEn: 1234 })
    expect(Object.keys(b).sort()).toEqual(["accion", "kind", "ordenId", "revocadaEn", "sub"])
    expect(JSON.stringify(b)).not.toContain("sesion-a")
  })

  test("revocar-acceso (C5/C6) sólo nombra ese pedido", async () => {
    await enviarOrdenRevocacionInvitado({ accion: "revocar-acceso", sesionId: "sesion-a", pedidoId: "pedido-1" }, opciones)
    expect(llamadas[0].body).toMatchObject({ accion: "revocar-acceso", pedidoId: "pedido-1" })
  })

  test("si el servicio no responde, no lanza", async () => {
    respuestas = [503, 503]
    const r = await enviarOrdenRevocacionInvitado({ accion: "revocar-sesion", sesionId: "sesion-a" }, opciones)
    expect(r?.status).toBe("failed")
  })
})

describe("productores: una sola publicación por camino", () => {
  const leer = (p: string) => readFileSync(p, "utf8")
  test("ninguna ruta publica mensajes por fuera de publicarMensajeChat", () => {
    for (const ruta of [
      "src/app/api/chat/mensajes/[pedidoId]/route.ts",
      "src/app/api/chat/mensajes/[pedidoId]/adjunto/route.ts",
      "src/app/api/invitado/pedidos/[id]/chat/route.ts",
      "src/app/api/invitado/pedidos/[id]/chat/adjunto/route.ts",
      "src/app/api/operaciones/pyr/mensajes/[pedidoId]/route.ts",
      "src/app/api/operaciones/pyr/mensajes/[pedidoId]/adjunto/route.ts",
      "src/app/api/operativo/pyr/pedidos/[id]/mensajes/route.ts",
      "src/app/api/operativo/pyr/pedidos/[id]/mensajes/adjunto/route.ts",
    ]) {
      expect(leer(ruta)).not.toContain("publishRealtimeEvent")
    }
    const avisos = leer("src/lib/adjuntos-chat/avisos.ts")
    expect(avisos.split("type: \"chat.message.created\"").length - 1).toBe(1)
    expect(avisos.split("await publicarMensajeComprador(mensaje)").length - 1).toBe(1)
  })

  test("el cierre de sesión invitada envía revocar-sesion después de revocar", () => {
    const ruta = leer("src/app/api/invitado/sesion/route.ts")
    const i = ruta.indexOf("const revocada = await revocarSesionInvitado(db, req, response)")
    const j = ruta.indexOf("enviarOrdenRevocacionInvitado({ accion: \"revocar-sesion\", sesionId: revocada })")
    expect(i).toBeGreaterThan(0)
    expect(j).toBeGreaterThan(i)
  })
})
