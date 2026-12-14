/// <reference types="bun-types" />
// ============================================
// T7-F19-C3-A1 — Plataforma del procesamiento privado (sharp, Bun y proceso hijo)
// ============================================
// Comprueba en el entorno donde corre (Windows local o Linux x64 en el CI) lo que la viabilidad de A1 (§13 del diseño)
// sólo pudo medir en Windows:
// - sharp 0.35.6 carga bajo el Bun del entorno;
// - la lista positiva de cargadores deja decodificar sólo JPEG, PNG y WebP;
// - el hijo lanzado con un entorno explícito no hereda variables del padre;
// - el tiempo máximo termina un hijo colgado.
// En Linux agrega:
// - el ejecutable de Bun es PIE;
// - el padre puede leer `VmRSS` del hijo (vigilancia de memoria).
// Informa, sin afirmarlo, si el hijo puede leer el entorno del padre: es evidencia para DC-4 en el runner del CI,
// no en Railway. Nunca imprime valores de variables. Corre en su propio proceso: `sharp.block` es global.

import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import sharp from "sharp"

const LINUX = process.platform === "linux"
const enLinux = LINUX ? test : test.skip

/** Lista positiva de §3.3: se bloquean todos los cargadores y se habilitan sólo los tres admitidos. */
function aplicarListaPositiva() {
  sharp.block({ operation: ["VipsForeignLoad"] })
  sharp.unblock({ operation: ["VipsForeignLoadJpeg", "VipsForeignLoadPng", "VipsForeignLoadWebp"] })
}

const lienzo = () => sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 120, b: 200 } } })

async function carga(buf: Buffer): Promise<string> {
  try {
    const m = await sharp(buf).metadata()
    return `ok:${m.format}`
  } catch (e) {
    return `rechazo:${String((e as Error)?.message ?? e)}`
  }
}

describe("A1 — sharp bajo Bun", () => {
  test("sharp 0.35.6 con libvips 8.18 o posterior (sin los avisos de 0.34.x)", () => {
    const version = (require("sharp/package.json") as { version: string }).version
    expect(version).toBe("0.35.6")
    const [mayor, menor] = sharp.versions.vips.split(".").map(Number)
    expect(mayor > 8 || (mayor === 8 && menor >= 18)).toBe(true)
    console.log(`[plataforma] ${process.platform}-${process.arch} bun ${Bun.version} sharp ${version} vips ${sharp.versions.vips}`)
  })

  test("lista positiva de cargadores: JPEG, PNG y WebP cargan; GIF, TIFF, AVIF y SVG se rechazan antes de decodificar", async () => {
    // Las muestras se codifican antes de bloquear: los codificadores no son cargadores, pero así no depende de eso.
    const muestras = {
      jpeg: await lienzo().jpeg().toBuffer(),
      png: await lienzo().png().toBuffer(),
      webp: await lienzo().webp().toBuffer(),
      gif: await lienzo().gif().toBuffer(),
      tiff: await lienzo().tiff().toBuffer(),
      avif: await lienzo().avif().toBuffer(),
      svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>'),
    }
    const antes = await carga(muestras.gif)
    expect(antes).toBe("ok:gif")
    aplicarListaPositiva()
    expect(await carga(muestras.jpeg)).toBe("ok:jpeg")
    expect(await carga(muestras.png)).toBe("ok:png")
    expect(await carga(muestras.webp)).toBe("ok:webp")
    for (const formato of ["gif", "tiff", "avif", "svg"] as const) {
      const r = await carga(muestras[formato])
      expect(r.startsWith("rechazo:")).toBe(true)
    }
  })
})

describe("A1 — proceso hijo", () => {
  test("con un entorno explícito el hijo no ve las variables del padre", async () => {
    const sonda = "DELIGO_C3_SONDA_PADRE"
    process.env[sonda] = "ficticio"
    try {
      const hijo = Bun.spawn([process.execPath, "-e", "process.stdout.write(JSON.stringify(Object.keys(process.env)))"], {
        env: {},
        stdout: "pipe",
        stderr: "pipe",
      })
      const nombres = JSON.parse(await new Response(hijo.stdout).text()) as string[]
      await hijo.exited
      expect(nombres).not.toContain(sonda)
      // Sólo nombres, nunca valores. En Windows el sistema agrega variables propias aunque el entorno sea vacío.
      console.log(`[plataforma] variables visibles en el hijo con env vacío: ${nombres.length} (${nombres.join(", ")})`)
      if (LINUX) expect(nombres).toEqual([])
    } finally {
      delete process.env[sonda]
    }
  })

  test("el tiempo máximo termina un hijo colgado con SIGKILL", async () => {
    const inicio = performance.now()
    const hijo = Bun.spawn([process.execPath, "-e", "for(;;){}"], { env: {}, timeout: 500, killSignal: "SIGKILL" })
    await hijo.exited
    const ms = performance.now() - inicio
    expect(hijo.signalCode === "SIGKILL" || hijo.exitCode !== 0).toBe(true)
    expect(ms).toBeLessThan(5_000)
  })

  // Evidencia, sin afirmar: el CI 49216703397 mostró que el Bun 1.2.22 del runner es ET_EXEC (no PIE). Es un residual
  // declarado de A1 (F-C3-07, diseño §13.10) que decide el operador; esta prueba lo registra en cada corrida.
  enLinux("Linux x64: evidencia de PIE del binario de Bun, sin afirmar", () => {
    const cabecera = readFileSync(process.execPath).subarray(0, 18)
    expect(cabecera.subarray(0, 4).toString("latin1")).toBe("\x7fELF")
    const tipo = cabecera.readUInt16LE(16)
    expect([2, 3]).toContain(tipo) // ET_EXEC o ET_DYN
    console.log(`[plataforma] Bun ${Bun.version}: ELF e_type ${tipo} (${tipo === 3 ? "PIE" : "no PIE"})`)
  })

  enLinux("Linux x64: el padre lee VmRSS del hijo", async () => {
    const hijo = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 2000)"], { env: {}, stdout: "ignore" })
    try {
      await new Promise((r) => setTimeout(r, 300))
      const estado = readFileSync(`/proc/${hijo.pid}/status`, "utf8")
      const rss = Number(/^VmRSS:\s+(\d+) kB$/m.exec(estado)?.[1] ?? 0)
      expect(rss).toBeGreaterThan(0)
      console.log(`[plataforma] VmRSS de un hijo Bun en reposo: ${Math.round(rss / 1024)} MB`)
    } finally {
      hijo.kill("SIGKILL")
      await hijo.exited
    }
  })

  enLinux("Linux: evidencia para DC-4 (usuario y lectura de /proc del padre), sin afirmar", async () => {
    const codigo = `
      const fs = require("fs")
      let legible = false
      try { legible = fs.readFileSync("/proc/" + process.ppid + "/environ").length > 0 } catch {}
      process.stdout.write(JSON.stringify({ uid: process.getuid(), legible }))`
    const hijo = Bun.spawn([process.execPath, "-e", codigo], { env: {}, stdout: "pipe" })
    const r = JSON.parse(await new Response(hijo.stdout).text()) as { uid: number; legible: boolean }
    await hijo.exited
    console.log(`[plataforma] DC-4 (runner del CI): uid del padre ${process.getuid?.()}, del hijo ${r.uid}; /proc/<padre>/environ legible desde el hijo: ${r.legible}`)
    expect(typeof r.legible).toBe("boolean")
  })
})
