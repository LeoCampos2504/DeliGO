// T7-F19-C5 (diseño F19-C §2.1, C5 §1): formato de la clave privada de recuperación, compartido por el navegador y el
// servidor. Sin dependencias de Node: el navegador valida el carácter de control antes de enviar, el servidor normaliza
// antes de derivar el HMAC. Nunca registra ni guarda la clave.
//
// Clave: `DG1-` + 26 caracteres Crockford base32 (130 bits) + 1 carácter de control (Luhn mod 32), en grupos de 4:
// DG1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXX
// La normalización acepta minúsculas, espacios, guiones y las confusiones habituales de Crockford (I/L → 1, O → 0).

export const ALFABETO_CLAVE = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
export const PREFIJO_CLAVE = "DG1"
export const LARGO_CUERPO_CLAVE = 26
const LARGO_NORMALIZADO = LARGO_CUERPO_CLAVE + 1
/** Tope de caracteres que aceptan el campo y el servidor antes de normalizar (con margen para espacios y guiones). */
export const MAX_ENTRADA_CLAVE = 64

function valor(c: string): number {
  return ALFABETO_CLAVE.indexOf(c)
}

/** Carácter de control Luhn mod 32 sobre el cuerpo (detecta un carácter cambiado y casi todas las transposiciones). */
export function caracterControlClave(cuerpo: string): string {
  let factor = 2
  let suma = 0
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    let sumando = factor * valor(cuerpo[i])
    factor = factor === 2 ? 1 : 2
    sumando = Math.floor(sumando / 32) + (sumando % 32)
    suma += sumando
  }
  return ALFABETO_CLAVE[(32 - (suma % 32)) % 32]
}

/** Cuerpo + control sin prefijo ni separadores, o null si el texto no puede ser una clave bien formada. */
export function normalizarClaveRecuperacion(entrada: unknown): string | null {
  if (typeof entrada !== "string" || entrada.length === 0 || entrada.length > MAX_ENTRADA_CLAVE) return null
  let t = entrada.toUpperCase().replace(/[\s-]/g, "")
  if (t.startsWith(PREFIJO_CLAVE)) t = t.slice(PREFIJO_CLAVE.length)
  t = t.replace(/[IL]/g, "1").replace(/O/g, "0")
  if (t.length !== LARGO_NORMALIZADO) return null
  for (const c of t) if (valor(c) < 0) return null
  const cuerpo = t.slice(0, LARGO_CUERPO_CLAVE)
  return caracterControlClave(cuerpo) === t[LARGO_CUERPO_CLAVE] ? t : null
}

/** Presentación para mostrar y copiar: `DG1-` + grupos de 4. */
export function presentarClaveRecuperacion(normalizada: string): string {
  const grupos = normalizada.match(/.{1,4}/g) ?? []
  return `${PREFIJO_CLAVE}-${grupos.join("-")}`
}

/** Arma la clave a partir de 26 valores aleatorios en [0, 32). El servidor aporta los bytes (crypto.randomBytes). */
export function claveDesdeValores(valores: ArrayLike<number>): string {
  if (valores.length !== LARGO_CUERPO_CLAVE) throw new Error("Cantidad de valores inválida")
  let cuerpo = ""
  for (let i = 0; i < valores.length; i++) {
    const v = valores[i]
    if (!Number.isInteger(v) || v < 0 || v > 31) throw new Error("Valor fuera de rango")
    cuerpo += ALFABETO_CLAVE[v]
  }
  return cuerpo + caracterControlClave(cuerpo)
}
