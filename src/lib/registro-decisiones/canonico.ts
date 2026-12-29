import { createHash } from "crypto"

/** JSON con las claves de todos los niveles ordenadas: los mismos datos dan siempre los mismos bytes. */
export function canonico(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(canonico).join(",")}]`
  if (valor !== null && typeof valor === "object") {
    const o = valor as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(",")}}`
  }
  if (valor === undefined) throw new Error("REGISTRO_VALOR_INDEFINIDO")
  return JSON.stringify(valor)
}

export const hashCuerpo = (cuerpo: string) => createHash("sha256").update(cuerpo, "utf8").digest("hex")
