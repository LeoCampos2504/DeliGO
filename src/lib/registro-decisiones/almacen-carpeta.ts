// ============================================
// T7-F19-C7 — Almacenamiento SIMULADO en una carpeta local
// ============================================
// Para ensayar el servidor, los reinicios y la herramienta del operador con más de un proceso. configuracion.ts sólo la
// admite con el entorno «local» y una base en este equipo. No es una alternativa al almacenamiento externo.
import { link, mkdir, readdir, readFile, rm, writeFile } from "fs/promises"
import { randomUUID } from "crypto"
import { dirname, join, relative, resolve } from "path"
import { RegistroInaccesibleError, type AlmacenRegistro } from "./almacen"

export class AlmacenRegistroCarpeta implements AlmacenRegistro {
  private readonly raiz: string
  constructor(carpeta: string) { this.raiz = resolve(carpeta) }

  private ruta(clave: string) {
    if (!/^[A-Za-z0-9._/-]+$/.test(clave) || clave.includes("..")) throw new Error("REGISTRO_CLAVE_INVALIDA")
    return join(this.raiz, clave)
  }

  /** Un archivo «CAIDO» en la carpeta simula el corte del servicio. */
  private async comprobar() {
    try {
      if ((await readdir(this.raiz)).includes("CAIDO")) throw new RegistroInaccesibleError()
    } catch {
      throw new RegistroInaccesibleError()
    }
  }

  async crear(clave: string, cuerpo: string) {
    await this.comprobar()
    const destino = this.ruta(clave)
    await mkdir(dirname(destino), { recursive: true })
    // Se escribe aparte y se enlaza: nadie ve un objeto a medias y el enlace falla si ya existe.
    const provisorio = `${destino}.${randomUUID()}.tmp`
    await writeFile(provisorio, cuerpo, { flag: "wx" })
    try {
      await link(provisorio, destino)
      return "creado" as const
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return "ya_existe" as const
      throw new RegistroInaccesibleError()
    } finally {
      await rm(provisorio, { force: true })
    }
  }

  async leer(clave: string) {
    const ruta = this.ruta(clave)
    await this.comprobar()
    try {
      return await readFile(ruta, "utf8")
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
      throw new RegistroInaccesibleError()
    }
  }

  async listar(prefijo: string, despuesDe = "") {
    await this.comprobar()
    const claves = (await readdir(this.raiz, { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => relative(this.raiz, join(e.parentPath, e.name)).replaceAll("\\", "/"))
    return claves.filter((k) => k.startsWith(prefijo) && k > despuesDe).sort()
  }
}
