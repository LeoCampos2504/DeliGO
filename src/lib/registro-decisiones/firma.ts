// ============================================
// T7-F19-C7 — Firma Ed25519 de los objetos del registro (pura: sin base, red ni variables de entorno)
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §15.2. Cada objeto es un sobre { cuerpo, firma: { clave, valor } }. Se
// firma el propósito, la ruta del objeto y los bytes exactos del cuerpo: una firma no sirve en otra ruta, tipo ni entorno.
// La clave se identifica por la huella de su parte pública. Verificar y recuperar sólo necesita claves públicas.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "crypto"
import { canonico } from "./canonico"

export interface ClavePublica {
  id: string
  /** SPKI DER en base64. */
  publica: string
  /** Compromiso: desde esta secuencia, una firma de esta clave no se acepta aunque sea válida. */
  revocadaDesde?: number
  /** Relevo decidido por el operador, sin firma de la clave anterior: rige desde esta secuencia. */
  relevoDesde?: number
}
export type Llavero = readonly ClavePublica[]

export interface Firmante {
  id: string
  publica: string
  firmar(mensaje: Buffer): string
}

export type ProblemaFirma =
  | "FIRMA_INVALIDA" // sobre mal formado, sin firma, o que no corresponde a ese contenido y esa ruta
  | "CLAVE_DESCONOCIDA"

export const idDeClave = (publica: string) => createHash("sha256").update(Buffer.from(publica, "base64")).digest("hex").slice(0, 16)

/** Clave privada PKCS8 DER en base64. Nunca se guarda en la base ni se registra. */
export function crearFirmante(privada: string): Firmante {
  const clave = createPrivateKey({ key: Buffer.from(privada, "base64"), format: "der", type: "pkcs8" })
  if (clave.asymmetricKeyType !== "ed25519") throw new Error("REGISTRO_CLAVE_NO_ED25519")
  const publica = createPublicKey(clave).export({ format: "der", type: "spki" }).toString("base64")
  return { id: idDeClave(publica), publica, firmar: (mensaje) => sign(null, mensaje, clave).toString("base64") }
}

export function clavePublicaDe(llavero: Llavero, id: string): ClavePublica | null {
  const k = llavero.find((x) => x.id === id)
  return k && idDeClave(k.publica) === id ? k : null
}

function valida(k: ClavePublica, mensaje: Buffer, firma: string): boolean {
  try {
    const clave = createPublicKey({ key: Buffer.from(k.publica, "base64"), format: "der", type: "spki" })
    return clave.asymmetricKeyType === "ed25519" && verify(null, mensaje, clave, Buffer.from(firma, "base64"))
  } catch {
    return false
  }
}

const mensajeDeObjeto = (ruta: string, cuerpo: string) => Buffer.from(`deligo-registro/objeto\n${ruta}\n${cuerpo}`, "utf8")
const mensajeDeRotacion = (entorno: string, sale: string, entra: string) => Buffer.from(`deligo-registro/rotacion\n${entorno}\n${sale}\n${entra}`, "utf8")

export function cerrarSobre(ruta: string, cuerpo: string, firmante: Firmante): string {
  return canonico({ cuerpo, firma: { clave: firmante.id, valor: firmante.firmar(mensajeDeObjeto(ruta, cuerpo)) } })
}

export function abrirSobre(ruta: string, contenido: string, llavero: Llavero): { ok: true; cuerpo: string; clave: ClavePublica } | { ok: false; problema: ProblemaFirma } {
  try {
    const s = JSON.parse(contenido) as { cuerpo: string; firma: { clave: string; valor: string } }
    if (typeof s.cuerpo !== "string" || typeof s.firma?.clave !== "string" || typeof s.firma.valor !== "string"
      || canonico({ cuerpo: s.cuerpo, firma: { clave: s.firma.clave, valor: s.firma.valor } }) !== contenido) return { ok: false, problema: "FIRMA_INVALIDA" }
    const clave = clavePublicaDe(llavero, s.firma.clave)
    if (!clave) return { ok: false, problema: "CLAVE_DESCONOCIDA" }
    return valida(clave, mensajeDeObjeto(ruta, s.cuerpo), s.firma.valor) ? { ok: true, cuerpo: s.cuerpo, clave } : { ok: false, problema: "FIRMA_INVALIDA" }
  } catch {
    return { ok: false, problema: "FIRMA_INVALIDA" }
  }
}

/** Datos de una decisión «rotacion_clave»: la firma quien sale (el sobre) y también quien entra (este campo). */
export function datosDeRotacion(entorno: string, sale: string, entrante: Firmante) {
  return { sale, entra: entrante.id, firmaEntrante: entrante.firmar(mensajeDeRotacion(entorno, sale, entrante.id)) }
}

export function rotacionValida(entorno: string, datos: Record<string, unknown>, vigente: string, llavero: Llavero): boolean {
  if (datos.sale !== vigente || typeof datos.entra !== "string" || typeof datos.firmaEntrante !== "string" || datos.entra === vigente) return false
  const entra = clavePublicaDe(llavero, datos.entra)
  return entra !== null && valida(entra, mensajeDeRotacion(entorno, vigente, datos.entra), datos.firmaEntrante)
}
