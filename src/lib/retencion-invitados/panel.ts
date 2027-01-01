// ============================================
// T7-F19-C7 etapa 3 — Lo que ve SuperAdmin de la retención de pedidos invitados
// ============================================
// Sólo lectura, y sólo cantidades, fechas y códigos: ni nombres, destinos, textos, sesiones o correos. De un pedido abierto se informa su
// identificador, el negocio y el estado, para que alguien pueda cerrarlo en su panel. Nada de acá recupera, repone ni levanta un bloqueo: eso
// sigue siendo de la herramienta del operador, con el servicio aislado.
import { Prisma, type PrismaClient } from "@prisma/client"
import { configuracionRegistro } from "@/lib/registro-decisiones/configuracion"
import { saludRegistro, type Alerta } from "@/lib/registro-decisiones/estado"
import { conLimite } from "@/lib/registro-decisiones/limite"
import { leerControl, type Modo, type Plazos } from "./control"
import type { Corrida } from "./ejecutor"
import type { Alcance, Conteo } from "./situacion"

/** Lo mismo que exige la base (M85). */
export const SIMULACION_VALE_MS = 24 * 60 * 60_000
const REGISTRO_MS = 5_000
const ABIERTOS = 20
const HISTORIAL = 30

/** Por qué hoy la base rechazaría encender, o el ejecutor no haría nada. Lo decide la base: esto sólo lo explica antes de intentarlo. */
export type Impedimento =
  | "production"
  | "plazos_incompletos"
  | "sin_simulacion"
  | "simulacion_vencida"
  | "registro_sin_iniciar"
  | "registro_bloqueado"
  | "registro_sin_configurar"

export interface Suceso {
  id: string
  en: string
  por: "superadmin" | "sistema"
  tipo: "modo" | "plazos" | "simulacion" | "corrida"
  motivo: string | null
  /** modo */
  desde?: Modo | null
  modo?: Modo
  /** plazos */
  plazos?: Plazos
  /** simulacion */
  invalida?: Corrida["invalida"]
  /** corrida */
  corrida?: Pick<Corrida, "ejecutadas" | "omitidas" | "fallidas" | "detenida">
}

export interface EstadoRetencion {
  modo: Modo
  version: number
  plazos: Plazos
  actualizadoEn: string | null
  impedimentos: Impedimento[]
  simulacion: { en: string; vence: string; situacion: Conteo; alcance: Alcance | null } | null
  abiertos: { total: number; pedidos: Array<{ id: string; negocio: string; estado: string; creadoEn: string }> }
  incidencias: {
    /** Retenciones en efecto y denuncias que llegaron cuando los datos ya se habían retirado. */
    retencionesTardias: number
    denunciasTardias: number
    /** Fases anunciadas cuyo resultado todavía no consta. */
    fasesSinResultado: number
  }
  registro: {
    entorno: string | null
    iniciadoEn: string | null
    bloqueo: "recuperacion" | "conflicto" | "alteracion" | null
    sinExportar: number
    ultimaCopiaEn: string | null
    /** null: este servidor no usa el registro externo, o no se pudo consultar. */
    ultimoLatidoHaceMs: number | null
    estado: "sin_configurar" | "no_responde" | "consultado"
    alertas: Alerta[]
  }
  historial: Suceso[]
}

const iso = (d: Date | null) => d?.toISOString() ?? null
function leer(detalle: string): Record<string, unknown> {
  try { const x: unknown = JSON.parse(detalle); return x && typeof x === "object" ? (x as Record<string, unknown>) : {} } catch { return {} }
}
const soloPlazos = (x: Record<string, unknown>): Plazos => {
  const dias = (k: string) => (typeof x[k] === "number" ? x[k] : null)
  return { diasAcceso: dias("diasAcceso"), diasDatos: dias("diasDatos"), diasVinculos: dias("diasVinculos"), diasAuditoria: dias("diasAuditoria"),
    enmascararNegocio: typeof x.enmascararNegocio === "boolean" ? x.enmascararNegocio : null }
}

export async function estadoRetencion(db: PrismaClient, ahora = new Date()): Promise<EstadoRetencion> {
  const [control, registro, [n], pedidos, auditoria, copia] = await Promise.all([
    leerControl(db),
    db.registroControl.findUniqueOrThrow({ where: { id: 1 } }),
    db.$queryRaw<Array<{ abiertos: number; retenciones: number; denuncias: number; fases: number; exportar: number }>>(Prisma.sql`
      SELECT (SELECT count(*)::int FROM "pedidos_invitado" i JOIN "pedidos" p ON p."id" = i."pedidoId"
          WHERE i."desvinculadoEn" IS NULL AND p."estado" NOT IN ('entregado', 'cancelado')) AS "abiertos",
        (SELECT count(*)::int FROM "retenciones_pedido" r JOIN "pedidos_invitado" i ON i."pedidoId" = r."pedidoId" WHERE i."sanitizadoEn" < r."desde"
          AND LEAST(COALESCE(r."resueltaEn", r."hasta"), r."hasta") + INTERVAL '30 days' > "fn_c3_ahora_utc"()) AS "retenciones",
        (SELECT count(*)::int FROM "denuncias" d JOIN "pedidos_invitado" i ON i."pedidoId" = d."pedidoId" WHERE i."sanitizadoEn" < d."fecha") AS "denuncias",
        (SELECT count(*)::int FROM "intenciones_decision" WHERE "cerradaEn" IS NULL AND "tipo" LIKE 'fase\\_%') AS "fases",
        (SELECT count(*)::int FROM "registro_decisiones" WHERE "exportadaEn" IS NULL) AS "exportar"`),
    db.pedido.findMany({
      where: { estado: { notIn: ["entregado", "cancelado"] }, pedidoInvitado: { desvinculadoEn: null } },
      orderBy: [{ fecha: "asc" }, { id: "asc" }], take: ABIERTOS, select: { id: true, negocioNombre: true, estado: true, fecha: true },
    }),
    db.auditLog.findMany({ where: { recurso: "retencion_invitados", recursoId: "1" }, orderBy: [{ fecha: "desc" }, { id: "desc" }], take: HISTORIAL }),
    db.registroCopia.findFirst({ orderBy: { tomadaEn: "desc" }, select: { tomadaEn: true } }),
  ])

  const plazos = soloPlazos(control as unknown as Record<string, unknown>)
  const constancia = control.simulacionAuditoriaId ? await db.auditLog.findUnique({ where: { id: control.simulacionAuditoriaId }, select: { detalle: true } }) : null
  const contado = constancia ? leer(constancia.detalle) : {}
  const simulacion = control.ultimaSimulacionEn && constancia
    ? { en: control.ultimaSimulacionEn.toISOString(), vence: new Date(control.ultimaSimulacionEn.getTime() + SIMULACION_VALE_MS).toISOString(), situacion: (contado.situacion ?? {}) as Conteo, alcance: (contado.alcance ?? null) as Alcance | null }
    : null

  const bloqueo = registro.estado !== "NORMAL" ? "recuperacion" : registro.conflictoEn ? "conflicto" : registro.alteracionEn ? "alteracion" : null
  const config = configuracionRegistro()
  const contexto = config.exigido ? config.contexto : null
  // El almacenamiento puede estar caído: el panel se muestra igual, y dice que no respondió.
  const salud = contexto && registro.iniciadoEn ? await conLimite(REGISTRO_MS, saludRegistro(db, contexto, ahora)).catch(() => null) : null

  const impedimentos: Impedimento[] = []
  if (registro.entorno === "production") impedimentos.push("production")
  if (Object.values(plazos).some((x) => x === null)) impedimentos.push("plazos_incompletos")
  if (!simulacion) impedimentos.push("sin_simulacion")
  else if (Date.parse(simulacion.vence) <= ahora.getTime()) impedimentos.push("simulacion_vencida")
  if (!registro.iniciadoEn) impedimentos.push("registro_sin_iniciar")
  if (bloqueo) impedimentos.push("registro_bloqueado")
  if (!contexto) impedimentos.push("registro_sin_configurar")

  return {
    modo: control.modo as Modo, version: control.version, plazos, actualizadoEn: iso(control.actualizadoEn), impedimentos, simulacion,
    abiertos: { total: n.abiertos, pedidos: pedidos.map((p) => ({ id: p.id, negocio: p.negocioNombre, estado: p.estado, creadoEn: p.fecha.toISOString() })) },
    incidencias: { retencionesTardias: n.retenciones, denunciasTardias: n.denuncias, fasesSinResultado: n.fases },
    registro: {
      entorno: registro.entorno, iniciadoEn: iso(registro.iniciadoEn), bloqueo, sinExportar: n.exportar, ultimaCopiaEn: iso(copia?.tomadaEn ?? null),
      ultimoLatidoHaceMs: salud?.ultimoLatidoHaceMs ?? null, alertas: salud?.alertas ?? [],
      estado: !contexto || !registro.iniciadoEn ? "sin_configurar" : salud ? "consultado" : "no_responde",
    },
    historial: auditoria.flatMap((a) => suceso(a)),
  }
}

/** Sólo los campos previstos: lo que otra versión haya guardado de más no sale. */
function suceso(a: { id: string; fecha: Date; userType: string; accion: string; detalle: string }): Suceso[] {
  const d = leer(a.detalle)
  const comun = { id: a.id, en: a.fecha.toISOString(), por: a.userType === "superadmin" ? "superadmin" as const : "sistema" as const, motivo: typeof d.motivo === "string" ? d.motivo : null }
  const antes = (d.antes ?? {}) as { modo?: Modo }
  switch (a.accion) {
    case "retencion_invitados.modo": return [{ ...comun, tipo: "modo", desde: antes.modo ?? null, modo: d.modo as Modo }]
    case "retencion_invitados.plazos": return [{ ...comun, tipo: "plazos", plazos: soloPlazos(d) }]
    case "retencion_invitados.simulacion": return [{ ...comun, tipo: "simulacion", invalida: (d.invalida ?? null) as Corrida["invalida"] }]
    case "retencion_invitados.corrida": {
      const c = d as Partial<Corrida>
      return [{ ...comun, tipo: "corrida", corrida: { ejecutadas: c.ejecutadas ?? {}, omitidas: c.omitidas ?? {}, fallidas: c.fallidas ?? 0, detenida: c.detenida ?? null } }]
    }
    default: return []
  }
}
