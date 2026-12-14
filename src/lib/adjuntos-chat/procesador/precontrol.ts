// T7-F19-C3-A1 (H3, diseño §13.9): precontrol obligatorio ANTES de PDFDocument.load.
// @cantoo/pdf-lib, al cargar, decodifica sin tope los flujos de nivel superior con /Type /ObjStm o /XRef. Este paso
// los encuentra con el analizador público de la misma biblioteca (mismos límites de flujo que la carga) y los mide con
// zlib nativo y maxOutputLength: una bomba se corta durante la descompresión, antes de que la biblioteca la toque.
// Política (lista positiva, cierre ante la duda):
// - candidato: flujo con /Type ObjStm, XRef o indirecto (la carga podría resolverlo);
// - filtros de un candidato: ninguno o un único /FlateDecode directo; cualquier otro, rechazo;
// - medición con la cabecera zlib que exige la biblioteca; si zlib no lo decodifica entero, rechazo;
// - sublímite de carga (8 MB) dentro del presupuesto total compartido con la copia (50 MB);
// - /N de un ObjStm, número directo dentro del límite de objetos.
import { constants, inflateRawSync } from "node:zlib"
import { PDFArray, PDFContext, PDFName, PDFNumber, PDFObjectParser, PDFRawStream, PDFRef } from "@cantoo/pdf-lib"
import { LIMITES_PROCESADOR, RechazoProcesador } from "./limites"

// Encabezado de objeto indirecto tal como lo acepta la biblioteca: entero, espacios o comentarios, entero, espacios o
// comentarios opcionales y "obj".
const ENCABEZADO = /\d+(?:[\0\t\n\f\r ]|%[^\r\n]*)+\d+(?:[\0\t\n\f\r ]|%[^\r\n]*)*obj/g

export type Presupuesto = { restante: number }
export type FlujoMedido = { tipo: string; contenido: Uint8Array; bytes: number }

/** Infla un flujo zlib con tope de salida; devuelve el tamaño decodificado. */
export function inflarAcotado(datos: Uint8Array, tope: number): number {
  if (datos.length < 2) throw new RechazoProcesador("flujo_corrupto")
  const cmf = datos[0]
  const flg = datos[1]
  // Misma validación de cabecera que FlateStream (pdf.js) en la biblioteca.
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) + flg) % 31 !== 0 || (flg & 0x20) !== 0) {
    throw new RechazoProcesador("flujo_corrupto")
  }
  try {
    // Sin la suma adler32, que la biblioteca tampoco verifica.
    return inflateRawSync(datos.subarray(2), { maxOutputLength: Math.max(0, tope) + 1, finishFlush: constants.Z_SYNC_FLUSH }).length
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "ERR_BUFFER_TOO_LARGE") throw new RechazoProcesador("descompresion")
    throw new RechazoProcesador("flujo_corrupto")
  }
}

type AnalizadorConPosicion = { bytes: { offset(): number } }

/**
 * Mide todo flujo que la carga decodificaría y descuenta su tamaño del presupuesto. Lanza RechazoProcesador si un
 * candidato excede el presupuesto o el sublímite de carga, usa un filtro no admitido o no se puede decodificar.
 */
export function precontrolarFlujos(bytes: Uint8Array, presupuesto: Presupuesto): FlujoMedido[] {
  const L = LIMITES_PROCESADOR
  const OBJSTM = PDFName.of("ObjStm")
  const XREF = PDFName.of("XRef")
  const FLATE = PDFName.of("FlateDecode")
  const texto = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("latin1")
  const ctx = PDFContext.create()
  const medidos: FlujoMedido[] = []
  let encabezados = 0
  let fin = 0
  let carga = 0
  const re = new RegExp(ENCABEZADO.source, "g")
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    if (m.index < fin) {
      // Encabezado dentro de un objeto ya analizado (por ejemplo, datos de un flujo): la carga tampoco lo ve.
      re.lastIndex = fin
      continue
    }
    if (++encabezados > 2 * L.objetos) throw new RechazoProcesador("objetos")
    const inicio = m.index + m[0].length
    const analizador = PDFObjectParser.forBytes(bytes.subarray(inicio), ctx)
    let obj: unknown
    try {
      obj = analizador.parseObject()
    } catch {
      // Si la carga llega a este objeto, también falla (throwOnInvalidObject) y el PDF se rechaza.
      continue
    }
    fin = inicio + (analizador as unknown as AnalizadorConPosicion).bytes.offset()
    re.lastIndex = fin
    if (!(obj instanceof PDFRawStream)) continue
    const tipo = obj.dict.get(PDFName.of("Type"))
    if (tipo !== OBJSTM && tipo !== XREF && !(tipo instanceof PDFRef)) continue
    const filtro = obj.dict.get(PDFName.of("Filter"))
    let n: number
    if (filtro === undefined) n = obj.contents.length
    else if (filtro === FLATE || (filtro instanceof PDFArray && filtro.size() === 1 && filtro.get(0) === FLATE)) {
      n = inflarAcotado(obj.contents, Math.min(presupuesto.restante, L.descompresionCarga - carga))
    } else throw new RechazoProcesador("filtro_no_admitido")
    if (n > presupuesto.restante) throw new RechazoProcesador("descompresion")
    carga += n
    if (carga > L.descompresionCarga) throw new RechazoProcesador("descompresion")
    if (tipo === OBJSTM) {
      const N = obj.dict.get(PDFName.of("N"))
      if (!(N instanceof PDFNumber) || N.asNumber() < 0 || N.asNumber() > L.objetos) throw new RechazoProcesador("objetos")
    }
    presupuesto.restante -= n
    medidos.push({ tipo: tipo instanceof PDFName ? tipo.asString() : "ref", contenido: obj.contents, bytes: n })
  }
  return medidos
}
