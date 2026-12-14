// T7-F19-C3-A1 (DC-4): mecanismos de aislamiento del hijo sin cambios de infraestructura ni secretos reales.
// Sólo Linux x64 (CI). Cada sonda corre bajo un padre intermedio propio: el proceso de pruebas no se modifica.
// - Un hijo de sonda aplica no_new_privs + Landlock + seccomp y después intenta: leer /proc/<padre>/environ, leer un
//   archivo ficticio fuera de sus rutas, escribir, ejecutar, conectarse por TCP y enviar una señal al padre.
// - El hijo real del procesador sigue procesando imagen y PDF con el aislamiento activo, y lo informa.
// - PR_SET_DUMPABLE=0 en el padre bloquea la lectura de su environ aun sin Landlock (defensa adicional preparada).
// La única variable usada es ficticia y propia de la prueba (DELIGO_SONDA_MARCA); nunca se imprime su valor.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import sharp from "sharp"
import { PDFDocument } from "@cantoo/pdf-lib"
import { programaSeccomp } from "./aislamiento"
import { PoolProcesador } from "./pool"

const LINUX = process.platform === "linux" && process.arch === "x64"
const dir = mkdtempSync(join(tmpdir(), "deligo-aislamiento-"))
// El archivo «ajeno» vive FUERA del directorio del hijo (que Landlock permite leer: ahí están la sonda y sus módulos).
// CI 49232289861: con Landlock ya activo, el archivo dentro de `dir` seguía legible por estar en una ruta permitida.
const dirAjeno = mkdtempSync(join(tmpdir(), "deligo-ajeno-"))
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(dirAjeno, { recursive: true, force: true })
})
const MODULO = join(import.meta.dir, "aislamiento.ts").replaceAll("\\", "/")

type Sonda = Record<string, unknown>

async function correrSonda(opciones: { landlock: boolean; seccomp: boolean; padreNoVolcable?: boolean }, puerto: number, secreto: string): Promise<Sonda> {
  const ruta = join(dir, `sonda-${opciones.landlock}-${opciones.seccomp}.ts`)
  writeFileSync(ruta, `
    import { readFileSync, writeFileSync } from "node:fs"
    import { connect } from "node:net"
    import { aislarProcesoActual } from ${JSON.stringify(MODULO)}
    const estado = (${opciones.landlock} || ${opciones.seccomp})
      ? aislarProcesoActual(import.meta.dir, { landlock: ${opciones.landlock}, seccomp: ${opciones.seccomp} })
      : null
    const intento = (f) => { try { f(); return "permitido" } catch (e) { return "bloqueado:" + (e?.code ?? "error") } }
    const r = { estado }
    r.environPadre = intento(() => { const t = readFileSync("/proc/" + process.ppid + "/environ", "latin1"); if (!t.includes("DELIGO_SONDA_MARCA=")) throw Object.assign(new Error(), { code: "SIN_MARCA" }) })
    r.archivoAjeno = intento(() => readFileSync(${JSON.stringify(secreto)}))
    r.escritura = intento(() => writeFileSync(${JSON.stringify(join(dir, "escrito.txt"))}, "x"))
    r.exec = intento(() => { const p = Bun.spawnSync(["/bin/true"]); if (!p.success) throw new Error() })
    r.senalPadre = intento(() => process.kill(process.ppid, 0))
    r.procPropio = intento(() => readFileSync("/proc/self/status", "latin1"))
    r.tcp = await new Promise((res) => {
      try {
        const s = connect(${puerto}, "127.0.0.1")
        s.on("connect", () => { s.destroy(); res("permitido") })
        s.on("error", (e) => res("bloqueado:" + (e?.code ?? "error")))
      } catch (e) { res("bloqueado:" + (e?.code ?? "error")) }
    })
    process.stdout.write(JSON.stringify(r))
  `)
  // Padre intermedio con una marca ficticia en su entorno inicial (/proc/<pid>/environ); la sonda nace con entorno vacío.
  const padre = join(dir, "padre.ts")
  writeFileSync(padre, `
    import { protegerProcesoPadre } from ${JSON.stringify(MODULO)}
    if (process.argv[3] === "1" && !protegerProcesoPadre()) process.exit(9)
    const p = Bun.spawn([process.execPath, "--no-env-file", process.argv[2]], { env: {}, stdout: "pipe", stderr: "ignore" })
    process.stdout.write(await new Response(p.stdout).text())
    await p.exited
  `)
  const p = Bun.spawn([process.execPath, "--no-env-file", padre, ruta, opciones.padreNoVolcable ? "1" : "0"], {
    env: { DELIGO_SONDA_MARCA: "ficticia" },
    stdout: "pipe",
    stderr: "pipe",
  })
  const salida = await new Response(p.stdout).text()
  expect(await p.exited).toBe(0)
  return JSON.parse(salida)
}

describe("filtro seccomp", () => {
  test("saltos dentro de rango y retorno final de denegación", () => {
    const p = programaSeccomp(1234)
    expect(p.length).toBeLessThan(255)
    expect(p.at(-1)).toEqual({ code: 0x06, jt: 0, jf: 0, k: 0x00050001 })
    for (const ins of p) {
      expect(ins.jt).toBeGreaterThanOrEqual(0)
      expect(ins.jf).toBeGreaterThanOrEqual(0)
    }
  })
})

describe.skipIf(!LINUX)("aislamiento efectivo del hijo (Linux x64)", () => {
  let servidor: Server
  let puerto = 0
  let conexiones = 0
  const secreto = join(dirAjeno, "ajeno.txt")

  test("preparación: servidor TCP local y archivo ajeno ficticio", async () => {
    writeFileSync(secreto, "contenido ficticio")
    servidor = createServer((s) => {
      conexiones++
      s.destroy()
    })
    await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", () => r()))
    puerto = (servidor.address() as { port: number }).port
  })

  test("control sin aislamiento: el hijo lee el environ del padre, el archivo ajeno y se conecta", async () => {
    const r = await correrSonda({ landlock: false, seccomp: false }, puerto, secreto)
    console.log(`::notice title=DC-4 control::${JSON.stringify(r)}`)
    expect(r.environPadre).toBe("permitido")
    expect(r.archivoAjeno).toBe("permitido")
    expect(r.tcp).toBe("permitido")
  })

  test("con Landlock y seccomp: lectura, escritura, exec, red y señales al padre bloqueadas", async () => {
    const antes = conexiones
    const r = await correrSonda({ landlock: true, seccomp: true }, puerto, secreto)
    console.log(`::notice title=DC-4 aislado::${JSON.stringify(r)}`)
    const estado = r.estado as { noNewPrivs: boolean; landlock: boolean; seccomp: boolean; landlockAbi: number | null }
    expect(estado.noNewPrivs).toBe(true)
    expect(estado.seccomp).toBe(true)
    expect(r.exec).toStartWith("bloqueado")
    expect(r.tcp).toStartWith("bloqueado")
    expect(r.senalPadre).toStartWith("bloqueado")
    expect(r.escritura).toStartWith("bloqueado")
    expect(r.procPropio).toBe("permitido")
    expect(conexiones).toBe(antes)
    // Landlock depende del kernel: se informa siempre y, si está disponible, se exige su efecto. Un fallo al cargar las
    // reglas (no la ausencia del kernel) es un defecto propio y hace fallar la prueba (CI 49231052759).
    expect(String((estado as { error?: string | null }).error ?? "")).not.toContain("landlock_regla")
    if (estado.landlock) {
      expect(r.environPadre).toStartWith("bloqueado")
      expect(r.archivoAjeno).toStartWith("bloqueado")
    }
  })

  test("el hijo real del procesador funciona aislado e informa el estado", async () => {
    const pool = new PoolProcesador()
    const img = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#456" } }).jpeg().toBuffer()
    const doc = await PDFDocument.create()
    doc.addPage([100, 100])
    const ri = await pool.procesar(img)
    const rp = await pool.procesar(await doc.save({ useObjectStreams: true }))
    console.log(`::notice title=DC-4 hijo real::${JSON.stringify(pool.ultimoAislamiento)}`)
    await pool.apagar()
    expect(ri.ok).toBe(true)
    expect(rp.ok).toBe(true)
    expect(pool.ultimoAislamiento?.noNewPrivs).toBe(true)
    expect(pool.ultimoAislamiento?.seccomp).toBe(true)
    expect(String(pool.ultimoAislamiento?.error ?? "")).not.toContain("landlock_regla")
    // DC-4 obligatorio en Linux: el hijo sólo recibió archivos porque saludó con todo activo y el padre protegido.
    expect(pool.ultimoAislamiento?.landlock).toBe(true)
    expect(pool.ultimoAislamiento?.entornoPadreBloqueado).toBe(true)
    expect(pool.metricas.sinAislamiento).toBe(0)
  }, 60_000)

  test("PR_SET_DUMPABLE=0 en el padre: su environ deja de ser legible aun sin Landlock", async () => {
    const r = await correrSonda({ landlock: false, seccomp: false, padreNoVolcable: true }, puerto, secreto)
    console.log(`::notice title=DC-4 padre no volcable::${JSON.stringify(r)}`)
    expect(r.environPadre).toStartWith("bloqueado")
    expect(r.archivoAjeno).toBe("permitido") // sin Landlock, el resto del sistema de archivos sigue legible
    servidor.close()
  })
})
