// ============================================
// T7-F19-C7 — Latido del registro: cada 5 minutos, fuera de la cadena
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §15.3. Dice hasta qué decisión estaba exportado el registro en ese
// momento. Sirve para dos cosas: notar que falta el final de la cadena, y notar que el servidor dejó de escribir.
import type { PrismaClient } from "@prisma/client"
import { abrirSobre, cerrarSobre } from "./firma"
import { canonico, claveLatido, leerLatido, prefijoLatidos, ranuraDe, VERSION_REGISTRO, type CuerpoLatido, type ProblemaRegistro } from "./formato"
import { claveVigente, controlRegistro, FirmaNoDisponibleError, type ContextoRegistro } from "./registro"

const DIA_MS = 86_400_000

/** «ya_habia»: otro proceso latió en la misma ranura. No late una base en recuperación, en conflicto o sin nada exportado. */
export async function emitirLatido(db: PrismaClient, reg: ContextoRegistro, ahora = new Date()): Promise<"emitido" | "ya_habia" | "no_corresponde"> {
  const control = await controlRegistro(db)
  if (control.estado !== "NORMAL" || control.conflictoEn || control.entorno !== reg.entorno) return "no_corresponde"
  const ultima = await db.registroDecision.findFirst({ where: { exportadaEn: { not: null } }, orderBy: { secuencia: "desc" }, select: { secuencia: true, hash: true } })
  if (!ultima) return "no_corresponde"
  const secuencia = Number(ultima.secuencia)
  const id = await claveVigente(db, reg.llavero, secuencia + 1)
  const firmante = reg.firmantes.find((f) => f.id === id)
  if (!firmante) throw new FirmaNoDisponibleError(id)
  const ranura = ranuraDe(ahora)
  const clave = claveLatido(reg.entorno, ranura)
  const cuerpo: CuerpoLatido = {
    v: VERSION_REGISTRO, entorno: reg.entorno, ranura, emitidoEn: ahora.toISOString(), secuencia, hash: ultima.hash!,
    intencionesAbiertas: await db.intencionDecision.count({ where: { cerradaEn: null } }),
  }
  if ((await reg.almacen.crear(clave, cerrarSobre(clave, canonico(cuerpo), firmante))) === "creado") return "emitido"
  // Que ya exista es normal con dos procesos sobre la MISMA base. Si cuenta otra historia, hay dos bases escribiendo.
  const contenido = await reg.almacen.leer(clave)
  const sobre = contenido === null ? null : abrirSobre(clave, contenido, reg.llavero)
  const previo = sobre?.ok ? (JSON.parse(sobre.cuerpo) as CuerpoLatido) : null
  const propia = previo && await db.registroDecision.findUnique({ where: { secuencia: previo.secuencia }, select: { hash: true } })
  if (!previo || propia?.hash !== previo.hash) await db.registroControl.updateMany({ where: { id: 1, conflictoEn: null }, data: { conflictoEn: ahora } })
  return "ya_habia"
}

/** El más reciente emitido hasta \`hasta\`, mirando ese día y el anterior. Uno ilegible o mal firmado es un problema, no una ausencia. */
export async function ultimoLatido(reg: ContextoRegistro, hasta: Date): Promise<{ ok: true; latido: CuerpoLatido | null } | { ok: false; problema: ProblemaRegistro }> {
  for (const dia of [hasta, new Date(hasta.getTime() - DIA_MS)]) {
    const claves = (await reg.almacen.listar(prefijoLatidos(reg.entorno, dia.toISOString().slice(0, 10)))).reverse()
    for (const clave of claves) {
      const contenido = await reg.almacen.leer(clave)
      if (contenido === null) throw new Error("REGISTRO_OBJETO_AUSENTE")
      const r = leerLatido(reg.entorno, { clave, contenido }, reg.llavero)
      if (!r.ok) return r
      if (Date.parse(r.latido.emitidoEn) <= hasta.getTime()) return r
    }
  }
  return { ok: true, latido: null }
}
