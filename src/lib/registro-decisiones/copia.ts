// ============================================
// T7-F19-C7 — Copia externa y cifrada del registro (diaria, y antes de cada migración)
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §19.5. Lleva los sobres firmados, tal cual: sirve para reponer uno que se
// perdió afuera y que la base restaurada no tiene. No necesita ser de confianza —alterada, la firma no cierra—, pero dice qué cuentas
// se dieron de baja y cuándo: por eso va cifrada, con una clave pública. Quien la hace no puede leerla.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "crypto"
import type { PrismaClient } from "@prisma/client"
import { canonico, prefijoActas, prefijoDecisiones, prefijoIntenciones, prefijoLatidos, type Entorno, type ObjetoRegistro } from "./formato"
import { CLASE_DE_MOTIVO } from "./integridad"
import { controlRegistro, type ContextoRegistro } from "./registro"
import { evaluarApertura, leerObjetos } from "./restauracion"

const FORMATO = "deligo-copia-registro/1"
const DIA_MS = 86_400_000

export interface ContenidoCopia {
  entorno: Entorno
  tomadaEn: string
  ultimaSecuencia: number
  /** El registro externo se pudo leer y cerraba en ese momento. Si no, la copia vale igual: es cuando más puede hacer falta. */
  integro: boolean
  objetos: ObjetoRegistro[]
}

const spki = (k: KeyObject) => k.export({ format: "der", type: "spki" }).toString("base64")
const idDe = (publica: string) => createHash("sha256").update(Buffer.from(publica, "base64")).digest("hex").slice(0, 16)
const claveDe = (propia: KeyObject, ajena: KeyObject, efimera: string, destino: string) =>
  Buffer.from(hkdfSync("sha256", diffieHellman({ privateKey: propia, publicKey: ajena }), Buffer.from(efimera, "base64"), `${FORMATO}\n${destino}`, 32))

function x25519(k: KeyObject): KeyObject {
  if (k.asymmetricKeyType !== "x25519") throw new Error("REGISTRO_CLAVE_DE_COPIA_INVALIDA")
  return k
}

/** `publica`: X25519, SPKI DER en base64. */
export function cifrarCopia(c: ContenidoCopia, publica: string): string {
  const destino = x25519(createPublicKey({ key: Buffer.from(publica, "base64"), format: "der", type: "spki" }))
  const par = generateKeyPairSync("x25519")
  const encabezado = { formato: FORMATO, clave: idDe(publica), efimera: spki(par.publicKey), iv: randomBytes(12).toString("base64") }
  const cifra = createCipheriv("aes-256-gcm", claveDe(par.privateKey, destino, encabezado.efimera, encabezado.clave), Buffer.from(encabezado.iv, "base64"))
  cifra.setAAD(Buffer.from(canonico(encabezado)))
  const datos = Buffer.concat([cifra.update(canonico(c), "utf8"), cifra.final()]).toString("base64")
  return canonico({ ...encabezado, datos, sello: cifra.getAuthTag().toString("base64") })
}

/** `privada`: X25519, PKCS8 DER en base64. */
export function descifrarCopia(archivo: string, privada: string): ContenidoCopia {
  try {
    const { datos, sello, ...encabezado } = JSON.parse(archivo) as { formato: string; clave: string; efimera: string; iv: string; datos: string; sello: string }
    const propia = x25519(createPrivateKey({ key: Buffer.from(privada, "base64"), format: "der", type: "pkcs8" }))
    if (encabezado.formato !== FORMATO || encabezado.clave !== idDe(spki(createPublicKey(propia)))) throw new Error("otra")
    const efimera = x25519(createPublicKey({ key: Buffer.from(encabezado.efimera, "base64"), format: "der", type: "spki" }))
    const cifra = createDecipheriv("aes-256-gcm", claveDe(propia, efimera, encabezado.efimera, encabezado.clave), Buffer.from(encabezado.iv, "base64"), { authTagLength: 16 })
    cifra.setAAD(Buffer.from(canonico(encabezado)))
    cifra.setAuthTag(Buffer.from(sello, "base64"))
    return JSON.parse(Buffer.concat([cifra.update(Buffer.from(datos, "base64")), cifra.final()]).toString("utf8")) as ContenidoCopia
  } catch {
    throw new Error("REGISTRO_COPIA_ILEGIBLE")
  }
}

/**
 * Lo que hay afuera más lo que guarda la base. Si difieren en un objeto van los dos: quien reponga lo verá y se detendrá. Con el
 * almacenamiento caído, o alterado, se copia lo que se pueda leer.
 */
export async function reunirCopia(db: PrismaClient, reg: ContextoRegistro, ahora = new Date()): Promise<ContenidoCopia> {
  // La base, primero: lo que se exporte mientras tanto aparece después, afuera.
  const propios = (await db.registroSobre.findMany({ orderBy: { ruta: "asc" }, select: { ruta: true, contenido: true } }))
    .map((f) => ({ clave: f.ruta, contenido: Buffer.from(f.contenido).toString("utf8") }))
  const ultimaSecuencia = Number((await controlRegistro(db)).ultimaSecuencia)
  let externos: ObjetoRegistro[] = []
  let integro = false
  try {
    const dias = [ahora, new Date(ahora.getTime() - DIA_MS)].map((d) => prefijoLatidos(reg.entorno, d.toISOString().slice(0, 10)))
    for (const prefijo of [prefijoDecisiones(reg.entorno), prefijoIntenciones(reg.entorno), prefijoActas(reg.entorno), ...dias]) {
      externos = externos.concat(await leerObjetos(reg.almacen, await reg.almacen.listar(prefijo)))
    }
    const r = await evaluarApertura(db, reg, { completa: true })
    integro = r.abrir || !r.motivos.some((m) => ["alteracion", "sin_comprobar"].includes(CLASE_DE_MOTIVO[m]))
  } catch { /* integro: false */ }
  const vistos = new Map(externos.map((o) => [o.clave, o.contenido]))
  const objetos = [...externos, ...propios.filter((o) => vistos.get(o.clave) !== o.contenido)].sort((a, b) => (a.clave < b.clave ? -1 : 1))
  return { entorno: reg.entorno, tomadaEn: ahora.toISOString(), ultimaSecuencia, integro, objetos }
}

export async function registrarCopia(db: PrismaClient, c: ContenidoCopia, motivo: "diaria" | "migracion", archivo: string): Promise<void> {
  await db.registroCopia.create({
    data: { motivo, ultimaSecuencia: c.ultimaSecuencia, objetos: c.objetos.length, integro: c.integro, hashArchivo: createHash("sha256").update(archivo, "utf8").digest("hex") },
  })
}
