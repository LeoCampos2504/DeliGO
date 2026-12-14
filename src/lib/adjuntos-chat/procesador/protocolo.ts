// T7-F19-C3-A1: tramas entre el padre y el hijo por stdin/stdout. Sin archivos ni red.
// Pedido:    [u32 LE largo][bytes]
// Respuesta: [u32 LE largo JSON][JSON][u32 LE largo binario][binario]

export function tramaPedido(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + bytes.length)
  new DataView(out.buffer).setUint32(0, bytes.length, true)
  out.set(bytes, 4)
  return out
}

export function tramaRespuesta(json: unknown, binario: Uint8Array): Uint8Array {
  const j = new TextEncoder().encode(JSON.stringify(json))
  const out = new Uint8Array(8 + j.length + binario.length)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, j.length, true)
  out.set(j, 4)
  dv.setUint32(4 + j.length, binario.length, true)
  out.set(binario, 8 + j.length)
  return out
}

/** Lector incremental de un flujo de bytes: entrega exactamente `n` bytes o null al terminar el flujo. */
export class LectorTramas {
  private partes: Uint8Array[] = []
  private disponible = 0
  private terminado = false
  private esperando: (() => void) | null = null

  empujar(trozo: Uint8Array): void {
    this.partes.push(trozo)
    this.disponible += trozo.length
    this.esperando?.()
  }

  cerrar(): void {
    this.terminado = true
    this.esperando?.()
  }

  async leer(n: number): Promise<Uint8Array | null> {
    while (this.disponible < n) {
      if (this.terminado) return null
      await new Promise<void>((resolve) => (this.esperando = resolve))
      this.esperando = null
    }
    const out = new Uint8Array(n)
    let off = 0
    while (off < n) {
      const p = this.partes[0]
      const tomar = Math.min(p.length, n - off)
      out.set(p.subarray(0, tomar), off)
      off += tomar
      if (tomar === p.length) this.partes.shift()
      else this.partes[0] = p.subarray(tomar)
    }
    this.disponible -= n
    return out
  }

  async leerU32(): Promise<number | null> {
    const b = await this.leer(4)
    return b ? new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true) : null
  }
}
