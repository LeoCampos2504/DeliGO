// T7-F19-C4: cliente en vivo del comprador invitado — aislamiento de la cuenta, 404 como sesión inválida, fusión por id
// sin adelantar la revisión, instantánea del servidor como autoridad y sondeo condicionado.
import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { QueryClient } from "@tanstack/react-query"
import { aplicarInstantaneaInvitado, claveChatInvitado, fusionarMensajeEnVivoInvitado, type ChatInvitadoCliente } from "./chat-invitado-cliente"
import { abrirSalaEnVivoInvitado, escucharNavegadorInvitado, pedirSalaInvitado, pedirTokenInvitado } from "./realtime-invitado-cliente"
import { RealtimeManager } from "./realtime-manager"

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
    expect(hook).toContain("sala.cerrar()")
    expect(hook).toContain("abrirSalaEnVivoInvitado(")
    expect(hook).toContain("escucharNavegadorInvitado(gestor)")
    expect(hook).not.toContain("getConnectionState() === \"connected\"")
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

// --- H-C4-03: sala en vivo con el gestor real (RealtimeManager) y un socket simulado ---------------------------------
type Oyente = (...args: unknown[]) => void
class SocketSimulado {
  connected = false
  readonly oyentes = new Map<string, Set<Oyente>>()
  constructor(private readonly unirse: () => boolean) {}
  on(evento: string, h: Oyente) {
    const s = this.oyentes.get(evento) ?? new Set<Oyente>()
    s.add(h)
    this.oyentes.set(evento, s)
    return this
  }
  off(evento: string, h?: Oyente) {
    if (!h) this.oyentes.delete(evento)
    else this.oyentes.get(evento)?.delete(h)
    return this
  }
  emit(evento: string, ...args: unknown[]) {
    if (evento === "join-order-room" && typeof args[1] === "function") {
      const ack = args[1] as (r: unknown) => void
      const ok = this.unirse()
      queueMicrotask(() => ack({ ok }))
    }
    return true
  }
  connect() {
    queueMicrotask(() => {
      this.connected = true
      this.servidor("connect")
    })
    return this
  }
  disconnect() {
    const estaba = this.connected
    this.connected = false
    if (estaba) this.servidor("disconnect", "io client disconnect")
    return this
  }
  servidor(evento: string, ...args: unknown[]) {
    for (const h of [...(this.oyentes.get(evento) ?? [])]) h(...args)
  }
}

const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms))

function gestorReal(opciones: { unirse?: () => boolean; autorizar?: (n: number) => Promise<{ token: string; expiresIn: number }>; ahora?: () => number; enLinea?: () => boolean; tokens?: { n: number } } = {}) {
  const sockets: SocketSimulado[] = []
  let autorizaciones = 0
  const gestor = new RealtimeManager({
    getSocketUrl: () => "http://realtime.test",
    createSocket: () => {
      const s = new SocketSimulado(opciones.unirse ?? (() => true))
      sockets.push(s)
      return s as never
    },
    fetchActorToken: async () => {
      if (opciones.tokens) opciones.tokens.n += 1
      return { token: "actor-" + "x".repeat(40), expiresIn: 120 }
    },
    authorizeRoom: async () => {
      autorizaciones += 1
      return opciones.autorizar ? opciones.autorizar(autorizaciones) : { token: "cap-" + "x".repeat(40), expiresIn: 120 }
    },
    isOnline: opciones.enLinea ?? (() => true),
    isVisible: () => true,
    reconnectBaseMs: 1,
    reconnectMaxMs: 5,
    random: () => 0,
    ...(opciones.ahora ? { now: opciones.ahora } : {}),
  })
  gestor.setActor({ userId: "invitado:1", userType: "invitado" })
  return { gestor, sockets }
}

describe("H-C4-03: el sondeo de 30 s depende de la sala unida y vigente, no del socket", () => {
  test("unión confirmada → activa; caída del socket → inactiva; reconexión y nueva unión → activa otra vez", async () => {
    const { gestor, sockets } = gestorReal()
    const cambios: boolean[] = []
    const sala = abrirSalaEnVivoInvitado({ gestor, pedidoId: "p1", alCambiar: (a) => cambios.push(a), intervaloMs: 60_000 })
    await esperar(20)
    expect(sala.activa()).toBe(true)
    sockets[0].disconnect()
    sala.revisar()
    expect(sala.activa()).toBe(false)
    await esperar(60)
    sala.revisar()
    expect(sockets.length).toBeGreaterThan(1)
    expect(sala.activa()).toBe(true)
    expect(cambios).toEqual([true, false, true])
    sala.cerrar()
    expect(sala.activa()).toBe(false)
  })

  test("socket conectado pero sala rechazada (capacidad o unión) → nunca activa", async () => {
    const rechazoUnion = gestorReal({ unirse: () => false })
    const a = abrirSalaEnVivoInvitado({ gestor: rechazoUnion.gestor, pedidoId: "p1", alCambiar: () => {}, intervaloMs: 60_000 })
    await esperar(20)
    expect(rechazoUnion.gestor.getConnectionState()).toBe("connected")
    expect(a.revisar()).toBe(false)
    a.cerrar()

    const rechazoCapacidad = gestorReal({ autorizar: async () => { throw Object.assign(new Error("404"), { status: 401 }) } })
    const b = abrirSalaEnVivoInvitado({ gestor: rechazoCapacidad.gestor, pedidoId: "p1", alCambiar: () => {}, intervaloMs: 60_000 })
    await esperar(20)
    expect(b.revisar()).toBe(false)
    b.cerrar()
  })

  test("renovación fallida: al vencer la capacidad deja de estar activa aunque el socket siga conectado", async () => {
    let t = 1_000_000
    const { gestor, sockets } = gestorReal({
      ahora: () => t,
      autorizar: async (n) => {
        if (n > 1) throw new Error("red")
        return { token: "cap-" + "x".repeat(40), expiresIn: 120 }
      },
    })
    const sala = abrirSalaEnVivoInvitado({ gestor, pedidoId: "p1", alCambiar: () => {}, intervaloMs: 60_000 })
    await esperar(20)
    expect(sala.activa()).toBe(true)
    t += 121_000
    expect(sala.revisar()).toBe(false)
    expect(sockets[0].connected).toBe(true)
    sala.cerrar()
  })

  test("revocación recibida (acceso o sesión) → inactiva y avisa, aunque la unión siguiera vigente", async () => {
    for (const [evento, carga] of [["acceso-revocado", { pedidoId: "p1" }], ["sesion-revocada", {}]] as const) {
      const { gestor, sockets } = gestorReal()
      let avisos = 0
      const sala = abrirSalaEnVivoInvitado({ gestor, pedidoId: "p1", alCambiar: () => {}, alRevocar: () => { avisos += 1 }, intervaloMs: 60_000 })
      await esperar(20)
      expect(sala.activa()).toBe(true)
      sockets[0].servidor(evento, carga)
      expect(sala.activa()).toBe(false)
      expect(avisos).toBe(1)
      sala.cerrar()
    }
  })

  test("la revocación de otro pedido no la desactiva", async () => {
    const { gestor, sockets } = gestorReal()
    const sala = abrirSalaEnVivoInvitado({ gestor, pedidoId: "p1", alCambiar: () => {}, intervaloMs: 60_000 })
    await esperar(20)
    sockets[0].servidor("acceso-revocado", { pedidoId: "p2" })
    expect(sala.activa()).toBe(true)
    sala.cerrar()
  })
})

describe("MC4-4: el invitado recupera el socket solo al volver la red, sin cerrar el chat", () => {
  async function cortarRed(conOyentes: boolean) {
    let enLinea = true
    const tokens = { n: 0 }
    const { gestor, sockets } = gestorReal({ enLinea: () => enLinea, tokens })
    const ventana = new EventTarget()
    const documento = Object.assign(new EventTarget(), { visibilityState: "visible" })
    const baja = conOyentes ? escucharNavegadorInvitado(gestor, { ventana, documento }) : () => {}
    const sala = abrirSalaEnVivoInvitado({ gestor, pedidoId: "p1", alCambiar: () => {}, intervaloMs: 60_000 })
    await esperar(20)
    expect(sala.activa()).toBe(true)
    // Modo avión: el navegador avisa offline y el transporte se cae.
    enLinea = false
    ventana.dispatchEvent(new Event("offline"))
    sockets[0].servidor("disconnect", "transport close")
    sockets[0].connected = false
    await esperar(40)
    expect(sala.revisar()).toBe(false)
    expect(sockets.length).toBe(1) // sin red no reintenta
    enLinea = true
    return { gestor, sockets, sala, ventana, documento, tokens, baja }
  }

  test("sin los eventos del navegador queda en sondeo (reproduce MC4-4)", async () => {
    const { sockets, sala, ventana, baja } = await cortarRed(false)
    ventana.dispatchEvent(new Event("online"))
    await esperar(60)
    expect(sockets.length).toBe(1)
    expect(sala.revisar()).toBe(false)
    sala.cerrar()
    baja()
  })

  test("con el evento online reconecta con un token nuevo y vuelve a unir la sala", async () => {
    const { sockets, sala, ventana, tokens, baja } = await cortarRed(true)
    const tokensAntes = tokens.n
    ventana.dispatchEvent(new Event("online"))
    await esperar(60)
    expect(sockets.length).toBe(2)
    expect(tokens.n).toBeGreaterThan(tokensAntes)
    expect(sala.revisar()).toBe(true)
    sala.cerrar()
    baja()
  })

  test("si el online se perdió, volver a la pestaña (visibilitychange) también reconecta", async () => {
    const { sockets, sala, documento, baja } = await cortarRed(true)
    documento.dispatchEvent(new Event("visibilitychange"))
    await esperar(60)
    expect(sockets.length).toBe(2)
    expect(sala.revisar()).toBe(true)
    sala.cerrar()
    baja()
  })

  test("la baja quita los oyentes: después no reconecta", async () => {
    const { sockets, sala, ventana, baja } = await cortarRed(true)
    baja()
    ventana.dispatchEvent(new Event("online"))
    await esperar(60)
    expect(sockets.length).toBe(1)
    sala.cerrar()
  })
})
