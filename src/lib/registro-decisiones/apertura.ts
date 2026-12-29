// ============================================
// T7-F19-C7 — Control de apertura del proceso
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §8 y §16. Decide si este proceso puede atender y lo deja en
// apertura-estado.ts. Con el registro sin exigir se comporta como antes, con dos excepciones que cierran siempre: una base en
// recuperación, y una base con el registro iniciado en un servidor sin configurar (una variable perdida no abre el servicio).
import { Prisma, type PrismaClient } from "@prisma/client"
import { estadoApertura, guardarEstadoApertura } from "@/lib/apertura-estado"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { configuracionRegistro, type ConfiguracionRegistro } from "./configuracion"
import { anularNuncaExportadas, evaluarApertura } from "./restauracion"

interface Senal { iniciado: boolean; estado: string; conflicto: boolean; instancia: string }

/** null: la base no tiene M85 (versión anterior del esquema). Lanza si la base no responde. */
async function leerSenal(db: PrismaClient): Promise<Senal | null> {
  const [t] = await db.$queryRaw<Array<{ existe: boolean }>>(Prisma.sql`SELECT to_regclass('registro_control') IS NOT NULL AS "existe"`)
  if (!t.existe) return null
  const [f] = await db.$queryRaw<Senal[]>(Prisma.sql`
    SELECT "iniciadoEn" IS NOT NULL AS "iniciado", "estado", "conflictoEn" IS NOT NULL AS "conflicto", "fn_rd_instancia"() AS "instancia" FROM "registro_control" WHERE "id" = 1`)
  return f
}

export type Decision = { abrir: true; senal: Senal | null; verificado: boolean; nuncaExportadas: string[] } | { abrir: false; motivos: string[] }

/** Evalúa sin efectos. La usan el servidor, los procesos programados y la herramienta del operador. */
export async function decidirApertura(db: PrismaClient, config: ConfiguracionRegistro = configuracionRegistro()): Promise<Decision> {
  let senal: Senal | null
  try {
    senal = await leerSenal(db)
  } catch (error) {
    if (config.exigido) return { abrir: false, motivos: ["BASE_INACCESIBLE"] }
    console.error("[Apertura] La base no respondió; se vuelve a comprobar:", safeErrorForLog(error))
    return { abrir: true, senal: null, verificado: false, nuncaExportadas: [] }
  }
  if (senal?.estado === "RESTAURACION") return { abrir: false, motivos: ["EN_RECUPERACION"] }
  if (!config.exigido) {
    return senal?.iniciado ? { abrir: false, motivos: ["REGISTRO_SIN_CONFIGURAR"] } : { abrir: true, senal, verificado: true, nuncaExportadas: [] }
  }
  if (!config.contexto) return { abrir: false, motivos: [config.problema] }
  if (!senal) return { abrir: false, motivos: ["REGISTRO_NO_INICIADO"] }
  const r = await evaluarApertura(db, config.contexto)
  return r.abrir ? { abrir: true, senal, verificado: true, nuncaExportadas: r.nuncaExportadas } : { abrir: false, motivos: r.motivos }
}

const INSTANCIA = Symbol.for("deligo.apertura.instancia")
const global = globalThis as unknown as Record<symbol, string | null | undefined>

/**
 * Comprueba y publica el resultado. Con el servicio ya abierto sólo mira señales baratas: si cambió el servidor de la base
 * (reinicio o restauración), su estado, o apareció un conflicto, cierra PRIMERO y vuelve a evaluar todo.
 */
export async function revisarApertura(db: PrismaClient, config = configuracionRegistro()): Promise<boolean> {
  const actual = estadoApertura()
  if (actual?.abierto && global[INSTANCIA] !== undefined) {
    try {
      const s = await leerSenal(db)
      if ((s?.instancia ?? null) === global[INSTANCIA] && (!s || (s.estado === "NORMAL" && !(config.exigido && s.conflicto)))) return true
    } catch {
      return true // la base no responde: nada se puede leer ni escribir; al volver, la instancia dirá si cambió
    }
    if (config.exigido) guardarEstadoApertura(false, ["VERIFICANDO"])
  }
  const d = await decidirApertura(db, config)
  if (!d.abrir) {
    guardarEstadoApertura(false, d.motivos)
    global[INSTANCIA] = undefined
    if (estadoApertura()!.desde > Date.now() - 1_000) console.error("[Apertura] Servicio cerrado al público:", d.motivos.join(", "))
    return false
  }
  if (d.nuncaExportadas.length > 0) await cerrarAjenasNuncaExportadas(db, d.nuncaExportadas)
  global[INSTANCIA] = d.verificado ? (d.senal?.instancia ?? null) : undefined
  guardarEstadoApertura(true, [])
  return true
}

/**
 * Intenciones que nunca salieron y son de antes de un reinicio o una restauración: nadie va a retomarlas. Las de este mismo
 * servidor pueden estar en curso y no se tocan. La solicitud de baja que tuviera una pasa a «a confirmar».
 */
async function cerrarAjenasNuncaExportadas(db: PrismaClient, ids: string[]): Promise<void> {
  const ajenas = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "intenciones_decision" WHERE "id" = ANY(${ids}::text[]) AND "cerradaEn" IS NULL AND "instancia" IS DISTINCT FROM "fn_rd_instancia"()`)
  if (ajenas.length === 0) return
  const suyas = ajenas.map((a) => a.id)
  await db.solicitudBajaCuenta.updateMany({
    where: { intencionId: { in: suyas }, estado: { in: ["PENDIENTE", "EN_ESPERA", "EN_REVISION"] } },
    data: { estado: "A_CONFIRMAR", ultimoMotivo: "reinicio", leaseToken: null, leaseHasta: null },
  })
  await anularNuncaExportadas(db, suyas)
}

/** Procesos programados y comandos que escriben: comprueban por su cuenta, sin depender del servidor web. */
export async function exigirApertura(db: PrismaClient, proceso: string): Promise<boolean> {
  const d = await decidirApertura(db)
  if (d.abrir) return true
  console.error("[Apertura]", { event: "proceso_rechazado", proceso, motivos: d.motivos })
  return false
}
