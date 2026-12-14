// T7-F19-C3-A1: PDF por reconstrucción con lista positiva (diseño §3.4 y §13.9).
// 1. Precontrol obligatorio (precontrol.ts) antes de cargar: la biblioteca nunca decodifica algo sin medir.
// 2. Carga con @cantoo/pdf-lib 2.11.1; límites de objetos, páginas y profundidad durante el recorrido.
// 3. Rechazo temprano por nombres prohibidos (filtro barato, no garantía).
// 4. Documento nuevo con sólo las claves permitidas por tipo; los flujos copiados se miden con tope.
// 5. Comprobación del resultado con la misma biblioteca: sólo claves de la lista y ningún nombre prohibido.
import { inflateSync } from "node:zlib"
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFContext,
  type PDFObject,
} from "@cantoo/pdf-lib"
import { LIMITES_PROCESADOR, RechazoProcesador } from "./limites"
import { precontrolarFlujos, type FlujoMedido, type Presupuesto } from "./precontrol"

const L = LIMITES_PROCESADOR
const PROHIBIDOS = new Set([
  "JS", "JavaScript", "Launch", "SubmitForm", "ImportData", "GoToE", "GoToR", "RichMedia", "EmbeddedFile",
  "EmbeddedFiles", "FileAttachment", "XFA", "OpenAction", "AA",
])
// LZW queda fuera: su expansión no está acotada por el formato. Flate sólo como primer filtro.
const FILTROS = new Set(["FlateDecode", "ASCIIHexDecode", "ASCII85Decode", "RunLengthDecode"])
const FILTROS_IMAGEN = new Set(["DCTDecode", "JPXDecode", "CCITTFaxDecode", "JBIG2Decode"])
const nom = (n: PDFName) => n.decodeText()

// Tipos de valor: "e" escalar; "a" arreglo de escalares; "a:<ctx>" arreglo en un contexto; "m:<ctx>" mapa de nombres;
// otro nombre: contexto de diccionario o flujo. La clave que no figura se descarta.
const FLUJO = { Length: "e", Filter: "e", DecodeParms: "decodeparms" }
const T: Record<string, Record<string, string>> = {
  pagina: { MediaBox: "a", CropBox: "a", Rotate: "e", Resources: "recursos", Contents: "contenido" },
  recursos: { Font: "m:fuente", XObject: "m:xobject", ExtGState: "m:extgstate", ColorSpace: "m:espacio", Pattern: "m:patron", Shading: "m:sombreado", ProcSet: "a" },
  contenido: { ...FLUJO },
  fuente: { Type: "e", Subtype: "e", BaseFont: "e", Name: "e", FirstChar: "e", LastChar: "e", Widths: "a", FontDescriptor: "descriptor", Encoding: "codificacion", ToUnicode: "cmap", DescendantFonts: "a:fuente", CIDSystemInfo: "cidsys", DW: "e", W: "a", DW2: "a", W2: "a", CIDToGIDMap: "datos", FontBBox: "a", FontMatrix: "a", CharProcs: "m:contenido", Resources: "recursos" },
  descriptor: { Type: "e", FontName: "e", FontFamily: "e", FontStretch: "e", FontWeight: "e", Flags: "e", FontBBox: "a", ItalicAngle: "e", Ascent: "e", Descent: "e", Leading: "e", CapHeight: "e", XHeight: "e", StemV: "e", StemH: "e", AvgWidth: "e", MaxWidth: "e", MissingWidth: "e", FontFile: "fuentedatos", FontFile2: "fuentedatos", FontFile3: "fuentedatos", CharSet: "e", CIDSet: "datos" },
  fuentedatos: { ...FLUJO, Length1: "e", Length2: "e", Length3: "e", Subtype: "e" },
  datos: { ...FLUJO },
  codificacion: { Type: "e", BaseEncoding: "e", Differences: "a" },
  cmap: { ...FLUJO, Type: "e", CMapName: "e", CIDSystemInfo: "cidsys", WMode: "e", UseCMap: "cmap" },
  cidsys: { Registry: "e", Ordering: "e", Supplement: "e" },
  imagen: { ...FLUJO, Type: "e", Subtype: "e", Width: "e", Height: "e", BitsPerComponent: "e", ColorSpace: "espacio", Decode: "a", Mask: "mascaraimg", SMask: "imagen", Interpolate: "e", ImageMask: "e", Intent: "e", SMaskInData: "e", Matte: "a" },
  forma: { ...FLUJO, Type: "e", Subtype: "e", FormType: "e", BBox: "a", Matrix: "a", Resources: "recursos", Group: "grupo" },
  grupo: { Type: "e", S: "e", CS: "espacio", I: "e", K: "e" },
  extgstate: { Type: "e", LW: "e", LC: "e", LJ: "e", ML: "e", D: "a", RI: "e", OP: "e", op: "e", OPM: "e", FL: "e", SM: "e", SA: "e", BM: "e", CA: "e", ca: "e", AIS: "e", TK: "e", SMask: "mascarablanda", TR: "funcion", TR2: "funcion" },
  mascarablanda: { Type: "e", S: "e", G: "forma", BC: "a", TR: "funcion" },
  patron: { ...FLUJO, Type: "e", PatternType: "e", PaintType: "e", TilingType: "e", BBox: "a", XStep: "e", YStep: "e", Resources: "recursos", Matrix: "a", Shading: "sombreado", ExtGState: "extgstate" },
  sombreado: { ...FLUJO, ShadingType: "e", ColorSpace: "espacio", Background: "a", BBox: "a", AntiAlias: "e", Coords: "a", Domain: "a", Function: "funcion", Extend: "a", Matrix: "a", BitsPerCoordinate: "e", BitsPerComponent: "e", BitsPerFlag: "e", Decode: "a", VerticesPerRow: "e" },
  funcion: { ...FLUJO, FunctionType: "e", Domain: "a", Range: "a", Size: "a", BitsPerSample: "e", Order: "e", Encode: "a", Decode: "a", C0: "a", C1: "a", N: "e", Functions: "a:funcion", Bounds: "a" },
  icc: { ...FLUJO, N: "e", Alternate: "espacio", Range: "a" },
  calib: { WhitePoint: "a", BlackPoint: "a", Gamma: "e", Matrix: "a", Range: "a" },
  decodeparmsd: { Predictor: "e", Colors: "e", BitsPerComponent: "e", Columns: "e", EarlyChange: "e", K: "e", EndOfLine: "e", EncodedByteAlign: "e", Rows: "e", EndOfBlock: "e", BlackIs1: "e", DamagedRowsBeforeError: "e", ColorTransform: "e", JBIG2Globals: "datos" },
}
/** Claves que puede contener el resultado: la unión de la lista positiva más las que agrega el escritor. */
export const CLAVES_SALIDA = new Set([
  "Type", "Pages", "Kids", "Count", "Parent", "Length", "N", "First", "Extends", "Size", "Index", "W", "Prev", "Root",
  "Filter", "DecodeParms", ...Object.values(T).flatMap((t) => Object.keys(t)),
])

function esEscalar(v: unknown): boolean {
  return v instanceof PDFName || v instanceof PDFNumber || v instanceof PDFString || v instanceof PDFHexString
    || v instanceof PDFBool || v === PDFNull
}

function contenidoCrudo(s: PDFStream): Uint8Array {
  return s instanceof PDFRawStream ? s.contents : s.getContents()
}

/** Mide el tamaño decodificado de un flujo que se copia, con tope durante la descompresión. */
function medirFlujoCopiado(st: PDFStream, ctx: PDFContext, presupuesto: Presupuesto): void {
  const fs = st.dict.lookup(PDFName.of("Filter"))
  const lista: unknown[] = fs instanceof PDFArray ? fs.asArray().map((x) => ctx.lookup(x)) : fs ? [fs] : []
  if (lista.length > 2) throw new RechazoProcesador("filtros_encadenados")
  const crudo = contenidoCrudo(st)
  let tamano = crudo.length
  for (const [i, f] of lista.entries()) {
    if (!(f instanceof PDFName)) throw new RechazoProcesador("filtro")
    const n = nom(f)
    if (FILTROS_IMAGEN.has(n)) break // se copia sin decodificar
    if (!FILTROS.has(n)) throw new RechazoProcesador("filtro_no_admitido")
    if (n === "FlateDecode") {
      if (i > 0) throw new RechazoProcesador("filtros_encadenados")
      try {
        tamano = inflateSync(crudo, { maxOutputLength: presupuesto.restante + 1, finishFlush: 2 }).length
      } catch (e) {
        if ((e as { code?: string } | null)?.code === "ERR_BUFFER_TOO_LARGE") throw new RechazoProcesador("descompresion")
        throw new RechazoProcesador("flujo_corrupto")
      }
    } else if (n === "RunLengthDecode") {
      // Expansión máxima del formato: 64:1. Sólo como último filtro.
      if (i + 1 < lista.length) throw new RechazoProcesador("filtros_encadenados")
      tamano *= 64
    }
    // ASCIIHex y ASCII85 reducen el tamaño: se cuenta el crudo (cota superior).
    if (tamano > presupuesto.restante) throw new RechazoProcesador("descompresion")
  }
  if (tamano > presupuesto.restante) throw new RechazoProcesador("descompresion")
  presupuesto.restante -= tamano
}

export type ResultadoPdf = {
  tipo: "pdf"
  mimeType: "application/pdf"
  paginas: number
  bytes: Uint8Array
  /** Flujos medidos por el precontrol (sólo para la prueba del observador; no se transmiten). */
  medidos: FlujoMedido[]
}

export type OpcionesPdf = {
  /** Recibe los flujos medidos por el precontrol antes de la carga (prueba del observador). */
  alMedir?: (medidos: FlujoMedido[]) => void
}

/** Rechazo cerrado: todo error que no sea un rechazo tipificado se convierte en «no_analizable». */
export async function procesarPdf(entrada: Uint8Array, opciones: OpcionesPdf = {}): Promise<ResultadoPdf> {
  if (entrada.length > L.pdfBytes) throw new RechazoProcesador("tamano", "formato_no_permitido")
  try {
    // H3: todo lo que la carga decodificaría se mide antes, con tope durante la descompresión.
    const presupuesto: Presupuesto = { restante: L.descompresion }
    const medidos = precontrolarFlujos(entrada, presupuesto)
    opciones.alMedir?.(medidos)
    return await reconstruir(entrada, presupuesto, medidos)
  } catch (e) {
    if (e instanceof RechazoProcesador) throw e
    throw new RechazoProcesador("no_analizable")
  }
}

async function reconstruir(entrada: Uint8Array, presupuesto: Presupuesto, medidos: FlujoMedido[]): Promise<ResultadoPdf> {
  let src: PDFDocument
  try {
    src = await PDFDocument.load(entrada, { updateMetadata: false, throwOnInvalidObject: true })
  } catch (e) {
    throw new RechazoProcesador((e as Error | null)?.constructor?.name === "EncryptedPDFError" ? "cifrado" : "no_analizable")
  }
  const sctx = src.context
  const indirectos = sctx.enumerateIndirectObjects()
  if (indirectos.length > L.objetos) throw new RechazoProcesador("objetos")
  const cantidadPaginas = src.getPageCount()
  if (cantidadPaginas > L.paginas || cantidadPaginas < 1) throw new RechazoProcesador("paginas")

  // Rechazo temprano por nombres prohibidos en claves y valores de todos los objetos (incluidos los de ObjStm, ya
  // expandidos). Recorrido iterativo con pila explícita y límite de profundidad.
  for (const [, obj] of indirectos) {
    const pila: Array<[unknown, number]> = [[obj, 0]]
    while (pila.length) {
      const [v, d] = pila.pop() as [unknown, number]
      if (d > L.profundidad) throw new RechazoProcesador("profundidad")
      if (v instanceof PDFName) {
        if (PROHIBIDOS.has(nom(v))) throw new RechazoProcesador("contenido_activo")
        continue
      }
      const dict = v instanceof PDFStream ? v.dict : v instanceof PDFDict ? v : null
      if (dict) {
        for (const [k, x] of dict.entries()) {
          if (PROHIBIDOS.has(nom(k))) throw new RechazoProcesador("contenido_activo")
          pila.push([x, d + 1])
        }
        continue
      }
      if (v instanceof PDFArray) for (const x of v.asArray()) pila.push([x, d + 1])
    }
  }

  // Documento nuevo, sólo con lo que permite la lista positiva.
  const dst = await PDFDocument.create({ updateMetadata: false })
  const dctx = dst.context
  const memo = new Map<string, PDFRef>()

  function copiar(v: unknown, tipo: string, prof: number, formas: number): PDFObject {
    if (prof > L.profundidad) throw new RechazoProcesador("profundidad")
    if (v instanceof PDFRef) {
      const r = sctx.lookup(v)
      if (r === undefined) return PDFNull
      if (esEscalar(r) || r instanceof PDFArray) return copiar(r, tipo, prof + 1, formas)
      const clave = `${v.tag}|${tipo}`
      const previo = memo.get(clave)
      if (previo) return previo
      const ref = dctx.nextRef()
      memo.set(clave, ref)
      const c = copiar(r, tipo, prof + 1, formas)
      dctx.assign(ref, c === PDFNull ? dctx.obj({}) : c)
      return ref
    }
    if (tipo === "e") return esEscalar(v) ? (v as PDFObject) : PDFNull
    if (tipo === "a" || tipo.startsWith("a:")) {
      if (!(v instanceof PDFArray)) {
        return tipo === "a" ? (esEscalar(v) ? (v as PDFObject) : PDFNull) : copiar(v, tipo.slice(2), prof + 1, formas)
      }
      const sub = tipo === "a" ? "a" : tipo.slice(2)
      return dctx.obj(v.asArray().map((x) => copiar(x, sub, prof + 1, formas)))
    }
    if (tipo.startsWith("m:")) {
      if (!(v instanceof PDFDict)) return PDFNull
      const out = dctx.obj({})
      for (const [k, x] of v.entries()) out.set(k, copiar(x, tipo.slice(2), prof + 1, formas))
      return out
    }
    if (tipo === "espacio") return copiarEspacio(v, prof, formas)
    if (tipo === "decodeparms") {
      if (v instanceof PDFArray) return dctx.obj(v.asArray().map((x) => copiar(x, "decodeparms", prof + 1, formas)))
      return v instanceof PDFDict ? copiarDict(v, "decodeparmsd", prof, formas) : PDFNull
    }
    if (tipo === "xobject") {
      const d = v instanceof PDFStream ? v.dict : null
      if (!d) return PDFNull
      const st = d.lookup(PDFName.of("Subtype"))
      if (st === PDFName.of("Image")) return copiar(v, "imagen", prof, formas)
      if (st === PDFName.of("Form")) {
        if (formas >= L.formasAnidadas) throw new RechazoProcesador("formas_anidadas")
        return copiar(v, "forma", prof, formas + 1)
      }
      return PDFNull
    }
    if (tipo === "codificacion") {
      if (v instanceof PDFName) return v
      if (v instanceof PDFStream) return copiar(v, "cmap", prof, formas)
      return v instanceof PDFDict ? copiarDict(v, "codificacion", prof, formas) : PDFNull
    }
    if ((tipo === "cmap" || tipo === "funcion" || tipo === "mascarablanda") && v instanceof PDFName) return v
    if (tipo === "mascaraimg") return v instanceof PDFArray ? copiar(v, "a", prof, formas) : copiar(v, "imagen", prof, formas)
    if (tipo === "contenido" && v instanceof PDFArray) {
      return dctx.obj(v.asArray().map((x) => copiar(x, "contenido", prof + 1, formas)))
    }
    if (v instanceof PDFStream) return copiarFlujo(v, tipo, prof, formas)
    if (v instanceof PDFDict) return copiarDict(v, tipo, prof, formas)
    return PDFNull
  }
  function copiarDict(d: PDFDict, tipo: string, prof: number, formas: number): PDFDict | typeof PDFNull {
    const tabla = T[tipo]
    if (!tabla) return PDFNull
    const out = dctx.obj({})
    for (const [k, x] of d.entries()) {
      const sub = tabla[nom(k)]
      if (!sub) continue
      const c = copiar(x, sub, prof + 1, formas)
      if (c !== PDFNull) out.set(k, c)
    }
    return out
  }
  function copiarFlujo(s: PDFStream, tipo: string, prof: number, formas: number): PDFObject {
    const tabla = T[tipo]
    if (!tabla || !("Length" in tabla)) return PDFNull
    if (tipo === "imagen") {
      const w = s.dict.lookup(PDFName.of("Width"))
      const h = s.dict.lookup(PDFName.of("Height"))
      if (!(w instanceof PDFNumber) || !(h instanceof PDFNumber) || w.asNumber() * h.asNumber() > L.pixeles) {
        throw new RechazoProcesador("imagen_pdf")
      }
    }
    medirFlujoCopiado(s, sctx, presupuesto)
    const dict = copiarDict(s.dict, tipo, prof, formas)
    if (!(dict instanceof PDFDict)) return PDFNull
    dict.delete(PDFName.of("Length"))
    return PDFRawStream.of(dict, contenidoCrudo(s))
  }
  function copiarEspacio(v: unknown, prof: number, formas: number): PDFObject {
    if (v instanceof PDFRef) return copiar(v, "espacio", prof, formas)
    if (v instanceof PDFName) return v
    if (!(v instanceof PDFArray) || v.size() === 0) return PDFNull
    const original = v.asArray()
    const a = original.map((x) => (x instanceof PDFRef ? sctx.lookup(x) : x))
    const fam = a[0] instanceof PDFName ? nom(a[0]) : ""
    const cab = a[0] as PDFObject
    const r = (i: number) => original[i]
    switch (fam) {
      case "ICCBased": return dctx.obj([cab, copiar(r(1), "icc", prof + 1, formas)])
      case "Indexed": return dctx.obj([cab, copiarEspacio(r(1), prof + 1, formas), copiar(r(2), "e", prof, formas), a[3] instanceof PDFStream ? copiar(r(3), "datos", prof + 1, formas) : copiar(r(3), "e", prof, formas)])
      case "Separation": return dctx.obj([cab, copiar(r(1), "e", prof, formas), copiarEspacio(r(2), prof + 1, formas), copiar(r(3), "funcion", prof + 1, formas)])
      case "DeviceN": return dctx.obj([cab, copiar(r(1), "a", prof, formas), copiarEspacio(r(2), prof + 1, formas), copiar(r(3), "funcion", prof + 1, formas)])
      case "CalRGB": case "CalGray": case "Lab": return dctx.obj([cab, copiar(r(1), "calib", prof + 1, formas)])
      case "Pattern": return a.length > 1 ? dctx.obj([cab, copiarEspacio(r(1), prof + 1, formas)]) : dctx.obj([cab])
      case "DeviceRGB": case "DeviceGray": case "DeviceCMYK": return cab
      default: return PDFNull
    }
  }

  const paginasRef = dst.catalog.get(PDFName.of("Pages"))
  for (const pg of src.getPages()) {
    const n = pg.node
    const leafRef = dctx.nextRef()
    const leaf = dctx.obj({ Type: "Page" })
    if (paginasRef) leaf.set(PDFName.of("Parent"), paginasRef)
    // Atributos heredables resueltos desde los nodos intermedios del árbol de páginas.
    for (const k of ["MediaBox", "CropBox", "Rotate", "Resources"]) {
      const val = n.getInheritableAttribute(PDFName.of(k))
      if (val !== undefined) {
        const c = copiar(val, T.pagina[k], 1, 0)
        if (c !== PDFNull) leaf.set(PDFName.of(k), c)
      }
    }
    const cont = n.get(PDFName.of("Contents"))
    if (cont !== undefined) {
      const c = copiar(cont, "contenido", 1, 0)
      if (c !== PDFNull) leaf.set(PDFName.of("Contents"), c)
    }
    if (!leaf.get(PDFName.of("MediaBox"))) leaf.set(PDFName.of("MediaBox"), dctx.obj([0, 0, 595, 842]))
    dctx.assign(leafRef, leaf)
    dst.catalog.Pages().pushLeafNode(leafRef)
  }
  const salida = await dst.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false })
  if (salida.length > L.salida) throw new RechazoProcesador("salida")

  // Comprobación del resultado: sólo claves de la lista y ningún nombre prohibido. Los mapas de recursos (/Font,
  // /XObject…) y /CharProcs tienen claves arbitrarias: se identifican primero.
  let ver: PDFDocument
  try {
    ver = await PDFDocument.load(salida, { updateMetadata: false, throwOnInvalidObject: true })
  } catch {
    throw new RechazoProcesador("verificacion")
  }
  const vctx = ver.context
  const mapas = new Set<PDFDict>()
  const res = (x: unknown) => (x instanceof PDFRef ? vctx.lookup(x) : x)
  for (const [, obj] of vctx.enumerateIndirectObjects()) {
    const d = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : null
    if (!d) continue
    const r = res(d.get(PDFName.of("Resources")))
    if (r instanceof PDFDict) {
      for (const k of ["Font", "XObject", "ExtGState", "ColorSpace", "Pattern", "Shading"]) {
        const m = res(r.get(PDFName.of(k)))
        if (m instanceof PDFDict) mapas.add(m)
      }
    }
    const cp = res(d.get(PDFName.of("CharProcs")))
    if (cp instanceof PDFDict) mapas.add(cp)
  }
  for (const [, obj] of vctx.enumerateIndirectObjects()) {
    const pila: unknown[] = [obj]
    while (pila.length) {
      const v = pila.pop()
      if (v instanceof PDFName) {
        if (PROHIBIDOS.has(nom(v))) throw new RechazoProcesador("verificacion")
        continue
      }
      const dict = v instanceof PDFStream ? v.dict : v instanceof PDFDict ? v : null
      if (dict) {
        const esMapa = mapas.has(dict)
        for (const [k, x] of dict.entries()) {
          if (PROHIBIDOS.has(nom(k)) || (!esMapa && !CLAVES_SALIDA.has(nom(k)))) throw new RechazoProcesador("verificacion")
          pila.push(x)
        }
        continue
      }
      if (v instanceof PDFArray) for (const x of v.asArray()) pila.push(x)
    }
  }
  if (ver.getPageCount() !== cantidadPaginas) throw new RechazoProcesador("verificacion")
  return { tipo: "pdf", mimeType: "application/pdf", paginas: cantidadPaginas, bytes: salida, medidos }
}
