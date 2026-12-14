/// <reference types="bun-types" />

// T7-F19-C2 (M79): `accesos_pedido_invitado.estadoRevisado` guarda sólo el último estado revisado.
// Eso alcanza únicamente si un pedido nunca vuelve a un estado anterior (si volviera, una revisión
// vieja ocultaría la novedad). Este contrato lo protege en dos capas:
//   1. Rango puro: todas las aristas de los grafos vigentes y todas las cancelaciones avanzan; la
//      única escritura sin cambio admitida es la aceptación heredada en_camino → en_camino.
//   2. Inventario estático: cada escritura de `Pedido.estado` del código (Prisma o SQL crudo) está en
//      la lista revisada abajo. Una escritura nueva hace fallar esta prueba hasta que alguien verifique
//      su origen y destino contra el rango y la agregue.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "fs"
import { join, relative } from "path"
import {
  ACTIVE_FORWARD_TRANSITIONS, CANONICAL_ACCEPTED_STATE, CANONICAL_WAITING_DRIVER_STATE, canTransitionToCancelled,
  esAvanceDeEstadoPedido, ESTADOS_PEDIDO, LEGACY_AVAILABLE_DELIVERY_STATE, NEGOCIO_T29B_ROLLOUT_FORWARD_TRANSITIONS,
  TARGET_FORWARD_TRANSITIONS, TERMINAL_ESTADOS,
} from "@/lib/order-transitions"

const raiz = join(import.meta.dir, "..", "..")

describe("rango de estados", () => {
  test("cubre exactamente los estados conocidos", () => {
    expect([...ESTADOS_PEDIDO].sort()).toEqual(["aceptado", "cancelado", "confirmado", "en_camino", "entregado",
      "esperando_repartidor", "listo_para_retirar", "preparando", "recibido"])
  })

  test("toda arista de los grafos activo, de rollout y objetivo avanza", () => {
    for (const grafo of [ACTIVE_FORWARD_TRANSITIONS, NEGOCIO_T29B_ROLLOUT_FORWARD_TRANSITIONS, TARGET_FORWARD_TRANSITIONS]) {
      for (const aristas of Object.values(grafo)) {
        for (const [origen, destinos] of Object.entries(aristas)) {
          for (const destino of destinos) expect([origen, destino, esAvanceDeEstadoPedido(origen, destino)]).toEqual([origen, destino, true])
        }
      }
    }
  })

  test("cancelar desde cualquier estado cancelable avanza; desde un terminal no", () => {
    for (const estado of ESTADOS_PEDIDO) {
      if (canTransitionToCancelled(estado, "target") || canTransitionToCancelled(estado, "active")) {
        expect([estado, esAvanceDeEstadoPedido(estado, "cancelado")]).toEqual([estado, true])
      }
    }
    for (const terminal of TERMINAL_ESTADOS) {
      for (const destino of ESTADOS_PEDIDO) expect(esAvanceDeEstadoPedido(terminal, destino)).toBe(false)
    }
  })

  test("sólo la aceptación heredada conserva el estado; ningún retroceso ni estado desconocido", () => {
    for (const estado of ESTADOS_PEDIDO) {
      expect([estado, esAvanceDeEstadoPedido(estado, estado)]).toEqual([estado, estado === LEGACY_AVAILABLE_DELIVERY_STATE])
    }
    for (const [origen, destino] of [["preparando", "recibido"], ["en_camino", "preparando"], ["en_camino", CANONICAL_WAITING_DRIVER_STATE],
      ["listo_para_retirar", "preparando"], [CANONICAL_ACCEPTED_STATE, "recibido"], ["entregado", "en_camino"], ["cancelado", "recibido"],
      ["recibido", "inventado"], ["inventado", "entregado"], ["en_camino", "listo_para_retirar"]]) {
      expect([origen, destino, esAvanceDeEstadoPedido(origen, destino)]).toEqual([origen, destino, false])
    }
  })
})

// Escrituras revisadas: archivo → destinos (literal) u "origen validado por grafo" (DATA-VAR), con el
// origen que exige su condición. Cada entrada literal se comprueba contra el rango.
const LITERALES: Array<{ archivo: string; origenes: string[]; destino: string }> = [
  // T7-F19-C3-B: la cancelación del comprador vive en el núcleo compartido (cuenta e invitado).
  { archivo: "src/lib/pedido-acciones-comprador.ts", origenes: ["recibido", "confirmado", "aceptado"], destino: "cancelado" },
  { archivo: "src/app/api/operativo/mozo/pedidos/[id]/entregar/route.ts", origenes: ["listo_para_retirar"], destino: "entregado" },
  { archivo: "src/app/api/operativo/pyr/pedidos/[id]/aceptar/route.ts", origenes: ["recibido"], destino: CANONICAL_ACCEPTED_STATE },
  { archivo: "src/app/api/operativo/pyr/pedidos/[id]/buscar-repartidor/route.ts", origenes: ["preparando"], destino: CANONICAL_WAITING_DRIVER_STATE },
  { archivo: "src/app/api/operativo/pyr/pedidos/[id]/entregar/route.ts", origenes: ["listo_para_retirar"], destino: "entregado" },
  { archivo: "src/app/api/operativo/pyr/pedidos/[id]/listo-para-retiro/route.ts", origenes: ["preparando"], destino: "listo_para_retirar" },
  { archivo: "src/app/api/operativo/salon/pedidos/[id]/listo/route.ts", origenes: ["preparando"], destino: "listo_para_retirar" },
  { archivo: "src/app/api/repartidor/pedidos/auto-cancel/route.ts", origenes: [CANONICAL_WAITING_DRIVER_STATE, "en_camino"], destino: "cancelado" },
  { archivo: "src/app/api/repartidor/pedidos/[id]/aceptar/route.ts", origenes: [CANONICAL_WAITING_DRIVER_STATE, "en_camino"], destino: "en_camino" },
  { archivo: "src/app/api/repartidor/pedidos/[id]/entregar/route.ts", origenes: ["en_camino"], destino: "entregado" },
  { archivo: "src/lib/mesa-pedido-cancelacion.ts", origenes: ["recibido", "preparando", "listo_para_retirar"], destino: "cancelado" },
]
// Destino variable: validado por `isValidForwardTransition`/`canTransitionToCancelled` (grafos de arriba)
// o, en `stock-lifecycle`, siempre `preparando` desde recibido/aceptado (CAS de sus llamadores).
const VARIABLES: Record<string, number> = {
  "src/app/api/negocio/pedidos/route.ts": 2,
  "src/app/api/negocio/pedidos/[id]/estado/route.ts": 2,
  "src/app/api/operaciones/salon/pedidos/[id]/estado/route.ts": 1,
  "src/lib/stock-lifecycle.ts": 1,
}

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) return archivos(ruta)
    return /\.tsx?$/.test(nombre) && !/\.test\.tsx?$/.test(nombre) ? [ruta] : []
  })
}

function balanceado(texto: string, desde: number, abre: string, cierra: string): string {
  let nivel = 0
  for (let i = desde; i < texto.length; i++) {
    if (texto[i] === abre) nivel++
    else if (texto[i] === cierra && --nivel === 0) return texto.slice(desde, i + 1)
  }
  throw new Error("llamada sin cerrar")
}

function escriturasDeEstado() {
  const encontradas: Array<{ archivo: string; destino: string | null }> = []
  const crudas: string[] = []
  for (const ruta of [...archivos(join(raiz, "src", "app")), ...archivos(join(raiz, "src", "lib"))]) {
    const texto = readFileSync(ruta, "utf8")
    const archivo = relative(raiz, ruta).replaceAll("\\", "/")
    // Sólo la lista SET (hasta FROM/WHERE/RETURNING): una condición sobre el estado no es una escritura.
    for (const m of texto.matchAll(/UPDATE\s+"?pedidos"?\s+SET([\s\S]*?)(?:\bFROM\b|\bWHERE\b|\bRETURNING\b|`)/gi)) {
      if (/"?estado"?\s*=/i.test(m[1])) crudas.push(archivo)
    }
    for (const m of texto.matchAll(/\.pedido\.(update|updateMany|upsert)\s*\(/g)) {
      const llamada = balanceado(texto, texto.indexOf("(", m.index), "(", ")")
      const data = /\bdata\s*:\s*(\{)?/.exec(llamada)
      if (!data) continue
      if (!data[1]) { encontradas.push({ archivo, destino: null }); continue }
      const cuerpo = balanceado(llamada, data.index + data[0].length - 1, "{", "}")
      const estado = /(?:^|[{,\s])estado\s*(?::\s*([^,\n}]+)|[,}])/.exec(cuerpo)
      if (estado) encontradas.push({ archivo, destino: estado[1]?.trim() ?? "shorthand" })
    }
  }
  return { encontradas, crudas }
}

describe("inventario estático de escrituras de Pedido.estado", () => {
  const { encontradas, crudas } = escriturasDeEstado()
  const constantes: Record<string, string> = {
    CANONICAL_ACCEPTED_STATE, CANONICAL_WAITING_DRIVER_STATE, LEGACY_AVAILABLE_DELIVERY_STATE,
  }

  test("no hay UPDATE crudo del estado", () => {
    expect(crudas).toEqual([])
  })

  test("cada escritura literal está revisada y avanza de rango", () => {
    const literales = encontradas.filter((x) => x.destino !== null)
      .map((x) => ({ archivo: x.archivo, destino: constantes[x.destino!] ?? x.destino!.replace(/^"|"$/g, "") }))
    expect(literales.map((x) => `${x.archivo} → ${x.destino}`).sort())
      .toEqual(LITERALES.map((x) => `${x.archivo} → ${x.destino}`).sort())
    for (const { archivo, origenes, destino } of LITERALES) {
      for (const origen of origenes) expect([archivo, origen, destino, esAvanceDeEstadoPedido(origen, destino)]).toEqual([archivo, origen, destino, true])
    }
  })

  test("las escrituras con datos variables son exactamente las validadas por grafo o por CAS", () => {
    const variables: Record<string, number> = {}
    for (const x of encontradas) if (x.destino === null) variables[x.archivo] = (variables[x.archivo] ?? 0) + 1
    expect(variables).toEqual(VARIABLES)
    const stock = readFileSync(join(raiz, "src/lib/stock-lifecycle.ts"), "utf8")
    expect(stock).toMatch(/export async function transicionarAPreparandoConStock/)
    for (const llamador of ["src/app/api/negocio/pedidos/route.ts", "src/app/api/negocio/pedidos/[id]/estado/route.ts",
      "src/app/api/operaciones/pyr/pedidos/[id]/estado/route.ts", "src/app/api/operaciones/salon/pedidos/[id]/estado/route.ts",
      "src/app/api/operativo/pyr/pedidos/[id]/preparar/route.ts", "src/app/api/operativo/salon/pedidos/[id]/preparar/route.ts"]) {
      const texto = readFileSync(join(raiz, llamador), "utf8")
      for (const llamada of texto.matchAll(/transicionarAPreparandoConStock\s*\(/g)) {
        const args = balanceado(texto, texto.indexOf("(", llamada.index), "(", ")")
        expect([llamador, /data\s*:\s*\{\s*estado\s*:\s*"preparando"/.test(args)]).toEqual([llamador, true])
      }
    }
  })
})
