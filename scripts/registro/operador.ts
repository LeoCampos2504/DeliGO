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
//   vigia                         SIN base: mira sólo el almacenamiento y avisa si no hay latido en 15 minutos (código 1)
// Escriben, y sólo con --ejecutar (sin él, dicen qué harían):
//   iniciar                       inicia el registro y exige anunciar bajas, vinculaciones y retenciones
//   recuperar                     importa y vuelve a aplicar las decisiones posteriores al respaldo, y cierra todos los accesos
//   anular <intención>            «no se ejecutó»            --persona <quién decide>
//   confirmar <intención>         «se ejecuta ahora» (bajas) --persona <quién decide>
//   revisar <decisión>            vinculación sin titular    --persona <quién decide>
//   terminar --falla <ISO>        comprueba todo y habilita la apertura; el servidor la nota solo
//   reintentar-bajas              devuelve a la cola las bajas en revisión que nunca se exportaron
//
// Muestra identificadores internos, nunca nombres, correos, textos ni credenciales.
import { db } from "@/lib/db"
import { decidirApertura } from "@/lib/registro-decisiones/apertura"
import { configuracionRegistro } from "@/lib/registro-decisiones/configuracion"
import { saludRegistro, UMBRAL_ALERTA_MS } from "@/lib/registro-decisiones/estado"
import { ultimoLatido } from "@/lib/registro-decisiones/latidos"
import { anularIntencion, confirmarIntencion, controlRegistro, iniciarRegistro, sincronizarRegistro, type ContextoRegistro } from "@/lib/registro-decisiones/registro"
import {
  cerrarAccesos, completarBajaConfirmada, evaluarApertura, importarRegistro, reaplicarDecisiones, revisarVinculacionSinTitular, terminarRestauracion,
  vinculacionesSinTitular, type Aplicador,
} from "@/lib/registro-decisiones/restauracion"

const LECTURA = ["estado", "verificar", "pendientes", "vigia"]
const ESCRITURA = ["iniciar", "recuperar", "anular", "confirmar", "revisar", "terminar", "reintentar-bajas"]

/** C7 no tiene todavía un ejecutor de fases en la aplicación. Si aparece una fase, la recuperación se detiene ahí. */
const sinEjecutor: Aplicador = async () => { throw new Error("SIN_EJECUTOR_DE_FASES") }
const APLICADORES = { fase_a: sinEjecutor, fase_b: sinEjecutor, fase_c: sinEjecutor }

interface Salida { codigo: number; datos: object }

export async function correr(argv: string[]): Promise<Salida> {
  const [comando, id] = [argv[0], argv[1]?.startsWith("--") ? undefined : argv[1]]
  const opcion = (n: string) => { const i = argv.indexOf(`--${n}`); return i > 0 && !argv[i + 1]?.startsWith("--") ? argv[i + 1]?.trim() : undefined }
  const ejecutar = argv.includes("--ejecutar")
  const mal = (error: string): Salida => ({ codigo: 2, datos: { error } })
  if (![...LECTURA, ...ESCRITURA].includes(comando)) return mal("COMANDO_DESCONOCIDO")

  const config = configuracionRegistro()
  if (comando === "estado" && !config.exigido) return { codigo: 0, datos: { registro: "APAGADO", apertura: await resumen() } }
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
  if (comando === "estado") return { codigo: 0, datos: { registro: "EXIGIDO", apertura: await resumen(), salud: await saludRegistro(db, reg) } }
  if (comando === "verificar") {
    const r = await evaluarApertura(db, reg, { completa: true })
    return { codigo: r.abrir ? 0 : 1, datos: r.abrir ? { integro: true } : { integro: false, motivos: r.motivos } }
  }
  if (comando === "pendientes") return { codigo: 0, datos: await pendientes() }

  // ------- escriben
  const persona = opcion("persona")
  if (["anular", "confirmar", "revisar"].includes(comando) && (!id || !persona)) return mal("FALTA_IDENTIFICADOR_O_PERSONA")
  const falla = opcion("falla")
  if (comando === "terminar" && (!falla || Number.isNaN(Date.parse(falla)))) return mal("FALTA_MOMENTO_DE_LA_FALLA")
  if (!ejecutar) return { codigo: 0, datos: { simulacro: true, comando, id, apertura: await resumen(), pendientes: await pendientes() } }

  switch (comando) {
    case "iniciar":
      await iniciarRegistro(db, reg)
      await sincronizarRegistro(db, reg)
      await db.registroControl.update({ where: { id: 1 }, data: { exigirIntencion: true } })
      await sincronizarRegistro(db, reg)
      return { codigo: 0, datos: { iniciado: true } }
    case "recuperar": {
      const importacion = await importarRegistro(db, reg)
      const aplicadas = await reaplicarDecisiones(db, APLICADORES)
      await cerrarAccesos(db)
      await sincronizarRegistro(db, reg)
      return { codigo: 0, datos: { importacion, aplicadas, pendientes: await pendientes() } }
    }
    case "anular": {
      const hecho = await anularIntencion(db, id!, persona!)
      if (hecho) await sincronizarRegistro(db, reg)
      return { codigo: hecho ? 0 : 1, datos: { anulada: hecho } }
    }
    case "confirmar": {
      const i = await db.intencionDecision.findUnique({ where: { id: id! }, select: { tipo: true } })
      if (i?.tipo !== "cuenta_eliminada") return mal("SOLO_SE_CONFIRMAN_BAJAS")
      // Repetible: si la baja falló después de confirmarla, se vuelve a intentar con la misma confirmación.
      await confirmarIntencion(db, id!, persona!)
      await completarBajaConfirmada(db, id!)
      await sincronizarRegistro(db, reg)
      return { codigo: 0, datos: { ejecutada: true } }
    }
    case "revisar": {
      const hecho = await revisarVinculacionSinTitular(db, id!, persona!)
      return { codigo: hecho ? 0 : 1, datos: { revisada: hecho } }
    }
    case "terminar":
      await sincronizarRegistro(db, reg)
      await terminarRestauracion(db, reg, { momento: new Date(falla!), silencioMaximoMs: UMBRAL_ALERTA_MS })
      await sincronizarRegistro(db, reg)
      return { codigo: 0, datos: { recuperada: true, apertura: await resumen() } }
    default: {
      const { count } = await db.solicitudBajaCuenta.updateMany({
        where: { estado: "EN_REVISION", intencion: { exportadaEn: null, cerradaEn: null } }, data: { estado: "PENDIENTE", intentos: 0, proximoIntentoEn: new Date() },
      })
      return { codigo: 0, datos: { reencoladas: count } }
    }
  }
}

async function resumen() {
  const d = await decidirApertura(db)
  return d.abrir ? { abre: true } : { abre: false, motivos: d.motivos }
}

async function pendientes() {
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
  correr(process.argv.slice(2))
    .then(({ codigo, datos }) => {
      console.log(JSON.stringify(datos, null, 2))
      process.exitCode = codigo
    })
    .catch((error: unknown) => {
      // Sin mensaje de la base ni datos de conexión: sólo el código propio, si lo hay.
      const texto = String((error as { message?: unknown })?.message ?? "")
      console.error(JSON.stringify({ error: error instanceof Error ? error.name : typeof error, codigo: texto.match(/\b(?:DELIGO|REGISTRO|RECUPERACION|REAPLICACION|SIN|BAJA|PEDIDO)_[A-Z_]+(?:: [A-Z_, ]+)?/g)?.at(-1) }))
      process.exitCode = 1
    })
    .finally(() => db.$disconnect())
}
