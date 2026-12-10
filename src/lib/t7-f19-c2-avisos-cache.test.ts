/// <reference types="bun-types" />

// T7-F19-C2: reglas de avisos (reserva durable bajo lock, como máximo un intento por clave) y reglas
// de identidad de la caché invitada (generación + ámbito).
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { QueryClient } from "@tanstack/react-query"
import {
  decidirAvisos, leerRegistroAvisos, MAXIMO_RESERVAS, reservarAvisos, type AlmacenAvisos, type ContextoAvisos,
  type EjecutorLock, type ResumenParaAvisos,
} from "@/lib/avisos-invitado"
import {
  aplicarIdentidad, claveInvitado, consultarDetalleInvitado, consultarPaginaSeccionInvitado, consultarPrimeraPaginaInvitado,
  consultarResumenInvitado, ErrorConsultaInvitado, marcaRevisionInvitado, RespuestaDescartadaInvitado, resolverAmbito,
  useIdentidadInvitado, type EntradaRevisionInvitado,
} from "@/lib/pedidos-invitado-cliente"

const ambito = "AbCdEfGhIjKlMnOp"
const otroAmbito = "ZzZzZzZzZzZzZzZz"
const k = (n: number) => `clave${String(n).padStart(17, "0")}`
const resumen = (novedades: string[], extra: Partial<ResumenParaAvisos> = {}): ResumenParaAvisos =>
  ({ ambito, novedades, novedadesCompletas: true, ...extra })
const ctx = (extra: Partial<ContextoAvisos> = {}): ContextoAvisos =>
  ({ sembrar: false, visible: true, bloqueado: false, solicitadoEn: 1_000, ahora: 1_000, ...extra })

function almacen(inicial: string | null = null) {
  let valor = inicial
  const escrituras: string[] = []
  const a: AlmacenAvisos & { valor: () => string | null; escrituras: string[] } = {
    leer: () => valor,
    escribir: (v) => { escrituras.push(v); valor = v },
    valor: () => valor,
    escrituras,
  }
  return a
}

// Lock exclusivo real (cola de promesas), para simular pestañas concurrentes.
function lockCompartido(): EjecutorLock {
  let cola: Promise<unknown> = Promise.resolve()
  return <T,>(accion: () => Promise<T> | T) => {
    const turno = cola.then(() => accion())
    cola = turno.catch(() => undefined)
    return turno as Promise<T>
  }
}

const sembrado = (claves: string[], en = 500, horizonte = 0) => JSON.stringify({ v: 2, ambito, horizonte, reservas: claves.map((c) => [c, en]) })

describe("avisos: decisiones", () => {
  test("conjunto incompleto: no siembra, no depura y no avisa", () => {
    const actual = leerRegistroAvisos(sembrado([k(1)]))
    expect(decidirAvisos(actual, resumen([k(2)], { novedadesCompletas: false }), ctx())).toEqual({ registro: null, anunciar: [], pendientes: [], sembrado: false })
    expect(decidirAvisos(null, resumen([k(2)], { novedadesCompletas: false }), ctx({ sembrar: true })).sembrado).toBe(false)
  })

  test("primer resumen de la carga, registro ausente u otro ámbito: siembra en silencio", () => {
    const casos = [
      [null, [k(1), k(2)]],
      // La siembra de otra carga conserva las marcas existentes (k9) y agrega las vigentes.
      [leerRegistroAvisos(sembrado([k(9)])), [k(9), k(1), k(2)]],
      [leerRegistroAvisos(JSON.stringify({ v: 2, ambito: otroAmbito, horizonte: 0, reservas: [[k(9), 1]] })), [k(1), k(2)]],
    ] as const
    for (const [actual, claves] of casos) {
      const d = decidirAvisos(actual, resumen([k(1), k(2)]), ctx({ sembrar: actual !== null && actual.ambito === ambito, ahora: 7_000 }))
      expect(d.anunciar).toEqual([])
      expect(d.sembrado).toBe(true)
      expect(d.registro?.reservas.map(([c]) => c)).toEqual([...claves])
      // Registro nuevo (ausente u otro ámbito): el horizonte arranca en su creación.
      expect(d.registro?.horizonte).toBe(actual?.ambito === ambito ? 0 : 7_000)
    }
  })

  test("clave nueva con pestaña visible: se reserva y se anuncia una vez", () => {
    const actual = leerRegistroAvisos(sembrado([k(1)]))
    const d = decidirAvisos(actual, resumen([k(1), k(2)]), ctx({ ahora: 2_000 }))
    expect(d.anunciar).toEqual([k(2)])
    expect(d.registro?.reservas).toEqual([[k(1), 500], [k(2), 2_000]])
    expect(d.registro?.horizonte).toBe(0)
    expect(decidirAvisos(d.registro, resumen([k(1), k(2)]), ctx()).anunciar).toEqual([])
  })

  test("oculta o con capa bloqueante: queda pendiente sin reservar y se anuncia al liberarse", () => {
    const actual = leerRegistroAvisos(sembrado([k(1)]))
    for (const c of [ctx({ visible: false }), ctx({ bloqueado: true })]) {
      const d = decidirAvisos(actual, resumen([k(1), k(2)]), c)
      expect(d.anunciar).toEqual([])
      expect(d.pendientes).toEqual([k(2)])
      expect(d.registro).toBeNull()
    }
    expect(decidirAvisos(actual, resumen([k(1), k(2)]), ctx()).anunciar).toEqual([k(2)])
  })

  test("una clave ausente no se depura: queda como marca mientras haya lugar", () => {
    const actual = leerRegistroAvisos(JSON.stringify({ v: 2, ambito, horizonte: 0, reservas: [[k(1), 500], [k(2), 3_000]] }))
    for (const solicitadoEn of [2_000, 4_000]) {
      expect(decidirAvisos(actual, resumen([k(1)]), ctx({ solicitadoEn })).registro).toBeNull()
      expect(decidirAvisos(actual, resumen([k(1)]), ctx({ sembrar: true, solicitadoEn })).registro).toBeNull()
    }
  })

  test("sin lugar: descarta sólo marcas retiradas, sube el horizonte y bloquea respuestas anteriores", () => {
    // MAXIMO marcas: r0..r(MAX-2) retiradas a 500 y k1 vigente.
    const retiradas = Array.from({ length: MAXIMO_RESERVAS - 1 }, (_, i) => `retirada${String(i).padStart(14, "0")}`)
    const lleno = leerRegistroAvisos(JSON.stringify({ v: 2, ambito, horizonte: 0, reservas: [...retiradas.map((c) => [c, 500]), [k(1), 600]] }))
    const d = decidirAvisos(lleno, resumen([k(1), k(2)]), ctx({ solicitadoEn: 1_000, ahora: 9_000 }))
    expect(d.anunciar).toEqual([k(2)])
    expect(d.registro?.reservas).toHaveLength(MAXIMO_RESERVAS)
    expect(d.registro?.reservas.some(([c]) => c === retiradas[0])).toBe(false)
    expect(d.registro?.horizonte).toBe(9_000)
    // Una respuesta solicitada antes del descarte, que podría contener la marca descartada, no anuncia.
    const vieja = decidirAvisos(d.registro, resumen([retiradas[0], k(1), k(2)]), ctx({ solicitadoEn: 8_000, ahora: 9_500 }))
    expect(vieja.anunciar).toEqual([])
    expect(vieja.pendientes).toEqual([retiradas[0]])
    // Una marca reservada después del inicio de la solicitud no se considera retirada.
    const recientes = leerRegistroAvisos(JSON.stringify({ v: 2, ambito, horizonte: 0, reservas: [...retiradas.map((c) => [c, 5_000]), [k(1), 600]] }))
    const sinLugar = decidirAvisos(recientes, resumen([k(1), k(2)]), ctx({ solicitadoEn: 1_000, ahora: 9_000 }))
    expect(sinLugar).toEqual({ registro: null, anunciar: [], pendientes: [k(2)], sembrado: false })
  })

  test("registro acotado: con más claves vigentes que el máximo no hay avisos", () => {
    const muchas = Array.from({ length: MAXIMO_RESERVAS + 1 }, (_, i) => k(i))
    expect(decidirAvisos(null, resumen(muchas), ctx({ sembrar: true }))).toEqual({ registro: null, anunciar: [], pendientes: muchas, sembrado: false })
    const casi = leerRegistroAvisos(sembrado(muchas.slice(0, MAXIMO_RESERVAS)))
    const d = decidirAvisos(casi, resumen(muchas), ctx())
    expect(d.anunciar).toEqual([])
    expect(d.pendientes).toEqual([k(MAXIMO_RESERVAS)])
  })

  test("el registro sólo guarda versión, ámbito y claves opacas con su instante; rechaza contenido ajeno", () => {
    const d = decidirAvisos(null, resumen([k(1)]), ctx({ sembrar: true }))
    expect(Object.keys(d.registro!).sort()).toEqual(["ambito", "horizonte", "reservas", "v"])
    for (const raw of ["{", "[]", JSON.stringify({ v: 1, ambito, reservas: [] }), JSON.stringify({ v: 2, ambito, reservas: [] }),
      JSON.stringify({ v: 2, ambito: "a b", horizonte: 0, reservas: [] }), JSON.stringify({ v: 2, ambito, horizonte: "x", reservas: [] }),
      JSON.stringify({ v: 2, ambito, horizonte: 0, reservas: [["con espacio", 1]] }), JSON.stringify({ v: 2, ambito, horizonte: 0, reservas: [[k(1), "x"]] }),
      JSON.stringify({ v: 2, ambito, horizonte: 0, reservas: Array.from({ length: MAXIMO_RESERVAS + 1 }, (_, i) => [k(i), 1]) })]) {
      expect(leerRegistroAvisos(raw)).toBeNull()
    }
  })
})

describe("avisos: reserva bajo lock", () => {
  test("dos pestañas con el mismo resumen: una sola anuncia", async () => {
    const lock = lockCompartido()
    const a = almacen(sembrado([k(1)]))
    const [uno, dos] = await Promise.all([
      reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ ahora: 2_000 })),
      reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ ahora: 2_001 })),
    ])
    expect([...uno.anunciar, ...dos.anunciar]).toEqual([k(2)])
    expect(a.escrituras).toHaveLength(1)
  })

  test("recargas y remontajes: la siembra del nuevo documento no repite avisos", async () => {
    const lock = lockCompartido()
    const a = almacen(sembrado([k(1)]))
    expect((await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx())).anunciar).toEqual([k(2)])
    const recarga = await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ sembrar: true, solicitadoEn: 5_000 }))
    expect(recarga.anunciar).toEqual([])
    expect((await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ solicitadoEn: 6_000 }))).anunciar).toEqual([])
  })

  test("escritura fallida o no verificable: no se anuncia (el llamador desactiva los toasts)", async () => {
    const lock = lockCompartido()
    const falla: AlmacenAvisos = { leer: () => sembrado([k(1)]), escribir: () => { throw new Error("QuotaExceededError") } }
    await expect(reservarAvisos(lock, falla, resumen([k(1), k(2)]), () => ctx())).rejects.toThrow()
    const mudo: AlmacenAvisos = { leer: () => sembrado([k(1)]), escribir: () => undefined }
    await expect(reservarAvisos(lock, mudo, resumen([k(1), k(2)]), () => ctx())).rejects.toThrow("no verificable")
  })

  test("respuesta atrasada tras la depuración: una clave ya anunciada no vuelve a anunciarse", async () => {
    const lock = lockCompartido()
    const a = almacen(sembrado([k(1)]))
    // 1. Se reserva y anuncia k2.
    expect((await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ solicitadoEn: 1_000, ahora: 2_000 }))).anunciar).toEqual([k(2)])
    // 2. Una consulta B empieza en 2_500 y captura k2 todavía pendiente (queda en vuelo).
    // 3. Se revisa el pedido. 4. Una consulta C posterior, completa y sin k2, se procesa primero.
    await reservarAvisos(lock, a, resumen([k(1)]), () => ctx({ solicitadoEn: 3_000, ahora: 3_500 }))
    // 5. Llega B, atrasada, con k2.
    const atrasada = await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ solicitadoEn: 2_500, ahora: 4_000 }))
    expect(atrasada.anunciar).toEqual([])
    // Tampoco una respuesta todavía más vieja ni una siembra de otra carga del documento.
    expect((await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ solicitadoEn: 1_500, ahora: 4_100 }))).anunciar).toEqual([])
    expect((await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ sembrar: true, solicitadoEn: 1_600, ahora: 4_200 }))).anunciar).toEqual([])
    expect((await reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ solicitadoEn: 1_700, ahora: 4_300 }))).anunciar).toEqual([])
  })

  test("respuesta de una identidad anterior que esperaba el lock: no toca el registro ni anuncia", async () => {
    const lock = lockCompartido()
    const a = almacen(sembrado([k(1)]))
    let identidadVigente = true
    let soltar: (() => void) | undefined
    const ocupado = lock(() => new Promise<void>((r) => { soltar = r }))
    const vieja = reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx(), () => identidadVigente)
    const otraSesion = reservarAvisos(lock, a, resumen([k(3)], { ambito: otroAmbito }), () => ctx(), () => identidadVigente)
    identidadVigente = false // cambió la generación o el ámbito mientras esperaban
    while (!soltar) await Promise.resolve()
    soltar()
    await ocupado
    expect(await vieja).toEqual({ registro: null, anunciar: [], pendientes: [], sembrado: false })
    expect(await otraSesion).toEqual({ registro: null, anunciar: [], pendientes: [], sembrado: false })
    expect(a.escrituras).toHaveLength(0)
    expect(a.valor()).toBe(sembrado([k(1)]))
  })

  test("el contexto se evalúa dentro del lock (visibilidad y capas vigentes al decidir)", async () => {
    const lock = lockCompartido()
    const a = almacen(sembrado([k(1)]))
    let bloqueado = true
    const espera = reservarAvisos(lock, a, resumen([k(1), k(2)]), () => ctx({ bloqueado }))
    bloqueado = false
    expect((await espera).anunciar).toEqual([k(2)])
  })
})

describe("caché: identidad por ámbito y generación", () => {
  beforeEach(() => useIdentidadInvitado.setState({ generacion: 0, ambito: undefined }))

  test("resolverAmbito: adoptar, vigente, cambio y descarte", () => {
    expect(resolverAmbito({ generacion: 0, ambito: undefined }, 0, ambito)).toEqual({ tipo: "adoptar", siguiente: { generacion: 0, ambito } })
    expect(resolverAmbito({ generacion: 0, ambito: undefined }, 0, null)).toEqual({ tipo: "adoptar", siguiente: { generacion: 0, ambito: null } })
    expect(resolverAmbito({ generacion: 2, ambito }, 2, ambito)).toEqual({ tipo: "vigente" })
    expect(resolverAmbito({ generacion: 2, ambito }, 2, otroAmbito)).toEqual({ tipo: "cambio", siguiente: { generacion: 3, ambito: otroAmbito } })
    expect(resolverAmbito({ generacion: 2, ambito }, 2, null)).toEqual({ tipo: "cambio", siguiente: { generacion: 3, ambito: null } })
    expect(resolverAmbito({ generacion: 3, ambito: null }, 3, ambito)).toEqual({ tipo: "cambio", siguiente: { generacion: 4, ambito } })
    expect(resolverAmbito({ generacion: 3, ambito }, 2, ambito)).toEqual({ tipo: "descartar" })
  })

  test("nueva sesión: adopta el ámbito una sola vez, elimina la generación anterior y no la repuebla", () => {
    const qc = new QueryClient()
    useIdentidadInvitado.setState({ generacion: 0, ambito })
    qc.setQueryData(claveInvitado(0, "listado", "inicio"), { viejo: true })
    qc.setQueryData(claveInvitado(0, "detalle", "p1"), { viejo: true })
    const datos = aplicarIdentidad(qc, 0, ["resumen"], otroAmbito, { nuevo: 1 })
    expect(datos).toEqual({ nuevo: 1 })
    expect(useIdentidadInvitado.getState()).toEqual({ generacion: 1, ambito: otroAmbito })
    expect(qc.getQueryCache().findAll({ queryKey: ["invitado", 0] })).toHaveLength(0)
    expect(qc.getQueryData<unknown>(claveInvitado(1, "resumen"))).toEqual({ nuevo: 1 })
    // La consulta de la nueva generación ya coincide: no hay otro cambio (sin bucles).
    expect(aplicarIdentidad(qc, 1, ["resumen"], otroAmbito, { nuevo: 2 })).toEqual({ nuevo: 2 })
    expect(useIdentidadInvitado.getState().generacion).toBe(1)
    // Respuesta tardía de la generación anterior: se descarta sin escribir.
    expect(() => aplicarIdentidad(qc, 0, ["listado", "inicio"], ambito, { tardio: true })).toThrow(RespuestaDescartadaInvitado)
    expect(qc.getQueryCache().findAll({ queryKey: ["invitado", 0] })).toHaveLength(0)
    expect(useIdentidadInvitado.getState()).toEqual({ generacion: 1, ambito: otroAmbito })
  })
})

describe("caché: respuestas del servidor", () => {
  const fetchOriginal = globalThis.fetch
  let respuestas: Array<{ status: number; body: unknown }> = []
  // Respuestas diferidas: la solicitud empieza ya y se resuelve cuando la prueba lo decide.
  let diferidas: Array<{ url: string; resolver: (r: { status: number; body: unknown }) => void }> = []
  let diferir = false
  const responder = (r: { status: number; body: unknown }) =>
    new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } })
  const resolverDiferida = (fragmento: string, r: { status: number; body: unknown }) => {
    const i = diferidas.findIndex((d) => d.url.includes(fragmento))
    diferidas.splice(i, 1)[0].resolver(r)
  }
  beforeEach(() => {
    useIdentidadInvitado.setState({ generacion: 0, ambito })
    respuestas = []
    diferidas = []
    diferir = false
    globalThis.fetch = (async (url: string) => {
      if (diferir) return new Promise<Response>((ok) => diferidas.push({ url: String(url), resolver: (r) => ok(responder(r)) }))
      return responder(respuestas.shift()!)
    }) as unknown as typeof fetch
  })
  afterEach(() => { globalThis.fetch = fetchOriginal })

  const pedido = (id: string) => ({ id, codigo: id, negocioNombre: "N", negocioSlug: "n", logoUrl: null, colorPrincipal: null,
    metodoEntrega: "retiro", estado: "preparando", activo: true, total: 1, fecha: "2026-12-09T00:00:00.000Z", cambioSinRevisar: false })

  test("resumen sin pedidos de la misma identidad elimina listas y detalles; un error conserva los datos", async () => {
    const qc = new QueryClient()
    qc.setQueryData(claveInvitado(0, "listado", "inicio"), { activos: [pedido("p1")], recientes: [] })
    qc.setQueryData(claveInvitado(0, "detalle", "p1"), { id: "p1" })
    respuestas.push({ status: 500, body: { error: "x" } })
    await expect(consultarResumenInvitado(qc, 0)).rejects.toBeInstanceOf(ErrorConsultaInvitado)
    expect(qc.getQueryData<unknown>(claveInvitado(0, "detalle", "p1"))).toEqual({ id: "p1" })
    respuestas.push({ status: 200, body: { ambito, hayPedidos: false, activos: 0, novedadesTotal: 0, novedades: [], novedadesCompletas: true } })
    expect((await consultarResumenInvitado(qc, 0)).hayPedidos).toBe(false)
    expect(qc.getQueryData<unknown>(claveInvitado(0, "listado", "inicio"))).toBeUndefined()
    expect(qc.getQueryData<unknown>(claveInvitado(0, "detalle", "p1"))).toBeUndefined()
  })

  test("detalle 404: quita sólo ese pedido de todas las páginas, conservando los demás autorizados", async () => {
    const qc = new QueryClient()
    qc.setQueryData(claveInvitado(0, "listado", "inicio"), { ambito, activos: [pedido("p1"), pedido("p2")], recientes: [], siguienteActivos: "c", siguienteRecientes: null })
    qc.setQueryData(claveInvitado(0, "listado", "mas", "activos", "c"), { pages: [{ ambito, pedidos: [pedido("p1"), pedido("p3")], siguiente: null }], pageParams: ["c"] })
    respuestas.push({ status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } })
    // Sin acceso confirmado: el detalle se reemplaza (no quedan datos privados reutilizables).
    expect(await consultarDetalleInvitado(qc, 0, "p1")).toEqual({ noDisponible: true, id: "p1" })
    const inicio = qc.getQueryData<{ activos: Array<{ id: string }> }>(claveInvitado(0, "listado", "inicio"))!
    expect(inicio.activos.map((x) => x.id)).toEqual(["p2"])
    const mas = qc.getQueryData<{ pages: Array<{ pedidos: Array<{ id: string }> }> }>(claveInvitado(0, "listado", "mas", "activos", "c"))!
    expect(mas.pages[0].pedidos.map((x) => x.id)).toEqual(["p3"])
  })

  test("sesión cerrada o revocada (ámbito null): cambio de identidad, sin datos de la anterior", async () => {
    const qc = new QueryClient()
    qc.setQueryData(claveInvitado(0, "detalle", "p1"), { id: "p1" })
    respuestas.push({ status: 200, body: { ambito: null, hayPedidos: false, activos: 0, novedadesTotal: 0, novedades: [], novedadesCompletas: true } })
    await consultarResumenInvitado(qc, 0)
    expect(useIdentidadInvitado.getState()).toEqual({ generacion: 1, ambito: null })
    expect(qc.getQueryCache().findAll({ queryKey: ["invitado", 0] })).toHaveLength(0)
  })

  const detalle = (id: string) => ({ ...pedido(id), ambito, items: [], cambioSinRevisar: true })
  const resumenVacio = { ambito, hayPedidos: false, activos: 0, novedadesTotal: 0, novedades: [], novedadesCompletas: true }

  test("detalle 404 con datos en caché: los reemplaza y un error transitorio previo no los borraba", async () => {
    const qc = new QueryClient()
    const clave = claveInvitado(0, "detalle", "p1")
    await qc.fetchQuery({ queryKey: clave, queryFn: async () => { respuestas.push({ status: 200, body: detalle("p1") }); return consultarDetalleInvitado(qc, 0, "p1") } })
    respuestas.push({ status: 503, body: { error: "x" } })
    await expect(qc.fetchQuery({ queryKey: clave, queryFn: () => consultarDetalleInvitado(qc, 0, "p1"), staleTime: 0 })).rejects.toBeInstanceOf(ErrorConsultaInvitado)
    expect(qc.getQueryData<{ id: string }>(clave)?.id).toBe("p1")
    respuestas.push({ status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } })
    await qc.fetchQuery({ queryKey: clave, queryFn: () => consultarDetalleInvitado(qc, 0, "p1"), staleTime: 0 })
    expect(qc.getQueryData<unknown>(clave)).toEqual({ noDisponible: true, id: "p1" })
  })

  test("respuesta diferida: un listado iniciado antes del 404 no reinserta ese pedido; uno posterior manda", async () => {
    const qc = new QueryClient()
    diferir = true
    const listaVieja = consultarPrimeraPaginaInvitado(qc, 0)
    const paginaVieja = consultarPaginaSeccionInvitado(qc, 0, "activos", "c")
    const detalle404 = consultarDetalleInvitado(qc, 0, "p1")
    resolverDiferida("/p1", { status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } })
    expect(await detalle404).toEqual({ noDisponible: true, id: "p1" })
    resolverDiferida("/api/invitado/pedidos?", { status: 200, body: { ambito, activos: [pedido("p1"), pedido("p3")], siguienteActivos: null } })
    resolverDiferida("/api/invitado/pedidos", { status: 200, body: { ambito, activos: [pedido("p1"), pedido("p2")], recientes: [pedido("p1")], siguienteActivos: null, siguienteRecientes: null } })
    const vieja = await listaVieja
    expect(vieja.activos.map((x) => x.id)).toEqual(["p2"])
    expect(vieja.recientes).toEqual([])
    expect((await paginaVieja).pedidos.map((x) => x.id)).toEqual(["p3"])
    // Solicitud iniciada después del rechazo: el servidor decide (p. ej. acceso recuperado).
    const nueva = consultarPrimeraPaginaInvitado(qc, 0)
    resolverDiferida("/api/invitado/pedidos", { status: 200, body: { ambito, activos: [pedido("p1")], recientes: [], siguienteActivos: null, siguienteRecientes: null } })
    expect((await nueva).activos.map((x) => x.id)).toEqual(["p1"])
  })

  test("resumen vacío con listado y detalle en vuelo: ninguna respuesta iniciada antes reinserta datos", async () => {
    const qc = new QueryClient()
    diferir = true
    const lista = consultarPrimeraPaginaInvitado(qc, 0)
    const det = consultarDetalleInvitado(qc, 0, "p2")
    const res = consultarResumenInvitado(qc, 0)
    resolverDiferida("/resumen", { status: 200, body: resumenVacio })
    expect((await res).hayPedidos).toBe(false)
    resolverDiferida("/api/invitado/pedidos/p2", { status: 200, body: detalle("p2") })
    resolverDiferida("/api/invitado/pedidos", { status: 200, body: { ambito, activos: [pedido("p2")], recientes: [pedido("p4")], siguienteActivos: null, siguienteRecientes: null } })
    expect(await det).toEqual({ noDisponible: true, id: "p2" })
    const vieja = await lista
    expect([...vieja.activos, ...vieja.recientes]).toEqual([])
  })

  test("ausencia en una página no es revocación: no quita el pedido de otras páginas ni del detalle", async () => {
    const qc = new QueryClient()
    qc.setQueryData(claveInvitado(0, "detalle", "p1"), detalle("p1"))
    qc.setQueryData(claveInvitado(0, "listado", "mas", "activos", "c"), { pages: [{ ambito, pedidos: [pedido("p1")], siguiente: null }], pageParams: ["c"] })
    respuestas.push({ status: 200, body: { ambito, activos: [pedido("p2")], recientes: [], siguienteActivos: null, siguienteRecientes: null } })
    await consultarPrimeraPaginaInvitado(qc, 0)
    expect(qc.getQueryData<{ id: string }>(claveInvitado(0, "detalle", "p1"))?.id).toBe("p1")
    const mas = qc.getQueryData<{ pages: Array<{ pedidos: Array<{ id: string }> }> }>(claveInvitado(0, "listado", "mas", "activos", "c"))!
    expect(mas.pages[0].pedidos.map((x) => x.id)).toEqual(["p1"])
    // Y un pedido de otra página sigue disponible para listados posteriores.
    respuestas.push({ status: 200, body: { ambito, activos: [pedido("p1")], siguienteActivos: null } })
    expect((await consultarPaginaSeccionInvitado(qc, 0, "activos", "c")).pedidos.map((x) => x.id)).toEqual(["p1"])
  })
})

describe("revisión: sólo tras mostrar el detalle", () => {
  const datos = { id: "p1", codigo: "p1", estado: "preparando", ambito, cambioSinRevisar: true } as unknown as EntradaRevisionInvitado["datos"]
  const base: EntradaRevisionInvitado = {
    id: "p1", generacion: 2, identidad: { generacion: 2, ambito }, estado: "success", obtenidoTrasMontar: true, datos, visible: true, mostrado: true,
  }
  test("con todo vigente informa una marca por generación, ámbito, pedido y estado", () => {
    expect(marcaRevisionInvitado(base)).toBe(`2:${ambito}:p1:preparando`)
  })
  test("no informa con error, caché previa, pestaña oculta, sin renderizar, otro pedido u otra identidad", () => {
    const casos: Array<Partial<EntradaRevisionInvitado>> = [
      { estado: "error" }, { estado: "pending" }, { obtenidoTrasMontar: false }, { visible: false }, { mostrado: false },
      { id: "p9" }, { identidad: { generacion: 3, ambito } }, { identidad: { generacion: 2, ambito: otroAmbito } },
      { identidad: { generacion: 2, ambito: null } }, { datos: undefined }, { datos: { noDisponible: true, id: "p1" } },
      { datos: { ...(datos as object), cambioSinRevisar: false } as EntradaRevisionInvitado["datos"] },
    ]
    for (const caso of casos) expect(marcaRevisionInvitado({ ...base, ...caso })).toBeNull()
  })
})
