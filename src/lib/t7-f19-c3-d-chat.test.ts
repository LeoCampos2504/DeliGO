/// <reference types="bun-types" />

// T7-F19-C3-D: contrato estático de la adopción del núcleo compartido de mensajes por el texto de la cuenta (cliente y
// dueño), de la Terminal y del personal PyR. Cada ruta conserva sus comprobaciones previas, su saneado (ahora el único
// del chat), sus límites y sus respuestas, y escribe sólo con crearMensajeChat y su propia autoridad (sin clave ni
// límites del núcleo). La Terminal y el personal PyR publican el evento realtime después del commit (texto y adjuntos)
// y admiten los seis estados activos canónicos de PyR. La autoría (autorTipo/autorRef) nunca se proyecta. El
// comportamiento real (bloqueo, revalidación bajo el bloqueo, chatRevision, autoría, concurrencia) se prueba sobre
// PostgreSQL en t7-f19-c3-d-chat.integration.test.ts.
import { describe, expect, test } from "bun:test"
import fs from "fs"
import path from "path"
import { PYR_ACTIVE_ESTADOS_NO_MESA } from "@/lib/order-transitions"

const leer = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8").replace(/\r\n/g, "\n")
const codigo = (fuente: string) => fuente.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")

const CUENTA = "src/app/api/chat/mensajes/[pedidoId]/route.ts"
const TERMINAL = "src/app/api/operaciones/pyr/mensajes/[pedidoId]/route.ts"
const PERSONAL = "src/app/api/operativo/pyr/pedidos/[id]/mensajes/route.ts"
const ADJUNTO_TERMINAL = "src/app/api/operaciones/pyr/mensajes/[pedidoId]/adjunto/route.ts"
const ADJUNTO_PERSONAL = "src/app/api/operativo/pyr/pedidos/[id]/mensajes/adjunto/route.ts"

/** Cuerpo del POST (desde su declaración hasta el final del archivo). */
const post = (rel: string) => {
  const fuente = codigo(leer(rel))
  return fuente.slice(fuente.indexOf("export async function POST("))
}

describe("T7-F19-C3-D — las rutas de texto escriben sólo con el núcleo compartido", () => {
  test("cada ruta llama a crearMensajeChat con su autoridad, sin clave ni límites del núcleo", () => {
    const esperado: Array<[string, string]> = [
      [CUENTA, 'autoridad: autoridadCuenta({ token, userId, userType: userType as "cliente" | "negocio" })'],
      [TERMINAL, "autoridad: autoridadTerminal({ tokenHash: sha256Hex(tokenCrudo), terminalId: ctx.terminal.id, negocioId })"],
      [PERSONAL, "autoridad: autoridadPersonal({ token, cuentaId: auth.cuenta.id, empleadoId: auth.empleado.id, negocioId })"],
    ]
    for (const [rel, autoridad] of esperado) {
      const cuerpo = post(rel)
      expect([rel, cuerpo.split("crearMensajeChat({").length - 1]).toEqual([rel, 1])
      expect([rel, cuerpo.includes(autoridad)]).toEqual([rel, true])
      expect([rel, cuerpo.includes("clave: null,") && cuerpo.includes("limites: null,")]).toEqual([rel, true])
    }
  })

  test("ningún camino de producción crea mensajes con chatMensaje.create ni conserva un saneado propio", () => {
    for (const rel of [CUENTA, TERMINAL, PERSONAL]) {
      const fuente = codigo(leer(rel))
      expect([rel, /chatMensaje\.create\b/.test(fuente)]).toEqual([rel, false])
      expect([rel, /PHONE_PATTERN|function sanitizeHtml|function filterPhoneNumbers/.test(fuente)]).toEqual([rel, false])
      expect([rel, fuente.includes("sanearTextoChat(")]).toEqual([rel, true])
    }
    const fuentes = (dir: string): string[] =>
      fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
        const rel = `${dir}/${e.name}`
        if (e.isDirectory()) return fuentes(rel)
        return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [rel] : []
      })
    const conCreate = [...fuentes("src/app"), ...fuentes("src/lib")].filter((rel) => /chatMensaje\.create\b/.test(codigo(leer(rel))))
    expect(conCreate).toEqual([])
  })

  test("la cuenta conserva sus comprobaciones previas, su límite en memoria y sus respuestas", () => {
    const cuerpo = post(CUENTA)
    const orden = [
      'req.cookies.get("deligo_session")',
      "verifyChatAccess(userId, userType, pedidoId)",
      'pedido.estado === "entregado" || pedido.estado === "cancelado"',
      'checkRateLimit("chat", `${ip}:${userId}`)',
      "CAMPOS_ADJUNTO_URL.some(",
      "sanearTextoChat(textoRecibido)",
      "crearMensajeChat({",
      // T7-F19-C4: la publicación pasa por la función única de avisos.ts (evento de cuentas y del comprador).
      "await publicarMensajeChat(mensaje)",
      "createNotification({",
    ].map((marca) => cuerpo.indexOf(marca))
    expect(orden.every((i) => i >= 0)).toBe(true)
    expect([...orden].sort((a, b) => a - b)).toEqual(orden)
    expect(cuerpo).toContain('case "cerrado":\n        return NextResponse.json({ error: "No se puede chatear en un pedido finalizado" }, { status: 400 })')
    expect(cuerpo).toContain('case "sin_acceso":\n        return NextResponse.json({ error: "Sin acceso a este chat" }, { status: 403 })')
    expect(cuerpo).toContain("ok: true,\n      mensaje,\n      telefonoFiltrado,")
    expect(cuerpo.split("await publicarMensajeChat(mensaje)").length - 1).toBe(1)
    expect(cuerpo).not.toContain("publishRealtimeEvent")
  })

  test("la lectura de la cuenta para «chat cerrado» no bloquea sesiones ni clientes después del pedido", () => {
    const actores = codigo(leer("src/lib/adjuntos-chat/actores.ts"))
    expect(actores).toContain('return sesionCuenta(tx, p.token, p.userId, "cliente", false)')
    expect(actores).toContain('return sesionCuenta(tx, p.token, p.userId, "negocio", false)')
    expect(actores).toContain("${bloquear ? Prisma.sql`FOR SHARE` : Prisma.empty}")
    const lectura = actores.slice(actores.indexOf("async revalidarLectura(tx, pedido) {"))
    expect(lectura.slice(0, 400)).not.toContain("FOR SHARE")
  })

  test("Terminal y personal: rechazo del núcleo → revalidación del acceso, luego 409 / 404 genéricos", () => {
    const terminal = post(TERMINAL)
    expect(terminal).toContain('const reauth = await requireOperacionesScope(req, "pyr.mensajes.responder")')
    expect(terminal).toContain('return hasTerminalScope(reauth.context, "pyr.mensajes.responder") ? conflict() : forbidden()')
    const personal = post(PERSONAL)
    expect(personal).toContain('const reauth = await resolveOperativoAreaForSlug(req, slug, "pyr")')
    expect(personal).toContain("return reauth.ok ? notFound() : authDenied(reauth)")
  })
})

describe("T7-F19-C3-D — estados activos canónicos de PyR (cambio intencional)", () => {
  test("PYR_ACTIVE_ESTADOS_NO_MESA son los seis estados, incluidos aceptado y esperando_repartidor", () => {
    expect([...PYR_ACTIVE_ESTADOS_NO_MESA]).toEqual(["recibido", "aceptado", "preparando", "esperando_repartidor", "en_camino", "listo_para_retirar"])
  })

  test("las rutas de texto PyR ya no tienen la lista literal de cuatro estados; la autoridad usa la canónica", () => {
    for (const rel of [TERMINAL, PERSONAL]) {
      expect([rel, codigo(leer(rel)).includes("'recibido', 'preparando', 'en_camino', 'listo_para_retirar'")]).toEqual([rel, false])
    }
    const actores = codigo(leer("src/lib/adjuntos-chat/actores.ts"))
    expect(actores).toContain("const ESTADOS_PYR = new Set<string>(PYR_ACTIVE_ESTADOS_NO_MESA)")
    expect(actores).toContain('return p.negocioId === negocioId && p.metodoEntrega !== "mesa" && ESTADOS_PYR.has(p.estado)')
  })
})

describe("T7-F19-C3-D — realtime de la Terminal y del personal PyR", () => {
  test("el texto publica una sola vez, después del núcleo y antes de la respuesta", () => {
    for (const rel of [TERMINAL, PERSONAL]) {
      const cuerpo = post(rel)
      const nucleo = cuerpo.indexOf("crearMensajeChat({")
      const publicacion = cuerpo.indexOf("await publicarMensajeConfirmado(created.mensajeId)")
      const respuesta = cuerpo.lastIndexOf("mensaje: { id: created.mensajeId }")
      expect([rel, cuerpo.split("publicarMensajeConfirmado(").length - 1]).toEqual([rel, 1])
      expect([rel, nucleo >= 0 && nucleo < publicacion && publicacion < respuesta]).toEqual([rel, true])
      expect([rel, cuerpo.indexOf('if (resultado.tipo !== "ok") {') < publicacion]).toEqual([rel, true])
    }
  })

  test("los adjuntos PyR publican sólo un mensaje nuevo", () => {
    for (const rel of [ADJUNTO_TERMINAL, ADJUNTO_PERSONAL]) {
      const cuerpo = post(rel)
      expect([rel, cuerpo.split("publicarMensajeConfirmado(").length - 1]).toEqual([rel, 1])
      expect([rel, /if \(r\.nuevo\) \{\s*await publicarMensajeConfirmado\(r\.mensajeId\)/.test(cuerpo)]).toEqual([rel, true])
    }
  })

  test("la publicación usa la proyección permitida y nunca lanza", () => {
    const avisos = codigo(leer("src/lib/adjuntos-chat/avisos.ts"))
    const helper = avisos.slice(avisos.indexOf("export async function publicarMensajeConfirmado("))
    expect(helper.slice(0, 400)).toContain("try {\n    const mensaje = await mensajeProyectado(mensajeId)\n    if (mensaje) await publicarMensajeChat(mensaje)\n  } catch")
  })
})

describe("T7-F19-C3-D — la autoría queda privada", () => {
  test("la fuente de las proyecciones no selecciona autorTipo, autorRef ni la idempotencia", () => {
    const proyeccion = codigo(leer("src/lib/adjuntos-chat/proyeccion.ts"))
    const select = proyeccion.slice(proyeccion.indexOf("export const MENSAJE_FUENTE_SELECT = {"))
    const bloque = select.slice(0, select.indexOf("} as const"))
    for (const campo of ["autorTipo", "autorRef", "claveIdempotencia", "huellaIdempotencia"]) {
      expect([campo, bloque.includes(campo)]).toEqual([campo, false])
    }
  })
})
