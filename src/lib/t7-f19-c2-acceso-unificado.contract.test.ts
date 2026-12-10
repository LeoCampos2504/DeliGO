/// <reference types="bun-types" />

// T7-F19-C2 (acceso unificado): funciones puras de navegación y acciones, y contrato estático de lo
// que una prueba de DOM no ve: BottomNav de 4 entradas, autoridad única de no leídos y de pedidos
// activos, chat por pedido, compatibilidad de enlaces y notificaciones, teclado iOS y otros roles.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"
import nextConfig from "../../next.config"
import {
  consumirOrigenMisPedidos, esRutaInternaSegura, registrarOrigenMisPedidos, rutaClienteDesdeRaiz,
  rutaSeccionDesdeEnlaceAntiguo, tieneAccesoUnificadoPedidos,
} from "./mis-pedidos-navegacion"
import { chatDisponibleParaPedidoCuenta, DIAS_VENTANA_CHAT_ARCHIVADO, puedeSeguirDeliveryCuenta } from "./pedido-cuenta-acciones"
import { normalizarPestanaCliente } from "@/store/nav-store"

const raiz = join(import.meta.dir, "..", "..")
const leer = (...partes: string[]) => readFileSync(join(raiz, ...partes), "utf8").replace(/\r\n/g, "\n")
const codigo = (fuente: string) => fuente.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "")

describe("enlaces antiguos y nuevos", () => {
  test("?tab=pedidos conserva pedidoId, focusPedido, review y chat; nunca reenvía tab ni otros", () => {
    expect(rutaSeccionDesdeEnlaceAntiguo(new URLSearchParams("tab=pedidos&pedidoId=p1&focusPedido=1")))
      .toBe("/cliente/mis-pedidos?pestana=cuenta&pedidoId=p1&focusPedido=1")
    expect(rutaSeccionDesdeEnlaceAntiguo(new URLSearchParams("tab=pedidos&pedidoId=p1&review=1")))
      .toBe("/cliente/mis-pedidos?pestana=cuenta&pedidoId=p1&review=1")
    expect(rutaSeccionDesdeEnlaceAntiguo(new URLSearchParams("tab=pedidos&chat=p2&x=1")))
      .toBe("/cliente/mis-pedidos?pestana=cuenta&chat=p2")
    expect(rutaSeccionDesdeEnlaceAntiguo(new URLSearchParams("tab=pedidos"))).toBe("/cliente/mis-pedidos?pestana=cuenta")
    expect(rutaSeccionDesdeEnlaceAntiguo(new URLSearchParams(`tab=pedidos&pedidoId=${"x".repeat(201)}`))).toBe("/cliente/mis-pedidos?pestana=cuenta")
  })

  test("/ reenvía sólo los parámetros conocidos (corrige /?tab=pedidos de la respuesta a reseña)", () => {
    expect(rutaClienteDesdeRaiz({ tab: "pedidos" })).toBe("/cliente/?tab=pedidos")
    expect(rutaClienteDesdeRaiz({ tab: "pedidos", pedidoId: "p1", review: "1", otro: "z" })).toBe("/cliente/?tab=pedidos&pedidoId=p1&review=1")
    expect(rutaClienteDesdeRaiz({ chat: ["p3", "p4"] })).toBe("/cliente/?chat=p3")
    expect(rutaClienteDesdeRaiz(undefined)).toBe("/cliente/")
    expect(rutaClienteDesdeRaiz({ register: "otro" })).toBe("/cliente/")
    const raizPagina = leer("src/app/page.tsx")
    expect(raizPagina).toContain("redirect(rutaClienteDesdeRaiz(params))")
    expect(raizPagina).toContain('redirect("/repartidor/registro/")')
    expect(raizPagina).toContain('redirect("/cliente/?register=negocio")')
    // El emisor no cambia: las notificaciones ya emitidas siguen siendo compatibles.
    expect(leer("src/lib/push.ts")).toContain('url: "/?tab=pedidos"')
  })

  test("redirección del servidor: /cliente?tab=pedidos → sección (la consulta original se conserva)", async () => {
    const reglas = await nextConfig.redirects!()
    expect(reglas).toEqual([{
      source: "/cliente",
      has: [{ type: "query", key: "tab", value: "pedidos" }],
      destination: "/cliente/mis-pedidos?pestana=cuenta",
      permanent: false,
    }])
    // El service worker sigue generando `/cliente/?tab=pedidos&…` y `/cliente/?chat=…` (sin cambios).
    const sw = leer("public/sw.js")
    expect(sw).toContain('cliente: "/cliente/"')
    expect(sw).toContain('new URLSearchParams({ tab: "pedidos", pedidoId: id, focusPedido: "1" })')
    expect(sw).toContain('new URLSearchParams({ tab: "pedidos", pedidoId: id, review: "1" })')
  })

  test("/cliente: respaldo del cliente para tab=pedidos como navegación completa, sin dejar parámetros", () => {
    const pagina = codigo(leer("src/app/cliente/page.tsx"))
    expect(pagina).toMatch(/if \(tabParam === "pedidos"\) \{\s*const destino = rutaSeccionDesdeEnlaceAntiguo\(params\)\s*window\.history\.replaceState\(window\.history\.state, "", `\$\{window\.location\.pathname\}\$\{window\.location\.hash\}`\)\s*window\.location\.replace\(destino\)\s*return\s*\}/)
    expect(pagina).not.toMatch(/activeTab === "pedidos"|SeccionMisPedidos|"pedidos" as/)
  })

  test("la sección selecciona Cuenta con un enlace de pedido aunque estuviera en Invitado, y quita tab", () => {
    const seccion = codigo(leer("src/app/cliente/mis-pedidos/page.tsx"))
    expect(seccion).toContain('if (params.get("pedidoId")) return "cuenta" as const')
    expect(seccion).toContain('if (new URLSearchParams(window.location.search).get("pedidoId")) usePestanaMisPedidos.getState().solicitar("cuenta")')
    expect(seccion).toContain('params.delete("tab")')
    // Los parámetros del pedido no se consumen acá: los consumen ClientOrdersPanel y el ChatProvider.
    expect(seccion).not.toMatch(/delete\("(pedidoId|review|focusPedido|chat)"\)/)
  })
})

describe("origen de regreso", () => {
  test("sólo rutas internas, una sola vez y con vigencia corta", () => {
    for (const valida of ["/n/demo", "/cliente/n/demo?x=1", "/cliente"]) expect(esRutaInternaSegura(valida)).toBe(true)
    for (const invalida of ["", "//evil.example", "https://evil.example", "/\\evil.example", "javascript:alert(1)", "n/demo", "/a\u0000b", 42, null]) {
      expect(esRutaInternaSegura(invalida)).toBe(false)
    }
    registrarOrigenMisPedidos("/n/demo", 1_000)
    expect(consumirOrigenMisPedidos(2_000)).toBe("/n/demo")
    expect(consumirOrigenMisPedidos(2_000)).toBeNull()
    registrarOrigenMisPedidos("/n/demo", 1_000)
    expect(consumirOrigenMisPedidos(20_000)).toBeNull()
    registrarOrigenMisPedidos("//evil.example", 1_000)
    expect(consumirOrigenMisPedidos(1_500)).toBeNull()
    registrarOrigenMisPedidos("/cliente/mis-pedidos?pestana=cuenta", 1_000)
    expect(consumirOrigenMisPedidos(1_500)).toBeNull()
  })

  test("rutas con la burbuja unificada", () => {
    for (const ruta of ["/cliente", "/cliente/", "/cliente/n/demo", "/cliente/mis-pedidos", "/n/demo"]) expect(tieneAccesoUnificadoPedidos(ruta)).toBe(true)
    for (const ruta of ["/negocio", "/clientes", "/e/x", "/repartidor", "/", null]) expect(tieneAccesoUnificadoPedidos(ruta)).toBe(false)
  })
})

describe("navegación del cliente", () => {
  test("BottomNav: exactamente Inicio, Favoritos, Promos y Perfil", () => {
    const nav = codigo(leer("src/components/shared/bottom-nav.tsx"))
    const ids = [...nav.matchAll(/\{ id: "(\w+)", icon: \w+, label: "([^"]+)" \}/g)].map((m) => `${m[1]}:${m[2]}`)
    expect(ids).toEqual(["inicio:Inicio", "favoritos:Favoritos", "promos:Promos", "perfil:Perfil"])
    expect(nav).not.toMatch(/ClipboardList|"pedidos"/)
  })

  test("nav-store: el valor «pedidos» o desconocido es Inicio; persistencia versionada y sólo la pestaña", () => {
    expect(normalizarPestanaCliente("pedidos")).toBe("inicio")
    expect(normalizarPestanaCliente("perfil")).toBe("perfil")
    expect(normalizarPestanaCliente(undefined)).toBe("inicio")
    const store = codigo(leer("src/store/nav-store.ts"))
    expect(store).toContain("version: 1")
    expect(store).toContain("partialize: (state) => ({ activeTab: normalizarPestanaCliente(state.activeTab) })")
  })
})

describe("chat: autoridad única y sin cambios para otros roles", () => {
  test("ChatFab omite sólo su botón para el cliente en rutas con burbuja, después de todos sus hooks", () => {
    const fab = codigo(leer("src/components/chat/chat-fab.tsx"))
    const decision = fab.indexOf('const accesoUnificado = user?.type === "cliente" && tieneAccesoUnificadoPedidos(pathname)')
    expect(decision).toBeGreaterThan(fab.lastIndexOf("useEffect("))
    expect(fab).toContain("if (!canChat || isHidden || accesoUnificado) {")
    expect(fab).toContain("const url = user?.type\n        ? `/api/chat/no-leidos?actorFamily=${user.type}`")
    expect(fab).toContain("setUnreadCount(data.noLeidos || 0)")
  })

  test("nadie más consulta /api/chat/no-leidos ni escribe unreadCount", () => {
    for (const archivo of [
      "src/components/mis-pedidos/burbuja-mis-pedidos.tsx", "src/components/mis-pedidos/panel-cuenta-rapido.tsx",
      "src/lib/pedido-cuenta-acciones.ts", "src/components/client/client-orders-panel.tsx", "src/hooks/use-pedidos-cuenta.ts",
    ]) {
      expect([archivo, /no-leidos|setUnreadCount|\/api\/chat\/conversaciones/.test(codigo(leer(archivo)))]).toEqual([archivo, false])
    }
  })

  test("ChatSheet: «Volver» en la lista sólo para el cliente; la conversación conserva su flecha", () => {
    const hoja = codigo(leer("src/components/chat/chat-sheet.tsx"))
    expect(hoja).toMatch(/\{user\?\.type === "cliente" && \(\s*<button\s+type="button"\s+onClick=\{\(\) => setSheetOpen\(false\)\}/)
    expect(hoja).toContain('aria-label="Volver a mis pedidos"')
    expect(hoja).toContain("onBack={() => useChatStore.getState().closeConversation()}")
  })

  test("chat por pedido: activos siempre; terminados sólo dentro de la ventana de /api/chat/conversaciones", () => {
    const ahora = Date.parse("2026-12-10T12:00:00.000Z")
    expect(chatDisponibleParaPedidoCuenta({ estado: "preparando", fecha: "2020-01-01T00:00:00.000Z" }, ahora)).toBe(true)
    expect(chatDisponibleParaPedidoCuenta({ estado: "entregado", fecha: "2026-12-01T12:00:00.000Z" }, ahora)).toBe(true)
    expect(chatDisponibleParaPedidoCuenta({ estado: "cancelado", fecha: "2026-11-29T12:00:00.000Z" }, ahora)).toBe(false)
    expect(chatDisponibleParaPedidoCuenta({ estado: "entregado", fecha: "no-es-fecha" }, ahora)).toBe(false)
    expect(DIAS_VENTANA_CHAT_ARCHIVADO).toBe(10)
    const ruta = leer("src/app/api/chat/conversaciones/route.ts")
    expect(ruta).toContain("archivedCutoff.setDate(archivedCutoff.getDate() - 10)")
    expect(ruta).toContain("fecha: { gte: archivedCutoff }")
    const panel = codigo(leer("src/components/client/client-orders-panel.tsx"))
    expect(panel).toContain("onClick={() => abrirChatPedidoCuenta(pedido.id)}")
    expect(panel).toMatch(/\{chatDisponibleParaPedidoCuenta\(pedido\) && \(/)
  })

  test("seguimiento: misma condición que el botón existente; el panel sólo lo abre desde ?seguimiento=1 resuelto", () => {
    expect(puedeSeguirDeliveryCuenta({ metodoEntrega: "domicilio", estado: "en_camino" })).toBe(true)
    expect(puedeSeguirDeliveryCuenta({ metodoEntrega: "domicilio", estado: "en_camino", seguimientoDeliveryActivo: false })).toBe(false)
    expect(puedeSeguirDeliveryCuenta({ metodoEntrega: "retiro", estado: "en_camino" })).toBe(false)
    const panel = codigo(leer("src/components/client/client-orders-panel.tsx"))
    expect(panel).toMatch(/if \(focusSeguimiento && puedeSeguirDeliveryCuenta\(activo\)\) \{\s*setTrackingPedido\(activo\)\s*setTrackingOpen\(true\)/)
    expect(panel).toContain('useCapaBloqueanteInvitado("cuenta-seguimiento", trackingOpen)')
  })

  test("enlace de pedido por navegación del cliente con el panel ya cargado: se consume también al montar", () => {
    // Hallado en el navegador local: «Seguir»/«Ver» desde la burbuja tras haber visitado la sección no
    // abría el mapa porque el inicializador perezoso podía correr antes de que Next actualizara la URL.
    const panel = codigo(leer("src/components/client/client-orders-panel.tsx"))
    expect(panel).toMatch(/\}\s*consumeDeepLinkParams\(\)\s*function onVisible\(\)/)
    expect(panel).toContain('window.addEventListener("focus", consumeDeepLinkParams)')
  })
})

describe("pedidos activos de la cuenta: una sola autoridad de consulta", () => {
  test("el sondeo vive sólo en el hook y sólo la burbuja es autoridad; el panel observa", () => {
    const hook = codigo(leer("src/hooks/use-pedidos-cuenta.ts"))
    // T7-F19-C2 (correcciones): misma regla con la respuesta `{ pedidos, truncado }`: sólo la autoridad
    // recibe intervalo, sólo con activos; el historial nunca sondea.
    expect(hook).toContain('return usePedidosCuenta<T>("activos", autoridad ? INTERVALO_PEDIDOS_CUENTA_MS : false)')
    expect(hook).toContain('return usePedidosCuenta<T>("historial", false)')
    expect(hook).toMatch(/refetchInterval: intervalo === false\s*\? false\s*: \(query: \{ state: \{ data\?: RespuestaPedidosCuenta<T> \} \}\) => \(\(query\.state\.data\?\.pedidos\.length \?\? 0\) > 0 \? intervalo : false\),/)
    expect(hook).toMatch(/\.\.\.\(lista === "activos"\s*\? \{\s*staleTime: 5_000,\s*refetchOnWindowFocus: true,\s*refetchInterval:/)
    expect(hook).toContain("export const INTERVALO_PEDIDOS_CUENTA_MS = 15_000")
    expect(hook).toContain('[RAIZ_PEDIDOS_CUENTA, lista, idCliente] as const')
    const panel = codigo(leer("src/components/client/client-orders-panel.tsx"))
    expect(panel).toContain("usePedidosCuentaActivos<Pedido>({ autoridad: false })")
    expect(panel).not.toMatch(/refetchInterval|\/api\/cliente\/pedidos\?estado=/)
    expect(codigo(leer("src/components/mis-pedidos/burbuja-mis-pedidos.tsx"))).toContain("usePedidosCuentaActivos<PedidoActivoCuentaResumen>({ autoridad: true })")
    // La sección completa está bajo el layout de /cliente, que monta la burbuja (autoridad presente).
    expect(leer("src/app/cliente/layout.tsx")).toContain("<BurbujaMisPedidos />")
  })

  test("compra de cuenta registrada: refresco inmediato por invalidación", () => {
    const carrito = codigo(leer("src/components/cart/cart-panel.tsx"))
    expect(carrito).toMatch(/setShowSuccess\(true\)\s*void queryClient\.invalidateQueries\(\{ queryKey: \[RAIZ_PEDIDOS_CUENTA\] \}\)/)
  })

  test("cambio de actor: se cancelan y eliminan las consultas de la cuenta", () => {
    const hook = codigo(leer("src/hooks/use-pedidos-cuenta.ts"))
    expect(hook).toMatch(/if \(previo === undefined \|\| previo === null \|\| previo === actor\) return\s*void queryClient\.cancelQueries\(\{ queryKey: \[RAIZ_PEDIDOS_CUENTA\] \}\)\s*queryClient\.removeQueries\(\{ queryKey: \[RAIZ_PEDIDOS_CUENTA\] \}\)/)
    expect(codigo(leer("src/components/mis-pedidos/burbuja-mis-pedidos.tsx"))).toContain("useReinicioPedidosCuentaPorActor()")
  })
})

describe("teclado iOS", () => {
  test("keyboard-hide-when-editing tiene ahora una regla efectiva (visibility/pointer-events, sin transform)", () => {
    const css = leer("src/app/globals.css")
    const inicio = css.indexOf("html.ios-device.ios-keyboard-open .keyboard-hide-when-editing")
    expect(inicio).toBeGreaterThan(-1)
    const regla = css.slice(inicio, css.indexOf("}", inicio))
    expect(regla).toContain("body.ios-device.ios-keyboard-open .keyboard-hide-when-editing")
    expect(regla).toContain("visibility: hidden !important")
    expect(regla).toContain("pointer-events: none !important")
    expect(regla).not.toMatch(/transform/)
  })
})

describe("correcciones: identidad autenticada por el servidor (contrato aditivo, sin sondeos nuevos)", () => {
  test("GET /api/cliente/pedidos informa la identidad autenticada y si la lista está limitada", () => {
    const ruta = codigo(leer("src/app/api/cliente/pedidos/route.ts"))
    expect(ruta).toContain("const LIMITE_PEDIDOS_CLIENTE = 20")
    expect(ruta).toContain("take: LIMITE_PEDIDOS_CLIENTE + 1,")
    expect(ruta).toContain("pedidos.slice(0, LIMITE_PEDIDOS_CLIENTE)")
    expect(ruta).toContain("NextResponse.json({ ok: true, clienteId: cliente.id, pedidos: pedidosFlat, truncado }, { headers: NO_STORE_HEADERS })")
  })

  test("GET /api/chat/no-leidos informa a quién contó; ChatFab descarta totales de otra identidad", () => {
    expect(codigo(leer("src/app/api/chat/no-leidos/route.ts"))).toContain("NextResponse.json({ noLeidos, pedidosActivos, actorId: userId, actorType: userType })")
    const fab = codigo(leer("src/components/chat/chat-fab.tsx"))
    expect(fab).toMatch(/const actorVigente = useAuthStore\.getState\(\)\.user\s*if \(!actorVigente \|\| data\.actorId !== actorVigente\.id \|\| data\.actorType !== actorVigente\.type\) \{\s*setUnreadCount\(0\)\s*return\s*\}\s*setUnreadCount\(data\.noLeidos \|\| 0\)/)
    // Sigue siendo el único dueño del sondeo de no leídos.
    expect(fab.match(/\/api\/chat\/no-leidos/g)).toHaveLength(2)
  })

  test("el hook sólo guarda respuestas de la identidad de la clave y usa la autoridad de sesión existente", () => {
    const hook = codigo(leer("src/hooks/use-pedidos-cuenta.ts"))
    expect(hook).toContain('if (res.status === 401) throw new AccesoCuentaNoConfirmado("sin-sesion")')
    expect(hook).toContain('if (typeof data?.clienteId !== "string") throw new Error("Respuesta de pedidos sin identidad autenticada")')
    expect(hook).toContain('if (data.clienteId !== idCliente) throw new AccesoCuentaNoConfirmado("otra-identidad")')
    expect(hook).toContain("const { syncSession } = useAuth({ autoSync: false })")
    expect(hook).toContain('sincronizacionEnCurso = sincronizar("cliente", { actorEsperado: `cliente:${idCliente}` })')
    expect(hook).toContain("enabled: idCliente !== null && !retenida,")
    expect(hook).toContain("retry: (fallos, error) => !(error instanceof AccesoCuentaNoConfirmado) && fallos < 1,")
    // Nunca cierra sesiones ni toca cookies, ni crea otra consulta periódica.
    expect(hook).not.toMatch(/\/api\/auth\/logout|document\.cookie|setInterval/)
    expect(hook.match(/refetchInterval/g)).toHaveLength(1)
    // syncSession acepta la familia conocida por el código, con el comportamiento previo sin argumento.
    const auth = leer("src/hooks/use-auth.ts")
    expect(auth).toContain("const syncSession = useCallback(async (familiaConocida?: ActiveSessionFamily, opciones?: OpcionesSincronizacion): Promise<boolean> => {")
    expect(auth).toContain("const family = familiaConocida ?? activeSessionFamily(window.location.pathname)")
  })

  test("la sección remonta el panel de la cuenta por identidad", () => {
    const seccion = codigo(leer("src/components/pedidos-invitado/seccion-mis-pedidos.tsx"))
    expect(seccion.match(/retenida \? <VerificandoCuenta \/> : <ClientOrdersPanel key=\{claveCuenta\} \/>/g)).toHaveLength(2)
    expect(seccion).not.toContain("<ClientOrdersPanel />")
  })
})

describe("ajustes finales: sincronización protegida, retención y exclusión de hojas", () => {
  test("syncSession no aplica una respuesta atrasada cuando el actor cambió (sólo con actorEsperado)", () => {
    const auth = codigo(leer("src/hooks/use-auth.ts"))
    expect(auth).toContain("const syncSession = useCallback(async (familiaConocida?: ActiveSessionFamily, opciones?: OpcionesSincronizacion): Promise<boolean> => {")
    expect(auth).toContain("const respuestaAtrasada = () => opciones !== undefined && claveActorActual() !== opciones.actorEsperado")
    expect(auth).toMatch(/const data = await res\.json\(\)\s*if \(respuestaAtrasada\(\)\) return false\s*if \(data\.ok && data\.user\) \{/)
    expect(auth).toMatch(/if \(res\.status === 401\) \{\s*if \(respuestaAtrasada\(\)\) return false\s*const store = useAuthStore\.getState\(\)/)
  })

  test("retención: cierra el chat de la cuenta al confirmarse; un cambio de actor la libera con su reintento", () => {
    const hook = codigo(leer("src/hooks/use-pedidos-cuenta.ts"))
    expect(hook).toMatch(/queryClient\.removeQueries\(\{ queryKey: \[RAIZ_PEDIDOS_CUENTA\] \}\)\s*useChatStore\.getState\(\)\.reset\(\)\s*if \(sincronizacionEnCurso\) return/)
    expect(hook).toMatch(/queryClient\.removeQueries\(\{ queryKey: \[RAIZ_PEDIDOS_CUENTA\] \}\)\s*liberarRetencionPorCambioDeActor\(\)\s*\}, \[actor, queryClient\]\)/)
    expect(hook).toMatch(/function liberarRetencionPorCambioDeActor\(\) \{\s*reintentoUsado\.clear\(\)/)
  })

  test("burbuja: el panel nunca abierto con el ChatSheet abierto ni mientras cede; acciones bloqueadas con la cuenta retenida", () => {
    const burbuja = codigo(leer("src/components/mis-pedidos/burbuja-mis-pedidos.tsx"))
    expect(burbuja).toContain("<Sheet open={nivel > 0 && !enSeccion && !chatAbierto && !cediendo}")
    expect(burbuja).toContain("if (useChatStore.getState().isSheetOpen) return")
    expect(burbuja).toContain("if (actorActual() !== actorPedido || cuentaRetenidaActual()) return")
    expect(burbuja).toContain("const noLeidos = useChatStore((s) => (conCuenta && !retenida ? s.unreadCount : 0))")
  })
})
