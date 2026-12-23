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
import {
  consultarChatInvitado, intervaloSondeoChatInvitado, SONDEO_CHAT_INVITADO_MAX_MS, SONDEO_CHAT_INVITADO_MS, type ChatInvitadoCliente,
} from "@/lib/chat-invitado-cliente"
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

  test("unchanged con el pedido terminado: cierra el compositor sin perder los mensajes; nunca reabre", async () => {
    const previo: ChatInvitadoCliente = { historyRevision: 4, abierto: true, mensajes: [],
      pedido: { id: "p1", negocioNombre: "N", estado: "en_camino", total: 1, metodoEntrega: "retiro", metodoPago: "efectivo" } }
    const original = globalThis.fetch
    const responder = (cuerpo: unknown) => {
      globalThis.fetch = (async () => new Response(JSON.stringify(cuerpo), { status: 200 })) as unknown as typeof fetch
    }
    try {
      responder({ unchanged: true, historyRevision: 4, abierto: true, mensajes: [] })
      expect(await consultarChatInvitado("p1", previo)).toBe(previo)
      responder({ unchanged: true, historyRevision: 4, abierto: false, mensajes: [] })
      const cerrado = await consultarChatInvitado("p1", previo)
      expect(cerrado).toEqual({ ...previo, abierto: false })
      responder({ unchanged: true, historyRevision: 4, abierto: true, mensajes: [] })
      expect(await consultarChatInvitado("p1", cerrado)).toBe(cerrado)
    } finally {
      globalThis.fetch = original
    }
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
    // C6 etapa 6: la revalidación vive en sesionConAccesoBloqueado (sin permiso, null) y la función pública la traduce a
    // rechazo. La comprobación de la sesión sigue ANTES del primer bloqueo.
    const sesion = codigo(leer("src/lib/sesion-invitado.ts"))
    expect(sesion).toContain("return (await sesionConAccesoBloqueado(tx, req, pedidoId, ahora, { sesionEsperadaId })) !== null")
    const revalidacion = sesion.slice(sesion.indexOf("async function sesionConAccesoBloqueado("))
    const comprobacion = revalidacion.indexOf("if (sesionEsperadaId !== undefined && sesion.id !== sesionEsperadaId) return null")
    expect(comprobacion).toBeGreaterThan(0)
    expect(revalidacion.indexOf("FOR SHARE")).toBeGreaterThan(comprobacion)
  })

  // T7-F19-C3-D cambió este contrato a propósito: las tres rutas adoptan el núcleo compartido (crearMensajeChat), lo que
  // exige t7-f19-c3-d-chat.test.ts. Lo que se conserva acá es el aislamiento: ninguna usa la autoridad ni el chat
  // invitado.
  test("la cuenta, la Terminal y el personal PyR no usan la autoridad ni el chat invitado", () => {
    for (const rel of [
      "src/app/api/chat/mensajes/[pedidoId]/route.ts",
      "src/app/api/operaciones/pyr/mensajes/[pedidoId]/route.ts",
      "src/app/api/operativo/pyr/pedidos/[id]/mensajes/route.ts",
    ]) {
      expect([rel, /autoridadInvitado|chat-invitado|sesion-invitado/.test(codigo(leer(rel)))]).toEqual([rel, false])
    }
  })

  test("UI: la hoja consulta sólo abierta, con la clave de la generación, y se registra como capa", () => {
    const ui = codigo(leer("src/components/pedidos-invitado/chat-invitado.tsx"))
    expect(ui).toContain("enabled: abierta")
    // T7-F19-C4: con la hoja cerrada o en segundo plano no hay sondeo; con la conexión en vivo activa, 30 s (estado y
    // chatRevision); sin conexión (o con fallos), el sondeo de 10 s con espera creciente.
    expect(ui).toContain("if (!abierta || !visible) return false")
    expect(ui).toContain("return enVivo.conectado && fallos.current === 0 ? SONDEO_ESTADO_CON_REALTIME_MS : intervaloSondeoChatInvitado(fallos.current)")
    expect(ui).toContain("activa: abierta && visible")
    expect(ui).toContain("refetchIntervalInBackground: false")
    expect(ui).toContain("claveChatInvitado(generacion, pedidoId)")
    expect(ui).toContain('useCapaBloqueanteInvitado("chat-invitado", abierta)')
    expect(ui).toContain("{abierta && <HojaChatInvitado")
    expect(ui).toContain("adjuntoDescargaInvitadoHref(pedidoId, m.adjunto.id)")
    expect(ui).not.toMatch(/useRealtime|\/api\/chat\/mensajes/)
  })
})

describe("compartir comprobante y enlace al chat invitado (revisión independiente, 2026-12-14)", () => {
  const destino = (pedidoId: string, invitado?: boolean) => ({ pedidoId, label: pedidoId, sublabel: "", estado: "recibido", ...(invitado ? { invitado } : {}) })

  test("secciones separadas: cuenta e invitado con título; sólo cuenta, una lista sin título (como antes)", async () => {
    const { gruposDestino, enlaceChatInvitado } = await import("@/components/chat/share-target-flow")
    const ambos = gruposDestino([destino("c1"), destino("i1", true), destino("c2"), destino("i2", true)])
    expect(ambos.map((g) => [g.id, g.titulo, g.targets.map((t) => t.pedidoId)])).toEqual([
      ["cuenta", "Pedidos de tu cuenta", ["c1", "c2"]],
      ["invitado", "Pedidos como invitado", ["i1", "i2"]],
    ])
    expect(gruposDestino([destino("c1")]).map((g) => [g.id, g.titulo])).toEqual([["cuenta", null]])
    expect(gruposDestino([destino("i1", true)]).map((g) => [g.id, g.titulo])).toEqual([["invitado", "Pedidos como invitado"]])
    // «Ir al chat» del invitado abre la conversación de ESE pedido, nunca el `?chat=` de la cuenta.
    expect(enlaceChatInvitado("cmx a/b")).toBe("/cliente/mis-pedidos?pestana=invitado&chatInvitado=cmx%20a%2Fb")
  })

  test("contrato: cada familia con su tope; el enlace se consume una vez y abre la hoja del pedido elegido", () => {
    const flujo = fs.readFileSync(path.join(process.cwd(), "src/components/chat/share-target-flow.tsx"), "utf8")
    expect(flujo).toContain("router.push(enlaceChatInvitado(pedidoId))")
    expect(flujo).toContain("return { ok: true, targets: [...targets, ...(invitados ?? [])] }")
    expect(flujo).toContain(".slice(0, MAX_TARGETS).map((p) => ({")
    const seccion = fs.readFileSync(path.join(process.cwd(), "src/components/pedidos-invitado/seccion-mis-pedidos.tsx"), "utf8")
    expect(seccion).toContain('params.delete("chatInvitado")')
    expect(seccion).toContain("abrirHojaChat={abierto === chatPendiente}")
    const chat = fs.readFileSync(path.join(process.cwd(), "src/components/pedidos-invitado/chat-invitado.tsx"), "utf8")
    expect(chat).toContain("useState<number | null>(() => (abrirAlMontar ? generacion : null))")
  })
})
