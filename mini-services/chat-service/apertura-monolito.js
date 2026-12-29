// T7-F19-C7: el chat sólo funciona mientras el servidor principal está abierto al público.
//
// Las conexiones nuevas ya dependen de él (validación de sesión), pero un socket conectado antes de una restauración seguiría
// vivo. Este control pregunta cada pocos segundos y corta todo si:
//   - el servidor principal responde que está cerrado (503 con el código SERVICIO_CERRADO), de inmediato; o
//   - no responde nada afirmativo durante SIN_RESPUESTA_MS (caído, inaccesible o con otro error).
// Un 404 es de una versión anterior, sin este control: cuenta como abierto. Una respuesta vieja nunca reabre: cada una vale
// por el momento en que se pidió.
const { readConfiguration } = require("./internal-session-check-client")

const RUTA_APERTURA = "/api/internal/apertura"
const CONSULTA_CADA_MS = 10_000
const SIN_RESPUESTA_MS = 120_000
const ESPERA_MS = 3_000

/** "abierto" | "cerrado" | "indeterminado" */
async function consultarApertura(fetchImpl = fetch) {
  const configuration = readConfiguration()
  if (configuration.status !== "ready") return "indeterminado"
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), ESPERA_MS)
  try {
    const r = await fetchImpl(configuration.url + RUTA_APERTURA, { signal: controller.signal, redirect: "manual" })
    if (r.status === 200 || r.status === 404) return "abierto"
    if (r.status !== 503) return "indeterminado"
    const cuerpo = await r.json().catch(() => null)
    return cuerpo && cuerpo.code === "SERVICIO_CERRADO" ? "cerrado" : "indeterminado"
  } catch {
    return "indeterminado"
  } finally {
    clearTimeout(timeout)
  }
}

function createOpeningGate({ consultar = consultarApertura, now = Date.now, alCerrar }) {
  let cerrado = false
  let ultimaAfirmacion = now()
  let enCurso = null

  async function comprobar() {
    const pedida = now()
    let r
    try {
      r = await consultar()
    } catch {
      r = "indeterminado"
    }
    if (r === "abierto") {
      ultimaAfirmacion = pedida
      if (cerrado) console.log("[Chat] apertura estado=abierto")
      cerrado = false
      return
    }
    if (r === "cerrado" || now() - ultimaAfirmacion >= SIN_RESPUESTA_MS) {
      if (!cerrado) console.warn("[Chat] apertura estado=cerrado motivo=" + (r === "cerrado" ? "servicio_cerrado" : "sin_respuesta"))
      cerrado = true
      alCerrar()
    }
  }

  return {
    estaCerrado: () => cerrado,
    /** Una consulta por vez. */
    comprobar() {
      enCurso ||= comprobar().finally(() => { enCurso = null })
      return enCurso
    },
  }
}

module.exports = { CONSULTA_CADA_MS, SIN_RESPUESTA_MS, RUTA_APERTURA, consultarApertura, createOpeningGate }
