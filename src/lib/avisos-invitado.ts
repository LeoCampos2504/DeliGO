// T7-F19-C2 (D-C2-4): avisos (toasts) de novedades de pedidos invitados, como máximo un intento por
// clave en este navegador.
//
// Dos conceptos separados:
// - Novedad pendiente: la decide el servidor (`estadoRevisado`) y se ve con el indicador persistente.
// - Reserva de aviso: registro local, durable, de que ESTE navegador ya intentó (o decidió no hacer)
//   el aviso de una clave. Se escribe y se verifica leyéndola de vuelta ANTES de mostrar el toast:
//   si la escritura falla, no hay toast; si el navegador se cierra entre la reserva y el toast, el
//   aviso se pierde (nunca se duplica) y el indicador persistente sigue mostrando la novedad.
//
// Todo cambio del registro ocurre bajo el mismo Web Lock (`deligo-invitado-avisos`), relee el
// registro dentro del lock y sólo procede si la identidad (generación y ámbito) que produjo el resumen
// sigue vigente. Sin Web Locks o sin localStorage operativo no se muestran toasts.
//
// Reglas por resumen (sólo resúmenes válidos; un error de red no llega acá):
// - Conjunto incompleto (`novedadesCompletas:false`): no toca el registro y no avisa.
// - Primer resumen completo de cada carga del documento, registro ausente/ilegible o de otro ámbito:
//   reserva en silencio todas las claves vigentes (no repite avisos históricos ni tras un borrado).
// - Las reservas NO se depuran cuando una clave deja de aparecer: quedan como marcas, de modo que
//   una respuesta atrasada (capturada antes de la revisión, de otra pestaña o demorada) que todavía
//   contiene la clave la encuentra reservada y no la anuncia de nuevo.
// - Sólo se descartan marcas para respetar el máximo, y sólo las que una instantánea posterior a su
//   reserva confirmó ausentes (clave retirada: el estado de un pedido nunca se repite). Cada descarte
//   sube el `horizonte` al instante del descarte; ninguna respuesta cuya solicitud empezó antes del
//   horizonte puede anunciar (podría contener una clave descartada). Una solicitud iniciada después
//   del descarte obtiene una instantánea posterior a la que confirmó el retiro, que ya no la contiene.
//   Un registro nuevo arranca con el horizonte en el instante de su creación.
// - Pestaña oculta, capa bloqueante o respuesta anterior al horizonte: las claves nuevas quedan
//   pendientes, sin reservar; se reevalúan con el siguiente resumen o al liberarse la capa.
// - Sin capacidad segura (no alcanza el máximo ni descartando marcas retiradas): no hay toasts.
//
// Límite real de la garantía: borrar el almacenamiento del sitio, perfiles distintos del navegador,
// almacenamiento particionado (p. ej. navegadores dentro de otras apps), relojes del sistema que
// retroceden entre pestañas o un navegador con Web Locks defectuoso pueden perder avisos; nunca se
// emite un aviso sin una reserva verificada.

export const CLAVE_REGISTRO_AVISOS = "deligo:invitado:avisos:v2"
export const LOCK_AVISOS = "deligo-invitado-avisos"
export const MAXIMO_RESERVAS = 256

export interface RegistroAvisos {
  v: 2
  ambito: string
  /** Ninguna respuesta solicitada antes de este instante (ms) puede anunciar. */
  horizonte: number
  /** Pares [clave, instante de la reserva en ms]; incluye marcas de claves ya retiradas. */
  reservas: Array<[string, number]>
}

export interface ResumenParaAvisos {
  ambito: string | null
  novedades: string[]
  novedadesCompletas: boolean
}

export interface ContextoAvisos {
  /** Primer resumen completo de esta carga del documento. */
  sembrar: boolean
  visible: boolean
  bloqueado: boolean
  /** `Date.now()` al iniciar la solicitud que produjo el resumen. */
  solicitadoEn: number
  ahora: number
}

export interface DecisionAvisos {
  /** Registro a escribir, o null si no cambia. */
  registro: RegistroAvisos | null
  /** Claves que se reservan ahora y pueden anunciarse tras verificar la escritura. */
  anunciar: string[]
  /** Claves nuevas que quedaron sin reservar (oculta, capa bloqueante, respuesta atrasada o sin capacidad). */
  pendientes: string[]
  sembrado: boolean
}

const CLAVE_VALIDA = /^[A-Za-z0-9_-]{1,64}$/

export function leerRegistroAvisos(raw: string | null): RegistroAvisos | null {
  if (!raw) return null
  try {
    const dato = JSON.parse(raw) as Partial<RegistroAvisos>
    if (dato?.v !== 2 || typeof dato.ambito !== "string" || !CLAVE_VALIDA.test(dato.ambito) || !Array.isArray(dato.reservas)) return null
    if (typeof dato.horizonte !== "number" || !Number.isFinite(dato.horizonte)) return null
    if (dato.reservas.length > MAXIMO_RESERVAS) return null
    const reservas: Array<[string, number]> = []
    for (const par of dato.reservas) {
      if (!Array.isArray(par) || typeof par[0] !== "string" || !CLAVE_VALIDA.test(par[0]) || !Number.isFinite(par[1])) return null
      reservas.push([par[0], par[1]])
    }
    return { v: 2, ambito: dato.ambito, horizonte: dato.horizonte, reservas }
  } catch {
    return null
  }
}

const iguales = (a: RegistroAvisos | null, b: RegistroAvisos) => a !== null && JSON.stringify(a) === JSON.stringify(b)

/**
 * Descarta, de la más vieja a la más nueva, marcas retiradas (ausentes de esta instantánea completa y
 * reservadas antes de que empezara su solicitud) hasta que quepan `agregar` claves. Devuelve null si
 * ni así hay lugar.
 */
function hacerLugar(reservas: Array<[string, number]>, vigentes: Set<string>, solicitadoEn: number, agregar: number) {
  const sobran = reservas.length + agregar - MAXIMO_RESERVAS
  if (sobran <= 0) return { reservas, descartadas: 0 }
  const retiradas = reservas.filter(([clave, en]) => !vigentes.has(clave) && en < solicitadoEn).sort((a, b) => a[1] - b[1])
  if (retiradas.length < sobran) return null
  const fuera = new Set(retiradas.slice(0, sobran).map(([clave]) => clave))
  return { reservas: reservas.filter(([clave]) => !fuera.has(clave)), descartadas: sobran }
}

export function decidirAvisos(actual: RegistroAvisos | null, resumen: ResumenParaAvisos, ctx: ContextoAvisos): DecisionAvisos {
  const nada: DecisionAvisos = { registro: null, anunciar: [], pendientes: [], sembrado: false }
  if (!resumen.ambito || !resumen.novedadesCompletas) return nada
  const vigentes = [...new Set(resumen.novedades.filter((clave) => CLAVE_VALIDA.test(clave)))]
  const vigente = new Set(vigentes)
  const propio = actual && actual.ambito === resumen.ambito ? actual : null
  const base = propio?.reservas ?? []
  const horizonte = propio?.horizonte ?? ctx.ahora
  const reservadas = new Set(base.map(([clave]) => clave))
  const nuevas = vigentes.filter((clave) => !reservadas.has(clave))
  const sembrar = ctx.sembrar || !propio
  const puedeAnunciar = ctx.visible && !ctx.bloqueado && ctx.solicitadoEn >= horizonte
  const agregar = sembrar || puedeAnunciar ? nuevas : []
  const lugar = hacerLugar(base, vigente, ctx.solicitadoEn, agregar.length)
  if (!lugar) {
    // Sin capacidad segura: nada se reserva ni se anuncia; el indicador persistente sigue.
    return { ...nada, pendientes: nuevas }
  }
  const registro: RegistroAvisos = {
    v: 2,
    ambito: resumen.ambito,
    horizonte: lugar.descartadas > 0 ? Math.max(horizonte, ctx.ahora) : horizonte,
    reservas: [...lugar.reservas, ...agregar.map((clave): [string, number] => [clave, ctx.ahora])],
  }
  return {
    registro: iguales(actual, registro) ? null : registro,
    anunciar: sembrar ? [] : agregar,
    pendientes: sembrar ? [] : nuevas.filter((clave) => !agregar.includes(clave)),
    sembrado: sembrar,
  }
}

export interface AlmacenAvisos {
  leer(): string | null
  escribir(valor: string): void
}

export type EjecutorLock = <T>(accion: () => Promise<T> | T) => Promise<T>

/**
 * Aplica la decisión bajo el lock: relee, decide, escribe y verifica leyendo de vuelta. Devuelve las
 * claves cuyo aviso puede mostrarse (ya reservadas de forma durable), o lanza si la escritura no se
 * pudo verificar: el llamador debe desactivar los toasts para esta carga del documento.
 */
export async function reservarAvisos(
  lock: EjecutorLock, almacen: AlmacenAvisos, resumen: ResumenParaAvisos, ctx: () => ContextoAvisos,
  vigente: () => boolean = () => true,
): Promise<DecisionAvisos> {
  return lock(() => {
    // Respuesta de una identidad anterior (otra generación u otro ámbito) que esperaba el lock: no
    // toca el registro ni anuncia.
    if (!vigente()) return { registro: null, anunciar: [], pendientes: [], sembrado: false }
    const decision = decidirAvisos(leerRegistroAvisos(almacen.leer()), resumen, ctx())
    if (decision.registro) {
      const valor = JSON.stringify(decision.registro)
      almacen.escribir(valor)
      if (almacen.leer() !== valor) throw new Error("registro de avisos no verificable")
    }
    return decision
  })
}

/** Lock y almacenamiento reales del navegador, o null si falta alguno (sin toasts). */
export function capacidadesAvisosNavegador(): { lock: EjecutorLock; almacen: AlmacenAvisos } | null {
  try {
    if (typeof window === "undefined" || typeof navigator.locks?.request !== "function") return null
    const prueba = `${CLAVE_REGISTRO_AVISOS}:prueba`
    localStorage.setItem(prueba, "1")
    const ok = localStorage.getItem(prueba) === "1"
    localStorage.removeItem(prueba)
    if (!ok) return null
  } catch {
    return null
  }
  return {
    lock: <T,>(accion: () => Promise<T> | T) => navigator.locks.request(LOCK_AVISOS, { mode: "exclusive" }, async () => await accion()) as Promise<T>,
    almacen: {
      leer: () => localStorage.getItem(CLAVE_REGISTRO_AVISOS),
      escribir: (valor) => localStorage.setItem(CLAVE_REGISTRO_AVISOS, valor),
    },
  }
}
