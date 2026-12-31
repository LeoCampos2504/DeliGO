// ============================================
// T7-F19-C7 — Control de apertura del proceso
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §8, §16 y §17. Decide si este proceso puede atender y lo deja en
// apertura-estado.ts. Con el registro sin exigir se comporta como antes, con dos excepciones que cierran siempre: una base en
// recuperación, y una base con el registro iniciado en un servidor sin configurar (una variable perdida no abre el servicio).
import { Prisma, type PrismaClient } from "@prisma/client"
import { estadoApertura, guardarEstadoApertura } from "@/lib/apertura-estado"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { configuracionRegistro, type ConfiguracionRegistro } from "./configuracion"
import { confirmarAlteracion, esAlteracion } from "./integridad"
import { conLimite } from "./limite"
import { anularNuncaExportadas, evaluarApertura, type MotivoCierre } from "./restauracion"

/** Cuánto vale una apertura sin renovarse. Mayor que varias vigilancias; si la vigilancia se traba, el servicio cierra solo. */
export const VIGENCIA_MS = 60_000
const ESPERA_BASE_MS = 3_000
const ESPERA_EVALUACION_MS = 45_000

interface Senal { iniciado: boolean; completo: boolean; estado: string; conflicto: boolean; alteracion: boolean; instancia: string }

/** null: la base no tiene M85 (versión anterior del esquema). Lanza si la base no responde. */
async function leerSenal(db: PrismaClient): Promise<Senal | null> {
  const [t] = await db.$queryRaw<Array<{ existe: boolean }>>(Prisma.sql`SELECT to_regclass('registro_control') IS NOT NULL AS "existe"`)
  if (!t.existe) return null
  // «completo»: la primera decisión ya está afuera y la base exige anunciar. Antes de eso, el inicio quedó a mitad de camino.
  const [f] = await db.$queryRaw<Senal[]>(Prisma.sql`
    SELECT c."iniciadoEn" IS NOT NULL AS "iniciado", c."estado", c."conflictoEn" IS NOT NULL AS "conflicto", c."alteracionEn" IS NOT NULL AS "alteracion",
      "fn_rd_instancia"() AS "instancia", c."exigirIntencion" AND EXISTS (
        SELECT 1 FROM "registro_decisiones" WHERE "secuencia" = 1 AND "exportadaEn" IS NOT NULL) AS "completo"
    FROM "registro_control" c WHERE c."id" = 1`)
  return f
}

/** Un corte de un instante no cuenta: se prueba dos veces, con tope de tiempo. */
async function leerSenalInsistiendo(db: PrismaClient): Promise<Senal | null> {
  try {
    return await conLimite(ESPERA_BASE_MS, leerSenal(db), "BASE_TARDA")
  } catch {
    await new Promise((r) => setTimeout(r, 500))
    return conLimite(ESPERA_BASE_MS, leerSenal(db), "BASE_TARDA")
  }
}

export type Decision = { abrir: true; senal: Senal | null; verificado: boolean; nuncaExportadas: string[] } | { abrir: false; motivos: string[] }

/** Evalúa sin efectos. La usan el servidor, los procesos programados y la herramienta del operador. */
export async function decidirApertura(db: PrismaClient, config: ConfiguracionRegistro = configuracionRegistro()): Promise<Decision> {
  let senal: Senal | null
  try {
    senal = await leerSenalInsistiendo(db)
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
  if (senal.alteracion) return { abrir: false, motivos: ["REGISTRO_BLOQUEADO"] }
  if (senal.iniciado && !senal.completo) return { abrir: false, motivos: ["REGISTRO_INICIO_INCOMPLETO"] }
  try {
    const r = await conLimite(ESPERA_EVALUACION_MS, evaluarApertura(db, config.contexto))
    return r.abrir ? { abrir: true, senal, verificado: true, nuncaExportadas: r.nuncaExportadas } : { abrir: false, motivos: r.motivos }
  } catch {
    return { abrir: false, motivos: ["REGISTRO_INACCESIBLE"] }
  }
}

const VERIFICADA = Symbol.for("deligo.apertura.instancia")
/** Cuántas veces se invalidó la apertura en este proceso. Una comprobación empezada antes no puede abrir después. */
const INVALIDACIONES = Symbol.for("deligo.apertura.invalidaciones")
/** Servidor de la base sobre el que se hizo la última verificación entera. undefined: no hay ninguna que siga valiendo. */
const global = globalThis as unknown as Record<symbol, string | null | undefined>
const cuenta = globalThis as unknown as Record<symbol, number | undefined>
const invalidaciones = () => cuenta[INVALIDACIONES] ?? 0

/** ¿Sigue valiendo la última verificación? Sólo señales de la base: el almacenamiento externo caído no cierra el servicio. */
function sigueValiendo(s: Senal | null, verificada: string | null, exigido: boolean): boolean {
  if ((s?.instancia ?? null) !== verificada) return false
  if (!exigido) return !s || (!s.iniciado && s.estado === "NORMAL")
  // Una alteración confirmada en marcha suspende lo irreversible (integridad.ts), pero no invalida la base: no cierra acá. Al
  // próximo arranque, sí.
  return s !== null && s.iniciado && s.completo && s.estado === "NORMAL" && !s.conflicto
}

/** Con el servicio abierto se descubrió que esta base no es la que debería: cierra ya, y la vigilancia vuelve a verificar todo. */
export function invalidarApertura(motivos: string[]): void {
  cuenta[INVALIDACIONES] = invalidaciones() + 1
  global[VERIFICADA] = undefined
  cerrar(motivos)
}

function cerrar(motivos: string[]): false {
  const nuevo = estadoApertura()?.motivos.join() !== motivos.join() || estadoApertura()?.abierto
  guardarEstadoApertura(false, motivos)
  if (nuevo) console.error("[Apertura] Servicio cerrado al público:", motivos.join(", "))
  return false
}

/**
 * Comprueba y publica el resultado.
 *
 * Con una verificación previa mira sólo señales de la base. Si cambió el servidor, su estado, el inicio del registro o apareció
 * un conflicto, cierra PRIMERO y vuelve a evaluar todo. Si la base no responde y el registro se exige, cierra: nada garantiza que
 * al volver sea la misma. Vuelve a abrir sin más sólo si es el mismo servidor, sin interrupciones.
 *
 * Si alguien invalida la apertura mientras esto corre, lo que se leyó es anterior: no abre ni cambia los motivos. La vuelta
 * siguiente verifica todo de nuevo.
 */
export async function revisarApertura(db: PrismaClient, config = configuracionRegistro()): Promise<boolean> {
  const alEmpezar = invalidaciones()
  const invalidada = () => invalidaciones() !== alEmpezar
  const verificada = global[VERIFICADA]
  const vigencia = config.exigido ? VIGENCIA_MS : null
  if (verificada !== undefined) {
    let s: Senal | null
    try {
      s = await leerSenalInsistiendo(db)
    } catch {
      if (invalidada()) return false
      return config.exigido ? cerrar(["BASE_INACCESIBLE"]) : estadoApertura()?.abierto !== false
    }
    if (invalidada()) return false
    if (sigueValiendo(s, verificada, config.exigido)) {
      guardarEstadoApertura(true, [], vigencia)
      return true
    }
    global[VERIFICADA] = undefined
    cerrar(["VERIFICANDO"])
  }
  const d = await decidirApertura(db, config)
  if (invalidada()) return false
  if (!d.abrir) {
    cerrar(d.motivos)
    if (config.exigido && config.contexto && d.motivos.some((m) => esAlteracion(m as MotivoCierre))) await confirmarAlteracion(db, config.contexto)
    return false
  }
  if (d.nuncaExportadas.length > 0) await cerrarAjenasNuncaExportadas(db, d.nuncaExportadas)
  if (invalidada()) return false // desde acá hasta publicar no hay ninguna espera
  global[VERIFICADA] = d.verificado ? (d.senal?.instancia ?? null) : undefined
  guardarEstadoApertura(true, [], vigencia)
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
