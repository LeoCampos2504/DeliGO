// ============================================
// T7-F19-C7 — Salud del registro y alertas operativas
// ============================================
// Contrato §15.3. Sólo cantidades y antigüedades: nunca identificadores. Estas alertas las emite el propio servidor; las de un
// servidor caído las da `vigia` (scripts/registro/operador.ts), que lee sólo el almacenamiento.
import { Prisma, type PrismaClient } from "@prisma/client"
import { faltasDeDurabilidad } from "./durabilidad"
import { ultimoLatido } from "./latidos"
import type { ContextoRegistro } from "./registro"

export const UMBRAL_ALERTA_MS = 15 * 60_000
/** La copia fuera de línea es diaria: con dos horas de margen. */
export const UMBRAL_COPIA_MS = 26 * 60 * 60_000

export type Alerta =
  | "LATIDO_ATRASADO"
  | "REGISTRO_INACCESIBLE"
  | "DECISIONES_SIN_EXPORTAR"
  | "BAJAS_DEMORADAS"
  | "BAJAS_EN_REVISION"
  | "EVIDENCIA_VENCIDA" // contenido que una retención terminada ya no protege y nadie borró
  | "CONFLICTO"
  | "REGISTRO_ALTERADO" // alteración confirmada: lo irreversible queda suspendido hasta que lo resuelva una persona
  | "COPIA_ATRASADA" // falta la copia cifrada diaria
  | "BASE_SIN_DURABILIDAD" // un corte de PostgreSQL podría perder decisiones ya confirmadas

export interface SaludRegistro {
  ultimoLatidoHaceMs: number | null
  sinExportar: number
  sinExportarHaceMs: number | null
  bajas: { pendientes: number; haceMs: number | null; aConfirmar: number; enRevision: number }
  evidenciaVencida: number
  ultimaCopiaHaceMs: number | null
  alertas: Alerta[]
}

export async function saludRegistro(db: PrismaClient, reg: ContextoRegistro, ahora = new Date()): Promise<SaludRegistro> {
  const alertas: Alerta[] = []
  const [f] = await db.$queryRaw<Array<{
    sinExportar: number; desde: Date | null; pendientes: number; bajaDesde: Date | null; aConfirmar: number; enRevision: number; vencida: number; conflicto: boolean; alteracion: boolean; iniciadoEn: Date | null; copia: Date | null
  }>>(Prisma.sql`
    SELECT (SELECT count(*)::int FROM "registro_decisiones" WHERE "exportadaEn" IS NULL) AS "sinExportar",
      (SELECT min("decididaEn") FROM "registro_decisiones" WHERE "exportadaEn" IS NULL) AS "desde",
      (SELECT count(*)::int FROM "solicitudes_baja_cuenta" WHERE "estado" IN ('PENDIENTE', 'EN_ESPERA')) AS "pendientes",
      (SELECT min("confirmadaEn") FROM "solicitudes_baja_cuenta" WHERE "estado" = 'PENDIENTE') AS "bajaDesde",
      (SELECT count(*)::int FROM "solicitudes_baja_cuenta" WHERE "estado" = 'A_CONFIRMAR') AS "aConfirmar",
      (SELECT count(*)::int FROM "solicitudes_baja_cuenta" WHERE "estado" = 'EN_REVISION') AS "enRevision",
      "fn_rd_evidencia_vencida"(INTERVAL '48 hours')::int AS "vencida", "conflictoEn" IS NOT NULL AS "conflicto",
      "alteracionEn" IS NOT NULL AS "alteracion", "iniciadoEn", (SELECT max("tomadaEn") FROM "registro_copias") AS "copia"
    FROM "registro_control" WHERE "id" = 1`)
  const hace = (d: Date | null) => (d ? Math.max(0, ahora.getTime() - d.getTime()) : null)
  let ultimoLatidoHaceMs: number | null = null
  try {
    const l = await ultimoLatido(reg, ahora)
    if (!l.ok) alertas.push("LATIDO_ATRASADO")
    else {
      ultimoLatidoHaceMs = l.latido ? hace(new Date(l.latido.emitidoEn)) : null
      if ((ultimoLatidoHaceMs ?? hace(f.iniciadoEn) ?? 0) > UMBRAL_ALERTA_MS) alertas.push("LATIDO_ATRASADO")
    }
  } catch {
    alertas.push("REGISTRO_INACCESIBLE")
  }
  if ((hace(f.desde) ?? 0) > UMBRAL_ALERTA_MS) alertas.push("DECISIONES_SIN_EXPORTAR")
  if ((hace(f.bajaDesde) ?? 0) > UMBRAL_ALERTA_MS) alertas.push("BAJAS_DEMORADAS")
  if (f.enRevision > 0) alertas.push("BAJAS_EN_REVISION")
  if (f.vencida > 0) alertas.push("EVIDENCIA_VENCIDA")
  if (f.conflicto) alertas.push("CONFLICTO")
  if (f.alteracion) alertas.push("REGISTRO_ALTERADO")
  if ((hace(f.copia ?? f.iniciadoEn) ?? 0) > UMBRAL_COPIA_MS) alertas.push("COPIA_ATRASADA")
  if ((await faltasDeDurabilidad(db)).length > 0) alertas.push("BASE_SIN_DURABILIDAD")
  return {
    ultimoLatidoHaceMs, sinExportar: f.sinExportar, sinExportarHaceMs: hace(f.desde),
    bajas: { pendientes: f.pendientes, haceMs: hace(f.bajaDesde), aConfirmar: f.aConfirmar, enRevision: f.enRevision }, evidenciaVencida: f.vencida, ultimaCopiaHaceMs: hace(f.copia), alertas,
  }
}
