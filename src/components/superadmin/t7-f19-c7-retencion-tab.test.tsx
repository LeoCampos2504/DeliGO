/// <reference types="bun-types" />
// T7-F19-C7 etapa 3: comportamiento real en el DOM (happy-dom) del panel de conservación de datos de invitados.
//   U1 cada modo ofrece sólo lo suyo · U2 activar exige leer, motivo y escribir ACTIVO · U3 plazos · U4 simular y contar
//   U5 lo que se muestra · U6 errores: conflicto, servidor caído y sin respuesta · U7 nada de recuperación
import { afterEach, beforeEach, expect, mock, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register({ url: "https://deligo.test/superadmin" })
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true })
const toasts: string[] = []
const avisar = (m: string, o?: { description?: string }) => { toasts.push([m, o?.description].filter(Boolean).join(" | ")) }
mock.module("sonner", () => ({ toast: Object.assign(avisar, { success: avisar, error: avisar, info: avisar, warning: avisar }) }))

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { RetencionInvitadosTab } = await import("./retencion-invitados-tab")
type Estado = import("@/lib/retencion-invitados/panel").EstadoRetencion

const RUTA = "/api/superadmin/retencion-invitados"
const PLAZOS = { diasAcceso: 30, diasDatos: 90, diasVinculos: 120, diasAuditoria: 0, enmascararNegocio: false }
const VACIOS = { diasAcceso: null, diasDatos: null, diasVinculos: null, diasAuditoria: null, enmascararNegocio: null }
const SIMULACION = { en: "2027-01-01T12:00:00.000Z", vence: "2027-01-02T12:00:00.000Z", situacion: { fase_a: { lista: 3, pedido_abierto: 2 }, fase_b: { lista: 1, denunciado: 4 } }, alcance: { fase_a: 3, fase_b: 2, fase_c: 1 } }
const fetchOriginal = globalThis.fetch
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement
let estado: Estado
let llamadas: Array<{ ruta: string; body: unknown }>
let respuestas: Record<string, { status: number; body?: unknown; espera?: Promise<unknown> }>

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  toasts.length = 0
  llamadas = []
  respuestas = {}
  estado = {
    modo: "APAGADO", version: 7, plazos: VACIOS, actualizadoEn: null, impedimentos: ["plazos_incompletos", "sin_simulacion", "registro_sin_iniciar"], simulacion: null, abiertos: { total: 0, pedidos: [] },
    incidencias: { retencionesTardias: 0, denunciasTardias: 0, fasesSinResultado: 0 },
    registro: { entorno: null, iniciadoEn: null, bloqueo: null, sinExportar: 0, ultimaCopiaEn: null, ultimoLatidoHaceMs: null, estado: "sin_configurar", alertas: [] }, historial: [],
  }
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const ruta = `${init?.method ?? "GET"} ${String(input)}`
    llamadas.push({ ruta, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const r = respuestas[ruta]
    if (r?.espera) await r.espera
    if (r) return new Response(JSON.stringify(r.body ?? {}), { status: r.status })
    return new Response(JSON.stringify(ruta === `GET ${RUTA}` ? estado : { ok: true }), { status: 200 })
  }) as typeof fetch
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
  globalThis.fetch = fetchOriginal
})

const tic = (ms = 15) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
async function esperar(condicion: () => boolean, que: string) {
  const fin = Date.now() + 4000
  while (!condicion()) { if (Date.now() > fin) throw new Error(`no llegó: ${que}\n${texto()}`); await tic() }
}
async function montar(cambios: Partial<Estado> = {}) {
  estado = { ...estado, ...cambios }
  root = createRoot(host)
  await act(async () => root!.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RetencionInvitadosTab /></QueryClientProvider>))
  await tic()
}
const texto = (sel?: string) => (sel ? document.querySelector(sel) : document.body)?.textContent ?? ""
const seccion = (id: string) => texto(`[data-seccion="${id}"]`)
const dialogo = () => document.querySelector('[role="dialog"]')
const boton = (nombre: string, dentro: ParentNode = document) => [...dentro.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === nombre)
async function tocar(nombre: string, dentro: ParentNode = document) {
  const b = boton(nombre, dentro)
  if (!b) throw new Error(`sin botón «${nombre}»\n${texto()}`)
  await act(async () => { b.click() })
  await tic()
}
async function escribir(sel: string, valor: string) {
  const campo = document.querySelector<HTMLInputElement>(sel)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(campo), "value")!.set!.call(campo, valor)
    campo.dispatchEvent(new Event(campo.tagName === "SELECT" ? "change" : "input", { bubbles: true }))
  })
}
const cambios = () => llamadas.filter((l) => l.ruta.startsWith("PATCH")).map((l) => l.body)
const activables = () => ["Pasar a simulación", "Activar", "Apagar", "Simular ahora"].filter((n) => boton(n) && !boton(n)!.disabled)

test("U1 · recién instalado: apagado, sin plazos y con lo que falta; cada modo ofrece sólo lo suyo", async () => {
  await montar()
  expect(document.querySelector("[data-modo]")?.getAttribute("data-modo")).toBe("APAGADO")
  expect([...document.querySelectorAll<HTMLInputElement>('input[id^="plazo-"]')].map((i) => i.value)).toEqual(["", "", "", ""])
  expect(document.querySelector<HTMLSelectElement>("#plazo-mensajes")!.value).toBe("")
  for (const t of ["Faltan plazos", "Falta una simulación", "no está iniciado"]) expect(seccion("modo")).toContain(t)
  expect([activables(), boton("Activar")]).toEqual([["Pasar a simulación"], undefined])
  await act(async () => root!.unmount())
  await montar({ modo: "SIMULACION", impedimentos: ["production"] })
  expect([activables(), boton("Activar")!.disabled]).toEqual([["Apagar", "Simular ahora"], true])
  expect(seccion("modo")).toContain("Estás en Production")
  await act(async () => root!.unmount())
  await montar({ modo: "SIMULACION", plazos: PLAZOS, impedimentos: [], simulacion: SIMULACION })
  expect(activables()).toEqual(["Activar", "Apagar", "Simular ahora"])
  await act(async () => root!.unmount())
  await montar({ modo: "ACTIVO", plazos: PLAZOS, impedimentos: ["simulacion_vencida", "registro_bloqueado"] })
  expect(activables()).toEqual(["Apagar"])
  expect(seccion("modo")).toContain("no avanza: El registro externo tiene un bloqueo")
  expect(seccion("modo")).not.toContain("24 horas") // encendida, una simulación vieja ya no importa
  expect([...document.querySelectorAll<HTMLInputElement>('[id^="plazo-"]:is(input,select)')].every((i) => i.disabled)).toBe(true)
  expect(boton("Guardar configuración")).toBeUndefined()
})

test("U2 · activar: avisa que es irreversible y exige motivo y escribir ACTIVO; cancelar no manda nada; apagar es directo", async () => {
  await montar({ modo: "SIMULACION", plazos: PLAZOS, impedimentos: [], simulacion: SIMULACION })
  await tocar("Activar")
  for (const t of ["irreversible", "tampoco desde un respaldo", "3 sin acceso, 2 sin datos y 1 sin vínculos"]) expect(dialogo()!.textContent).toContain(t)
  const confirmar = () => boton("Activar", dialogo()!)!
  expect(confirmar().disabled).toBe(true)
  await escribir("#modo-motivo", "probado en local")
  for (const mal of ["", "activo", "ACTIV"]) { await escribir("#modo-confirmar", mal); expect(confirmar().disabled).toBe(true) }
  await tocar("Cancelar", dialogo()!)
  expect([dialogo(), cambios()]).toEqual([null, []])
  await tocar("Activar")
  expect([document.querySelector<HTMLInputElement>("#modo-confirmar")!.value, document.querySelector<HTMLTextAreaElement>("#modo-motivo")!.value]).toEqual(["", ""]) // no recuerda lo escrito
  await escribir("#modo-confirmar", "ACTIVO")
  expect(confirmar().disabled).toBe(true)
  await escribir("#modo-motivo", "  probado en local  ")
  let soltar = () => {}
  respuestas[`PATCH ${RUTA}`] = { status: 200, body: { ok: true }, espera: new Promise<void>((r) => { soltar = r }) }
  await act(async () => { confirmar().click(); confirmar().click() })
  await tic()
  expect([cambios().length, confirmar().disabled]).toEqual([1, true]) // doble toque: una solicitud
  soltar()
  await esperar(() => !dialogo(), "cierre")
  expect(cambios()).toEqual([{ accion: "modo", desde: "SIMULACION", hasta: "ACTIVO", version: 7, motivo: "probado en local", confirmacion: "ACTIVO" }])
  await act(async () => root!.unmount())
  delete respuestas[`PATCH ${RUTA}`]
  await montar({ modo: "ACTIVO", plazos: PLAZOS, impedimentos: [] })
  await tocar("Apagar")
  expect(dialogo()!.textContent).toContain("Lo que ya se retiró no vuelve")
  await tocar("Apagar", dialogo()!)
  expect(cambios().at(-1)).toEqual({ accion: "modo", desde: "ACTIVO", hasta: "APAGADO", version: 7, motivo: "", confirmacion: "APAGADO" })
})

test("U3 · plazos: pide motivo, rechaza lo que no es un entero válido, manda la versión vista y vacío es «sin definir»", async () => {
  await montar()
  const guardar = () => boton("Guardar configuración")!
  expect([guardar().disabled, document.querySelector("#plazo-motivo")]).toEqual([true, null])
  await escribir("#plazo-diasAcceso", "29")
  await escribir("#plazo-motivo", "primera prueba")
  expect([guardar().disabled, seccion("plazos").includes("entre 30 y 3650")]).toEqual([true, true])
  for (const mal of ["30.5", "-1", "abc", "3651", "1e3"]) { await escribir("#plazo-diasAcceso", mal); expect([mal, guardar().disabled]).toEqual([mal, true]) }
  await escribir("#plazo-diasAcceso", "45")
  await escribir("#plazo-mensajes", "ocultar")
  await escribir("#plazo-motivo", "corto")
  expect(guardar().disabled).toBe(true)
  await escribir("#plazo-motivo", "primera prueba")
  estado = { ...estado, version: 8, plazos: { ...VACIOS, diasAcceso: 45, enmascararNegocio: true } }
  await tocar("Guardar configuración")
  expect(cambios()).toEqual([{ accion: "plazos", version: 7, motivo: "primera prueba", plazos: { ...VACIOS, diasAcceso: 45, enmascararNegocio: true } }])
  await esperar(() => !document.querySelector("#plazo-motivo"), "formulario con lo guardado")
  expect([document.querySelector<HTMLInputElement>("#plazo-diasAcceso")!.value, document.querySelector<HTMLSelectElement>("#plazo-mensajes")!.value, guardar().disabled]).toEqual(["45", "ocultar", true])
})

test("U4 · simular y contar: dicen si la simulación sirve, y contar no se confunde con simular", async () => {
  await montar({ modo: "SIMULACION", plazos: PLAZOS, simulacion: SIMULACION, impedimentos: [] })
  expect(texto('[data-seccion="simulacion"] [data-fase="fase_a"]')).toContain("Listos3Pedido abierto2")
  expect(texto('[data-seccion="simulacion"] [data-alcance]')).toMatch(/3 pedidos perderían el acceso, 2 los datos\s*y 1 los vínculos/)
  expect(texto('[data-seccion="simulacion"] [data-fase="fase_c"]')).toContain("Ningún pedido")
  respuestas[`POST ${RUTA}/simulacion`] = { status: 200, body: { situacion: {}, invalida: "configuracion_cambiada" } }
  await tocar("Simular ahora")
  expect(toasts.at(-1)).toContain("No sirve para activar: alguien cambió la configuración")
  respuestas[`POST ${RUTA}/simulacion`] = { status: 200, body: { situacion: {}, invalida: null } }
  await tocar("Simular ahora")
  expect(toasts.at(-1)).toContain("Sirve para activar durante 24 horas")
  respuestas[`GET ${RUTA}/conteo`] = { status: 200, body: { situacion: { fase_b: { retenido: 9 } }, alcance: { fase_a: 0, fase_b: 0, fase_c: 0 } } }
  await tocar("Contar ahora")
  expect([seccion("conteo").includes("Con retención o en gracia9"), seccion("simulacion").includes("9")]).toEqual([true, false])
})

test("U5 · abiertos, incidencias, registro e historial, en palabras", async () => {
  await montar({
    abiertos: { total: 25, pedidos: [{ id: "cabcdef123456", negocio: "Pizzería QA", estado: "en_camino", creadoEn: "2026-12-01T10:00:00.000Z" }] },
    incidencias: { retencionesTardias: 1, denunciasTardias: 2, fasesSinResultado: 1 },
    registro: { entorno: "testing", iniciadoEn: "2026-12-01T10:00:00.000Z", bloqueo: "alteracion", sinExportar: 3, ultimaCopiaEn: null, ultimoLatidoHaceMs: 20 * 60_000, estado: "consultado", alertas: ["LATIDO_ATRASADO", "COPIA_ATRASADA"] },
    historial: [
      { id: "1", en: "2026-12-01T10:00:00.000Z", por: "sistema", tipo: "corrida", motivo: null, corrida: { ejecutadas: { fase_a: 2, fase_b: 1 }, omitidas: { ocupado: 1 }, fallidas: 1, detenida: "registro_no_disponible" } },
      { id: "2", en: "2026-12-01T10:00:00.000Z", por: "superadmin", tipo: "modo", motivo: "prueba del panel", desde: "APAGADO", modo: "SIMULACION" },
      { id: "3", en: "2026-12-01T10:00:00.000Z", por: "superadmin", tipo: "plazos", motivo: "prueba del panel", plazos: PLAZOS },
      { id: "4", en: "2026-12-01T10:00:00.000Z", por: "sistema", tipo: "simulacion", motivo: null, invalida: "plazos_incompletos" },
    ],
  })
  expect(seccion("abiertos")).toMatch(/\(25\).*Pizzería QA · #123456en camino.*Se muestran los 1 más viejos/)
  for (const t of ["1 retención llegó", "2 denuncias llegaron", "1 fase anunciada todavía no tiene"]) expect(seccion("incidencias")).toContain(t)
  for (const t of ["Alteración confirmada", "hace 20 min", "Latido atrasado", "Falta la copia diaria", "herramienta del operador"]) expect(seccion("registro")).toContain(t)
  for (const t of ["3 fases (A 2, B 1, C 0). Salteados: Ocupado por otra operación: 1. Fallidas: 1. Se detuvo: el registro externo no respondió.", "Modo: Apagado → Simulación", "A 30, B 90, C 120, espera 0 días. Mensajes del negocio: se conservan", "No sirve para activar: faltan plazos"]) expect(seccion("historial")).toContain(t)
})

test("U6 · si no se guarda, lo dice y vuelve a leer; si no carga, ofrece reintentar y no muestra botones para cambiar nada", async () => {
  await montar({ modo: "SIMULACION", plazos: PLAZOS, impedimentos: [], simulacion: SIMULACION })
  respuestas[`PATCH ${RUTA}`] = { status: 409, body: { error: "La configuración cambió mientras la mirabas.", code: "RETENCION_CAMBIADA" } }
  estado = { ...estado, modo: "APAGADO", version: 9 }
  await tocar("Activar")
  await escribir("#modo-motivo", "probado en local")
  await escribir("#modo-confirmar", "ACTIVO")
  await tocar("Activar", dialogo()!)
  await esperar(() => document.querySelector("[data-modo]")?.getAttribute("data-modo") === "APAGADO", "estado real")
  expect([dialogo(), toasts.at(-1)]).toEqual([null, "No se cambió el modo | La configuración cambió mientras la mirabas."])
  await act(async () => root!.unmount())
  respuestas[`GET ${RUTA}`] = { status: 500, body: { error: "No se pudo confirmar la operación." } }
  await montar()
  expect([activables(), texto().includes("No se pudo cargar")]).toEqual([[], true])
  delete respuestas[`GET ${RUTA}`]
  await tocar("Reintentar")
  await esperar(() => !!boton("Pasar a simulación"), "recuperado")
  // Con datos ya en pantalla, un error al actualizar avisa que pueden estar viejos.
  respuestas[`GET ${RUTA}`] = { status: 500 }
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Actualizar"]')!.click() })
  await esperar(() => texto().includes("Esto puede estar viejo"), "aviso")
})

test("U7 · con el registro bloqueado o en recuperación no aparece ninguna acción para resolverlo, y nunca se pide algo que no sea de estas rutas", async () => {
  for (const bloqueo of ["recuperacion", "conflicto", "alteracion"] as const) {
    await montar({ modo: "SIMULACION", plazos: PLAZOS, impedimentos: ["registro_bloqueado"], registro: { ...estado.registro, iniciadoEn: "2026-12-01T10:00:00.000Z", bloqueo, estado: "consultado" } })
    expect([...document.querySelectorAll("button")].map((b) => b.textContent?.trim() || b.getAttribute("aria-label")).sort()).toEqual(["Activar", "Actualizar", "Apagar", "Contar ahora", "Guardar configuración", "Simular ahora"])
    expect(boton("Activar")!.disabled).toBe(true)
    await act(async () => root!.unmount())
  }
  expect([...new Set(llamadas.map((l) => l.ruta))]).toEqual([`GET ${RUTA}`])
})
