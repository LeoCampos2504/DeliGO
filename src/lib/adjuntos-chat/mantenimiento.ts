// T7-F19-C3-A1: mantenimiento de los adjuntos privados dentro del cron existente de /api/chat/cleanup (sin un servicio
// nuevo). Orden: retenciones vencidas → subidas abandonadas → plazos de los privados → heredados retenidos (descarte y
// migración) → mensajes de cuentas eliminadas → worker de borrado → reconciliación (semanal o forzada) → purgas →
// invariante. Cada paso está aislado: su fallo se registra sin datos y no frena a los demás. Sin almacén privado
// configurado corren sólo los pasos de base de datos (nunca hay respaldo público).
import { safeErrorForLog } from "@/lib/log-safe-error"
import { AlmacenAdjuntosNoDisponible, obtenerAlmacenAdjuntos, type AlmacenAdjuntos } from "./almacen"
import {
  aplicarPlazosPrivados,
  barrerAbandonados,
  marcarRetencionesVencidas,
  procesarBorradosPrivados,
  purgar,
  reconciliarAlmacen,
  verificarInvariantePlazos,
} from "./borrado"
import { descartarHeredadosSinRetencion, migrarHeredados } from "./heredados"
import { finalizarMensajesDeCuentasEliminadas } from "./limpieza"

type Paso<T> = T | { error: true }

async function paso<T>(nombre: string, fn: () => Promise<T>): Promise<Paso<T>> {
  try {
    return await fn()
  } catch (error) {
    console.error(`[Chat Cleanup] Paso privado «${nombre}» falló:`, safeErrorForLog(error))
    return { error: true }
  }
}

export async function ejecutarMantenimientoPrivado(reconciliarForzado = false, ahora = new Date()) {
  let almacen: AlmacenAdjuntos | null = null
  try {
    almacen = obtenerAlmacenAdjuntos()
  } catch (e) {
    if (!(e instanceof AlmacenAdjuntosNoDisponible)) throw e
  }
  const retencionesVencidas = await paso("retenciones", marcarRetencionesVencidas)
  const abandonados = await paso("abandonados", () => barrerAbandonados())
  const plazos = await paso("plazos", () => aplicarPlazosPrivados())
  const heredadosDescartados = await paso("heredados_descarte", () => descartarHeredadosSinRetencion())
  const heredados = almacen ? await paso("heredados", () => migrarHeredados(almacen)) : null
  const cuentasEliminadas = await paso("cuentas_eliminadas", finalizarMensajesDeCuentasEliminadas)
  const worker = almacen ? await paso("worker", () => procesarBorradosPrivados(almacen)) : null
  const reconciliacion =
    almacen && (reconciliarForzado || ahora.getUTCDay() === 0) ? await paso("reconciliacion", () => reconciliarAlmacen(almacen)) : null
  const purgas = await paso("purgas", () => purgar())
  const vinculadosFueraDePlazo = await paso("invariante", verificarInvariantePlazos)
  return {
    almacen: almacen ? "configurado" : "no_configurado",
    retencionesVencidas,
    abandonados,
    plazos,
    heredadosDescartados,
    heredados,
    cuentasEliminadas,
    worker,
    reconciliacion,
    purgas,
    vinculadosFueraDePlazo,
  }
}
