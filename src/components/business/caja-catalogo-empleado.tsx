"use client"

// ============================================
// Catálogo — «Productos» del empleado (celular primero)
// ============================================
// Sólo con permiso de catálogo VIGENTE otorgado por el dueño (el servidor lo verifica en cada operación: vencido o
// revocado, rechaza aunque esta pestaña siga abierta). Muestra y envía únicamente los campos permitidos; precios y
// costos son permisos aparte. Nunca stock ni dinero. Proveedores: misma relación que la ficha del proveedor.
// T7-F4: foto con el mismo ImageUpload del dueño (subida con la autoridad del empleado), categoría con búsqueda y
// creación sin duplicados, código de barras con el mismo BarcodeField (cámara, lector USB/Bluetooth o a mano) para el
// producto y cada variante, variantes nuevas sobre productos existentes y miniaturas en la lista.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Plus, Search, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ProveedoresDelProducto } from "@/components/business/producto-proveedores"
import { ImageUpload } from "@/components/shared/image-upload"
import { BarcodeField } from "@/components/business/barcode-scanner"
import { CategoriaSelector } from "@/components/business/categoria-selector"
import { ProductoMiniatura } from "@/components/business/caja-producto-miniatura"
import { UNIDADES_MEDIDA } from "@/lib/inventario"
import { mergeManagedCategories, SIN_CATEGORIA } from "@/lib/category-normalization"
import { baseCatalogo, clavePendiente } from "@/lib/catalogo-pendientes"

type Permisos = { vigente: boolean; hasta: string | null; crear: boolean; editar: boolean; proveedores: boolean; precios: boolean; costos: boolean; importar: boolean; stockInicial?: boolean }
type Variante = { id: string; nombre: string; precio: number; codigoBarras: string | null; activo: boolean }
type Producto = { id: string; nombre: string; categoria: string; codigoBarras: string | null; marca: string | null; unidadMedida: string; imagenUrl: string | null; precio: number; costo?: number | null; variantes: Variante[] }
// T7-F4: stock inicial sólo en filas NUEVAS (producto nuevo o variante nueva) y con el permiso «Cargar stock inicial».
type FilaVariante = { id?: string; nombre: string; codigoBarras: string; precio: string; controlStock: boolean; stockCantidad: string; stockMinimo: string }
type Form = { nombre: string; categoria: string; codigoBarras: string; marca: string; unidadMedida: string; imagenUrl: string; precio: string; costo: string; variantes: FilaVariante[]; controlStock: boolean; stockCantidad: string; stockMinimo: string }
const PADDING_INFERIOR = "calc(max(7rem, var(--deligo-install-prompt-h, 0px) + 1rem) + env(safe-area-inset-bottom, 0px))"
const SEL = "h-11 w-full rounded-xl border border-input bg-background px-3 text-sm"
const num = (t: string) => { const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : NaN }
const filaNueva = (): FilaVariante => ({ nombre: "", codigoBarras: "", precio: "", controlStock: false, stockCantidad: "", stockMinimo: "" })
const vacio = (categoria: string = SIN_CATEGORIA): Form => ({ nombre: "", categoria, codigoBarras: "", marca: "", unidadMedida: "unidad", imagenUrl: "", precio: "", costo: "", variantes: [], controlStock: false, stockCantidad: "", stockMinimo: "" })
const deProducto = (p: Producto): Form => ({ nombre: p.nombre, categoria: p.categoria, codigoBarras: p.codigoBarras ?? "", marca: p.marca ?? "", unidadMedida: p.unidadMedida, imagenUrl: p.imagenUrl ?? "", precio: p.precio > 0 ? String(p.precio).replace(".", ",") : "", costo: p.costo != null ? String(p.costo).replace(".", ",") : "", variantes: p.variantes.map((v) => ({ id: v.id, nombre: v.nombre, codigoBarras: v.codigoBarras ?? "", precio: v.precio > 0 ? String(v.precio).replace(".", ",") : "", controlStock: false, stockCantidad: "", stockMinimo: "" })), controlStock: false, stockCantidad: "", stockMinimo: "" })
/** Stock inicial a enviar de una fila nueva con control de stock (vacío cuenta como 0). */
const stockDe = (cantidad: string, minimo: string) => ({ cantidad: cantidad.trim() ? num(cantidad) : 0, stockMinimo: minimo.trim() ? num(minimo) : 0 })
// ---------- T7-F4: altas con resultado incierto ----------
// Cada alta (producto o variantes nuevas) viaja con una clave. Antes de enviarla se guarda en el navegador como
// «pendiente» (sobrevive a recargas y a cerrar el formulario), separada por negocio y por operador (en la terminal
// compartida otro responsable nunca reenvía la de otro). Si la respuesta no llega o es 5xx el resultado es INCIERTO y
// queda pendiente: reintentar el mismo contenido reusa la clave (el servidor no duplica) y, si el contenido cambió,
// primero se confirma la anterior; nunca se genera en silencio una operación nueva mientras otra no tiene resultado.
type Pendiente = { url: string; metodo: "POST" | "PUT"; body: Record<string, unknown>; contenido: string; clave: string; nombre: string }
type RespuestaAlta = { ok?: boolean; error?: string; producto?: { id: string }; sinPrecio?: boolean; repetido?: boolean }
// sin_acceso (401/403): la solicitud no se pudo evaluar con esta sesión/permiso → NO prueba que el envío anterior no se
// haya guardado; se reconcilia consultando el estado del alta.
type Envio = { tipo: "ok"; j: RespuestaAlta } | { tipo: "rechazado"; j: RespuestaAlta } | { tipo: "sin_acceso"; j: RespuestaAlta } | { tipo: "incierto" }
type Resolucion = { tipo: "guardado"; productoId?: string } | { tipo: "no_guardado"; error: string } | { tipo: "incierto"; motivo: string }
function leerPendiente(k: string): Pendiente | null {
  try { const v = JSON.parse(window.localStorage.getItem(k) ?? "null") as Pendiente | null; return v && typeof v.clave === "string" && typeof v.contenido === "string" ? v : null } catch { return null }
}
function escribirPendiente(k: string, p: Pendiente | null) {
  try { if (p) window.localStorage.setItem(k, JSON.stringify(p)); else window.localStorage.removeItem(k) } catch { /* sin almacenamiento: queda la protección del servidor */ }
}
async function enviarAlta(p: Pick<Pendiente, "url" | "metodo" | "body">): Promise<Envio> {
  const r = await fetch(p.url, { method: p.metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(p.body) }).catch(() => null)
  if (!r || r.status >= 500) return { tipo: "incierto" }
  const j = (await r.json().catch(() => null)) as RespuestaAlta | null
  if (r.status === 401 || r.status === 403) return { tipo: "sin_acceso", j: j ?? {} }
  if (!j) return r.ok ? { tipo: "incierto" } : { tipo: "rechazado", j: {} }
  return r.ok && j.ok ? { tipo: "ok", j } : { tipo: "rechazado", j }
}
/** Estado de un alta propia en el servidor (sólo lectura, sin permiso de catálogo vigente). */
async function consultarAlta(base: string, clave: string): Promise<{ estado: "REGISTRADA"; productoId: string } | { estado: "NO_REGISTRADA" } | { estado: "DESCONOCIDO" }> {
  const r = await fetch(`${base}/altas/${encodeURIComponent(clave)}`, { cache: "no-store" }).catch(() => null)
  if (!r || !r.ok) return { estado: "DESCONOCIDO" }
  const j = (await r.json().catch(() => null)) as { estado?: string; productoId?: string } | null
  if (j?.estado === "REGISTRADA" && typeof j.productoId === "string") return { estado: "REGISTRADA", productoId: j.productoId }
  return j?.estado === "NO_REGISTRADA" ? { estado: "NO_REGISTRADA" } : { estado: "DESCONOCIDO" }
}
/**
 * Resultado real de un alta pendiente: primero se consulta si quedó registrada (aunque el permiso haya vencido); si no
 * consta, se reenvía con SU clave. Nunca se afirma que no se guardó sin evidencia: sin acceso o sin respuesta queda
 * INCIERTO y el pendiente se conserva.
 */
async function resolverPendiente(base: string, p: Pendiente): Promise<Resolucion> {
  const estado = await consultarAlta(base, p.clave)
  if (estado.estado === "REGISTRADA") return { tipo: "guardado", productoId: estado.productoId }
  if (estado.estado === "DESCONOCIDO") return { tipo: "incierto", motivo: "No se pudo verificar si se guardó (sesión, conexión o servidor)." }
  const r = await enviarAlta(p)
  if (r.tipo === "ok") return { tipo: "guardado", productoId: r.j.producto?.id }
  if (r.tipo === "incierto") return { tipo: "incierto", motivo: "No se pudo confirmar (conexión o servidor)." }
  if (r.tipo === "sin_acceso") return { tipo: "incierto", motivo: "No consta guardado y ahora no tenés acceso o permiso para guardarlo." }
  return { tipo: "no_guardado", error: r.j.error ?? "fue rechazado" }
}
const AVISO_DESCARTE = "Si lo descartás, revisá el catálogo antes de volver a cargarlo: podría haberse guardado."

// T7-F2: componente compartido por la página personal y la terminal de Caja (mismo comportamiento).
export function CatalogoEmpleado({ slug, volverHref, importarHref, onSinSesion }: { slug: string; volverHref: string; importarHref: string; onSinSesion: () => void }) {
  const base = baseCatalogo(slug)
  const [datos, setDatos] = useState<{ operadorId?: string; permisos: Permisos; productos: Producto[]; categorias: string[] } | null>(null)
  const [versionForm, setVersionForm] = useState(0)
  const [refrescoPendiente, setRefrescoPendiente] = useState(0)
  const [confirmando, setConfirmando] = useState(false)
  const [busca, setBusca] = useState("")
  const [ver, setVer] = useState(30)
  const [modo, setModo] = useState<{ tipo: "lista" } | { tipo: "nuevo"; n: number; categoria?: string } | { tipo: "editar"; id: string }>({ tipo: "lista" })
  const [aviso, setAviso] = useState<string | null>(null)

  // T7-F4: categorías usadas en esta pantalla; se suman a las del servidor (sin equivalentes repetidas) para que la
  // recién creada esté disponible al instante aunque la lista del servidor todavía no la traiga.
  const recordadas = useRef<string[]>([])
  const cargar = useCallback(async () => {
    const r = await fetch(base, { cache: "no-store" })
    if (r.status === 401) return onSinSesion()
    const j = await r.json().catch(() => null)
    if (j?.ok) setDatos({ ...j, categorias: mergeManagedCategories(j.categorias ?? [], recordadas.current) })
  }, [base, onSinSesion])
  useEffect(() => { let v = true; void Promise.resolve().then(() => { if (v) void cargar() }); return () => { v = false } }, [cargar])

  const p = datos?.permisos
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return (datos?.productos ?? []).filter((x) => !t || `${x.nombre} ${x.categoria} ${x.codigoBarras ?? ""} ${x.marca ?? ""} ${x.variantes.map((v) => `${v.nombre} ${v.codigoBarras ?? ""}`).join(" ")}`.toLowerCase().includes(t))
  }, [datos, busca])
  const editando = modo.tipo === "editar" ? datos?.productos.find((x) => x.id === modo.id) ?? null : null
  const kp = clavePendiente(base, datos?.operadorId ?? "operador")
  // refrescoPendiente fuerza volver a leer el almacenamiento del navegador.
  const pendiente = useMemo(() => (datos ? leerPendiente(kp) : null), [datos, kp, refrescoPendiente])
  const confirmarPendiente = async () => {
    if (!pendiente) return
    setConfirmando(true)
    const r = await resolverPendiente(base, pendiente)
    setConfirmando(false)
    if (r.tipo === "incierto") return setAviso(`Todavía no se sabe si «${pendiente.nombre}» se guardó. ${r.motivo} Queda pendiente: volvé a tocar «Confirmar» más tarde (no se va a duplicar). ${AVISO_DESCARTE}`)
    escribirPendiente(kp, null)
    setRefrescoPendiente((n) => n + 1)
    setAviso(r.tipo === "guardado" ? `«${pendiente.nombre}» quedó guardado (no se duplicó).` : `«${pendiente.nombre}» no se había guardado: ${r.error}.`)
    await cargar()
  }
  // T7-F4: tras guardar, la categoría usada queda disponible al instante para el producto siguiente (además de
  // recargar el catálogo del servidor, que es la autoridad).
  const recordarCategoria = (categoria: string) => {
    if (categoria === SIN_CATEGORIA) return
    recordadas.current = mergeManagedCategories(recordadas.current, [categoria])
    setDatos((d) => (d ? { ...d, categorias: mergeManagedCategories(d.categorias, [categoria]) } : d))
  }

  return (
    <main className="min-h-screen bg-background" style={{ paddingBottom: PADDING_INFERIOR }}>
      <div className="mx-auto w-full max-w-3xl space-y-3 p-3 sm:p-4">
        <header className="flex items-center gap-2">
          <Button asChild variant="ghost" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label="Volver a la Caja">
            <Link href={volverHref}><ArrowLeft className="h-5 w-5" /></Link>
          </Button>
          <p className="text-sm font-bold">Productos</p>
        </header>
        {/* T7-F4: el aviso y el guardado sin confirmar del PROPIO operador se muestran aunque el permiso haya vencido
            (consultar o reenviar esa misma operación usa la autoridad del servidor; no muestra el catálogo ni habilita
            operaciones nuevas). */}
        {datos && aviso && <p role="status" className="rounded-xl bg-emerald-50 p-2 text-sm text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100">{aviso}</p>}
        {datos && pendiente && modo.tipo === "lista" && (
          <div role="alert" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="alta-pendiente">
            <p>Hay un guardado sin confirmar: «{pendiente.nombre}». Confirmalo antes de seguir (no se va a duplicar).</p>
            <p className="text-xs">{AVISO_DESCARTE}</p>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11 rounded-xl" disabled={confirmando} onClick={() => void confirmarPendiente()}>{confirmando ? "Confirmando…" : "Confirmar ahora"}</Button>
              <Button variant="ghost" className="min-h-11 rounded-xl" disabled={confirmando} onClick={() => { escribirPendiente(kp, null); setRefrescoPendiente((n) => n + 1); setAviso(`Descartado. Revisá el catálogo antes de volver a cargar «${pendiente.nombre}»: podría haberse guardado.`) }}>Descartar</Button>
            </div>
          </div>
        )}
        {!datos ? <p className="text-sm text-muted-foreground">Cargando…</p> : !p?.vigente ? (
          <p className="rounded-xl border p-3 text-sm" role="status">No tenés un permiso vigente para cargar productos. Pedíselo al dueño.</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground" data-testid="permiso-vigente">Permiso hasta {new Date(p.hasta!).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })} · {[p.crear && "crear", p.editar && "editar", p.proveedores && "proveedores", p.precios && "precios", p.costos && "costos", p.importar && "importar"].filter(Boolean).join(" · ")}</p>
            {modo.tipo === "lista" && (
              <>
                <div className="flex gap-2">
                  <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setVer(30) }} placeholder="Buscar por nombre, código o marca…" className="min-h-11 rounded-xl pl-9" aria-label="Buscar producto" /></div>
                  {p.crear && <Button className="min-h-11 rounded-xl" onClick={() => { setAviso(null); setModo({ tipo: "nuevo", n: Date.now() }) }}><Plus className="mr-1 h-4 w-4" />Nuevo</Button>}
                  {p.importar && <Button asChild variant="outline" className="min-h-11 rounded-xl"><Link href={importarHref}><Upload className="mr-1 h-4 w-4" />Importar</Link></Button>}
                </div>
                <ul className="space-y-1" aria-label="Productos">
                  {lista.slice(0, ver).map((x) => (
                    <li key={x.id}><button type="button" onClick={() => { setAviso(null); setModo({ tipo: "editar", id: x.id }) }} className="flex min-h-11 w-full items-center gap-2 rounded-xl border px-2 py-2 text-left text-sm hover:bg-muted/50">
                      <ProductoMiniatura src={x.imagenUrl} alt="" className="h-11 w-11 shrink-0 rounded-lg" iconClassName="h-4 w-4" />
                      <span className="min-w-0 flex-1 break-words"><span className="font-medium">{x.nombre}</span><span className="block text-xs text-muted-foreground">{x.categoria}{x.codigoBarras ? ` · ${x.codigoBarras}` : ""}{x.variantes.length ? ` · ${x.variantes.length} variantes` : ""}</span></span>
                      <span className="shrink-0 text-xs">{x.precio > 0 || x.variantes.some((v) => v.precio > 0) ? `$${(x.variantes.length ? Math.min(...x.variantes.map((v) => v.precio)) : x.precio).toLocaleString("es-AR")}` : <span className="text-amber-700 dark:text-amber-400">sin precio</span>}</span>
                    </button></li>
                  ))}
                </ul>
                {lista.length > ver && <Button variant="outline" className="min-h-11 w-full rounded-xl" onClick={() => setVer((v) => v + 30)}>Ver más ({lista.length - ver})</Button>}
              </>
            )}
            {modo.tipo === "nuevo" && p.proveedores && <p className="text-xs text-muted-foreground" data-testid="proveedores-despues-de-crear">Proveedores: al crear el producto se abre su ficha y ahí podés asociarlos.</p>}
            {/* «Crear y cargar otro»: formulario nuevo y limpio (foto, código, precios, stock y variantes) que conserva
                sólo la categoría elegida; se puede cambiar enseguida. */}
            {modo.tipo === "nuevo" && <FormProducto key={modo.n} base={base} clavePendiente={kp} permisos={p} categorias={datos.categorias} inicial={vacio(modo.categoria)} onCancelar={() => { setRefrescoPendiente((n) => n + 1); setModo({ tipo: "lista" }) }} onHecho={async (t, categoria, id) => { setAviso(t); recordarCategoria(categoria); setRefrescoPendiente((n) => n + 1); await cargar(); setModo(id ? { tipo: "editar", id } : { tipo: "lista" }) }} onOtro={async (t, categoria) => { setAviso(t); recordarCategoria(categoria); setRefrescoPendiente((n) => n + 1); await cargar(); setModo({ tipo: "nuevo", n: Date.now(), categoria }) }} />}
            {modo.tipo === "editar" && editando && (
              <>
                {/* Tras guardar, el formulario se vuelve a armar con los datos del servidor (las variantes recién
                    agregadas pasan a ser existentes, nunca se reenvían como nuevas). */}
                <FormProducto key={`${editando.id}:${versionForm}`} base={base} clavePendiente={kp} permisos={p} categorias={datos.categorias} inicial={deProducto(editando)} producto={editando} onCancelar={() => { setRefrescoPendiente((n) => n + 1); setModo({ tipo: "lista" }) }} onHecho={async (t, categoria) => { setAviso(t); recordarCategoria(categoria); setRefrescoPendiente((n) => n + 1); await cargar(); setVersionForm((v) => v + 1) }} />
                {(p.editar || p.proveedores)
                  ? <ProveedoresDelProducto productoId={editando.id} base={`${base}/productos/${editando.id}/proveedores`} puedeEditar={p.proveedores} />
                  : <p className="rounded-xl border p-2 text-xs text-muted-foreground" data-testid="proveedores-no-habilitado">Proveedores: tu permiso no incluye ver ni asociar proveedores.</p>}
              </>
            )}
          </>
        )}
      </div>
    </main>
  )
}

function FormProducto({ base, clavePendiente: kp, permisos: p, categorias, inicial, producto, onCancelar, onHecho, onOtro }: { base: string; clavePendiente: string; permisos: Permisos; categorias: string[]; inicial: Form; producto?: Producto; onCancelar: () => void; onHecho: (texto: string, categoria: string, id?: string) => void | Promise<void>; onOtro?: (texto: string, categoria: string) => void | Promise<void> }) {
  const [f, setF] = useState<Form>(inicial)
  const [estado, setEstado] = useState<{ enviando: boolean; error: string | null }>({ enviando: false, error: null })
  const [subiendo, setSubiendo] = useState(false)
  const editable = producto ? p.editar : p.crear
  const puedeStock = Boolean(p.stockInicial) && editable
  const existentes = producto?.variantes.length ?? 0
  const set = (k: keyof Form, v: string) => setF((x) => ({ ...x, [k]: v }))
  const setVariante = (i: number, cambio: Partial<FilaVariante>) => setF((x) => ({ ...x, variantes: x.variantes.map((y, j) => (j === i ? { ...y, ...cambio } : y)) }))
  const agregarVariante = () => setF((x) => ({ ...x, variantes: [...x.variantes, filaNueva()] }))
  const quitarVarianteNueva = (i: number) => setF((x) => ({ ...x, variantes: x.variantes.filter((_, j) => j !== i) }))
  const nuevaParaEnviar = (v: FilaVariante) => ({ nombre: v.nombre, codigoBarras: v.codigoBarras || null, ...(p.precios && v.precio.trim() ? { precio: num(v.precio) } : {}), ...(puedeStock && v.controlStock ? { stockInicial: stockDe(v.stockCantidad, v.stockMinimo) } : {}) })
  const guardar = async (otro = false) => {
    if (subiendo || estado.enviando) return
    setEstado({ enviando: true, error: null })
    let body: Record<string, unknown>
    if (!producto) {
      body = { nombre: f.nombre, categoria: f.categoria, codigoBarras: f.codigoBarras || null, marca: f.marca, unidadMedida: f.unidadMedida, imagenUrl: f.imagenUrl || null }
      if (p.precios && f.precio.trim() && !f.variantes.length) body.precio = num(f.precio)
      if (p.costos && f.costo.trim()) body.costo = num(f.costo)
      if (f.variantes.length) body.variantes = f.variantes.map(nuevaParaEnviar)
      else if (puedeStock && f.controlStock) body.stockInicial = stockDe(f.stockCantidad, f.stockMinimo)
    } else {
      // Sólo se envían los campos permitidos que cambiaron (el servidor rechaza cualquier otro).
      body = {}
      const ini = deProducto(producto)
      if (p.editar) for (const k of ["nombre", "categoria", "marca", "unidadMedida"] as const) if (f[k] !== ini[k]) body[k] = f[k]
      if (p.editar && f.codigoBarras !== ini.codigoBarras) body.codigoBarras = f.codigoBarras || null
      if (p.editar && f.imagenUrl !== ini.imagenUrl) body.imagenUrl = f.imagenUrl || null
      if (p.precios && !producto.variantes.length && f.precio !== ini.precio && f.precio.trim()) body.precio = num(f.precio)
      if (p.costos && f.costo !== ini.costo) body.costo = f.costo.trim() ? num(f.costo) : null
      const vs = f.variantes.slice(0, existentes).flatMap((v, i) => {
        const a = ini.variantes[i]; const d: Record<string, unknown> = {}
        if (p.editar && v.nombre !== a.nombre) d.nombre = v.nombre
        if (p.editar && v.codigoBarras !== a.codigoBarras) d.codigoBarras = v.codigoBarras || null
        if (p.precios && v.precio !== a.precio && v.precio.trim()) d.precio = num(v.precio)
        return Object.keys(d).length ? [{ id: v.id, ...d }] : []
      })
      if (vs.length) body.variantes = vs
      // T7-F4: variantes nuevas sobre un producto existente (con su propio stock inicial si corresponde).
      const nuevas = f.variantes.slice(existentes).map(nuevaParaEnviar)
      if (nuevas.length) body.variantesNuevas = nuevas
      if (!Object.keys(body).length) return setEstado({ enviando: false, error: "No hay cambios para guardar." })
    }
    const url = producto ? `${base}/productos/${producto.id}` : `${base}/productos`
    const metodo = producto ? "PUT" : "POST"
    const esAlta = !producto || "variantesNuevas" in body
    let j: RespuestaAlta
    if (esAlta) {
      const contenido = `${metodo} ${url} ${JSON.stringify(body)}`
      const previa = leerPendiente(kp)
      if (previa && previa.contenido !== contenido) {
        // Otra alta sin resultado conocido: se resuelve ESA antes de generar una operación nueva.
        const r0 = await resolverPendiente(base, previa)
        if (r0.tipo === "incierto") return setEstado({ enviando: false, error: `Todavía no se sabe si el guardado anterior («${previa.nombre}») se registró. ${r0.motivo} Volvé a intentar: no se va a duplicar.` })
        escribirPendiente(kp, null)
        if (r0.tipo === "guardado") {
          setEstado({ enviando: false, error: null })
          return onHecho(`El guardado anterior («${previa.nombre}») ya estaba registrado y no se duplicó. Revisá el producto y, si hace falta, volvé a aplicar los cambios que hiciste después.`, f.categoria, previa.metodo === "POST" ? r0.productoId : undefined)
        }
      }
      // Mismo contenido que el pendiente: MISMA clave (el servidor devuelve el resultado sin duplicar).
      const clave = previa && previa.contenido === contenido ? previa.clave : crypto.randomUUID()
      const pend: Pendiente = { url, metodo, body: { ...body, idempotencyKey: clave }, contenido, clave, nombre: producto?.nombre ?? f.nombre }
      escribirPendiente(kp, pend)
      const r = await enviarAlta(pend)
      if (r.tipo === "incierto") return setEstado({ enviando: false, error: "No se pudo confirmar el guardado (conexión o servidor). Tocá de nuevo: no se va a duplicar." })
      if (r.tipo === "sin_acceso") {
        // Sin acceso o sin permiso ahora: puede que un envío anterior con esta misma clave sí se haya guardado. Mismo
        // criterio que resolverPendiente: sólo REGISTRADA lo resuelve; si no consta o no se puede verificar, queda
        // pendiente (nunca se afirma que no se guardó).
        const estado = await consultarAlta(base, clave)
        if (estado.estado !== "REGISTRADA") return setEstado({ enviando: false, error: `${r.j.error ?? "Sin acceso."} ${estado.estado === "DESCONOCIDO" ? "No se pudo verificar si un envío anterior de este mismo contenido se guardó" : "No consta que se haya guardado y ahora no podés guardarlo"}; queda pendiente para confirmarlo desde «Productos». ${AVISO_DESCARTE}` })
        escribirPendiente(kp, null)
        j = { ok: true, producto: { id: estado.productoId }, repetido: true }
      } else {
        escribirPendiente(kp, null)
        j = r.j
      }
    } else {
      const r = await fetch(url, { method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
      if (!r) return setEstado({ enviando: false, error: "Sin conexión. Revisá la red y tocá de nuevo." })
      j = (await r.json().catch(() => ({}))) as RespuestaAlta
      if (!r.ok) j = { ...j, ok: false }
    }
    // Ante un error se conserva todo lo cargado en el formulario.
    if (!j.ok) return setEstado({ enviando: false, error: j.error ?? "No se pudo guardar." })
    setEstado({ enviando: false, error: null })
    const texto = producto ? "Cambios guardados." : `Producto creado${j.sinPrecio ? " sin precio de venta: no se puede vender hasta que alguien autorizado cargue el precio" : ""}.`
    if (otro && onOtro) return onOtro(texto, f.categoria)
    await onHecho(texto, f.categoria, j.producto?.id)
  }
  return (
    <div className="space-y-2 rounded-2xl border p-3" data-testid="form-producto-empleado">
      <p className="text-sm font-semibold">{producto ? `Editar · ${producto.nombre}` : "Nuevo producto"}</p>
      <fieldset disabled={!editable} className="space-y-2">
        <div className="flex gap-3">
          <div className="shrink-0 space-y-1">
            <span className="block text-sm font-medium">Foto</span>
            {/* Una sola foto por producto (las variantes usan la del producto). */}
            <ImageUpload
              value={f.imagenUrl || null}
              onChange={(url) => set("imagenUrl", url)}
              onRemove={() => set("imagenUrl", "")}
              onUploadingChange={setSubiendo}
              category="productos"
              slug=""
              endpoint={`${base}/imagen`}
              campos={producto ? { productoId: producto.id } : undefined}
              variant="square"
              disabled={!editable}
            />
          </div>
          <label className="block min-w-0 flex-1 space-y-1 text-sm font-medium" htmlFor="ce-nombre"><span>Nombre</span><Input id="ce-nombre" value={f.nombre} onChange={(e) => set("nombre", e.target.value)} className="h-11 rounded-xl" /></label>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1 text-sm font-medium"><label htmlFor="ce-cat">Categoría</label><CategoriaSelector id="ce-cat" value={f.categoria} onChange={(c) => set("categoria", c)} categorias={categorias} puedeCrear={editable} disabled={!editable} /></div>
          <div className="space-y-1 text-sm font-medium"><label htmlFor="ce-cb">Código de barras</label><BarcodeField id="ce-cb" value={f.codigoBarras} onChange={(v) => set("codigoBarras", v)} placeholder="Escaneá o escribí el código" inputClassName="h-11 rounded-xl" /></div>
          <label className="block space-y-1 text-sm font-medium" htmlFor="ce-marca"><span>Marca / presentación</span><Input id="ce-marca" value={f.marca} onChange={(e) => set("marca", e.target.value)} className="h-11 rounded-xl" /></label>
          <label className="block space-y-1 text-sm font-medium" htmlFor="ce-unidad"><span>Unidad</span><select id="ce-unidad" className={SEL} value={f.unidadMedida} onChange={(e) => set("unidadMedida", e.target.value)}>{UNIDADES_MEDIDA.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}</select></label>
        </div>
      </fieldset>
      {f.variantes.length === 0 && (
        p.precios
          ? <label className="block space-y-1 text-sm font-medium" htmlFor="ce-precio"><span>Precio de venta ($)</span><Input id="ce-precio" inputMode="decimal" value={f.precio} onChange={(e) => set("precio", e.target.value)} className="h-11 rounded-xl" /></label>
          : <p className="text-xs text-muted-foreground" data-testid="precio-sin-permiso">Precio de venta: {producto && producto.precio > 0 ? `$${producto.precio.toLocaleString("es-AR")}` : "sin precio"} (no tenés permiso para cambiarlo).</p>
      )}
      {p.costos && <label className="block space-y-1 text-sm font-medium" htmlFor="ce-costo"><span>Costo ($, opcional)</span><Input id="ce-costo" inputMode="decimal" value={f.costo} onChange={(e) => set("costo", e.target.value)} className="h-11 rounded-xl" /></label>}
      {/* T7-F4: stock inicial sólo al CREAR un producto simple y con el permiso; nunca existencias de uno existente. */}
      {!producto && puedeStock && f.variantes.length === 0 && (
        <div className="space-y-2 rounded-xl border p-2" data-testid="stock-inicial-producto">
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" className="h-4 w-4" checked={f.controlStock} onChange={(e) => setF((x) => ({ ...x, controlStock: e.target.checked }))} />Controlar stock</label>
          {f.controlStock && (
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-sm font-medium" htmlFor="ce-stock"><span>Stock inicial</span><Input id="ce-stock" inputMode="decimal" placeholder="0" value={f.stockCantidad} onChange={(e) => set("stockCantidad", e.target.value)} className="h-11 rounded-xl" /></label>
              <label className="block space-y-1 text-sm font-medium" htmlFor="ce-stock-min"><span>Stock mínimo</span><Input id="ce-stock-min" inputMode="decimal" placeholder="0" value={f.stockMinimo} onChange={(e) => set("stockMinimo", e.target.value)} className="h-11 rounded-xl" /></label>
            </div>
          )}
        </div>
      )}
      {(f.variantes.length > 0 || editable) && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Variantes</p>
          {f.variantes.map((v, i) => {
            const nueva = i >= existentes
            return (
              <div key={v.id ?? `nueva-${i}`} className="grid gap-2 rounded-xl border p-2 sm:grid-cols-3" data-testid={nueva ? "variante-nueva" : "variante-existente"}>
                <Input aria-label="Nombre de la variante" placeholder="Nombre (ej.: 500 g)" disabled={!editable} value={v.nombre} onChange={(e) => setVariante(i, { nombre: e.target.value })} className="h-11 rounded-xl" />
                {editable
                  ? <BarcodeField value={v.codigoBarras} onChange={(c) => setVariante(i, { codigoBarras: c })} placeholder="Código de barras" inputClassName="h-11 rounded-xl" />
                  : <Input aria-label="Código de la variante" disabled value={v.codigoBarras} className="h-11 rounded-xl" />}
                <div className="flex items-center gap-2">
                  {p.precios ? <Input aria-label="Precio de la variante" placeholder="Precio $" inputMode="decimal" value={v.precio} onChange={(e) => setVariante(i, { precio: e.target.value })} className="h-11 rounded-xl" /> : <span className="self-center text-xs text-muted-foreground">{v.precio ? `$${v.precio}` : "sin precio"}</span>}
                  {nueva && <Button type="button" variant="ghost" className="min-h-11 shrink-0 rounded-xl" onClick={() => quitarVarianteNueva(i)} aria-label="Quitar esta variante nueva">Quitar</Button>}
                </div>
                {nueva && puedeStock && (
                  <div className="grid grid-cols-2 gap-2 sm:col-span-3 sm:grid-cols-3" data-testid="stock-inicial-variante">
                    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={v.controlStock} onChange={(e) => setVariante(i, { controlStock: e.target.checked })} />Controlar stock</label>
                    {v.controlStock && <Input aria-label="Stock inicial de la variante" placeholder="Stock inicial" inputMode="decimal" value={v.stockCantidad} onChange={(e) => setVariante(i, { stockCantidad: e.target.value })} className="h-11 rounded-xl" />}
                    {v.controlStock && <Input aria-label="Stock mínimo de la variante" placeholder="Stock mínimo" inputMode="decimal" value={v.stockMinimo} onChange={(e) => setVariante(i, { stockMinimo: e.target.value })} className="h-11 rounded-xl" />}
                  </div>
                )}
              </div>
            )
          })}
          {editable && <Button type="button" variant="outline" className="min-h-11 rounded-xl" onClick={agregarVariante}>Agregar variante</Button>}
          {producto && existentes === 0 && f.variantes.length > 0 && <p className="text-xs text-muted-foreground">Al guardar, el producto pasa a venderse por variantes (sólo si todavía no controla stock ni tiene ventas).</p>}
        </div>
      )}
      {subiendo && <p className="text-xs text-muted-foreground">Subiendo la foto… esperá a que termine para guardar.</p>}
      {estado.error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">{estado.error}</p>}
      <div className="flex flex-wrap gap-2">
        {(editable || p.precios || p.costos) && <Button className="min-h-11 rounded-xl" disabled={estado.enviando || subiendo} onClick={() => void guardar()}>{estado.enviando ? "Guardando…" : subiendo ? "Subiendo foto…" : producto ? "Guardar cambios" : "Crear producto"}</Button>}
        {!producto && onOtro && editable && <Button variant="outline" className="min-h-11 rounded-xl" disabled={estado.enviando || subiendo} onClick={() => void guardar(true)}>Crear y cargar otro</Button>}
        <Button variant="ghost" className="min-h-11 rounded-xl" onClick={onCancelar}>Volver</Button>
      </div>
    </div>
  )
}
