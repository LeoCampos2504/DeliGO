// T7-F19-C7 — Hace que `@/lib/db` use la base que elija la prueba. Importarlo ANTES que cualquier módulo de la aplicación.
// Iniciar el registro en la base compartida del CI cambiaría a las demás suites: estas pruebas usan siempre bases propias.
import type { PrismaClient } from "@prisma/client"

let actual: PrismaClient | null = null
export const usarBase = (c: PrismaClient) => { actual = c }

;(globalThis as unknown as { prisma: unknown }).prisma = new Proxy({}, {
  get(_, propiedad) {
    if (!actual) throw new Error("base propia sin elegir")
    const valor = Reflect.get(actual, propiedad, actual)
    return typeof valor === "function" ? valor.bind(actual) : valor
  },
})
