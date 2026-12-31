// ============================================
// T7-F19-C7 — Trabajo de fondo del registro, dentro del proceso del servidor
// ============================================
// Lo inicia src/instrumentation.ts. Cada vuelta es corta y no se superpone con otra del mismo proceso; dos procesos sobre la misma
// base tampoco se estorban (exportación idempotente, latido por ranura, solicitudes con candado).
import { db } from "@/lib/db"
import { finalizarMensajesDeCuentasEliminadas } from "@/lib/adjuntos-chat/limpieza"
import { procesarSolicitudesDeBaja } from "@/lib/baja-cuenta"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { notifySuperadmins } from "@/lib/superadmin-notifications"
import { invalidarApertura, revisarApertura } from "./apertura"
import { configuracionRegistro } from "./configuracion"
import { estadoApertura, guardarEstadoApertura } from "@/lib/apertura-estado"
import { saludRegistro, type Alerta } from "./estado"
import { ranuraDe } from "./formato"
import { comprobarIntegridad, type Integridad } from "./integridad"
import { emitirLatido } from "./latidos"
import { controlRegistro, sincronizarRegistro, type ContextoRegistro } from "./registro"

/** Cada cuánto se mira la base con el servicio abierto, y cada cuánto si se cerró por no poder llegar a ella. */
export const VIGILANCIA_MS = 15_000
const REINTENTO_MS = 3_000
const TRABAJO_MS = 60_000
const REPETIR_ALERTA_MS = 60 * 60_000
const VERIFICACION_COMPLETA_MS = 24 * 60 * 60_000

const TEXTO: Record<Alerta, string> = {
  LATIDO_ATRASADO: "El registro externo no recibe señales hace más de 15 minutos.",
  REGISTRO_INACCESIBLE: "No se puede acceder al registro externo.",
  DECISIONES_SIN_EXPORTAR: "Hay decisiones sin exportar hace más de 15 minutos.",
  BAJAS_DEMORADAS: "Hay bajas de cuenta pendientes hace más de 15 minutos.",
  BAJAS_EN_REVISION: "Hay bajas de cuenta que necesitan revisión.",
  EVIDENCIA_VENCIDA: "Quedó contenido de una retención terminada sin borrar.",
  COPIA_ATRASADA: "Falta la copia diaria del registro externo.",
  BASE_SIN_DURABILIDAD: "La base está configurada de una forma que puede perder datos ya confirmados.",
  CONFLICTO: "Dos bases escribieron el mismo registro.",
  REGISTRO_ALTERADO: "El registro externo fue alterado o perdió datos. Las bajas y vinculaciones quedaron suspendidas hasta que alguien lo resuelva.",
}
const avisadas = new Map<Alerta, number>()

/** Registro del servidor y aviso a SuperAdmin, una vez por hora mientras dure cada alerta. Sólo cantidades. */
export async function avisarAlertas(alertas: Alerta[], cantidades: object, ahora = Date.now()): Promise<Alerta[]> {
  for (const a of avisadas.keys()) if (!alertas.includes(a)) avisadas.delete(a)
  const nuevas = alertas.filter((a) => (avisadas.get(a) ?? -Infinity) <= ahora - REPETIR_ALERTA_MS)
  if (nuevas.length === 0) return []
  console.error("[Registro] ALERTA", { alertas: nuevas, ...cantidades })
  for (const a of nuevas) avisadas.set(a, ahora)
  try {
    await db.$transaction(async (tx) => {
      for (const a of nuevas) await notifySuperadmins(tx, { tipo: "general", titulo: "Registro de decisiones", cuerpo: TEXTO[a], datos: { alerta: a } })
    })
  } catch (error) {
    console.error("[Registro] No se pudo avisar a SuperAdmin:", safeErrorForLog(error))
  }
  return nuevas
}

async function paso(nombre: string, fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch (error) {
    console.error(`[Registro] Falló ${nombre}:`, safeErrorForLog(error))
  }
}

let ultimaRanura = ""
let verificadoEn = -Infinity

/**
 * Una vuelta completa, con el servicio abierto y el registro configurado. Primero se comprueba la integridad; lo que escribe viene
 * después, y sólo si está íntegro. Cada paso está aislado de los demás.
 */
export async function trabajarRegistro(reg: ContextoRegistro, momento?: Date): Promise<void> {
  const ahora = momento ?? new Date()
  const ranura = ranuraDe(ahora)
  let integridad = "sin_comprobar" as Integridad["estado"]
  await paso("la comprobación", async () => {
    const c = await controlRegistro(db)
    if (c.alteracionEn || c.conflictoEn) { integridad = "alterado"; return }
    // En cada ranura, lo nuevo; una vez por día, todo. Entre ranuras vale la anterior: cada baja lo comprueba por su cuenta.
    const completa = ahora.getTime() - verificadoEn >= VERIFICACION_COMPLETA_MS
    if (ranura === ultimaRanura && !completa) { integridad = "integro"; return }
    const i = await comprobarIntegridad(db, reg, { completa })
    integridad = i.estado
    // Un respaldo viejo o un dato que volvió: con esta base no se habría abierto, así que tampoco se sigue.
    if (i.estado === "incompatible") invalidarApertura(i.motivos)
    if (completa && integridad !== "sin_comprobar") verificadoEn = ahora.getTime()
  })
  if (integridad === "integro") {
    await paso("la exportación", () => sincronizarRegistro(db, reg))
    if (ranura !== ultimaRanura) await paso("el latido", async () => { await emitirLatido(db, reg, momento); ultimaRanura = ranura })
    await paso("las bajas", () => procesarSolicitudesDeBaja(db, reg))
  }
  await paso("las alertas", async () => {
    const { alertas, ...cantidades } = await saludRegistro(db, reg, ahora)
    // Lo que venció se borra acá mismo: no depende de que alguien haya programado el mantenimiento en este entorno.
    if (cantidades.evidenciaVencida > 0) await finalizarMensajesDeCuentasEliminadas()
    await avisarAlertas(alertas, cantidades, ahora.getTime())
  })
}

/** Repite sin superponerse: la próxima se programa cuando termina la anterior. */
function repetir(nombre: string, fn: () => Promise<number>) {
  const correr = async () => {
    let espera = VIGILANCIA_MS
    try { espera = await fn() } catch (error) { console.error(`[Registro] Falló ${nombre}:`, safeErrorForLog(error)) }
    setTimeout(() => void correr(), espera).unref?.()
  }
  return correr
}

const INICIADO = Symbol.for("deligo.registro.trabajador")

/**
 * Dos ciclos independientes: la vigilancia de la apertura nunca espera al trabajo del registro, que habla con el almacenamiento y
 * puede demorarse. Si la propia vigilancia se trabara, la apertura vence sola (VIGENCIA_MS).
 */
export async function iniciarControlDeApertura(): Promise<void> {
  const global = globalThis as unknown as Record<symbol, boolean | undefined>
  if (global[INICIADO]) return
  global[INICIADO] = true
  // Con el registro exigido, la primera verificación puede tardar (lee el almacenamiento). No se espera: el servicio nace cerrado y
  // el proceso ya puede contestar que está vivo. Sin exigirlo sólo mira la base, con tope de segundos, y sí se espera.
  const { exigido } = configuracionRegistro()
  if (exigido) guardarEstadoApertura(false, ["VERIFICANDO"])
  const primera = repetir("la vigilancia", async () => {
    await revisarApertura(db)
    return estadoApertura()?.motivos.some((m) => m === "BASE_INACCESIBLE" || m === "VERIFICANDO") ? REINTENTO_MS : VIGILANCIA_MS
  })()
  if (!exigido) await primera
  void repetir("el trabajo", async () => {
    const config = configuracionRegistro()
    if (!config.exigido || !config.contexto || !estadoApertura()?.abierto) return VIGILANCIA_MS
    await trabajarRegistro(config.contexto)
    return TRABAJO_MS
  })()
}
