/// <reference types="bun-types" />
// T7-F19-C3-A1: regla única de destino (diseño §3.11 y §3.13), pura y sin base de datos.
import { describe, expect, test } from "bun:test"
import { decidirDestinoEvidencia, finRetencion, retencionCubre, retencionEnEfecto, type RetencionDestino } from "./destino"

const DIA = 86_400_000
const AHORA = new Date("2026-12-14T12:00:00.000Z")
const antes = (dias: number) => new Date(AHORA.getTime() - dias * DIA)
const despues = (dias: number) => new Date(AHORA.getTime() + dias * DIA)

const privado = (vinculadoHace: number) => ({ clase: "privado" as const, adjuntoIds: ["a1"], mensajeIds: ["m1"], vinculadoEn: antes(vinculadoHace) })
const heredado = (fechaHace: number) => ({ clase: "heredado" as const, adjuntoIds: [], mensajeIds: ["m1"], fechaMensaje: antes(fechaHace) })
const abierto = { entregadoFecha: null, canceladoFecha: null }
const ret = (p: Partial<RetencionDestino> = {}): RetencionDestino => ({ alcance: "pedido", hasta: despues(10), resueltaEn: null, elementos: [], ...p })

describe("retención", () => {
  test("fin: la resolución anticipada; si no, hasta", () => {
    expect(finRetencion({ hasta: despues(5), resueltaEn: antes(1) })).toEqual(antes(1))
    expect(finRetencion({ hasta: antes(2), resueltaEn: antes(1) })).toEqual(antes(2))
    expect(finRetencion({ hasta: despues(5), resueltaEn: null })).toEqual(despues(5))
  })

  test("en efecto mientras está vigente y durante 30 días de gracia", () => {
    expect(retencionEnEfecto({ hasta: antes(29), resueltaEn: null }, AHORA)).toBe(true)
    expect(retencionEnEfecto({ hasta: antes(31), resueltaEn: null }, AHORA)).toBe(false)
    expect(retencionEnEfecto({ hasta: despues(60), resueltaEn: antes(31) }, AHORA)).toBe(false)
  })

  test("cobertura: pedido completo o elementos (adjunto o mensaje)", () => {
    expect(retencionCubre(ret(), { adjuntoIds: [], mensajeIds: ["x"] })).toBe(true)
    const sel = ret({ alcance: "seleccion", elementos: [{ adjuntoId: null, mensajeId: "m1" }] })
    expect(retencionCubre(sel, { adjuntoIds: ["a1"], mensajeIds: ["m1"] })).toBe(true)
    expect(retencionCubre(sel, { adjuntoIds: ["a2"], mensajeIds: ["m2"] })).toBe(false)
    expect(retencionCubre(ret({ alcance: "seleccion", elementos: [{ adjuntoId: "a2", mensajeId: null }] }), { adjuntoIds: ["a2"], mensajeIds: [] })).toBe(true)
  })
})

describe("decidirDestinoEvidencia", () => {
  const decidir = (p: Partial<Parameters<typeof decidirDestinoEvidencia>[0]> & Pick<Parameters<typeof decidirDestinoEvidencia>[0], "elemento">) =>
    decidirDestinoEvidencia({ pedido: abierto, retenciones: [], motivo: "cleanup", ahora: AHORA, ...p })

  test("privado: 30 días desde la vinculación o 10 desde el cierre, lo que ocurra antes", () => {
    expect(decidir({ elemento: privado(31) })).toEqual({ destino: "eliminar_ahora" })
    expect(decidir({ elemento: privado(5) })).toEqual({ destino: "eliminar_en", fecha: despues(25) })
    expect(decidir({ elemento: privado(5), pedido: { entregadoFecha: antes(11), canceladoFecha: null } })).toEqual({ destino: "eliminar_ahora" })
    expect(decidir({ elemento: privado(5), pedido: { entregadoFecha: null, canceladoFecha: antes(3) } })).toEqual({ destino: "eliminar_en", fecha: despues(7) })
  })

  test("heredado: 10 días por la fecha del mensaje", () => {
    expect(decidir({ elemento: heredado(11) })).toEqual({ destino: "eliminar_ahora" })
    expect(decidir({ elemento: heredado(3) })).toEqual({ destino: "eliminar_en", fecha: despues(7) })
  })

  test("la retención va primero: conserva aunque el plazo haya vencido o sea borrado de cuenta", () => {
    const r = ret({ hasta: despues(10) })
    expect(decidir({ elemento: privado(60), retenciones: [r] })).toEqual({ destino: "conservar", hastaGracia: despues(40) })
    expect(decidir({ elemento: privado(1), retenciones: [r], motivo: "cuenta" })).toEqual({ destino: "conservar", hastaGracia: despues(40) })
    expect(decidir({ elemento: { clase: "mensaje_retenido", adjuntoIds: [], mensajeIds: ["m1"] }, retenciones: [r] }).destino).toBe("conservar")
  })

  test("varias retenciones: conserva hasta la gracia más lejana", () => {
    const r1 = ret({ hasta: despues(5) })
    const r2 = ret({ hasta: despues(50) })
    expect(decidir({ elemento: privado(60), retenciones: [r1, r2] })).toEqual({ destino: "conservar", hastaGracia: despues(80) })
  })

  test("después de la gracia: el plazo normal, nunca antes del fin + 30 días", () => {
    const vencida = ret({ hasta: antes(40), resueltaEn: antes(40) })
    expect(decidir({ elemento: privado(60), retenciones: [vencida] })).toEqual({ destino: "eliminar_ahora" })
    // Vinculado hace 5 días y una retención resuelta hace 31 días: el plazo de 30 días manda.
    expect(decidir({ elemento: privado(5), retenciones: [ret({ hasta: despues(1), resueltaEn: antes(31) })] })).toEqual({ destino: "eliminar_en", fecha: despues(25) })
  })

  test("cuenta y mensaje retenido sin retención en efecto: inmediato", () => {
    expect(decidir({ elemento: privado(1), motivo: "cuenta" })).toEqual({ destino: "eliminar_ahora" })
    expect(decidir({ elemento: { clase: "mensaje_retenido", adjuntoIds: [], mensajeIds: ["m1"] }, retenciones: [ret({ hasta: antes(31) })] })).toEqual({ destino: "eliminar_ahora" })
  })

  test("una retención de otro elemento no cubre", () => {
    const otra = ret({ alcance: "seleccion", elementos: [{ adjuntoId: "zz", mensajeId: null }] })
    expect(decidir({ elemento: privado(31), retenciones: [otra] })).toEqual({ destino: "eliminar_ahora" })
  })
})
