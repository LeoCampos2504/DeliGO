// ============================================
// T7-F19-C7 — Almacenamiento externo del registro de decisiones: interfaz y simulación
// ============================================
// Las implementaciones son SIMULADAS: en memoria, para pruebas, y en una carpeta local (almacen-carpeta.ts), para ensayar el
// servidor completo. No existe todavía una real: no hay bucket, credenciales ni variables (contrato §10). La simulación reproduce lo que el diseño usa de R2: creación
// condicional (If-None-Match: *), bloqueo contra borrado y sobrescritura, listado consistente y fallas ambiguas.

/** «ya_existe» no es un error: el llamador lee el objeto y compara. Un corte de red lanza: el resultado es desconocido. */
export interface AlmacenRegistro {
  crear(clave: string, cuerpo: string): Promise<"creado" | "ya_existe">
  leer(clave: string): Promise<string | null>
  /** En orden. `despuesDe`: sólo claves posteriores a ésa (en S3, start-after). */
  listar(prefijo: string, despuesDe?: string): Promise<string[]>
}

export class RegistroInaccesibleError extends Error {
  constructor() { super("REGISTRO_INACCESIBLE") }
}
export class RegistroBloqueadoError extends Error {
  constructor() { super("ObjectLockedByBucketPolicy") }
}

export type FallaSimulada = "antes_de_guardar" | "despues_de_guardar"

export class AlmacenRegistroSimulado implements AlmacenRegistro {
  readonly objetos = new Map<string, string>()
  bloqueo = true
  caido = false
  /** Falla la próxima escritura: sin guardar, o guardando pero perdiendo la respuesta. */
  fallaProxima: FallaSimulada | null = null

  async crear(clave: string, cuerpo: string) {
    if (this.caido) throw new RegistroInaccesibleError()
    const falla = this.fallaProxima
    this.fallaProxima = null
    if (falla === "antes_de_guardar") throw new RegistroInaccesibleError()
    if (this.objetos.has(clave)) return "ya_existe" as const
    this.objetos.set(clave, cuerpo)
    if (falla === "despues_de_guardar") throw new RegistroInaccesibleError()
    return "creado" as const
  }

  async leer(clave: string) {
    if (this.caido) throw new RegistroInaccesibleError()
    return this.objetos.get(clave) ?? null
  }

  async listar(prefijo: string, despuesDe = "") {
    if (this.caido) throw new RegistroInaccesibleError()
    return [...this.objetos.keys()].filter((k) => k.startsWith(prefijo) && k > despuesDe).sort()
  }

  /** Lo que intentaría un error o un tercero con la credencial de escritura: con el bloqueo activo se rechaza. */
  async sobrescribir(clave: string, cuerpo: string) {
    if (this.bloqueo && this.objetos.has(clave)) throw new RegistroBloqueadoError()
    this.objetos.set(clave, cuerpo)
  }

  async borrar(clave: string) {
    if (this.bloqueo && this.objetos.has(clave)) throw new RegistroBloqueadoError()
    this.objetos.delete(clave)
  }
}
