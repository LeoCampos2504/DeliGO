// T7-F5 — enlace y QR de mesa: formato único, QR que codifica el enlace, regla P0-B, regresión del dueño y
// contratos estáticos (sin mutaciones, sin slug del cliente, sin coordenadas en la respuesta). Sin base ni red.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import QRCode from "qrcode"
import {
  estadoEnlacesMesa,
  generarQrMesaDataUrl,
  MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO,
  nombreArchivoQrMesa,
  QR_MESA_OPCIONES,
  qrMesasDisponible,
  rutaEnlaceMesa,
  urlEnlaceMesa,
} from "./mesa-enlace"

/** Fuente sin líneas de comentario (los contratos no deben acertar por un comentario). */
const fuente = (rel: string) =>
  readFileSync(resolve(process.cwd(), rel), "utf8")
    .split(/\r?\n/)
    .filter((linea) => {
      const t = linea.trim()
      return !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*") && !t.startsWith("{/*")
    })
    .join("\n")

/** Texto que codifica realmente un QR (concatenación de sus segmentos de datos). */
function textoCodificado(url: string): string {
  const qr = QRCode.create(url, {}) as unknown as { segments: Array<{ data: Uint8Array | string }> }
  return qr.segments
    .map((s) => (typeof s.data === "string" ? s.data : Buffer.from(s.data).toString("utf8")))
    .join("")
}

describe("T7-F5 — enlace de mesa", () => {
  test("formato vigente /n/{slug}?mesa={numero}, idéntico al que usaba el dueño", () => {
    const slug = "la-esquina-123"
    const legacy = (origin: string, s: string, n: number) => `${origin}/n/${s}?mesa=${n}` // plantilla previa a T7-F5
    for (const numero of [1, 7, 12, 150]) {
      expect(rutaEnlaceMesa(slug, numero)).toBe(`/n/${slug}?mesa=${numero}`)
      expect(urlEnlaceMesa("https://deligo.ar", rutaEnlaceMesa(slug, numero))).toBe(legacy("https://deligo.ar", slug, numero))
    }
  })

  test("negocio y mesa distintos dan enlaces distintos (sin cruces)", () => {
    expect(rutaEnlaceMesa("negocio-a", 3)).not.toBe(rutaEnlaceMesa("negocio-b", 3))
    expect(rutaEnlaceMesa("negocio-a", 3)).not.toBe(rutaEnlaceMesa("negocio-a", 4))
  })

  test("el QR codifica exactamente el enlace de la mesa", async () => {
    const url = urlEnlaceMesa("https://deligo.ar", rutaEnlaceMesa("la-esquina", 9))
    expect(textoCodificado(url)).toBe(url)
    // generarQrMesaDataUrl produce el mismo PNG que QRCode con las opciones del dueño (determinista).
    const esperado = await QRCode.toDataURL(url, { width: 300, margin: 2, color: { dark: "#000000", light: "#ffffff" } })
    expect(await generarQrMesaDataUrl(url)).toBe(esperado)
    expect(esperado.startsWith("data:image/png;base64,")).toBe(true)
    expect(QR_MESA_OPCIONES).toEqual({ width: 300, margin: 2, color: { dark: "#000000", light: "#ffffff" } })
  })

  test("nombre del archivo descargado: el mismo que el dueño", () => {
    expect(nombreArchivoQrMesa(5)).toBe("mesa-5-qr.png")
  })
})

describe("T7-F5 — P0-B: QR sólo con la ubicación del local confirmada", () => {
  test("calibrada → disponible", () => {
    expect(qrMesasDisponible({ lat: -34.6, lng: -58.4, ubicacionCalibradaEn: new Date() })).toBe(true)
    expect(qrMesasDisponible({ lat: 0, lng: 0, ubicacionCalibradaEn: "2026-12-01T00:00:00.000Z" })).toBe(true)
  })
  test("sin calibrar, sin coordenadas o sin datos → no disponible", () => {
    expect(qrMesasDisponible({ lat: -34.6, lng: -58.4, ubicacionCalibradaEn: null })).toBe(false)
    expect(qrMesasDisponible({ lat: null, lng: -58.4, ubicacionCalibradaEn: new Date() })).toBe(false)
    expect(qrMesasDisponible({ lat: -34.6, lng: null, ubicacionCalibradaEn: new Date() })).toBe(false)
    expect(qrMesasDisponible({ lat: undefined, lng: undefined, ubicacionCalibradaEn: undefined })).toBe(false)
    expect(qrMesasDisponible(null)).toBe(false)
    expect(qrMesasDisponible(undefined)).toBe(false)
  })
})

describe("F-T7-12 — P0-B unificada para el dueño (estado de QR y «Link»)", () => {
  const calibrado = { lat: -34.6, lng: -58.4, ubicacionCalibradaEn: "2026-11-01T10:00:00.000Z" }

  test("mientras carga la configuración no se habilita nada, aunque ya hubiera datos", () => {
    expect(estadoEnlacesMesa(calibrado, true)).toBe("cargando")
    expect(estadoEnlacesMesa(undefined, true)).toBe("cargando")
  })

  test("sin ubicación confirmada → sin_ubicacion (mismos casos que la regla compartida)", () => {
    expect(estadoEnlacesMesa({ lat: -34.6, lng: -58.4, ubicacionCalibradaEn: null }, false)).toBe("sin_ubicacion")
    expect(estadoEnlacesMesa({ lat: null, lng: -58.4, ubicacionCalibradaEn: "2026-11-01" }, false)).toBe("sin_ubicacion")
    expect(estadoEnlacesMesa({ lat: -34.6, lng: null, ubicacionCalibradaEn: "2026-11-01" }, false)).toBe("sin_ubicacion")
    expect(estadoEnlacesMesa(null, false)).toBe("sin_ubicacion")
    expect(estadoEnlacesMesa(undefined, false)).toBe("sin_ubicacion")
  })

  test("con ubicación confirmada → disponible, y coincide siempre con qrMesasDisponible (una sola regla)", () => {
    expect(estadoEnlacesMesa(calibrado, false)).toBe("disponible")
    for (const u of [calibrado, { ...calibrado, lat: null }, { ...calibrado, ubicacionCalibradaEn: null }, null]) {
      expect(estadoEnlacesMesa(u, false) === "disponible").toBe(qrMesasDisponible(u))
    }
  })

  test("el aviso explica qué falta y dónde se habilita", () => {
    expect(MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO).toContain("copiar el enlace")
    expect(MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO).toContain("QR")
    expect(MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO).toContain("Config")
    expect(MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO).toContain("Confirmar ubicación del local")
  })

  test("el helper documenta que es un control de interfaz y no impide escribir la URL pública", () => {
    const lib = readFileSync(resolve(process.cwd(), "src/lib/mesa-enlace.ts"), "utf8")
    expect(lib).toContain("es un control de la INTERFAZ")
    expect(lib).toContain("NO impide por sí sola un pedido remoto")
  })
})

describe("T7-F5 / F-T7-12 — regresión del dueño (salon-tab.tsx)", () => {
  const owner = fuente("src/components/business/salon-tab.tsx")
  const verificar = owner.slice(owner.indexOf("const verificarEnlacesMesa = useCallback"), owner.indexOf("const generateQR = useCallback"))

  test("el dueño no duplica la regla: usa estadoEnlacesMesa y nunca mira lat/lng/calibración por su cuenta", () => {
    expect(owner).toContain("const enlacesMesa = estadoEnlacesMesa(negocioConfig, negocioConfigLoading)")
    expect(owner).not.toContain("qrMesasDisponible(")
    expect(owner).not.toMatch(/negocioConfig\??\.(lat|lng|ubicacionCalibradaEn)/)
    expect(verificar).toContain('if (enlacesMesa === "cargando") {')
    expect(verificar).toContain('if (enlacesMesa === "sin_ubicacion") {')
    expect(verificar).toContain("toast.error(MENSAJE_ENLACE_MESA_SIN_UBICACION_DUENO)")
  })

  test("el QR del dueño sigue bloqueado por P0-B antes de generar", () => {
    const gen = owner.slice(owner.indexOf("const generateQR = useCallback"), owner.indexOf("const downloadQR"))
    expect(gen).toContain("if (!verificarEnlacesMesa()) return")
    expect(gen.indexOf("verificarEnlacesMesa()")).toBeLessThan(gen.indexOf("generarQrMesaDataUrl(url)"))
    expect(gen).toContain("urlEnlaceMesa(window.location.origin, rutaEnlaceMesa(negocio.slug, mesa.numero))")
  })

  test("F-T7-12: copiar el enlace del dueño exige la MISMA regla antes de tocar el portapapeles, con el mismo formato", () => {
    const copy = owner.slice(owner.indexOf("const copyMesaLink = async"), owner.indexOf("const openMesaDetail"))
    expect(copy).toContain("if (!verificarEnlacesMesa()) return")
    expect(copy.indexOf("verificarEnlacesMesa()")).toBeLessThan(copy.indexOf("navigator.clipboard.writeText(url)"))
    expect(copy.indexOf("verificarEnlacesMesa()")).toBeLessThan(copy.indexOf("urlEnlaceMesa("))
    expect(copy).toContain("urlEnlaceMesa(window.location.origin, rutaEnlaceMesa(negocio.slug, mesaNumero))")
  })

  test("el detalle de la mesa muestra el aviso sólo con la configuración cargada y sin ubicación", () => {
    expect(owner).toContain('enlacesMesaBloqueados={enlacesMesa === "sin_ubicacion"}')
    expect(owner).toContain("{enlacesMesaBloqueados && (")
    expect(owner).toContain('data-testid="mesa-enlace-bloqueado-dueno"')
  })

  test("el gate no toca mesas, ocupaciones, pedidos ni GPS: verificarEnlacesMesa sólo lee el estado y avisa", () => {
    expect(verificar).not.toMatch(/fetch\(|mutate|setQueryData|invalidateQueries|geolocation/)
  })

  test("la descarga del dueño conserva el nombre de archivo", () => {
    expect(owner).toContain("link.download = nombreArchivoQrMesa(qrModalMesa.numero)")
  })
})

describe("T7-F5 — contratos de Terminal y cuenta personal", () => {
  const terminal = fuente("src/app/api/operaciones/salon/panel/route.ts")
  const personal = fuente("src/app/api/operativo/salon/panel/[slug]/route.ts")
  const dialogo = fuente("src/components/operativo/mesa-enlace-qr-dialog.tsx")

  test("Terminal: autoridad salon.ver, slug del contexto seguro, enlace sólo si P0-B lo permite", () => {
    expect(terminal).toContain('requireOperacionesScope(req, "salon.ver")')
    expect(terminal).toContain("rutaEnlaceMesa(auth.context.negocio.slug, m.numero)")
    expect(terminal).toContain("enlace: qrDisponible ? rutaEnlaceMesa(")
    expect(terminal).not.toMatch(/searchParams|req\.json|formData/)
    expect(terminal).not.toContain("resolveOperativoAreaForSlug")
  })

  test("Personal: sesión operativa y área salon, slug del negocio resuelto (no del parámetro)", () => {
    expect(personal).toContain('resolveOperativoAreaForSlug(req, slug, "salon")')
    expect(personal).toContain("rutaEnlaceMesa(auth.negocio.slug, mesa.numero)")
    expect(personal).not.toContain("rutaEnlaceMesa(slug")
    expect(personal).not.toContain("requireOperacionesScope")
  })

  test("ninguna respuesta expone coordenadas ni la fecha de calibración", () => {
    for (const src of [terminal, personal]) {
      // Desde la respuesta exitosa (después de consultar la ubicación) hasta el final.
      const respuesta = src.slice(src.indexOf("ok: true,"))
      expect(src.indexOf("ok: true,")).toBeGreaterThan(src.indexOf("qrMesasDisponible(ubicacionLocal)"))
      expect(/\blat\b|\blng\b|ubicacionCalibradaEn|ubicacionLocal/.test(respuesta)).toBe(false)
      expect(src).toContain("enlacesMesa: { disponible: qrDisponible }")
    }
  })

  test("sólo lectura: los paneles no escriben y sólo listan mesas activas del negocio", () => {
    for (const src of [terminal, personal]) {
      expect(/db\.\w+\.(create|update|upsert|delete|deleteMany|updateMany|createMany)\(|\$executeRaw|\$queryRaw|\$transaction/.test(src)).toBe(false)
      expect(src).toContain("where: { negocioId, activa: true }")
      expect(src).toContain("export async function GET(")
      expect(src).not.toMatch(/export async function (POST|PUT|PATCH|DELETE)/)
    }
  })

  test("el diálogo no llama APIs ni toca ocupaciones, pedidos o mesas, y respeta el enlace null (P0-B)", () => {
    expect(dialogo).not.toMatch(/fetch\(|\/api\//)
    expect(dialogo).not.toMatch(/ocupacion|pedido/i)
    expect(dialogo).toContain("enlace && typeof window !== \"undefined\" ? urlEnlaceMesa(window.location.origin, enlace) : null")
    expect(dialogo).toContain("MENSAJE_QR_SIN_UBICACION")
    expect(dialogo).toContain("navigator.share")
    expect(dialogo).toContain("copiarTexto(url)")
  })

  test("las dos pantallas usan el diálogo compartido con el enlace del servidor", () => {
    const pTerminal = fuente("src/app/operaciones/salon/page.tsx")
    const pPersonal = fuente("src/app/operaciones/mi-panel/[slug]/salon/page.tsx")
    // key = mesa: al cambiar de mesa el diálogo se monta de nuevo y no conserva el QR anterior.
    expect(pTerminal).toContain("<MesaEnlaceQrDialog key={selectedMesaObj.id} mesa={selectedMesaObj} enlace={selectedMesaObj.enlace ?? null}")
    expect(pPersonal).toContain("<MesaEnlaceQrDialog key={mesa.id} mesa={mesa} enlace={mesa.enlace ?? null}")
    for (const src of [pTerminal, pPersonal]) {
      expect(src).not.toMatch(/\/n\/\$\{/) // ninguna pantalla arma el enlace con un slug propio
    }
  })
})
