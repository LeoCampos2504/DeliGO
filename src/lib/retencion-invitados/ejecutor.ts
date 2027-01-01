// ============================================
// T7-F19-C7 — Ejecutor de la retención de pedidos invitados
// ============================================
// Diseño §5.3 y §5.4; contrato §20. Corre dentro del mantenimiento autenticado (/api/chat/cleanup), como un paso aislado.
//   APAGADO     no lee pedidos ni escribe nada.
//   SIMULACION  cuenta, en una transacción de sólo lectura, y deja constancia de la corrida. No toca ningún pedido.
//   ACTIVO      ejecuta: una fase de un pedido por transacción, cada una anunciada antes en el registro externo.
// Dos corridas a la vez se reparten el trabajo: nadie espera un pedido ocupado y todo se vuelve a comprobar con el pedido bloqueado.
// Un corte deja cada pedido terminado o intacto, y la corrida siguiente continúa. En los registros sólo van cantidades.
import { Prisma, type PrismaClient } from "@prisma/client"
import { safeErrorForLog } from "@/lib/log-safe-error"
import { configuracionRegistro } from "@/lib/registro-decisiones/configuracion"
import { comprobarIntegridad } from "@/lib/registro-decisiones/integridad"
import { conLimite } from "@/lib/registro-decisiones/limite"
import { conAnuncio, RegistroNoDisponibleError } from "@/lib/registro-decisiones/operacion"
import { anularIntencion, controlRegistro, usarIntencion } from "@/lib/registro-decisiones/registro"
import { leerControl, type Modo } from "./control"
import { aplicarFase, bloquearPedidoInvitado, FASES, type Fase, type Tx } from "./fases"
import { contarSituaciones, pedidosListos, situacionDe, type Alcance, type Conteo, type Motivo } from "./situacion"

/** Fases por corrida, y tiempo total. Lo que no entra queda para la próxima. */
export const LOTE_FASES = 256
export const CORRIDA_MS = 25_000
/** Límite de cada transacción. Al vencer se revierte entera. */
export const TRANSACCION_MS = 10_000
const INTEGRIDAD_MS = 60_000
/** Una intención propia más vieja que esto quedó de un proceso que se cortó: ninguna transacción dura tanto. */
const HUERFANA_MS = 10 * 60_000

export type Detenida =
  | "registro_apagado" // ACTIVO, pero este proceso no tiene el registro configurado
  | "registro_no_disponible"
  | "registro_no_integro"
  | "apagada" // alguien apagó la retención durante la corrida
  | "tiempo"
  | "limite"

export type SimulacionInvalida =
  | "plazos_incompletos"
  | "configuracion_cambiada" // alguien tocó los plazos mientras se contaba, aunque después los haya dejado igual
  | "fuera_de_simulacion" // alguien cambió el modo mientras se contaba

export interface Corrida {
  modo: Modo
  /** Sólo en SIMULACION. `alcance`: pedidos que pasarían por cada fase al encender. `invalida`: por qué no sirve para encender; null si sirve. */
  situacion?: Conteo
  alcance?: Alcance
  invalida?: SimulacionInvalida | null
  /** Sólo en ACTIVO. */
  ejecutadas?: Partial<Record<Fase, number>>
  omitidas?: Partial<Record<Motivo | "ocupado" | "ya_hecha", number>>
  fallidas?: number
  detenida?: Detenida | null
}

class Omitida extends Error {
  constructor(readonly motivo: Motivo | "ocupado" | "ya_hecha" | "apagada") { super("RETENCION_OMITIDA") }
}

/** Sólo para pruebas: cortar en un punto exacto de la transacción, o no esperar para cerrar una intención abandonada. */
export interface Ganchos { antesDeConfirmar?: (tx: Tx, pedidoId: string, fase: Fase) => Promise<void>; huerfanaMs?: number }

const auditar = (db: PrismaClient | Tx, accion: string, detalle: object, persona?: string) =>
  db.auditLog.create({ data: { userId: persona ?? "sistema", userType: persona ? "superadmin" : "sistema", accion, recurso: "retencion_invitados", recursoId: "1", detalle: JSON.stringify(detalle) } })

export async function correrRetencionInvitados(db: PrismaClient, p: { lote?: number; corridaMs?: number; ganchos?: Ganchos } = {}): Promise<Corrida> {
  const control = await leerControl(db)
  const modo = control.modo as Modo
  if (modo === "SIMULACION") return simularRetencion(db)
  if (modo === "ACTIVO") return ejecutar(db, { lote: p.lote ?? LOTE_FASES, corridaMs: p.corridaMs ?? CORRIDA_MS, ganchos: p.ganchos })
  return { modo: "APAGADO" }
}

/**
 * Cuenta y deja constancia. No toca ningún pedido. Vale para encender sólo si la configuración sigue siendo la MISMA VERSIÓN que se contó: la
 * comprobación, la constancia y la marca van en una transacción, y la base rechaza una marca sin su constancia (M91).
 * `persona`: quién la pidió desde el panel; sin ella es la del mantenimiento diario.
 */
export async function simularRetencion(db: PrismaClient, persona?: string): Promise<Corrida> {
  const { control, conteo: situacion, alcance } = await contarSituaciones(db)
  const { version, diasAcceso, diasDatos, diasVinculos, diasAuditoria, enmascararNegocio } = control
  const plazos = { diasAcceso, diasDatos, diasVinculos, diasAuditoria, enmascararNegocio }
  return db.$transaction(async (tx) => {
    const [ahora] = await tx.$queryRaw<Array<{ modo: Modo; version: number }>>(Prisma.sql`SELECT "modo", "version" FROM "retencion_invitados_control" WHERE "id" = 1 FOR UPDATE`)
    const invalida: SimulacionInvalida | null = Object.values(plazos).some((x) => x === null) ? "plazos_incompletos"
      : ahora.version !== version ? "configuracion_cambiada" : ahora.modo !== "SIMULACION" ? "fuera_de_simulacion" : null
    const constancia = await auditar(tx, "retencion_invitados.simulacion", { valida: invalida === null, invalida, version, plazos, situacion, alcance }, persona)
    if (invalida === null) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "retencion_invitados_control" SET "ultimaSimulacionEn" = "fn_c3_ahora_utc"(), "simulacionVersion" = ${version}::int, "simulacionAuditoriaId" = ${constancia.id}
        WHERE "id" = 1`)
    }
    return { modo: ahora.modo, situacion, alcance, invalida }
  }, { timeout: 20_000 })
}

async function ejecutar(db: PrismaClient, p: { lote: number; corridaMs: number; ganchos?: Ganchos }): Promise<Corrida> {
  const ejecutadas: Partial<Record<Fase, number>> = {}
  const omitidas: NonNullable<Corrida["omitidas"]> = {}
  let fallidas = 0
  const terminar = async (detenida: Detenida | null): Promise<Corrida> => {
    const r = { ejecutadas, omitidas, fallidas, detenida }
    // Sin nada que contar no se escribe: el mantenimiento corre todos los días.
    if (Object.keys(ejecutadas).length > 0 || Object.keys(omitidas).length > 0 || fallidas > 0 || (detenida !== null && detenida !== "limite")) {
      await auditar(db, "retencion_invitados.corrida", r)
    }
    return { modo: "ACTIVO", ...r }
  }

  const config = configuracionRegistro()
  if (!config.exigido) return terminar("registro_apagado")
  if (!config.contexto) return terminar("registro_no_disponible")
  // Una fase no tiene vuelta atrás: sólo con el registro íntegro y esta base al día. Se relee ENTERO: la lectura rápida no ve una
  // alteración al principio de la cadena, y acá es una vez por corrida. Un bloqueo posterior lo rechaza la base en cada transacción (M88).
  const registro = await controlRegistro(db)
  if (registro.alteracionEn || registro.conflictoEn) return terminar("registro_no_integro")
  const integridad = await conLimite(INTEGRIDAD_MS, comprobarIntegridad(db, config.contexto, { completa: true })).catch(() => null)
  if (!integridad || integridad.estado === "sin_comprobar") return terminar("registro_no_disponible")
  if (integridad.estado !== "integro") return terminar("registro_no_integro")
  await cerrarHuerfanas(db, p.ganchos?.huerfanaMs ?? HUERFANA_MS)

  const limite = Date.now() + p.corridaMs
  const intentados = new Set<string>()
  let hechas = 0
  while (hechas < p.lote) {
    const listos = await pedidosListos(db, Math.min(50, p.lote - hechas), [...intentados])
    if (listos.length === 0) return terminar(null)
    for (const { pedidoId, fase } of listos) {
      if (Date.now() >= limite) return terminar("tiempo")
      try {
        await ejecutarFase(db, pedidoId, fase, p.ganchos)
        ejecutadas[fase] = (ejecutadas[fase] ?? 0) + 1
        hechas++ // si ya le toca la siguiente, vuelve a aparecer en la próxima consulta
      } catch (error) {
        if (error instanceof RegistroNoDisponibleError) return terminar("registro_no_disponible")
        if (error instanceof Omitida && error.motivo === "apagada") return terminar("apagada")
        intentados.add(pedidoId)
        if (error instanceof Omitida) {
          const motivo = error.motivo as Exclude<typeof error.motivo, "apagada">
          omitidas[motivo] = (omitidas[motivo] ?? 0) + 1
          continue
        }
        fallidas++
        console.error("[Retención] Una fase no se pudo completar y se revirtió:", { fase, codigo: codigoPropio(error), ...safeErrorForLog(error) })
      }
    }
  }
  return terminar("limite")
}

/** Anunciar, ejecutar y cerrar UNA fase de UN pedido. Lanza Omitida si, con el pedido bloqueado, ya no corresponde. */
async function ejecutarFase(db: PrismaClient, pedidoId: string, fase: Fase, ganchos?: Ganchos): Promise<void> {
  const opciones = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5_000, timeout: TRANSACCION_MS }
  // Primero se mira si se puede, bajo bloqueo y sin anunciar: lo anunciado queda para siempre en el registro externo.
  await db.$transaction((tx) => tomar(tx, pedidoId, fase), opciones)
  await conAnuncio(db, fase, pedidoId, (intencion) => db.$transaction(async (tx) => {
    if (intencion) await usarIntencion(tx, intencion)
    const { enmascararNegocio } = await tomar(tx, pedidoId, fase)
    await aplicarFase(tx, pedidoId, fase, { enmascararNegocio })
    await ganchos?.antesDeConfirmar?.(tx, pedidoId, fase)
  }, opciones))
}

async function tomar(tx: Tx, pedidoId: string, fase: Fase): Promise<{ enmascararNegocio: boolean }> {
  // Ninguna espera larga: un pedido ocupado queda para la próxima corrida.
  await tx.$executeRaw(Prisma.sql`SELECT set_config('lock_timeout', '3000', true), set_config('statement_timeout', '8000', true)`)
  if ((await bloquearPedidoInvitado(tx, pedidoId)) === "ocupado") throw new Omitida("ocupado")
  const s = await situacionDe(tx, pedidoId)
  if (s && s.modo !== "ACTIVO") throw new Omitida("apagada")
  if (!s || s.fase !== fase) throw new Omitida("ya_hecha")
  if (s.motivo !== "lista") throw new Omitida(s.motivo)
  return { enmascararNegocio: s.enmascararNegocio === true }
}

/**
 * Un proceso que se cortó después de anunciar deja su intención abierta. La base sólo acepta cerrarla si este PostgreSQL es el mismo,
 * sin interrupciones, que la guardó: entonces consta que no se ejecutó. Las demás son inciertas y las resuelve una persona.
 */
async function cerrarHuerfanas(db: PrismaClient, edadMs: number): Promise<void> {
  const viejas = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "intenciones_decision" WHERE "cerradaEn" IS NULL AND "tipo" IN (${Prisma.join([...FASES])})
      AND "instancia" IS NOT DISTINCT FROM "fn_rd_instancia"() AND "creadaEn" < "fn_c3_ahora_utc"() - make_interval(secs => ${edadMs / 1000}::int) LIMIT 100`)
  for (const { id } of viejas) await anularIntencion(db, id)
}

function codigoPropio(error: unknown): string | undefined {
  const x = error as { message?: unknown; meta?: unknown }
  return `${String(x?.message ?? "")} ${JSON.stringify(x?.meta ?? {})}`.match(/DELIGO_[A-Z0-9]+_[A-Z_]+/g)?.at(-1)
}
