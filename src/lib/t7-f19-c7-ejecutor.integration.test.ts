/// <reference types="bun-types" />
// T7-F19-C7 etapa 2C: ejecutor de las fases A, B y C (src/lib/retencion-invitados), sobre PostgreSQL real y registro SIMULADO.
//   J1 apagado · J2 simulación · J3 encendido y Production · J4 recorrido completo y lo que no cambia · J5 a quién no le toca todavía
//   J6 dos corridas y carreras en los dos órdenes · J7 cortes en cada fase · J8 apagar con una fase en curso · J9 límites
//   J10 registro caído, ambiguo o alterado · J11 pantallas de un pedido ya procesado · J12 a qué versión pertenece una simulación y su constancia
//   J13 denunciar durante una fase
// Repetir las fases al recuperar un respaldo: t7-f19-c7-ejecutor-recuperacion.integration.test.ts.
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { POST as mantenimiento } from "@/app/api/chat/cleanup/route"
import { GET as conversaciones } from "@/app/api/chat/conversaciones/route"
import { GET as chat } from "@/app/api/chat/mensajes/[pedidoId]/route"
import { GET as pedidosDeCuenta } from "@/app/api/cliente/pedidos/route"
import { GET as pedidosDeNegocio } from "@/app/api/negocio/pedidos/route"
import { POST as denuncias } from "@/app/api/denuncias/route"
import { GET as entregados } from "@/app/api/repartidor/pedidos-entregados/route"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { prefijoDecisiones, prefijoIntenciones, type TipoIntencion } from "@/lib/registro-decisiones/formato"
import { anularIntencion, anunciarDecision, usarIntencion as usar } from "@/lib/registro-decisiones/registro"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"
import { cambiarModo, configurarPlazos, type Plazos } from "@/lib/retencion-invitados/control"
import { correrRetencionInvitados, type Corrida } from "@/lib/retencion-invitados/ejecutor"
import { contarSituaciones, situacionDe } from "@/lib/retencion-invitados/situacion"
import {
  abrir, adjunto, borrarBasesDePrueba, buscarEnTodaLaBase, codigo, conIntencion, copiarBase, crearPlantilla, cuenta, DIA, esperarBloqueadas, faseEn, foto, iniciarRegistro,
  negocio, pedidoInvitado, RegistroDePrueba, retencion, sesion, sincronizarRegistro, sql, TEXTOS, vincular, type Tx,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

const PLAZOS: Plazos = { diasAcceso: 30, diasDatos: 60, diasVinculos: 90, diasAuditoria: 0, enmascararNegocio: false }
let plantilla: string
let base: string
let db: PrismaClient
let otra: PrismaClient // segundo proceso sobre la misma base
let neg: string
let s: RegistroDePrueba
let numero = 0

/** Base con el registro iniciado, como la deja el operador. La retención nace apagada y sin plazos. */
async function abrirNueva(entorno: "local" | "production" = "local") {
  base = await copiarBase(plantilla, `j${++numero}`)
  db = abrir(base)
  otra = abrir(base)
  usarBase(db)
  s = new RegistroDePrueba()
  s.entorno = entorno
  await iniciarRegistro(db, entorno)
  await db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } })
  await sincronizarRegistro(db, s)
  neg = await negocio(db)
  usarRegistroParaPruebas({ exigido: true, contexto: s })
}
async function activar(p: Partial<Plazos> = {}) {
  await cambiarModo(db, "APAGADO", "ana")
  await configurarPlazos(db, { ...PLAZOS, ...p }, "ana")
  await cambiarModo(db, "SIMULACION", "ana")
  await correrRetencionInvitados(db)
  await cambiarModo(db, "ACTIVO", "ana")
}
beforeAll(async () => { plantilla = await crearPlantilla() })
beforeEach(async () => { await abrirNueva() })
afterAll(async () => { usarRegistroParaPruebas(null); await borrarBasesDePrueba() })

const viejo = (p: { sesionId?: string; dias?: number } = {}) => pedidoInvitado(db, neg, { cerradoHaceMs: (p.dias ?? 120) * DIA, sesionId: p.sesionId })
const marcas = async (id: string, c = db) => {
  const f = await c.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: id } })
  return [f.accesoCerradoEn, f.sanitizadoEn, f.desvinculadoEn].map((x) => x !== null)
}
const decisionesDe = async (id: string) => (await db.registroDecision.findMany({ where: { sujetoId: id }, orderBy: { id: "asc" } })).map((d) => d.tipo)
const abiertas = () => db.intencionDecision.count({ where: { cerradaEn: null } })
/** Retención creada como en la aplicación: anunciada. */
const retener = (id: string, p: Parameters<typeof retencion>[2]) => conIntencion(db, s, "retencion_creada", id, (tx) => retencion(tx, id, p))
const anunciar = (tipo: TipoIntencion, sujeto: string) => anunciarDecision(db, s, tipo, sujeto)
const HECHO = [true, true, true]
const NADA = [false, false, false]

function abierta(c: PrismaClient, fn: (tx: Tx) => Promise<unknown>) {
  let soltar!: () => void
  const espera = new Promise<void>((r) => { soltar = r })
  let listo!: () => void
  const hecho = new Promise<void>((r) => { listo = r })
  const fin = codigo(c.$transaction(async (tx) => { await fn(tx); listo(); await espera }, { maxWait: 10_000, timeout: 60_000 }))
  return { hecho, soltar: () => { soltar(); return fin } }
}

test("J1 · nace apagado y sin plazos: el mantenimiento real no lee pedidos ni escribe una sola fila de ninguna tabla", async () => {
  const p = await viejo({ dias: 900 })
  const control = await db.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })
  expect([control.modo, control.diasAcceso, control.diasDatos, control.diasVinculos, control.diasAuditoria, control.enmascararNegocio]).toEqual(["APAGADO", null, null, null, null, null])
  const antes = await foto(db)
  expect(await correrRetencionInvitados(db)).toEqual({ modo: "APAGADO" })
  expect(await foto(db)).toEqual(antes)
  process.env.CLEANUP_SECRET = "prueba"
  const r = await mantenimiento(new NextRequest("http://localhost/api/chat/cleanup", { method: "POST", headers: { "x-cleanup-secret": "prueba" } }))
  expect([r.status, ((await r.json()) as { retencionInvitados: unknown }).retencionInvitados]).toEqual([200, { modo: "APAGADO" }])
  expect(await marcas(p.id)).toEqual(NADA)
})

const CERO = { fase_a: 0, fase_b: 0, fase_c: 0 }
const TODO = { fase_a: 1, fase_b: 1, fase_c: 1 }

test("J14 · lo que la simulación dice que retiraría es lo que la corrida retira: con pedidos en cada fase, frenados y con espera después del último acceso", async () => {
  for (const diasAuditoria of [0, 10]) {
    await abrirNueva()
    await configurarPlazos(db, { ...PLAZOS, diasAuditoria }, "ana")
    for (const dias of [120, 100, 95, 70, 65, 40, 5]) await viejo({ dias })
    await pedidoInvitado(db, neg)
    const [b, sinAcceso] = [await viejo(), await pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA, sinAcceso: true })]
    await sql(db, `UPDATE "accesos_pedido_invitado" SET "revocadoEn" = now() - interval '50 days', "motivoRevocacion" = 'sesion' WHERE "pedidoId" = $1`, sinAcceso.id)
    await conIntencion(db, s, "retencion_creada", b.id, (tx) => retencion(tx, b.id, { desde: 1, hasta: 30 }))
    await cambiarModo(db, "SIMULACION", "ana")
    const { alcance } = await correrRetencionInvitados(db)
    await cambiarModo(db, "ACTIVO", "ana")
    const c = await correrRetencionInvitados(db)
    expect([diasAuditoria, { ...CERO, ...c.ejecutadas }, c.fallidas]).toEqual([diasAuditoria, alcance!, 0])
    expect(alcance!.fase_b).toBeGreaterThan(alcance!.fase_c)
    // Una segunda corrida no encuentra nada más, y el conteo lo dice antes.
    expect((await contarSituaciones(db)).alcance).toEqual(CERO)
    expect((await correrRetencionInvitados(db)).ejecutadas).toEqual({})
  }
})

test("J2 · simulación: cuenta por fase y motivo sin tocar ningún pedido, y sólo vale con los plazos completos con los que se hizo", async () => {
  await viejo()
  await viejo({ dias: 40 })
  await viejo({ dias: 5 })
  await pedidoInvitado(db, neg)
  const sinFecha = await viejo()
  await sql(db, `UPDATE "pedidos" SET "entregadoFecha" = NULL WHERE "id" = $1`, sinFecha.id)
  await cambiarModo(db, "SIMULACION", "ana")
  const control = () => db.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })
  expect(await correrRetencionInvitados(db)).toEqual({ modo: "SIMULACION", situacion: { fase_a: { sin_plazo: 3, pedido_abierto: 1, sin_fecha_de_cierre: 1 } }, alcance: CERO, invalida: "plazos_incompletos" })
  expect((await control()).ultimaSimulacionEn).toBeNull() // sin plazos no hay nada que validar

  await configurarPlazos(db, PLAZOS, "ana")
  const antes = await foto(db)
  const situacion = { fase_a: { lista: 2, en_plazo: 1, pedido_abierto: 1, sin_fecha_de_cierre: 1 } }
  const alcance = { fase_a: 2, fase_b: 1, fase_c: 1 } // el más viejo haría las tres
  expect(await correrRetencionInvitados(db)).toEqual({ modo: "SIMULACION", situacion, alcance, invalida: null })
  const despues = await foto(db)
  expect(Object.keys(antes).filter((t) => antes[t] !== despues[t])).toEqual(["audit_logs", "retencion_invitados_control"]) // la constancia de la corrida
  expect((await control()).ultimaSimulacionEn).not.toBeNull()
  const constancia = await db.auditLog.findFirstOrThrow({ where: { accion: "retencion_invitados.simulacion" }, orderBy: { fecha: "desc" } })
  expect(JSON.parse(constancia.detalle)).toEqual({ valida: true, invalida: null, version: 2, plazos: PLAZOS, situacion, alcance })
  expect([(await control()).simulacionVersion, (await control()).simulacionAuditoriaId]).toEqual([2, constancia.id])

  // Cambiar cualquier valor la descarta, también por SQL directo.
  await configurarPlazos(db, { ...PLAZOS, enmascararNegocio: true }, "ana")
  expect((await control()).ultimaSimulacionEn).toBeNull()
  expect(await codigo(cambiarModo(db, "ACTIVO", "ana"))).toBe("DELIGO_C7_SIN_SIMULACION")
  await correrRetencionInvitados(db)
  expect(await codigo(sql(db, `UPDATE "retencion_invitados_control" SET "modo" = 'ACTIVO', "diasDatos" = 61`))).toBe("DELIGO_C7_SIN_SIMULACION")
  expect(await codigo(sql(db, `UPDATE "retencion_invitados_control" SET "modo" = 'ACTIVO', "diasDatos" = 61, "ultimaSimulacionEn" = now()`))).toBe("DELIGO_C7_SIN_SIMULACION")
  await cambiarModo(db, "ACTIVO", "ana")
  expect(await codigo(configurarPlazos(db, PLAZOS, "ana"))).toBe("DELIGO_C7_PLAZOS_EN_ACTIVO")
})

test("J3 · encender exige plazos, simulación, registro y una persona; en Production la base no lo admite de ninguna forma", async () => {
  expect(await codigo(cambiarModo(db, "ACTIVO", "ana"))).toBe("DELIGO_C7_SIN_SIMULACION")
  expect(await codigo(cambiarModo(db, "SIMULACION", " "))).toContain("RETENCION_SIN_PERSONA")
  await expect(configurarPlazos(db, { ...PLAZOS, diasAcceso: 29 }, "ana")).rejects.toThrow() // el acceso dura 30 días
  await activar()
  expect(await db.auditLog.findMany({ where: { recurso: "retencion_invitados", userId: "ana" }, orderBy: { fecha: "asc" }, select: { accion: true } }))
    .toEqual(["modo", "plazos", "modo", "modo"].map((x) => ({ accion: `retencion_invitados.${x}` })))

  await abrirNueva("production")
  const p = await viejo()
  await configurarPlazos(db, PLAZOS, "ana")
  await cambiarModo(db, "SIMULACION", "ana")
  expect(await correrRetencionInvitados(db)).toEqual({ modo: "SIMULACION", situacion: { fase_a: { lista: 1 } }, alcance: TODO, invalida: null }) // contar sí
  expect(await codigo(cambiarModo(db, "ACTIVO", "ana"))).toBe("DELIGO_C7_PRODUCTION_SIN_HABILITAR")
  expect(await codigo(sql(db, `UPDATE "retencion_invitados_control" SET "modo" = 'ACTIVO'`))).toBe("DELIGO_C7_PRODUCTION_SIN_HABILITAR")
  expect(await codigo(sql(db, `UPDATE "registro_control" SET "entorno" = 'testing'`))).toBe("DELIGO_RD_INMUTABLE")
  expect(await marcas(p.id)).toEqual(NADA)
})

test("J4 · recorrido completo en una corrida: retira lo previsto, con cada política, y no cambia nada comercial ni financiero", async () => {
  for (const enmascararNegocio of [false, true]) {
    await abrirNueva()
    const [propia, ajena] = [await sesion(db), await sesion(db)]
    const [p, hermano, vinculado, sinCuenta] = [await viejo({ sesionId: propia }), await viejo({ sesionId: propia, dias: 10 }), await viejo(), await viejo()]
    // Lo comercial del pedido: ítem, producto, stock y caja.
    const producto = await db.producto.create({ data: { negocioId: neg, nombre: "Pizza", precio: 617.25 } })
    await db.pedidoItem.create({ data: { pedidoId: p.id, productoId: producto.id, nombre: "Pizza", precio: 617.25, cantidad: 2 } })
    await db.movimientoInventario.create({ data: { negocioId: neg, productoId: producto.id, tipo: "PEDIDO", cantidad: 2, stockAntes: 10, stockDespues: 8, pedidoId: p.id } })
    await adjunto(db, p, "eliminado")
    // Una segunda sesión que recuperó el pedido y escribió; un canje inválido; cupos; una vinculación auditada.
    await sql(db, `INSERT INTO "accesos_pedido_invitado" ("pedidoId", "sesionId", "revocadoEn", "motivoRevocacion") VALUES ($1, $2, now() - interval '100 days', 'canje')`, p.id, ajena)
    await db.chatMensaje.create({ data: { pedidoId: p.id, remitente: "cliente", texto: TEXTOS.mensaje, autorInvitado: true, autorTipo: "invitado", autorRef: ajena } })
    await sql(db, `INSERT INTO "limites_actor" ("actorTipo", "actorRef") VALUES ('invitado', $1), ('invitado', $2)`, propia, ajena)
    await sql(db, `INSERT INTO "presupuesto_canje_invitado" ("ambito", "clave", "ventanaInicio", "usados", "limite") VALUES ('emision', $1, now(), 1, 5), ('confirmacion_invalida', $2, now(), 1, 5)`, p.id, ajena)
    const [titular, borrada] = [await cuenta(db), await cuenta(db)]
    for (const [x, c] of [[vinculado, titular], [sinCuenta, borrada]] as const) {
      await conIntencion(db, s, "vinculacion", x.id, (tx) => vincular(tx, x, c))
      await db.auditLog.create({ data: { userId: c, userType: "cliente", accion: "pedido.invitado_vinculado", recurso: "pedido", recursoId: x.id, detalle: JSON.stringify({ sesionInvitadaId: x.sesionId, vinculadoEn: "2026-01-01" }) } })
      await db.chatMensaje.create({ data: { pedidoId: x.id, remitente: "cliente", texto: "escrito con la cuenta", clienteId: c, autorTipo: "cliente", autorRef: c } })
    }
    await db.notificacion.create({ data: { userId: titular, userType: "cliente", tipo: "order_update", titulo: "Tu pedido", cuerpo: "Está en camino", pedidoId: vinculado.id } })
    await conIntencion(db, s, "cuenta_eliminada", borrada, (tx) => deleteClientAccountInTransaction(tx, borrada))
    await activar({ enmascararNegocio })

    const TOCA = ["accesos_pedido_invitado", "adjuntos_chat", "audit_logs", "chat_mensajes", "claves_recuperacion_invitado", "evaluaciones_cobertura", "intenciones_decision",
      "intentos_compra_invitado", "limites_actor", "notificaciones", "pedido_eventos", "pedidos", "pedidos_invitado", "presupuesto_canje_invitado", "registro_control",
      "registro_decisiones", "registro_sobres", "sesiones_invitado"]
    const antes = await foto(db)
    const filas = (c: PrismaClient) => c.pedido.findMany({ orderBy: { id: "asc" } })
    const pedidosAntes = await filas(db)
    expect(await correrRetencionInvitados(db)).toEqual({ modo: "ACTIVO", ejecutadas: { fase_a: 3, fase_b: 3, fase_c: 3 }, omitidas: {}, fallidas: 0, detenida: null })
    const despues = await foto(db)
    expect(Object.keys(antes).filter((t) => antes[t] !== despues[t]).sort()).toEqual(TOCA)
    // Del pedido sólo cambian los datos personales, su huella de envío y la revisión del chat.
    const cambian = new Set<string>()
    for (const [i, a] of pedidosAntes.entries()) for (const [k, v] of Object.entries((await filas(db))[i])) if (JSON.stringify(v) !== JSON.stringify((a as Record<string, unknown>)[k])) cambian.add(k)
    expect([...cambian].sort()).toEqual(["canceladoMotivo", "chatRevision", "clienteNombre", "direccion", "idempotencyFingerprint", "lat", "lng", "notas", "referencia"])

    for (const x of [p, vinculado, sinCuenta]) {
      expect(await marcas(x.id)).toEqual(HECHO)
      expect((await decisionesDe(x.id)).filter((t) => t.startsWith("fase_"))).toEqual(["fase_a", "fase_b", "fase_c"])
    }
    expect(await marcas(hermano.id)).toEqual(NADA)
    const nombre = async (id: string) => (await db.pedido.findUniqueOrThrow({ where: { id } })).clienteNombre
    expect([await nombre(p.id), await nombre(vinculado.id), await nombre(sinCuenta.id), await nombre(hermano.id)]).toEqual(["Invitado", "Invitado", "Usuario eliminado", TEXTOS.alias])
    const textos = async (id: string) => (await db.chatMensaje.findMany({ where: { pedidoId: id }, orderBy: [{ fecha: "asc" }, { id: "asc" }] })).map((m) => m.texto).sort()
    const oculto = "Mensaje no disponible"
    const delNegocio = enmascararNegocio ? oculto : "del negocio"
    expect(await textos(p.id)).toEqual([oculto, oculto, delNegocio].sort())
    expect(await textos(vinculado.id)).toEqual([oculto, delNegocio, "escrito con la cuenta"].sort())
    expect((await db.notificacion.findFirstOrThrow({ where: { userId: titular } })).cuerpo).toBe("Está en camino")
    // Dos sesiones distintas siguen siendo distintas dentro del pedido, y no se sabe cuáles eran.
    const autores = (await db.chatMensaje.findMany({ where: { pedidoId: p.id, autorTipo: "invitado" } })).map((m) => m.autorRef)
    expect([new Set(autores).size, autores.every((a) => a!.startsWith("anon-"))]).toEqual([2, true])
    // La sesión ajena terminó: no queda en ninguna columna. La propia sigue por su otro pedido, y sólo ahí.
    expect(await buscarEnTodaLaBase(db, ajena)).toEqual([])
    for (const x of [vinculado, sinCuenta]) expect(await buscarEnTodaLaBase(db, x.sesionId)).toEqual([])
    expect((await db.pedidoInvitado.findMany({ where: { sesionOrigenId: propia } })).map((x) => x.pedidoId)).toEqual([hermano.id])

    // El último pedido de la sesión cierra el círculo: ni un texto personal ni la sesión en toda la base.
    await sql(db, `UPDATE "pedidos" SET "entregadoFecha" = now() - interval '120 days' WHERE "id" = $1`, hermano.id)
    expect((await correrRetencionInvitados(db)).ejecutadas).toEqual({ fase_a: 1, fase_b: 1, fase_c: 1 })
    for (const t of [...Object.values(TEXTOS), propia]) expect([t, await buscarEnTodaLaBase(db, t)]).toEqual([t, []])
    expect((await verificarM85(db)).ok).toBe(true)
    // Repetir no hace nada, ni deja constancia de una corrida vacía.
    const quieto = await foto(db)
    expect(await correrRetencionInvitados(db)).toEqual({ modo: "ACTIVO", ejecutadas: {}, omitidas: {}, fallidas: 0, detenida: null })
    expect(await foto(db)).toEqual(quieto)
  }
})

test("J5 · a quién no le toca: abierto, en plazo hasta el último instante, retenido o en gracia, con archivos, y cada plazo por su cuenta", async () => {
  await activar({ diasDatos: 200, diasVinculos: 90 })
  const mediano = await viejo({ dias: 120 })
  // B en 200 y C en 90 días: C espera a B, no al revés.
  await correrRetencionInvitados(db)
  expect(await marcas(mediano.id)).toEqual([true, false, false])
  expect((await situacionDe(db, mediano.id))?.motivo).toBe("en_plazo")

  await activar({ diasAuditoria: 15 })
  await correrRetencionInvitados(db)
  // C cuenta también desde la última revocación, que fue recién, al cerrar el acceso.
  expect([await marcas(mediano.id), (await situacionDe(db, mediano.id))?.motivo]).toEqual([[true, true, false], "en_plazo"])

  await activar()
  const justo = await viejo()
  await sql(db, `UPDATE "pedidos" SET "entregadoFecha" = "fn_c3_ahora_utc"() - interval '30 days' + interval '10 minutes' WHERE "id" = $1`, justo.id)
  const casos = {
    abierto: await pedidoInvitado(db, neg),
    retenido: await viejo(), porMensaje: await viejo(), enGracia: await viejo(), liberado: await viejo(),
    denunciado: await viejo(), denunciaVencida: await viejo(), denunciaNueva: await viejo(), denunciaCubierta: await viejo(), conAdjunto: await viejo(), conUrl: await viejo(), urlDelNegocio: await viejo(),
  }
  const cancelado = await viejo()
  await sql(db, `UPDATE "pedidos" SET "estado" = 'cancelado', "entregadoFecha" = NULL, "canceladoFecha" = now() - interval '100 days' WHERE "id" = $1`, cancelado.id)
  await retener(casos.retenido.id, { desde: -1, hasta: 30 })
  await retener(casos.porMensaje.id, { desde: -1, hasta: 30, alcance: "seleccion" })
  await retener(casos.enGracia.id, { desde: -60, hasta: -29 })
  await retener(casos.liberado.id, { desde: -80, hasta: -31 })
  // Denunciar no crea una retención todavía (F19-D): sin ella no se toca; con una posterior ya terminada, no queda frenado para siempre.
  const denunciar = (id: string, hace: number) => db.denuncia.create({ data: { negocioId: neg, pedidoId: id, negocioNombre: "n", clienteNombre: "c", motivo: "otro", fecha: new Date(Date.now() - hace * DIA) } })
  await denunciar(casos.denunciado.id, 0)
  await denunciar(casos.denunciaVencida.id, 81)
  await retener(casos.denunciaVencida.id, { desde: -80, hasta: -31 })
  // Una retención terminada no cubre una denuncia que llegó después; otra retención posterior sí la cubre.
  for (const k of ["denunciaNueva", "denunciaCubierta"] as const) { await retener(casos[k].id, { desde: -90, hasta: -61 }); await denunciar(casos[k].id, 85); await denunciar(casos[k].id, 50) }
  await retener(casos.denunciaCubierta.id, { desde: -49, hasta: -31 })
  await adjunto(db, casos.conAdjunto, "vinculado")
  await sql(db, `UPDATE "chat_mensajes" SET "imagenUrl" = 'https://ejemplo.test/a.jpg' WHERE "pedidoId" = $1 AND "remitente" = 'cliente'`, casos.conUrl.id)
  await sql(db, `UPDATE "chat_mensajes" SET "imagenUrl" = 'https://ejemplo.test/b.jpg' WHERE "pedidoId" = $1 AND "remitente" <> 'cliente'`, casos.urlDelNegocio.id)
  await correrRetencionInvitados(db)
  const de = async (id: string) => [(await marcas(id)).filter(Boolean).length, (await situacionDe(db, id))?.motivo ?? "terminado"]
  expect(await de(justo.id)).toEqual([0, "en_plazo"])
  expect(Object.fromEntries(await Promise.all(Object.entries(casos).map(async ([k, p]) => [k, await de(p.id)])))).toEqual({
    abierto: [0, "pedido_abierto"],
    retenido: [1, "retenido"], porMensaje: [1, "retenido"], enGracia: [1, "retenido"], liberado: [3, "terminado"],
    denunciado: [1, "denunciado"], denunciaVencida: [3, "terminado"], denunciaNueva: [1, "denunciado"], denunciaCubierta: [3, "terminado"],
    conAdjunto: [1, "adjunto_pendiente"], conUrl: [1, "adjunto_pendiente"], urlDelNegocio: [3, "terminado"], // la política conserva lo del negocio
  })
  expect(await de(cancelado.id)).toEqual([3, "terminado"])
  for (const k of ["retenido", "porMensaje", "enGracia", "denunciado", "denunciaNueva", "conAdjunto", "conUrl"] as const) {
    expect((await db.pedido.findUniqueOrThrow({ where: { id: casos[k].id } })).direccion).toBe(TEXTOS.direccion) // ni una parte
  }
  expect((await db.pedido.findUniqueOrThrow({ where: { id: casos.abierto.id } })).estado).toBe("recibido") // nadie lo cierra
  expect(await codigo(conIntencion(db, s, "fase_b", casos.denunciado.id, (tx) => faseEn(tx, casos.denunciado.id, "fase_b", false)))).toBe("DELIGO_C7_DENUNCIA_SIN_RETENCION") // tampoco la base
  // Con la hora de la base, que corre: segundos antes del plazo no, y al cumplirse sí.
  const limite = (resta: string) => codigo(db.$transaction(async (tx) => {
    await sql(tx, `UPDATE "pedidos" SET "entregadoFecha" = "fn_c3_ahora_utc"() - interval '30 days' + interval '${resta}' WHERE "id" = $1`, justo.id)
    throw new Error(`DELIGO_X_${(await situacionDe(tx, justo.id))?.motivo.toUpperCase()}`)
  }))
  expect([await limite("5 seconds"), await limite("0")]).toEqual(["DELIGO_X_EN_PLAZO", "DELIGO_X_LISTA"])
  await sql(db, `UPDATE "pedidos" SET "entregadoFecha" = "entregadoFecha" - interval '11 minutes' WHERE "id" = $1`, justo.id)
  expect((await correrRetencionInvitados(db)).ejecutadas).toEqual({ fase_a: 1 })
  expect((await contarSituaciones(db)).conteo).toEqual({ fase_a: { pedido_abierto: 1 }, fase_b: { en_plazo: 1, retenido: 3, denunciado: 2, adjunto_pendiente: 2 } })
})

test("J6 · dos corridas a la vez se reparten los pedidos: cada fase una sola vez, sin interbloqueos y sin esperar a un pedido ocupado", async () => {
  await activar()
  const sesiones = await Promise.all(Array.from({ length: 3 }, () => sesion(db)))
  const pedidos = await Promise.all(Array.from({ length: 9 }, (_, i) => viejo({ sesionId: sesiones[i % 3] })))
  const ocupado = await viejo()
  const t = abierta(otra, (tx) => sql(tx, `SELECT 1 FROM "pedidos" WHERE "id" = $1 FOR UPDATE`, ocupado.id))
  await t.hecho
  const antes = (await s.listar(prefijoIntenciones("local"))).length
  const [x, y] = await Promise.all([correrRetencionInvitados(db), correrRetencionInvitados(otra)])
  expect([x.fallidas, y.fallidas]).toEqual([0, 0])
  await correrRetencionInvitados(db) // lo que una salteó porque lo tenía la otra
  // Si las dos anunciaron la misma fase, la segunda encuentra el pedido hecho y su intención queda anulada: consta, y no se repite nada.
  const suma = await db.registroDecision.groupBy({ by: ["tipo"], where: { sujetoId: { in: pedidos.map((p) => p.id) }, tipo: { startsWith: "fase_" } }, _count: true, orderBy: { tipo: "asc" } })
  expect(suma.map((f) => [f.tipo, f._count])).toEqual([["fase_a", 9], ["fase_b", 9], ["fase_c", 9]])
  for (const p of pedidos) expect(await marcas(p.id)).toEqual(HECHO)
  for (const id of sesiones) expect(await buscarEnTodaLaBase(db, id)).toEqual([])
  // El ocupado quedó intacto y ni siquiera se anunció.
  expect([await marcas(ocupado.id), x.omitidas!.ocupado! >= 1, await db.intencionDecision.count({ where: { sujetoId: ocupado.id } })]).toEqual([NADA, true, 0])
  expect((await s.listar(prefijoIntenciones("local"))).length - antes).toBe(await db.intencionDecision.count({ where: { tipo: { startsWith: "fase_" } } }))
  expect(await t.soltar()).toBe("ok")
  await correrRetencionInvitados(db)
  expect([await marcas(ocupado.id), await abiertas(), (await verificarM85(db)).ok]).toEqual([HECHO, 0, true])
})

test("J6 · carreras con retener, escribir, vincular y borrar la cuenta: gana el que llegó primero, en los dos órdenes", async () => {
  await activar()
  const clientes = await Promise.all(Array.from({ length: 2 }, () => cuenta(db)))
  const conFase = async (p: { id: string }, fase: string, otraOperacion: () => Promise<unknown>) => {
    // La fase va primero: la otra operación llega con la transacción de la fase todavía abierta y espera.
    let despues: Promise<string> | undefined
    const r = await correrRetencionInvitados(db, { lote: 1, ganchos: { antesDeConfirmar: async (_tx, id, f) => {
      if (id !== p.id || f !== fase) return
      despues = codigo(otraOperacion())
      await esperarBloqueadas(otra, 1)
    } } })
    return [r.fallidas, Object.keys(r.ejecutadas!), await despues]
  }
  // Retención primero: la corrida saltea el pedido y, ya confirmada, lo respeta.
  const a = await viejo()
  await correrRetencionInvitados(db, { lote: 1 })
  const i = await anunciar("retencion_creada", a.id)
  const t = abierta(otra, async (tx) => { await usar(tx, i); await retencion(tx, a.id, { desde: 0, hasta: 30 }) })
  await t.hecho
  expect((await correrRetencionInvitados(db)).omitidas).toEqual({ ocupado: 1 })
  expect(await t.soltar()).toBe("ok")
  await correrRetencionInvitados(db)
  expect([await marcas(a.id), (await situacionDe(db, a.id))?.motivo]).toEqual([[true, false, false], "retenido"])
  // Fase B primero: la retención espera y se crea sobre datos ya retirados. C queda frenada.
  const b = await viejo()
  await correrRetencionInvitados(db, { lote: 1 })
  const ib = await anunciar("retencion_creada", b.id)
  expect(await conFase(b, "fase_b", () => otra.$transaction(async (tx) => { await usar(tx, ib); await retencion(tx, b.id, { desde: 0, hasta: 30 }) }, { timeout: 30_000 }))).toEqual([0, ["fase_b"], "ok"])
  await correrRetencionInvitados(db)
  expect((await decisionesDe(b.id))).toEqual(["fase_a", "fase_b", "retencion_creada"])
  // Un mensaje que llega durante la fase B no entra: no puede quedar texto nuevo en un pedido ya saneado.
  const m = await viejo()
  await correrRetencionInvitados(db, { lote: 1 })
  expect(await conFase(m, "fase_b", () => otra.chatMensaje.create({ data: { pedidoId: m.id, remitente: "vendedor", texto: "tarde", autorTipo: "negocio", autorRef: neg } }))).toEqual([0, ["fase_b"], "DELIGO_C7_SANITIZADO"])
  await correrRetencionInvitados(db)
  // Borrar la cuenta vinculada durante la fase B: las dos terminan.
  const v = await viejo()
  await conIntencion(db, s, "vinculacion", v.id, (tx) => vincular(tx, v, clientes[0]))
  await correrRetencionInvitados(db, { lote: 1 })
  const baja = await anunciar("cuenta_eliminada", clientes[0])
  expect(await conFase(v, "fase_b", () => otra.$transaction(async (tx) => { await usar(tx, baja); await deleteClientAccountInTransaction(tx, clientes[0]) }, { timeout: 30_000 }))).toEqual([0, ["fase_b"], "ok"])
  await correrRetencionInvitados(db)
  expect([await marcas(v.id), await db.cliente.count({ where: { id: clientes[0] } })]).toEqual([HECHO, 0])
  // Y al revés: la baja en curso ocupa el pedido, la corrida lo saltea y después completa lo que falta.
  const w = await viejo()
  await conIntencion(db, s, "vinculacion", w.id, (tx) => vincular(tx, w, clientes[1]))
  await correrRetencionInvitados(db, { lote: 1 })
  const baja2 = await anunciar("cuenta_eliminada", clientes[1])
  const enCurso = abierta(otra, async (tx) => { await usar(tx, baja2); await deleteClientAccountInTransaction(tx, clientes[1]) })
  await enCurso.hecho
  expect((await correrRetencionInvitados(db)).omitidas).toEqual({ ocupado: 1 })
  expect(await enCurso.soltar()).toBe("ok")
  await correrRetencionInvitados(db)
  expect([await marcas(w.id), (await db.pedido.findUniqueOrThrow({ where: { id: w.id } })).clienteNombre]).toEqual([HECHO, "Usuario eliminado"])
  expect((await verificarM85(db)).ok).toBe(true)
})

/** Mientras la simulación cuenta, otra persona hace algo antes y después de esa lectura. */
function mientrasCuenta(antes: () => Promise<unknown>, despues: () => Promise<unknown>): PrismaClient {
  let contada = false
  return new Proxy(db, {
    get: (c, k) => {
      const v = Reflect.get(c, k, c)
      if (k !== "$transaction" || contada) return typeof v === "function" ? v.bind(c) : v
      return async (...a: unknown[]) => { contada = true; await antes(); const r = await (v as (...x: unknown[]) => Promise<unknown>).apply(c, a); await despues(); return r }
    },
  })
}

test("J12 · una simulación vale para una sola versión de la configuración: cambiar los plazos y volver a los mismos la descarta", async () => {
  await viejo({ dias: 40 })
  const A = { ...PLAZOS, diasAcceso: 50 }
  await configurarPlazos(db, A, "ana")
  await cambiarModo(db, "SIMULACION", "ana")
  const control = () => db.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })
  const nada = async () => {}
  // A → B antes de contar y B → A después: lo contado es de B, aunque al terminar los valores sean otra vez los de A.
  const r = await correrRetencionInvitados(mientrasCuenta(() => configurarPlazos(otra, PLAZOS, "eva"), () => configurarPlazos(otra, A, "eva")))
  expect(r).toEqual({ modo: "SIMULACION", situacion: { fase_a: { lista: 1 } }, alcance: { ...CERO, fase_a: 1 }, invalida: "configuracion_cambiada" }) // 40 días: sólo la A
  // A → B → A entero después de contar: los valores coinciden, la versión no.
  const r2 = await correrRetencionInvitados(mientrasCuenta(nada, async () => { await configurarPlazos(otra, PLAZOS, "eva"); await configurarPlazos(otra, A, "eva") }))
  expect(r2).toEqual({ modo: "SIMULACION", situacion: { fase_a: { en_plazo: 1 } }, alcance: CERO, invalida: "configuracion_cambiada" })
  expect([(await control()).diasAcceso, (await control()).ultimaSimulacionEn, await codigo(cambiarModo(db, "ACTIVO", "ana"))]).toEqual([50, null, "DELIGO_C7_SIN_SIMULACION"])
  // Apagada en el medio tampoco vale. Las tres dejaron constancia de que no sirven.
  expect((await correrRetencionInvitados(mientrasCuenta(nada, () => cambiarModo(otra, "APAGADO", "eva")))).invalida).toBe("fuera_de_simulacion")
  const constancias = (await db.auditLog.findMany({ where: { accion: "retencion_invitados.simulacion" }, orderBy: { fecha: "asc" } })).map((a) => JSON.parse(a.detalle) as { valida: boolean; version: number })
  expect(constancias.map((c) => [c.valida, c.version])).toEqual([[false, 3], [false, 4], [false, 6]])
  // Sin nadie en el medio vale, y queda atada a su versión y a su constancia.
  await cambiarModo(db, "SIMULACION", "ana")
  expect((await correrRetencionInvitados(db)).invalida).toBeNull()
  const c = await control()
  expect([c.version, c.simulacionVersion]).toEqual([6, 6])
  // La base no acepta una marca sin constancia, con la de otra versión, repetida, ni puesta al encender; ni una versión elegida a mano.
  const marcar = (id: string, version = 6) => codigo(sql(db, `UPDATE "retencion_invitados_control" SET "ultimaSimulacionEn" = now(), "simulacionVersion" = $2, "simulacionAuditoriaId" = $1`, id, version))
  const falsa = (detalle: object) => db.auditLog.create({ data: { userId: "x", userType: "sistema", accion: "retencion_invitados.simulacion", recurso: "retencion_invitados", detalle: JSON.stringify(detalle) } }).then((a) => a.id)
  for (const id of ["no-existe", c.simulacionAuditoriaId!, await falsa({ valida: true, version: 5 }), await falsa({ valida: false, version: 6 })]) expect(await marcar(id)).toBe("DELIGO_C7_SIMULACION_INVALIDA")
  expect(await marcar(await falsa({ valida: true, version: 7 }), 7)).toBe("DELIGO_C7_SIMULACION_INVALIDA")
  await sql(db, `UPDATE "retencion_invitados_control" SET "version" = 99`)
  expect(await control()).toMatchObject({ version: 6, simulacionVersion: 6 })
  expect(await codigo(cambiarModo(db, "ACTIVO", "ana"))).toBe("ok")
})

test("J12 · un corte nunca deja una simulación válida sin su auditoría, ni una constancia válida sin la marca", async () => {
  await configurarPlazos(db, PLAZOS, "ana")
  await cambiarModo(db, "SIMULACION", "ana")
  await sql(db, `CREATE FUNCTION "corte"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'DELIGO_X_CORTE'; END $$`)
  const estado = async () => [(await db.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })).ultimaSimulacionEn !== null, await db.auditLog.count({ where: { accion: "retencion_invitados.simulacion" } })]
  // El nombre hace que corra después de los triggers de C7: la marca ya estaba aceptada.
  for (const donde of [`BEFORE INSERT ON "audit_logs" FOR EACH ROW WHEN (NEW."accion" = 'retencion_invitados.simulacion')`, `AFTER UPDATE OF "ultimaSimulacionEn" ON "retencion_invitados_control" FOR EACH ROW`]) {
    await sql(db, `CREATE TRIGGER "zz_corte" ${donde} EXECUTE FUNCTION "corte"()`)
    expect(await codigo(correrRetencionInvitados(db))).toBe("DELIGO_X_CORTE")
    expect([await estado(), await codigo(cambiarModo(db, "ACTIVO", "ana"))]).toEqual([[false, 0], "DELIGO_C7_SIN_SIMULACION"])
    await sql(db, `DROP TRIGGER "zz_corte" ON "${donde.includes("audit_logs") ? "audit_logs" : "retencion_invitados_control"}"`)
  }
  expect([(await correrRetencionInvitados(db)).invalida, await estado()]).toEqual([null, [true, 1]])
})

test("J13 · denunciar durante una fase, en los dos órdenes: la denuncia espera a la fase en curso, y una fase no avanza sobre una denuncia en curso", async () => {
  const titular = await cuenta(db)
  const token = crypto.randomUUID()
  await db.sesion.create({ data: { userId: neg, userType: "negocio", token, expiresAt: new Date(Date.now() + DIA) } })
  const cookie = ["deligo_session", "deligo_session_negocio"].map((c) => `${c}=${token}`).join("; ")
  let ip = 0
  // La ruta real, con su transacción serializable y su reintento, sobre la misma base.
  const denunciar = async (pedidoId: string) => (await denuncias(new NextRequest("http://localhost/api/denuncias", { method: "POST", headers: { cookie, "content-type": "application/json", "x-forwarded-for": `10.0.0.${++ip}` }, // el límite es por IP
    body: JSON.stringify({ clienteId: titular, pedidoId, motivoTipo: "otro", motivo: "no retiró" }) }))).status
  const nuevo = async () => { const p = await viejo(); await conIntencion(db, s, "vinculacion", p.id, (tx) => vincular(tx, p, titular)); return p }
  const estado = async (id: string) => [await marcas(id), (await situacionDe(db, id))?.motivo ?? "terminado", await db.denuncia.count({ where: { pedidoId: id } })]
  await activar()

  for (const [fase, quedan, motivo] of [["fase_b", [true, true, false], "denunciado"], ["fase_c", HECHO, "terminado"]] as const) {
    // La fase va primero: la denuncia espera y se registra después. En B, la fase C queda frenada.
    const p = await nuevo()
    let respuesta: Promise<number> | undefined
    let antes = false
    await correrRetencionInvitados(db, { ganchos: { antesDeConfirmar: async (_tx, id, f) => {
      if (id !== p.id || f !== fase) return
      respuesta = denunciar(p.id).then((x) => { antes = true; return x })
      await esperarBloqueadas(otra, 1)
      expect(antes).toBe(false)
    } } })
    expect([await respuesta, await estado(p.id)]).toEqual([201, [[...quedan], motivo, 1]])

    // La denuncia va primero, todavía sin confirmar: la corrida saltea el pedido y, ya confirmada, lo respeta.
    const q = await nuevo()
    const faltan = fase === "fase_b" ? 1 : 2
    await correrRetencionInvitados(db, { lote: faltan })
    const t = abierta(otra, (tx) => tx.denuncia.create({ data: { clienteId: titular, negocioId: neg, pedidoId: q.id, negocioNombre: "n", clienteNombre: "c", motivo: "otro" } }))
    await t.hecho
    expect((await correrRetencionInvitados(db)).omitidas).toEqual({ ocupado: 1 })
    expect(await t.soltar()).toBe("ok")
    await correrRetencionInvitados(db)
    expect(await estado(q.id)).toEqual([[true, fase === "fase_c", false], "denunciado", 1])
    expect((await db.pedido.findUniqueOrThrow({ where: { id: q.id } })).direccion).toBe(fase === "fase_b" ? TEXTOS.direccion : null)
    // Una denuncia que se revierte no deja nada frenado.
    const r = await nuevo()
    const u = abierta(otra, async (tx) => { await tx.denuncia.create({ data: { clienteId: titular, negocioId: neg, pedidoId: r.id, negocioNombre: "n", clienteNombre: "c", motivo: "otro" } }) })
    await u.hecho
    await otra.$queryRaw`SELECT pg_terminate_backend(pid)::text FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`
    expect(await u.soltar()).not.toBe("ok")
    await correrRetencionInvitados(db)
    expect(await estado(r.id)).toEqual([HECHO, "terminado", 0])
  }

  // Denuncia, baja de la cuenta y ejecutor a la vez sobre los mismos pedidos: nadie se traba y cada pedido queda en un estado permitido.
  const varios = await Promise.all(Array.from({ length: 4 }, nuevo))
  const baja = await anunciar("cuenta_eliminada", titular)
  const [corrida, borrado, ...respuestas] = await Promise.all([correrRetencionInvitados(db),
    codigo(otra.$transaction(async (tx) => { await usar(tx, baja); await deleteClientAccountInTransaction(tx, titular) }, { timeout: 30_000 })), ...varios.map((p) => denunciar(p.id))])
  expect([corrida.fallidas, borrado, respuestas.filter((x) => ![201, 404, 409].includes(x))]).toEqual([0, "ok", []])
  await correrRetencionInvitados(db)
  for (const [i, p] of varios.entries()) {
    const [m, motivo, n] = await estado(p.id)
    expect([n, motivo]).toEqual(respuestas[i] === 201 ? [1, (m as boolean[])[2] ? "terminado" : "denunciado"] : [0, "terminado"])
  }
  expect((await verificarM85(db)).ok).toBe(true)
})

test("J7 · un corte en cualquier fase deja el pedido intacto y la corrida siguiente termina: por error, conexión perdida o proceso muerto", async () => {
  await activar()
  const orden = ["fase_a", "fase_b", "fase_c"] as const
  for (const corte of ["error", "conexion"] as const) {
    const p = await viejo()
    for (const [n, fase] of orden.entries()) {
      const datos = ["accesos_pedido_invitado", "adjuntos_chat", "chat_mensajes", "claves_recuperacion_invitado", "notificaciones", "pedido_eventos", "pedidos", "pedidos_invitado", "sesiones_invitado"]
      const antes = await foto(db, datos)
      let cortes = 0
      const r = await correrRetencionInvitados(db, { ganchos: { antesDeConfirmar: async (tx, _id, f) => {
        if (f !== fase) return
        cortes++
        if (corte === "error") throw new Error("corte")
        const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
        await otra.$queryRaw`SELECT pg_terminate_backend(${pid}::int)::text`
      } } })
      expect([cortes, r.fallidas, r.ejecutadas]).toEqual([1, 1, {}])
      expect(await foto(db, datos)).toEqual(antes)
      // Consta que se anunció y no se hizo: la intención quedó anulada, no abierta.
      expect(await abiertas()).toBe(0)
      expect((await correrRetencionInvitados(db, { lote: 1 })).ejecutadas).toEqual({ [fase]: 1 })
      expect((await marcas(p.id)).filter(Boolean).length).toBe(n + 1)
    }
  }
  // El proceso muere después de anunciar: nadie anula. La corrida siguiente cierra la intención vieja y ejecuta con otra.
  const p = await viejo()
  const muerta = await anunciar("fase_a", p.id)
  await correrRetencionInvitados(db, { lote: 0 })
  expect(await abiertas()).toBe(1) // reciente: podría ser de otra corrida en marcha
  await correrRetencionInvitados(db, { ganchos: { huerfanaMs: 0 } })
  expect((await db.intencionDecision.findUniqueOrThrow({ where: { id: muerta } })).resultado).toBe("anulada")
  expect([await marcas(p.id), await abiertas(), (await verificarM85(db)).ok]).toEqual([HECHO, 0, true])
})

test("J8 · apagar con una fase en curso: esa termina, no empieza otra, y cuando vuelve la orden ya no corre nada", async () => {
  await activar()
  const pedidos = [await viejo({ dias: 130 }), await viejo({ dias: 120 })]
  let apagado: Promise<string> | undefined
  let confirmado = false
  const r = await correrRetencionInvitados(db, { ganchos: { antesDeConfirmar: async () => {
    if (apagado) return
    apagado = codigo(cambiarModo(otra, "APAGADO", "ana")).then((x) => { confirmado = true; return x })
    await esperarBloqueadas(otra, 1)
    expect(confirmado).toBe(false) // espera a la fase en curso
  } } })
  expect(await apagado).toBe("ok")
  expect([r.ejecutadas, r.detenida]).toEqual([{ fase_a: 1 }, "apagada"])
  const quieto = await foto(db)
  expect(await correrRetencionInvitados(db)).toEqual({ modo: "APAGADO" })
  expect(await foto(db)).toEqual(quieto)
  expect(await Promise.all(pedidos.map(async (p) => (await marcas(p.id)).filter(Boolean).length))).toEqual([1, 0])
  await activar()
  expect((await correrRetencionInvitados(db)).ejecutadas).toEqual({ fase_a: 1, fase_b: 2, fase_c: 2 })
})

test("J9 · límites: un lote corta la corrida, el tiempo también, y la siguiente sigue donde quedó, del cierre más viejo al más nuevo", async () => {
  await activar()
  const [nuevo, antiguo] = [await viejo({ dias: 100 }), await viejo({ dias: 300 })]
  const r = await correrRetencionInvitados(db, { lote: 2 })
  expect([r.ejecutadas, r.detenida]).toEqual([{ fase_a: 2 }, "limite"])
  expect(await correrRetencionInvitados(db, { corridaMs: 0 })).toMatchObject({ ejecutadas: {}, detenida: "tiempo" })
  await correrRetencionInvitados(db, { lote: 1 })
  expect([await marcas(antiguo.id), await marcas(nuevo.id)]).toEqual([[true, true, false], [true, false, false]])
  // Un pedido que siempre falla no frena a los demás ni se reintenta sin fin en la misma corrida.
  let fallas = 0
  const c = await correrRetencionInvitados(db, { ganchos: { antesDeConfirmar: async (_tx, id) => { if (id === antiguo.id) { fallas++; throw new Error("siempre") } } } })
  expect([fallas, c.fallidas, await marcas(nuevo.id)]).toEqual([1, 1, HECHO])
  const constancias = await db.auditLog.findMany({ where: { accion: "retencion_invitados.corrida" } })
  const todo = JSON.stringify(constancias)
  for (const x of [nuevo.id, antiguo.id, nuevo.sesionId, TEXTOS.alias]) expect(todo).not.toContain(x) // sólo cantidades
})

test("J10 · sin registro externo íntegro no se ejecuta nada: apagado, caído, con respuesta perdida, alterado o bloqueado durante la corrida", async () => {
  await activar()
  const p = await viejo()
  const corrida = async (): Promise<[Corrida["detenida"], number]> => { const r = await correrRetencionInvitados(db); return [r.detenida, (await marcas(p.id)).filter(Boolean).length] }
  usarRegistroParaPruebas({ exigido: false })
  expect(await corrida()).toEqual(["registro_apagado", 0])
  usarRegistroParaPruebas({ exigido: true, contexto: null, problema: "REGISTRO_SIN_CONFIGURAR" })
  expect(await corrida()).toEqual(["registro_no_disponible", 0])
  usarRegistroParaPruebas({ exigido: true, contexto: s })
  s.caido = true
  expect(await corrida()).toEqual(["registro_no_disponible", 0])
  s.caido = false
  for (const falla of ["antes_de_guardar", "despues_de_guardar"] as const) {
    s.fallaProxima = falla
    expect(await corrida()).toEqual(["registro_no_disponible", 0])
    s.fallaProxima = null
    await sincronizarRegistro(db, s)
    expect(await abiertas()).toBe(0) // anulada: consta que no se ejecutó, haya llegado o no
  }
  // Un bloqueo que llega cuando la fase ya se anunció: la base la rechaza entera.
  const bloquear = async () => { await otra.registroControl.update({ where: { id: 1 }, data: { alteracionEn: new Date(), alteracionMotivos: "CADENA_ROTA" } }) }
  const crear = s.crear.bind(s)
  s.crear = async (k, v) => { const x = await crear(k, v); if (k.includes("/intenciones/")) await bloquear(); return x }
  expect(await corrida()).toEqual(["registro_no_disponible", 0])
  s.crear = crear
  expect(await corrida()).toEqual(["registro_no_integro", 0])
  await otra.registroControl.update({ where: { id: 1 }, data: { alteracionEn: null, alteracionResueltaPor: "ana" } })
  await db.intencionDecision.findMany({ where: { cerradaEn: null } }).then((xs) => Promise.all(xs.map((x) => anularIntencion(db, x.id))))
  await sincronizarRegistro(db, s)
  // Y una alteración de verdad, que nadie marcó todavía: falta la primera decisión. Sólo la ve una lectura completa.
  const [primera] = (await s.listar(prefijoDecisiones("local")))
  const original = s.objetos.get(primera)!
  s.objetos.delete(primera)
  expect(await corrida()).toEqual(["registro_no_integro", 0])
  s.objetos.set(primera, original)
  await otra.registroControl.updateMany({ where: { id: 1, alteracionEn: { not: null } }, data: { alteracionEn: null, alteracionResueltaPor: "ana" } })
  expect(await corrida()).toEqual([null, 3])
  expect((await verificarM85(db)).ok).toBe(true)
})

test("J11 · el negocio, el repartidor y la cuenta siguen viendo el pedido ya procesado, sin errores y sin los datos retirados", async () => {
  await activar({ enmascararNegocio: true })
  const [suelto, vinculado] = [await viejo(), await viejo()]
  const titular = await cuenta(db)
  await conIntencion(db, s, "vinculacion", vinculado.id, (tx) => vincular(tx, vinculado, titular))
  const repartidor = (await db.repartidor.create({ data: { nombre: "Repartidor", email: "rep@example.test", password: "fixture", negocios: { create: { negocioId: neg, negocioSlug: "s", negocioNombre: "n", codigoAcceso: "x" } } } })).id
  await db.pedido.updateMany({ where: { id: { in: [suelto.id, vinculado.id] } }, data: { repartidorId: repartidor, entregadoPorRepartidor: true } })
  await correrRetencionInvitados(db)
  const pedir = async (ruta: (req: NextRequest) => Promise<Response>, camino: string, userId: string, userType: string) => {
    const token = crypto.randomUUID()
    await db.sesion.create({ data: { userId, userType, token, expiresAt: new Date(Date.now() + DIA) } })
    const cookie = ["deligo_session", `deligo_session_${userType}`].map((c) => `${c}=${token}`).join("; ")
    const res = await ruta(new NextRequest(`http://localhost${camino}`, { headers: { cookie } }))
    return [res.status, await res.text()] as const
  }
  const ver = (id: string) => (req: NextRequest) => chat(req, { params: Promise.resolve({ pedidoId: id }) })
  const vistas = {
    negocio: await pedir(pedidosDeNegocio, "/api/negocio/pedidos?limit=50", neg, "negocio"),
    conversaciones: await pedir(conversaciones, "/api/chat/conversaciones", neg, "negocio"),
    chat: await pedir(ver(suelto.id), `/api/chat/mensajes/${suelto.id}`, neg, "negocio"),
    repartidor: await pedir(entregados, "/api/repartidor/pedidos-entregados?history=true", repartidor, "repartidor"),
    cuenta: await pedir(pedidosDeCuenta, "/api/cliente/pedidos", titular, "cliente"),
  }
  for (const [nombre, [estado, cuerpo]] of Object.entries(vistas)) {
    expect([nombre, estado]).toEqual([nombre, 200])
    for (const texto of [...Object.values(TEXTOS), suelto.sesionId, vinculado.sesionId]) expect([nombre, cuerpo.includes(texto)]).toEqual([nombre, false])
  }
  for (const v of ["negocio", "repartidor"] as const) expect([v, vistas[v][1].includes(suelto.id), vistas[v][1].includes("Invitado")]).toEqual([v, true, true])
  expect(vistas.chat[1]).toContain("Mensaje no disponible")
  expect(vistas.cuenta[1]).toContain(vinculado.id)
})
