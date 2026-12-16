/// <reference types="bun-types" />

// T7-F19-C5: formato de la clave, carácter de control, generación y secreto con rotación (sin base de datos).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import path from "path"
import {
  ALFABETO_CLAVE, caracterControlClave, claveDesdeValores, LARGO_CUERPO_CLAVE, normalizarClaveRecuperacion, presentarClaveRecuperacion,
} from "@/lib/recuperacion-invitado-formato"
import { digestClaveRecuperacion, generarClaveRecuperacion, LIMITES_CANJE, secretosRecuperacion } from "@/lib/recuperacion-invitado"

const S1 = "s".repeat(31) + "1"
const S2 = "t".repeat(31) + "2"

describe("formato de la clave", () => {
  test("generada: DG1 + 26 caracteres Crockford + control, presentada en grupos de 4 y normalizable", () => {
    const vistas = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const n = generarClaveRecuperacion()
      expect(n).toMatch(/^[0-9A-HJKMNP-TV-Z]{27}$/)
      expect(caracterControlClave(n.slice(0, 26))).toBe(n[26])
      const p = presentarClaveRecuperacion(n)
      expect(p).toMatch(/^DG1-([0-9A-Z]{4}-){6}[0-9A-Z]{3}$/)
      expect(normalizarClaveRecuperacion(p)).toBe(n)
      vistas.add(n)
    }
    expect(vistas.size).toBe(200)
  })

  test("normaliza minúsculas, espacios, guiones y confusiones I/L → 1, O → 0", () => {
    const n = claveDesdeValores(Array.from({ length: LARGO_CUERPO_CLAVE }, (_, i) => (i * 7) % 32))
    const p = presentarClaveRecuperacion(n)
    expect(normalizarClaveRecuperacion(` ${p.toLowerCase().replace(/-/g, " ")} `)).toBe(n)
    expect(normalizarClaveRecuperacion(p.replace(/^DG1-/, ""))).toBe(n)
    const conUno = n.indexOf("1")
    if (conUno >= 0) expect(normalizarClaveRecuperacion(n.slice(0, conUno) + "l" + n.slice(conUno + 1))).toBe(n)
  })

  test("el control detecta cualquier carácter cambiado y las transposiciones adyacentes de caracteres distintos", () => {
    const n = claveDesdeValores(Array.from({ length: LARGO_CUERPO_CLAVE }, (_, i) => (i * 11 + 3) % 32))
    for (let i = 0; i < 27; i++) {
      for (const c of ALFABETO_CLAVE) {
        if (c === n[i]) continue
        expect(normalizarClaveRecuperacion(n.slice(0, i) + c + n.slice(i + 1))).toBeNull()
      }
    }
    for (let i = 0; i < 25; i++) {
      if (n[i] === n[i + 1]) continue
      const t = n.slice(0, i) + n[i + 1] + n[i] + n.slice(i + 2)
      expect(normalizarClaveRecuperacion(t)).toBeNull()
    }
  })

  test("rechaza largo, caracteres fuera del alfabeto, tipos y entradas enormes", () => {
    for (const malo of ["", "DG1-ABC", "U".repeat(27), 123, null, undefined, {}, "A".repeat(65)]) {
      expect(normalizarClaveRecuperacion(malo)).toBeNull()
    }
    expect(() => claveDesdeValores([1, 2, 3])).toThrow()
    expect(() => claveDesdeValores(Array.from({ length: 26 }, () => 32))).toThrow()
  })
})

describe("secreto independiente con rotación (D-C5-4)", () => {
  test("sin secreto o con menos de 32 caracteres: cerrado", () => {
    expect(secretosRecuperacion({})).toBeNull()
    expect(secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: "x".repeat(31) })).toBeNull()
  })

  test("versión: huella corta estable y distinta por secreto; anterior inválida o igual se ignora", () => {
    const a = secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: S1 })!
    const b = secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: S1 })!
    expect(a.vigente.version).toMatch(/^[0-9a-f]{16}$/)
    expect(a.vigente.version).toBe(b.vigente.version)
    expect(a.anterior).toBeNull()
    expect(secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: S1, INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR: "corta" })!.anterior).toBeNull()
    expect(secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: S1, INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR: S1 })!.anterior).toBeNull()
    const rot = secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: S2, INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR: S1 })!
    expect(rot.anterior!.version).toBe(a.vigente.version)
    expect(rot.vigente.version).not.toBe(a.vigente.version)
  })

  test("el derivado depende del secreto y de la clave, y nunca contiene la clave", () => {
    const n = generarClaveRecuperacion()
    const a = secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: S1 })!.vigente
    const b = secretosRecuperacion({ INVITADO_RECUPERACION_HMAC_KEY: S2 })!.vigente
    const d = digestClaveRecuperacion(a, n)
    expect(d).toMatch(/^[0-9a-f]{64}$/)
    expect(d).toBe(digestClaveRecuperacion(a, n))
    expect(d).not.toBe(digestClaveRecuperacion(b, n))
    expect(d).not.toBe(digestClaveRecuperacion(a, generarClaveRecuperacion()))
    expect(d.toUpperCase()).not.toContain(n)
  })

  test("límites piloto aprobados (D-C5-3)", () => {
    expect(LIMITES_CANJE.invalidas_min.limite).toBe(20)
    expect(LIMITES_CANJE.invalidas_dia.limite).toBe(600)
    expect(LIMITES_CANJE.reserva).toEqual({ ventanaMs: 3_600_000, limite: 10 })
    expect(LIMITES_CANJE.emision).toEqual({ ventanaMs: 86_400_000, limite: 10 })
  })
})

describe("contratos estáticos de privacidad", () => {
  const leer = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8")
  // Sólo código: sin líneas de comentario, para que la documentación no cuente como uso.
  const codigo = (p: string) => leer(p).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join("\n")
  const servidor = ["src/lib/recuperacion-invitado.ts", "src/lib/recuperacion-invitado-http.ts",
    "src/app/api/invitado/recuperar/route.ts", "src/app/api/invitado/recuperar/confirmar/route.ts",
    "src/app/api/invitado/pedidos/[id]/clave/route.ts"]
  const cliente = ["src/lib/recuperacion-invitado-cliente.ts", "src/components/pedidos-invitado/clave-recuperacion.tsx",
    "src/components/pedidos-invitado/recuperar-pedido.tsx"]

  test("ningún log ni almacenamiento recibe la clave; el cliente no usa storage, IndexedDB ni la URL", () => {
    for (const f of [...servidor, ...cliente]) {
      const s = leer(f)
      for (const linea of s.split("\n").filter((l) => /console\.(log|info|warn|error)/.test(l))) {
        // Sólo un texto fijo y, como mucho, el error saneado: ningún valor de la solicitud.
        expect(linea.trim()).toMatch(/^console\.(warn|error)\("[^"`$]*"(, safeErrorForLog\(error\))?\)$/)
      }
    }
    for (const f of cliente) {
      const s = codigo(f)
      expect(s).not.toMatch(/localStorage|sessionStorage|indexedDB|searchParams|history\.(push|replace)State|location\.(href|search)/)
    }
  })

  test("la recuperación no lee el interruptor ni el presupuesto de compras invitadas", () => {
    for (const f of servidor) {
      const s = codigo(f)
      expect(s).not.toMatch(/bloquearConfigComprasInvitado|pedidosInvitadosHabilitados|reservarEmisionInvitado|presupuesto_sesiones_invitado/)
    }
  })

  test("la confirmación revoca en vivo con la orden revocar-acceso de C4 y no toca el servicio de chat ni chat_mensajes", () => {
    expect(leer("src/app/api/invitado/recuperar/confirmar/route.ts")).toContain(`enviarOrdenRevocacionInvitado({ accion: "revocar-acceso"`)
    expect(/chat_mensajes|chatMensaje/.test(codigo("src/lib/recuperacion-invitado.ts"))).toBe(false)
  })

  test("H-C5-01: la confirmación exige el secreto (503) y la versión aceptada de la clave", () => {
    const nucleo = codigo("src/lib/recuperacion-invitado.ts")
    const confirmacion = nucleo.slice(nucleo.indexOf("export async function confirmarCanjeInvitado("))
    expect(confirmacion).toMatch(/const secretos = secretosRecuperacion\(env\)\s*if \(!secretos\) return \{ kind: "sin_configurar" \}/)
    expect(confirmacion).toContain("!aceptadas.has(clave.versionSecreto)")
    expect(leer("src/app/api/invitado/recuperar/confirmar/route.ts")).toContain(`if (r.kind === "sin_configurar") return respuestasRecuperacion.sinConfigurar()`)
  })

  test("H-C5-03: «Mis pedidos» de la cuenta enlaza la recuperación sin consultas invitadas ni vinculación", () => {
    const panel = codigo("src/components/client/client-orders-panel.tsx")
    expect(panel).toContain(`href="/cliente/recuperar-pedido"`)
    expect(panel).toContain("Recuperar un pedido")
    expect(panel).not.toMatch(/recuperacion-invitado|pedidos-invitado|\/api\/invitado|vincular/)
  })
})
