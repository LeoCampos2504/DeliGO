// T7-F19-C3-A1: procesador privado de adjuntos (diseño §3.3–§3.5, §13.9 y §13.10).
// Proceso propio en el CI: sharp.block es global. Los archivos de prueba se generan aquí, sin datos reales.
// - Observador permanente sobre la variante ES de @cantoo/pdf-lib (la que importa Bun y la que entra al empaquetado
//   del hijo): toda decodificación que hace la biblioteca al cargar estuvo medida antes por el precontrol.
// - Imágenes: lista positiva de cargadores, recodificación y salida sin metadatos.
// - PDF: bombas de descompresión, filtros no admitidos, contenido activo y reconstrucción verificada.
// - Pool: inicio bajo demanda, apagado por inactividad, reciclado, tiempo máximo, rechazo cerrado y empaquetado ES.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { deflateSync } from "node:zlib"
import sharp from "sharp"
import { decodePDFRawStream, PDFDocument, PDFName, StandardFonts } from "@cantoo/pdf-lib"
import { procesarImagen } from "./imagen"
import { LIMITES_PROCESADOR, RechazoProcesador } from "./limites"
import { procesarPdf } from "./pdf"
import { procesarEntrada } from "./procesar"
import { PoolProcesador } from "./pool"
import { faltantesAislamiento } from "./requisitos"

const MB = 1 << 20
const B = (s: string) => Buffer.from(s, "latin1")
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")
const z = (b: Uint8Array) => deflateSync(b, { level: 9 })

function flujo(dict: string, datos: Uint8Array): Buffer {
  return Buffer.concat([B(`<< ${dict} /Length ${datos.length} >>\nstream\n`), datos, B("\nendstream")])
}
function pdfCrudo(extra: Array<[number, Buffer]>, contenido: Buffer = flujo("", B("0 0 m 100 100 l S"))): Buffer {
  const objs: Array<[number, Buffer]> = [
    [1, B("<< /Type /Catalog /Pages 2 0 R >>")],
    [2, B("<< /Type /Pages /Kids [3 0 R] /Count 1 >>")],
    [3, B("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << >> >>")],
    [4, contenido],
    ...extra,
  ]
  const partes: Uint8Array[] = [B("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")]
  for (const [n, cuerpo] of objs) partes.push(B(`${n} 0 obj\n`), cuerpo, B("\nendobj\n"))
  partes.push(B(`trailer\n<< /Root 1 0 R /Size ${Math.max(...objs.map((o) => o[0])) + 1} >>\nstartxref\n0\n%%EOF\n`))
  return Buffer.concat(partes)
}
// ObjStm válido con un objeto (10) y relleno de espacios hasta `total` bytes.
function objstm(total: number): Buffer {
  const cab = "10 0 "
  return Buffer.concat([B(cab + "<< /Lab true >>"), Buffer.alloc(Math.max(0, total - cab.length - 16), 0x20)])
}

async function rechazo(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    if (e instanceof RechazoProcesador) return e.detalle
    throw e
  }
  throw new Error("se esperaba un rechazo")
}

// ---------------------------------------------------------------------------------------------------------------
// Observador: se engancha a la clase DecodeStream del mismo módulo ES que importa "@cantoo/pdf-lib" en Bun.
// ---------------------------------------------------------------------------------------------------------------
type Decodificado = { sha: string; clase: string }
const observados: Decodificado[] = []
let restaurar: (() => void) | null = null

beforeAll(async () => {
  const indice = import.meta.resolve("@cantoo/pdf-lib")
  expect(indice).toContain("/@cantoo/pdf-lib/es/index.js")
  const mod = await import(new URL("./core/streams/DecodeStream.js", indice).href)
  const proto = mod.default.prototype as { ensureBuffer: (n: number) => Uint8Array }
  const original = proto.ensureBuffer
  const vistos = new WeakSet<object>()
  proto.ensureBuffer = function (this: Record<string, unknown>, n: number) {
    if (!vistos.has(this)) {
      vistos.add(this)
      let s = this as Record<string, unknown>
      while (s.stream) s = s.stream as Record<string, unknown>
      const bytes = (s.bytes as Uint8Array).subarray(s.start as number, s.end as number)
      observados.push({ sha: sha(bytes), clase: (this.constructor as { name: string }).name })
    }
    return original.call(this, n)
  }
  restaurar = () => {
    proto.ensureBuffer = original
  }
})
afterAll(() => restaurar?.())

/** Ejecuta procesarPdf y devuelve las decodificaciones de la biblioteca que el precontrol no midió. */
async function sinMedir(entrada: Uint8Array): Promise<{ fuera: Decodificado[]; total: number; detalle: string | null }> {
  observados.length = 0
  let medidos: string[] = []
  let detalle: string | null = null
  try {
    // Los medidos se registran antes de la carga: valen también si la carga o la copia rechazan después.
    await procesarPdf(entrada, { alMedir: (ms) => (medidos = ms.map((m) => sha(m.contenido))) })
  } catch (e) {
    if (!(e instanceof RechazoProcesador)) throw e
    detalle = e.detalle
  }
  // Un rechazo del precontrol ocurre antes de cargar: no puede haber decodificaciones.
  const fuera = observados.filter((o) => !medidos.includes(o.sha))
  return { fuera, total: observados.length, detalle }
}

describe("observador sobre la variante ES de @cantoo/pdf-lib", () => {
  test("el enganche ve las decodificaciones de la exportación pública (mismo módulo)", () => {
    observados.length = 0
    const datos = z(B("0 0 m 1 1 l S"))
    const raw = { dict: { lookup: (n: PDFName) => (n === PDFName.of("Filter") ? PDFName.of("FlateDecode") : undefined) }, contents: datos }
    decodePDFRawStream(raw as never).decode()
    expect(observados.map((o) => o.clase)).toEqual(["FlateStream"])
    expect(observados[0].sha).toBe(sha(datos))
  })

  test("PDF con ObjStm y xref de flujo: toda decodificación de la carga fue medida", async () => {
    const doc = await PDFDocument.create()
    const f = await doc.embedFont(StandardFonts.Helvetica)
    for (let i = 0; i < 3; i++) doc.addPage([300, 300]).drawText(`Comprobante ${i}`, { x: 20, y: 150, size: 14, font: f })
    const bytes = await doc.save({ useObjectStreams: true })
    const r = await sinMedir(bytes)
    expect(r.detalle).toBeNull()
    expect(r.total).toBeGreaterThan(0)
    expect(r.fuera).toEqual([])
  })

  test("adversos y aleatorios: ninguna decodificación fuera del precontrol", async () => {
    const bomba = z(objstm(64 * MB))
    const casos: Buffer[] = [
      pdfCrudo([[5, flujo("/Type /XRef /Filter /FlateDecode /W [1 2 1] /Size 6", z(Buffer.alloc(64 * MB)))]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter [/FlateDecode /FlateDecode]", z(bomba))]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /LZWDecode", Buffer.from([0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01]))]]),
      pdfCrudo([[5, flujo("/Type 9 0 R /N 1 /First 5 /Filter /FlateDecode", bomba)], [9, B("/ObjStm")]]),
      pdfCrudo([[5, flujo("/Type /Obj#53tm /N 1 /First 5 /Filter /FlateDecode", bomba)]]),
      pdfCrudo([[5, flujo("/Type /XObject /Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", bomba)]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /Type /XObject /N 1 /First 5 /Filter /FlateDecode", bomba)]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter [/FlateDecode]", bomba)]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter 9 0 R", bomba)], [9, B("/FlateDecode")]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", Buffer.concat([bomba.subarray(0, -4), Buffer.alloc(4)]))]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(64)))]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(5 * MB)))], [6, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(5 * MB)))]]),
      pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(7 * MB)))]]),
    ]
    // Mutaciones deterministas de un PDF legítimo con ObjStm (bytes cambiados en posiciones pseudoaleatorias).
    const base = Buffer.from(await (await PDFDocument.create()).save({ useObjectStreams: true }))
    let semilla = 12345
    const azar = () => ((semilla = (semilla * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    for (let i = 0; i < 400; i++) {
      const m = Buffer.from(base)
      for (let k = 0; k < 1 + Math.floor(azar() * 6); k++) m[Math.floor(azar() * m.length)] = Math.floor(azar() * 256)
      casos.push(m)
    }
    let decodificaciones = 0
    for (const c of casos) {
      const r = await sinMedir(c)
      decodificaciones += r.total
      expect(r.fuera).toEqual([])
    }
    expect(decodificaciones).toBeGreaterThan(0)
  }, 120_000)
})

describe("precontrol y reconstrucción del PDF", () => {
  test("bombas y acumulados se rechazan durante la medición", async () => {
    expect(await rechazo(procesarPdf(pdfCrudo([[5, flujo("/Type /XRef /Filter /FlateDecode /W [1 2 1] /Size 6", z(Buffer.alloc(64 * MB)))]])))).toBe("descompresion")
    expect(await rechazo(procesarPdf(pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(9 * MB)))]])))).toBe("descompresion")
    // Dos ObjStm de 5 MB: 10 MB superan el sublímite de carga de 8 MB.
    expect(await rechazo(procesarPdf(pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(5 * MB)))], [6, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(5 * MB)))]])))).toBe("descompresion")
    // Contenido de página de 60 MB: supera el presupuesto total en la copia.
    const contenido = flujo("/Filter /FlateDecode", z(Buffer.concat([B("0 0 m 1 1 l S\n"), Buffer.alloc(60 * MB, 0x20)])))
    expect(await rechazo(procesarPdf(pdfCrudo([], contenido)))).toBe("descompresion")
  }, 60_000)

  test("filtros no admitidos y ObjStm con /N excesivo", async () => {
    expect(await rechazo(procesarPdf(pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /LZWDecode", Buffer.from([0x80, 0x0b, 0x60, 0x50]))]])))).toBe("filtro_no_admitido")
    expect(await rechazo(procesarPdf(pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter [/FlateDecode /FlateDecode]", z(z(objstm(64))))]])))).toBe("filtro_no_admitido")
    expect(await rechazo(procesarPdf(pdfCrudo([[5, flujo("/Type /ObjStm /N 999999 /First 5 /Filter /FlateDecode", z(objstm(64)))]])))).toBe("objetos")
    expect(await rechazo(procesarPdf(pdfCrudo([], flujo("/Filter /LZWDecode", Buffer.from([0x80, 0x0b])))))).toBe("filtro_no_admitido")
  })

  test("contenido activo y formatos no analizables", async () => {
    const js = pdfCrudo([[5, B("<< /S /JavaScript /JS (app.alert(1)) >>")]]).toString("latin1").replace("/Pages 2 0 R", "/Pages 2 0 R /OpenAction 5 0 R")
    expect(await rechazo(procesarPdf(B(js)))).toBe("contenido_activo")
    expect(await rechazo(procesarPdf(B("%PDF-1.7\nbasura")))).toBe("no_analizable")
    expect(await rechazo(procesarPdf(new Uint8Array(LIMITES_PROCESADOR.pdfBytes + 1)))).toBe("tamano")
  })

  test("un PDF legítimo se reconstruye sin metadatos ni claves fuera de la lista", async () => {
    const doc = await PDFDocument.create()
    doc.setTitle("Titulo privado")
    doc.setAuthor("Autor privado")
    const f = await doc.embedFont(StandardFonts.Helvetica)
    doc.addPage([400, 400]).drawText("Total $ 1234", { x: 20, y: 200, size: 12, font: f })
    const r = await procesarPdf(await doc.save({ useObjectStreams: true }))
    expect(r.paginas).toBe(1)
    const texto = Buffer.from(r.bytes).toString("latin1")
    expect(texto).not.toContain("Titulo privado")
    expect(texto).not.toContain("Autor privado")
    expect(texto).not.toContain("/Info")
    const ver = await PDFDocument.load(r.bytes)
    expect(ver.getPageCount()).toBe(1)
  })
})

describe("imágenes", () => {
  test("JPEG con EXIF y GPS: recodificado sin metadatos", async () => {
    const entrada = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#3a7" } })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: "privado" }, IFD3: { GPSLatitudeRef: "S" } } })
      .toBuffer()
    expect((await sharp(entrada).metadata()).exif).toBeDefined()
    const r = await procesarImagen(entrada)
    expect(r.mimeType).toBe("image/jpeg")
    const meta = await sharp(r.bytes).metadata()
    expect(meta.exif).toBeUndefined()
    expect(meta.xmp).toBeUndefined()
    expect(meta.icc).toBeUndefined()
    expect([r.ancho, r.alto]).toEqual([640, 480])
  })

  test("PNG con alfa sale WebP; WebP se acepta; lado mayor a 2560 se reduce", async () => {
    const png = await sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).png().toBuffer()
    expect((await procesarImagen(png)).mimeType).toBe("image/webp")
    const webp = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#fff" } }).webp().toBuffer()
    expect((await procesarImagen(webp)).mimeType).toBe("image/jpeg")
    const grande = await sharp({ create: { width: 4000, height: 1000, channels: 3, background: "#000" } }).jpeg().toBuffer()
    const r = await procesarImagen(grande)
    expect([r.ancho, r.alto]).toEqual([2560, 640])
  })

  test("formatos fuera de la lista positiva se rechazan cerrados", async () => {
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).gif().toBuffer()
    const tiff = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).tiff().toBuffer()
    const svg = B('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')
    for (const b of [gif, tiff, svg, B("texto plano")]) {
      const r = await procesarEntrada(b)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.motivo).toBe("formato_no_permitido")
    }
    // Encabezado PNG con cuerpo inválido: rechazo, nunca excepción.
    const r = await procesarEntrada(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]))
    expect(r.ok).toBe(false)
  })

  test("dimensiones fuera de límite", async () => {
    const ancha = await sharp({ create: { width: 8001, height: 10, channels: 3, background: "#000" } }).png().toBuffer()
    expect(await rechazo(procesarImagen(ancha))).toBe("dimensiones")
  })
})

describe("pool del procesador", () => {
// Saludo de un hijo falso (protocolo del pool): [u32 largo JSON][JSON][u32 0].
function saludo(aislamiento: Record<string, unknown>): string {
  return `{
    const j = new TextEncoder().encode(JSON.stringify({ hola: true, aislamiento: ${JSON.stringify(aislamiento)} }))
    const s = new Uint8Array(8 + j.length); const ds = new DataView(s.buffer)
    ds.setUint32(0, j.length, true); s.set(j, 4); ds.setUint32(4 + j.length, 0, true)
    process.stdout.write(s) }
  `
}
const AISLADO = { plataforma: "linux-x64", noNewPrivs: true, landlockAbi: 8, landlock: true, seccomp: true, entornoPadreBloqueado: true, error: null }

  const jpeg = () => sharp({ create: { width: 64, height: 64, channels: 3, background: "#123" } }).jpeg().toBuffer()

  test("inicio bajo demanda, apagado por inactividad y reciclado", async () => {
    const pool = new PoolProcesador({ ocioMs: 300, trabajosPorHijo: 2 })
    expect(pool.activo).toBe(false)
    const r1 = await pool.procesar(await jpeg())
    expect(r1.ok).toBe(true)
    if (r1.ok) expect(r1.resultado.sha256).toBe(sha(r1.resultado.bytes))
    expect(pool.activo).toBe(true)
    await Bun.sleep(700)
    expect(pool.activo).toBe(false)
    expect(pool.metricas.apagadosPorOcio).toBe(1)
    for (let i = 0; i < 2; i++) expect((await pool.procesar(await jpeg())).ok).toBe(true)
    await Bun.sleep(200)
    expect(pool.metricas.reciclados).toBe(1)
    expect(pool.metricas.arranques).toBe(2)
    await pool.apagar()
  }, 30_000)

  test("trabajos concurrentes se serializan en un solo hijo", async () => {
    const pool = new PoolProcesador({ ocioMs: 5000 })
    const rs = await Promise.all([jpeg(), jpeg(), jpeg()].map(async (b) => pool.procesar(await b)))
    expect(rs.every((r) => r.ok)).toBe(true)
    expect(pool.metricas.arranques).toBe(1)
    await pool.apagar()
  }, 30_000)

  test("tiempo excedido: SIGKILL y rechazo cerrado; el siguiente trabajo arranca otro hijo", async () => {
    const pool = new PoolProcesador({ tiempoImagenMs: 1, ocioMs: 5000 })
    const r = await pool.procesar(await jpeg())
    expect(r).toEqual({ ok: false, motivo: "procesamiento_fallido", detalle: "tiempo" })
    expect(pool.metricas.forzados).toBe(1)
    await pool.apagar()
  }, 30_000)

  test("rechazos del hijo y entradas no reconocidas", async () => {
    const pool = new PoolProcesador({ ocioMs: 5000 })
    expect(await pool.procesar(B("hola"))).toEqual({ ok: false, motivo: "formato_no_permitido", detalle: "formato" })
    const r = await pool.procesar(B("%PDF-1.7\nbasura"))
    expect(r.ok).toBe(false)
    await pool.apagar()
  }, 30_000)

  test("hijo inexistente o que muere: rechazo cerrado", async () => {
    const dir = mkdtempSync(join(tmpdir(), "deligo-hijo-"))
    try {
      const muerto = join(dir, "muere.ts")
      await Bun.write(muerto, "process.exit(3)\n")
      const pool = new PoolProcesador({ rutaHijo: muerto })
      expect(await pool.procesar(await jpeg())).toEqual({ ok: false, motivo: "procesamiento_fallido", detalle: "respuesta_malformada" })
      const mentiroso = join(dir, "miente.ts")
      // Saluda aislado y responde ok con un hash que no corresponde a los bytes: el padre lo rechaza.
      await Bun.write(mentiroso, saludo(AISLADO) + `
        const j = new TextEncoder().encode(JSON.stringify({ ok: true, tipo: "imagen", mimeType: "image/jpeg", ancho: 1, alto: 1, sha256: "0".repeat(64) }))
        const bin = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
        process.stdin.once("data", () => {
          const out = new Uint8Array(8 + j.length + bin.length); const dv = new DataView(out.buffer)
          dv.setUint32(0, j.length, true); out.set(j, 4); dv.setUint32(4 + j.length, bin.length, true); out.set(bin, 8 + j.length)
          process.stdout.write(out)
        })
      `)
      const pool2 = new PoolProcesador({ rutaHijo: mentiroso })
      expect(await pool2.procesar(await jpeg())).toEqual({ ok: false, motivo: "procesamiento_fallido", detalle: "sha256_distinto" })
      await pool2.apagar()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  test("DC-4: sin el aislamiento obligatorio el archivo nunca llega al hijo y se rechaza con 'aislamiento'", async () => {
    const dir = mkdtempSync(join(tmpdir(), "deligo-sin-aislar-"))
    try {
      const marca = join(dir, "recibio")
      const hijo = join(dir, "sin-aislar.ts")
      await Bun.write(hijo, saludo({ ...AISLADO, landlock: false, entornoPadreBloqueado: false }) + `
        process.stdin.on("data", () => require("node:fs").writeFileSync(${JSON.stringify(marca)}, "x"))
      `)
      const pool = new PoolProcesador({ rutaHijo: hijo, exigirAislamiento: true })
      expect(await pool.procesar(await jpeg())).toEqual({ ok: false, motivo: "procesamiento_fallido", detalle: "aislamiento" })
      expect(pool.ultimosFaltantes).toContain("landlock")
      expect(pool.ultimosFaltantes).toContain("entorno_padre")
      expect(pool.disponible).toBe(false)
      // Mientras rige el rechazo no se lanza otro hijo ni se envía nada.
      expect(await pool.procesar(await jpeg())).toEqual({ ok: false, motivo: "procesamiento_fallido", detalle: "aislamiento" })
      expect([pool.metricas.arranques, pool.metricas.enviados, pool.activo]).toEqual([1, 0, false])
      await Bun.sleep(200)
      expect(existsSync(marca)).toBe(false)
      // Sin saludo: rechazo cerrado por protocolo, tampoco se envía el archivo.
      const mudo = join(dir, "mudo.ts")
      await Bun.write(mudo, `process.stdin.on("data", () => require("node:fs").writeFileSync(${JSON.stringify(marca)}, "x")); setInterval(() => {}, 1000)`)
      const pool2 = new PoolProcesador({ rutaHijo: mudo, arranqueMs: 300 })
      expect(await pool2.procesar(await jpeg())).toEqual({ ok: false, motivo: "procesamiento_fallido", detalle: "respuesta_malformada" })
      expect(pool2.metricas.enviados).toBe(0)
      await Bun.sleep(200)
      expect(existsSync(marca)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  test("nunca hay dos hijos vivos: reciclado y apagado esperan la salida del anterior", async () => {
    const pool = new PoolProcesador({ ocioMs: 5000, trabajosPorHijo: 1 })
    for (let i = 0; i < 3; i++) expect((await pool.procesar(await jpeg())).ok).toBe(true)
    void pool.apagar()
    expect((await pool.procesar(await jpeg())).ok).toBe(true)
    expect(pool.metricas.arranques).toBe(4)
    expect(pool.metricas.vivosMax).toBe(1)
    await pool.apagar()
  }, 30_000)

  test("el empaquetado de producción usa la variante ES y procesa igual que la fuente", async () => {
    const dir = mkdtempSync(join(tmpdir(), "deligo-paquete-"))
    try {
      const p = Bun.spawnSync(["bun", "--no-env-file", join(process.cwd(), "scripts", "build-procesador-adjuntos.ts"), dir], { stdout: "pipe", stderr: "pipe" })
      expect(p.exitCode).toBe(0)
      const codigo = readFileSync(join(dir, "hijo.js"), "utf8")
      expect(codigo).toContain("@cantoo/pdf-lib/es/")
      expect(codigo).not.toContain("@cantoo/pdf-lib/cjs/")
      const version = JSON.parse(readFileSync(join(dir, "node_modules", "sharp", "package.json"), "utf8")).version
      expect(version).toBe("0.35.6")
      const pool = new PoolProcesador({ rutaHijo: join(dir, "hijo.js") })
      const doc = await PDFDocument.create()
      doc.addPage([100, 100])
      const r = await pool.procesar(await doc.save({ useObjectStreams: true }))
      expect(r.ok).toBe(true)
      if (r.ok) expect(r.resultado.paginas).toBe(1)
      const bomba = await pool.procesar(pdfCrudo([[5, flujo("/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", z(objstm(64 * MB)))]]))
      expect(bomba).toEqual({ ok: false, motivo: "procesamiento_fallido", detalle: "descompresion" })
      await pool.apagar()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 120_000)
})

describe("DC-4: requisitos del aislamiento obligatorio", () => {
  const completo = { plataforma: "linux-x64", noNewPrivs: true, landlockAbi: 8, landlock: true, seccomp: true, entornoPadreBloqueado: true, error: null }
  test("completo y con el padre protegido: se procesa", () => {
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: completo })).toEqual([])
  })
  test("cada mecanismo es obligatorio por separado", () => {
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: false, hijo: completo })).toEqual(["padre_volcable"])
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: { ...completo, landlock: false } })).toEqual(["landlock"])
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: { ...completo, seccomp: false } })).toEqual(["seccomp"])
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: { ...completo, noNewPrivs: false } })).toEqual(["no_new_privs"])
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: { ...completo, entornoPadreBloqueado: null } })).toEqual(["entorno_padre"])
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: { ...completo, plataforma: "linux-arm64" } })).toEqual(["plataforma"])
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: { ...completo, error: "landlock_regla" } })).toEqual(["error"])
    expect(faltantesAislamiento({ obligatorio: true, padreProtegido: true, hijo: null })).toEqual(["sin_estado"])
  })
  test("fuera de Linux en desarrollo no se exige", () => {
    expect(faltantesAislamiento({ obligatorio: false, padreProtegido: false, hijo: null })).toEqual([])
  })
})
