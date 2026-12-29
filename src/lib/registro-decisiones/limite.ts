export class TiempoAgotadoError extends Error {}

/** Deja de esperar a los `ms`. No interrumpe lo que se estaba haciendo: quien llama no debe suponer que no ocurrió. */
export function conLimite<T>(ms: number, promesa: Promise<T>, codigo = "REGISTRO_TARDA"): Promise<T> {
  let reloj: ReturnType<typeof setTimeout>
  promesa.catch(() => {}) // si pierde la carrera, su error no queda sin atender
  return Promise.race([promesa, new Promise<never>((_, no) => { reloj = setTimeout(() => no(new TiempoAgotadoError(codigo)), ms) })]).finally(() => clearTimeout(reloj))
}
