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
import { randomUUID } from "crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import { findSesionByToken, hashSessionToken } from "@/lib/auth"

export const VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS = 600
export const TOLERANCIA_RELOJ_SEGUNDOS = 60
export const RETENCION_EVIDENCIA_HORAS = 24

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

async function purgarDelCliente(db: Db, clienteId: string) {
  await db.$executeRaw`
    DELETE FROM "autenticaciones_recientes"
    WHERE "clienteId" = ${clienteId}
      AND "registradaEn" < ${AHORA} - make_interval(hours => ${RETENCION_EVIDENCIA_HORAS}::int)`
}

/**
 * Evidencia `password` para la sesión cuyo token (en claro, el de la cookie) se acaba de crear o se está usando.
 * Debe llamarse DENTRO de la transacción que crea la sesión (login) o con la sesión vigente (reautenticación).
 */
export async function registrarAutenticacionConPassword(
  db: Db,
  { sessionToken, clienteId }: { sessionToken: string; clienteId: string },
): Promise<void> {
  const filas = await db.$executeRaw`
    INSERT INTO "autenticaciones_recientes" ("id", "sesionId", "clienteId", "metodo", "autenticadaEn", "registradaEn")
    SELECT ${randomUUID()}, s."id", s."userId", 'password', ${AHORA}, ${AHORA}
    FROM "sesiones" s
    WHERE s."token" = ${hashSessionToken(sessionToken)}
      AND s."userId" = ${clienteId}
      AND s."userType" = 'cliente'
      AND s."expiresAt" > ${AHORA}`
  if (filas !== 1) throw new SesionSinEvidenciaPosible()
  await purgarDelCliente(db, clienteId)
}

/**
 * Evidencia `google` con el `auth_time` (segundos desde 1970, tal como viene en el token) ya verificado en el `id_token` (src/lib/google-reautenticacion.ts). La base
 * vuelve a comprobar la ventana con su propia hora: `auth_time` no puede ser más viejo que 10 minutos ni estar más de
 * 60 s en el futuro.
 */
export async function registrarAutenticacionConGoogle(
  db: Db,
  { sesionId, clienteId, authTimeSegundos }: { sesionId: string; clienteId: string; authTimeSegundos: number },
): Promise<void> {
  if (!Number.isSafeInteger(authTimeSegundos) || authTimeSegundos <= 0) throw new AutenticacionGoogleNoReciente()
  const authTime = Prisma.sql`(to_timestamp(${authTimeSegundos}::bigint) AT TIME ZONE 'UTC')::timestamp(3)`
  const [ventana] = await db.$queryRaw<Array<{ dentro: boolean }>>`
    SELECT (${authTime} >= ${AHORA} - make_interval(secs => ${VENTANA_AUTENTICACION_RECIENTE_SEGUNDOS}::int)
        AND ${authTime} <= ${AHORA} + make_interval(secs => ${TOLERANCIA_RELOJ_SEGUNDOS}::int)) AS dentro`
  if (!ventana?.dentro) throw new AutenticacionGoogleNoReciente()
  const filas = await db.$executeRaw`
    INSERT INTO "autenticaciones_recientes" ("id", "sesionId", "clienteId", "metodo", "autenticadaEn", "registradaEn")
    SELECT ${randomUUID()}, s."id", s."userId", 'google', LEAST(${authTime}, ${AHORA}), ${AHORA}
    FROM "sesiones" s
    WHERE s."id" = ${sesionId}
      AND s."userId" = ${clienteId}
      AND s."userType" = 'cliente'
      AND s."expiresAt" > ${AHORA}`
  if (filas !== 1) throw new SesionSinEvidenciaPosible()
  await purgarDelCliente(db, clienteId)
}

/**
 * ¿La sesión tiene autenticación real de hace 10 minutos o menos? Lee con la hora de la base dentro de la transacción
 * de quien la consulta. Con `bloquearSesion` toma la fila de la sesión FOR SHARE (orden global de bloqueos de C6:
 * después de clientes): un logout o una revocación concurrente espera al commit, así que la evidencia no puede
 * desaparecer entre la comprobación y el efecto.
 */
export async function tieneAutenticacionReciente(
  db: Db,
  { sesionId, clienteId, bloquearSesion = false }: { sesionId: string; clienteId: string; bloquearSesion?: boolean },
): Promise<boolean> {
  const bloqueo = bloquearSesion ? Prisma.sql`FOR SHARE OF s` : Prisma.empty
  const filas = await db.$queryRaw<Array<{ ok: number }>>`
    SELECT 1 AS ok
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
    LIMIT 1
    ${bloqueo}`
  return filas.length > 0
}

/** Purga periódica (mantenimiento de /api/chat/cleanup): filas registradas hace más de 24 h. Devuelve el conteo. */
export async function purgarAutenticacionesRecientes(db: Db): Promise<number> {
  return db.$executeRaw`
    DELETE FROM "autenticaciones_recientes"
    WHERE "registradaEn" < ${AHORA} - make_interval(hours => ${RETENCION_EVIDENCIA_HORAS}::int)`
}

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
