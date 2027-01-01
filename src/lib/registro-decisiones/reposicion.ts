// ============================================
// T7-F19-C7 — Reponer objetos perdidos del registro externo (D-C7-22)
// ============================================
// Contrato: codex-reports/T7_F19_C7_REPOSICION_OBJETOS.md. Se repone el sobre ORIGINAL, byte por byte, o no se repone nada: acá no se
// firma, no se sobrescribe y no hay forma de forzarlo. Cada objeto necesita una copia auténtica y algo que siga afuera y confirme
// que era ése. No levanta el bloqueo: eso lo hace una persona, aparte, y vuelve a comprobar todo.
import type { PrismaClient } from "@prisma/client"
import { CAUSAS, cuerpoActa, type Causa, type ObjetoRepuesto } from "./actas"
import { otrasConexiones } from "./aislamiento"
import type { AlmacenRegistro } from "./almacen"
import { conciliarReposiciones, leerConstancias, rutasRepuestas, type Constancias } from "./conciliacion"
import {
  canonico, claveActa, claveDecision, claveIntencion, claveLatido, conciliarIntenciones, hashCuerpo, hashSobre, prefijoDecisiones, prefijoIntenciones,
  revisarLatidos, verificarCadena, type CuerpoDecision, type ObjetoRegistro,
} from "./formato"
import { CLASE_DE_MOTIVO, confirmarAlteracion } from "./integridad"
import { hayLatidosDespues, leerLatidos } from "./latidos"
import { conLimite } from "./limite"
import { controlRegistro, type ContextoRegistro } from "./registro"
import { evaluarApertura, leerObjetos, type MotivoCierre } from "./restauracion"
import { sobresGuardados } from "./sobres"

/** Entre las dos comprobaciones de ausencia. Provisorio: sin medir con almacenamiento real. La base también lo exige (M89). */
export const ESPERA_REPOSICION_MS = 10 * 60_000
const LIMITE_MS = 20_000

export type ProblemaReposicion =
  | MotivoCierre
  | "SIN_COPIA" // nadie conserva el sobre original
  | "COPIAS_DISTINTAS" // hay dos originales posibles
  | "SIN_ANCLA" // nada de lo que sigue afuera confirma cuál era
  | "AUSENCIA_SIN_CONFIRMAR" // no figura en el listado, pero se puede leer

export interface Problema { ruta?: string; problema: ProblemaReposicion }
export interface Plan {
  /** Huella de la lista exacta de rutas y contenidos. null: no se puede ejecutar. */
  plan: string | null
  objetos: ObjetoRepuesto[]
  problemas: Problema[]
  /** Están en la copia, no afuera, y nada los nombra: pudieron no haber salido nunca. No se reponen. */
  soloEnCopia: string[]
  /** Identificador de la reposición ya autorizada con este mismo plan. */
  autorizada: string | null
}
interface PlanCompleto extends Plan { contenidos: Map<string, string>; previsto: ContextoRegistro; afuera: Map<string, string>; constancias: Constancias | null }

/** Una demora no es una ausencia: pasado el límite, falla. */
function conPlazo(a: AlmacenRegistro, ms = LIMITE_MS): AlmacenRegistro {
  return { crear: (k, v) => conLimite(ms, a.crear(k, v)), leer: (k) => conLimite(ms, a.leer(k)), listar: (p, d) => conLimite(ms, a.listar(p, d)) }
}

/** El registro como quedaría. Sólo lectura. */
function superponer(a: AlmacenRegistro, extra: ReadonlyMap<string, string>): AlmacenRegistro {
  return {
    crear: async () => { throw new Error("REGISTRO_SOLO_LECTURA") },
    leer: async (k) => (await a.leer(k)) ?? extra.get(k) ?? null,
    listar: async (prefijo, despuesDe = "") => [...new Set([...await a.listar(prefijo, despuesDe), ...[...extra.keys()].filter((k) => k.startsWith(prefijo) && k > despuesDe)])].sort(),
  }
}

export const huellaDePlan = (entorno: string, objetos: ReadonlyArray<{ ruta: string; hash: string }>) =>
  hashCuerpo(canonico({ entorno, objetos: [...objetos].map(({ ruta, hash }) => ({ ruta, hash })).sort((a, b) => (a.ruta < b.ruta ? -1 : 1)) }))

const impide = (m: MotivoCierre) => m === "CONFLICTO" || ["alteracion", "sin_comprobar"].includes(CLASE_DE_MOTIVO[m])
const abiertaCon = (db: PrismaClient) => db.registroReposicion.findFirst({ where: { estado: "AUTORIZADA" }, include: { objetos: true } })

/** Simulacro: no escribe nada. Qué falta, de dónde sale cada original, qué lo confirma, y si con eso todo el registro cierra. */
export async function planear(db: PrismaClient, contexto: ContextoRegistro, p: { falla: Date; copia?: readonly ObjetoRegistro[]; limiteMs?: number }): Promise<PlanCompleto> {
  const reg: ContextoRegistro = { ...contexto, almacen: conPlazo(contexto.almacen, p.limiteMs) }
  const { entorno, llavero } = reg
  const contenidos = new Map<string, string>()
  const previsto: ContextoRegistro = { ...reg, almacen: superponer(reg.almacen, contenidos) }
  const soloEnCopia: string[] = []
  const fuera = new Map<string, string>()
  const no = (problemas: Problema[], objetos: ObjetoRepuesto[] = []): PlanCompleto => ({ plan: null, objetos, problemas, soloEnCopia, autorizada: null, contenidos, previsto, afuera: fuera, constancias: null })

  const control = await controlRegistro(db)
  if (!control.iniciadoEn) return no([{ problema: "REGISTRO_NO_INICIADO" }])
  if (control.entorno !== entorno) return no([{ problema: "ENTORNO_DISTINTO" }])
  if (control.conflictoEn) return no([{ problema: "CONFLICTO" }])

  // 1. Lo que hay afuera. Cualquier error o demora: no se sabe, y entonces no falta nada.
  let l: Awaited<ReturnType<typeof leerLatidos>>
  try {
    l = await leerLatidos(reg, p.falla, Infinity)
    for (const prefijo of [prefijoDecisiones(entorno), prefijoIntenciones(entorno)]) {
      for (const o of await leerObjetos(reg.almacen, await reg.almacen.listar(prefijo))) fuera.set(o.clave, o.contenido)
    }
  } catch {
    return no([{ problema: "REGISTRO_INACCESIBLE" }])
  }
  if (!l.ok) return no([{ problema: l.problema }])
  const latidos = l.latidos

  // 2. Lo que debería haber: huecos, un final que alguien vio, e intenciones nombradas por una decisión, un latido o la base.
  const deCopia = new Map<string, string>()
  const enDisputa = new Set<string>()
  for (const o of p.copia ?? []) {
    if (deCopia.has(o.clave) && deCopia.get(o.clave) !== o.contenido) enDisputa.add(o.clave)
    deCopia.set(o.clave, o.contenido)
  }
  const problemas: Problema[] = []
  const fuentes = new Map<string, "base" | "copia">()
  const buscar = async (rutas: string[]) => {
    const propios = await sobresGuardados(db, rutas)
    for (const ruta of rutas) {
      const [a, b] = [propios.get(ruta), deCopia.get(ruta)]
      if (enDisputa.has(ruta) || (a !== undefined && b !== undefined && a !== b)) problemas.push({ ruta, problema: "COPIAS_DISTINTAS" })
      else if (a === undefined && b === undefined) problemas.push({ ruta, problema: "SIN_COPIA" })
      else { contenidos.set(ruta, (a ?? b)!); fuentes.set(ruta, a === undefined ? "copia" : "base") }
    }
  }
  const secuenciaDe = (ruta: string) => Number(ruta.slice(prefijoDecisiones(entorno).length, -".json".length))
  const exportada = await db.registroDecision.aggregate({ where: { exportadaEn: { not: null } }, _max: { secuencia: true } })
  const presentes = [...fuera.keys()].filter((k) => k.startsWith(prefijoDecisiones(entorno))).map(secuenciaDe)
  if (presentes.some((n) => !Number.isSafeInteger(n) || n < 1)) return no([{ problema: "OBJETO_INVALIDO" }])
  const final = Math.max(0, Number(exportada._max.secuencia ?? 0), ...latidos.map((x) => x.secuencia), presentes.reduce((a, b) => Math.max(a, b), 0))
  const faltanDecisiones: string[] = []
  for (let n = 1; n <= final; n++) if (!fuera.has(claveDecision(entorno, n))) faltanDecisiones.push(claveDecision(entorno, n))
  await buscar(faltanDecisiones)

  const nombradas = new Set(latidos.flatMap((x) => x.abiertas.map((a) => a.id)))
  for (const i of await db.intencionDecision.findMany({ where: { exportadaEn: { not: null } }, select: { id: true } })) nombradas.add(i.id)
  for (const [ruta, contenido] of [...fuera, ...contenidos]) {
    if (!ruta.startsWith(prefijoDecisiones(entorno))) continue
    try {
      const c = JSON.parse((JSON.parse(contenido) as { cuerpo: string }).cuerpo) as CuerpoDecision
      if (c.intencionId && c.intencionSobre && c.datos.exportada !== false) nombradas.add(c.intencionId)
    } catch { /* lo informa la verificación de la cadena */ }
  }
  const faltanIntenciones = [...nombradas].map((id) => claveIntencion(entorno, id)).filter((k) => !fuera.has(k)).sort()
  await buscar(faltanIntenciones)
  const faltan = [...faltanDecisiones, ...faltanIntenciones]
  soloEnCopia.push(...[...deCopia.keys()].filter((k) => !fuera.has(k) && !faltan.includes(k) && [prefijoDecisiones(entorno), prefijoIntenciones(entorno)].some((x) => k.startsWith(x))).sort())
  // Ausente es que no figure en el listado NI se pueda leer.
  try {
    for (const ruta of faltan) if ((await reg.almacen.leer(ruta)) !== null) problemas.push({ ruta, problema: "AUSENCIA_SIN_CONFIRMAR" })
  } catch {
    return no([{ problema: "REGISTRO_INACCESIBLE" }])
  }
  const parciales = (): ObjetoRepuesto[] => faltan.filter((r) => contenidos.has(r)).map((ruta) => ({ ruta, hash: hashSobre(contenidos.get(ruta)!), fuente: fuentes.get(ruta)!, ancla: "" }))
  if (problemas.length > 0) return no(problemas, parciales())

  // 3. Ruta, firma, turno, hash y posición de TODO el registro, como quedaría.
  const todos = [...fuera, ...contenidos].map(([clave, contenido]) => ({ clave, contenido }))
  const cadena = verificarCadena(entorno, todos.filter((o) => o.clave.startsWith(prefijoDecisiones(entorno))), llavero)
  if (!cadena.ok) return no([{ ruta: cadena.clave, problema: cadena.problema }], parciales())
  const intenciones = todos.filter((o) => o.clave.startsWith(prefijoIntenciones(entorno)))
  const conciliadas = conciliarIntenciones(entorno, intenciones, cadena.decisiones, llavero)
  if (!conciliadas.ok) return no([{ ruta: conciliadas.clave, problema: conciliadas.problema }], parciales())
  const hashes = new Map(cadena.decisiones.map((d) => [d.secuencia, d.hash]))
  const enLatidos = revisarLatidos(latidos, {
    ultimaExterna: cadena.decisiones.length, hashDe: (n) => hashes.get(n), llavero,
    intencionesPresentes: new Map(intenciones.map((o) => [o.clave.slice(prefijoIntenciones(entorno).length, -".json".length), hashSobre(o.contenido)])),
    turnos: {
      inicial: String(cadena.decisiones[0]?.datos.clave ?? ""),
      rotaciones: cadena.decisiones.filter((d) => d.tipo === "rotacion_clave").map((d) => ({ secuencia: d.secuencia, entra: d.datos.entra as string })),
    },
  })
  if (enLatidos) return no([{ problema: enLatidos }], parciales())

  // 4. El ancla: algo que siga afuera y que no haya puesto esta misma herramienta. Lo que puso consta en la base, pero una restaurada
  // de antes no lo tiene: cuentan también la cadena y las actas. Con un acta ilegible no se sabe qué más puso, y ninguna decisión
  // sirve; queda un latido, que esta herramienta nunca escribe.
  let constancias: Constancias
  try {
    constancias = await leerConstancias(reg, cadena.decisiones)
  } catch {
    return no([{ problema: "REGISTRO_INACCESIBLE" }], parciales())
  }
  const puestas = rutasRepuestas(constancias)
  for (const o of await db.registroReposicionObjeto.findMany({ where: { intentadoEn: { not: null } }, select: { ruta: true } })) puestas.add(o.ruta)
  const originales = constancias.ilegibles > 0 ? [] : cadena.decisiones.filter((d) => { const k = claveDecision(entorno, d.secuencia); return fuera.has(k) && !puestas.has(k) })
  const anclaDeDecision = (n: number) => {
    const posterior = originales.find((d) => d.secuencia > n)
    if (posterior) return claveDecision(entorno, posterior.secuencia)
    const latido = latidos.find((x) => x.secuencia >= n)
    return latido ? claveLatido(entorno, latido.ranura) : null
  }
  const anclaDeIntencion = (ruta: string, hash: string) => {
    const d = cadena.decisiones.find((x) => x.intencionId !== null && claveIntencion(entorno, x.intencionId) === ruta)
    if (d?.intencionSobre === hash) return originales.includes(d) ? claveDecision(entorno, d.secuencia) : anclaDeDecision(d.secuencia)
    const latido = latidos.find((x) => x.abiertas.some((a) => claveIntencion(entorno, a.id) === ruta && a.sobre === hash))
    return latido ? claveLatido(entorno, latido.ranura) : null
  }
  const objetos: ObjetoRepuesto[] = []
  for (const o of parciales()) {
    const ancla = o.ruta.startsWith(prefijoDecisiones(entorno)) ? anclaDeDecision(secuenciaDe(o.ruta)) : anclaDeIntencion(o.ruta, o.hash)
    if (ancla) objetos.push({ ...o, ancla })
    else problemas.push({ ruta: o.ruta, problema: "SIN_ANCLA" })
  }
  if (problemas.length > 0) return no(problemas, objetos)

  // 5. Y contra la base, con las mismas reglas de la apertura.
  const r = await evaluarApertura(db, previsto, { completa: true })
  const motivos = r.abrir ? [] : r.motivos.filter(impide)
  if (motivos.length > 0) return no(motivos.map((problema) => ({ problema })), objetos)

  // Después de un corte faltan menos objetos: el plan sigue siendo el autorizado mientras lo demás ya esté afuera, idéntico.
  const abierta = await abiertaCon(db)
  const sigue = abierta !== null
    && objetos.every((o) => abierta.objetos.some((x) => x.ruta === o.ruta && x.hash === o.hash))
    && abierta.objetos.every((x) => !["distinto", "no_creado"].includes(x.resultado ?? "") && hashSobre(contenidos.get(x.ruta) ?? fuera.get(x.ruta) ?? "") === x.hash)
  return { plan: sigue ? abierta.plan : huellaDePlan(entorno, objetos), objetos, problemas, soloEnCopia, autorizada: sigue ? abierta.id : null, contenidos, previsto, afuera: fuera, constancias }
}

export type ResultadoReposicion =
  | { estado: "BLOQUEADO"; problemas: Problema[] }
  | { estado: "PLAN_DISTINTO" | "NADA_QUE_REPONER" | "SIN_ALTERACION" }
  | { estado: "ESPERAR"; reposicion: string; desde: Date }
  | { estado: "DETENIDO"; reposicion: string; ruta: string; motivo: "OBJETO_DISTINTO" | "OBJETO_NO_QUEDO" | "RESPUESTA_DESCONOCIDA" }
  | { estado: "SIN_VERIFICAR"; reposicion: string; motivos: MotivoCierre[] }
  | { estado: "REPUESTO"; reposicion: string; objetos: number }

async function anotar(db: PrismaClient, reposicionId: string, ruta: string, resultado: "creado" | "ya_estaba" | "no_creado" | "distinto") {
  await db.registroReposicionObjeto.updateMany({ where: { reposicionId, ruta, resultado: null }, data: { resultado, resueltoEn: new Date() } })
}

/**
 * Ejecuta un plan ya revisado. La primera vez sólo lo AUTORIZA, con la ausencia recién comprobada; la segunda, al menos diez minutos
 * después y con todo vuelto a comprobar, escribe. Se puede cortar en cualquier punto y repetir igual.
 *
 * Antes de cada escritura externa ya consta en la base qué se va a intentar, y antes de la primera queda además un acta afuera.
 */
export async function reponer(
  db: PrismaClient, contexto: ContextoRegistro,
  p: { plan: string; persona: string; causa: Causa; falla: Date; copia?: readonly ObjetoRegistro[]; aislar: (previsto: ContextoRegistro) => Promise<void> },
): Promise<ResultadoReposicion> {
  if (contexto.firmantes.length > 0) throw new Error("REGISTRO_CLAVE_PRIVADA_PRESENTE")
  if (!CAUSAS.includes(p.causa)) throw new Error("REGISTRO_CAUSA_INVALIDA")
  const reg: ContextoRegistro = { ...contexto, almacen: conPlazo(contexto.almacen) }
  const s = await planear(db, contexto, p)
  if (s.plan === null) return { estado: "BLOQUEADO", problemas: s.problemas }
  if (s.plan !== p.plan) return { estado: "PLAN_DISTINTO" }
  if (s.objetos.length === 0 && !(await abiertaCon(db))) return { estado: "NADA_QUE_REPONER" }
  await p.aislar(s.previsto)
  // La base puede ser un respaldo de antes de ejecutar esta misma autorización: lo que ya se escribió no puede pasar por ajeno.
  await conciliarReposiciones(db, s.constancias!, (ruta) => (s.afuera.has(ruta) ? hashSobre(s.afuera.get(ruta)!) : undefined))
  const abierta = await abiertaCon(db)

  if (!s.autorizada) {
    if (abierta) await reemplazar(db, reg, abierta)
    if (s.objetos.length === 0) return { estado: "NADA_QUE_REPONER" }
    if (!(await controlRegistro(db)).alteracionEn && (await confirmarAlteracion(db, reg)).estado !== "alterado") return { estado: "SIN_ALTERACION" }
    const { id, autorizadaEn } = await db.registroReposicion.create({ data: { plan: s.plan, persona: p.persona, causa: p.causa, objetos: { create: s.objetos } } })
    return { estado: "ESPERAR", reposicion: id, desde: new Date(autorizadaEn.getTime() + ESPERA_REPOSICION_MS) }
  }

  const id = s.autorizada
  const [{ ahora }] = await db.$queryRaw<Array<{ ahora: Date }>>`SELECT "fn_c3_ahora_utc"() AS "ahora"`
  const desde = new Date(abierta!.autorizadaEn.getTime() + ESPERA_REPOSICION_MS)
  if (ahora < desde) return { estado: "ESPERAR", reposicion: id, desde }

  // El acta, primero: si después se pierde la base, consta igual qué se iba a escribir.
  const acta = cuerpoActa(reg.entorno, {
    id, plan: abierta!.plan, causa: abierta!.causa as Causa, autorizadaEn: abierta!.autorizadaEn.toISOString(),
    objetos: abierta!.objetos.map(({ ruta, hash, fuente, ancla }) => ({ ruta, hash, fuente: fuente as "base" | "copia", ancla })).sort((a, b) => (a.ruta < b.ruta ? -1 : 1)),
  })
  if (s.objetos.length > 0 || abierta!.objetos.some((o) => o.intentadoEn)) {
    await reg.almacen.crear(claveActa(reg.entorno, id), acta).catch(() => null) // un corte ambiguo se resuelve leyendo
    if ((await reg.almacen.leer(claveActa(reg.entorno, id))) !== acta) throw new Error("REGISTRO_ACTA_DISTINTA")
  }

  for (const fila of [...abierta!.objetos].sort((a, b) => (a.ruta < b.ruta ? -1 : 1))) {
    if (fila.resultado) continue
    const detenido = (motivo: "OBJETO_DISTINTO" | "OBJETO_NO_QUEDO" | "RESPUESTA_DESCONOCIDA") => ({ estado: "DETENIDO" as const, reposicion: id, ruta: fila.ruta, motivo })
    if ((await otrasConexiones(db)).otras > 0 || await hayLatidosDespues(reg, p.falla)) throw new Error("REGISTRO_SIN_AISLAMIENTO")
    const previo = await reg.almacen.leer(fila.ruta)
    if (previo !== null) {
      // Ya está: por un intento anterior que se cortó, o porque reapareció solo.
      const igual = hashSobre(previo) === fila.hash
      await anotar(db, id, fila.ruta, !igual ? "distinto" : fila.intentadoEn ? "creado" : "ya_estaba")
      if (!igual) return detenido("OBJETO_DISTINTO")
      continue
    }
    const contenido = s.contenidos.get(fila.ruta)
    if (contenido === undefined || hashSobre(contenido) !== fila.hash) return { estado: "PLAN_DISTINTO" }
    await db.registroReposicionObjeto.updateMany({ where: { reposicionId: id, ruta: fila.ruta, intentadoEn: null }, data: { intentadoEn: ahora } })
    let respuesta: "creado" | "ya_existe" | null = null
    let quedo: string | null
    try {
      respuesta = await reg.almacen.crear(fila.ruta, contenido).catch(() => null)
      quedo = await reg.almacen.leer(fila.ruta)
    } catch {
      return detenido("RESPUESTA_DESCONOCIDA")
    }
    if (quedo === null) return detenido("OBJETO_NO_QUEDO") // sin resultado: se vuelve a intentar al repetir
    await anotar(db, id, fila.ruta, quedo !== contenido ? "distinto" : respuesta === "ya_existe" ? "ya_estaba" : "creado")
    if (quedo !== contenido) return detenido("OBJETO_DISTINTO")
  }

  // Todo de nuevo, dos veces, ya sin nada superpuesto.
  await p.aislar(reg)
  for (let i = 0; i < 2; i++) {
    const r = await evaluarApertura(db, reg, { completa: true })
    const motivos = r.abrir ? [] : r.motivos.filter(impide)
    if (motivos.length > 0) return { estado: "SIN_VERIFICAR", reposicion: id, motivos }
  }
  await db.registroReposicion.update({ where: { id }, data: { estado: "VERIFICADA", verificadaEn: new Date() } })
  return { estado: "REPUESTO", reposicion: id, objetos: abierta!.objetos.length }
}

/** Otro plan reemplaza al abierto. Lo que se haya intentado se resuelve leyendo y queda: también se asienta en la cadena. */
async function reemplazar(db: PrismaClient, reg: ContextoRegistro, abierta: NonNullable<Awaited<ReturnType<typeof abiertaCon>>>) {
  for (const o of abierta.objetos) {
    if (!o.intentadoEn || o.resultado) continue
    const hay = await reg.almacen.leer(o.ruta)
    await anotar(db, abierta.id, o.ruta, hay === null ? "no_creado" : hashSobre(hay) === o.hash ? "creado" : "distinto")
  }
  await db.registroReposicion.update({ where: { id: abierta.id }, data: { estado: "REEMPLAZADA" } })
}
