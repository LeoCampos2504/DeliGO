// T7-F19-C3-A1: proceso hijo de procesamiento (§3.5). Recibe bytes por stdin y devuelve bytes por stdout; no abre
// archivos ni usa red. Corre con Bun fuera de Next (importaciones relativas). NO es una frontera de seguridad: comparte
// usuario y contenedor con el servidor (§13.3, §13.10, DC-4); aísla fallos y recursos.
// Primero: el aislamiento (DC-4) se aplica antes de evaluar sharp y la biblioteca de PDF.
import { estadoAislamiento } from "./aislamiento-inicio"
import { configurarSharp } from "./imagen"
import { procesarEntrada } from "./procesar"
import { LectorTramas, tramaRespuesta } from "./protocolo"

configurarSharp()
const lector = new LectorTramas()
process.stdin.on("data", (trozo: Uint8Array) => lector.empujar(new Uint8Array(trozo)))
process.stdin.on("end", () => lector.cerrar())

async function escribir(b: Uint8Array): Promise<void> {
  await new Promise<void>((resolve, reject) => process.stdout.write(b, (e) => (e ? reject(e) : resolve())))
}

async function bucle(): Promise<void> {
  for (;;) {
    const largo = await lector.leerU32()
    if (largo === null) break
    const datos = await lector.leer(largo)
    if (!datos) break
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
