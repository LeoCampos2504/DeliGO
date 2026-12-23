/// <reference types="bun-types" />

// T7-F19-C2: contrato estático de la interfaz «Mis pedidos». Protege las condiciones que una prueba
// de unidad no ve: montaje, ocultamiento, separación de familias, sin mapa invitado y almacenamiento.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "fs"
import { join } from "path"

const raiz = join(import.meta.dir, "..", "..", "..")
const leer = (...partes: string[]) => readFileSync(join(raiz, ...partes), "utf8")
// Los comentarios documentan las reglas (y las nombran); las comprobaciones miran sólo el código.
const codigo = (fuente: string) => fuente.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
const invitadoUi = readdirSync(join(raiz, "src/components/pedidos-invitado"))
  .filter((nombre) => nombre.endsWith(".tsx"))
  .map((nombre) => [nombre, codigo(leer("src/components/pedidos-invitado", nombre))] as const)
const clienteInvitado = [
  ["use-pedidos-invitado.ts", codigo(leer("src/hooks/use-pedidos-invitado.ts"))],
  ["pedidos-invitado-cliente.ts", codigo(leer("src/lib/pedidos-invitado-cliente.ts"))],
  ["avisos-invitado.ts", codigo(leer("src/lib/avisos-invitado.ts"))],
] as const
const todoInvitado = [...invitadoUi, ...clienteInvitado]
// T7-F19-C2 (acceso unificado): la burbuja única vive fuera del directorio invitado porque combina las
// dos familias (cada una por sus propios hooks). Se le aplican D-C2-6 y las reglas de almacenamiento.
const unificadoUi = readdirSync(join(raiz, "src/components/mis-pedidos"))
  .filter((nombre) => nombre.endsWith(".tsx") && !nombre.includes(".test."))
  .map((nombre) => [nombre, codigo(leer("src/components/mis-pedidos", nombre))] as const)
const burbujaUnificada = codigo(leer("src/components/mis-pedidos/burbuja-mis-pedidos.tsx"))

describe("D-C2-6: sin mapa ni seguimiento geográfico para invitados", () => {
  test("ningún componente o hook invitado (ni la burbuja unificada) usa el mapa, el tracking ni la posición del repartidor", () => {
    for (const [nombre, fuente] of [...todoInvitado, ...unificadoUi]) {
      expect([nombre, /DeliveryTrackingMap|delivery-tracking-map|use-repartidor-tracking|\/tracking|repartidorLat/.test(fuente)]).toEqual([nombre, false])
    }
  })
})

describe("familias de autorización separadas", () => {
  test("el código invitado no toca consultas de la cuenta ni el chat, y la cuenta no toca las invitadas", () => {
    // El chat invitado queda para C3: nada invitado abre ni lee el chat de la cuenta.
    for (const [nombre, fuente] of todoInvitado) expect([nombre, /chat-store|pedido-cuenta-acciones|abrirChat/.test(fuente)]).toEqual([nombre, false])
    for (const [nombre, fuente] of todoInvitado) expect([nombre, fuente.includes("cliente-pedidos")]).toEqual([nombre, false])
    const panelCuenta = codigo(leer("src/components/client/client-orders-panel.tsx"))
    expect(panelCuenta).not.toMatch(/["']invitado["']|pedidos-invitado/)
  })

  test("la burbuja unificada usa cada familia sólo por sus propios hooks, sin rutas ni claves directas", () => {
    for (const [nombre, fuente] of unificadoUi) {
      expect([nombre, /fetch\(|\/api\/|["']cliente-pedidos["']|claveInvitado\(|vincular/i.test(fuente)]).toEqual([nombre, false])
    }
    expect(burbujaUnificada).toContain("usePedidosCuentaActivos<PedidoActivoCuentaResumen>({ autoridad: true })")
    expect(burbujaUnificada).toContain("const resumen = useResumenInvitado()")
  })

  test("la pestaña Cuenta reutiliza ClientOrdersPanel sin cambios y la vinculación tiene un único camino", () => {
    const seccion = leer("src/components/pedidos-invitado/seccion-mis-pedidos.tsx")
    expect(seccion).toContain('import("@/components/client/client-orders-panel").then((mod) => mod.ClientOrdersPanel)')
    // T7-F19-C2 (correcciones): mismo panel, remontado por identidad de la cuenta.
    expect(seccion).toContain("if (conCuenta && !conInvitado) return retenida ? <VerificandoCuenta /> : <ClientOrdersPanel key={claveCuenta} />")
    expect(seccion).toContain('const claveCuenta = idCliente ?? "sin-cuenta"')
    // El código invitado sigue sin rutas de la cuenta. T7-F19-C6 etapa 7: sólo el detalle (que monta el botón) y la
    // sección (que reabre el diálogo al volver) nombran la vinculación, y ninguno de los dos la ejecuta.
    const conVinculacion = ["detalle-pedido-invitado.tsx", "seccion-mis-pedidos.tsx"]
    for (const [nombre, fuente] of todoInvitado) {
      expect([nombre, fuente.includes("/api/cliente/")]).toEqual([nombre, false])
      expect([nombre, /vincular|vinculacion/i.test(fuente)]).toEqual([nombre, conVinculacion.includes(nombre)])
      expect([nombre, /vincularPedidoACuenta|vincular-invitado|aplicarVinculacionEnCache/.test(fuente)]).toEqual([nombre, false])
    }
    const cliente = codigo(leer("src/lib/vinculacion-invitado-cliente.ts"))
    const componente = codigo(leer("src/components/vinculacion/vincular-pedido-invitado.tsx"))
    expect(cliente.match(/\/api\/cliente\/pedidos\/vincular-invitado/g)).toHaveLength(1)
    expect(componente).not.toMatch(/fetch\(|\/api\//)
    // Un solo llamado, dentro de `vincular`, y `vincular` sólo sale del clic del botón (nunca de un efecto).
    expect(componente.match(/vincularPedidoACuenta\(/g)).toHaveLength(1)
    expect(componente.match(/\bvincular\(\)/g)).toHaveLength(1)
    expect(componente).toContain("onClick={() => void vincular()} disabled={ocupado || !cuenta}")
    // H-C6-13: las dos solicitudes nombran la cuenta que el usuario vio y confirmó.
    expect(cliente).toContain('"/api/cliente/pedidos/vincular-invitado", { pedidoId, clienteEsperadoId }')
    expect(cliente).toContain('"/api/cliente/reautenticar", { password, clienteEsperadoId }')
    // G1-A apagada: la interfaz no ofrece la reautenticación con Google.
    expect(cliente + componente).not.toMatch(/reautenticar\/google/)
    // Almacenamiento: sólo el pedido pendiente y su vencimiento, en sessionStorage.
    expect((cliente + componente).match(/(?:localStorage|sessionStorage)\.setItem\(/g)).toHaveLength(1)
    expect(cliente).toContain("sessionStorage.setItem(CLAVE_VINCULACION_PENDIENTE, JSON.stringify({ pedidoId, vence:")
  })

  test("sin placeholderData entre ids; detalle con gcTime corto", () => {
    const hooks = leer("src/hooks/use-pedidos-invitado.ts")
    expect(hooks).not.toContain("placeholderData")
    expect(hooks).not.toContain("keepPreviousData")
    expect(hooks).toMatch(/claveInvitado\(generacion, "detalle", id\)[\s\S]{0,300}gcTime: 30_000/)
  })
})

describe("montaje y ocultamiento de la burbuja", () => {
  test("se monta en los layouts de /cliente y /n, no en la página; ya no existe la burbuja sólo invitada", () => {
    expect(leer("src/app/cliente/layout.tsx")).toContain("<BurbujaMisPedidos />")
    expect(leer("src/app/n/layout.tsx")).toContain("<BurbujaMisPedidos />")
    expect(leer("src/app/cliente/page.tsx")).not.toMatch(/BurbujaMisPedidos|BurbujaPedidosInvitado/)
    for (const [nombre, fuente] of invitadoUi) expect([nombre, fuente.includes("BurbujaPedidosInvitado")]).toEqual([nombre, false])
  })

  test("se oculta con la sección completa visible, capas bloqueantes (chat y diálogos) y teclado", () => {
    expect(leer("src/lib/mis-pedidos-navegacion.ts")).toContain('export const RUTA_MIS_PEDIDOS = "/cliente/mis-pedidos"')
    expect(burbujaUnificada).toContain("const enSeccion = pathname === RUTA_MIS_PEDIDOS || seccionVisible")
    expect(burbujaUnificada).toContain("const visible = disponible && !enSeccion && !bloqueada")
    expect(burbujaUnificada).toContain("const disponible = conCuenta || (conInvitado && (!otroRol || esRutaCatalogoNegocio(pathname)))")
    expect(burbujaUnificada).toContain('useCapaBloqueanteInvitado("chat", chatAbierto)')
    expect(burbujaUnificada).toContain("useDialogosAbiertosComoCapa()")
    expect(burbujaUnificada).toContain('"keyboard-hide-when-editing fixed right-4 z-40')
    expect(burbujaUnificada).not.toMatch(/z-50/)
    expect(leer("src/components/pedidos-invitado/seccion-mis-pedidos.tsx")).toContain('useSeccionMisPedidosVisible("seccion-mis-pedidos", true)')
    // La sección completa es una ruta (sin pestaña «Pedidos» en /cliente).
    expect(leer("src/app/cliente/page.tsx")).not.toMatch(/activeTab === "pedidos"|SeccionMisPedidos/)
    expect(leer("src/app/cliente/mis-pedidos/page.tsx")).toMatch(/<VolverMisPedidos \/>\s*<SeccionMisPedidos conCuenta=\{user\?\.type === "cliente"\} \/>/)
  })

  test("carrito y BottomNav informan su altura; la hoja del carrito bloquea; la compra refresca al instante", () => {
    const carrito = leer("src/components/cart/cart-panel.tsx")
    expect(carrito).toContain('useBarraInferiorInvitado("carrito", barraCarritoRef, !sheetOpen && hasItems)')
    expect(carrito).toContain('useCapaBloqueanteInvitado("carrito", sheetOpen || isVisible)')
    expect(carrito).toMatch(/const mostrarReciboInvitado = \(recibo: ReciboInvitado\) => \{\s*setReciboInvitado\(recibo\)[\s\S]{0,300}avisarCambioPedidosInvitado\(queryClient\)/)
    expect(leer("src/components/shared/bottom-nav.tsx")).toContain('useBarraInferiorInvitado("bottom-nav", navRef, mounted && user?.type === "cliente")')
  })

  test("los avisos se montan una sola vez por árbol (en la burbuja unificada)", () => {
    const usos = [...todoInvitado, ...unificadoUi].filter(([, fuente]) => fuente.includes("useAvisosPedidosInvitado(")).map(([nombre]) => nombre)
    expect(usos.sort()).toEqual(["burbuja-mis-pedidos.tsx", "use-pedidos-invitado.ts"])
  })
})

describe("almacenamiento local acotado y sin datos privados", () => {
  test("sólo se escriben el registro de avisos y la señal aleatoria", () => {
    const escrituras = [...todoInvitado, ...unificadoUi].flatMap(([nombre, fuente]) => [...fuente.matchAll(/(?:localStorage|sessionStorage)\.setItem\(([^,]+),/g)].map((m) => `${nombre}:${m[1].trim()}`))
    expect(escrituras.sort()).toEqual([
      "avisos-invitado.ts:CLAVE_REGISTRO_AVISOS",
      "avisos-invitado.ts:prueba",
      "pedidos-invitado-cliente.ts:SENAL_PEDIDOS_INVITADO",
    ])
    expect(leer("src/lib/pedidos-invitado-cliente.ts")).toContain("localStorage.setItem(SENAL_PEDIDOS_INVITADO, crypto.randomUUID())")
    for (const [nombre, fuente] of todoInvitado) expect([nombre, /BroadcastChannel|sessionStorage\.setItem/.test(fuente)]).toEqual([nombre, false])
  })
})
