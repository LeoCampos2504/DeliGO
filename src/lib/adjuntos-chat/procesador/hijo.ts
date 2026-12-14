// T7-F19-C3-A1: proceso hijo de procesamiento (§3.5). Recibe bytes por stdin y devuelve bytes por stdout; no abre
// archivos ni usa red. Corre con Bun fuera de Next (importaciones relativas). NO es una frontera de seguridad: comparte
// usuario y contenedor con el servidor (§13.3, §13.10, DC-4); aísla fallos y recursos.
// Primero: el aislamiento (DC-4) se aplica antes de evaluar sharp y la biblioteca de PDF.
import { estadoAislamiento } from "./aislamiento-inicio"
import { configurarSharp } from "./imagen"
import { procesarEntrada } from "./procesar"
import { LectorTramas, tramaRespuesta } from "./protocolo"
import { faltantesAislamiento } from "./requisitos"

// En Linux siempre se exige; fuera de Linux, sólo si el padre lo pide (producción). El hijo recibe un entorno vacío.
const exigir = process.platform === "linux" || process.argv.includes("--exigir-aislamiento")
// El padre comprueba su propia protección; aquí se exige todo lo que el hijo puede comprobar.
const apto = faltantesAislamiento({ obligatorio: exigir, padreProtegido: true, hijo: estadoAislamiento }).length === 0
configurarSharp()
const lector = new LectorTramas()
process.stdin.on("data", (trozo: Uint8Array) => lector.empujar(new Uint8Array(trozo)))
process.stdin.on("end", () => lector.cerrar())

async function escribir(b: Uint8Array): Promise<void> {
  await new Promise<void>((resolve, reject) => process.stdout.write(b, (e) => (e ? reject(e) : resolve())))
}

async function bucle(): Promise<void> {
  // Saludo antes de recibir ningún archivo: el padre valida el aislamiento y recién entonces envía bytes. Este informe
  // es confiable porque se emite antes de procesar contenido no confiable.
  await escribir(tramaRespuesta({ hola: true, aislamiento: estadoAislamiento }, new Uint8Array(0)))
  for (;;) {
    const largo = await lector.leerU32()
    if (largo === null) break
    const datos = await lector.leer(largo)
    if (!datos) break
    if (!apto) {
      // Defensa propia: sin el aislamiento exigido no se procesa nada (el padre ya no debería haber enviado bytes).
      await escribir(tramaRespuesta({ ok: false, motivo: "procesamiento_fallido", detalle: "aislamiento" }, new Uint8Array(0)))
      continue
    }
    const r = await procesarEntrada(datos)
    if (r.ok) {
      const { bytes, ...meta } = r.resultado
      await escribir(tramaRespuesta({ ok: true, ...meta, aislamiento: estadoAislamiento }, bytes))
    } else {
      await escribir(tramaRespuesta({ ok: false, motivo: r.motivo, detalle: r.detalle, aislamiento: estadoAislamiento }, new Uint8Array(0)))
    }
  }
  process.exit(0)
}

void bucle()
