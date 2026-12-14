/// <reference types="bun-types" />

// T7-F19-C3-C: reglas puras del chat invitado (enmascarado §5.2, huella de idempotencia, revisión conocida, saneado,
// proyección con autoría, intervalo del sondeo) y contrato estático de las rutas y de la UI: sólo la cookie invitada,
// 404 uniforme, sin URLs de almacenamiento ni redirecciones, sin interruptor de compras, sin sondeo con la hoja
// cerrada y sin cambios en el texto de la cuenta, la Terminal ni el personal PyR.
import { describe, expect, test } from "bun:test"
import fs from "fs"
import path from "path"
import { mensajeChatEnmascarado } from "@/lib/adjuntos-chat/enmascarado"
import { huellaTexto, LIMITES_TEXTO_INVITADO } from "@/lib/adjuntos-chat/mensajes"
import { sanearTextoChat } from "@/lib/adjuntos-chat/admision"
import { proyectarMensajeChat, proyectarMensajePyrPersonal, proyectarMensajePyrTerminal } from "@/lib/adjuntos-chat/proyeccion"
import { revisionConocida } from "@/lib/chat-invitado"
import { intervaloSondeoChatInvitado, SONDEO_CHAT_INVITADO_MAX_MS, SONDEO_CHAT_INVITADO_MS } from "@/lib/chat-invitado-cliente"
import { DELETED_CLIENT_CHAT_MESSAGE_TEXT, sanitizeDeletedClientChatMessageForRead } from "@/lib/chat-attachment-deletion"

const RAIZ = path.join(__dirname, "..", "..")
const leer = (rel: string) => fs.readFileSync(path.join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n")
const codigo = (fuente: string) => fuente.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")

const base = { remitente: "cliente", clienteId: null as string | null, texto: "hola", imagenUrl: null, archivoUrl: null }

describe("enmascarado (§5.2)", () => {
  test("matriz: marca explícita, compatibilidad anterior a M82 e invitado sin vincular", () => {
    const casos: Array<[Record<string, unknown>, boolean]> = [
      [{ ...base, clienteId: "c1" }, false],
      [{ ...base, remitente: "vendedor" }, false],
      [{ ...base, autorInvitado: false, enmascaradoEn: null }, true], // cuenta eliminada antes de M82
      [{ ...base, autorInvitado: true, enmascaradoEn: null }, false], // invitado sin vincular: visible
      [{ ...base, autorInvitado: true, enmascaradoEn: new Date() }, true], // marca explícita
      [{ ...base, clienteId: "c1", enmascaradoEn: "2026-12-14T00:00:00.000Z" }, true],
      [{ ...base, remitente: "vendedor", enmascaradoEn: new Date() }, true],
      [{ ...base }, true], // quien no lee las columnas nuevas conserva la regla anterior
    ]
    for (const [m, esperado] of casos) {
      expect([m, mensajeChatEnmascarado(m as Parameters<typeof mensajeChatEnmascarado>[0])]).toEqual([m, esperado])
    }
  })

  test("la lectura sanitiza con la misma regla: el invitado conserva su texto", () => {
    expect(sanitizeDeletedClientChatMessageForRead({ ...base, autorInvitado: true }).texto).toBe("hola")
    expect(sanitizeDeletedClientChatMessageForRead({ ...base, autorInvitado: false }).texto).toBe(DELETED_CLIENT_CHAT_MESSAGE_TEXT)
    expect(sanitizeDeletedClientChatMessageForRead({ ...base, clienteId: "c1", enmascaradoEn: new Date() }).texto).toBe(DELETED_CLIENT_CHAT_MESSAGE_TEXT)
  })
})

describe("idempotencia del texto", () => {
  const p = { autorTipo: "invitado", autorRef: "s1", pedidoId: "p1", texto: "Pagué" }
  test("huella determinista, hex de 64, NFC y separada por autor, pedido y texto", () => {
    expect(huellaTexto(p)).toMatch(/^[0-9a-f]{64}$/)
    expect(huellaTexto(p)).toBe(huellaTexto({ ...p }))
    expect(huellaTexto({ ...p, texto: "Pagué" })).toBe(huellaTexto({ ...p, texto: "Pagué" }))
    for (const cambio of [{ autorRef: "s2" }, { autorTipo: "cliente" }, { pedidoId: "p2" }, { texto: "Pagué." }]) {
      expect(huellaTexto({ ...p, ...cambio })).not.toBe(huellaTexto(p))
    }
    // Longitudes como separador: mover un carácter entre campos cambia la huella.
    expect(huellaTexto({ ...p, autorRef: "s1p", pedidoId: "1" })).not.toBe(huellaTexto({ ...p, autorRef: "s1", pedidoId: "p1" }))
  })

  test("límites piloto del invitado (§3.9.2)", () => {
    expect(LIMITES_TEXTO_INVITADO).toEqual({ minutoPorPedido: 10, diaPorActor: 100 })
  })

  test("saneado igual al chat de la cuenta, con la marca de teléfono filtrado", () => {
    expect(sanearTextoChat("<b>hola</b>")).toEqual({ texto: "&lt;b&gt;hola&lt;/b&gt;", telefonoFiltrado: false })
    const r = sanearTextoChat("llamame al 11 5555 6666")
    expect(r.telefonoFiltrado).toBe(true)
    expect(r.texto).toContain("[***]")
  })
})

describe("lectura y sondeo", () => {
  test("knownRevision: sólo un entero exacto no negativo dentro de int4", () => {
    expect([null, "", "-1", "1.5", "1e3", "abc", "2147483648"].map((v) => revisionConocida(v))).toEqual([null, null, null, null, null, null, null])
    expect(["0", "7", "2147483647"].map((v) => revisionConocida(v))).toEqual([0, 7, 2147483647])
  })

  test("intervalo: 10 s y espera creciente hasta 60 s ante fallos", () => {
    expect([0, 1, 2, 3, 10].map(intervaloSondeoChatInvitado)).toEqual([10_000, 20_000, 40_000, 60_000, 60_000])
    expect([SONDEO_CHAT_INVITADO_MS, SONDEO_CHAT_INVITADO_MAX_MS]).toEqual([10_000, 60_000])
  })

  test("la autoría invitada se proyecta a todas las audiencias, sin datos internos del autor", () => {
    const fila = { id: "m1", pedidoId: "p1", remitente: "cliente", texto: "hola", fecha: new Date("2026-12-14T12:00:00Z"), leido: false,
      clienteId: null, imagenUrl: null, archivoUrl: null, archivoNombre: null, archivoTipo: null, autorInvitado: true, enmascaradoEn: null }
    expect(proyectarMensajeChat(fila)).toMatchObject({ texto: "hola", autorInvitado: true })
    expect(proyectarMensajePyrTerminal(fila)).toMatchObject({ texto: "hola", autorInvitado: true })
    expect(proyectarMensajePyrPersonal(fila)).toMatchObject({ contenido: "hola", autorInvitado: true })
    const anterior = { ...fila, autorInvitado: false }
    expect(proyectarMensajeChat(anterior)).toMatchObject({ texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT, autorInvitado: false })
    for (const v of [proyectarMensajeChat(fila), proyectarMensajePyrTerminal(fila), proyectarMensajePyrPersonal(fila)]) {
      expect(JSON.stringify(v)).not.toMatch(/autorRef|autorTipo|claveIdempotencia|huellaIdempotencia|enmascaradoEn|clienteId/)
    }
  })
})

const RUTAS_INVITADO = [
  "src/app/api/invitado/pedidos/[id]/chat/route.ts",
  "src/app/api/invitado/pedidos/[id]/chat/adjunto/route.ts",
  "src/app/api/invitado/pedidos/[id]/chat/adjuntos/[adjuntoId]/route.ts",
]

describe("contrato estático de las rutas invitadas", () => {
  test("sólo la cookie invitada: nunca la sesión de cuenta ni el interruptor de compras invitadas", () => {
    for (const rel of [...RUTAS_INVITADO, "src/lib/chat-invitado.ts"]) {
      const fuente = codigo(leer(rel))
      expect([rel, /deligo_session|validateSession|verifyChatAccess|SESSION_COOKIE_NAME/.test(fuente)]).toEqual([rel, false])
      expect([rel, /pedidosInvitadosHabilitados|comprasInvitad/.test(fuente)]).toEqual([rel, false])
      expect([rel, /NextResponse\.redirect|Response\.redirect|imagenUrl|archivoUrl|storageKey/.test(fuente)]).toEqual([rel, false])
    }
  })

  test("404 uniforme del invitado y mismo origen en toda escritura", () => {
    const chat = codigo(leer(RUTAS_INVITADO[0]))
    const subida = codigo(leer(RUTAS_INVITADO[1]))
    expect(chat).toContain("PEDIDO_INVITADO_NO_DISPONIBLE")
    expect(subida).toContain('if (r.codigo === "SIN_ACCESO") return noDisponible()')
    expect(chat.match(/rechazarMutacionInvitadoDeOtroOrigen\(req/g)?.length).toBe(2)
    expect(chat).toContain("rechazarMutacionInvitadoDeOtroOrigen(req, { lectura: true })")
    expect(subida).toContain("rechazarMutacionInvitadoDeOtroOrigen(req)")
    expect(chat).toContain("autoridadInvitado({ req, sesionId: acceso.sesionId })")
    expect(subida).toContain("autoridadInvitado({ req, sesionId: acceso.sesionId })")
  })

  test("la autoridad invitada revalida la MISMA sesión bajo el bloqueo del pedido", () => {
    const actores = codigo(leer("src/lib/adjuntos-chat/actores.ts"))
    expect(actores).toContain("bloquearAccesoPedidoInvitado(tx, p.req, pedido.id, new Date(), p.sesionId)")
    expect(codigo(leer("src/lib/sesion-invitado.ts"))).toContain("if (sesionEsperadaId !== undefined && sesion.id !== sesionEsperadaId) return false")
  })

  test("la cuenta, la Terminal y el personal PyR conservan sus rutas de texto (sin el núcleo invitado)", () => {
    for (const rel of [
      "src/app/api/chat/mensajes/[pedidoId]/route.ts",
      "src/app/api/operaciones/pyr/mensajes/[pedidoId]/route.ts",
      "src/app/api/operativo/pyr/pedidos/[id]/mensajes/route.ts",
    ]) {
      expect([rel, /crearMensajeChat|autoridadInvitado|chat-invitado/.test(codigo(leer(rel)))]).toEqual([rel, false])
    }
  })

  test("UI: la hoja consulta sólo abierta, con la clave de la generación, y se registra como capa", () => {
    const ui = codigo(leer("src/components/pedidos-invitado/chat-invitado.tsx"))
    expect(ui).toContain("enabled: abierta")
    expect(ui).toContain("refetchInterval: () => (abierta && visible ? intervaloSondeoChatInvitado(fallos.current) : false)")
    expect(ui).toContain("refetchIntervalInBackground: false")
    expect(ui).toContain("claveChatInvitado(generacion, pedidoId)")
    expect(ui).toContain('useCapaBloqueanteInvitado("chat-invitado", abierta)')
    expect(ui).toContain("{abierta && <HojaChatInvitado")
    expect(ui).toContain("adjuntoDescargaInvitadoHref(pedidoId, m.adjunto.id)")
    expect(ui).not.toMatch(/useRealtime|\/api\/chat\/mensajes/)
  })
})
