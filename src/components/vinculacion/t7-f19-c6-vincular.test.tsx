/// <reference types="bun-types" />

// T7-F19-C6 etapa 7: comportamiento real en el DOM (happy-dom) de «Vincular a mi cuenta».
// - P7: el botón existe sólo con una cuenta cliente abierta.
// - Nada vincula solo: ni abrir el diálogo, ni confirmar la contraseña, ni volver de iniciar sesión.
// - 401 → contraseña; cuenta sólo Google → crear contraseña (G1-B); G1-A nunca se ofrece ni se llama.
// - H-C6-13: las dos solicitudes nombran la cuenta que se confirmó; si la sesión ya es de otra, 409 y se confirma de nuevo.
// - 200 → el pedido sale de las listas invitadas, su chat se borra, la cuenta se consulta de nuevo y se abre ahí; los
//   demás pedidos invitados siguen.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { useState, type ReactNode } from "react"

GlobalRegistrator.register({ url: "https://deligo.test/cliente/mis-pedidos" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })
const enlaces: string[] = []
const toasts: string[] = []
mock.module("next/navigation", () => ({
  usePathname: () => location.pathname, useSearchParams: () => new URLSearchParams(location.search),
  useRouter: () => ({ push(href: string) { enlaces.push(href) }, replace() {}, back() {} }),
}))
const avisar = (m: string) => { toasts.push(m) }
mock.module("sonner", () => ({ toast: Object.assign(avisar, { success: avisar, error: avisar, info: avisar }) }))
// El panel de la cuenta no cambia en esta etapa: el doble registra con qué enlace se montó.
const montajesCuenta: string[] = []
mock.module("@/components/client/client-orders-panel", () => ({
  ClientOrdersPanel: () => {
    useState(() => { montajesCuenta.push(new URLSearchParams(location.search).get("pedidoId") ?? "") })
    return <div data-panel-cuenta="">Panel de la cuenta</div>
  },
}))

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { DetallePedidoInvitadoVista } = await import("@/components/pedidos-invitado/detalle-pedido-invitado")
const { SeccionMisPedidos } = await import("@/components/pedidos-invitado/seccion-mis-pedidos")
const { BurbujaMisPedidos } = await import("@/components/mis-pedidos/burbuja-mis-pedidos")
const { MessageBubble } = await import("@/components/chat/chat-view")
const { claveInvitado, SENAL_PEDIDOS_INVITADO, useIdentidadInvitado } = await import("@/lib/pedidos-invitado-cliente")
const { claveChatInvitado } = await import("@/lib/chat-invitado-cliente")
const { reiniciarRetencionCuentaParaPruebas } = await import("@/hooks/use-pedidos-cuenta")
const { useCapasInvitado, usePestanaMisPedidos } = await import("@/store/capas-invitado-store")
const { useAuthStore } = await import("@/store/auth-store")
const { CLAVE_VINCULACION_PENDIENTE, correoParcial } = await import("@/lib/vinculacion-invitado-cliente")

const AMBITO = "AbCdEfGhIjKlMnOp"
const VINCULAR = "POST /api/cliente/pedidos/vincular-invitado"
const REAUTENTICAR = "POST /api/cliente/reautenticar"
const fetchOriginal = globalThis.fetch
type Respuesta = { status: number; body?: unknown; espera?: Promise<unknown>; red?: true }
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement
let llamadas: Array<{ ruta: string; body: unknown }>
let respuestas: Record<string, Respuesta[]>
/** Se ejecuta cuando la solicitud llega al servidor: p. ej. cambiar ahí la cuenta de la cookie. */
let alLlegar: Record<string, () => void>
/** Cuenta de la sesión con la que el servidor de prueba dio por hecha cada operación. */
let hechoCon: string[]
let servidor: { invitados: string[]; estado: string; metodoEntrega: string; cuenta: { id: string; email: string } | null }

const json = (body: unknown, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const pedido = (id: string) => ({
  id, codigo: id.toUpperCase(), negocioNombre: "Comercio QA", negocioSlug: "demo", logoUrl: null, colorPrincipal: null,
  metodoEntrega: servidor.metodoEntrega, estado: servidor.estado, activo: servidor.estado !== "entregado", total: 100,
  fecha: "2026-12-09T00:00:00.000Z", cambioSinRevisar: false,
})
const detalle = (id: string) => ({
  ...pedido(id), ambito: AMBITO, items: [], totalProductos: 100, precioDelivery: 0, tarifaServicio: 0, direccion: null,
  referencia: null, canceladoMotivo: null, ubicacionLocal: null, accesoHasta: null, toleranciaCancelacion: 0, clienteConfirmaRecibido: false,
})
const abrirCuenta = (id: string, email: string) => {
  servidor.cuenta = { id, email }
  useAuthStore.setState({ user: { id, type: "cliente", nombre: "Cliente QA", email } })
}
const cuentaDe = (ruta: string) => llamadas.filter((l) => l.ruta === ruta).length

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  localStorage.clear()
  sessionStorage.clear()
  enlaces.length = 0
  toasts.length = 0
  montajesCuenta.length = 0
  llamadas = []
  respuestas = {}
  alLlegar = {}
  hechoCon = []
  servidor = { invitados: ["o1", "o2"], estado: "preparando", metodoEntrega: "retiro", cuenta: null }
  useAuthStore.setState({ user: null })
  reiniciarRetencionCuentaParaPruebas()
  useIdentidadInvitado.setState({ generacion: 0, ambito: AMBITO })
  useCapasInvitado.setState({ barras: {}, bloqueos: {}, secciones: {} })
  usePestanaMisPedidos.setState({ solicitada: null })
  window.history.replaceState(null, "", "/cliente/mis-pedidos")
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), location.origin)
    const metodo = init?.method ?? "GET"
    const ruta = `${metodo} ${url.pathname}`
    llamadas.push({ ruta, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    alLlegar[ruta]?.()
    if (ruta === VINCULAR || ruta === REAUTENTICAR) {
      const { clienteEsperadoId } = JSON.parse(String(init!.body)) as { clienteEsperadoId?: string }
      if (clienteEsperadoId !== undefined && servidor.cuenta && clienteEsperadoId !== servidor.cuenta.id) return json({ error: "x", code: "CUENTA_CAMBIADA" }, 409)
    }
    const cola = respuestas[ruta]
    if (cola?.length) {
      const r = cola.length > 1 ? cola.shift()! : cola[0]
      if (r.espera) await r.espera
      if (r.red) throw new TypeError("red")
      if (r.status === 200 && (ruta === VINCULAR || ruta === REAUTENTICAR)) hechoCon.push(`${ruta} con ${servidor.cuenta?.id}`)
      if (ruta === VINCULAR && r.status === 200) servidor.invitados = servidor.invitados.filter((x) => x !== (JSON.parse(String(init!.body)) as { pedidoId: string }).pedidoId)
      return json(r.body, r.status)
    }
    if (url.pathname === "/api/auth/me") {
      return servidor.cuenta ? json({ ok: true, user: { ...servidor.cuenta, type: "cliente", nombre: "Cliente QA" } }) : json({ error: "No autenticado" }, 401)
    }
    if (url.pathname === "/api/cliente/pedidos") return servidor.cuenta ? json({ ok: true, clienteId: servidor.cuenta.id, pedidos: [], truncado: false }) : json({}, 401)
    if (url.pathname === "/api/invitado/pedidos/resumen") {
      return json({ ambito: AMBITO, hayPedidos: servidor.invitados.length > 0, activos: servidor.invitados.length, novedadesTotal: 0, novedades: [], novedadesCompletas: true })
    }
    if (url.pathname === "/api/invitado/pedidos") return json({ ambito: AMBITO, activos: servidor.invitados.map(pedido), recientes: [], siguienteActivos: null, siguienteRecientes: null })
    const id = /^\/api\/invitado\/pedidos\/([^/]+)$/.exec(url.pathname)?.[1]
    if (id && servidor.invitados.includes(id)) return json(detalle(id))
    return json({ code: "PEDIDO_NO_DISPONIBLE" }, 404)
  }) as typeof fetch
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host.remove()
  document.body.innerHTML = ""
  globalThis.fetch = fetchOriginal
})

async function montar(elemento: ReactNode, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  root = createRoot(host)
  await act(async () => root!.render(<QueryClientProvider client={qc}>{elemento}</QueryClientProvider>))
  return qc
}
async function tic(ms = 20) {
  await act(async () => { await new Promise((r) => setTimeout(r, ms)) })
}
async function esperar(condicion: () => boolean, que: string, ms = 4000) {
  const fin = Date.now() + ms
  while (!condicion()) {
    if (Date.now() > fin) throw new Error(`condición no alcanzada: ${que}\n${document.body.textContent}`)
    await tic(10)
  }
}
const texto = () => document.body.textContent ?? ""
const boton = (nombre: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === nombre)
const enlace = (nombre: string) => [...document.querySelectorAll<HTMLAnchorElement>("a")].find((a) => a.textContent?.trim() === nombre)
const paso = () => document.querySelector("[data-paso-vinculacion]")?.getAttribute("data-paso-vinculacion") ?? null
async function tocar(nombre: string) {
  const b = boton(nombre)
  if (!b) throw new Error(`sin botón «${nombre}»\n${texto()}`)
  await act(async () => { b.click() })
}
async function escribirContrasena(valor: string) {
  const campo = document.querySelector<HTMLInputElement>("#vinculacion-password")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(campo), "value")!.set!.call(campo, valor)
    campo.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function abrirDialogo() {
  await esperar(() => !!boton("Vincular a mi cuenta"), "botón de vincular")
  await tocar("Vincular a mi cuenta")
  await esperar(() => paso() === "confirmar" && boton("Vincular pedido")?.disabled === false, "cuenta comprobada")
}
const pendiente = () => sessionStorage.getItem(CLAVE_VINCULACION_PENDIENTE)
const guardarPendiente = (pedidoId: string, vence = Date.now() + 60_000) => sessionStorage.setItem(CLAVE_VINCULACION_PENDIENTE, JSON.stringify({ pedidoId, vence }))

describe("dónde aparece y qué avisa", () => {
  test("sin cuenta o con otro rol no hay botón; con una cuenta cliente, sí; en mesa, nunca", async () => {
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await esperar(() => texto().includes("Comercio QA"), "detalle")
    expect(boton("Vincular a mi cuenta")).toBeUndefined()
    await act(async () => useAuthStore.setState({ user: { id: "N1", type: "negocio", nombre: "Negocio" } }))
    expect(boton("Vincular a mi cuenta")).toBeUndefined()
    await act(async () => abrirCuenta("A", "leandro@correo.test"))
    expect(boton("Vincular a mi cuenta")).toBeDefined()
    await act(async () => root!.unmount())
    servidor.metodoEntrega = "mesa"
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await esperar(() => texto().includes("Comercio QA"), "detalle de mesa")
    expect(boton("Vincular a mi cuenta")).toBeUndefined()
  })

  test("el diálogo muestra la cuenta y todos los avisos; abrirlo y cancelarlo no vincula", async () => {
    abrirCuenta("A", "leandro@correo.test")
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    expect(texto()).toContain("l***o@correo.test")
    expect(texto()).not.toContain("leandro@correo.test")
    for (const aviso of [
      "Deja de verse como invitado en este y en cualquier otro dispositivo", "clave de recuperación, deja de funcionar",
      "No cambian el estado, los importes ni la tarifa", "enviados como invitado", "no vas a poder borrar tu cuenta", "Es irreversible",
      // D-C7-3: vincular no saca los datos de invitado de su política de conservación.
      "política de conservación de datos de invitados", "tampoco lo verías desde tu cuenta",
    ]) expect(texto()).toContain(aviso)
    await tocar("Cancelar")
    await esperar(() => paso() === null, "diálogo cerrado")
    expect(cuentaDe(VINCULAR)).toBe(0)
    expect(pendiente()).toBeNull()
  })

  test("un pedido terminado no anuncia el bloqueo del borrado de la cuenta", async () => {
    servidor.estado = "entregado"
    abrirCuenta("A", "leandro@correo.test")
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    expect(texto()).not.toContain("no vas a poder borrar tu cuenta")
  })

  test("el correo se oculta parcialmente", () => {
    expect(correoParcial("ab@x.test")).toBe("a***@x.test")
    expect(correoParcial("leandro@x.test")).toBe("l***o@x.test")
  })
})

describe("reautenticación: nunca vincula por sí sola", () => {
  test("401 → contraseña; incorrecta avisa; correcta vuelve al diálogo y hay que confirmar otra vez", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 401, body: { code: "REAUTENTICACION_REQUERIDA" } }, { status: 200, body: { estado: "vinculado", pedidoId: "o1" } }]
    respuestas[REAUTENTICAR] = [{ status: 401, body: { error: "Contraseña incorrecta", code: "CONTRASENA_INCORRECTA" } }, { status: 200, body: { ok: true } }]
    const pasados: string[] = []
    await montar(<DetallePedidoInvitadoVista id="o1" alPasarACuenta={(id) => pasados.push(id)} />)
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => paso() === "identidad", "pide la contraseña")
    expect(JSON.parse(pendiente()!)).toMatchObject({ pedidoId: "o1" })

    await escribirContrasena("equivocada")
    await tocar("Continuar")
    await esperar(() => texto().includes("Contraseña incorrecta"), "aviso")
    expect(paso()).toBe("identidad")
    expect(document.querySelector<HTMLInputElement>("#vinculacion-password")!.value).toBe("")

    await escribirContrasena("secreta-qa")
    await tocar("Continuar")
    await esperar(() => paso() === "confirmar", "vuelve al diálogo")
    await tic(80)
    expect(texto()).toContain("Falta que confirmes la vinculación")
    expect(cuentaDe(VINCULAR)).toBe(1)
    expect(pasados).toEqual([])
    // La contraseña sólo viaja en su propia solicitud y nunca queda guardada.
    expect(llamadas.filter((l) => JSON.stringify(l.body ?? "").includes("secreta-qa")).map((l) => l.ruta)).toEqual([REAUTENTICAR])
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain("secreta-qa")

    await tocar("Vincular pedido")
    await esperar(() => pasados.length === 1, "vinculado")
    expect(llamadas.filter((l) => l.ruta === VINCULAR).map((l) => l.body)).toEqual([{ pedidoId: "o1", clienteEsperadoId: "A" }, { pedidoId: "o1", clienteEsperadoId: "A" }])
    expect(llamadas.filter((l) => l.ruta === REAUTENTICAR).map((l) => l.body)).toEqual([
      { password: "equivocada", clienteEsperadoId: "A" }, { password: "secreta-qa", clienteEsperadoId: "A" }])
    expect(pendiente()).toBeNull()
  })

  test("límite de intentos: muestra el mensaje del servidor", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 401, body: { code: "REAUTENTICACION_REQUERIDA" } }]
    respuestas[REAUTENTICAR] = [{ status: 429, body: { error: "Demasiados intentos. Esperá unos minutos." } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => paso() === "identidad", "pide la contraseña")
    await escribirContrasena("x")
    await tocar("Continuar")
    await esperar(() => texto().includes("Demasiados intentos. Esperá unos minutos."), "límite")
  })

  test("cuenta sólo Google (G1-B): por 409 o por el enlace, explica cómo crear la contraseña; G1-A no se ofrece", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 401, body: { code: "REAUTENTICACION_REQUERIDA" } }]
    respuestas[REAUTENTICAR] = [{ status: 409, body: { code: "SIN_CONTRASENA" } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    for (const via of ["enlace", "409"]) {
      await abrirDialogo()
      await tocar("Vincular pedido")
      await esperar(() => paso() === "identidad", "pide la contraseña")
      if (via === "enlace") await tocar("Entro con Google y no tengo contraseña")
      else {
        await escribirContrasena("x")
        await tocar("Continuar")
      }
      await esperar(() => paso() === "sin_contrasena", `G1-B por ${via}`)
      expect(enlace("Crear contraseña")?.getAttribute("href")).toBe("/forgot-password?type=cliente")
      expect(texto()).toContain("la contraseña nueva (no con Google)")
      expect(texto()).toContain("se cierran las sesiones abiertas de tu cuenta")
      expect(JSON.parse(pendiente()!)).toMatchObject({ pedidoId: "o1" })
      await tocar("Ahora no")
      await esperar(() => paso() === null, "cerrado")
      expect(pendiente()).toBeNull()
    }
    expect(llamadas.some((l) => l.ruta.includes("google"))).toBe(false)
  })

  test("sesión de la cuenta cerrada: ofrece iniciar sesión y volver a este paso", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 401, body: { code: "SESION_REQUERIDA" } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => paso() === "sin_sesion", "sin sesión")
    const destino = new URL(enlace("Iniciar sesión")!.href)
    expect(destino.pathname).toBe("/login")
    expect(destino.searchParams.get("redirect")).toBe("/cliente/mis-pedidos?pestana=invitado")
    expect(JSON.parse(pendiente()!)).toMatchObject({ pedidoId: "o1" })
  })
})

describe("H-C6-13: la cuenta de la sesión cambia en otra pestaña", () => {
  const VINCULADO = { status: 200, body: { estado: "vinculado", pedidoId: "o1" } }
  const PEDIR_IDENTIDAD = { status: 401, body: { code: "REAUTENTICACION_REQUERIDA" } }
  const entraBeatriz = () => { servidor.cuenta = { id: "B", email: "beatriz@correo.test" } }
  const cuentasEsperadas = (ruta: string) => llamadas.filter((l) => l.ruta === ruta).map((l) => (l.body as { clienteEsperadoId?: string }).clienteEsperadoId)
  async function muestraABeatriz() {
    await esperar(() => paso() === "confirmar" && texto().includes("b***z@correo.test"), "cuenta nueva a la vista")
    await tic(150) // tiempo de sobra para cualquier reintento automático
    expect(texto()).toContain("La cuenta abierta en este navegador cambió")
    expect(texto()).not.toContain("l***o@correo.test")
    expect(texto()).not.toContain("Identidad confirmada")
    expect(document.querySelector("#vinculacion-password")).toBeNull()
  }

  test("entre la última comprobación y el POST: no vincula, muestra la nueva y exige otra confirmación", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [VINCULADO]
    const pasados: string[] = []
    await montar(<DetallePedidoInvitadoVista id="o1" alPasarACuenta={(id) => pasados.push(id)} />)
    await abrirDialogo()
    alLlegar[VINCULAR] = entraBeatriz // la comprobación previa todavía respondió A
    await tocar("Vincular pedido")
    await muestraABeatriz()
    expect(hechoCon).toEqual([])
    expect(pasados).toEqual([])
    expect(toasts).toEqual([])
    expect(cuentasEsperadas(VINCULAR)).toEqual(["A"])
    await tocar("Vincular pedido")
    await esperar(() => pasados.length === 1, "confirmado con la cuenta nueva")
    expect(cuentasEsperadas(VINCULAR)).toEqual(["A", "B"])
  })

  test("durante la reautenticación: borra la contraseña, no confirma ninguna identidad y no la reenvía", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [PEDIR_IDENTIDAD, VINCULADO]
    respuestas[REAUTENTICAR] = [{ status: 200, body: { ok: true } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => paso() === "identidad", "pide la contraseña")
    await escribirContrasena("secreta-de-a")
    alLlegar[REAUTENTICAR] = entraBeatriz
    await tocar("Continuar")
    await muestraABeatriz()
    expect(hechoCon).toEqual([])
    expect(cuentasEsperadas(REAUTENTICAR)).toEqual(["A"])
    expect(cuentaDe(VINCULAR)).toBe(1)
    expect(document.body.innerHTML + JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain("secreta-de-a")
  })

  test("identidad confirmada para A y después cambia la cuenta: la confirmación de A no vale ni se muestra para B", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [PEDIR_IDENTIDAD, PEDIR_IDENTIDAD, VINCULADO]
    respuestas[REAUTENTICAR] = [{ status: 200, body: { ok: true } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => paso() === "identidad", "pide la contraseña")
    await escribirContrasena("secreta-de-a")
    await tocar("Continuar")
    await esperar(() => texto().includes("Identidad confirmada"), "identidad de A")
    alLlegar[VINCULAR] = entraBeatriz
    await tocar("Vincular pedido")
    await muestraABeatriz()
    // B tiene que confirmar su propia identidad: el diálogo nombra a B.
    await tocar("Vincular pedido")
    await esperar(() => paso() === "identidad", "pide la contraseña de B")
    expect(texto()).toContain("b***z@correo.test")
    expect(hechoCon).toEqual([`${REAUTENTICAR} con A`])
  })

  test("varios toques con la cuenta cambiada: una sola solicitud y ningún reintento", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [VINCULADO]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    alLlegar[VINCULAR] = entraBeatriz
    const b = boton("Vincular pedido")!
    await act(async () => { b.click(); b.click(); b.click() })
    await muestraABeatriz()
    expect(cuentaDe(VINCULAR)).toBe(1)
    expect(hechoCon).toEqual([])
  })

  test("después del rechazo no hay sesión o no se puede consultar: iniciar sesión o reintentar, nunca la cuenta vieja", async () => {
    for (const caso of ["sin_sesion", "error"] as const) {
      abrirCuenta("A", "leandro@correo.test")
      servidor.cuenta = { id: "A", email: "leandro@correo.test" }
      respuestas = { [VINCULAR]: [VINCULADO] }
      await montar(<DetallePedidoInvitadoVista id="o1" />)
      await abrirDialogo()
      alLlegar[VINCULAR] = () => {
        entraBeatriz()
        respuestas["GET /api/auth/me"] = [caso === "error" ? { status: 500, body: {} } : { status: 401, body: {} }]
      }
      await tocar("Vincular pedido")
      if (caso === "sin_sesion") await esperar(() => paso() === "sin_sesion", "sin sesión")
      else {
        await esperar(() => !!boton("Reintentar"), "reintentar")
        expect(boton("Vincular pedido")).toBeUndefined()
      }
      expect(texto()).not.toContain("l***o@correo.test")
      expect(hechoCon).toEqual([])
      await act(async () => root!.unmount())
    }
  })

  test("vuelve de iniciar sesión con otra cuenta: el diálogo nombra a la nueva y sólo vincula con el toque", async () => {
    abrirCuenta("B", "beatriz@correo.test")
    respuestas[VINCULAR] = [VINCULADO]
    guardarPendiente("o1")
    usePestanaMisPedidos.setState({ solicitada: "invitado" })
    await montar(<SeccionMisPedidos conCuenta />)
    await esperar(() => boton("Vincular pedido")?.disabled === false, "diálogo reabierto")
    await tic(100)
    expect(texto()).toContain("b***z@correo.test")
    expect(cuentaDe(VINCULAR)).toBe(0)
    await tocar("Vincular pedido")
    await esperar(() => hechoCon.length === 1, "vinculado")
    expect(cuentasEsperadas(VINCULAR)).toEqual(["B"])
  })
})

describe("regreso de iniciar sesión", () => {
  test("G1-B completo: de «Crear contraseña» y el login con ella vuelve al diálogo, sin reautenticar ni vincular", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 401, body: { code: "REAUTENTICACION_REQUERIDA" } }]
    respuestas[REAUTENTICAR] = [{ status: 409, body: { code: "SIN_CONTRASENA" } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => paso() === "identidad", "pide la contraseña")
    await escribirContrasena("x")
    await tocar("Continuar")
    await esperar(() => paso() === "sin_contrasena", "G1-B")
    // Sale de la página con «Crear contraseña», restablece, inicia sesión y vuelve a la pestaña Invitado.
    await act(async () => root!.unmount())
    llamadas = []
    respuestas[VINCULAR] = [{ status: 200, body: { estado: "vinculado", pedidoId: "o1" } }]
    usePestanaMisPedidos.setState({ solicitada: "invitado" })
    await montar(<SeccionMisPedidos conCuenta />)
    await esperar(() => boton("Vincular pedido")?.disabled === false, "diálogo reabierto")
    await tic(100)
    expect(llamadas.filter((l) => l.ruta.startsWith("POST"))).toEqual([])
    await tocar("Vincular pedido")
    await esperar(() => hechoCon.length === 1, "vinculado con el toque")
  })

  test("reabre el pedido con el diálogo, una sola vez y sin vincular", async () => {
    abrirCuenta("A", "leandro@correo.test")
    guardarPendiente("o1")
    usePestanaMisPedidos.setState({ solicitada: "invitado" })
    await montar(<SeccionMisPedidos conCuenta />)
    await esperar(() => paso() === "confirmar" && boton("Vincular pedido")?.disabled === false, "diálogo reabierto")
    await tic(100)
    expect(cuentaDe(VINCULAR)).toBe(0)
    expect(pendiente()).toBeNull()
    await tocar("Cancelar")
    await tocar("Volver")
    await esperar(() => !!document.querySelector("button[aria-label*='pedido O1']"), "lista")
    await act(async () => document.querySelector<HTMLButtonElement>("button[aria-label*='pedido O1']")!.click())
    await esperar(() => !!boton("Vincular a mi cuenta"), "detalle")
    expect(paso()).toBeNull()
  })

  test("la página valida la sesión al montar: tras entrar por /login y recargar, la cuenta sigue abierta", async () => {
    const { readFileSync } = await import("node:fs")
    const { resolve } = await import("node:path")
    const pagina = readFileSync(resolve(import.meta.dir, "../../app/cliente/mis-pedidos/page.tsx"), "utf8")
    expect(pagina).toMatch(/const hydrated = useHydrated\(\)\s+useAuth\(\)/)
  })

  test("vencido, ajeno al formato o sin cuenta abierta: no reabre nada", async () => {
    abrirCuenta("A", "leandro@correo.test")
    for (const preparar of [() => guardarPendiente("o1", Date.now() - 1), () => guardarPendiente("../x"), () => sessionStorage.setItem(CLAVE_VINCULACION_PENDIENTE, "{")]) {
      preparar()
      usePestanaMisPedidos.setState({ solicitada: "invitado" })
      await montar(<SeccionMisPedidos conCuenta />)
      await esperar(() => texto().includes("Pedidos como invitado"), "pestaña invitado")
      await tic(40)
      expect(paso()).toBeNull()
      await act(async () => root!.unmount())
    }
    useAuthStore.setState({ user: null })
    servidor.cuenta = null
    guardarPendiente("o1")
    await montar(<SeccionMisPedidos conCuenta={false} />)
    await esperar(() => !!document.querySelector("button[aria-label*='pedido O1']"), "lista sin cuenta")
    expect(paso()).toBeNull()
    expect(pendiente()).not.toBeNull()
  })
})

describe("después de vincular", () => {
  test("con otros pedidos invitados: cachés, señal, pestaña Cuenta con el pedido y el resto sigue como invitado", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 200, body: { estado: "vinculado", pedidoId: "o1" } }]
    guardarPendiente("o1")
    usePestanaMisPedidos.setState({ solicitada: "invitado" })
    const qc = await montar(<SeccionMisPedidos conCuenta />)
    await esperar(() => boton("Vincular pedido")?.disabled === false, "diálogo")
    qc.setQueryData(claveChatInvitado(0, "o1"), { privado: true })
    qc.setQueryData(claveChatInvitado(0, "o2"), { privado: true })
    qc.setQueryData(claveInvitado(0, "listado", "inicio"), { ambito: AMBITO, activos: [pedido("o1"), pedido("o2")], recientes: [], siguienteActivos: null, siguienteRecientes: null })
    qc.setQueryData(["cliente-pedidos", "historial", "A"], { pedidos: [{ id: "viejo" }], truncado: false })
    // Hasta conocer el resumen invitado la sección muestra la cuenta: sólo cuentan los montajes de acá en adelante.
    montajesCuenta.length = 0
    await tocar("Vincular pedido")
    await esperar(() => !!document.querySelector("[data-panel-cuenta]"), "panel de la cuenta")
    expect(montajesCuenta).toEqual(["o1"])
    expect(new URLSearchParams(location.search).get("focusPedido")).toBe("1")
    expect(document.querySelector("#pestana-pedidos-cuenta")?.getAttribute("aria-selected")).toBe("true")
    expect(toasts).toEqual(["Pedido vinculado a tu cuenta"])
    expect(localStorage.getItem(SENAL_PEDIDOS_INVITADO)).not.toBeNull()
    expect(qc.getQueryData(claveChatInvitado(0, "o1"))).toBeUndefined()
    expect(qc.getQueryData<unknown>(claveChatInvitado(0, "o2"))).toEqual({ privado: true })
    expect(qc.getQueryData<unknown>(claveInvitado(0, "detalle", "o1"))).toEqual({ noDisponible: true, id: "o1" })
    expect(qc.getQueryData<{ activos: Array<{ id: string }> }>(claveInvitado(0, "listado", "inicio"))!.activos.map((x) => x.id)).toEqual(["o2"])
    // La lista vieja de la cuenta no queda como si estuviera al día.
    expect(qc.getQueryData(["cliente-pedidos", "historial", "A"])).toBeUndefined()

    await act(async () => document.querySelector<HTMLButtonElement>("#pestana-pedidos-invitado")!.click())
    await esperar(() => !!document.querySelector("button[aria-label*='pedido O2']"), "el otro pedido sigue")
    expect(document.querySelector("button[aria-label*='pedido O1']")).toBeNull()
  })

  test("era el único pedido invitado: se monta una sola vez el panel de la cuenta, con el pedido", async () => {
    servidor.invitados = ["o1"]
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 200, body: { estado: "vinculado", pedidoId: "o1" } }]
    guardarPendiente("o1")
    usePestanaMisPedidos.setState({ solicitada: "invitado" })
    await montar(<SeccionMisPedidos conCuenta />)
    await esperar(() => boton("Vincular pedido")?.disabled === false, "diálogo")
    // Hasta conocer el resumen invitado la sección muestra la cuenta: sólo cuentan los montajes de acá en adelante.
    montajesCuenta.length = 0
    await tocar("Vincular pedido")
    await esperar(() => !!document.querySelector("[data-panel-cuenta]"), "panel de la cuenta")
    await tic(80)
    expect(montajesCuenta).toEqual(["o1"])
    expect(document.querySelector("[role=tablist]")).toBeNull()
  })

  test("desde el panel de la burbuja: lo cierra y abre el pedido en la sección", async () => {
    window.history.replaceState(null, "", "/n/demo")
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 200, body: { estado: "vinculado", pedidoId: "o1" } }]
    await montar(<BurbujaMisPedidos />)
    await esperar(() => document.querySelector("button[aria-label^='Mis pedidos: 2']") !== null, "burbuja")
    await act(async () => document.querySelector<HTMLButtonElement>("button[aria-label^='Mis pedidos']")!.click())
    await esperar(() => !!document.querySelector("button[aria-label*='pedido O1']"), "lista")
    await act(async () => document.querySelector<HTMLButtonElement>("button[aria-label*='pedido O1']")!.click())
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => enlaces.length > 0, "navega a la sección")
    expect(enlaces).toEqual(["/cliente/mis-pedidos?pestana=cuenta&pedidoId=o1&focusPedido=1"])
  })
})

describe("simultaneidad y errores", () => {
  test("varios toques seguidos envían una sola solicitud y el diálogo no se cierra mientras tanto", async () => {
    abrirCuenta("A", "leandro@correo.test")
    let soltar = () => {}
    respuestas[VINCULAR] = [{ status: 200, body: { estado: "vinculado", pedidoId: "o1" }, espera: new Promise<void>((r) => { soltar = r }) }]
    const pasados: string[] = []
    await montar(<DetallePedidoInvitadoVista id="o1" alPasarACuenta={(id) => pasados.push(id)} />)
    await abrirDialogo()
    const b = boton("Vincular pedido")!
    await act(async () => { b.click(); b.click(); b.click() })
    await esperar(() => cuentaDe(VINCULAR) === 1, "una solicitud")
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(paso()).toBe("confirmar")
    await act(async () => { soltar() })
    await esperar(() => pasados.length === 1, "vinculado")
    await tic(50)
    expect(cuentaDe(VINCULAR)).toBe(1)
    expect(pasados).toEqual(["o1"])
    expect(texto()).toContain("El pedido ya está en tu cuenta")
  })

  test("sin respuesta, 500 o 200 inesperado: no afirma nada y permite reintentar", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 0, red: true }, { status: 500, body: {} }, { status: 200, body: { estado: "otro" } }, { status: 200, body: { estado: "vinculado", pedidoId: "o1" } }]
    // La respuesta inesperada no saca el pedido del servidor de prueba.
    const pasados: string[] = []
    await montar(<DetallePedidoInvitadoVista id="o1" alPasarACuenta={(id) => pasados.push(id)} />)
    await abrirDialogo()
    for (let i = 1; i <= 3; i += 1) {
      await tocar("Vincular pedido")
      await esperar(() => cuentaDe(VINCULAR) === i && boton("Vincular pedido")?.disabled === false, `intento ${i}`)
      expect(texto()).toContain("si ya se había hecho, no se repite")
      expect(pasados).toEqual([])
    }
    await tocar("Vincular pedido")
    await esperar(() => pasados.length === 1, "reintento con éxito")
  })

  test("404 uniforme (otra cuenta, vencido o revocado): el pedido deja de verse", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await abrirDialogo()
    await tocar("Vincular pedido")
    await esperar(() => texto().includes("Este pedido ya no está disponible"), "no disponible")
    expect(toasts).toEqual(["Este pedido ya no está disponible"])
    expect(paso()).toBeNull()
  })

  test("la cuenta cambió en otra pestaña: no vincula, muestra la nueva y pide confirmar otra vez", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas[VINCULAR] = [{ status: 200, body: { estado: "vinculado", pedidoId: "o1" } }]
    const pasados: string[] = []
    await montar(<DetallePedidoInvitadoVista id="o1" alPasarACuenta={(id) => pasados.push(id)} />)
    await abrirDialogo()
    servidor.cuenta = { id: "B", email: "beatriz@correo.test" }
    await tocar("Vincular pedido")
    await esperar(() => texto().includes("La cuenta abierta en este navegador cambió"), "aviso de cambio")
    expect(cuentaDe(VINCULAR)).toBe(0)
    expect(texto()).toContain("b***z@correo.test")
    expect(texto()).not.toContain("l***o@correo.test")
    await esperar(() => useAuthStore.getState().user?.id === "B", "la pestaña se sincroniza")
    await tocar("Vincular pedido")
    await esperar(() => pasados.length === 1, "confirmado con la cuenta nueva")
    expect(cuentaDe(VINCULAR)).toBe(1)
  })

  test("no se puede comprobar la cuenta: no deja vincular y ofrece reintentar", async () => {
    abrirCuenta("A", "leandro@correo.test")
    respuestas["GET /api/auth/me"] = [{ status: 500, body: {} }, { status: 200, body: { ok: true, user: { id: "A", type: "cliente", nombre: "Q", email: "leandro@correo.test" } } }]
    await montar(<DetallePedidoInvitadoVista id="o1" />)
    await esperar(() => !!boton("Vincular a mi cuenta"), "botón")
    await tocar("Vincular a mi cuenta")
    await esperar(() => texto().includes("No pudimos comprobar tu cuenta"), "error")
    expect(boton("Vincular pedido")).toBeUndefined()
    await tocar("Reintentar")
    await esperar(() => boton("Vincular pedido")?.disabled === false, "cuenta comprobada")
    expect(cuentaDe(VINCULAR)).toBe(0)
  })
})

describe("chat de la cuenta", () => {
  const mensaje = { id: "m1", pedidoId: "o1", remitente: "cliente", texto: "Hola", leido: true, fecha: "2026-12-09T00:00:00.000Z", adjunto: null }
  test("marca «Enviado como invitado» sólo cuando se pide", async () => {
    await montar(<>
      <MessageBubble message={{ ...mensaje, autorInvitado: true }} isMine showSender={false} userType="cliente" adjuntoHref={null} enviadoComoInvitado />
      <MessageBubble message={{ ...mensaje, autorInvitado: true }} isMine showSender={false} userType="cliente" adjuntoHref={null} />
    </>)
    expect(texto().match(/Enviado como invitado/g)).toHaveLength(1)
  })

  test("sólo la vista de la cuenta cliente lo pide; el negocio y el chat invitado, no", async () => {
    const { readFileSync } = await import("node:fs")
    const { resolve } = await import("node:path")
    const raiz = resolve(import.meta.dir, "../..")
    expect(readFileSync(resolve(raiz, "components/chat/chat-view.tsx"), "utf8")).toContain('enviadoComoInvitado={user?.type === "cliente" && msg.autorInvitado === true}')
    expect(readFileSync(resolve(raiz, "components/pedidos-invitado/chat-invitado.tsx"), "utf8")).not.toContain("enviadoComoInvitado")
  })
})
