/// <reference types="bun-types" />
// T7-F19-C7 etapa 2C: lo que la retención ya retiró no vuelve al restaurar un respaldo anterior. PostgreSQL real y registro SIMULADO;
// con DELIGO_C7_PG_BIN, el respaldo es de pg_dump y pg_restore.
//   Y1 · recorrido con la herramienta del operador: respaldo anterior a todo, ejecutor real, base perdida, recuperar y abrir.
//   Y2 · sin almacén de adjuntos, o si el archivo no se puede borrar, se detiene sin perder nada y después sigue.
//   Y3 · cortes al repetir cada fase.   Y4 · una fase de resultado incierto la resuelve una persona.   Y5 · una denuncia del respaldo ya borrada.
import { usarBase } from "../../tests/t7-f19-c7-base-propia"
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import type { PrismaClient } from "@prisma/client"
import { AlmacenAdjuntosNoDisponible, usarAlmacenAdjuntosParaPruebas, type AlmacenAdjuntos } from "@/lib/adjuntos-chat/almacen"
import { encolarBorradoEn } from "@/lib/adjuntos-chat/autoridad"
import { procesarBorradosPrivados } from "@/lib/adjuntos-chat/borrado"
import { deleteClientAccountInTransaction } from "@/lib/client-account-deletion"
import { usarRegistroParaPruebas } from "@/lib/registro-decisiones/configuracion"
import { emitirLatido } from "@/lib/registro-decisiones/latidos"
import * as registro from "@/lib/registro-decisiones/registro"
import { evaluarApertura, importarRegistro, reaplicarDecisiones, type Aplicadores } from "@/lib/registro-decisiones/restauracion"
import { verificarM85 } from "@/lib/registro-decisiones/verificador-m85"
import { cambiarModo, configurarPlazos } from "@/lib/retencion-invitados/control"
import { correrRetencionInvitados } from "@/lib/retencion-invitados/ejecutor"
import { APLICADORES_DE_FASES, prepararFases } from "@/lib/retencion-invitados/recuperacion"
import { clienteOperador, correr } from "../../scripts/registro/operador"
import {
  abrir, adjunto, borrarBasesDePrueba, buscarEnTodaLaBase, conIntencion, copiarBase, crearPlantilla, cuenta, DIA, foto, negocio, pedidoInvitado, RegistroDePrueba,
  sql, TEXTOS, urlDe, vincular,
} from "../../tests/t7-f19-c7-apoyo"

setDefaultTimeout(120_000)

let plantilla: string
let numero = 0
const objetos = new Set<string>()
let fallaBorrado = false
const almacen: AlmacenAdjuntos = {
  async put({ storageKey }) { objetos.add(storageKey) },
  async get() { throw new Error("sin uso") },
  async exists({ storageKey }) { return objetos.has(storageKey) },
  async delete({ storageKey }) { if (fallaBorrado) throw new Error("caído"); objetos.delete(storageKey) },
  async list() { return { items: [], cursor: null } },
}
beforeAll(async () => { plantilla = await crearPlantilla() })
beforeEach(() => { objetos.clear(); fallaBorrado = false; usarAlmacenAdjuntosParaPruebas(almacen) })
afterAll(async () => { usarAlmacenAdjuntosParaPruebas(null); usarRegistroParaPruebas(null); await borrarBasesDePrueba() })

const HACE = (min: number) => new Date(Date.now() - min * 60_000)
const aislado = () => ["--falla", HACE(9).toISOString(), "--servidor-anterior-detenido"]
const PLAZOS = { diasAcceso: 30, diasDatos: 60, diasVinculos: 90, diasAuditoria: 0, enmascararNegocio: false }

interface Original { base: string; db: PrismaClient; s: RegistroDePrueba; neg: string }
async function original(): Promise<Original> {
  const base = await copiarBase(plantilla, `y${++numero}`)
  const o = { base, db: abrir(base), s: new RegistroDePrueba(), neg: "" }
  await registro.iniciarRegistro(o.db, o.s)
  await registro.sincronizarRegistro(o.db, o.s)
  await o.db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } })
  o.neg = await negocio(o.db)
  usarBase(o.db)
  usarRegistroParaPruebas({ exigido: true, contexto: o.s })
  return o
}
async function respaldar(o: Original) {
  await registro.sincronizarRegistro(o.db, o.s)
  await o.db.$disconnect()
  return copiarBase(o.base, `z${++numero}`)
}
async function activar(db: PrismaClient, enmascararNegocio: boolean) {
  await configurarPlazos(db, { ...PLAZOS, enmascararNegocio }, "ana")
  await cambiarModo(db, "SIMULACION", "ana")
  await correrRetencionInvitados(db)
  await cambiarModo(db, "ACTIVO", "ana")
}
/** Lo que queda afuera al perderse la base: todo exportado, y el último latido de hace 10 minutos. */
async function perder(o: Original) { await registro.sincronizarRegistro(o.db, o.s); await emitirLatido(o.db, o.s, HACE(10)) }
const viejo = (o: Original) => pedidoInvitado(o.db, o.neg, { cerradoHaceMs: 120 * DIA })
async function conArchivo(o: Original, p: Awaited<ReturnType<typeof viejo>>) {
  const id = await adjunto(o.db, p, "vinculado")
  objetos.add(`chat-adjuntos/${id}`)
  return id
}
/** El borrado de siempre, como lo habría hecho el mantenimiento al cumplirse el plazo del archivo. */
async function borrarArchivo(o: Original, pedidoId: string, id: string) {
  await o.db.$transaction(async (tx) => { await sql(tx, `UPDATE "adjuntos_chat" SET "estado" = 'eliminando' WHERE "id" = $1`, id); await encolarBorradoEn(tx, id) })
  await procesarBorradosPrivados(almacen, 10, { cliente: o.db, pedidoId })
}
function operador(base: string, r: PrismaClient) {
  const cli = clienteOperador(urlDe(base))
  return { cli, op: async (...a: string[]) => { await r.$disconnect(); return correr(a, cli) } }
}
const marcas = async (db: PrismaClient, id: string) => {
  const f = await db.pedidoInvitado.findUniqueOrThrow({ where: { pedidoId: id } })
  return [f.accesoCerradoEn, f.sanitizadoEn, f.desvinculadoEn].map((x) => x?.toISOString() ?? null)
}
/** La marca dice cuándo se repitió en esta base; cuándo se decidió consta en la decisión, que es la misma. */
const historia = (db: PrismaClient, id: string) => db.registroDecision.findMany({ where: { sujetoId: id, tipo: { startsWith: "fase_" } }, orderBy: { secuencia: "asc" }, select: { decisionId: true, tipo: true, decididaEn: true, hash: true } })
const completa = async (db: PrismaClient, id: string) => (await marcas(db, id)).every((x) => x !== null)

test("Y1 · restaurar un respaldo anterior no devuelve accesos, datos, archivos ni vínculos, y deja lo mismo que la base perdida", async () => {
  const o = await original()
  // En el respaldo: cuatro pedidos enteros, uno con archivo privado y otro con una dirección pública vieja; otra política.
  const [privado, heredado, vinculado, reciente] = [await viejo(o), await viejo(o), await viejo(o), await pedidoInvitado(o.db, o.neg, { cerradoHaceMs: 5 * DIA })]
  const archivo = await conArchivo(o, privado)
  await sql(o.db, `UPDATE "chat_mensajes" SET "archivoUrl" = '/uploads/chat/' || "pedidoId" || '/ZURLZ.pdf', "archivoNombre" = 'ZNOMBREZ.pdf', "archivoTipo" = 'application/pdf'
    WHERE "pedidoId" = $1 AND "remitente" = 'cliente'`, heredado.id)
  const producto = await o.db.producto.create({ data: { negocioId: o.neg, nombre: "Pizza", precio: 617.25 } })
  await o.db.pedidoItem.create({ data: { pedidoId: privado.id, productoId: producto.id, nombre: "Pizza", precio: 617.25, cantidad: 2 } })
  await o.db.movimientoInventario.create({ data: { negocioId: o.neg, productoId: producto.id, tipo: "PEDIDO", cantidad: 2, stockAntes: 10, stockDespues: 8, pedidoId: privado.id } })
  const borrada = await cuenta(o.db)
  await configurarPlazos(o.db, PLAZOS, "ana")
  const respaldo = await respaldar(o)

  // Después del respaldo: se vincula y se borra una cuenta, se van los archivos, cambia la política y corre el ejecutor.
  await conIntencion(o.db, o.s, "vinculacion", vinculado.id, (tx) => vincular(tx, vinculado, borrada))
  await conIntencion(o.db, o.s, "cuenta_eliminada", borrada, (tx) => deleteClientAccountInTransaction(tx, borrada))
  await borrarArchivo(o, privado.id, archivo)
  await sql(o.db, `UPDATE "chat_mensajes" SET "archivoUrl" = NULL, "archivoNombre" = NULL, "archivoTipo" = NULL WHERE "pedidoId" = $1`, heredado.id)
  const despuesDelRespaldo = await viejo(o)
  await activar(o.db, true)
  expect((await correrRetencionInvitados(o.db)).ejecutadas).toEqual({ fase_a: 4, fase_b: 4, fase_c: 4 })
  await perder(o)
  objetos.add(`chat-adjuntos/${archivo}`) // también el almacén se restauró de una copia vieja

  const r = abrir(respaldo)
  expect(await buscarEnTodaLaBase(r, TEXTOS.direccion)).not.toEqual([]) // el respaldo sí los trae
  const { cli, op } = operador(respaldo, r)
  const rec = await op("recuperar", ...aislado(), "--ejecutar")
  expect(rec).toMatchObject({ codigo: 0 })
  const pend = (rec.datos as { pendientes: { vinculacionesSinTitular: Array<{ decisionId: string }> } }).pendientes
  for (const v of pend.vinculacionesSinTitular) await op("revisar", v.decisionId, "--persona", "ana", ...aislado(), "--ejecutar")
  expect(await op("terminar", ...aislado(), "--ejecutar")).toMatchObject({ codigo: 0, datos: { recuperada: true, apertura: { abre: true } } })

  const perdidos = [privado, heredado, vinculado]
  for (const p of perdidos) {
    expect([await completa(r, p.id), await historia(r, p.id)]).toEqual([true, await historia(o.db, p.id)])
    expect(await buscarEnTodaLaBase(r, p.sesionId)).toEqual([])
    // El reciente conserva lo suyo: sólo los tres perdidos quedan limpios.
    const fila = async (c: PrismaClient) => { const { chatRevision: _c, updatedAt: _u, ...f } = await c.pedido.findUniqueOrThrow({ where: { id: p.id } }); return f }
    expect(await fila(r)).toEqual(await fila(o.db))
    const mensajes = (c: PrismaClient) => c.chatMensaje.findMany({ where: { pedidoId: p.id }, orderBy: { id: "asc" }, select: { texto: true, imagenUrl: true, archivoUrl: true, archivoNombre: true, autorTipo: true } })
    expect(await mensajes(r)).toEqual(await mensajes(o.db)) // la política de entonces, también para lo del negocio
  }
  expect((await r.pedido.findUniqueOrThrow({ where: { id: reciente.id } })).direccion).toBe(TEXTOS.direccion)
  for (const t of ["ZURLZ", "ZNOMBREZ", TEXTOS.archivo]) expect((await buscarEnTodaLaBase(r, t)).filter((x) => !x.startsWith("chat_attachment_deletion_jobs"))).toEqual([])
  // El archivo público viejo queda con su trabajo de borrado; el privado, borrado otra vez en el almacén.
  expect(await r.chatAttachmentDeletionJob.count({ where: { identifier: { contains: "ZURLZ" } } })).toBe(1)
  expect([(await r.adjuntoChat.findUniqueOrThrow({ where: { id: archivo } })).estado, objetos.size]).toEqual(["eliminado", 0])
  // Ninguna cifra cambió, y la retención quedó apagada aunque la base perdida la tenía activa.
  const comercial = ["pedido_items", "movimientos_inventario", "productos", "cuentas_financieras", "operaciones_financieras", "movimientos_financieros", "turnos_caja", "ventas_caja", "venta_items", "reservas_stock"]
  expect(await foto(r, comercial)).toEqual(await foto(o.db, comercial))
  expect((await r.retencionInvitadosControl.findUniqueOrThrow({ where: { id: 1 } })).modo).toBe("APAGADO")
  expect(await r.pedido.count({ where: { id: despuesDelRespaldo.id } })).toBe(0) // posterior al respaldo: se perdió entero, sin frenar la recuperación
  expect((await verificarM85(r)).ok).toBe(true)
  // Repetir todo no cambia nada.
  const antes = await foto(r)
  await reaplicarDecisiones(r, APLICADORES_DE_FASES, prepararFases(r)).catch(() => {})
  expect(await foto(r)).toEqual(antes)
  await cli.$disconnect()
})

test("Y2 · sin almacén de adjuntos, o con el borrado fallando, la recuperación se detiene cerrada y sin datos a medias; al volver, sigue", async () => {
  const o = await original()
  const p = await viejo(o)
  const archivo = await conArchivo(o, p)
  const respaldo = await respaldar(o)
  await borrarArchivo(o, p.id, archivo)
  await activar(o.db, false)
  await correrRetencionInvitados(o.db)
  await perder(o)
  objetos.add(`chat-adjuntos/${archivo}`)
  const r = abrir(respaldo)
  const { cli, op } = operador(respaldo, r)
  const detenida = async (codigo: string) => {
    const x = await op("recuperar", ...aislado(), "--ejecutar").then((v) => JSON.stringify(v), (e: unknown) => `${String(e)} ${JSON.stringify(e)}`)
    expect(x).toContain(codigo)
    expect((await r.registroControl.findUniqueOrThrow({ where: { id: 1 } })).estado).toBe("RESTAURACION")
    expect((await evaluarApertura(r, o.s)).abrir).toBe(false)
    const [a, b] = await marcas(r, p.id)
    expect([a !== null, b]).toEqual([true, null]) // el acceso ya se cerró; los datos esperan enteros
    expect((await r.pedido.findUniqueOrThrow({ where: { id: p.id } })).direccion).toBe(TEXTOS.direccion)
  }
  // Sin configurar: lo mismo que lanza la aplicación cuando faltan las variables del almacén.
  usarAlmacenAdjuntosParaPruebas(new Proxy(almacen, { get() { throw new AlmacenAdjuntosNoDisponible() } }))
  await detenida("RECUPERACION_")
  usarAlmacenAdjuntosParaPruebas(almacen)
  fallaBorrado = true
  await detenida("RECUPERACION_ADJUNTO_SIN_BORRAR")
  fallaBorrado = false
  expect(await op("recuperar", ...aislado(), "--ejecutar")).toMatchObject({ codigo: 0 })
  expect(await op("terminar", ...aislado(), "--ejecutar")).toMatchObject({ codigo: 0, datos: { recuperada: true, apertura: { abre: true } } })
  expect([objetos.size, await completa(r, p.id)]).toEqual([0, true])
  for (const t of Object.values(TEXTOS)) expect([t, await buscarEnTodaLaBase(r, t)]).toEqual([t, []])
  await cli.$disconnect()
})

test("Y3 · un corte al repetir cualquiera de las fases no deja nada a medias: se retoma y termina igual", async () => {
  const o = await original()
  const p = await viejo(o)
  const respaldo = await respaldar(o)
  await activar(o.db, true)
  await correrRetencionInvitados(o.db)
  await perder(o)
  const r = abrir(respaldo)
  await importarRegistro(r, o.s)
  for (const [n, fase] of (["fase_a", "fase_b", "fase_c"] as const).entries()) {
    const cortado: Aplicadores = { ...APLICADORES_DE_FASES, [fase]: async (tx, d) => { await APLICADORES_DE_FASES[fase](tx, d); throw new Error("corte") } }
    await expect(reaplicarDecisiones(r, cortado, prepararFases(r))).rejects.toThrow()
    expect((await marcas(r, p.id)).filter(Boolean).length).toBe(n) // las anteriores quedaron; ésta se revirtió entera
  }
  await reaplicarDecisiones(r, APLICADORES_DE_FASES, prepararFases(r))
  expect([await completa(r, p.id), await historia(r, p.id)]).toEqual([true, await historia(o.db, p.id)])
  for (const t of [...Object.values(TEXTOS), p.sesionId]) expect([t, await buscarEnTodaLaBase(r, t)]).toEqual([t, []])
})

test("Y4 · una fase anunciada cuyo resultado se perdió deja el servicio cerrado; una persona la anula y nadie la ejecuta sola", async () => {
  const o = await original()
  const p = await viejo(o)
  const respaldo = await respaldar(o)
  const intencion = await registro.anunciarDecision(o.db, o.s, "fase_a", p.id) // la base se perdió justo después
  await emitirLatido(o.db, o.s, HACE(10))
  const r = abrir(respaldo)
  const { cli, op } = operador(respaldo, r)
  const rec = await op("recuperar", ...aislado(), "--ejecutar")
  expect((rec.datos as { pendientes: { intenciones: Array<{ id: string }> } }).pendientes.intenciones.map((i) => i.id)).toEqual([intencion])
  expect((await evaluarApertura(r, o.s)).abrir).toBe(false)
  expect((await op("confirmar", intencion, "--persona", "ana", ...aislado(), "--ejecutar").catch((e: unknown) => ({ codigo: String(e) }))).codigo).not.toBe(0) // sólo las bajas se confirman
  expect(await op("anular", intencion, "--persona", "ana", ...aislado(), "--ejecutar")).toMatchObject({ codigo: 0, datos: { anulada: true } })
  expect(await op("terminar", ...aislado(), "--ejecutar")).toMatchObject({ codigo: 0, datos: { recuperada: true, apertura: { abre: true } } })
  usarBase(r)
  expect(await correrRetencionInvitados(r)).toEqual({ modo: "APAGADO" })
  expect(await marcas(r, p.id)).toEqual([null, null, null])
  await cli.$disconnect()
})

test("Y5 · una denuncia que trae el respaldo, y que SuperAdmin borró antes de la fase, no traba la recuperación ni devuelve los datos", async () => {
  const o = await original()
  const p = await viejo(o)
  const d = await o.db.denuncia.create({ data: { negocioId: o.neg, pedidoId: p.id, negocioNombre: "n", clienteNombre: "c", motivo: "otro" } })
  const respaldo = await respaldar(o)
  await activar(o.db, false)
  await correrRetencionInvitados(o.db)
  expect((await marcas(o.db, p.id)).filter(Boolean).length).toBe(1) // con la denuncia, los datos se conservan
  await o.db.denuncia.delete({ where: { id: d.id } })
  await correrRetencionInvitados(o.db)
  await perder(o)
  const r = abrir(respaldo)
  const { cli, op } = operador(respaldo, r)
  expect(await op("recuperar", ...aislado(), "--ejecutar")).toMatchObject({ codigo: 0 })
  expect(await op("terminar", ...aislado(), "--ejecutar")).toMatchObject({ codigo: 0, datos: { recuperada: true, apertura: { abre: true } } })
  expect([await completa(r, p.id), await historia(r, p.id), (await verificarM85(r)).ok]).toEqual([true, await historia(o.db, p.id), true])
  for (const t of Object.values(TEXTOS)) expect([t, await buscarEnTodaLaBase(r, t)]).toEqual([t, []])
  await cli.$disconnect()
})
