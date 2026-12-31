// DeliGO — T7-F19-C7: herramienta del operador para el registro de decisiones y la recuperación de una base.
//
// Es la ÚNICA forma de resolver una recuperación: el servicio sigue cerrado al público mientras se usa y ninguna pantalla ni ruta
// la reemplaza. Se corre a mano, desde un equipo con acceso a la base; nunca desde un start, build, deploy ni cron.
// Procedimiento: codex-reports/T7_F19_C7_REGISTRO_DECISIONES.md §6 y §16.
//
//   bun scripts/registro/operador.ts <comando> [opciones] [--ejecutar]
//
// Sólo lectura:
//   estado                        si este entorno puede abrir y por qué no; cantidades y alertas
//   verificar                     lo mismo, releyendo el registro completo desde la primera decisión
//   pendientes                    intenciones inciertas y vinculaciones sin titular que esperan a una persona
//   preflight                     OBLIGATORIO antes de iniciar: que la base no pueda perder lo que confirmó. Sirve con el registro apagado
//   vigia                         SIN base: mira sólo el almacenamiento y avisa si no hay latido en 15 minutos (código 1)
// Escriben, y sólo con --ejecutar (sin él, dicen qué harían y qué condición falta):
//   iniciar                       inicia el registro y exige anunciar bajas, vinculaciones y retenciones. Si se cortó, se repite y sigue
//   recuperar                     importa y vuelve a aplicar las decisiones posteriores al respaldo, y cierra todos los accesos
//   anular <intención>            «no se ejecutó»            --persona <quién decide>
//   confirmar <intención>         «se ejecuta ahora» (bajas) --persona <quién decide>
//   revisar <decisión>            vinculación sin titular    --persona <quién decide>
//   terminar                      comprueba todo y habilita la apertura. Recién después se arranca el servidor
//   levantar-bloqueo              después de corregir una alteración --persona <quién decide>
//   reintentar-bajas              devuelve a la cola las bajas en revisión que nunca se exportaron
//   copiar                        copia cifrada del registro, diaria y antes de cada migración
//                                 --motivo diaria|migracion --destino <archivo nuevo> --clave-publica <archivo>
//   reponer                       vuelve a poner un objeto perdido, con su firma original. Sin --ejecutar da la huella del plan; con
//                                 --plan <huella> --persona <quién> --causa <regla_mal_configurada|borrado_administrativo|falla_del_proveedor>
//                                 autoriza, y repetido diez minutos después escribe. No debe estar la clave privada de firma.
//                                 Siempre --falla y --servidor-anterior-detenido. Opcional: --copia <archivo> --clave-copia <archivo>
//
// Aislamiento. Con una base restaurada, todos los comandos que escriben exigen, y comprueban antes y después de cada tramo:
//   --falla <ISO>                 cuándo falló la base anterior: no puede haber latidos posteriores, y el último debe tener más de 6 minutos
//   --servidor-anterior-detenido  declara que se detuvo y que se revocó su credencial de escritura (la herramienta no puede verlo)
//   y que no haya NINGÚN otro cliente conectado a esta base: ni el servidor nuevo, ni procesos programados, ni consolas.
// Para resolver una intención después de un simple reinicio de PostgreSQL: --sin-restauracion, que declara que no se restauró nada.
//
// Muestra identificadores internos, nunca nombres, correos, textos ni credenciales.
import { randomUUID } from "crypto"
import { readFileSync, writeFileSync } from "fs"
import { PrismaClient } from "@prisma/client"
import { APP_OPERADOR, AislamientoError, conCandadoDeOperador, exigirAislamiento } from "@/lib/registro-decisiones/aislamiento"
import { CAUSAS, type Causa } from "@/lib/registro-decisiones/actas"
import { cifrarCopia, descifrarCopia, registrarCopia, reunirCopia } from "@/lib/registro-decisiones/copia"
import { faltasDeDurabilidad } from "@/lib/registro-decisiones/durabilidad"
import { completarInicio } from "@/lib/registro-decisiones/inicio"
import { levantarBloqueo } from "@/lib/registro-decisiones/integridad"
import { decidirApertura } from "@/lib/registro-decisiones/apertura"
import { configuracionRegistro } from "@/lib/registro-decisiones/configuracion"
import { saludRegistro, UMBRAL_ALERTA_MS } from "@/lib/registro-decisiones/estado"
import { ultimoLatido } from "@/lib/registro-decisiones/latidos"
import { anularIntencion, confirmarIntencion, controlRegistro, FirmaNoDisponibleError, sincronizarRegistro, type ContextoRegistro } from "@/lib/registro-decisiones/registro"
import { planear, reponer } from "@/lib/registro-decisiones/reposicion"
import {
  cerrarAccesos, completarBajaConfirmada, evaluarApertura, importarRegistro, reaplicarDecisiones, revisarVinculacionSinTitular, terminarRestauracion,
  vinculacionesSinTitular, type Aplicador,
} from "@/lib/registro-decisiones/restauracion"

const LECTURA = ["estado", "verificar", "pendientes", "vigia", "preflight"]
const ESCRITURA = ["iniciar", "recuperar", "anular", "confirmar", "revisar", "terminar", "levantar-bloqueo", "reintentar-bajas", "copiar", "reponer"]
const CON_PERSONA = ["anular", "confirmar", "revisar", "levantar-bloqueo"]

/** C7 no tiene todavía un ejecutor de fases en la aplicación. Si aparece una fase, la recuperación se detiene ahí. */
const sinEjecutor: Aplicador = async () => { throw new Error("SIN_EJECUTOR_DE_FASES") }
const APLICADORES = { fase_a: sinEjecutor, fase_b: sinEjecutor, fase_c: sinEjecutor }

interface Salida { codigo: number; datos: object }

/** Conexión propia, identificada: así se puede saber si hay alguien más. */
export function clienteOperador(url = process.env.DATABASE_URL ?? ""): PrismaClient {
  const u = new URL(url)
  u.searchParams.set("application_name", `${APP_OPERADOR}-${randomUUID().slice(0, 8)}`)
  return new PrismaClient({ datasourceUrl: u.toString(), log: [] })
}

export async function correr(argv: string[], db: PrismaClient): Promise<Salida> {
  const [comando, id] = [argv[0], argv[1]?.startsWith("--") ? undefined : argv[1]]
  const opcion = (n: string) => { const i = argv.indexOf(`--${n}`); return i > 0 && !argv[i + 1]?.startsWith("--") ? argv[i + 1]?.trim() : undefined }
  const ejecutar = argv.includes("--ejecutar")
  const mal = (error: string): Salida => ({ codigo: 2, datos: { error } })
  if (![...LECTURA, ...ESCRITURA].includes(comando)) return mal("COMANDO_DESCONOCIDO")

  if (comando === "preflight") {
    const faltas = await faltasDeDurabilidad(db)
    return { codigo: faltas.length === 0 ? 0 : 1, datos: { apta: faltas.length === 0, faltas, registroIniciado: (await controlRegistro(db)).iniciadoEn !== null } }
  }
  const config = configuracionRegistro()
  if (comando === "estado" && !config.exigido) return { codigo: 0, datos: { registro: "APAGADO", apertura: await resumen(db) } }
  if (!config.exigido) return mal("REGISTRO_APAGADO")
  if (!config.contexto) return mal(config.problema)
  const reg: ContextoRegistro = config.contexto

  if (comando === "vigia") {
    try {
      const l = await ultimoLatido(reg, new Date())
      if (!l.ok) return { codigo: 1, datos: { alerta: l.problema } }
      const haceMs = l.latido ? Date.now() - Date.parse(l.latido.emitidoEn) : null
      return haceMs === null || haceMs > UMBRAL_ALERTA_MS ? { codigo: 1, datos: { alerta: "LATIDO_ATRASADO", haceMs } } : { codigo: 0, datos: { haceMs } }
    } catch {
      return { codigo: 1, datos: { alerta: "REGISTRO_INACCESIBLE" } }
    }
  }
  if (comando === "estado") return { codigo: 0, datos: { registro: "EXIGIDO", apertura: await resumen(db), salud: await saludRegistro(db, reg) } }
  if (comando === "verificar") {
    const r = await evaluarApertura(db, reg, { completa: true })
    return { codigo: r.abrir ? 0 : 1, datos: r.abrir ? { integro: true } : { integro: false, motivos: r.motivos } }
  }
  if (comando === "pendientes") return { codigo: 0, datos: await pendientes(db) }

  // ------- escriben
  const persona = opcion("persona")
  if (comando === "copiar") return copiar(db, reg, { motivo: opcion("motivo"), destino: opcion("destino"), publica: opcion("clave-publica"), ejecutar })
  if (comando === "reponer") return reponerObjetos(db, reg, { opcion, ejecutar, persona, declarado: argv.includes("--servidor-anterior-detenido") })
  if (CON_PERSONA.includes(comando) && (!persona || (comando !== "levantar-bloqueo" && !id))) return mal("FALTA_IDENTIFICADOR_O_PERSONA")
  const estado = (await controlRegistro(db)).estado
  if (["revisar", "terminar"].includes(comando) && estado !== "RESTAURACION") return mal("LA_BASE_NO_ESTA_EN_RECUPERACION")
  // Una base restaurada que todavía no entró en recuperación se ve igual que una reiniciada: quien opera debe decir cuál es.
  const restaurada = estado === "RESTAURACION" || comando === "recuperar"
  if (!restaurada && ["anular", "confirmar"].includes(comando) && !argv.includes("--sin-restauracion")) return mal("DECLARAR_SIN_RESTAURACION_O_RECUPERAR")
  const falla = opcion("falla")
  if (restaurada && (!falla || Number.isNaN(Date.parse(falla)))) return mal("FALTA_MOMENTO_DE_LA_FALLA")
  const aislar = async () => { if (restaurada) await exigirAislamiento(db, reg, { falla: new Date(falla!), declarado: argv.includes("--servidor-anterior-detenido") }) }

  if (!ejecutar) {
    const aislamiento = await aislar().then(() => [] as string[], (e: unknown) => { if (e instanceof AislamientoError) return e.faltas; throw e })
    return { codigo: 0, datos: { simulacro: true, comando, id, faltaParaEjecutar: aislamiento, apertura: await resumen(db), pendientes: await pendientes(db) } }
  }
  return conCandadoDeOperador(db, async () => {
    await aislar()
    const r = await escribir(comando, db, reg, { id, persona, falla, aislar })
    // Si alguien se conectó durante el tramo, se avisa: lo hecho es repetible, pero no se sigue hasta que no haya nadie.
    await aislar()
    return r
  })
}

async function copiar(db: PrismaClient, reg: ContextoRegistro, p: { motivo?: string; destino?: string; publica?: string; ejecutar: boolean }): Promise<Salida> {
  if ((p.motivo !== "diaria" && p.motivo !== "migracion") || !p.destino || !p.publica) return { codigo: 2, datos: { error: "FALTA_MOTIVO_DESTINO_O_CLAVE" } }
  const c = await reunirCopia(db, reg)
  const datos = { motivo: p.motivo, objetos: c.objetos.length, ultimaSecuencia: c.ultimaSecuencia, integro: c.integro }
  if (!p.ejecutar) return { codigo: 0, datos: { simulacro: true, ...datos } }
  const archivo = cifrarCopia(c, readFileSync(p.publica, "utf8").trim())
  writeFileSync(p.destino, archivo, { flag: "wx", flush: true }) // nunca pisa una copia anterior
  if (readFileSync(p.destino, "utf8") !== archivo) throw new Error("REGISTRO_COPIA_MAL_ESCRITA")
  await registrarCopia(db, c, p.motivo, archivo)
  // La copia se hizo igual, pero que el registro no cerrara es para mirar ahora.
  return { codigo: c.integro ? 0 : 1, datos: { copiado: true, ...datos } }
}

async function reponerObjetos(db: PrismaClient, reg: ContextoRegistro, p: { opcion: (n: string) => string | undefined; ejecutar: boolean; persona?: string; declarado: boolean }): Promise<Salida> {
  const mal = (error: string): Salida => ({ codigo: 2, datos: { error } })
  const falla = new Date(p.opcion("falla") ?? "")
  if (Number.isNaN(falla.getTime())) return mal("FALTA_MOMENTO_DE_LA_FALLA")
  const [archivo, privada] = [p.opcion("copia"), p.opcion("clave-copia")]
  if ((archivo === undefined) !== (privada === undefined)) return mal("FALTA_COPIA_O_SU_CLAVE")
  const copia = archivo ? descifrarCopia(readFileSync(archivo, "utf8"), readFileSync(privada!, "utf8").trim()) : undefined
  if (copia && copia.entorno !== reg.entorno) return mal("COPIA_DE_OTRO_ENTORNO")
  const aislar = (previsto: ContextoRegistro) => exigirAislamiento(db, previsto, { falla, declarado: p.declarado })

  if (!p.ejecutar) {
    const s = await planear(db, reg, { falla, copia: copia?.objetos })
    const faltas: string[] = await aislar(s.previsto).then(() => [], (e: unknown) => { if (e instanceof AislamientoError) return e.faltas; throw e })
    if (reg.firmantes.length > 0) faltas.push("CLAVE_PRIVADA_PRESENTE")
    return {
      codigo: s.plan === null ? 1 : 0,
      datos: { simulacro: true, comando: "reponer", plan: s.plan, objetos: s.objetos, problemas: s.problemas, soloEnCopia: s.soloEnCopia, autorizada: s.autorizada, faltaParaEjecutar: faltas },
    }
  }
  const [plan, causa] = [p.opcion("plan"), p.opcion("causa")]
  if (!plan || !p.persona || !CAUSAS.includes(causa as Causa)) return mal("FALTA_PLAN_PERSONA_O_CAUSA")
  return conCandadoDeOperador(db, async () => {
    const r = await reponer(db, reg, { plan, persona: p.persona!, causa: causa as Causa, falla, copia: copia?.objetos, aislar })
    const bien = ["ESPERAR", "REPUESTO", "NADA_QUE_REPONER"].includes(r.estado)
    const siguiente = r.estado === "REPUESTO" ? { siguiente: "levantar-bloqueo, o recuperar si la base es un respaldo" } : r.estado === "ESPERAR" ? { siguiente: "repetir el mismo comando desde esa hora" } : {}
    return { codigo: bien ? 0 : 1, datos: { ...r, ...siguiente } }
  })
}

async function escribir(comando: string, db: PrismaClient, reg: ContextoRegistro, p: { id?: string; persona?: string; falla?: string; aislar: () => Promise<void> }): Promise<Salida> {
  switch (comando) {
    case "iniciar":
      return { codigo: 0, datos: { iniciado: true, ...(await completarInicio(db, reg)), apertura: await resumen(db) } }
    case "recuperar": {
      const importacion = await importarRegistro(db, reg)
      await p.aislar() // ya en RESTAURACION: un servidor que arranque ahora no abre
      const aplicadas = await reaplicarDecisiones(db, APLICADORES)
      await cerrarAccesos(db)
      // Con un bloqueo heredado del respaldo no se exporta nada hasta que alguien lo levante, ya con lo importado a la vista.
      const bloqueada = (await controlRegistro(db)).alteracionEn !== null
      if (!bloqueada) await sincronizarRegistro(db, reg)
      return { codigo: 0, datos: { importacion, aplicadas, pendientes: await pendientes(db), ...(bloqueada ? { siguiente: "levantar-bloqueo" } : {}) } }
    }
    case "anular": {
      const hecho = await anularIntencion(db, p.id!, p.persona!)
      if (hecho) await sincronizarRegistro(db, reg)
      return { codigo: hecho ? 0 : 1, datos: { anulada: hecho } }
    }
    case "confirmar": {
      const i = await db.intencionDecision.findUnique({ where: { id: p.id! }, select: { tipo: true } })
      if (i?.tipo !== "cuenta_eliminada") return { codigo: 2, datos: { error: "SOLO_SE_CONFIRMAN_BAJAS" } }
      // Repetible: si la baja falló después de confirmarla, se vuelve a intentar con la misma confirmación.
      await confirmarIntencion(db, p.id!, p.persona!)
      await completarBajaConfirmada(db, p.id!)
      await sincronizarRegistro(db, reg)
      return { codigo: 0, datos: { ejecutada: true } }
    }
    case "revisar": {
      const hecho = await revisarVinculacionSinTitular(db, p.id!, p.persona!)
      return { codigo: hecho ? 0 : 1, datos: { revisada: hecho } }
    }
    case "terminar":
      await sincronizarRegistro(db, reg)
      await p.aislar()
      await terminarRestauracion(db, reg, { momento: new Date(p.falla!), silencioMaximoMs: UMBRAL_ALERTA_MS })
      await sincronizarRegistro(db, reg)
      return { codigo: 0, datos: { recuperada: true, apertura: await resumen(db), siguiente: "arrancar el servidor" } }
    case "levantar-bloqueo": {
      const i = await levantarBloqueo(db, reg, p.persona!)
      if (i.estado !== "integro" && i.estado !== "en_recuperacion") return { codigo: 1, datos: { levantado: false, estado: i.estado, motivos: i.motivos } }
      // Después de reponer no está la clave privada: lo asentado ya quedó en la base y lo exporta el servidor al arrancar.
      const exportado = await sincronizarRegistro(db, reg).then(() => true, (e: unknown) => { if (e instanceof FirmaNoDisponibleError) return false; throw e })
      return { codigo: 0, datos: { levantado: true, exportado, apertura: await resumen(db) } }
    }
    default: {
      const { count } = await db.solicitudBajaCuenta.updateMany({
        where: { estado: "EN_REVISION", intencion: { exportadaEn: null, cerradaEn: null } }, data: { estado: "PENDIENTE", intentos: 0, proximoIntentoEn: new Date() },
      })
      return { codigo: 0, datos: { reencoladas: count } }
    }
  }
}

async function resumen(db: PrismaClient) {
  const d = await decidirApertura(db)
  return d.abrir ? { abre: true } : { abre: false, motivos: d.motivos }
}

async function pendientes(db: PrismaClient) {
  const inciertas = await db.intencionDecision.findMany({ where: { cerradaEn: null }, orderBy: { creadaEn: "asc" }, select: { id: true, tipo: true, sujetoId: true, creadaEn: true, exportadaEn: true, resueltaPor: true } })
  return {
    base: (await controlRegistro(db)).estado,
    intenciones: await Promise.all(inciertas.map(async ({ exportadaEn, resueltaPor, ...i }) => ({
      ...i, exportada: exportadaEn !== null, confirmada: resueltaPor !== null,
      ...(i.tipo === "cuenta_eliminada" ? { cuentaExiste: (await db.cliente.count({ where: { id: i.sujetoId } })) > 0 } : {}),
    }))),
    vinculacionesSinTitular: await vinculacionesSinTitular(db),
  }
}

if (import.meta.main) {
  const db = clienteOperador()
  correr(process.argv.slice(2), db)
    .then(({ codigo, datos }) => {
      console.log(JSON.stringify(datos, null, 2))
      process.exitCode = codigo
    })
    .catch((error: unknown) => {
      // Sin mensaje de la base ni datos de conexión: sólo el código propio, si lo hay.
      if (error instanceof AislamientoError) {
        console.error(JSON.stringify({ error: "SIN_AISLAMIENTO", faltas: error.faltas, otrasConexiones: error.otras }))
        process.exitCode = 3
        return
      }
      const texto = String((error as { message?: unknown })?.message ?? "")
      console.error(JSON.stringify({ error: error instanceof Error ? error.name : typeof error, codigo: texto.match(/\b(?:DELIGO|REGISTRO|RECUPERACION|REAPLICACION|SIN|BAJA|PEDIDO)_[A-Z_]+(?:: [A-Z_, ]+)?/g)?.at(-1) }))
      process.exitCode = 1
    })
    .finally(() => db.$disconnect())
}
