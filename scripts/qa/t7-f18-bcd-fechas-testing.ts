import { createHash, randomUUID } from "node:crypto"
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path"
import { PrismaClient, type Prisma } from "@prisma/client"
import { z } from "zod"
import { ACCION_MODO_COBERTURA } from "../../src/lib/cobertura-servicio"
import { PLATFORM_CONFIG_KEY } from "../../src/lib/platform-settings"

export const PROYECTO = "49d4d9c7-d095-4002-834e-247198c6b6b9"
export const TESTING = "f37d0c49-b737-49e8-be89-a00c13734fae"
export const PRODUCTION = "f96adff2-4496-47e8-9d3d-f8fa78b855fc"
export const POSTGRES = "4271f29d-b1e9-4f9c-9896-39e82ac3f494"
const PROXY_TESTING = "reseau.proxy.rlwy.net:36244"
const PUERTO_POSTGRES = 5432
const DIA = 86_400_000
const USUARIO_QA = "qa:t7-f18-bcd:fechas-testing"
const MIGRACION = "20261203120000_t7_f18_bcd_cobertura_comercial"
const slugQa = z.string().regex(/^qa-t7-f18-[a-z0-9]+(?:-[a-z0-9]+)*$/)
const iso = z.iso.datetime({ precision: 3 })
const identidadSchema = z.object({ sistema: z.string().regex(/^\d+$/), oid: z.string().regex(/^\d+$/), base: z.string().min(1) }).strict()
const planSchema = z.object({
  version: z.literal(1),
  proyecto: z.literal(PROYECTO),
  entorno: z.literal(TESTING),
  servicio: z.literal(POSTGRES),
  identidad: identidadSchema,
  plataformaId: z.string().min(1),
  modo: z.literal("OBSERVE"),
  negocioId: z.string().min(1),
  slug: slugQa,
  original: z.object({ inicio: iso, alta: iso }).strict(),
  simulado: z.object({ inicio: iso, alta: iso }).strict(),
  primeraTransicion: z.object({ id: z.string().min(1), fecha: iso }).strict(),
  auditoriaIds: z.tuple([z.uuid(), z.uuid()]),
}).strict()

type Identidad = z.infer<typeof identidadSchema>
type Plan = z.infer<typeof planSchema>
class QaError extends Error {}

// Conexión obtenida por el operador con Railway CLI apuntando explícitamente
// al proyecto, entorno y servicio. El proxy se verificó por metadatos de Railway
// y se fija aquí con su puerto, independientemente de las variables recibidas.
export function destinoTesting(env: Record<string, string | undefined>): { url: string; base: string } {
  if (env.RAILWAY_ENVIRONMENT_ID === PRODUCTION ||
      env.RAILWAY_PROJECT_ID !== PROYECTO || env.RAILWAY_ENVIRONMENT_ID !== TESTING ||
      env.RAILWAY_SERVICE_ID !== POSTGRES) {
    throw new QaError("Identidad Railway incompleta o distinta de Postgres en TESTING.")
  }
  let url: URL
  try {
    url = new URL(env.DATABASE_PUBLIC_URL ?? "")
  } catch {
    throw new QaError("No se obtuvo una URL de Postgres de TESTING.")
  }
  const base = env.PGDATABASE
  if (!["postgresql:", "postgres:"].includes(url.protocol) ||
      url.host !== PROXY_TESTING || !base || !/^[\w-]+$/.test(base) || url.pathname !== `/${base}` ||
      !url.username || !url.password || url.search || url.hash) {
    throw new QaError("La conexión no coincide con el proxy y la base autorizados de TESTING.")
  }
  url.searchParams.set("schema", "public")
  url.searchParams.set("sslmode", "require")
  url.searchParams.set("connect_timeout", "5")
  return { url: url.toString(), base }
}

async function identificarBase(tx: Prisma.TransactionClient, base: string, puerto: number): Promise<Identidad> {
  const [fila] = await tx.$queryRaw<Array<Identidad & { puerto: number; esquema: string; replica: boolean }>>`
    SELECT system_identifier::text AS sistema, d.oid::text AS oid, current_database() AS base,
           inet_server_port() AS puerto, current_schema() AS esquema, pg_is_in_recovery() AS replica
    FROM pg_control_system(), pg_database d WHERE d.datname = current_database()
  `
  if (!fila || fila.base !== base || fila.puerto !== puerto || fila.esquema !== "public" || fila.replica) {
    throw new QaError("La identidad efectiva de PostgreSQL es inesperada o la base es una réplica.")
  }
  const [migracion] = await tx.$queryRaw<Array<{ aplicada: boolean }>>`
    SELECT EXISTS (SELECT 1 FROM "_prisma_migrations"
      WHERE migration_name = ${MIGRACION} AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS aplicada
  `
  if (!migracion?.aplicada) throw new QaError("La migración 74 no figura aplicada.")
  return { sistema: fila.sistema, oid: fila.oid, base: fila.base }
}

async function estado(tx: Prisma.TransactionClient, slug: string, escritura: boolean) {
  if (escritura) {
    // Mismo orden que la compuerta: plataforma antes que negocio.
    await tx.$queryRaw`SELECT id FROM config_plataforma WHERE clave = ${PLATFORM_CONFIG_KEY} FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM negocios WHERE slug = ${slug} FOR UPDATE`
  }
  const plataforma = await tx.configPlataforma.findUnique({
    where: { clave: PLATFORM_CONFIG_KEY },
    select: { id: true, coberturaModo: true, coberturaAdaptacionInicio: true },
  })
  const negocio = await tx.negocio.findUnique({
    where: { slug },
    select: { id: true, createdAt: true, ubicacionCalibradaEn: true },
  })
  if (plataforma?.coberturaModo !== "OBSERVE" || !plataforma.coberturaAdaptacionInicio) {
    throw new QaError("Activá OBSERVE mediante el SuperAdmin antes de preparar, aplicar o restaurar.")
  }
  if (!negocio) throw new QaError("No se encontró el negocio ficticio de QA.")
  return {
    plataformaId: plataforma.id,
    negocioId: negocio.id,
    confirmado: negocio.ubicacionCalibradaEn !== null,
    fecha: { inicio: plataforma.coberturaAdaptacionInicio.toISOString(), alta: negocio.createdAt.toISOString() },
  }
}

function primeraTransicion(tx: Prisma.TransactionClient) {
  return tx.auditLog.findFirst({
    where: { accion: ACCION_MODO_COBERTURA, userId: { not: USUARIO_QA } },
    orderBy: [{ fecha: "asc" }, { id: "asc" }],
    select: { id: true, fecha: true, detalle: true },
  })
}

export async function prepararPlan(db: PrismaClient, base: string, puerto: number, slug: string): Promise<Plan> {
  if (!slugQa.safeParse(slug).success) throw new QaError("Usá el slug exacto de un negocio ficticio qa-t7-f18-….")
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`
    const identidad = await identificarBase(tx, base, puerto)
    const original = await estado(tx, slug, false)
    if (original.confirmado) throw new QaError("El negocio ficticio debe estar sin ubicación confirmada.")
    const primera = await primeraTransicion(tx)
    if (!primera || !esPrimeraActivacion(primera.detalle)) throw new QaError("No se pudo verificar la primera activación de OBSERVE.")
    const fecha = new Date(Date.now() - 15 * DIA).toISOString()
    return {
      version: 1, proyecto: PROYECTO, entorno: TESTING, servicio: POSTGRES, identidad,
      plataformaId: original.plataformaId, negocioId: original.negocioId, slug, modo: "OBSERVE",
      original: original.fecha,
      simulado: { inicio: [fecha, original.fecha.inicio].sort()[0], alta: [fecha, original.fecha.alta].sort()[0] },
      primeraTransicion: { id: primera.id, fecha: primera.fecha.toISOString() },
      auditoriaIds: [randomUUID(), randomUUID()],
    }
  })
}

function esPrimeraActivacion(detalle: string): boolean {
  try {
    const d = JSON.parse(detalle)
    return d?.desde === "OFF" && d?.hasta === "OBSERVE"
  } catch {
    return false
  }
}

function filasSimuladas(plan: Plan) {
  // Intervalo cerrado que termina antes de la primera transición real. No
  // se reescriben filas de auditoría existentes ni se simula una activación.
  const fin = Date.parse(plan.primeraTransicion.fecha) - 1
  return plan.auditoriaIds.map((id, i) => ({
    id, userId: USUARIO_QA, userType: "qa", accion: ACCION_MODO_COBERTURA,
    recurso: "config_plataforma", recursoId: plan.plataformaId,
    detalle: JSON.stringify({ desde: i === 0 ? "OFF" : "OBSERVE", hasta: i === 0 ? "OBSERVE" : "OFF", origen: USUARIO_QA }),
    ip: "", fecha: new Date(i === 0 ? fin - 7 * DIA : fin),
  }))
}

function fechasIguales(a: Plan["original"], b: Plan["original"]): boolean {
  return a.inicio === b.inicio && a.alta === b.alta
}

export async function ejecutarPlan(db: PrismaClient, base: string, puerto: number, plan: Plan, operacion: "aplicar" | "restaurar") {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`
    const identidad = await identificarBase(tx, base, puerto)
    if (identidad.sistema !== plan.identidad.sistema || identidad.oid !== plan.identidad.oid || identidad.base !== plan.identidad.base) {
      throw new QaError("El respaldo corresponde a otra base PostgreSQL.")
    }
    const actual = await estado(tx, plan.slug, true)
    if (actual.plataformaId !== plan.plataformaId || actual.negocioId !== plan.negocioId) {
      throw new QaError("Cambió la identidad de la plataforma o del negocio ficticio.")
    }
    const primera = await primeraTransicion(tx)
    if (primera?.id !== plan.primeraTransicion.id || primera.fecha.toISOString() !== plan.primeraTransicion.fecha ||
        !esPrimeraActivacion(primera.detalle)) {
      throw new QaError("Cambió la primera transición real de OBSERVE.")
    }
    const filas = filasSimuladas(plan)
    const leidas = await tx.auditLog.findMany({ where: { userId: USUARIO_QA, accion: ACCION_MODO_COBERTURA } })
    const aplicadas = filas.every((fila) => leidas.some((leida) =>
      leida.id === fila.id && leida.fecha.getTime() === fila.fecha.getTime() &&
      leida.detalle === fila.detalle && leida.recursoId === fila.recursoId &&
      leida.recurso === fila.recurso && leida.userType === fila.userType && leida.ip === fila.ip))
    const aplicar = operacion === "aplicar"
    const previo = aplicar ? plan.original : plan.simulado
    const siguiente = aplicar ? plan.simulado : plan.original
    if (!fechasIguales(actual.fecha, previo) || (aplicar ? leidas.length !== 0 || actual.confirmado : leidas.length !== 2 || !aplicadas)) {
      throw new QaError("El estado actual difiere del plan o hay otra simulación. No se sobrescribió nada.")
    }
    if (previo.inicio !== siguiente.inicio) {
      await tx.$executeRaw`UPDATE config_plataforma
        SET "coberturaAdaptacionInicio" = (${siguiente.inicio}::timestamptz AT TIME ZONE 'UTC') WHERE id = ${plan.plataformaId}`
    }
    if (previo.alta !== siguiente.alta) {
      await tx.$executeRaw`UPDATE negocios
        SET "createdAt" = (${siguiente.alta}::timestamptz AT TIME ZONE 'UTC') WHERE id = ${plan.negocioId}`
    }
    if (aplicar) {
      await tx.auditLog.createMany({ data: filas })
    } else {
      await tx.auditLog.deleteMany({ where: { id: { in: plan.auditoriaIds }, accion: ACCION_MODO_COBERTURA, userId: USUARIO_QA } })
    }
    const verificado = await estado(tx, plan.slug, false)
    const cantidad = await tx.auditLog.count({ where: { id: { in: plan.auditoriaIds }, userId: USUARIO_QA } })
    if (!fechasIguales(verificado.fecha, siguiente) || cantidad !== (aplicar ? 2 : 0)) {
      throw new QaError("Falló la verificación de fechas o auditoría. La transacción se revirtió.")
    }
  }, { timeout: 15_000 })
}

function archivoFueraDelRepo(ruta: string): string {
  const archivo = resolve(ruta)
  const canonico = resolve(realpathSync(dirname(archivo)), basename(archivo))
  const relativo = relative(realpathSync(resolve(import.meta.dir, "../..")), canonico)
  if (relativo !== ".." && !relativo.startsWith(`..${sep}`) && !isAbsolute(relativo)) {
    throw new QaError("Guardá el respaldo y su bitácora fuera del repositorio.")
  }
  return canonico
}

function huella(contenido: string): string {
  return createHash("sha256").update(contenido).digest("hex")
}

async function main() {
  const [accion, ruta, argumento, ...extras] = process.argv.slice(2)
  if (!ruta || !argumento || extras.length || (accion !== "plan" && accion !== "aplicar" && accion !== "restaurar")) {
    throw new QaError("Uso: plan <respaldo.json> <slug-qa> | aplicar/restaurar <respaldo.json> <sha256-del-plan>.")
  }
  const destino = destinoTesting(process.env)
  const archivo = archivoFueraDelRepo(ruta)
  const db = new PrismaClient({ datasourceUrl: destino.url })
  try {
    if (accion === "plan") {
      const plan = await prepararPlan(db, destino.base, PUERTO_POSTGRES, argumento)
      const contenido = JSON.stringify(plan, null, 2)
      writeFileSync(archivo, contenido, { flag: "wx", mode: 0o600 })
      console.log(JSON.stringify({ plan, auditoriaSimulada: filasSimuladas(plan), sha256: huella(contenido) }, null, 2))
      return
    }
    const contenido = readFileSync(archivo, "utf8")
    if (huella(contenido) !== argumento) throw new QaError("La huella no corresponde al respaldo revisado.")
    const resultado = planSchema.safeParse(JSON.parse(contenido))
    if (!resultado.success) throw new QaError("El respaldo no tiene el formato autorizado.")
    const log = (estado: string) => appendFileSync(`${archivo}.log`, JSON.stringify({
      fecha: new Date().toISOString(), accion, estado, sha256: argumento,
    }) + "\n", { mode: 0o600 })
    console.log(JSON.stringify({ accion, original: resultado.data.original, simulado: resultado.data.simulado, auditoria: filasSimuladas(resultado.data) }, null, 2))
    log("inicio")
    try {
      await ejecutarPlan(db, destino.base, PUERTO_POSTGRES, resultado.data, accion)
    } catch (error) {
      log("operacion_no_confirmada")
      throw error
    }
    log("confirmada_y_verificada")
    console.log("Operación confirmada y verificada.")
  } finally {
    await db.$disconnect()
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof QaError ? error.message : "Falló la operación QA. Revisá el plan y la bitácora local antes de reintentar.")
    process.exitCode = 1
  })
}
