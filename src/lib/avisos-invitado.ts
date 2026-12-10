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
// Todo cambio del registro ocurre bajo el mismo Web Lock (`deligo-invitado-avisos`) y relee el
// registro dentro del lock. Sin Web Locks o sin localStorage operativo no se muestran toasts.
//
// Reglas por resumen (sólo resúmenes válidos de la generación vigente; un error de red no llega acá):
// - Conjunto incompleto (`novedadesCompletas:false`): no depura, no siembra y no avisa.
// - Primer resumen completo de cada carga del documento, registro ausente/ilegible o de otro ámbito:
//   siembra en silencio todas las claves vigentes (no repite avisos históricos ni tras un borrado).
// - Depuración: sólo con conjunto completo, y sólo reservas hechas ANTES de que empezara la solicitud
//   que produjo ese resumen. Una respuesta vieja (de otra pestaña o demorada) no puede borrar una
//   reserva más nueva que su propia instantánea; una clave ausente de una instantánea posterior a su
//   reserva no vuelve a aparecer porque el estado de un pedido nunca se repite (contrato de rango).
// - Pestaña oculta o capa bloqueante: no reserva claves nuevas (quedan pendientes).
// - Registro acotado: si las claves vigentes no entran en el máximo, no hay toasts.
//
// Límite real de la garantía: borrar el almacenamiento del sitio, perfiles distintos del navegador,
// almacenamiento particionado (p. ej. navegadores dentro de otras apps), relojes del sistema que
// retroceden entre pestañas o un navegador con Web Locks defectuoso pueden perder avisos; nunca se
// emite un aviso sin una reserva verificada.

export const CLAVE_REGISTRO_AVISOS = "deligo:invitado:avisos:v1"
export const LOCK_AVISOS = "deligo-invitado-avisos"
export const MAXIMO_RESERVAS = 256

export interface RegistroAvisos {
  v: 1
  ambito: string
  /** Pares [clave, instante de la reserva en ms]. */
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
  /** Claves nuevas que quedaron sin reservar (pestaña oculta o capa bloqueante). */
  pendientes: string[]
  sembrado: boolean
}

const CLAVE_VALIDA = /^[A-Za-z0-9_-]{1,64}$/

export function leerRegistroAvisos(raw: string | null): RegistroAvisos | null {
  if (!raw) return null
  try {
    const dato = JSON.parse(raw) as Partial<RegistroAvisos>
    if (dato?.v !== 1 || typeof dato.ambito !== "string" || !CLAVE_VALIDA.test(dato.ambito) || !Array.isArray(dato.reservas)) return null
    if (dato.reservas.length > MAXIMO_RESERVAS) return null
    const reservas: Array<[string, number]> = []
    for (const par of dato.reservas) {
      if (!Array.isArray(par) || typeof par[0] !== "string" || !CLAVE_VALIDA.test(par[0]) || !Number.isFinite(par[1])) return null
      reservas.push([par[0], par[1]])
    }
    return { v: 1, ambito: dato.ambito, reservas }
  } catch {
    return null
  }
}

const iguales = (a: RegistroAvisos | null, b: RegistroAvisos) => a !== null && JSON.stringify(a) === JSON.stringify(b)

export function decidirAvisos(actual: RegistroAvisos | null, resumen: ResumenParaAvisos, ctx: ContextoAvisos): DecisionAvisos {
  const nada: DecisionAvisos = { registro: null, anunciar: [], pendientes: [], sembrado: false }
  if (!resumen.ambito || !resumen.novedadesCompletas) return nada
  const vigentes = [...new Set(resumen.novedades.filter((clave) => CLAVE_VALIDA.test(clave)))]
  const propio = actual && actual.ambito === resumen.ambito ? actual : null
  if (ctx.sembrar || !propio) {
    // Sembrar también respeta la regla de depuración: una reserva posterior al inicio de esta
    // solicitud (hecha por otra pestaña) se conserva aunque esta instantánea no la contenga.
    const previas = new Map(propio?.reservas ?? [])
    const recientes = (propio?.reservas ?? []).filter(([clave, en]) => en >= ctx.solicitadoEn && !vigentes.includes(clave))
    const reservas: Array<[string, number]> = [...vigentes.map((clave): [string, number] => [clave, previas.get(clave) ?? ctx.ahora]), ...recientes]
    if (reservas.length > MAXIMO_RESERVAS) return nada
    const registro: RegistroAvisos = { v: 1, ambito: resumen.ambito, reservas }
    return { registro: iguales(actual, registro) ? null : registro, anunciar: [], pendientes: [], sembrado: true }
  }
  const vigente = new Set(vigentes)
  const conservadas = propio.reservas.filter(([clave, en]) => vigente.has(clave) || en >= ctx.solicitadoEn)
  const reservadas = new Set(conservadas.map(([clave]) => clave))
  const nuevas = vigentes.filter((clave) => !reservadas.has(clave))
  const puede = ctx.visible && !ctx.bloqueado && conservadas.length + nuevas.length <= MAXIMO_RESERVAS
  const anunciar = puede ? nuevas : []
  const registro: RegistroAvisos = {
    v: 1, ambito: propio.ambito, reservas: [...conservadas, ...anunciar.map((clave): [string, number] => [clave, ctx.ahora])],
  }
  return {
    registro: iguales(actual, registro) ? null : registro,
    anunciar,
    pendientes: puede ? [] : nuevas,
    sembrado: false,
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
): Promise<DecisionAvisos> {
  return lock(() => {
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
