// ============================================
// T7-F19-C7 — Latido del registro: cada 5 minutos, fuera de la cadena
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §15.3. Dice hasta qué decisión estaba exportado el registro en ese
// momento, y qué intenciones. Sirve para notar que después falta algo, y que el servidor dejó de escribir. Quién compara los
// latidos entre sí y con la cadena: revisarLatidos (formato.ts), desde evaluarApertura.
import { Prisma, type PrismaClient } from "@prisma/client"
import { abrirSobre, cerrarSobre } from "./firma"
import { canonico, claveLatido, leerLatido, prefijoLatidos, ranuraDe, VERSION_REGISTRO, type CuerpoLatido, type LatidoLeido, type ProblemaRegistro } from "./formato"
import { claveVigente, controlRegistro, FirmaNoDisponibleError, type ContextoRegistro } from "./registro"

const DIA_MS = 86_400_000

/** «ya_habia»: otro proceso latió en la misma ranura. No late una base en recuperación, en conflicto o sin nada exportado. */
export async function emitirLatido(db: PrismaClient, reg: ContextoRegistro, momento?: Date): Promise<"emitido" | "ya_habia" | "no_corresponde"> {
  // La hora es la de la base: dos procesos con relojes distintos no deben parecer un retroceso.
  const ahora = momento ?? (await db.$queryRaw<Array<{ ahora: Date }>>(Prisma.sql`SELECT "fn_c3_ahora_utc"() AS "ahora"`))[0].ahora
  const control = await controlRegistro(db)
  if (control.estado !== "NORMAL" || control.conflictoEn || control.alteracionEn || control.entorno !== reg.entorno) return "no_corresponde"
  const ultima = await db.registroDecision.findFirst({ where: { exportadaEn: { not: null } }, orderBy: { secuencia: "desc" }, select: { secuencia: true, hash: true } })
  if (!ultima) return "no_corresponde"
  const secuencia = Number(ultima.secuencia)
  const id = await claveVigente(db, reg.llavero, secuencia + 1)
  const firmante = reg.firmantes.find((f) => f.id === id)
  if (!firmante) throw new FirmaNoDisponibleError(id)
  const ranura = ranuraDe(ahora)
  const clave = claveLatido(reg.entorno, ranura)
  // Las que pasaron por una recuperación y ya se habían cerrado no tienen fila propia: constan en su decisión.
  const [intenciones] = await db.$queryRaw<Array<{ cantidad: number; abiertas: CuerpoLatido["abiertas"] }>>(Prisma.sql`
    SELECT (SELECT count(*)::int FROM (
        SELECT "id" FROM "intenciones_decision" WHERE "exportadaEn" IS NOT NULL
        UNION SELECT "intencionId" FROM "registro_decisiones" WHERE "importadaEn" IS NOT NULL AND "intencionId" IS NOT NULL
          AND NOT ("tipo" = 'intencion_anulada' AND "datos" ->> 'exportada' = 'false')) x) AS "cantidad",
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', i."id", 'sobre', s."hash") ORDER BY i."id"), '[]'::jsonb) FROM "intenciones_decision" i
        JOIN "registro_sobres" s ON s."ruta" = "fn_rd_ruta"(${reg.entorno}, 'intenciones', i."id")
        WHERE i."exportadaEn" IS NOT NULL AND i."cerradaEn" IS NULL) AS "abiertas"`)
  const cuerpo: CuerpoLatido = {
    v: VERSION_REGISTRO, entorno: reg.entorno, ranura, emitidoEn: ahora.toISOString(), secuencia, hash: ultima.hash!,
    intenciones: intenciones.cantidad, abiertas: intenciones.abiertas,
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

/** Los más recientes emitidos hasta `hasta` (del más nuevo al más viejo), mirando ese día y el anterior. Uno ilegible es un problema, no una ausencia. */
export async function leerLatidos(reg: ContextoRegistro, hasta: Date, cantidad: number): Promise<{ ok: true; latidos: LatidoLeido[] } | { ok: false; problema: ProblemaRegistro }> {
  const latidos: LatidoLeido[] = []
  for (const dia of [hasta, new Date(hasta.getTime() - DIA_MS)]) {
    const claves = (await reg.almacen.listar(prefijoLatidos(reg.entorno, dia.toISOString().slice(0, 10)))).reverse()
    for (let i = 0; i < claves.length && latidos.length < cantidad; i += 20) {
      const leidos = await Promise.all(claves.slice(i, i + 20).map(async (clave) => {
        const contenido = await reg.almacen.leer(clave)
        if (contenido === null) throw new Error("REGISTRO_OBJETO_AUSENTE")
        return leerLatido(reg.entorno, { clave, contenido }, reg.llavero)
      }))
      for (const l of leidos) {
        if (!l.ok) return l
        if (Date.parse(l.latido.emitidoEn) <= hasta.getTime() && latidos.length < cantidad) latidos.push(l.latido)
      }
    }
  }
  return { ok: true, latidos }
}

/** ¿Hay algún objeto de latido posterior a la ranura de ese momento? Se mira la ruta, sin abrirlo: que exista ya es una señal. */
export async function hayLatidosDespues(reg: ContextoRegistro, momento: Date): Promise<boolean> {
  return (await reg.almacen.listar(prefijoLatidos(reg.entorno, ""), claveLatido(reg.entorno, ranuraDe(momento)))).length > 0
}

export async function ultimoLatido(reg: ContextoRegistro, hasta: Date): Promise<{ ok: true; latido: LatidoLeido | null } | { ok: false; problema: ProblemaRegistro }> {
  const r = await leerLatidos(reg, hasta, 1)
  return r.ok ? { ok: true, latido: r.latidos[0] ?? null } : r
}
