// ============================================
// T7-F19-C7 — ¿El registro externo está íntegro? Alteración confirmada contra simple falta de conexión
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §17.3. Tres resultados posibles, con consecuencias distintas:
//   íntegro         se sigue.
//   sin comprobar   no se pudo leer, o falta configuración para verificar. No se ejecuta nada irreversible; se vuelve a probar.
//   alterado        se leyó, DOS veces, y no cuenta la misma historia. Se guarda en la base y sólo lo levanta una persona.
import type { PrismaClient } from "@prisma/client"
import { evaluarApertura, type MotivoCierre } from "./restauracion"
import type { ContextoRegistro } from "./registro"

const CONFIRMAR_MS = 2_000

/**
 * Los demás motivos no son una alteración: falta de conexión, una base atrasada, operaciones por resolver o un problema propio de
 * configuración (una clave pública que esta versión no conoce no prueba que alguien haya tocado nada).
 */
const ALTERACIONES: ReadonlySet<MotivoCierre> = new Set<MotivoCierre>([
  "FIRMA_INVALIDA", "CLAVE_FUERA_DE_TURNO", "CLAVE_REVOCADA", "ROTACION_INVALIDA", "SECUENCIA_INCOMPLETA", "OBJETO_INVALIDO", "CADENA_ROTA",
  "DECISION_REPETIDA", "INTENCION_AUSENTE", "INTENCION_DISTINTA", "INTENCION_REPETIDA", "INTENCION_PERDIDA", "REGISTRO_EXTERNO_INCOMPLETO",
  "REGISTRO_DIVERGENTE", "LATIDO_FUERA_DE_RANURA", "LATIDO_RETROCEDE",
])
const SIN_COMPROBAR: ReadonlySet<MotivoCierre> = new Set<MotivoCierre>(["REGISTRO_INACCESIBLE", "CLAVE_DESCONOCIDA", "ENTORNO_DISTINTO"])
export const esAlteracion = (m: MotivoCierre) => ALTERACIONES.has(m)

export type Integridad = { estado: "integro" } | { estado: "sin_comprobar" | "alterado"; motivos: MotivoCierre[] }

const mirar = async (db: PrismaClient, reg: ContextoRegistro, completa: boolean): Promise<Integridad> => {
  const r = await evaluarApertura(db, reg, { completa })
  if (r.abrir) return { estado: "integro" }
  const alteraciones = r.motivos.filter(esAlteracion)
  if (alteraciones.length > 0) return { estado: "alterado", motivos: alteraciones }
  const faltas = r.motivos.filter((m) => SIN_COMPROBAR.has(m))
  return faltas.length > 0 ? { estado: "sin_comprobar", motivos: faltas } : { estado: "integro" }
}

/** Comprueba y, si hay una alteración, la confirma con una segunda lectura completa antes de bloquear. */
export async function comprobarIntegridad(db: PrismaClient, reg: ContextoRegistro, p: { completa?: boolean } = {}): Promise<Integridad> {
  const primera = await mirar(db, reg, p.completa === true)
  return primera.estado === "alterado" ? confirmarAlteracion(db, reg) : primera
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

/** La persona corrigió el registro externo. Sólo se levanta si la lectura completa ahora cierra. */
export async function levantarBloqueo(db: PrismaClient, reg: ContextoRegistro, persona: string): Promise<Integridad> {
  const i = await mirar(db, reg, true)
  if (i.estado === "integro") await db.registroControl.updateMany({ where: { id: 1, alteracionEn: { not: null } }, data: { alteracionEn: null, alteracionMotivos: null, alteracionResueltaPor: persona } })
  return i
}
