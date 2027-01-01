// ============================================
// T7-F19-C7 — ¿El registro externo está íntegro? Alteración confirmada contra simple falta de conexión
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §17.3 y §18.1. Cada motivo de cierre tiene UNA clase, y sólo la ausencia total
// de motivos permite una baja o una vinculación:
//   íntegro          no hay ningún motivo. Lo único que habilita algo irreversible.
//   en recuperación  el registro externo está sano y la base está en RESTAURACION, con pasos por hacer: es lo esperable ahí.
//   sin comprobar    no se pudo leer, o falta configuración para verificar. Se vuelve a probar.
//   incompatible     el registro externo está sano, pero ESTA base no lo refleja: respaldo viejo, un efecto que falta, un conflicto.
//   alterado         se leyó, DOS veces, y no cuenta la misma historia. Se guarda en la base y sólo lo levanta una persona.
import type { PrismaClient } from "@prisma/client"
import { conciliarConElRegistro, evaluarApertura, type MotivoCierre } from "./restauracion"
import { controlRegistro, type ContextoRegistro } from "./registro"

const CONFIRMAR_MS = 2_000

type Clase = "alteracion" | "sin_comprobar" | "incompatible" | "paso_de_recuperacion"

/** Exhaustiva a propósito: un motivo nuevo no compila hasta que alguien decida qué impide. */
export const CLASE_DE_MOTIVO: Readonly<Record<MotivoCierre, Clase>> = {
  FIRMA_INVALIDA: "alteracion", CLAVE_FUERA_DE_TURNO: "alteracion", CLAVE_REVOCADA: "alteracion", ROTACION_INVALIDA: "alteracion",
  SECUENCIA_INCOMPLETA: "alteracion", OBJETO_INVALIDO: "alteracion", CADENA_ROTA: "alteracion", DECISION_REPETIDA: "alteracion",
  INTENCION_AUSENTE: "alteracion", INTENCION_DISTINTA: "alteracion", INTENCION_REPETIDA: "alteracion", INTENCION_PERDIDA: "alteracion",
  REGISTRO_EXTERNO_INCOMPLETO: "alteracion", REGISTRO_DIVERGENTE: "alteracion", LATIDO_FUERA_DE_RANURA: "alteracion", LATIDO_RETROCEDE: "alteracion",
  // Una clave pública que esta versión no conoce no prueba que alguien haya tocado nada.
  REGISTRO_INACCESIBLE: "sin_comprobar", CLAVE_DESCONOCIDA: "sin_comprobar", ENTORNO_DISTINTO: "sin_comprobar",
  REGISTRO_NO_INICIADO: "incompatible", RESPALDO_ANTERIOR_AL_REGISTRO: "incompatible", BASE_ATRASADA: "incompatible", EFECTO_AUSENTE: "incompatible",
  CONFLICTO: "incompatible", REGISTRO_SILENCIOSO: "incompatible",
  // Normales sólo con la base en RESTAURACION; fuera de ahí, tan incompatibles como los de arriba.
  DECISIONES_SIN_REAPLICAR: "paso_de_recuperacion", DECISIONES_SIN_EXPORTAR: "paso_de_recuperacion", INTENCIONES_ABIERTAS: "paso_de_recuperacion",
  VINCULACIONES_SIN_TITULAR: "paso_de_recuperacion", ACCESOS_SIN_CERRAR: "paso_de_recuperacion",
}
export const esAlteracion = (m: MotivoCierre) => CLASE_DE_MOTIVO[m] === "alteracion"

export type Integridad = { estado: "integro" } | { estado: "en_recuperacion" | "sin_comprobar" | "incompatible" | "alterado"; motivos: MotivoCierre[] }

/** El peor gana. */
export function clasificar(motivos: readonly MotivoCierre[], enRestauracion: boolean): Integridad {
  if (motivos.length === 0) return { estado: "integro" }
  const de = (c: Clase) => motivos.filter((m) => CLASE_DE_MOTIVO[m] === c)
  if (de("alteracion").length > 0) return { estado: "alterado", motivos: de("alteracion") }
  if (de("sin_comprobar").length > 0) return { estado: "sin_comprobar", motivos: de("sin_comprobar") }
  if (de("incompatible").length > 0 || !enRestauracion) return { estado: "incompatible", motivos: [...motivos] }
  return { estado: "en_recuperacion", motivos: [...motivos] }
}

async function mirar(db: PrismaClient, reg: ContextoRegistro, completa: boolean): Promise<Integridad> {
  const r = await evaluarApertura(db, reg, { completa })
  return clasificar(r.abrir ? [] : r.motivos, (await controlRegistro(db)).estado === "RESTAURACION")
}

/**
 * Comprueba. Lo que no cierra se confirma con una segunda lectura, que descarta una carrera con otro proceso escribiendo; una
 * alteración, además, se guarda. Para una operación irreversible sólo sirve «integro».
 */
export async function comprobarIntegridad(db: PrismaClient, reg: ContextoRegistro, p: { completa?: boolean } = {}): Promise<Integridad> {
  const primera = await mirar(db, reg, p.completa === true)
  if (primera.estado === "alterado") return confirmarAlteracion(db, reg)
  if (primera.estado !== "incompatible") return primera
  await new Promise((r) => setTimeout(r, CONFIRMAR_MS))
  const segunda = await mirar(db, reg, p.completa === true)
  return segunda.estado === "alterado" ? confirmarAlteracion(db, reg) : segunda
}

/**
 * Segunda lectura, un momento después: descarta una carrera con otro proceso que estuviera escribiendo. Si se repite, queda
 * bloqueado en la base: ni un reinicio ni otro proceso lo olvidan, y la propia base rechaza las decisiones irreversibles (M87).
 */
export async function confirmarAlteracion(db: PrismaClient, reg: ContextoRegistro): Promise<Integridad> {
  await new Promise((r) => setTimeout(r, CONFIRMAR_MS))
  const segunda = await mirar(db, reg, true)
  if (segunda.estado !== "alterado") return segunda
  const { count } = await db.registroControl.updateMany({
    where: { id: 1, iniciadoEn: { not: null }, alteracionEn: null }, data: { alteracionEn: new Date(), alteracionMotivos: segunda.motivos.join(",") },
  })
  if (count === 1) console.error("[Registro] ALTERACIÓN CONFIRMADA. Se suspenden las operaciones irreversibles:", segunda.motivos.join(", "))
  return segunda
}

/**
 * La persona corrigió el registro externo. Se levanta sólo si la lectura completa ahora cierra: nada pendiente, o nada más que los
 * pasos de una recuperación en curso. Con una base incompatible NO: que afuera esté sano no hace segura a esta base.
 * Antes, lo que se haya repuesto y esta base no sepa: al levantar se asienta en la cadena, y después ya nadie lo buscaría.
 */
export async function levantarBloqueo(db: PrismaClient, reg: ContextoRegistro, persona: string): Promise<Integridad> {
  const i = await mirar(db, reg, true)
  if (i.estado === "integro" || i.estado === "en_recuperacion") {
    await conciliarConElRegistro(db, reg)
    await db.registroControl.updateMany({ where: { id: 1, alteracionEn: { not: null } }, data: { alteracionEn: null, alteracionMotivos: null, alteracionResueltaPor: persona } })
  }
  return i
}
