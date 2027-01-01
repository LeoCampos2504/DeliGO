/// <reference types="bun-types" />
// T7-F19-C7 etapa 3: rutas del panel de SuperAdmin sobre PostgreSQL real y registro SIMULADO.
//   S1 autorización y origen · S2 recorrido completo con auditoría · S3 lo que la pantalla no puede saltear, y Production
//   S4 sin datos personales: abiertos, incidencias e historial · S5 dos personas, apagado durante una fase y simulación a la vez · S6 registro externo
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { GET as conteo } from "@/app/api/superadmin/retencion-invitados/conteo/route"
import { GET as ver, PATCH as cambiar } from "@/app/api/superadmin/retencion-invitados/route"
import { POST as simular } from "@/app/api/superadmin/retencion-invitados/simulacion/route"
import { usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { correrRetencionInvitados } from "@/lib/retencion-invitados/ejecutor"
import type { EstadoRetencion } from "@/lib/retencion-invitados/panel"
import { createSuperadminSession, SUPERADMIN_SESSION_COOKIE_NAME } from "@/lib/superadmin-auth"
import {
  abrir, borrarBasesDePrueba, conIntencion, copiarBase, crearPlantilla, cuenta, DIA, esperarBloqueadas, foto, iniciarRegistro, negocio, pedidoInvitado, RegistroDePrueba,
  retencion, sincronizarRegistro, sql, TEXTOS, vincular,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)
const PLAZOS = { diasAcceso: 30, diasDatos: 60, diasVinculos: 90, diasAuditoria: 0, enmascararNegocio: false }
const RUTA = "http://localhost/api/superadmin/retencion-invitados"
const MOTIVO = "prueba del panel"
let plantilla: string
let db: PrismaClient
let otra: PrismaClient
let neg: string
let s: RegistroDePrueba
let cookie: string
let admin: string
let numero = 0

async function abrirNueva(entorno: "local" | "production" = "local") {
  const base = await copiarBase(plantilla, `s${++numero}`)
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
  admin = (await db.superAdmin.create({ data: { email: "admin@example.test", googleSub: `sub-${numero}`, activo: true } })).id
  cookie = `${SUPERADMIN_SESSION_COOKIE_NAME}=${await createSuperadminSession(admin)}`
}
beforeAll(async () => { plantilla = await crearPlantilla() })
beforeEach(async () => { await abrirNueva() })
afterAll(async () => { usarRegistroParaPruebas(null); await borrarBasesDePrueba() })

let ip = 0
type Ruta = (req: NextRequest) => Promise<Response>
async function pedir(ruta: Ruta, metodo: string, body?: unknown, cabeceras: Record<string, string> = {}) {
  const headers = { cookie, origin: "http://localhost", "x-forwarded-for": `10.1.${numero}.${++ip % 250}`, ...cabeceras }
  const res = await ruta(new NextRequest(RUTA, { method: metodo, headers, body: body === undefined ? undefined : JSON.stringify(body) }))
  return { status: res.status, cache: res.headers.get("cache-control"), texto: await res.clone().text(), json: (await res.json().catch(() => null)) as { code?: string; invalida?: string | null; situacion?: unknown } }
}
const estado = async () => JSON.parse((await pedir(ver, "GET")).texto) as EstadoRetencion
const plazos = async (p: object = {}, mas: object = {}) => pedir(cambiar, "PATCH", { accion: "plazos", version: (await estado()).version, motivo: MOTIVO, plazos: { ...PLAZOS, ...p }, ...mas })
const modo = async (hasta: string, mas: object = {}) => { const e = await estado(); return pedir(cambiar, "PATCH", { accion: "modo", desde: e.modo, hasta, version: e.version, motivo: MOTIVO, confirmacion: hasta, ...mas }) }
const corto = (r: Awaited<ReturnType<typeof pedir>>) => [r.status, r.json?.code ?? "ok"]
const control = () => db.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })
async function activar() {
  for (const r of [await plazos(), await modo("SIMULACION"), await pedir(simular, "POST"), await modo("ACTIVO")]) expect(r.status).toBe(200)
}

test("S1 · sólo una sesión de SuperAdmin vigente, y las escrituras sólo desde el mismo sitio: nadie más lee ni cambia nada", async () => {
  await pedidoInvitado(db, neg)
  const cliente = await cuenta(db)
  const ajenas: string[] = [""]
  for (const [userType, userId] of [["cliente", cliente], ["negocio", neg]] as const) {
    const token = crypto.randomUUID()
    await db.sesion.create({ data: { userId, userType, token, expiresAt: new Date(Date.now() + DIA) } })
    ajenas.push(`deligo_session=${token}; deligo_session_${userType}=${token}; ${SUPERADMIN_SESSION_COOKIE_NAME}=${token}`)
  }
  const vencida = await createSuperadminSession(admin)
  await sql(db, `UPDATE "sesiones" SET "expiresAt" = now() - interval '1 minute' WHERE "id" = (SELECT "id" FROM "sesiones" WHERE "userType" = 'superadmin' ORDER BY "createdAt" DESC LIMIT 1)`)
  ajenas.push(`${SUPERADMIN_SESSION_COOKIE_NAME}=${vencida}`)
  const todas: Array<[Ruta, string, unknown?]> = [[ver, "GET"], [conteo, "GET"], [simular, "POST"],
    [cambiar, "PATCH", { accion: "plazos", version: 1, motivo: MOTIVO, plazos: PLAZOS }], [cambiar, "PATCH", { accion: "modo", desde: "APAGADO", hasta: "SIMULACION", version: 1, motivo: MOTIVO, confirmacion: "SIMULACION" }]]
  const datos = ["retencion_invitados_control", "audit_logs", "pedidos", "pedidos_invitado", "registro_decisiones"]
  const antes = await foto(db, datos)
  for (const c of ajenas) for (const [ruta, metodo, body] of todas) {
    const r = await pedir(ruta, metodo, body, { cookie: c })
    expect([r.status, r.json]).toEqual([401, { error: "Acceso denegado" } as never])
  }
  for (const [ruta, metodo, body] of todas.filter(([, m]) => m !== "GET")) for (const origin of ["https://otro.test", "null"]) expect((await pedir(ruta, metodo, body, { origin })).status).toBe(403)
  expect(await foto(db, datos)).toEqual(antes)
  // Con la sesión correcta sí, y sin caché. Una cuenta desactivada la pierde en el acto.
  expect([(await pedir(ver, "GET")).status, (await pedir(ver, "GET")).cache]).toEqual([200, "private, no-store"])
  await db.superAdmin.update({ where: { id: admin }, data: { activo: false } })
  expect((await pedir(ver, "GET")).status).toBe(401)
})

test("S2 · recorrido completo: plazos, simulación, encendido, corrida y apagado, cada paso con persona, motivo y valores anteriores en la auditoría", async () => {
  const p = await pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA })
  const alcance = { fase_a: 1, fase_b: 1, fase_c: 1 } // las tres seguidas, aunque hoy le toque la primera
  expect(await estado()).toMatchObject({ modo: "APAGADO", version: 1, plazos: { diasAcceso: null, enmascararNegocio: null }, simulacion: null, impedimentos: ["plazos_incompletos", "sin_simulacion"], historial: [] })
  expect(corto(await pedir(simular, "POST"))).toEqual([409, "FUERA_DE_SIMULACION"])
  expect((await plazos()).status).toBe(200)
  expect((await modo("SIMULACION")).status).toBe(200)
  const antes = await foto(db)
  const r = await pedir(simular, "POST")
  expect(r.json).toEqual({ situacion: { fase_a: { lista: 1 } }, alcance, invalida: null } as never)
  const despues = await foto(db)
  expect(Object.keys(antes).filter((t) => antes[t] !== despues[t])).toEqual(["audit_logs", "retencion_invitados_control"])
  expect(await estado()).toMatchObject({ impedimentos: [], simulacion: { situacion: { fase_a: { lista: 1 } }, alcance } })
  expect((await modo("ACTIVO")).status).toBe(200)
  expect(corto(await plazos({ diasDatos: 61 }))).toEqual([409, "DELIGO_C7_PLAZOS_EN_ACTIVO"])
  expect((await correrRetencionInvitados(db)).ejecutadas).toEqual({ fase_a: 1, fase_b: 1, fase_c: 1 })
  expect((await modo("APAGADO", { motivo: "" })).status).toBe(200)
  const e = await estado()
  expect(e.historial.map((x) => [x.tipo, x.por, x.motivo])).toEqual([["modo", "superadmin", null], ["corrida", "sistema", null], ["modo", "superadmin", MOTIVO], ["simulacion", "superadmin", null], ["modo", "superadmin", MOTIVO], ["plazos", "superadmin", MOTIVO]])
  expect(e.historial[1].corrida).toEqual({ ejecutadas: { fase_a: 1, fase_b: 1, fase_c: 1 }, omitidas: {}, fallidas: 0, detenida: null })
  const auditoria = (await db.auditLog.findMany({ where: { recurso: "retencion_invitados", userType: "superadmin" }, orderBy: { fecha: "asc" } })).map((a) => [a.userId, a.ip.startsWith("10.1."), JSON.parse(a.detalle)])
  expect(auditoria[0]).toEqual([admin, true, { ...PLAZOS, antes: { diasAcceso: null, diasDatos: null, diasVinculos: null, diasAuditoria: null, enmascararNegocio: null }, version: 2, motivo: MOTIVO }])
  expect(auditoria.at(-1)).toEqual([admin, true, { modo: "APAGADO", antes: { modo: "ACTIVO" }, version: 2, motivo: null }])
  // Y los cambios de modo constan también en el registro de decisiones.
  expect((await db.registroDecision.findMany({ where: { sujetoId: "retencion_invitados" }, orderBy: { id: "asc" } })).map((d) => (d.datos as { valor: string }).valor)).toEqual(["SIMULACION", "ACTIVO", "APAGADO"])
  expect((await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: p.id } })).desvinculadoEn).not.toBeNull()
})

test("S3 · llamar a la ruta sin la pantalla no saltea nada: confirmación, motivo, transición, mínimos, versión y simulación; en Production no se enciende", async () => {
  const quieto = async () => { const c = await control(); return [c.modo, c.version, await db.auditLog.count({ where: { recurso: "retencion_invitados" } })] }
  for (const body of [null, {}, { accion: "modo" }, { accion: "plazos", version: 1, motivo: MOTIVO, plazos: { ...PLAZOS, extra: 1 } }, { accion: "plazos", version: 1, motivo: "corto", plazos: PLAZOS },
    ...[{ diasAcceso: 29 }, { diasDatos: 0 }, { diasVinculos: 1.5 }, { diasAuditoria: -1 }, { diasDatos: 3651 }, { diasDatos: "60" }, { enmascararNegocio: "si" }].map((x) => ({ accion: "plazos", version: 1, motivo: MOTIVO, plazos: { ...PLAZOS, ...x } })),
    { accion: "recuperar" }, { accion: "modo", desde: "APAGADO", hasta: "SIMULACION", version: 1, motivo: MOTIVO, confirmacion: "SIMULACION", ultimaSimulacionEn: "2027-01-01" }]) {
    expect(corto(await pedir(cambiar, "PATCH", body))).toEqual([400, "CAMBIO_INVALIDO"])
  }
  expect(corto(await modo("SIMULACION", { confirmacion: "" }))).toEqual([400, "SIN_CONFIRMACION"])
  expect(corto(await modo("SIMULACION", { motivo: "" }))).toEqual([400, "SIN_MOTIVO"])
  expect(corto(await modo("ACTIVO"))).toEqual([409, "TRANSICION_INVALIDA"])
  expect(corto(await modo("ACTIVO", { desde: "SIMULACION" }))).toEqual([409, "RETENCION_CAMBIADA"]) // mentir sobre el modo actual no sirve
  expect(await quieto()).toEqual(["APAGADO", 1, 0])

  await modo("SIMULACION")
  expect((await pedir(simular, "POST")).json.invalida).toBe("plazos_incompletos")
  expect(corto(await modo("ACTIVO"))).toEqual([409, "DELIGO_C7_SIN_SIMULACION"])
  await plazos()
  await pedir(simular, "POST")
  await plazos({ diasDatos: 61 }) // la descarta
  expect([(await estado()).impedimentos, corto(await modo("ACTIVO"))]).toEqual([["sin_simulacion"], [409, "DELIGO_C7_SIN_SIMULACION"]])
  await pedir(simular, "POST")
  await db.$transaction(async (tx) => { await sql(tx, `SET LOCAL session_replication_role = replica`); await sql(tx, `UPDATE "retencion_invitados_control" SET "ultimaSimulacionEn" = now() - interval '25 hours'`) })
  expect([(await estado()).impedimentos, corto(await modo("ACTIVO"))]).toEqual([["simulacion_vencida"], [409, "DELIGO_C7_SIN_SIMULACION"]])

  await abrirNueva("production")
  await pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA })
  expect([(await plazos()).status, (await modo("SIMULACION")).status, (await pedir(simular, "POST")).json]).toEqual([200, 200, { situacion: { fase_a: { lista: 1 } }, alcance: { fase_a: 1, fase_b: 1, fase_c: 1 }, invalida: null } as never])
  const antes = await quieto()
  expect([(await estado()).impedimentos, corto(await modo("ACTIVO"))]).toEqual([["production"], [409, "DELIGO_C7_PRODUCTION_SIN_HABILITAR"]])
  expect(await quieto()).toEqual(antes) // ni siquiera una constancia de algo que no pasó
})

test("S4 · ninguna respuesta lleva datos personales; los abiertos, las incidencias y el historial son los que corresponden", async () => {
  const abiertos = [await pedidoInvitado(db, neg), await pedidoInvitado(db, neg)]
  await sql(db, `UPDATE "pedidos" SET "fecha" = now() - interval '9 days' WHERE "id" = $1`, abiertos[1].id)
  const [p, q] = [await pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA }), await pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA })]
  const titular = await cuenta(db)
  await conIntencion(db, s, "vinculacion", p.id, (tx) => vincular(tx, p, titular))
  await activar()
  await correrRetencionInvitados(db, { lote: 4 }) // A y B de los dos
  await conIntencion(db, s, "retencion_creada", q.id, (tx) => retencion(tx, q.id, { desde: 0, hasta: 30 }))
  await db.denuncia.create({ data: { clienteId: titular, negocioId: neg, pedidoId: p.id, negocioNombre: "n", clienteNombre: "ZDENUNCIADOZ", motivo: "ZMOTIVODENUNCIAZ" } })
  const e = await estado()
  const nombre = (await db.negocio.findUniqueOrThrow({ where: { id: neg } })).nombre
  expect(e.abiertos).toEqual({ total: 2, pedidos: [abiertos[1], abiertos[0]].map((x) => ({ id: x.id, negocio: "negocio", estado: "recibido", creadoEn: expect.any(String) })) })
  expect(e.incidencias).toEqual({ retencionesTardias: 1, denunciasTardias: 1, fasesSinResultado: 0 })
  const c = await pedir(conteo, "GET")
  expect(c.json.situacion).toEqual({ fase_a: { pedido_abierto: 2 }, fase_c: { retenido: 1, denunciado: 1 } })
  for (const t of [JSON.stringify(e), c.texto, (await pedir(simular, "POST")).texto]) {
    for (const x of [...Object.values(TEXTOS), titular, `${titular}@example.test`, "ZDENUNCIADOZ", "ZMOTIVODENUNCIAZ", "admin@example.test", admin, nombre, p.sesionId, abiertos[0].sesionId, "10.1."]) expect([x, t.includes(x)]).toEqual([x, false])
  }
  // Una constancia rota o de otra versión no rompe el panel, ni filtra campos que no conoce.
  await db.auditLog.createMany({ data: [["retencion_invitados.corrida", "{"], ["retencion_invitados.corrida", JSON.stringify({ ejecutadas: {}, pedido: p.id })], ["retencion_invitados.otra", "{}"]].map(([accion, detalle]) => ({ userId: "sistema", userType: "sistema", accion, recurso: "retencion_invitados", recursoId: "1", detalle })) })
  const r = await pedir(ver, "GET")
  expect([r.status, r.texto.includes(p.id)]).toEqual([200, false])
})

test("S5 · dos personas a la vez, apagado con una fase en curso y simulación mientras cambia la configuración", async () => {
  // Dos que guardan desde la misma pantalla: gana una y la otra se entera.
  const body = (diasDatos: number) => ({ accion: "plazos", version: 1, motivo: MOTIVO, plazos: { ...PLAZOS, diasDatos } })
  const dos = await Promise.all([pedir(cambiar, "PATCH", body(70)), pedir(cambiar, "PATCH", body(80))])
  expect(dos.map((r) => r.status).sort()).toEqual([200, 409])
  const c = await control()
  expect([c.version, c.diasDatos]).toEqual([2, dos[0].status === 200 ? 70 : 80])
  expect(await db.auditLog.count({ where: { accion: "retencion_invitados.plazos" } })).toBe(1)
  // Encender con una pantalla vieja: alguien cambió los plazos y volvió a simular después.
  await modo("SIMULACION")
  const vieja = await estado()
  await plazos()
  await pedir(simular, "POST")
  expect(corto(await pedir(cambiar, "PATCH", { accion: "modo", desde: "SIMULACION", hasta: "ACTIVO", version: vieja.version, motivo: MOTIVO, confirmacion: "ACTIVO" }))).toEqual([409, "RETENCION_CAMBIADA"])
  // Simular y guardar a la vez, varias veces: nunca queda válida una simulación de otra versión.
  for (const dias of [61, 62, 63]) {
    await Promise.all([pedir(simular, "POST"), plazos({ diasDatos: dias })])
    const x = await control()
    expect([x.diasDatos, x.simulacionVersion === null || x.simulacionVersion === x.version]).toEqual([dias, true])
  }
  await plazos()
  await pedir(simular, "POST")
  expect((await modo("ACTIVO")).status).toBe(200)
  // Apagar con una fase en curso, desde una pantalla vieja: espera a que termine, y cuando responde ya no corre nada.
  for (let n = 0; n < 2; n++) await pedidoInvitado(db, neg, { cerradoHaceMs: 120 * DIA })
  let apagado: Promise<number> | undefined
  let listo = false
  const corrida = await correrRetencionInvitados(otra, { ganchos: { antesDeConfirmar: async () => {
    if (apagado) return
    apagado = pedir(cambiar, "PATCH", { accion: "modo", desde: "SIMULACION", hasta: "APAGADO", version: 1, confirmacion: "APAGADO" }).then((r) => { listo = true; return r.status })
    await esperarBloqueadas(db, 1)
    expect(listo).toBe(false)
  } } })
  expect([await apagado, corrida.ejecutadas, corrida.detenida, (await estado()).modo]).toEqual([200, { fase_a: 1 }, "apagada", "APAGADO"])
})

test("S5 · apagar no tiene tope de pedidos; los demás cambios sí", async () => {
  const mismaIp = { "x-forwarded-for": "10.9.9.9" }
  let ultimo = 200
  for (let n = 0; n < 40 && ultimo !== 429; n++) ultimo = (await pedir(cambiar, "PATCH", {}, mismaIp)).status
  expect(ultimo).toBe(429)
  expect((await pedir(simular, "POST", undefined, mismaIp)).status).toBe(429)
  expect((await pedir(cambiar, "PATCH", { accion: "modo", desde: "ACTIVO", hasta: "APAGADO", version: 1, confirmacion: "APAGADO" }, mismaIp)).status).toBe(200)
})

test("S6 · el registro externo caído, bloqueado o sin configurar se muestra, no rompe el panel y desde acá no se puede levantar", async () => {
  await plazos()
  await modo("SIMULACION")
  await pedir(simular, "POST")
  await sincronizarRegistro(db, s)
  await sql(db, `INSERT INTO "registro_copias" ("motivo", "ultimaSecuencia", "objetos", "integro", "hashArchivo") VALUES ('diaria', 1, 1, true, repeat('a', 64))`)
  const sano = (await estado()).registro
  expect(sano).toMatchObject({ entorno: "local", bloqueo: null, estado: "consultado", sinExportar: 0, alertas: [] })
  expect([sano.ultimaCopiaEn !== null, sano.ultimoLatidoHaceMs !== null]).toEqual([true, true])
  s.caido = true
  expect((await estado()).registro).toMatchObject({ estado: "consultado", ultimoLatidoHaceMs: null, alertas: ["REGISTRO_INACCESIBLE"] })
  s.caido = false
  const leer = s.leer.bind(s)
  const listar = s.listar.bind(s)
  const nunca = () => new Promise<never>(() => {}) // no responde nunca
  Object.assign(s, { leer: nunca, listar: nunca })
  const t0 = performance.now()
  expect([(await estado()).registro.estado, performance.now() - t0 < 15_000]).toEqual(["no_responde", true])
  Object.assign(s, { leer, listar })
  for (const [contexto, impedimento] of [[{ exigido: false } as const, "registro_sin_configurar"], [{ exigido: true, contexto: null, problema: "REGISTRO_SIN_CONFIGURAR" } as const, "registro_sin_configurar"]] as const) {
    usarRegistroParaPruebas(contexto)
    const e = await estado()
    expect([e.registro.estado, e.impedimentos]).toEqual(["sin_configurar", [impedimento]])
  }
  usarRegistroParaPruebas({ exigido: true, contexto: s })
  await db.registroControl.update({ where: { id: 1 }, data: { conflictoEn: new Date() } })
  const e = await estado()
  expect([e.registro.bloqueo, e.impedimentos, e.registro.alertas.includes("CONFLICTO")]).toEqual(["conflicto", ["registro_bloqueado"], true])
  expect(corto(await modo("ACTIVO"))).toEqual([409, "DELIGO_C7_SIN_REGISTRO"])
  expect((await modo("APAGADO")).status).toBe(200) // apagar se puede siempre
  expect((await db.registroControl.findUniqueOrThrow({ where: { id: 1 } })).conflictoEn).not.toBeNull()
})
