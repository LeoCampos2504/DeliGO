// T7-F19-C6 etapa 6 (diseño C6 §4, §5, §7 y §8): vinculación de UN pedido invitado a la cuenta abierta.
//
// Reglas:
//   - Una transacción READ COMMITTED (M84 lo exige) con el orden global de bloqueos (§6.0): pedidos → pedidos_invitado →
//     clientes → sesiones de cuenta → sesiones_invitado → accesos → claves y reservas → mensajes. Toda condición de tiempo
//     (ventana de 30 días, vigencia de la sesión de cuenta, autenticación reciente) se evalúa después del bloqueo.
//   - La cuenta que el usuario confirmó (`clienteEsperadoId`) debe ser la de la sesión. Se compara antes de abrir la
//     transacción, para las dos ramas: vincular es irreversible y la cookie puede haber cambiado en otra pestaña (H-C6-13).
//     La titularidad sale siempre de la sesión, que además se vuelve a comprobar bajo bloqueo.
//   - Rama A (ya vinculado): sólo confirma al titular actual algo que ya es suyo; sin efectos, sin cookie invitada y sin
//     autenticación reciente. Cualquier otra cuenta recibe el 404 uniforme.
//   - Rama B (primera vinculación): permiso invitado vigente de ESTE navegador y autenticación real de ESTA sesión de
//     cuenta de hace 10 minutos o menos. Es irreversible: la base (M84) impide deshacerla o reasignarla.
//   - Sólo escribe titularidad, vínculo, revocación del acceso, de la clave y de las reservas de ESE pedido, la asociación
//     de borrado de los mensajes de la sesión vinculante y la auditoría. No toca estado, importes, tarifa, pagos, stock,
//     autoría ni texto de mensajes, ni la sesión invitada ni sus otros pedidos.
import { Prisma, type PrismaClient } from "@prisma/client"
import type { NextRequest } from "next/server"
import { auditLogWithClient } from "@/lib/audit"
import { bloquearSesionClienteVigente, metodoAutenticacionReciente } from "@/lib/autenticacion-reciente"
import { anunciosActivos, conAnuncio } from "@/lib/registro-decisiones/operacion"
import { usarIntencion } from "@/lib/registro-decisiones/registro"
import { bloquearAccesoParaVincular, horaBajoBloqueo } from "@/lib/sesion-invitado"

export type ResultadoVinculacion =
  /** `sesionRevocada`: sesión invitada cuyo permiso revocó ESTA llamada (orden G3 después del commit); null en la rama A. */
  | { kind: "vinculado"; sesionRevocada: string | null }
  | { kind: "no_disponible" }
  | { kind: "sesion_requerida" }
  /** La sesión es de otra cuenta que la confirmada: sin leer el pedido ni escribir nada. */
  | { kind: "cuenta_cambiada" }
  | { kind: "reautenticacion_requerida" }

/** Todas las condiciones se cumplen, pero falta anunciar la decisión. Revierte la transacción sin efectos. */
class FaltaAnuncioError extends Error {}

const INTENTOS = 2
const TIMEOUT_MS = 10_000

/** Interbloqueo o serialización, venga del cliente de Prisma (P2034) o de una sentencia SQL directa (P2010). */
export function esConflictoReintentable(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2034") return true
  const codigo = (error.meta as { code?: unknown } | undefined)?.code
  return error.code === "P2010" && (codigo === "40P01" || codigo === "40001")
}

export async function vincularPedidoInvitado(
  db: PrismaClient,
  req: NextRequest,
  p: { pedidoId: string; clienteEsperadoId: string; clienteId: string; sesionId: string },
  ahora = new Date(),
): Promise<ResultadoVinculacion> {
  // La cuenta de una sesión no cambia: alcanza con compararla acá. Su vigencia y pertenencia se comprueban bajo bloqueo.
  if (p.clienteEsperadoId !== p.clienteId) return { kind: "cuenta_cambiada" }
  // T7-F19-C7: con el registro exigido, primero se comprueba todo sin escribir. Sólo si de verdad se va a vincular se anuncia
  // afuera, y la segunda pasada vuelve a comprobar todo bajo bloqueo. Un pedido ajeno o inexistente no genera ningún anuncio.
  if (anunciosActivos()) {
    try {
      return await vincularConReintento(db, req, p, ahora, null, true)
    } catch (error) {
      if (!(error instanceof FaltaAnuncioError)) throw error
    }
    return conAnuncio(db, "vinculacion", p.pedidoId, (intencion) => vincularConReintento(db, req, p, new Date(), intencion, false))
  }
  return vincularConReintento(db, req, p, ahora, null, false)
}

async function vincularConReintento(
  db: PrismaClient, req: NextRequest, p: { pedidoId: string; clienteId: string; sesionId: string }, ahora: Date, intencion: string | null, soloComprobar: boolean,
): Promise<ResultadoVinculacion> {
  for (let intento = 1; ; intento++) {
    try {
      return await db.$transaction((tx) => vincularEnTransaccion(tx, req, p, ahora, intencion, soloComprobar), {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: TIMEOUT_MS,
      })
    } catch (error) {
      if (intento >= INTENTOS || !esConflictoReintentable(error)) throw error
    }
  }
}

async function vincularEnTransaccion(
  tx: Prisma.TransactionClient,
  req: NextRequest,
  { pedidoId, clienteId, sesionId }: { pedidoId: string; clienteId: string; sesionId: string },
  ahora: Date,
  intencion: string | null,
  soloComprobar: boolean,
): Promise<ResultadoVinculacion> {
  const [pedido] = await tx.$queryRaw<Array<{ clienteId: string | null; metodoEntrega: string; estado: string }>>`
    SELECT "clienteId", "metodoEntrega", "estado" FROM "pedidos" WHERE "id" = ${pedidoId} FOR UPDATE`
  // FOR NO KEY UPDATE y no FOR UPDATE: las FK de accesos y claves toman FOR KEY SHARE sobre esta fila (§2.4.3).
  const [invitado] = await tx.$queryRaw<Array<{ vinculadoEn: Date | null; vinculadoClienteId: string | null }>>`
    SELECT "vinculadoEn", "vinculadoClienteId" FROM "pedidos_invitado" WHERE "pedidoId" = ${pedidoId} FOR NO KEY UPDATE`
  const [cliente] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "clientes" WHERE "id" = ${clienteId} FOR SHARE`
  // Cuenta borrada o sesión cerrada mientras se esperaba: 401 antes de decir nada del pedido.
  if (!cliente || !(await bloquearSesionClienteVigente(tx, { sesionId, clienteId }))) return { kind: "sesion_requerida" }
  if (!pedido || !invitado) return { kind: "no_disponible" }

  // Rama A: reintento idempotente del titular.
  if (invitado.vinculadoEn !== null) {
    return invitado.vinculadoClienteId === clienteId && pedido.clienteId === clienteId
      ? { kind: "vinculado", sesionRevocada: null }
      : { kind: "no_disponible" }
  }

  // Rama B: primera vinculación.
  if (pedido.clienteId !== null || pedido.metodoEntrega === "mesa") return { kind: "no_disponible" }
  const sesionVinculante = await bloquearAccesoParaVincular(tx, req, pedidoId, ahora)
  if (!sesionVinculante) return { kind: "no_disponible" }
  const metodoAutenticacion = await metodoAutenticacionReciente(tx, { sesionId, clienteId })
  if (!metodoAutenticacion) return { kind: "reautenticacion_requerida" }

  // Punto de extensión de F19-D (§13): una restricción vigente del comprador invitado se decide acá, antes de los efectos.

  if (soloComprobar) throw new FaltaAnuncioError()
  if (intencion) await usarIntencion(tx, intencion)

  // Efectos en el orden obligatorio de §2.4.4. La ruta no llega acá con filas que no cumplan las condiciones: un conteo
  // distinto es una inconsistencia y revierte todo.
  const titular = await tx.$executeRaw`UPDATE "pedidos" SET "clienteId" = ${clienteId} WHERE "id" = ${pedidoId} AND "clienteId" IS NULL`
  const vinculo = await tx.$executeRaw`
    UPDATE "pedidos_invitado"
    SET "vinculadoClienteId" = ${clienteId}, "vinculadoEn" = (clock_timestamp() AT TIME ZONE 'UTC')::timestamp(3)
    WHERE "pedidoId" = ${pedidoId} AND "vinculadoEn" IS NULL`
  const marca = horaBajoBloqueo(ahora)
  const accesos = await tx.accesoPedidoInvitado.updateMany({
    where: { pedidoId, revocadoEn: null },
    data: { revocadoEn: marca, motivoRevocacion: "vinculacion" },
  })
  if (titular !== 1 || vinculo !== 1 || accesos.count !== 1) throw new Error("VINCULACION_INCONSISTENTE")

  const claves = await tx.$queryRaw<Array<{ id: string; estado: string }>>`
    SELECT "id", "estado" FROM "claves_recuperacion_invitado" WHERE "pedidoId" = ${pedidoId} ORDER BY "id" FOR UPDATE`
  let claveRevocada = false
  if (claves.length > 0) {
    await tx.reservaCanjeInvitado.deleteMany({ where: { claveId: { in: claves.map((c) => c.id) } } })
    const revocadas = await tx.claveRecuperacionInvitado.updateMany({
      where: { pedidoId, estado: "ACTIVA" },
      data: { estado: "REVOCADA", revocadaEn: marca, motivoRevocacion: "vinculacion" },
    })
    claveRevocada = revocadas.count > 0
  }

  // §5: sólo «si la cuenta se borra, estos mensajes se enmascaran con ella». No cambia ni declara autoría.
  await tx.$queryRaw`
    SELECT "id" FROM "chat_mensajes"
    WHERE "pedidoId" = ${pedidoId} AND "autorTipo" = 'invitado' AND "autorRef" = ${sesionVinculante} AND "enmascaradoEn" IS NULL
    ORDER BY "id" FOR UPDATE`
  const mensajesAsociados = await tx.$executeRaw`
    UPDATE "chat_mensajes" SET "borradoConClienteId" = ${clienteId}
    WHERE "pedidoId" = ${pedidoId} AND "autorTipo" = 'invitado' AND "autorRef" = ${sesionVinculante} AND "enmascaradoEn" IS NULL`

  await auditLogWithClient(tx, {
    userId: clienteId,
    userType: "cliente",
    accion: "pedido.invitado_vinculado",
    recurso: "pedido",
    recursoId: pedidoId,
    detalle: { sesionInvitadaId: sesionVinculante, mensajesAsociados, claveRevocada, estadoPedido: pedido.estado, metodoAutenticacion },
  })
  return { kind: "vinculado", sesionRevocada: sesionVinculante }
}
