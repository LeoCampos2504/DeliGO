// ============================================
// T7-F19-C7 — Actas externas de reposición
// ============================================
// Contrato: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §19.4. Se crean ANTES de reponer el primer objeto, para que la constancia
// sobreviva aunque después se pierda la base. No están firmadas (reponer exige que la clave privada no esté presente): dicen qué se
// intentó, no prueban nada, y una mal formada se informa pero no impide recuperar.
import { canonico, claveActa, prefijoActas, VERSION_REGISTRO, type Entorno } from "./formato"
import type { ContextoRegistro } from "./registro"

export const CAUSAS = ["regla_mal_configurada", "borrado_administrativo", "falla_del_proveedor"] as const
export type Causa = (typeof CAUSAS)[number]

export interface ObjetoRepuesto { ruta: string; hash: string; fuente: "base" | "copia"; ancla: string }
export interface Acta { id: string; plan: string; causa: Causa; autorizadaEn: string; objetos: ObjetoRepuesto[] }

export const cuerpoActa = (entorno: Entorno, a: Acta) => canonico({ v: VERSION_REGISTRO, entorno, ...a, objetos: a.objetos.map(({ ruta, hash, fuente, ancla }) => ({ ruta, hash, fuente, ancla })) })

export async function leerActas(reg: ContextoRegistro): Promise<{ actas: Acta[]; ilegibles: number; claves: string[] }> {
  const actas: Acta[] = []
  let ilegibles = 0
  const hash = (x: unknown) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x)
  const claves = await reg.almacen.listar(prefijoActas(reg.entorno))
  for (const clave of claves) {
    const contenido = await reg.almacen.leer(clave)
    try {
      const { v, entorno, ...a } = JSON.parse(contenido ?? "") as Acta & { v: number; entorno: Entorno }
      if (v !== VERSION_REGISTRO || entorno !== reg.entorno || clave !== claveActa(entorno, a.id) || !hash(a.plan) || !CAUSAS.includes(a.causa)
        || Number.isNaN(Date.parse(a.autorizadaEn)) || a.objetos.some((o) => typeof o.ruta !== "string" || !hash(o.hash) || !["base", "copia"].includes(o.fuente) || typeof o.ancla !== "string")
        || new Set(a.objetos.map((o) => o.ruta)).size !== a.objetos.length || cuerpoActa(entorno, a) !== contenido) throw new Error("ilegible")
      actas.push(a)
    } catch {
      ilegibles++
    }
  }
  return { actas, ilegibles, claves }
}
