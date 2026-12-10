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
  aplicarIdentidad, claveInvitado, consultarDetalleInvitado, consultarResumenInvitado, ErrorConsultaInvitado,
  RespuestaDescartadaInvitado, resolverAmbito, useIdentidadInvitado,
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

const sembrado = (claves: string[], en = 500) => JSON.stringify({ v: 1, ambito, reservas: claves.map((c) => [c, en]) })

describe("avisos: decisiones", () => {
  test("conjunto incompleto: no siembra, no depura y no avisa", () => {
    const actual = leerRegistroAvisos(sembrado([k(1)]))
    expect(decidirAvisos(actual, resumen([k(2)], { novedadesCompletas: false }), ctx())).toEqual({ registro: null, anunciar: [], pendientes: [], sembrado: false })
    expect(decidirAvisos(null, resumen([k(2)], { novedadesCompletas: false }), ctx({ sembrar: true })).sembrado).toBe(false)
  })

  test("primer resumen de la carga, registro ausente u otro ámbito: siembra en silencio", () => {
    for (const actual of [null, leerRegistroAvisos(sembrado([k(9)])), leerRegistroAvisos(JSON.stringify({ v: 1, ambito: otroAmbito, reservas: [] }))]) {
      const d = decidirAvisos(actual, resumen([k(1), k(2)]), ctx({ sembrar: actual !== null && actual.ambito === ambito }))
      expect(d.anunciar).toEqual([])
      expect(d.sembrado).toBe(true)
      expect(d.registro?.reservas.map(([c]) => c)).toEqual([k(1), k(2)])
    }
  })

  test("clave nueva con pestaña visible: se reserva y se anuncia una vez", () => {
    const actual = leerRegistroAvisos(sembrado([k(1)]))
    const d = decidirAvisos(actual, resumen([k(1), k(2)]), ctx({ ahora: 2_000 }))
    expect(d.anunciar).toEqual([k(2)])
    expect(d.registro?.reservas).toEqual([[k(1), 500], [k(2), 2_000]])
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

  test("una respuesta vieja no borra reservas posteriores a su solicitud; una más nueva sí depura", () => {
    const actual = leerRegistroAvisos(JSON.stringify({ v: 1, ambito, reservas: [[k(1), 500], [k(2), 3_000]] }))
    // Solicitud iniciada en 2_000 (antes de reservar k2): no contiene k2 y no puede borrarlo.
    const vieja = decidirAvisos(actual, resumen([k(1)]), ctx({ solicitadoEn: 2_000 }))
    expect(vieja.registro).toBeNull()
    expect(decidirAvisos(actual, resumen([k(1), k(2)]), ctx({ solicitadoEn: 2_500 })).anunciar).toEqual([])
    // Tampoco la siembra del primer resumen de otra carga borra una reserva posterior a su solicitud.
    expect(decidirAvisos(actual, resumen([k(1)]), ctx({ sembrar: true, solicitadoEn: 2_000 })).registro).toBeNull()
    // Solicitud posterior a la reserva sin k2: k2 se revisó o avanzó y no vuelve; se depura.
    expect(decidirAvisos(actual, resumen([k(1)]), ctx({ solicitadoEn: 4_000 })).registro?.reservas).toEqual([[k(1), 500]])
  })

  test("registro acotado: con más claves vigentes que el máximo no hay avisos", () => {
    const muchas = Array.from({ length: MAXIMO_RESERVAS + 1 }, (_, i) => k(i))
    expect(decidirAvisos(null, resumen(muchas), ctx({ sembrar: true }))).toEqual({ registro: null, anunciar: [], pendientes: [], sembrado: false })
    const casi = leerRegistroAvisos(sembrado(muchas.slice(0, MAXIMO_RESERVAS)))
    const d = decidirAvisos(casi, resumen(muchas), ctx())
    expect(d.anunciar).toEqual([])
    expect(d.pendientes).toEqual([k(MAXIMO_RESERVAS)])
  })

  test("el registro sólo guarda versión, ámbito y claves opacas con su instante; rechaza contenido ajeno", () => {
    const d = decidirAvisos(null, resumen([k(1)]), ctx({ sembrar: true }))
    expect(Object.keys(d.registro!).sort()).toEqual(["ambito", "reservas", "v"])
    for (const raw of ["{", "[]", JSON.stringify({ v: 2, ambito, reservas: [] }), JSON.stringify({ v: 1, ambito: "a b", reservas: [] }),
      JSON.stringify({ v: 1, ambito, reservas: [["con espacio", 1]] }), JSON.stringify({ v: 1, ambito, reservas: [[k(1), "x"]] }),
      JSON.stringify({ v: 1, ambito, reservas: Array.from({ length: MAXIMO_RESERVAS + 1 }, (_, i) => [k(i), 1]) })]) {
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
  beforeEach(() => {
    useIdentidadInvitado.setState({ generacion: 0, ambito })
    respuestas = []
    globalThis.fetch = (async () => {
      const r = respuestas.shift()!
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } })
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
    await expect(consultarDetalleInvitado(qc, 0, "p1")).rejects.toMatchObject({ status: 404 })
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
})
