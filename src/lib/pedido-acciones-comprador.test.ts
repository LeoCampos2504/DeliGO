/// <reference types="bun-types" />

// T7-F19-C3-B: reintento acotado de F-C3-01 y condiciones visibles de las acciones del invitado (puras).
import { describe, expect, test } from "bun:test"
import { Prisma } from "@prisma/client"
import { ejecutarConReintentoAcotado, esConflictoReintentable, INTENTOS_CONFIRMACION } from "@/lib/pedido-acciones-comprador"
import { puedeCancelarInvitado, puedeConfirmarInvitado } from "@/lib/pedidos-invitado-cliente"

const conocido = (code: string, meta?: Record<string, unknown>, mensaje = "fallo") =>
  new Prisma.PrismaClientKnownRequestError(mensaje, { code, clientVersion: "test", meta })
const desconocido = (mensaje: string) => new Prisma.PrismaClientUnknownRequestError(mensaje, { clientVersion: "test" })

describe("F-C3-01: qué errores se reintentan", () => {
  test("interbloqueo y serialización en las formas de Prisma", () => {
    expect(esConflictoReintentable(conocido("P2034"))).toBe(true)
    expect(esConflictoReintentable(conocido("P2010", { code: "40P01" }))).toBe(true)
    expect(esConflictoReintentable(conocido("P2010", { code: "40001" }))).toBe(true)
    expect(esConflictoReintentable(desconocido("ERROR: deadlock detected (SQLSTATE 40P01)"))).toBe(true)
  })

  test("nada más: errores de dominio, de datos ni genéricos", () => {
    expect(esConflictoReintentable(conocido("P2002"))).toBe(false)
    expect(esConflictoReintentable(conocido("P2010", { code: "23505" }))).toBe(false)
    expect(esConflictoReintentable(desconocido("connection reset"))).toBe(false)
    expect(esConflictoReintentable(new Error("deadlock detected 40P01"))).toBe(false)
    expect(esConflictoReintentable(null)).toBe(false)
  })
})

describe("F-C3-01: reintento acotado", () => {
  const sinEspera = { espera: () => 0 }

  test("reintenta un conflicto y devuelve el resultado del intento que gana", async () => {
    let llamadas = 0
    const resultado = await ejecutarConReintentoAcotado(async () => {
      llamadas++
      if (llamadas < 3) throw conocido("P2034")
      return "ok"
    }, sinEspera)
    expect([resultado, llamadas]).toEqual(["ok", 3])
  })

  test("como máximo 3 intentos; después propaga el conflicto", async () => {
    let llamadas = 0
    const error = await ejecutarConReintentoAcotado(async () => {
      llamadas++
      throw conocido("P2034")
    }, sinEspera).catch((e) => e)
    expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    expect(llamadas).toBe(INTENTOS_CONFIRMACION)
    expect(INTENTOS_CONFIRMACION).toBe(3)
  })

  test("un error de dominio no se reintenta", async () => {
    class Dominio extends Error {}
    let llamadas = 0
    const error = await ejecutarConReintentoAcotado(async () => {
      llamadas++
      throw new Dominio()
    }, sinEspera).catch((e) => e)
    expect(error).toBeInstanceOf(Dominio)
    expect(llamadas).toBe(1)
  })

  test("la espera por defecto es breve y aleatoria", async () => {
    let llamadas = 0
    const inicio = Date.now()
    await ejecutarConReintentoAcotado(async () => {
      if (++llamadas === 1) throw conocido("P2034")
      return null
    })
    expect(Date.now() - inicio).toBeLessThan(1000)
  })
})

describe("condiciones visibles del invitado (iguales a la cuenta)", () => {
  const fecha = "2026-12-14T12:00:00.000Z"
  const t = (min: number) => Date.parse(fecha) + min * 60_000

  test("cancelar: estados tempranos, dentro de la tolerancia y nunca con tolerancia 0", () => {
    for (const estado of ["recibido", "confirmado", "aceptado"]) {
      expect(puedeCancelarInvitado({ estado, fecha, toleranciaCancelacion: 5 }, t(5))).toBe(true)
    }
    expect(puedeCancelarInvitado({ estado: "recibido", fecha, toleranciaCancelacion: 5 }, t(5) + 1)).toBe(false)
    expect(puedeCancelarInvitado({ estado: "recibido", fecha, toleranciaCancelacion: 0 }, t(0))).toBe(false)
    for (const estado of ["preparando", "listo_para_retirar", "en_camino", "entregado", "cancelado"]) {
      expect(puedeCancelarInvitado({ estado, fecha, toleranciaCancelacion: 60 }, t(1))).toBe(false)
    }
  })

  test("confirmar: listo para retirar o en camino, una sola vez", () => {
    expect(puedeConfirmarInvitado({ estado: "listo_para_retirar", clienteConfirmaRecibido: false })).toBe(true)
    expect(puedeConfirmarInvitado({ estado: "en_camino", clienteConfirmaRecibido: false })).toBe(true)
    expect(puedeConfirmarInvitado({ estado: "en_camino", clienteConfirmaRecibido: true })).toBe(false)
    for (const estado of ["recibido", "preparando", "entregado", "cancelado"]) {
      expect(puedeConfirmarInvitado({ estado, clienteConfirmaRecibido: false })).toBe(false)
    }
  })
})
