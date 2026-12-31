// ============================================
// T7-F19-C7 — Sobres firmados originales, guardados en la base ANTES de salir (M89)
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §19.2. Bytes exactos e inmutables. Con ellos se puede reponer un objeto que se
// perdió afuera sin volver a firmarlo. La base comprueba a qué decisión o intención corresponden; la firma, quien los usa.
import type { Prisma, PrismaClient } from "@prisma/client"
import { hashSobre, type ObjetoRegistro } from "./formato"

type Tx = Prisma.TransactionClient
const LOTE = 500
const texto = (b: Uint8Array) => Buffer.from(b).toString("utf8")

const fila = (o: ObjetoRegistro, importadoEn: Date | null) => ({
  ruta: o.clave, contenido: Uint8Array.from(Buffer.from(o.contenido, "utf8")), hash: hashSobre(o.contenido), importadoEn,
})

export async function sobreGuardado(db: PrismaClient, ruta: string): Promise<string | null> {
  const f = await db.registroSobre.findUnique({ where: { ruta }, select: { contenido: true } })
  return f ? texto(f.contenido) : null
}

/** Devuelve el que quedó guardado: si otro proceso llegó antes, vale el suyo. */
export async function guardarSobre(db: PrismaClient, ruta: string, contenido: string): Promise<string> {
  await db.registroSobre.createMany({ data: [fila({ clave: ruta, contenido }, null)], skipDuplicates: true })
  const quedo = await sobreGuardado(db, ruta)
  if (quedo === null) throw new Error("REGISTRO_SOBRE_SIN_GUARDAR")
  return quedo
}

/** Al recuperar: los leídos y verificados afuera. Los que la base ya tenía no cambian (la lectura comprobó que son iguales). */
export async function importarSobres(db: PrismaClient, objetos: readonly ObjetoRegistro[]): Promise<void> {
  const ahora = new Date()
  for (let i = 0; i < objetos.length; i += LOTE) {
    await db.registroSobre.createMany({ data: objetos.slice(i, i + LOTE).map((o) => fila(o, ahora)), skipDuplicates: true })
  }
}

export async function hashesDeSobres(db: PrismaClient | Tx, rutas: readonly string[]): Promise<Map<string, string>> {
  const hashes = new Map<string, string>()
  for (let i = 0; i < rutas.length; i += LOTE) {
    for (const f of await db.registroSobre.findMany({ where: { ruta: { in: rutas.slice(i, i + LOTE) } }, select: { ruta: true, hash: true } })) hashes.set(f.ruta, f.hash)
  }
  return hashes
}

export async function sobresGuardados(db: PrismaClient, rutas: readonly string[]): Promise<Map<string, string>> {
  const sobres = new Map<string, string>()
  for (let i = 0; i < rutas.length; i += LOTE) {
    for (const f of await db.registroSobre.findMany({ where: { ruta: { in: rutas.slice(i, i + LOTE) } }, select: { ruta: true, contenido: true } })) sobres.set(f.ruta, texto(f.contenido))
  }
  return sobres
}
