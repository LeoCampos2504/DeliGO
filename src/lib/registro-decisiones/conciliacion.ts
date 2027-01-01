// ============================================
// T7-F19-C7 — Lo que una base restaurada no sabe de una reposición
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §20.1. Un respaldo puede ser de DESPUÉS de autorizar una reposición y de
// ANTES de ejecutarla, o de asentarla. La base cree entonces que no se intentó nada. Lo que pasó afuera lo dicen la cadena (firmada) y
// las actas (sin firmar). Acá no se aprueba nada: sólo se anota lo que consta, para que no se pierda ni se asiente dos veces.
import type { PrismaClient } from "@prisma/client"
import { leerActas, type Acta } from "./actas"
import { prefijoActas, type CuerpoDecision } from "./formato"
import type { ContextoRegistro } from "./registro"

export interface Constancias {
  /** Objetos ya asentados en la cadena, «reposición ruta» → resultado. */
  asentados: ReadonlyMap<string, string>
  actas: readonly Acta[]
  /** Reposiciones con un acta afuera, se pueda leer o no: se crea antes del primer objeto. */
  conActa: ReadonlySet<string>
  ilegibles: number
}

export async function leerConstancias(reg: ContextoRegistro, decisiones: ReadonlyArray<Pick<CuerpoDecision, "tipo" | "datos">>): Promise<Constancias> {
  const { actas, ilegibles, claves } = await leerActas(reg)
  return {
    actas, ilegibles,
    asentados: new Map(decisiones.filter((d) => d.tipo === "objeto_repuesto").map((d) => [`${d.datos.reposicion} ${d.datos.ruta}`, String(d.datos.resultado)])),
    conActa: new Set(claves.map((c) => c.slice(prefijoActas(reg.entorno).length, -".json".length))),
  }
}

/** Rutas que esta herramienta escribió, o pudo haber escrito, según la cadena y las actas. No sirven para confirmar nada. */
export function rutasRepuestas(c: Constancias): Set<string> {
  return new Set([...[...c.asentados.keys()].map((x) => x.slice(x.indexOf(" ") + 1)), ...c.actas.flatMap((a) => a.objetos.map((o) => o.ruta))])
}

/**
 * Pone al día las reposiciones que la base ya tiene:
 *   · lo que la cadena da por asentado queda asentado: no se vuelve a escribir en ella;
 *   · si hay un acta con ese identificador, la ejecución había empezado: cada objeto autorizado que hoy está afuera con su mismo hash
 *     consta como intentado. Qué objetos y con qué hash lo dice la base, no el acta, que no está firmada: alcanza con que exista.
 * Lo que no está afuera queda pendiente, y se sigue con «reponer». Se puede repetir y cortar en cualquier punto.
 */
export async function conciliarReposiciones(db: PrismaClient, c: Constancias, hashAfuera: (ruta: string) => string | undefined): Promise<void> {
  for (const r of await db.registroReposicion.findMany({ where: { objetos: { some: { asentadoEn: null } } }, include: { objetos: { where: { asentadoEn: null } } } })) {
    for (const o of r.objetos) {
      const asentado = c.asentados.get(`${r.id} ${o.ruta}`)
      const empezada = r.estado === "AUTORIZADA" && c.conActa.has(r.id) && hashAfuera(o.ruta) === o.hash
      if (asentado === undefined && !empezada) continue
      const ahora = new Date()
      await db.registroReposicionObjeto.updateMany({
        where: { reposicionId: r.id, ruta: o.ruta, asentadoEn: null },
        data: {
          ...(o.intentadoEn ? {} : { intentadoEn: ahora }),
          ...(o.resultado ? {} : { resultado: asentado ?? (o.intentadoEn ? "creado" : "ya_estaba"), resueltoEn: ahora }),
          ...(asentado === undefined ? {} : { asentadoEn: ahora }),
        },
      })
    }
  }
}

/** Con todo el registro recién comprobado: una reposición que se intentó y quedó completa ya no está abierta. */
export async function cerrarConciliadas(db: PrismaClient): Promise<void> {
  for (const r of await db.registroReposicion.findMany({ where: { estado: "AUTORIZADA", objetos: { some: { intentadoEn: { not: null } } } }, include: { objetos: true } })) {
    if (r.objetos.every((o) => o.resultado === "creado" || o.resultado === "ya_estaba")) {
      await db.registroReposicion.updateMany({ where: { id: r.id, estado: "AUTORIZADA" }, data: { estado: "VERIFICADA", verificadaEn: new Date() } })
    }
  }
}
