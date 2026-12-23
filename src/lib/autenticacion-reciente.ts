// T7-F19-C6 etapa 4 (diseño C6 §2.2, §3.1–§3.4): evidencia de autenticación real reciente de una sesión de cuenta.
//
// Reglas:
//   - Sólo dos hechos generan evidencia: un login o una reautenticación con contraseña (`password`, instante = hora del
//     servidor) y una reautenticación con Google cuyo `id_token` trae `auth_time` verificado (`google`, instante =
//     `auth_time`). La verificación de correo, el restablecimiento de contraseña, el login normal con Google y el
//     consentimiento NO la generan. `createdAt` de la sesión, `iat` del token y el consentimiento nunca sirven de
//     instante.
//   - La evidencia queda atada a la sesión Y a su cliente: se inserta sólo si la sesión existe, es de tipo cliente, es
//     de ESE cliente y está vigente; se acepta sólo si las dos condiciones siguen ciertas al leerla. Una fila con una
//     sesión o un cliente cruzados nunca cuenta.
//   - Desaparece con la sesión: la FK `sesionId` es ON DELETE CASCADE (logout, revocación, restablecimiento de
//     contraseña y borrado de cuenta borran la fila de la sesión). Una sesión vencida no cuenta aunque su fila siga.
//   - La hora es la de PostgreSQL (`clock_timestamp()` en UTC, como guarda Prisma), nunca la de la aplicación.
//   - Purga: filas de más de 24 h, en el mantenimiento periódico y de forma oportunista al insertar.
//   - Concurrencia (revisión complementaria H1/H2): la vigencia (de la evidencia y de la sesión) se evalúa SIEMPRE en una
//     sentencia posterior a obtener los bloqueos, nunca en la misma sentencia que espera el bloqueo (PostgreSQL evalúa
//     el WHERE antes de esperar y no lo repite si quien tenía el bloqueo no modificó la fila). La contraseña verificada
//     fuera de la transacción se reconfirma dentro, con la fila del cliente bloqueada (confirmarContrasenaVigente).
//     Orden global de C6 (§6.0): clientes → sesiones → autenticaciones_recientes.
import { randomUUID } from "crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import { evaluatePasswordHash, findSesionByToken, hashSessionToken } from "@/lib/auth"

export const VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS = 600
export const TOLERANCIA_RELOJ_SEGUNDOS = 60
export const RETENCION_EVIDENCIA_HORAS = 24
/** Límite de la transacción del registro Google (esperas de bloqueo incluidas); si se supera, se revierte sin evidencia. */
const TIMEOUT_TRANSACCION_GOOGLE_MS = 10_000

type Db = Prisma.TransactionClient | PrismaClient

const AHORA = Prisma.sql`(clock_timestamp() AT TIME ZONE 'UTC')`

/** La sesión no existe, no es de ese cliente, no es de tipo cliente o venció: no se registra nada. */
export class SesionSinEvidenciaPosible extends Error {
  readonly code = "SESION_INVALIDA_PARA_EVIDENCIA"
  constructor() {
    super("SESION_INVALIDA_PARA_EVIDENCIA")
  }
}

/** El `auth_time` de Google está fuera de la ventana de 10 minutos o en el futuro. */
export class AutenticacionGoogleNoReciente extends Error {
  readonly code = "AUTH_TIME_NO_RECIENTE"
  constructor() {
    super("AUTH_TIME_NO_RECIENTE")
  }
}

/**
 * H2: reconfirma, dentro de la transacción y con la fila del cliente bloqueada (FOR NO KEY UPDATE, nivel 3 del orden
 * global, antes de cualquier sesión), que la contraseña verificada fuera de la transacción sigue siendo la vigente. Un
 * restablecimiento o un cambio confirmado en el medio cambia el hash: entonces se vuelve a verificar la contraseña contra
 * el hash nuevo (cubre también el rehash del factor de trabajo, que conserva la contraseña). Devuelve false si la
 * cuenta ya no existe, no tiene contraseña o la contraseña dejó de ser válida. Debe ser la PRIMERA escritura o bloqueo
 * de la transacción que crea la sesión o la evidencia.
 */
export async function confirmarContrasenaVigente(
  tx: Prisma.TransactionClient,
  { clienteId, password, hashVerificado }: { clienteId: string; password: string; hashVerificado: string },
): Promise<boolean> {
  const [fila] = await tx.$queryRaw<Array<{ password: string | null }>>`
    SELECT "password" FROM "clientes" WHERE "id" = ${clienteId} FOR NO KEY UPDATE`
  if (!fila?.password) return false
  if (fila.password === hashVerificado) return true
  return (await evaluatePasswordHash(password, fila.password)).valid
}

/** La sesión de cuenta, bloqueada FOR SHARE sin condiciones de tiempo (la vigencia se evalúa en la sentencia siguiente). */
async function bloquearFilaSesion(db: Db, condicion: Prisma.Sql): Promise<string | null> {
  const [fila] = await db.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "sesiones" WHERE ${condicion} FOR SHARE`
  return fila?.id ?? null
}

/** La identidad Google validada en el id_token ya no es la de la cuenta (desvinculada o cambiada en el medio). */
export class IdentidadGoogleNoCoincide extends Error {
  readonly code = "IDENTIDAD_GOOGLE_NO_COINCIDE"
  constructor() {
    super("IDENTIDAD_GOOGLE_NO_COINCIDE")
  }
}

async function purgarDelCliente(db: Db, clienteId: string) {
  await db.$executeRaw`
    DELETE FROM "autenticaciones_recientes"
    WHERE "clienteId" = ${clienteId}
      AND "registradaEn" < ${AHORA} - make_interval(hours => ${RETENCION_EVIDENCIA_HORAS}::int)`
}

/**
 * Evidencia `password` para la sesión cuyo token (en claro, el de la cookie) se acaba de crear o se está usando.
 * Debe llamarse DENTRO de la transacción que crea la sesión (login) o que reautentica, después de
 * confirmarContrasenaVigente. Una revocación concurrente de la sesión hace esperar y después no registra nada.
 */
export async function registrarAutenticacionConPassword(
  db: Db,
  { sessionToken, clienteId }: { sessionToken: string; clienteId: string },
): Promise<void> {
  const sesionId = await bloquearFilaSesion(db, Prisma.sql`"token" = ${hashSessionToken(sessionToken)}`)
  if (!sesionId) throw new SesionSinEvidenciaPosible()
  const filas = await db.$executeRaw`
    INSERT INTO "autenticaciones_recientes" ("id", "sesionId", "clienteId", "metodo", "autenticadaEn", "registradaEn")
    SELECT ${randomUUID()}, s."id", s."userId", 'password', ${AHORA}, ${AHORA}
    FROM "sesiones" s
    WHERE s."id" = ${sesionId}
      AND s."userId" = ${clienteId}
      AND s."userType" = 'cliente'
      AND s."expiresAt" > ${AHORA}`
  if (filas !== 1) throw new SesionSinEvidenciaPosible()
  await purgarDelCliente(db, clienteId)
}

/**
 * Evidencia `google` con el `auth_time` (segundos desde 1970, tal como viene en el token) ya verificado en el
 * `id_token` (src/lib/google-reautenticacion.ts). Abre SU PROPIA transacción (recibe el cliente de Prisma, no una
 * transacción ajena) y en ella, en este orden (orden global de C6, §6.0):
 *   1. la fila del cliente FOR SHARE y la identidad Google: `googleId` debe seguir siendo el `sub` validado en el token
 *      (una desvinculación o un cambio confirmado en el medio rechaza);
 *   2. la fila de la sesión FOR SHARE (una revocación en el medio rechaza);
 *   3. RECIÉN DESPUÉS, con la hora de la base de ese momento, la ventana de `auth_time` (no más viejo que 10 minutos ni
 *      más de 60 s en el futuro): una espera larga de los bloqueos no deja pasar un `auth_time` vencido;
 *   4. el INSERT con las condiciones de sesión y cliente, y la purga; los bloqueos se sostienen hasta el commit.
 * Nunca usa iat, la creación de la sesión ni el consentimiento en lugar de `auth_time`.
 */
export async function registrarAutenticacionConGoogle(
  db: PrismaClient,
  { sesionId, clienteId, googleId, authTimeSegundos }:
    { sesionId: string; clienteId: string; googleId: string; authTimeSegundos: number },
): Promise<void> {
  if (!Number.isSafeInteger(authTimeSegundos) || authTimeSegundos <= 0) throw new AutenticacionGoogleNoReciente()
  if (typeof googleId !== "string" || googleId.length === 0) throw new IdentidadGoogleNoCoincide()
  const authTime = Prisma.sql`(to_timestamp(${authTimeSegundos}::bigint) AT TIME ZONE 'UTC')::timestamp(3)`
  await db.$transaction(async (tx) => {
    const [cliente] = await tx.$queryRaw<Array<{ googleId: string | null }>>`
      SELECT "googleId" FROM "clientes" WHERE "id" = ${clienteId} FOR SHARE`
    if (!cliente) throw new SesionSinEvidenciaPosible()
    if (cliente.googleId !== googleId) throw new IdentidadGoogleNoCoincide()
    if (!(await bloquearFilaSesion(tx, Prisma.sql`"id" = ${sesionId}`))) throw new SesionSinEvidenciaPosible()
    const [ventana] = await tx.$queryRaw<Array<{ dentro: boolean }>>`
      SELECT (${authTime} >= ${AHORA} - make_interval(secs => ${VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS}::int)
          AND ${authTime} <= ${AHORA} + make_interval(secs => ${TOLERANCIA_RELOJ_SEGUNDOS}::int)) AS dentro`
    if (!ventana?.dentro) throw new AutenticacionGoogleNoReciente()
    const filas = await tx.$executeRaw`
      INSERT INTO "autenticaciones_recientes" ("id", "sesionId", "clienteId", "metodo", "autenticadaEn", "registradaEn")
      SELECT ${randomUUID()}, s."id", s."userId", 'google', LEAST(${authTime}, ${AHORA}), ${AHORA}
      FROM "sesiones" s
      WHERE s."id" = ${sesionId}
        AND s."userId" = ${clienteId}
        AND s."userType" = 'cliente'
        AND s."expiresAt" > ${AHORA}`
    if (filas !== 1) throw new SesionSinEvidenciaPosible()
    await purgarDelCliente(tx, clienteId)
  }, { timeout: TIMEOUT_TRANSACCION_GOOGLE_MS })
}

/**
 * ¿La sesión tiene autenticación real de hace 10 minutos o menos? Lee con la hora de la base dentro de la transacción
 * de quien la consulta. Con `bloquearSesion` toma primero la fila de la sesión FOR SHARE (orden global de C6: después
 * de pedidos, pedidos invitados y clientes, que quien llama ya debe tener bloqueados) y RECIÉN DESPUÉS evalúa, en otra
 * sentencia y con la hora de ese momento, la vigencia de la sesión y de la evidencia (H1): una espera larga del bloqueo
 * no puede hacer pasar una evidencia o una sesión que venció mientras tanto. Un logout o una revocación concurrente
 * espera al commit, así que la evidencia no puede desaparecer entre la comprobación y el efecto. Llamarla como último
 * paso antes del efecto protegido.
 */
export async function tieneAutenticacionReciente(
  db: Db,
  { sesionId, clienteId, bloquearSesion = false }: { sesionId: string; clienteId: string; bloquearSesion?: boolean },
): Promise<boolean> {
  if (bloquearSesion && !(await bloquearSesionPorId(db, sesionId))) return false
  return (await metodoAutenticacionReciente(db, { sesionId, clienteId })) !== null
}

/**
 * Método de la evidencia vigente más nueva de esa sesión y ese cliente, o null si no hay (misma regla que
 * tieneAutenticacionReciente, sin tomar bloqueos). La vinculación (etapa 6) ya tiene la sesión bloqueada y registra el
 * método en su auditoría.
 */
export async function metodoAutenticacionReciente(
  db: Db,
  { sesionId, clienteId }: { sesionId: string; clienteId: string },
): Promise<"password" | "google" | null> {
  const filas = await db.$queryRaw<Array<{ metodo: "password" | "google" }>>`
    SELECT a."metodo"
    FROM "sesiones" s
    JOIN "autenticaciones_recientes" a ON a."sesionId" = s."id"
    WHERE s."id" = ${sesionId}
      AND s."userId" = ${clienteId}
      AND s."userType" = 'cliente'
      AND s."expiresAt" > ${AHORA}
      AND a."clienteId" = ${clienteId}
      AND a."metodo" IN ('password', 'google')
      AND a."autenticadaEn" >= ${AHORA} - make_interval(secs => ${VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS}::int)
      AND a."autenticadaEn" <= ${AHORA} + make_interval(secs => ${TOLERANCIA_RELOJ_SEGUNDOS}::int)
    ORDER BY a."autenticadaEn" DESC
    LIMIT 1`
  return filas[0]?.metodo ?? null
}

/** ¿La sesión de cuenta sigue siendo de ese cliente y vigente? Con la fila bloqueada FOR SHARE y la hora posterior. */
export async function bloquearSesionClienteVigente(
  tx: Prisma.TransactionClient,
  { sesionId, clienteId }: { sesionId: string; clienteId: string },
): Promise<boolean> {
  if (!(await bloquearSesionPorId(tx, sesionId))) return false
  const filas = await tx.$queryRaw<Array<{ ok: number }>>`
    SELECT 1 AS ok FROM "sesiones"
    WHERE "id" = ${sesionId} AND "userId" = ${clienteId} AND "userType" = 'cliente' AND "expiresAt" > ${AHORA}`
  return filas.length > 0
}

const bloquearSesionPorId = (db: Db, sesionId: string) => bloquearFilaSesion(db, Prisma.sql`"id" = ${sesionId}`)

/** Purga periódica (mantenimiento de /api/chat/cleanup): filas registradas hace más de 24 h. Devuelve el conteo. */
export async function purgarAutenticacionesRecientes(db: Db): Promise<number> {
  return db.$executeRaw`
    DELETE FROM "autenticaciones_recientes"
    WHERE "registradaEn" < ${AHORA} - make_interval(hours => ${RETENCION_EVIDENCIA_HORAS}::int)`
}

/**
 * H-C6-13: cuenta que el usuario vio y confirmó en pantalla, tal como la envía el navegador (`clienteEsperadoId`). La
 * cookie puede cambiar en otra pestaña sin que el diálogo se entere, así que las operaciones sensibles la comparan con la
 * cuenta de la sesión y rechazan si difiere. Sólo sirve para rechazar: nunca identifica, autoriza ni elige una cuenta.
 * Devuelve null si falta o no tiene formato de id.
 */
export function leerCuentaEsperada(valor: unknown): string | null {
  return typeof valor === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(valor) ? valor : null
}

/** Respuesta única de la discrepancia (409): sin datos de ninguna cuenta ni del pedido. */
export const CUENTA_CAMBIADA = {
  error: "La cuenta abierta en este navegador cambió. Revisala y confirmá otra vez.",
  code: "CUENTA_CAMBIADA",
} as const

/**
 * Sesión de cuenta cliente vigente del request: el proxy presenta en SESSION_COOKIE_NAME la cookie de la familia
 * cliente (rutas /api/cliente/*, familia por path, nunca anulable). Devuelve el token en claro sólo para reusarlo en
 * el mismo request; nunca se registra ni se devuelve al navegador.
 */
export async function resolverSesionCliente(
  token: string | undefined,
): Promise<{ sesionId: string; clienteId: string; sessionToken: string } | null> {
  if (!token) return null
  const sesion = await findSesionByToken(token)
  if (!sesion || sesion.userType !== "cliente" || sesion.expiresAt.getTime() <= Date.now()) return null
  return { sesionId: sesion.id, clienteId: sesion.userId, sessionToken: token }
}
