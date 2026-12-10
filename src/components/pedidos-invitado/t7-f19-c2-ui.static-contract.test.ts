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

describe("D-C2-6: sin mapa ni seguimiento geográfico para invitados", () => {
  test("ningún componente o hook invitado usa el mapa, el tracking ni la posición del repartidor", () => {
    for (const [nombre, fuente] of todoInvitado) {
      expect([nombre, /DeliveryTrackingMap|delivery-tracking-map|use-repartidor-tracking|\/tracking|repartidorLat/.test(fuente)]).toEqual([nombre, false])
    }
  })
})

describe("familias de autorización separadas", () => {
  test("el código invitado no toca consultas de la cuenta y la cuenta no toca las invitadas", () => {
    for (const [nombre, fuente] of todoInvitado) expect([nombre, fuente.includes("cliente-pedidos")]).toEqual([nombre, false])
    const panelCuenta = codigo(leer("src/components/client/client-orders-panel.tsx"))
    expect(panelCuenta).not.toMatch(/["']invitado["']|pedidos-invitado/)
  })

  test("la pestaña Cuenta reutiliza ClientOrdersPanel sin cambios y nada vincula pedidos", () => {
    const seccion = leer("src/components/pedidos-invitado/seccion-mis-pedidos.tsx")
    expect(seccion).toContain('import("@/components/client/client-orders-panel").then((mod) => mod.ClientOrdersPanel)')
    expect(seccion).toContain("if (conCuenta && !conInvitado) return <ClientOrdersPanel />")
    for (const [nombre, fuente] of todoInvitado) expect([nombre, /vincular|vinculacion|\/api\/cliente\//i.test(fuente)]).toEqual([nombre, false])
  })

  test("sin placeholderData entre ids; detalle con gcTime corto", () => {
    const hooks = leer("src/hooks/use-pedidos-invitado.ts")
    expect(hooks).not.toContain("placeholderData")
    expect(hooks).not.toContain("keepPreviousData")
    expect(hooks).toMatch(/claveInvitado\(generacion, "detalle", id\)[\s\S]{0,300}gcTime: 30_000/)
  })
})

describe("montaje y ocultamiento de la burbuja", () => {
  test("se monta en los layouts de /cliente y /n, no en la página", () => {
    expect(leer("src/app/cliente/layout.tsx")).toContain("<BurbujaPedidosInvitado />")
    expect(leer("src/app/n/layout.tsx")).toContain("<BurbujaPedidosInvitado />")
    expect(leer("src/app/cliente/page.tsx")).not.toContain("BurbujaPedidosInvitado")
  })

  test("se oculta con la sección completa visible (ruta o pestaña «Pedidos»), capas bloqueantes y teclado", () => {
    const burbuja = codigo(leer("src/components/pedidos-invitado/burbuja-pedidos-invitado.tsx"))
    expect(burbuja).toContain('export const RUTA_MIS_PEDIDOS = "/cliente/mis-pedidos"')
    expect(burbuja).toContain("const enSeccion = pathname === RUTA_MIS_PEDIDOS || seccionVisible")
    expect(burbuja).toContain("const visible = !!datos?.hayPedidos && !enSeccion && !bloqueada")
    expect(burbuja).toContain("ios-keyboard-hide keyboard-hide-when-editing fixed right-4 z-40")
    expect(burbuja).not.toMatch(/z-50/)
    expect(leer("src/components/pedidos-invitado/seccion-mis-pedidos.tsx")).toContain('useSeccionMisPedidosVisible("seccion-mis-pedidos", true)')
    const pagina = leer("src/app/cliente/page.tsx")
    expect(pagina).toMatch(/activeTab === "pedidos"\) \{\s*return \(\s*<div className="min-h-dvh flex flex-col bg-background">\s*<SeccionMisPedidos conCuenta \/>/)
  })

  test("carrito y BottomNav informan su altura; la hoja del carrito bloquea; la compra refresca al instante", () => {
    const carrito = leer("src/components/cart/cart-panel.tsx")
    expect(carrito).toContain('useBarraInferiorInvitado("carrito", barraCarritoRef, !sheetOpen && hasItems)')
    expect(carrito).toContain('useCapaBloqueanteInvitado("carrito", sheetOpen || isVisible)')
    expect(carrito).toMatch(/const mostrarReciboInvitado = \(recibo: ReciboInvitado\) => \{\s*setReciboInvitado\(recibo\)[\s\S]{0,300}avisarCambioPedidosInvitado\(queryClient\)/)
    expect(leer("src/components/shared/bottom-nav.tsx")).toContain('useBarraInferiorInvitado("bottom-nav", navRef, mounted && user?.type === "cliente")')
  })

  test("los avisos se montan una sola vez por árbol (en la burbuja)", () => {
    const usos = todoInvitado.filter(([, fuente]) => fuente.includes("useAvisosPedidosInvitado(")).map(([nombre]) => nombre)
    expect(usos.sort()).toEqual(["burbuja-pedidos-invitado.tsx", "use-pedidos-invitado.ts"])
  })
})

describe("almacenamiento local acotado y sin datos privados", () => {
  test("sólo se escriben el registro de avisos y la señal aleatoria", () => {
    const escrituras = todoInvitado.flatMap(([nombre, fuente]) => [...fuente.matchAll(/(?:localStorage|sessionStorage)\.setItem\(([^,]+),/g)].map((m) => `${nombre}:${m[1].trim()}`))
    expect(escrituras.sort()).toEqual([
      "avisos-invitado.ts:CLAVE_REGISTRO_AVISOS",
      "avisos-invitado.ts:prueba",
      "pedidos-invitado-cliente.ts:SENAL_PEDIDOS_INVITADO",
    ])
    expect(leer("src/lib/pedidos-invitado-cliente.ts")).toContain("localStorage.setItem(SENAL_PEDIDOS_INVITADO, crypto.randomUUID())")
    for (const [nombre, fuente] of todoInvitado) expect([nombre, /BroadcastChannel|sessionStorage\.setItem/.test(fuente)]).toEqual([nombre, false])
  })
})
