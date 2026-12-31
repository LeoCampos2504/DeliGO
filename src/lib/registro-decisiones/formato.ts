// ============================================
// T7-F19-C7 — Registro de decisiones: formato, claves y comprobación de la cadena (puro, sin base ni red)
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §4. Un objeto por decisión, encadenado con el anterior por
// hash. El cuerpo se construye una sola vez, al sellar, y se guarda tal cual: lo exportado y lo que hay en la base son los
// mismos bytes. La cadena detecta faltantes, desorden y alteraciones; la firma (firma.ts) autentica a quien escribe.
import { canonico, hashCuerpo } from "./canonico"
import { abrirSobre, clavePublicaDe, rotacionValida, type Llavero, type ProblemaFirma } from "./firma"

export { canonico, hashCuerpo }

/** v3: la decisión y el latido fijan el sobre exacto de cada intención, no sólo su identificador (contrato §19.1). */
export const VERSION_REGISTRO = 3
export const HASH_INICIAL = "0".repeat(64)
export const ENTORNOS = ["production", "testing", "local"] as const
export type Entorno = (typeof ENTORNOS)[number]

export const TIPOS_DECISION = [
  "inicio_registro", "control", "rotacion_clave", "intencion_anulada", "objeto_repuesto", "cuenta_eliminada", "retencion_creada",
  "retencion_ampliada", "retencion_resuelta", "vinculacion", "fase_a", "fase_b", "fase_c",
] as const
export type TipoDecision = (typeof TIPOS_DECISION)[number]

export const TIPOS_INTENCION = [
  "cuenta_eliminada", "retencion_creada", "retencion_ampliada", "vinculacion", "fase_a", "fase_b", "fase_c",
] as const
export type TipoIntencion = (typeof TIPOS_INTENCION)[number]

export interface CuerpoDecision {
  v: number
  entorno: Entorno
  secuencia: number
  decisionId: string
  tipo: TipoDecision
  sujetoId: string
  datos: Record<string, unknown>
  decididaEn: string
  intencionId: string | null
  /** SHA-256 del sobre original de esa intención (cuerpo y firma). null: no tiene, o nunca llegó a firmarse. */
  intencionSobre: string | null
  hashAnterior: string
}

export interface CuerpoIntencion {
  v: number
  entorno: Entorno
  id: string
  tipo: TipoIntencion
  sujetoId: string
  creadaEn: string
}

/** Señal de vida: hasta dónde llegó la exportación en ese momento. Va fuera de la cadena, uno por ranura de 5 minutos. */
export interface CuerpoLatido {
  v: number
  entorno: Entorno
  ranura: string
  emitidoEn: string
  secuencia: number
  hash: string
  /** Cuántas intenciones estaban afuera, y cuáles seguían abiertas, con el hash de su sobre: permite notar que falta una o que es otra. */
  intenciones: number
  abiertas: Array<{ id: string; sobre: string }>
}

const raiz = (entorno: Entorno) => `registro/v${VERSION_REGISTRO}/${entorno}`
export const raizRegistro = (entorno: Entorno) => `${raiz(entorno)}/`
export const prefijoDecisiones = (entorno: Entorno) => `${raiz(entorno)}/decisiones/`
export const prefijoIntenciones = (entorno: Entorno) => `${raiz(entorno)}/intenciones/`
export const claveIntencion = (entorno: Entorno, id: string) => `${prefijoIntenciones(entorno)}${id}.json`
/** Actas de reposición: sin firma, son constancia y nunca prueba (contrato §19.4). */
export const prefijoActas = (entorno: Entorno) => `${raiz(entorno)}/reposiciones/`
export const claveActa = (entorno: Entorno, id: string) => `${prefijoActas(entorno)}${id}.json`
/** Identifica un sobre por sus bytes exactos: cuerpo, clave y firma. */
export const hashSobre = (contenido: string) => hashCuerpo(contenido)
const esHash = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{64}$/.test(x)
export const RANURA_LATIDO_MS = 5 * 60_000
export const prefijoLatidos = (entorno: Entorno, dia: string) => `${raiz(entorno)}/latidos/${dia}`
export const ranuraDe = (momento: Date) => new Date(Math.floor(momento.getTime() / RANURA_LATIDO_MS) * RANURA_LATIDO_MS).toISOString().slice(0, 16)
export const claveLatido = (entorno: Entorno, ranura: string) => `${raiz(entorno)}/latidos/${ranura.slice(0, 10)}/${ranura.slice(11).replace(":", "-")}.json`
export function claveDecision(entorno: Entorno, secuencia: number): string {
  if (!Number.isSafeInteger(secuencia) || secuencia < 1) throw new Error("REGISTRO_SECUENCIA_INVALIDA")
  return `${prefijoDecisiones(entorno)}${String(secuencia).padStart(12, "0")}.json`
}

export type ProblemaRegistro =
  | ProblemaFirma
  | "CLAVE_FUERA_DE_TURNO" // firmada por una clave conocida que no regía en esa secuencia
  | "CLAVE_REVOCADA"
  | "ROTACION_INVALIDA"
  | "SECUENCIA_INCOMPLETA" // falta un objeto en el medio o al principio
  | "OBJETO_INVALIDO" // clave, versión, entorno o contenido que no corresponden
  | "CADENA_ROTA" // un cuerpo no coincide con el hash que guarda el siguiente
  | "DECISION_REPETIDA" // el mismo identificador con dos secuencias
  | "INTENCION_AUSENTE" // una decisión que se ejecutó con intención, y esa intención no está
  | "INTENCION_DISTINTA" // la intención es de otro sujeto o tipo, o no es el sobre que se anunció
  | "INTENCION_REPETIDA" // dos decisiones consumieron la misma intención
  | "INTENCION_PERDIDA" // un latido la vio afuera, y ya no está
  | "LATIDO_FUERA_DE_RANURA" // dice haberse emitido a una hora que no es la suya
  | "LATIDO_RETROCEDE" // uno posterior cuenta menos que uno anterior, u otra cosa sobre la misma secuencia

/** `contenido`: el sobre tal como está guardado afuera. */
export interface ObjetoRegistro { clave: string; contenido: string }
/** `cuerpo`: los bytes firmados, iguales a los de la base. */
export interface DecisionExterna extends CuerpoDecision { cuerpo: string; hash: string }
/** Punto de la cadena ya conocido por la base: lo anterior queda probado por su hash. */
export interface PuntoDePartida { secuencia: number; hashAnterior: string; claveVigente: string }

/**
 * Comprueba los objetos de decisiones: firma y turno de cada clave, secuencia y hashes. Desde el principio o desde un punto
 * que la base ya conoce. Con cualquier problema no devuelve decisiones: no se usa nada a medias.
 */
export function verificarCadena(
  entorno: Entorno,
  objetos: readonly ObjetoRegistro[],
  llavero: Llavero,
  desde: PuntoDePartida = { secuencia: 1, hashAnterior: HASH_INICIAL, claveVigente: "" },
): { ok: true; decisiones: DecisionExterna[] } | { ok: false; problema: ProblemaRegistro; clave: string } {
  const ordenados = [...objetos].sort((a, b) => (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0))
  const decisiones: DecisionExterna[] = []
  const vistos = new Set<string>()
  let anterior = desde.hashAnterior
  let vigente = desde.claveVigente
  for (const [i, objeto] of ordenados.entries()) {
    const mal = (problema: ProblemaRegistro) => ({ ok: false as const, problema, clave: objeto.clave })
    const sobre = abrirSobre(objeto.clave, objeto.contenido, llavero)
    if (!sobre.ok) return mal(sobre.problema)
    let c: CuerpoDecision
    try {
      c = JSON.parse(sobre.cuerpo) as CuerpoDecision
      if (c.v !== VERSION_REGISTRO || c.entorno !== entorno || !TIPOS_DECISION.includes(c.tipo)
        || typeof c.decisionId !== "string" || typeof c.sujetoId !== "string" || c.datos === null || typeof c.datos !== "object"
        || Number.isNaN(Date.parse(c.decididaEn)) || objeto.clave !== claveDecision(entorno, c.secuencia)
        || canonico(c) !== sobre.cuerpo) return mal("OBJETO_INVALIDO")
      // Lo que se ejecutó con intención nombra su sobre. Sólo una que se anuló sin haberse firmado puede no tenerlo.
      const sinSobre = c.intencionId === null || (c.tipo === "intencion_anulada" && c.datos.exportada === false)
      if (!(esHash(c.intencionSobre) ? c.intencionId !== null : c.intencionSobre === null && sinSobre)) return mal("OBJETO_INVALIDO")
      // Sin la política con que se ejecutó, una fase B no se puede reproducir.
      if (c.tipo === "fase_b" && typeof c.datos.enmascararNegocio !== "boolean") return mal("OBJETO_INVALIDO")
    } catch {
      return mal("OBJETO_INVALIDO")
    }
    if (c.secuencia !== desde.secuencia + i || (c.secuencia === 1) !== (c.tipo === "inicio_registro")) return mal("SECUENCIA_INCOMPLETA")
    if (c.hashAnterior !== anterior) return mal("CADENA_ROTA")
    if (vistos.has(c.decisionId)) return mal("DECISION_REPETIDA")
    vistos.add(c.decisionId)
    if (c.tipo === "inicio_registro") vigente = typeof c.datos.clave === "string" ? c.datos.clave : ""
    vigente = llavero.find((k) => k.relevoDesde === c.secuencia)?.id ?? vigente
    if (sobre.clave.id !== vigente) return mal("CLAVE_FUERA_DE_TURNO")
    if (sobre.clave.revocadaDesde !== undefined && c.secuencia >= sobre.clave.revocadaDesde) return mal("CLAVE_REVOCADA")
    if (c.tipo === "rotacion_clave") {
      if (!rotacionValida(entorno, c.datos, vigente, llavero)) return mal("ROTACION_INVALIDA")
      vigente = c.datos.entra as string
    }
    anterior = hashCuerpo(sobre.cuerpo)
    decisiones.push({ ...c, cuerpo: sobre.cuerpo, hash: anterior })
  }
  return { ok: true, decisiones }
}

/** Fases: la base no las ejecuta nunca sin intención. En los demás tipos depende de `exigirIntencion`. */
const SIEMPRE_CON_INTENCION: readonly TipoDecision[] = ["fase_a", "fase_b", "fase_c", "intencion_anulada"]

/**
 * Comprueba que cada decisión y su intención cuenten lo mismo, y devuelve las intenciones exportadas sin decisión que las
 * cierre: su resultado es incierto (§5). Las decisiones se deben haber leído ANTES que las intenciones.
 */
export function conciliarIntenciones(
  entorno: Entorno,
  objetos: readonly ObjetoRegistro[],
  decisiones: readonly DecisionExterna[],
  llavero: Llavero,
): { ok: true; abiertas: CuerpoIntencion[] } | { ok: false; problema: ProblemaRegistro; clave: string } {
  const intenciones = new Map<string, CuerpoIntencion & { sobre: string }>()
  const conClaveRevocada = new Set<string>()
  for (const objeto of objetos) {
    const sobre = abrirSobre(objeto.clave, objeto.contenido, llavero)
    if (!sobre.ok) return { ok: false, problema: sobre.problema, clave: objeto.clave }
    try {
      const c = JSON.parse(sobre.cuerpo) as CuerpoIntencion
      if (c.v !== VERSION_REGISTRO || c.entorno !== entorno || !TIPOS_INTENCION.includes(c.tipo) || typeof c.sujetoId !== "string"
        || Number.isNaN(Date.parse(c.creadaEn)) || objeto.clave !== claveIntencion(entorno, c.id)
        || canonico(c) !== sobre.cuerpo) throw new Error("invalida")
      intenciones.set(c.id, { ...c, sobre: hashSobre(objeto.contenido) })
      if (sobre.clave.revocadaDesde !== undefined) conClaveRevocada.add(c.id)
    } catch {
      return { ok: false, problema: "OBJETO_INVALIDO", clave: objeto.clave }
    }
  }
  const consumidas = new Set<string>()
  for (const d of decisiones) {
    const mal = (problema: ProblemaRegistro) => ({ ok: false as const, problema, clave: claveDecision(entorno, d.secuencia) })
    const anulada = d.tipo === "intencion_anulada"
    if (d.intencionId === null) {
      if (SIEMPRE_CON_INTENCION.includes(d.tipo)) return mal("INTENCION_AUSENTE")
      continue
    }
    if (consumidas.has(d.intencionId)) return mal("INTENCION_REPETIDA")
    consumidas.add(d.intencionId)
    const i = intenciones.get(d.intencionId)
    if (!i) {
      // Única ausencia legítima: se anuló sin haberse llegado a exportar, y la propia anulación lo dice.
      if (anulada && d.datos.exportada === false) continue
      return mal("INTENCION_AUSENTE")
    }
    if (i.sujetoId !== d.sujetoId || i.tipo !== (anulada ? d.datos.tipoAnulado : d.tipo) || i.sobre !== d.intencionSobre) return mal("INTENCION_DISTINTA")
  }
  const abiertas: CuerpoIntencion[] = [...intenciones.values()].filter((i) => !consumidas.has(i.id))
  // Una intención no tiene secuencia: con una clave revocada sólo se acepta si una decisión válida la consumió.
  const dudosa = abiertas.find((i) => conClaveRevocada.has(i.id))
  if (dudosa) return { ok: false, problema: "CLAVE_REVOCADA", clave: claveIntencion(entorno, dudosa.id) }
  return { ok: true, abiertas }
}

export interface LatidoLeido extends CuerpoLatido { clave: string }

export function leerLatido(entorno: Entorno, objeto: ObjetoRegistro, llavero: Llavero): { ok: true; latido: LatidoLeido } | { ok: false; problema: ProblemaRegistro } {
  const sobre = abrirSobre(objeto.clave, objeto.contenido, llavero)
  if (!sobre.ok) return sobre
  try {
    const c = JSON.parse(sobre.cuerpo) as CuerpoLatido
    if (c.v !== VERSION_REGISTRO || c.entorno !== entorno || objeto.clave !== claveLatido(entorno, c.ranura) || canonico(c) !== sobre.cuerpo
      || !Number.isSafeInteger(c.secuencia) || c.secuencia < 1 || typeof c.hash !== "string" || !Number.isSafeInteger(c.intenciones)
      || !Array.isArray(c.abiertas) || c.abiertas.some((a) => typeof a?.id !== "string" || !esHash(a.sobre))
      || Number.isNaN(Date.parse(c.emitidoEn))) return { ok: false, problema: "OBJETO_INVALIDO" }
    if (ranuraDe(new Date(c.emitidoEn)) !== c.ranura) return { ok: false, problema: "LATIDO_FUERA_DE_RANURA" }
    if (sobre.clave.revocadaDesde !== undefined && c.secuencia >= sobre.clave.revocadaDesde) return { ok: false, problema: "CLAVE_REVOCADA" }
    return { ok: true, latido: { ...c, clave: sobre.clave.id } }
  } catch {
    return { ok: false, problema: "OBJETO_INVALIDO" }
  }
}

export interface Turnos { inicial: string; rotaciones: ReadonlyArray<{ secuencia: number; entra: string }> }

/**
 * Compara una serie de latidos entre sí y con lo que hay afuera ahora. `secuencia` y la cantidad de intenciones sólo pueden crecer: el
 * registro nunca pierde nada. Un latido lo firma la clave que rige en la secuencia SIGUIENTE a la que informa.
 * `intencionesPresentes`: las que hay afuera, con el hash de su sobre si se leyó.
 */
export function revisarLatidos(
  latidos: readonly LatidoLeido[],
  p: { ultimaExterna: number; hashDe: (secuencia: number) => string | undefined; intencionesPresentes: ReadonlyMap<string, string | undefined>; turnos: Turnos; llavero: Llavero },
): ProblemaRegistro | "REGISTRO_EXTERNO_INCOMPLETO" | "REGISTRO_DIVERGENTE" | null {
  const enOrden = [...latidos].sort((a, b) => (a.ranura < b.ranura ? -1 : 1))
  let previo: LatidoLeido | undefined
  for (const l of enOrden) {
    // Más allá del final conocido no se sabe qué rotaciones faltan: de eso habla la comprobación siguiente.
    if (l.secuencia <= p.ultimaExterna && l.clave !== claveQueRige(l.secuencia + 1, p.turnos.inicial, p.turnos.rotaciones, p.llavero)) return "CLAVE_FUERA_DE_TURNO"
    if (previo && (l.secuencia < previo.secuencia || l.intenciones < previo.intenciones || (l.secuencia === previo.secuencia && l.hash !== previo.hash))) return "LATIDO_RETROCEDE"
    const hash = p.hashDe(l.secuencia)
    if (hash !== undefined && hash !== l.hash) return "REGISTRO_DIVERGENTE"
    previo = l
  }
  if (previo && previo.secuencia > p.ultimaExterna) return "REGISTRO_EXTERNO_INCOMPLETO"
  if (enOrden.some((l) => l.intenciones > p.intencionesPresentes.size || l.abiertas.some((a) => !p.intencionesPresentes.has(a.id)))) return "INTENCION_PERDIDA"
  if (enOrden.some((l) => l.abiertas.some((a) => (p.intencionesPresentes.get(a.id) ?? a.sobre) !== a.sobre))) return "INTENCION_DISTINTA"
  return null
}

/** Clave que debe firmar una secuencia, según las rotaciones de la base y los relevos del llavero. */
export function claveQueRige(secuencia: number, inicial: string, rotaciones: ReadonlyArray<{ secuencia: number; entra: string }>, llavero: Llavero): string {
  let rige = { desde: 1, id: inicial }
  for (const x of rotaciones) if (x.secuencia < secuencia && x.secuencia + 1 > rige.desde) rige = { desde: x.secuencia + 1, id: x.entra }
  for (const k of llavero) if (k.relevoDesde !== undefined && k.relevoDesde <= secuencia && k.relevoDesde >= rige.desde) rige = { desde: k.relevoDesde, id: k.id }
  return rige.id
}

export { clavePublicaDe }
