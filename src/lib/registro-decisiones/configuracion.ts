// ============================================
// T7-F19-C7 — Configuración del registro (único lugar que lee variables de entorno)
// ============================================
// REGISTRO_DECISIONES              ausente o APAGADO: como antes de C7. Cualquier otro valor: exigido.
// REGISTRO_DECISIONES_ENTORNO      production | testing | local
// REGISTRO_CLAVE_FIRMA             privada Ed25519 (PKCS8 DER, base64) que firma; REGISTRO_CLAVE_FIRMA_ANTERIOR, durante una rotación
// REGISTRO_SIMULADO_DIR            sólo «local» y con la base en este equipo: carpeta que simula el almacenamiento
// REGISTRO_LLAVERO_LOCAL           sólo «local»: archivo JSON con las claves públicas de prueba
//
// No existe un almacenamiento real: con «testing» o «production» el resultado es siempre un problema, y el servicio no abre.
import { readFileSync } from "fs"
import { registroExigido } from "@/lib/apertura-estado"
import { AlmacenRegistroCarpeta } from "./almacen-carpeta"
import { CLAVES_PUBLICAS } from "./claves"
import { crearFirmante, type Llavero } from "./firma"
import { ENTORNOS, type Entorno } from "./formato"
import type { ContextoRegistro } from "./registro"

export type ConfiguracionRegistro =
  | { exigido: false }
  | { exigido: true; contexto: ContextoRegistro }
  | { exigido: true; contexto: null; problema: "REGISTRO_SIN_CONFIGURAR" }

const INYECTADA = Symbol.for("deligo.registro.pruebas")
const global = globalThis as unknown as Record<symbol, ConfiguracionRegistro | undefined>

/** Sólo pruebas: reemplaza la configuración del proceso. */
export function usarRegistroParaPruebas(c: ConfiguracionRegistro | null): void {
  global[INYECTADA] = c ?? undefined
}

const esLocal = (url: string | undefined) => /^postgres(?:ql)?:\/\/(?:[^@/]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//.test(url ?? "")

export function configuracionRegistro(env: NodeJS.ProcessEnv = process.env): ConfiguracionRegistro {
  const inyectada = global[INYECTADA]
  if (inyectada && env === process.env) return inyectada
  if (!registroExigido(env.REGISTRO_DECISIONES)) return { exigido: false }
  const falta = { exigido: true, contexto: null, problema: "REGISTRO_SIN_CONFIGURAR" } as const
  const entorno = env.REGISTRO_DECISIONES_ENTORNO as Entorno
  if (!ENTORNOS.includes(entorno)) return falta
  if (entorno !== "local" || !esLocal(env.DATABASE_URL) || !env.REGISTRO_SIMULADO_DIR || !env.REGISTRO_LLAVERO_LOCAL) return falta
  try {
    const llavero = [...CLAVES_PUBLICAS.local, ...(JSON.parse(readFileSync(env.REGISTRO_LLAVERO_LOCAL, "utf8")) as Llavero)]
    const firmantes = [env.REGISTRO_CLAVE_FIRMA, env.REGISTRO_CLAVE_FIRMA_ANTERIOR].filter((x): x is string => !!x).map(crearFirmante)
    return { exigido: true, contexto: { entorno, almacen: new AlmacenRegistroCarpeta(env.REGISTRO_SIMULADO_DIR), llavero, firmantes } }
  } catch {
    return falta
  }
}
