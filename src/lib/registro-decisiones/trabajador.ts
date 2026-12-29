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
import { revisarApertura } from "./apertura"
import { configuracionRegistro } from "./configuracion"
import { saludRegistro, type Alerta } from "./estado"
import { ranuraDe } from "./formato"
import { emitirLatido } from "./latidos"
import { sincronizarRegistro, type ContextoRegistro } from "./registro"
import { evaluarApertura } from "./restauracion"

export const VUELTA_MS = 15_000
const REPETIR_ALERTA_MS = 60 * 60_000
const VERIFICACION_COMPLETA_MS = 24 * 60 * 60_000

const TEXTO: Record<Alerta, string> = {
  LATIDO_ATRASADO: "El registro externo no recibe señales hace más de 15 minutos.",
  REGISTRO_INACCESIBLE: "No se puede acceder al registro externo.",
  DECISIONES_SIN_EXPORTAR: "Hay decisiones sin exportar hace más de 15 minutos.",
  BAJAS_DEMORADAS: "Hay bajas de cuenta pendientes hace más de 15 minutos.",
  BAJAS_EN_REVISION: "Hay bajas de cuenta que necesitan revisión.",
  EVIDENCIA_VENCIDA: "Quedó contenido de una retención terminada sin borrar.",
  CONFLICTO: "Dos bases escribieron el mismo registro.",
  REGISTRO_ALTERADO: "La verificación completa del registro externo encontró diferencias.",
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
let ultimaVuelta = 0
let verificadoEn = -Infinity
let alterado = false

/** Una vuelta completa, con el servicio abierto y el registro configurado. Cada paso está aislado de los demás. */
export async function trabajarRegistro(reg: ContextoRegistro, ahora = new Date()): Promise<void> {
  await paso("la exportación", () => sincronizarRegistro(db, reg))
  const ranura = ranuraDe(ahora)
  if (ranura !== ultimaRanura) {
    await paso("el latido", async () => { await emitirLatido(db, reg, ahora); ultimaRanura = ranura })
  }
  await paso("las bajas", () => procesarSolicitudesDeBaja(db, reg))
  // El arranque lee sólo lo nuevo: una vez por día se relee todo. Una diferencia avisa; no cierra un servicio que está sano.
  if (ahora.getTime() - verificadoEn >= VERIFICACION_COMPLETA_MS) {
    await paso("la verificación completa", async () => {
      const r = await evaluarApertura(db, reg, { completa: true })
      if (!r.abrir && r.motivos.includes("REGISTRO_INACCESIBLE")) return // se repite en la próxima vuelta
      alterado = !r.abrir
      if (!r.abrir) console.error("[Registro] Verificación completa:", r.motivos.join(", "))
      verificadoEn = ahora.getTime()
    })
  }
  await paso("las alertas", async () => {
    const { alertas, ...cantidades } = await saludRegistro(db, reg, ahora)
    if (alterado) alertas.push("REGISTRO_ALTERADO")
    // Lo que venció se borra acá mismo: no depende de que alguien haya programado el mantenimiento en este entorno.
    if (cantidades.evidenciaVencida > 0) await finalizarMensajesDeCuentasEliminadas()
    await avisarAlertas(alertas, cantidades, ahora.getTime())
  })
}

let enCurso = false
async function vuelta() {
  if (enCurso) return
  enCurso = true
  try {
    const abierto = await revisarApertura(db)
    const config = configuracionRegistro()
    if (abierto && config.exigido && config.contexto && Date.now() - ultimaVuelta >= 4 * VUELTA_MS) {
      ultimaVuelta = Date.now()
      await trabajarRegistro(config.contexto)
    }
  } catch (error) {
    console.error("[Registro] Falló la vuelta:", safeErrorForLog(error))
  } finally {
    enCurso = false
  }
}

const INICIADO = Symbol.for("deligo.registro.trabajador")
export async function iniciarControlDeApertura(): Promise<void> {
  const global = globalThis as unknown as Record<symbol, boolean | undefined>
  if (global[INICIADO]) return
  global[INICIADO] = true
  await vuelta()
  setInterval(() => void vuelta(), VUELTA_MS).unref?.()
}
