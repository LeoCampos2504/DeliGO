// T7-F19-C4: cliente en vivo del comprador invitado — aislamiento de la cuenta, 404 como sesión inválida, fusión por id
// sin adelantar la revisión, instantánea del servidor como autoridad y sondeo condicionado.
import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { QueryClient } from "@tanstack/react-query"
import { aplicarInstantaneaInvitado, claveChatInvitado, fusionarMensajeEnVivoInvitado, type ChatInvitadoCliente } from "./chat-invitado-cliente"
import { pedirSalaInvitado, pedirTokenInvitado } from "./realtime-invitado-cliente"

const leer = (p: string) => readFileSync(p, "utf8")
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")

const mensaje = (id: string, fecha: string, extra: Record<string, unknown> = {}) =>
  ({ id, pedidoId: "p1", remitente: "vendedor", texto: "t-" + id, leido: false, fecha, adjunto: null, autorInvitado: false, ...extra }) as never

const chat = (revision: number, mensajes: unknown[]): ChatInvitadoCliente =>
  ({ historyRevision: revision, abierto: true, mensajes: mensajes as never, pedido: { id: "p1" } as never })

const fetchOriginal = globalThis.fetch
afterEach(() => {
  globalThis.fetch = fetchOriginal
})

describe("aislamiento entre cuenta e invitado", () => {
  test("el código invitado no usa el transporte, el proveedor ni las rutas de la cuenta", () => {
    for (const archivo of ["src/lib/realtime-invitado-cliente.ts", "src/hooks/use-chat-invitado-en-vivo.ts", "src/components/pedidos-invitado/chat-invitado.tsx"]) {
      const codigo = sinComentarios(leer(archivo))
      expect(codigo).not.toMatch(/realtime-provider|useRealtime|\/api\/realtime\/|fetchRealtimeTokenResult|authorizeRealtimeRoomResult|tracking:watch|sendTrackingLocation/)
    }
    const transporte = sinComentarios(leer("src/lib/realtime-invitado-cliente.ts"))
    expect(transporte).toContain("new RealtimeManager({ fetchActorToken: pedirTokenInvitado, authorizeRoom: pedirSalaInvitado })")
    expect(transporte).toContain('credentials: "same-origin"')
  })

  test("la conexión existe sólo con la hoja abierta y visible", () => {
    const ui = sinComentarios(leer("src/components/pedidos-invitado/chat-invitado.tsx"))
    expect(ui).toContain("activa: abierta && visible")
    const hook = sinComentarios(leer("src/hooks/use-chat-invitado-en-vivo.ts"))
    expect(hook).toContain("if (!activa) return")
    expect(hook).toContain("sala.current?.release()")
  })
})

describe("credenciales del invitado", () => {
  test("un 404 de la ruta invitada se trata como sesión inválida (401 para el gestor)", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ code: "PEDIDO_NO_DISPONIBLE" }), { status: 404 })) as unknown as typeof fetch
    await expect(pedirTokenInvitado()).rejects.toMatchObject({ status: 401 })
    await expect(pedirSalaInvitado("p1", ["chat:read"])).rejects.toMatchObject({ status: 401 })
  })

  test("la sala nunca acepta scopes de tracking aunque el servidor los mandara", async () => {
    const pedidos: string[] = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      pedidos.push(String(url) + " " + String(init.body))
      return new Response(JSON.stringify({ ok: true, token: "x".repeat(40), scopes: ["chat:read", "tracking:watch", "chat:typing"], expiresIn: 120 }), { status: 200 })
    }) as unknown as typeof fetch
    const r = await pedirSalaInvitado("p1", ["chat:read", "chat:typing"])
    expect(r.scopes).toEqual(["chat:read", "chat:typing"])
    expect(pedidos).toEqual(['/api/invitado/realtime/sala {"pedidoId":"p1"}'])
  })
})

describe("historial: fusión en vivo y reconciliación", () => {
  test("el mensaje en vivo se agrega una vez, ordenado, sin tocar la revisión", () => {
    const qc = new QueryClient()
    const clave = claveChatInvitado(1, "p1")
    qc.setQueryData(clave, chat(7, [mensaje("a", "2026-12-15T00:00:01Z"), mensaje("c", "2026-12-15T00:00:03Z")]))
    const evento = { id: "b", pedidoId: "p1", remitente: "vendedor", texto: "hola", leido: false, fecha: "2026-12-15T00:00:02Z", adjunto: null } as never
    fusionarMensajeEnVivoInvitado(qc, 1, "p1", evento)
    fusionarMensajeEnVivoInvitado(qc, 1, "p1", evento)
    const datos = qc.getQueryData<ChatInvitadoCliente>(clave)!
    expect(datos.historyRevision).toBe(7)
    expect(datos.mensajes.map((m) => m.id)).toEqual(["a", "b", "c"])
  })

  test("un evento de otro pedido o de otra generación no se mezcla", () => {
    const qc = new QueryClient()
    qc.setQueryData(claveChatInvitado(1, "p1"), chat(1, []))
    fusionarMensajeEnVivoInvitado(qc, 1, "p1", { id: "x", pedidoId: "p2", remitente: "vendedor", texto: "", leido: false, fecha: "2026-12-15T00:00:00Z", adjunto: null } as never)
    fusionarMensajeEnVivoInvitado(qc, 2, "p1", { id: "y", pedidoId: "p1", remitente: "vendedor", texto: "", leido: false, fecha: "2026-12-15T00:00:00Z", adjunto: null } as never)
    expect(qc.getQueryData<ChatInvitadoCliente>(claveChatInvitado(1, "p1"))!.mensajes).toHaveLength(0)
    expect(qc.getQueryData(claveChatInvitado(2, "p1"))).toBeUndefined()
  })

  test("la instantánea del servidor reemplaza versiones locales (enmascarado) y conserva lo recibido después", () => {
    const previo = chat(3, [mensaje("a", "2026-12-15T00:00:01Z"), mensaje("b", "2026-12-15T00:00:05Z")])
    const servidor = chat(4, [mensaje("a", "2026-12-15T00:00:01Z", { texto: "[mensaje eliminado]" })])
    const r = aplicarInstantaneaInvitado(previo, servidor)
    expect(r.historyRevision).toBe(4)
    expect(r.mensajes.map((m) => [m.id, m.texto])).toEqual([["a", "[mensaje eliminado]"], ["b", "t-b"]])
  })

  test("sin cambios (misma referencia) la instantánea no se toca", () => {
    const previo = chat(3, [mensaje("a", "2026-12-15T00:00:01Z")])
    expect(aplicarInstantaneaInvitado(previo, previo)).toBe(previo)
  })
})
