"use client"

// ============================================
// P2-T56-R1 — Caja (in-person POS)
// ============================================
// A sale here is a Venta/VentaItem, deliberately independent of Pedido —
// see the P2-T56-R1 report for the architecture decision. The cart lives as
// local component state; totals are pure (src/lib/caja-venta.ts) and are
// always re-validated/recomputed server-side on checkout — the client
// total shown here is only a preview.

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  History,
  Minus,
  Package,
  Plus,
  Receipt,
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  Store,
  UserRound,
  Star,
  HandCoins,
  Truck,
  ClipboardList,
  Tag,
  PackageMinus,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { OwnerCajaTurnosPanel, ownerRegisterQueryKey, type CajaFisicaResumen } from "@/components/business/owner-caja-turnos"
import { EtiquetasPrecioLista, etiquetasPendientesQueryKey } from "@/components/business/etiquetas-precio-lista"
import { ProductoMiniatura } from "@/components/business/caja-producto-miniatura"

const ETIQUETAS_URL_DUENO = "/api/negocio/etiquetas-precio"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { toast } from "sonner"
import { cn, formatPrice } from "@/lib/utils"
import { computeStockStatus, isProductSellable } from "@/lib/inventario"
import { matchesCategoryFilter, mergeManagedCategories, SIN_CATEGORIA } from "@/lib/category-normalization"
import { matchesCajaSearch } from "@/lib/product-variant-search"
import {
  barcodeLookupKey,
  describeScanStockWarning,
  resolveBarcodeMatch,
  resolveScannedBarcode,
  type BarcodeMatch,
  type ResolvedScan,
} from "@/lib/barcode"
import { primeScanAudio } from "@/lib/scan-feedback"
import { BarcodeScanner, type ScanFeedback } from "@/components/business/barcode-scanner"
import { crearDetectorLectorUsb, esElementoEditable } from "@/lib/lector-usb"
import {
  CajaVentasHistorial,
  CorregidaBadge,
  EstadoDevolucionBadge,
  OwnerDevolucionesHistorial,
  VentaDevolucionesDialog,
  type CajaDevolucionesEndpoints,
  type EstadoDevolucionVenta,
} from "@/components/business/caja-devoluciones"
import { etiquetaMetodoVenta, type SelectorProductosProps } from "@/components/business/caja-cambios"
import { CajaCambiosConfig } from "@/components/business/caja-cambios-config"
import { OwnerCajaEgresos, ResumenEgresosHoy, type EgresosHoy } from "@/components/business/owner-caja-egresos"
import { OwnerProveedores } from "@/components/business/owner-proveedores"
import { OwnerCompras, comprasQueryKey } from "@/components/business/owner-compras"
import { clearPendingRetiro, readPendingRetiro, RetiroPersonalDialog, retiroContextoQueryKey, useRetiroContexto, writePendingRetiro, type PendingRetiroAttempt } from "@/components/business/caja-retiro-personal"
import { OwnerRetirosPersonales } from "@/components/business/owner-retiros-personales"
import {
  addCartLine,
  cartItemCount,
  cartTotal,
  formatUnidadesVenta,
  isValidMetodoPagoVenta,
  removeCartLine,
  setCartLineQuantity,
  totalUnidadesVenta,
  type CartLine,
  type MetodoPagoVenta,
  canonicalVentaCajaRequest,
} from "@/lib/caja-venta"
import {
  CHECKOUT_OFFLINE_MESSAGE,
  CHECKOUT_UNCERTAIN_MESSAGE,
  classifyCheckoutResponse,
  clearPendingAttempt,
  newIdempotencyKey,
  readPendingAttempt,
  resolveAttemptKey,
  writePendingAttempt,
  type PendingCheckoutAttempt,
} from "@/lib/caja-checkout-attempt"

// P2-T56-R2C: a product with >=1 variant sells THROUGH its variants only —
// see VenderView's addProduct/handleProductTap for the exact selection
// rules (sections 19/20).
interface CajaVariante {
  id: string
  nombre: string
  precio: number
  activo: boolean
  controlStock: boolean
  stockCantidad: number
  // P2-T56-R3B: already present in the GET /api/negocio/productos response
  // (full Prisma include) — just not previously declared/read here.
  sku: string | null
  codigoBarras: string | null
  // F9 (D5): físico − reservas ACTIVA, present only for controlled rows of a
  // generic business (GET /api/negocio/productos). Warning input only — the
  // checkout stays the stock authority.
  stockDisponible?: number | null
}

interface CajaProducto {
  id: string
  nombre: string
  precio: number
  categoria: string
  imagenUrl: string | null
  eliminado: boolean
  controlStock: boolean
  stockCantidad: number
  stockMinimo: number
  variantes: CajaVariante[]
  // P2-T56-R3B: same note as CajaVariante above.
  marca: string | null
  sku: string | null
  codigoBarras: string | null
  // F9 (D5): same note as CajaVariante.stockDisponible.
  stockDisponible?: number | null
}

// P2-T56-R2A: snapshot line, exactly as persisted on VentaItem — never
// recomputed from the live Producto (section 11). Both GET and POST
// /api/negocio/caja/ventas already include these; no backend change needed.
interface VentaItemSnapshot {
  id: string
  productoId: string | null
  varianteNombre: string | null
  nombre: string
  precio: number
  cantidad: number
  subtotal: number
}

interface VentaResumen {
  id: string
  total: number
  metodoPago: string
  cantidadItems: number
  items: VentaItemSnapshot[]
  createdAt: string
}

// F4-A: the owner's endpoints for voids / partial returns (same UI as the cashier's).
function ownerDevolucionesEndpoints(negocioId: string, irAVender?: () => void): CajaDevolucionesEndpoints {
  return {
    historialUrl: "/api/negocio/caja/ventas/historial",
    ventaUrl: (id) => `/api/negocio/caja/ventas/${encodeURIComponent(id)}/devoluciones`,
    reintegroUrl: (id) => `/api/negocio/caja/devoluciones/${encodeURIComponent(id)}/reintegro`,
    queryScope: ["negocio-caja-devoluciones", negocioId],
    invalidateAlso: [["negocio-caja-ventas-hoy", negocioId], ownerRegisterQueryKey(negocioId), ["negocio-caja-productos", negocioId]],
    ownerRegistersUrl: "/api/negocio/caja/cajas",
    // F4-B: owner-only correction of a sale (product / variant / quantity, same total,
    // replacement only at a justified price: same sale, or current catalog price
    // exactly equal to the charged one).
    correccionUrl: (id) => `/api/negocio/caja/ventas/${encodeURIComponent(id)}/correcciones`,
    productosUrl: "/api/negocio/productos",
    // «Gestionar venta»: a new purchase is a normal sale in «Vender».
    irAVender,
    // F4-C5: exchanges (owner endpoints only). The linked additional sale is no
    // longer offered; its verification stays for attempts stored earlier.
    comercial: {
      contexto: { negocioId, actor: "NEGOCIO" },
      cambioUrl: (id) => `/api/negocio/caja/ventas/${encodeURIComponent(id)}/cambios`,
      cotizacionUrl: (id) => `/api/negocio/caja/ventas/${encodeURIComponent(id)}/cambios/cotizacion`,
      verificarCambioUrl: (id) => `/api/negocio/caja/ventas/${encodeURIComponent(id)}/cambios/verificacion`,
      verificarAdicionalUrl: (id) => `/api/negocio/caja/ventas/${encodeURIComponent(id)}/adicionales/verificacion`,
      cadenaUrl: (id) => `/api/negocio/caja/ventas/${encodeURIComponent(id)}/cadena`,
      ownerRegistersUrl: "/api/negocio/caja/cajas",
      // Same catalog and cache as the selling view.
      catalogo: { productosUrl: ownerCajaSource(negocioId).productosUrl, queryKey: ownerCajaSource(negocioId).productosQueryKey },
    },
  }
}

// F4-C5: the product picker of an exchange / linked sale is the SAME selling
// view (catalog, search, scanner, variants, cart) in selection mode: it never
// sells, never touches the pending checkout attempt. One stable component per source.
const selectores = new Map<string, ComponentType<SelectorProductosProps>>()
export function selectorProductos(source: CajaVenderSource): ComponentType<SelectorProductosProps> {
  const clave = `${source.attemptScope}|${source.productosUrl}`
  let Selector = selectores.get(clave)
  if (!Selector) {
    const Creado = (props: SelectorProductosProps) => <VenderView negocioId={source.attemptScope} source={source} seleccion={props} />
    Creado.displayName = "CajaSelectorProductos"
    selectores.set(clave, Creado)
    Selector = Creado
  }
  return Selector
}

// T4 (operator, 2026-11-27) — owner navigation of a generic business:
//   Caja           = Vender · Cajas y turnos · Egresos   (the cash itself)
//   Administración = Compras · Etiquetas · Proveedores · Resumen
// Same components, same endpoints and permissions; only where they live changes.
type CajaSubTab = "vender" | "turnos" | "egresos"
type AdministracionSubTab = "compras" | "etiquetas" | "proveedores" | "resumen"

/**
 * Pending work of «Administración» (receptions waiting for approval, price labels to print). Same caches as the
 * Compras inbox and the label list, so the counters on the main menu and on the sub-tabs are always the same.
 */
export function useAdministracionPendientes(negocioId: string, enabled = true) {
  // F10-C2b: recepciones esperando aprobación (mismo cache que la bandeja de Compras).
  const recepcionesPendientes = useQuery({
    queryKey: [...comprasQueryKey(negocioId), "recepciones"],
    queryFn: async () => {
      const res = await fetch("/api/negocio/recepciones", { cache: "no-store" })
      const json = await res.json()
      if (!res.ok || json.ok === false) throw new Error("recepciones")
      return json as { recepciones: Array<{ estado: string }> }
    },
    enabled,
  })
  // F10-C2c: etiquetas de góndola pendientes (mismo cache que la lista en su filtro inicial).
  const etiquetasPendientes = useQuery<{ pendientes: number }>({
    queryKey: etiquetasPendientesQueryKey(ETIQUETAS_URL_DUENO),
    queryFn: async () => {
      const res = await fetch(`${ETIQUETAS_URL_DUENO}?estado=PENDIENTES`, { cache: "no-store" })
      if (!res.ok) throw new Error("etiquetas")
      return res.json()
    },
    enabled,
  })
  const compras = (recepcionesPendientes.data?.recepciones ?? []).filter((r) => r.estado === "PENDIENTE_APROBACION").length
  const etiquetas = etiquetasPendientes.data?.pendientes ?? 0
  return { compras, etiquetas, total: compras + etiquetas }
}

/**
 * «Administración» (owner, generic business). `onIrAVender` opens Caja → Vender (Resumen → «Gestionar venta»):
 * the host navigates through its guarded panel navigation.
 */
export function AdministracionTab({ negocio, onIrAVender }: { negocio: { id: string }; onIrAVender?: () => void }) {
  const [subTab, setSubTab] = useState<AdministracionSubTab>("compras")
  const pendientes = useAdministracionPendientes(negocio.id)
  // F10-C2b: from a purchase, the supplier's account opens inside Administración.
  const [proveedorAbrir, setProveedorAbrir] = useState<string | null>(null)
  return (
    <div className="space-y-3">
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-muted/60 p-1" role="group" aria-label="Secciones de Administración">
        <SubTabButton active={subTab === "compras"} icon={<ClipboardList className="h-3.5 w-3.5" />} label={pendientes.compras ? `Compras (${pendientes.compras})` : "Compras"} onClick={() => setSubTab("compras")} />
        <SubTabButton active={subTab === "etiquetas"} icon={<Tag className="h-3.5 w-3.5" />} label={pendientes.etiquetas ? `Etiquetas (${pendientes.etiquetas})` : "Etiquetas"} onClick={() => setSubTab("etiquetas")} />
        <SubTabButton active={subTab === "proveedores"} icon={<Truck className="h-3.5 w-3.5" />} label="Proveedores" onClick={() => { setProveedorAbrir(null); setSubTab("proveedores") }} />
        <SubTabButton active={subTab === "resumen"} icon={<Receipt className="h-3.5 w-3.5" />} label="Resumen" onClick={() => setSubTab("resumen")} />
      </div>
      {subTab === "proveedores" ? <OwnerProveedores key={proveedorAbrir ?? "lista"} negocioId={negocio.id} proveedorInicialId={proveedorAbrir} />
        : subTab === "compras" ? <OwnerCompras negocioId={negocio.id} onVerProveedor={(id) => { setProveedorAbrir(id); setSubTab("proveedores") }} />
        : subTab === "etiquetas" ? <EtiquetasPrecioLista url={ETIQUETAS_URL_DUENO} esDueno />
        : <ResumenView negocioId={negocio.id} onIrAVender={onIrAVender} />}
    </div>
  )
}

/**
 * «Caja» (owner, generic business). `irAVenderToken`: each new value opens «Vender» (asked from Administración).
 * The selling view stays MOUNTED while another sub-tab is shown, so the cart and the sale start are never lost.
 */
export function CajaTab({ negocio, irAVenderToken = 0 }: { negocio: { id: string }; irAVenderToken?: number }) {
  const [subTab, setSubTab] = useState<CajaSubTab>("vender")
  // A new request from Administración opens «Vender» (state adjusted during render, no effect).
  const [tokenVisto, setTokenVisto] = useState(irAVenderToken)
  if (tokenVisto !== irAVenderToken) {
    setTokenVisto(irAVenderToken)
    setSubTab("vender")
  }
  const [registerSelection, setRegisterSelection] = useState({ cajaId: "", turnoId: "" })
  const [pendingRegisterId, setPendingRegisterId] = useState<string | null>(null)
  const registersQuery = useQuery<{ cajas: CajaFisicaResumen[] }>({
    queryKey: ownerRegisterQueryKey(negocio.id),
    queryFn: async () => {
      const response = await fetch("/api/negocio/caja/cajas", { cache: "no-store" })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(json.error ?? "No se pudieron cargar las cajas.")
      return json
    },
  })
  const openRegisters = (registersQuery.data?.cajas ?? []).filter((caja) => Boolean(caja.turnoAbierto))
  const validSelectedRegister = openRegisters.find((caja) => caja.id === registerSelection.cajaId && caja.turnoAbierto?.id === registerSelection.turnoId)
  const autoRegister = openRegisters.length === 1 ? openRegisters[0] : null
  const pendingRegister = pendingRegisterId ? registersQuery.data?.cajas.find((caja) => caja.id === pendingRegisterId) ?? null : null
  const selectedRegister = pendingRegister ?? autoRegister ?? (openRegisters.length > 1 ? validSelectedRegister ?? null : null)
  const selectionRequired = openRegisters.length > 1 && !selectedRegister
  const selectionReady = !registersQuery.isLoading && !registersQuery.isError

  const selectOpenRegister = (id: string) => {
    const selected = openRegisters.find((caja) => caja.id === id)
    setRegisterSelection({ cajaId: selected?.id ?? "", turnoId: selected?.turnoAbierto?.id ?? "" })
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-muted/60 p-1" role="group" aria-label="Secciones de Caja">
        <SubTabButton active={subTab === "vender"} icon={<ShoppingCart className="h-3.5 w-3.5" />} label="Vender" onClick={() => setSubTab("vender")} />
        <SubTabButton active={subTab === "turnos"} icon={<Store className="h-3.5 w-3.5" />} label="Cajas y turnos" onClick={() => setSubTab("turnos")} />
        <SubTabButton active={subTab === "egresos"} icon={<HandCoins className="h-3.5 w-3.5" />} label="Egresos" onClick={() => setSubTab("egresos")} />
      </div>
      {/* Kept mounted (only hidden) on the other sub-tabs: the cart and the sale start survive the visit. */}
      <div hidden={subTab !== "vender"} data-testid="caja-vender">
        <OwnerSaleRegisterSelector registers={openRegisters} pendingRegister={pendingRegister} loading={registersQuery.isLoading} error={registersQuery.isError} selectedId={selectedRegister?.id ?? ""} selectionRequired={selectionRequired} onSelect={selectOpenRegister} onRefresh={() => void registersQuery.refetch()} />
        <VenderView negocioId={negocio.id} ownerSaleAssignment={{
          cajaFisicaId: selectedRegister?.id ?? null,
          selectionRequired,
          selectionReady,
          onPendingRegisterChange: setPendingRegisterId,
        }} />
      </div>
      {subTab === "turnos" ? <><OwnerCajaTurnosPanel negocioId={negocio.id} /><CajaCambiosConfig /></> : subTab === "egresos" ? <OwnerCajaEgresos negocioId={negocio.id} /> : null}
    </div>
  )
}

function OwnerSaleRegisterSelector({ registers, pendingRegister, loading, error, selectedId, selectionRequired, onSelect, onRefresh }: { registers: CajaFisicaResumen[]; pendingRegister: CajaFisicaResumen | null; loading: boolean; error: boolean; selectedId: string; selectionRequired: boolean; onSelect: (id: string) => void; onRefresh: () => void }) {
  if (loading) return <p role="status" className="rounded-xl border bg-card px-3 py-2 text-sm text-muted-foreground">Verificando turnos abiertos…</p>
  if (error) return <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-card px-3 py-2 text-sm text-destructive"><span>No se pudieron verificar las cajas. Las ventas quedan bloqueadas hasta volver a cargar la selección.</span><Button variant="outline" size="sm" onClick={onRefresh}>Actualizar turnos</Button></div>
  if (pendingRegister) return <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100"><span>Reintento fijado a {pendingRegister.nombre}{pendingRegister.turnoAbierto ? ` — Turno de ${pendingRegister.turnoAbierto.responsableNombre}` : " — el turno ya no aparece abierto"}. No se reasignará.</span><Button variant="outline" size="sm" onClick={onRefresh}>Actualizar</Button></div>
  if (!registers.length) return <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"><span>Sin turnos abiertos: la venta seguirá sin asociarse a una caja física (modo opcional).</span><Button variant="outline" size="sm" onClick={onRefresh}>Actualizar turnos</Button></div>
  if (registers.length === 1) return <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm font-semibold"><span className="flex items-center gap-2"><Star className="h-4 w-4 shrink-0" />Venta asignada a {registers[0].nombre} — Turno de {registers[0].turnoAbierto?.responsableNombre}</span><Button variant="outline" size="sm" onClick={onRefresh}>Actualizar</Button></div>
  return <div className="space-y-2 rounded-xl border bg-card p-3">
    <div className="flex items-center justify-between gap-2"><label htmlFor="owner-caja-fisica" className="text-sm font-semibold">Elegí la caja para esta venta</label><Button variant="outline" size="sm" onClick={onRefresh}>Actualizar</Button></div>
    <select id="owner-caja-fisica" value={selectedId} onChange={(event) => onSelect(event.target.value)} className="h-12 w-full rounded-xl border border-input bg-background px-3 text-sm">
      <option value="">Seleccioná una caja…</option>
      {registers.map((register) => <option key={register.id} value={register.id}>{register.nombre} — {register.turnoAbierto?.responsableNombre}</option>)}
    </select>
    {selectionRequired && <p role="alert" className="text-xs font-medium text-amber-700">Seleccioná una caja; no se elegirá otra automáticamente.</p>}
    {selectedId && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><UserRound className="h-3.5 w-3.5" />La venta quedará visible en {registers.find((register) => register.id === selectedId)?.nombre} durante toda la compra.</p>}
  </div>
}

function SubTabButton({ active, icon, label, onClick }: { active: boolean; icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-xs font-semibold transition-all",
        active ? "bg-background shadow-sm text-primary" : "text-muted-foreground hover:text-foreground"
      )}
    >
      {icon}
      {label}
    </button>
  )
}

// ============================================
// VENDER — product picker + cart (desktop two-pane / mobile sticky cart)
// ============================================
// F10-B1: where the selling view reads its catalog and posts its sales. The
// owner's Caja keeps EXACTLY its previous endpoints, query keys and attempt
// scope (ownerCajaSource). The cashier PWA (/operaciones/mi-panel/[slug]/caja)
// passes its own operativo endpoints and an attempt scope bound to the
// employee + business, so an uncertain attempt is never recovered by another
// person or in another business. Same view, same cart, same F9 scanner, same
// checkout engine on the server — no second Caja.
export interface CajaVenderSource {
  /** sessionStorage scope of the pending checkout attempt. */
  attemptScope: string
  productosUrl: string
  productosQueryKey: readonly unknown[]
  /** null = no managed-categories endpoint (category pills derive from products). */
  categoriasUrl: string | null
  categoriasQueryKey: readonly unknown[]
  ventasUrl: string
  /** Owner-only daily summary to refresh after a sale; null for the cashier. */
  ventasHoyQueryKey: readonly unknown[] | null
  /** Session/area lost (401/403): the host page decides where to go. */
  onAccessLost?: (status: number) => void
  /**
   * T7-F1: base of the personal-withdrawal endpoints (POST + /contexto). The «Retiro personal» option appears in
   * «Cobrar» only when the server says this person may register withdrawals. It is NOT a payment method.
   */
  retirosUrl?: string | null
  /**
   * T7-F2: PC de mostrador (terminal de Caja). Además del Enter en el buscador (siempre), escucha
   * lecturas de un lector USB cuando el foco NO está en un campo editable ni hay un diálogo abierto.
   */
  lectorUsbGlobal?: boolean
}

interface OwnerSaleAssignment {
  cajaFisicaId: string | null
  selectionRequired: boolean
  selectionReady: boolean
  onPendingRegisterChange: (id: string | null) => void
}

// F10-C2c — inicio de la venta en curso (por persona + negocio, como el intento de cobro).
type InicioVentaCliente = { id: string; expiraEn: string }
type InicioVentaEstado = { vencido: boolean; usado: boolean; precios: Array<{ productoId: string; varianteId: string | null; precio: number }> }
function leerInicioVenta(clave: string): InicioVentaCliente | null {
  try {
    if (typeof window === "undefined") return null
    const raw = window.sessionStorage.getItem(clave)
    const v = raw ? (JSON.parse(raw) as Partial<InicioVentaCliente>) : null
    return v && typeof v.id === "string" && typeof v.expiraEn === "string" ? { id: v.id, expiraEn: v.expiraEn } : null
  } catch {
    return null
  }
}
function escribirInicioVenta(clave: string, valor: InicioVentaCliente | null) {
  try {
    if (typeof window === "undefined") return
    if (valor) window.sessionStorage.setItem(clave, JSON.stringify(valor))
    else window.sessionStorage.removeItem(clave)
  } catch {
    // Sin almacenamiento: el inicio vive sólo en memoria (el servidor igual valida plazo y uso único).
  }
}

export function ownerCajaSource(negocioId: string): CajaVenderSource {
  return {
    attemptScope: negocioId,
    productosUrl: "/api/negocio/productos",
    productosQueryKey: ["negocio-caja-productos", negocioId],
    categoriasUrl: "/api/negocio/categorias",
    categoriasQueryKey: ["negocio-categorias", negocioId],
    ventasUrl: "/api/negocio/caja/ventas",
    ventasHoyQueryKey: ["negocio-caja-ventas-hoy", negocioId],
    retirosUrl: "/api/negocio/caja/retiros-personales",
  }
}

export function VenderView({ negocioId, source: sourceProp, ownerSaleAssignment, seleccion }: { negocioId: string; source?: CajaVenderSource; ownerSaleAssignment?: OwnerSaleAssignment; seleccion?: SelectorProductosProps }) {
  const source = sourceProp ?? ownerCajaSource(negocioId)
  const [search, setSearch] = useState("")
  const [categoria, setCategoria] = useState("todas")
  // F10-B0 (D9): the checkout attempt in flight / not yet confirmed. Its key is
  // reused ONLY to retry the exact same content (idempotent replay server-side).
  // Restored after a reload / killed PWA (sessionStorage; null on the server):
  // same cart, same key — confirming again recovers the sale, never sells twice.
  // F4-C5: in selection mode (exchange / linked sale picker) the view never reads, keeps or sends a checkout attempt.
  const [pendingAttempt, setPendingAttempt] = useState<PendingCheckoutAttempt | null>(() => (seleccion ? null : readPendingAttempt(source.attemptScope)))
  // T7-F1: a personal withdrawal sent without a definitive answer (own storage, same scope as the sale attempt).
  const [pendingRetiro, setPendingRetiro] = useState<PendingRetiroAttempt | null>(() => (seleccion ? null : readPendingRetiro(source.attemptScope)))
  const [cart, setCart] = useState<CartLine[]>(() => seleccion?.inicial ?? pendingAttempt?.cart ?? pendingRetiro?.cart ?? [])
  const [mobileCartOpen, setMobileCartOpen] = useState(false)
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [successSale, setSuccessSale] = useState<VentaResumen | null>(null)
  // T7-F1: personal withdrawal of the SAME cart (never a sale; its own endpoint and rules).
  const [retiroOpen, setRetiroOpen] = useState(false)
  const retiroContexto = useRetiroContexto(source.retirosUrl, !seleccion)
  const guardarPendingRetiro = useCallback((attempt: PendingRetiroAttempt | null) => {
    setPendingRetiro(attempt)
    if (attempt) writePendingRetiro(source.attemptScope, attempt)
    else clearPendingRetiro(source.attemptScope)
  }, [source.attemptScope])
  const queryClient = useQueryClient()

  useEffect(() => {
    ownerSaleAssignment?.onPendingRegisterChange(pendingAttempt?.cajaFisicaId ?? null)
  }, [pendingAttempt?.key, pendingAttempt?.cajaFisicaId, ownerSaleAssignment?.onPendingRegisterChange])

  const { data: productos, isLoading, refetch: refetchProductos } = useQuery<CajaProducto[]>({
    queryKey: source.productosQueryKey,
    queryFn: async () => {
      const res = await fetch(source.productosUrl)
      if (res.status === 401 || res.status === 403) source.onAccessLost?.(res.status)
      if (!res.ok) throw new Error("Error al obtener productos")
      const json = await res.json()
      // owner: plain array (GET /api/negocio/productos) · cashier: { productos }
      return (Array.isArray(json) ? json : json.productos ?? []) as CajaProducto[]
    },
  })
  // T7-F3: cart thumbnails come from this same catalog response — no extra request per product.
  const imagenesPorProducto = useMemo(() => new Map((productos ?? []).map((p) => [p.id, p.imagenUrl] as const)), [productos])

  // P2-T56-R2B: SAME managed-category authority Inventario reads — never a
  // second, independent derivation (see the R2B report §14).
  const { data: categoriasManaged = [] } = useQuery<string[]>({
    queryKey: source.categoriasQueryKey,
    queryFn: async () => {
      if (!source.categoriasUrl) return []
      const res = await fetch(source.categoriasUrl)
      if (!res.ok) return []
      const json = await res.json()
      return json.categorias ?? []
    },
  })

  // F10-C2c — precios protegidos por inicio de venta. Al agregar el primer producto, el servidor registra la hora de
  // inicio; mientras la venta siga abierta (hasta 30 minutos) la Caja muestra y el servidor cobra los precios
  // vigentes en ese momento, también para productos agregados después. Si después del inicio se activó un precio
  // nuevo (etiqueta confirmada o cambio de catálogo), sólo esos productos llegan como "precio al inicio". Vaciar el
  // carrito, cobrar o superar el plazo termina la venta: la siguiente empieza con los precios actuales. El servidor
  // siempre decide el precio; la Caja sólo envía el id del inicio y el total que mostró.
  const usaInicio = !seleccion
  const inicioStorageKey = `deligo:caja:inicio-venta:v1:${source.attemptScope}`
  const [inicio, setInicio] = useState<InicioVentaCliente | null>(() => (usaInicio ? leerInicioVenta(inicioStorageKey) : null))
  const creandoInicioRef = useRef(false)
  const guardarInicio = useCallback((valor: InicioVentaCliente | null) => {
    setInicio(valor)
    escribirInicioVenta(inicioStorageKey, valor)
  }, [inicioStorageKey])
  const { data: preciosInicio } = useQuery<InicioVentaEstado | null>({
    queryKey: [...source.productosQueryKey, "inicio-venta", inicio?.id ?? null],
    enabled: usaInicio && Boolean(inicio),
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await fetch(`${source.ventasUrl}/inicio/${encodeURIComponent(inicio!.id)}`, { cache: "no-store" })
      if (res.status === 404 || res.status === 400) return { vencido: true, usado: false, precios: [] }
      if (!res.ok) throw new Error("inicio")
      const json = await res.json()
      return json.inicio as InicioVentaEstado
    },
  })
  const mapaPreciosInicio = useMemo(() => new Map((preciosInicio?.precios ?? []).map((x) => [`${x.productoId}|${x.varianteId ?? ""}`, x.precio])), [preciosInicio])
  const conPreciosDeInicio = useCallback((lista: CajaProducto[]) => (mapaPreciosInicio.size === 0 ? lista : lista.map((p) => ({
    ...p,
    precio: mapaPreciosInicio.get(`${p.id}|`) ?? p.precio,
    variantes: p.variantes.map((v) => ({ ...v, precio: mapaPreciosInicio.get(`${p.id}|${v.id}`) ?? v.precio })),
  }))), [mapaPreciosInicio])

  // Primer producto agregado → se registra el inicio y se refresca el catálogo (precios vigentes al empezar).
  useEffect(() => {
    if (!usaInicio || cart.length === 0 || inicio || creandoInicioRef.current) return
    creandoInicioRef.current = true
    void (async () => {
      try {
        const res = await fetch(`${source.ventasUrl}/inicio`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
        const json = await res.json().catch(() => ({}))
        if (res.ok && json.inicio?.id) {
          guardarInicio({ id: json.inicio.id, expiraEn: json.inicio.expiraEn })
          void queryClient.invalidateQueries({ queryKey: source.productosQueryKey, exact: true })
        }
      } catch {
        // Sin inicio la venta se cobra con los precios actuales y el control de total igual la protege.
      } finally {
        creandoInicioRef.current = false
      }
    })()
  }, [usaInicio, cart.length, inicio, source.ventasUrl, source.productosQueryKey, guardarInicio, queryClient])
  // Carrito vacío (venta cobrada o abandonada) → termina el inicio. Plazo vencido → los precios pasan a ser los actuales.
  useEffect(() => {
    if (inicio && cart.length === 0 && !pendingAttempt) guardarInicio(null)
  }, [inicio, cart.length, pendingAttempt, guardarInicio])
  useEffect(() => {
    if (!inicio || !preciosInicio || (!preciosInicio.vencido && !preciosInicio.usado)) return
    if (preciosInicio.vencido && cart.length > 0) toast.message("La venta estuvo abierta más de 30 minutos: se actualizaron los precios del carrito.")
    guardarInicio(null)
  }, [inicio, preciosInicio, cart.length, guardarInicio])

  const activos = useMemo(() => conPreciosDeInicio((productos ?? []).filter((p) => !p.eliminado)), [productos, conPreciosDeInicio])
  // El carrito muestra siempre el precio que se va a cobrar (el del inicio de esta venta).
  useEffect(() => {
    if (seleccion || !productos) return
    const porId = new Map(activos.map((p) => [p.id, p]))
    setCart((prev) => {
      let cambio = false
      const next = prev.map((l) => {
        const p = porId.get(l.productoId)
        const precio = p ? (l.varianteId ? p.variantes.find((v) => v.id === l.varianteId)?.precio : p.precio) : undefined
        if (precio === undefined || precio === l.precio) return l
        cambio = true
        return { ...l, precio }
      })
      return cambio ? next : prev
    })
  }, [activos, productos, seleccion])
  const categorias = useMemo(
    () => mergeManagedCategories(categoriasManaged, activos.map((p) => p.categoria)),
    [categoriasManaged, activos]
  )

  // P2-T56-R2B-F1: same "Sin Categoria" pill + stale-filter reconciliation
  // as InventarioTab — see that file's comments for why (sections 7/11).
  const hasSinCategoria = useMemo(
    () => activos.some((p) => matchesCategoryFilter(p.categoria, SIN_CATEGORIA)),
    [activos]
  )

  // P2-T56-R2B-F1: derived during render, not a setState-in-effect — see
  // the identical comment in InventarioTab for why.
  const effectiveCategoria = useMemo(() => {
    if (categoria === "todas") return "todas"
    const stillValid =
      categorias.some((c) => matchesCategoryFilter(c, categoria)) ||
      (hasSinCategoria && matchesCategoryFilter(categoria, SIN_CATEGORIA))
    return stillValid ? categoria : "todas"
  }, [categoria, categorias, hasSinCategoria])

  // P2-T56-R3B: a search term matching an ACTIVE variant's nombre/sku/
  // codigoBarras surfaces the parent Producto (never as a separate card) —
  // an inactive variant alone never does, since it isn't sellable (section
  // 9). Tapping the product still opens the normal variant selector; a
  // search match never auto-adds or auto-selects a variant (section 5).
  const filtered = useMemo(() => {
    return activos.filter((p) => {
      if (effectiveCategoria !== "todas" && !matchesCategoryFilter(p.categoria, effectiveCategoria)) return false
      return matchesCajaSearch(p, search)
    })
  }, [activos, search, effectiveCategoria])

  const [varianteSelector, setVarianteSelector] = useState<CajaProducto | null>(null)

  function addProduct(p: CajaProducto) {
    if (!isProductSellable({ activo: !p.eliminado, controlStock: p.controlStock, stockCantidad: p.stockCantidad })) {
      toast.error("Sin stock")
      return
    }
    setCart((prev) => addCartLine(prev, { productoId: p.id, nombre: p.nombre, precio: p.precio, cantidad: 1 }))
  }

  function addVariante(p: CajaProducto, variante: CajaVariante) {
    if (!isProductSellable({ activo: variante.activo, controlStock: variante.controlStock, stockCantidad: variante.stockCantidad })) {
      toast.error("Sin stock")
      return
    }
    setCart((prev) =>
      addCartLine(prev, {
        productoId: p.id,
        varianteId: variante.id,
        nombre: p.nombre,
        varianteNombre: variante.nombre,
        precio: variante.precio,
        cantidad: 1,
      })
    )
    setVarianteSelector(null)
  }

  // P2-T56-R2C §19/20: a product with no variants keeps the exact one-tap
  // add it always had. A product WITH variants opens a selector UNLESS
  // there is exactly one sellable active variant — then that ambiguity
  // simply doesn't exist, so it adds directly, same one-tap feel.
  function handleProductTap(p: CajaProducto) {
    if (p.variantes.length === 0) {
      addProduct(p)
      return
    }
    const activas = p.variantes.filter((v) => v.activo)
    if (activas.length === 0) return
    if (activas.length === 1) {
      addVariante(p, activas[0])
      return
    }
    setVarianteSelector(p)
  }

  function isCajaProductTappable(p: CajaProducto): boolean {
    if (p.variantes.length === 0) {
      return isProductSellable({ activo: !p.eliminado, controlStock: p.controlStock, stockCantidad: p.stockCantidad })
    }
    const activas = p.variantes.filter((v) => v.activo)
    if (activas.length === 0) return false
    if (activas.length > 1) return true // worth opening the selector even if some are sin stock
    return isProductSellable({ activo: true, controlStock: activas[0].controlStock, stockCantidad: activas[0].stockCantidad })
  }

  function updateQuantity(productoId: string, cantidad: number, varianteId?: string | null) {
    setCart((prev) => setCartLineQuantity(prev, productoId, cantidad, varianteId))
  }

  // ============================================
  // F9 — continuous barcode scanning into THIS cart
  // ============================================
  // The scanner never sells and never keeps its own cart: every accepted
  // read resolves an exact code against this business's catalog (already
  // tenant-scoped by GET /api/negocio/productos) and goes through the same
  // addCartLine as a tap. Quantities are then edited in the existing
  // CartPanel and the sale is confirmed by the existing checkout.
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scanVarianteSelector, setScanVarianteSelector] = useState<CajaProducto | null>(null)
  const [scanAmbiguous, setScanAmbiguous] = useState<Array<BarcodeMatch<CajaProducto, CajaVariante>> | null>(null)
  const [scanAnnouncement, setScanAnnouncement] = useState<(ScanFeedback & { id: number }) | null>(null)
  const cartRef = useRef<CartLine[]>(cart)
  const scanRefetchedRef = useRef<Set<string>>(new Set())
  const announcementSeq = useRef(0)
  useEffect(() => {
    cartRef.current = cart
  }, [cart])

  function openScanner() {
    primeScanAudio()
    scanRefetchedRef.current = new Set()
    setScannerOpen(true)
  }

  function announce(feedback: ScanFeedback) {
    announcementSeq.current += 1
    setScanAnnouncement({ ...feedback, id: announcementSeq.current })
  }

  function addScannedLine(p: CajaProducto, variante: CajaVariante | null): ScanFeedback {
    const line: CartLine = variante
      ? { productoId: p.id, varianteId: variante.id, nombre: p.nombre, varianteNombre: variante.nombre, precio: variante.precio, cantidad: 1 }
      : { productoId: p.id, nombre: p.nombre, precio: p.precio, cantidad: 1 }
    const next = addCartLine(cartRef.current, line)
    cartRef.current = next
    setCart(next)
    const cantidad = next.find((l) => l.productoId === p.id && (l.varianteId ?? null) === (variante?.id ?? null))?.cantidad ?? 1
    const authority = variante ?? p
    const warning = describeScanStockWarning({
      controlStock: authority.controlStock,
      stockCantidad: authority.stockCantidad,
      stockDisponible: authority.stockDisponible,
      cantidadEnCarrito: cantidad,
    })
    const label = variante ? `${p.nombre} — ${variante.nombre}` : p.nombre
    return warning
      ? { tone: "warning", title: `Agregado: ${label} (×${cantidad})`, detail: warning }
      : { tone: "success", title: `Agregado: ${label}`, detail: `Cantidad en carrito: ${cantidad} · ${formatPrice(line.precio)} c/u` }
  }

  // The scanner always calls the latest onCode (it keeps it in a ref), so
  // this reads the live catalog without memoization.
  async function handleScannedCode(code: string): Promise<ScanFeedback> {
    let resolution = resolveScannedBarcode<CajaVariante, CajaProducto>(activos, code)
    // Stale catalog (e.g. a product created moments ago in Inventario):
    // refetch ONCE per code per scanner session, then decide.
    const key = barcodeLookupKey(code)
    if (resolution.kind === "not_found" && key && !scanRefetchedRef.current.has(key)) {
      scanRefetchedRef.current.add(key)
      const fresh = await refetchProductos()
      resolution = resolveScannedBarcode<CajaVariante, CajaProducto>(conPreciosDeInicio((fresh.data ?? []).filter((p) => !p.eliminado)), code)
    }
    if (resolution.kind === "not_found") {
      return { tone: "error", title: "Producto no encontrado", detail: `Código ${code}` }
    }
    if (resolution.kind === "ambiguous") {
      setScanAmbiguous(resolution.matches)
      return { tone: "warning", title: "Código asignado a varios productos", detail: "Elegí el correcto" }
    }
    return applyScanResolution(resolution)
  }

  function applyScanResolution(resolution: ResolvedScan<CajaProducto, CajaVariante>): ScanFeedback {
    switch (resolution.kind) {
      case "unavailable":
        return {
          tone: "error",
          title: resolution.reason === "sin_stock" ? "Sin stock" : "Producto no disponible",
          detail: resolution.label,
        }
      case "add_producto":
        return addScannedLine(resolution.producto, null)
      case "add_variante":
        return addScannedLine(resolution.producto, resolution.variante)
      case "choose_variante":
        setScanVarianteSelector(resolution.producto)
        return { tone: "info", title: "Elegí la variante", detail: resolution.producto.nombre }
    }
  }

  // T7-F2: lector USB (teclado). Misma búsqueda exacta que el escáner de cámara.
  const handleScannedCodeRef = useRef(handleScannedCode)
  handleScannedCodeRef.current = handleScannedCode
  function leerCodigoUsb(code: string, alTerminar?: (fb: ScanFeedback) => void) {
    void handleScannedCodeRef.current(code).then((fb) => {
      announce(fb)
      alTerminar?.(fb)
    })
  }
  const lectorUsbGlobal = Boolean(source.lectorUsbGlobal && !seleccion)
  useEffect(() => {
    if (!lectorUsbGlobal) return
    const detector = crearDetectorLectorUsb()
    const onKeyDown = (e: KeyboardEvent) => {
      // Nunca en campos editables (PIN, cantidades, notas, montos, formularios) ni con un diálogo abierto.
      if (esElementoEditable(document.activeElement) || document.querySelector('[role="dialog"]')) {
        detector.reiniciar()
        return
      }
      const code = detector.procesar(e, performance.now())
      if (code) {
        e.preventDefault()
        leerCodigoUsb(code)
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [lectorUsbGlobal])

  function pickScannedVariante(p: CajaProducto, variante: CajaVariante) {
    setScanVarianteSelector(null)
    announce(addScannedLine(p, variante))
  }

  function pickAmbiguousMatch(match: BarcodeMatch<CajaProducto, CajaVariante>) {
    setScanAmbiguous(null)
    announce(applyScanResolution(resolveBarcodeMatch<CajaVariante, CajaProducto>(match)))
  }

  function viewCartFromScanner() {
    setScannerOpen(false)
    const desktop = typeof window !== "undefined" && window.matchMedia?.("(min-width: 1024px)").matches === true
    if (!desktop) setMobileCartOpen(true)
  }

  const total = cartTotal(cart)
  const itemCount = cartItemCount(cart)
  const activeCartRequest = cart.map((line) => ({ productoId: line.productoId, varianteId: line.varianteId ?? undefined, cantidad: line.cantidad }))
  const retryingPendingAttempt = Boolean(
    pendingAttempt &&
    canonicalVentaCajaRequest(pendingAttempt.metodoPago, pendingAttempt.cart.map((line) => ({ productoId: line.productoId, varianteId: line.varianteId ?? undefined, cantidad: line.cantidad })), pendingAttempt.cajaFisicaId) === pendingAttempt.canonical &&
    canonicalVentaCajaRequest(pendingAttempt.metodoPago, activeCartRequest, pendingAttempt.cajaFisicaId) === pendingAttempt.canonical
  )

  function openCheckout() {
    // T7-F1: an uncertain withdrawal is never turned into a sale — reopen it (retry as-is or discard) first.
    if (!seleccion && pendingRetiro) {
      setRetiroOpen(true)
      return
    }
    if (seleccion) {
      if (cart.length === 0) return
      setMobileCartOpen(false)
      seleccion.onConfirmar(cart)
      return
    }
    if (ownerSaleAssignment && !ownerSaleAssignment.selectionReady && !retryingPendingAttempt) {
      toast.error("No se pudo verificar qué turno está abierto. Actualizá las cajas antes de vender.")
      return
    }
    if (ownerSaleAssignment?.selectionRequired && !retryingPendingAttempt) {
      toast.error("Seleccioná una caja para esta venta.")
      return
    }
    setCheckoutOpen(true)
  }

  function forgetPendingAttempt() {
    setPendingAttempt(null)
    clearPendingAttempt(source.attemptScope)
  }

  const saleMutation = useMutation({
    mutationFn: async (metodoPago: MetodoPagoVenta): Promise<{ venta: VentaResumen; replayed: boolean }> => {
      const items = cart.map((l) => ({ productoId: l.productoId, varianteId: l.varianteId ?? undefined, cantidad: l.cantidad }))
      // D9: online-only — never pretend a sale was registered without the server.
      if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error(CHECKOUT_OFFLINE_MESSAGE)
      const legacyCanonical = canonicalVentaCajaRequest(metodoPago, items)
      // Preserve an uncertain pre-selector attempt: the server replays it
      // before resolving the currently open shift, retaining its original turn.
      const retryingLegacyAttempt = Boolean(ownerSaleAssignment && pendingAttempt?.canonical === legacyCanonical)
      // New attempts persist their register as well as in the canonical body;
      // after a lost response, never silently retarget the same key to a new
      // selection even if that register has since become unavailable.
      const retryingSelectedAttempt = Boolean(
        ownerSaleAssignment && pendingAttempt?.cajaFisicaId &&
        pendingAttempt.canonical === canonicalVentaCajaRequest(metodoPago, items, pendingAttempt.cajaFisicaId)
      )
      const requestCajaFisicaId = retryingLegacyAttempt ? null : retryingSelectedAttempt ? pendingAttempt?.cajaFisicaId ?? null : ownerSaleAssignment?.cajaFisicaId ?? null
      const canonical = retryingLegacyAttempt ? legacyCanonical : canonicalVentaCajaRequest(metodoPago, items, requestCajaFisicaId)
      const key = resolveAttemptKey(pendingAttempt, canonical) ?? newIdempotencyKey()
      const attempt: PendingCheckoutAttempt = { key, canonical, metodoPago, cart, createdAt: Date.now(), ...(requestCajaFisicaId ? { cajaFisicaId: requestCajaFisicaId } : {}) }
      setPendingAttempt(attempt)
      writePendingAttempt(source.attemptScope, attempt)

      let res: Response
      try {
        res = await fetch(source.ventasUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          // F10-C2c: the start of this sale (prices in force when it began) and the total on screen — never prices.
          body: JSON.stringify({ metodoPago, items, ...(requestCajaFisicaId ? { cajaFisicaId: requestCajaFisicaId } : {}), ...(inicio ? { inicioVentaId: inicio.id } : {}), totalMostrado: cartTotal(cart) }),
        })
      } catch {
        throw new Error(CHECKOUT_UNCERTAIN_MESSAGE) // keep the attempt: the sale may exist
      }
      let data: { error?: string; code?: string } & Partial<VentaResumen> = {}
      try {
        data = await res.json()
      } catch {
        data = {}
      }
      if (res.status === 401 || res.status === 403) source.onAccessLost?.(res.status)
      const outcome = classifyCheckoutResponse(res.status, data.code)
      if (outcome === "success") {
        return { venta: data as VentaResumen, replayed: res.headers?.get?.("Idempotency-Replayed") === "true" }
      }
      if (outcome === "uncertain") throw new Error(CHECKOUT_UNCERTAIN_MESSAGE)
      // Definitive rejection (nothing was written) or a reused key: drop the attempt.
      forgetPendingAttempt()
      // F10-C2c: the sale's start expired or the prices on screen were outdated — nothing was charged. Refresh the
      // prices (the cart re-prices itself) and let the cashier review the new total before charging again.
      if (data.code === "INICIO_VENTA_VENCIDO" || data.code === "PRECIOS_CAMBIARON") {
        if (data.code === "INICIO_VENTA_VENCIDO") guardarInicio(null)
        setCheckoutOpen(false)
        void queryClient.invalidateQueries({ queryKey: source.productosQueryKey })
      }
      throw new Error(data.error || "Error al registrar la venta")
    },
    onSuccess: ({ venta, replayed }) => {
      forgetPendingAttempt()
      if (replayed) toast.success("La venta ya estaba registrada: no se cobró dos veces.")
      setCart([])
      setCheckoutOpen(false)
      setMobileCartOpen(false)
      setSuccessSale(venta)
      queryClient.invalidateQueries({ queryKey: source.productosQueryKey })
      if (source.ventasHoyQueryKey) queryClient.invalidateQueries({ queryKey: source.ventasHoyQueryKey })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  if (isLoading) {
    return <div className="py-12 text-center text-sm text-muted-foreground">Cargando productos…</div>
  }

  if (activos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-14 text-center gap-2">
        <Package className="h-10 w-10 text-muted-foreground" />
        <h3 className="font-bold text-base">No hay productos disponibles para vender</h3>
        <p className="text-sm text-muted-foreground max-w-[280px]">Cargá productos desde Inventario para empezar a vender.</p>
      </div>
    )
  }

  const productGrid = (
    <>
      {pendingRetiro && !retiroOpen && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="status" data-testid="retiro-pendiente-banner">
          <p className="font-semibold">Hay un retiro personal sin confirmar (para {pendingRetiro.beneficiarioNombre}).</p>
          <p className="mt-0.5">Abrilo y tocá Confirmar de nuevo: si ya se registró, no se duplica.</p>
          <button type="button" onClick={() => setRetiroOpen(true)} className="mt-1 font-semibold underline underline-offset-2">Revisar el retiro</button>
        </div>
      )}
      {pendingAttempt && !saleMutation.isPending && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="status">
          <p className="font-semibold">Hay un cobro sin confirmar ({pendingAttempt.metodoPago === "EFECTIVO" ? "Efectivo" : pendingAttempt.metodoPago === "TRANSFERENCIA" ? "Transferencia" : "Otro"}).</p>
          <p className="mt-0.5">Tocá Cobrar y confirmá con el mismo medio: si ya se registró, no se cobra dos veces.</p>
          {pendingAttempt.cajaFisicaId && <p className="mt-0.5">El reintento conserva la caja elegida originalmente; no se reasignará a otro turno.</p>}
          <button type="button" onClick={forgetPendingAttempt} className="mt-1 font-semibold underline underline-offset-2">
            Descartar este intento
          </button>
        </div>
      )}
      <Button type="button" className="w-full h-11 rounded-xl font-bold gap-2" onClick={openScanner}>
        <ScanBarcode className="h-5 w-5" /> Escanear productos
      </Button>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            // T7-F2: Enter con un código de barras exacto (lector USB o tipeado) lo agrega al carrito con la
            // misma resolución que el escáner; si no es un código conocido, el texto queda como búsqueda.
            if (e.key !== "Enter" || seleccion) return
            const code = search.trim()
            if (!barcodeLookupKey(code)) return
            e.preventDefault()
            leerCodigoUsb(code, (fb) => {
              if (fb.tone !== "error") setSearch("")
            })
          }}
          placeholder="Buscar producto o escanear código…"
          className="pl-9 rounded-xl"
          data-testid="caja-buscar"
        />
      </div>
      {categorias.length + (hasSinCategoria ? 1 : 0) > 1 && (
        <div className="flex gap-1.5 overflow-x-auto scrollbar-none py-1">
          <button onClick={() => setCategoria("todas")} className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold", effectiveCategoria === "todas" ? "bg-primary text-primary-foreground" : "bg-muted/60 text-muted-foreground")}>Todas</button>
          {categorias.map((c) => (
            <button key={c} onClick={() => setCategoria(c)} className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold", matchesCategoryFilter(effectiveCategoria, c) ? "bg-primary text-primary-foreground" : "bg-muted/60 text-muted-foreground")}>{c}</button>
          ))}
          {hasSinCategoria && (
            <button
              onClick={() => setCategoria(SIN_CATEGORIA)}
              className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold", effectiveCategoria !== "todas" && matchesCategoryFilter(effectiveCategoria, SIN_CATEGORIA) ? "bg-primary text-primary-foreground" : "bg-muted/60 text-muted-foreground")}
            >
              Sin categoría
            </button>
          )}
        </div>
      )}
      {filtered.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {effectiveCategoria !== "todas" && !search.trim() ? "No hay productos en esta categoría" : "No encontramos productos"}
        </p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          {filtered.map((p) => {
            const hasVariantes = p.variantes.length > 0
            const activasVariantes = p.variantes.filter((v) => v.activo)
            const tappable = isCajaProductTappable(p)
            const status = hasVariantes ? null : computeStockStatus(p.controlStock, p.stockCantidad, p.stockMinimo)
            const precioDesde = hasVariantes && activasVariantes.length > 0 ? Math.min(...activasVariantes.map((v) => v.precio)) : null
            return (
              <button
                key={p.id}
                onClick={() => handleProductTap(p)}
                disabled={!tappable}
                className={cn(
                  "flex flex-col rounded-2xl border border-border bg-card p-2 text-left transition-shadow hover:shadow-md",
                  !tappable && "opacity-50 cursor-not-allowed"
                )}
              >
                <ProductoMiniatura src={p.imagenUrl} alt={p.nombre} className="aspect-square w-full rounded-xl mb-1.5" />
                <p className="text-xs font-semibold line-clamp-2">{p.nombre}</p>
                {hasVariantes ? (
                  <>
                    <p className="text-sm font-bold mt-0.5">{precioDesde != null ? `Desde ${formatPrice(precioDesde)}` : "—"}</p>
                    <span className="text-[10px] text-muted-foreground mt-0.5">
                      {activasVariantes.length} variante{activasVariantes.length === 1 ? "" : "s"}
                    </span>
                    {!tappable && <span className="text-[10px] font-semibold text-red-600 mt-0.5">{activasVariantes.length === 0 ? "Sin variantes disponibles" : "Sin stock"}</span>}
                  </>
                ) : (
                  <>
                    <p className="text-sm font-bold mt-0.5">{formatPrice(p.precio)}</p>
                    {status === "SIN_STOCK" && <span className="text-[10px] font-semibold text-red-600 mt-0.5">Sin stock</span>}
                    {status === "STOCK_BAJO" && <span className="text-[10px] font-semibold text-amber-600 mt-0.5">Stock bajo</span>}
                  </>
                )}
              </button>
            )
          })}
        </div>
      )}
    </>
  )

  const cartPanel = (
    <CartPanel
      cart={cart}
      imagenes={imagenesPorProducto}
      onUpdateQuantity={updateQuantity}
      onRemove={(productoId, varianteId) => setCart((prev) => removeCartLine(prev, productoId, varianteId))}
      onCobrar={openCheckout}
      etiquetaCobrar={seleccion?.etiqueta}
    />
  )

  return (
    <div>
      {/* Desktop: two-pane. Cart column is a fixed, compact width (not a
          flexible fraction) so it reads as a cart card, not a stretched
          panel, regardless of how wide the product grid's own column gets
          on a large monitor (R2A finding A). */}
      <div className="hidden lg:grid lg:grid-cols-[1fr_440px] lg:gap-4 lg:items-start">
        <div className="space-y-3">{productGrid}</div>
        <div className="sticky top-4 rounded-2xl border border-border bg-card p-4">{cartPanel}</div>
      </div>

      {/* Mobile/tablet: product grid + sticky bottom cart bar */}
      <div className="lg:hidden space-y-3 pb-20">
        {productGrid}
        {itemCount > 0 && (
          <button
            onClick={() => setMobileCartOpen(true)}
            className="fixed bottom-4 left-4 right-4 z-40 flex items-center justify-between rounded-2xl bg-primary px-4 py-3.5 text-primary-foreground shadow-xl"
          >
            <span className="flex items-center gap-2 text-sm font-bold">
              <ShoppingCart className="h-4 w-4" /> Ver carrito · {itemCount} producto{itemCount === 1 ? "" : "s"}
            </span>
            <span className="text-sm font-bold">{formatPrice(total)}</span>
          </button>
        )}
      </div>

      <Sheet open={mobileCartOpen} onOpenChange={setMobileCartOpen}>
        {/* R2A finding A (mobile): the bottom-sheet frame itself is
            intentionally edge-to-edge (standard bottom-sheet pattern), but
            its body previously had no horizontal padding at all — only the
            header did — so cart lines/total/Cobrar touched the screen
            edges and lost the "carrito" card feel. A contained, padded,
            width-capped inner wrapper fixes that without touching the
            shared Sheet component (which other surfaces also use). */}
        <SheetContent side="bottom" className="rounded-t-2xl max-h-[85vh] overflow-y-auto pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
          <SheetHeader><SheetTitle>Carrito</SheetTitle></SheetHeader>
          <div className="mx-auto w-full max-w-md px-4 pb-2">{cartPanel}</div>
        </SheetContent>
      </Sheet>

      {checkoutOpen && (
        <CheckoutDialog
          initialMetodo={retryingPendingAttempt ? pendingAttempt?.metodoPago : "EFECTIVO"}
          lockedMetodo={retryingPendingAttempt ? pendingAttempt?.metodoPago : undefined}
          total={total}
          onClose={() => setCheckoutOpen(false)}
          onConfirm={(metodo) => saleMutation.mutate(metodo)}
          loading={saleMutation.isPending}
          onRetiroPersonal={retiroContexto.data && source.retirosUrl && !retryingPendingAttempt && !pendingAttempt && !pendingRetiro ? () => { setCheckoutOpen(false); setRetiroOpen(true) } : undefined}
        />
      )}

      {retiroOpen && source.retirosUrl && (pendingRetiro || retiroContexto.data) && (
        <RetiroPersonalDialog
          retirosUrl={source.retirosUrl}
          cart={cart}
          contexto={retiroContexto.data ?? null}
          pendiente={pendingRetiro}
          onPendienteChange={guardarPendingRetiro}
          onClose={() => setRetiroOpen(false)}
          onAccessLost={source.onAccessLost}
          onPreciosDesactualizados={() => { setRetiroOpen(false); void queryClient.invalidateQueries({ queryKey: source.productosQueryKey }) }}
          onRegistrado={(retiro, replayed, cartEnviado) => {
            // The cart is cleared ONLY after the server confirmed the withdrawal, and only if it is still the cart
            // that was withdrawn (a retried attempt never discards products added afterwards).
            setRetiroOpen(false)
            setMobileCartOpen(false)
            const firma = (lineas: ReadonlyArray<CartLine>) => JSON.stringify(lineas.map((l) => [l.productoId, l.varianteId ?? null, l.cantidad]))
            setCart((actual) => (firma(actual) === firma(cartEnviado) ? [] : actual))
            toast.success(replayed ? "El retiro ya estaba registrado: no se registró dos veces." : `Retiro personal registrado para ${retiro.beneficiarioNombre} · ${formatPrice(retiro.valorComercial)}. No ingresó dinero a Caja.`)
            void queryClient.invalidateQueries({ queryKey: source.productosQueryKey })
            void queryClient.invalidateQueries({ queryKey: retiroContextoQueryKey(source.retirosUrl ?? "") })
          }}
        />
      )}

      {successSale && (
        <SuccessDialog
          venta={successSale}
          onNuevaVenta={() => setSuccessSale(null)}
        />
      )}

      {varianteSelector && (
        <VarianteSelectorDialog
          producto={varianteSelector}
          onClose={() => setVarianteSelector(null)}
          onSelect={(variante) => addVariante(varianteSelector, variante)}
        />
      )}

      {scannerOpen && (
        <BarcodeScanner
          mode="continuous"
          title="Escanear productos"
          onClose={() => setScannerOpen(false)}
          onCode={handleScannedCode}
          paused={scanVarianteSelector !== null || scanAmbiguous !== null}
          announcement={scanAnnouncement}
          footer={
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-white/70">{itemCount} producto{itemCount === 1 ? "" : "s"} en el carrito</p>
                <p className="text-base font-bold">{formatPrice(total)}</p>
              </div>
              <Button type="button" variant="secondary" className="rounded-xl font-semibold gap-1.5" onClick={viewCartFromScanner}>
                <ShoppingCart className="h-4 w-4" /> Ver carrito
              </Button>
            </div>
          }
        />
      )}

      {/* Rendered after the scanner so these Radix portals stack above it. */}
      {scanVarianteSelector && (
        <VarianteSelectorDialog
          producto={scanVarianteSelector}
          onClose={() => setScanVarianteSelector(null)}
          onSelect={(variante) => pickScannedVariante(scanVarianteSelector, variante)}
        />
      )}

      {scanAmbiguous && (
        <AmbiguousBarcodeDialog
          matches={scanAmbiguous}
          onClose={() => setScanAmbiguous(null)}
          onSelect={pickAmbiguousMatch}
        />
      )}
    </div>
  )
}

// F9 §6.4: a code shared by several articles (historical duplicates) is
// never resolved automatically — the cashier picks the right one.
function AmbiguousBarcodeDialog({
  matches,
  onClose,
  onSelect,
}: {
  matches: Array<BarcodeMatch<CajaProducto, CajaVariante>>
  onClose: () => void
  onSelect: (match: BarcodeMatch<CajaProducto, CajaVariante>) => void
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xs sm:max-w-sm rounded-2xl">
        <DialogHeader><DialogTitle>Elegí el producto</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground -mt-2">Este código está asignado a más de un artículo.</p>
        <div className="space-y-1.5 max-h-[50vh] overflow-y-auto">
          {matches.map((match) => {
            const label = match.kind === "variante" ? `${match.producto.nombre} — ${match.variante.nombre}` : match.producto.nombre
            const precio = match.kind === "variante" ? match.variante.precio : match.producto.precio
            const key = match.kind === "variante" ? `v-${match.variante.id}` : `p-${match.producto.id}`
            return (
              <button
                key={key}
                onClick={() => onSelect(match)}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-border px-3 py-2.5 text-left"
              >
                <ProductoMiniatura src={match.producto.imagenUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg" iconClassName="h-4 w-4" />
                <span className="min-w-0 flex-1 text-sm font-medium">{label}</span>
                <span className="text-sm font-bold">{formatPrice(precio)}</span>
              </button>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function VarianteSelectorDialog({
  producto,
  onClose,
  onSelect,
}: {
  producto: CajaProducto
  onClose: () => void
  onSelect: (variante: CajaVariante) => void
}) {
  const activas = producto.variantes.filter((v) => v.activo)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xs sm:max-w-sm rounded-2xl">
        {/* T7-F3: ProductoVariante has no image of its own in the schema, so the
            picker shows the product image once (no repeated thumbnail per row). */}
        <DialogHeader>
          <div className="flex items-center gap-3">
            <ProductoMiniatura src={producto.imagenUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl" iconClassName="h-5 w-5" />
            <DialogTitle className="min-w-0 text-left">Elegí una variante — {producto.nombre}</DialogTitle>
          </div>
        </DialogHeader>
        {activas.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No hay variantes disponibles</p>
        ) : (
          <div className="space-y-1.5 max-h-[50vh] overflow-y-auto">
            {activas.map((v) => {
              const sellable = isProductSellable({ activo: true, controlStock: v.controlStock, stockCantidad: v.stockCantidad })
              return (
                <button
                  key={v.id}
                  onClick={() => sellable && onSelect(v)}
                  disabled={!sellable}
                  className={cn(
                    "flex w-full items-center justify-between rounded-xl border border-border px-3 py-2.5 text-left",
                    !sellable && "opacity-50 cursor-not-allowed"
                  )}
                >
                  <span className="text-sm font-medium">{v.nombre}</span>
                  <span className="flex items-center gap-2">
                    {!sellable && <span className="text-[10px] font-semibold text-red-600">Sin stock</span>}
                    <span className="text-sm font-bold">{formatPrice(v.precio)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function CartPanel({
  cart,
  imagenes,
  onUpdateQuantity,
  onRemove,
  onCobrar,
  etiquetaCobrar = "Cobrar",
}: {
  cart: CartLine[]
  // T7-F3: looked up from the catalog already loaded — the persisted cart line
  // shape is unchanged.
  imagenes?: ReadonlyMap<string, string | null>
  onUpdateQuantity: (productoId: string, cantidad: number, varianteId?: string | null) => void
  onRemove: (productoId: string, varianteId?: string | null) => void
  onCobrar: () => void
  etiquetaCobrar?: string
}) {
  const total = cartTotal(cart)
  if (cart.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Agregá productos para empezar una venta</p>
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="space-y-2 max-h-[50vh] overflow-y-auto">
        {cart.map((line) => (
          <div key={`${line.productoId}-${line.varianteId ?? ""}`} className="flex items-center gap-2">
            <ProductoMiniatura src={imagenes?.get(line.productoId)} alt="" className="h-10 w-10 shrink-0 rounded-lg" iconClassName="h-4 w-4" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium truncate">{line.nombre}{line.varianteNombre ? ` — ${line.varianteNombre}` : ""}</p>
              <p className="text-xs text-muted-foreground">{formatPrice(line.precio)} c/u</p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button variant="outline" size="icon" className="h-7 w-7 rounded-full" onClick={() => onUpdateQuantity(line.productoId, line.cantidad - 1, line.varianteId)}>
                <Minus className="h-3 w-3" />
              </Button>
              <span className="w-6 text-center text-sm font-semibold tabular-nums">{line.cantidad}</span>
              <Button variant="outline" size="icon" className="h-7 w-7 rounded-full" onClick={() => onUpdateQuantity(line.productoId, line.cantidad + 1, line.varianteId)}>
                <Plus className="h-3 w-3" />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full text-muted-foreground" onClick={() => onRemove(line.productoId, line.varianteId)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-border pt-2 flex items-center justify-between">
        <span className="text-sm font-semibold">Total</span>
        <span className="text-lg font-bold">{formatPrice(total)}</span>
      </div>
      <Button className="w-full h-11 rounded-xl font-bold" onClick={onCobrar}>{etiquetaCobrar}</Button>
    </div>
  )
}

function CheckoutDialog({
  initialMetodo = "EFECTIVO",
  lockedMetodo,
  total,
  onClose,
  onConfirm,
  loading,
  onRetiroPersonal,
}: {
  initialMetodo?: MetodoPagoVenta
  lockedMetodo?: MetodoPagoVenta
  total: number
  onClose: () => void
  onConfirm: (metodo: MetodoPagoVenta) => void
  loading: boolean
  /** T7-F1: shown next to the payment methods, but it opens the separate personal-withdrawal form. */
  onRetiroPersonal?: () => void
}) {
  const [metodo, setMetodo] = useState<MetodoPagoVenta>(initialMetodo)
  return (
    <Dialog open onOpenChange={(open) => !open && !loading && onClose()}>
      {/* R2A finding A (desktop): the shared DialogContent already ships an
          `sm:max-w-lg` (512px) default. An unscoped override like
          `max-w-xs` alone only wins below the `sm` breakpoint — tailwind-
          merge keeps both classes since they occupy different responsive
          slots, so any viewport >= 640px (most real desktop/laptop windows,
          not just very wide monitors) silently fell back to 512px. Matching
          the SAME `sm:` slot is what actually overrides it. */}
      <DialogContent className="max-w-xs sm:max-w-sm rounded-2xl">
        <DialogHeader><DialogTitle>Cobrar {formatPrice(total)}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2">
            <MetodoButton label="Efectivo" icon={<Banknote className="h-4 w-4" />} active={metodo === "EFECTIVO"} disabled={Boolean(lockedMetodo && lockedMetodo !== "EFECTIVO")} onClick={() => setMetodo("EFECTIVO")} />
            <MetodoButton label="Transferencia" icon={<CreditCard className="h-4 w-4" />} active={metodo === "TRANSFERENCIA"} disabled={Boolean(lockedMetodo && lockedMetodo !== "TRANSFERENCIA")} onClick={() => setMetodo("TRANSFERENCIA")} />
            <MetodoButton label="Otro" icon={<Receipt className="h-4 w-4" />} active={metodo === "OTRO"} disabled={Boolean(lockedMetodo && lockedMetodo !== "OTRO")} onClick={() => setMetodo("OTRO")} />
          </div>
          {onRetiroPersonal && !lockedMetodo && (
            <button
              type="button"
              data-testid="checkout-retiro-personal"
              onClick={onRetiroPersonal}
              disabled={loading}
              className="flex w-full items-center gap-2 rounded-xl border border-dashed border-amber-400 px-3 py-2.5 text-left text-sm font-semibold text-amber-900 dark:border-amber-700 dark:text-amber-200"
            >
              <PackageMinus className="h-4 w-4 shrink-0" />
              <span>Retiro personal<span className="block text-xs font-normal opacity-80">Mercadería que sale sin pago (empleado, familiar o dueño)</span></span>
            </button>
          )}
          {lockedMetodo && <p className="text-xs text-muted-foreground">El reintento conserva el mismo medio y destino para evitar registrar la venta dos veces.</p>}
          <Button
            className="w-full h-11 rounded-xl font-bold"
            disabled={loading || !isValidMetodoPagoVenta(metodo)}
            onClick={() => onConfirm(metodo)}
          >
            {loading ? "Registrando…" : `Confirmar venta · ${formatPrice(total)}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function MetodoButton({ label, icon, active, disabled = false, onClick }: { label: string; icon: React.ReactNode; active: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold",
        active ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"
      )}
    >
      {icon}
      {label}
    </button>
  )
}

function SuccessDialog({ venta, onNuevaVenta }: { venta: VentaResumen; onNuevaVenta: () => void }) {
  const unidades = totalUnidadesVenta(venta.items)
  return (
    <Dialog open onOpenChange={(open) => !open && onNuevaVenta()}>
      <DialogContent className="max-w-xs sm:max-w-sm rounded-2xl text-center">
        <div className="flex flex-col items-center gap-2 py-2">
          <CheckCircle2 className="h-12 w-12 text-emerald-500" aria-hidden="true" />
          {/* The visible heading IS the dialog's accessible title (Radix requires a DialogTitle). */}
          <DialogTitle className="font-bold text-lg leading-7">Venta registrada</DialogTitle>
          <p className="text-2xl font-bold">{formatPrice(venta.total)}</p>
          <DialogDescription className="text-xs text-muted-foreground">
            {venta.metodoPago} · {formatUnidadesVenta(unidades)} · {new Date(venta.createdAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}
          </DialogDescription>
          <p className="text-[10px] text-muted-foreground">#{venta.id.slice(0, 8)}</p>
        </div>
        <Button className="w-full h-11 rounded-xl font-bold" onClick={onNuevaVenta}>Nueva venta</Button>
      </DialogContent>
    </Dialog>
  )
}

// ============================================
// RESUMEN — today's totals + recent sales (section 21)
// ============================================
function ResumenView({ negocioId, onIrAVender }: { negocioId: string; onIrAVender?: () => void }) {
  // ONE sale detail for «Ventas recientes» and «Ventas anteriores»: the shared full
  // detail (caja-devoluciones.tsx) — products, state, history, «Gestionar venta»,
  // «Anular venta», the owner's correction. Only one sale is open at a time.
  const [ventaAbiertaId, setVentaAbiertaId] = useState<string | null>(null)
  const devolucionesEndpoints = useMemo(() => ownerDevolucionesEndpoints(negocioId, onIrAVender), [negocioId, onIrAVender])
  const { data, isLoading } = useQuery<{
    ventasHoy: VentaResumen[]
    resumenHoy: Record<string, number>
    devolucionesPorVenta?: Record<string, { totalDevuelto: number; estadoDevolucion: EstadoDevolucionVenta }>
    // F4-B: current lines of owner-corrected sales (absent = never corrected).
    correccionesPorVenta?: Record<string, { secuencia: number; items: VentaItemSnapshot[] }>
    // F4-C5 (D7): owner-only breakdown (absent on an older server).
    desgloseHoy?: DesgloseHoy
    // F10-C1c: cash outflows of the day by nature (absent on an older server).
    egresosHoy?: EgresosHoy
  }>({
    queryKey: ["negocio-caja-ventas-hoy", negocioId],
    queryFn: async () => {
      const res = await fetch("/api/negocio/caja/ventas")
      if (!res.ok) throw new Error("Error al obtener las ventas")
      return res.json()
    },
    refetchInterval: 15000,
  })

  if (isLoading) return <div className="py-12 text-center text-sm text-muted-foreground">Cargando…</div>

  const resumen = data?.resumenHoy
  const ventas = data?.ventasHoy ?? []
  // F4-B: a corrected sale is shown with its CURRENT lines; the original rows
  // and the corrections stay in the sale history (Anular o devolver / Ver historial).
  const conLineasVigentes = (venta: VentaResumen): VentaResumen => {
    const vigentes = data?.correccionesPorVenta?.[venta.id]
    return vigentes ? { ...venta, items: vigentes.items.filter((item) => item.cantidad > 0) } : venta
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <SummaryCard label="Total vendido hoy" value={formatPrice(resumen?.totalVendido ?? 0)} highlight />
        <SummaryCard label="Ventas" value={String(resumen?.cantidadVentas ?? 0)} />
        <SummaryCard label="Efectivo" value={formatPrice(resumen?.totalEfectivo ?? 0)} />
        <SummaryCard label="Transferencia" value={formatPrice(resumen?.totalTransferencia ?? 0)} />
        <SummaryCard label="Devoluciones hoy" value={formatPrice(resumen?.totalDevuelto ?? 0)} />
        <SummaryCard label="Neto hoy" value={formatPrice(resumen?.totalNeto ?? resumen?.totalVendido ?? 0)} />
      </div>
      {data?.desgloseHoy && <DesgloseCambiosHoy desglose={data.desgloseHoy} />}
      {data?.egresosHoy && <ResumenEgresosHoy egresos={data.egresosHoy} />}
      {/* T7-F1: personal withdrawals of merchandise (owner only; never sales nor money). */}
      <OwnerRetirosPersonales />

      <div>
        <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground mb-1.5">
          <History className="h-3.5 w-3.5" /> Ventas recientes
        </p>
        {ventas.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Todavía no registraste ventas hoy</p>
        ) : (
          <div className="space-y-1.5">
            {/* P2-T56-R2A section 12: compact by default (total, real unit
                count — never line count, method, time); tap for the full
                per-line breakdown instead of pre-expanding every sale. */}
            {ventas.map((v) => {
              const unidades = totalUnidadesVenta(conLineasVigentes(v).items)
              return (
                <button
                  key={v.id}
                  onClick={() => setVentaAbiertaId(v.id)}
                  className="flex w-full items-center justify-between rounded-xl border border-border/60 px-3 py-2 text-left hover:bg-muted/40"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">{formatPrice(v.total)}{data?.devolucionesPorVenta?.[v.id] && <EstadoDevolucionBadge estado={data.devolucionesPorVenta[v.id].estadoDevolucion} />}{data?.correccionesPorVenta?.[v.id] && <CorregidaBadge />}</p>
                    <p className="text-[11px] text-muted-foreground truncate">{formatUnidadesVenta(unidades)} · {etiquetaMetodoVenta(v.metodoPago)}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{new Date(v.createdAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {ventaAbiertaId && <VentaDevolucionesDialog key={ventaAbiertaId} ventaId={ventaAbiertaId} endpoints={devolucionesEndpoints} onClose={() => setVentaAbiertaId(null)} />}

      <div className="border-t pt-3">
        <CajaVentasHistorial endpoints={devolucionesEndpoints} titulo="Buscar ventas anteriores (gestionar, devolver o anular)" />
      </div>
      <div className="border-t pt-3">
        <OwnerDevolucionesHistorial url="/api/negocio/caja/devoluciones" queryKey={[...devolucionesEndpoints.queryScope, "operaciones"]} />
      </div>
    </div>
  )
}

interface DesgloseHoy {
  porCambios: { cantidadVentas: number; ventas: number; cantidadDevoluciones: number; devuelto: number }
  reintegrosPagados: { EFECTIVO: number; TRANSFERENCIA: number; OTRO: number; total: number; cantidad: number; porCambios: number }
  reintegrosPendientes: { total: number; cantidad: number }
  reintegrosPendientesHoy: { total: number; cantidad: number }
  compensacionInterna: number
}

// F4-C5 (D7): exchanges, refunds actually paid (by method, on the day they were
// paid), pending refunds (never money already handed back) and the internal
// compensation (a credit, never money). Owner only.
function DesgloseCambiosHoy({ desglose }: { desglose: DesgloseHoy }) {
  const r = desglose.reintegrosPagados
  return (
    <div className="space-y-2" data-testid="desglose-cambios-hoy">
      <div className="rounded-2xl bg-muted/50 p-3 text-xs">
        <p className="font-semibold">Por cambios (hoy)</p>
        <p>De lo vendido: {formatPrice(desglose.porCambios.ventas)} en {desglose.porCambios.cantidadVentas} venta{desglose.porCambios.cantidadVentas === 1 ? "" : "s"} · De lo devuelto: {formatPrice(desglose.porCambios.devuelto)}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-muted/50 p-3 text-xs">
          <p className="text-[11px] text-muted-foreground">Reintegros pagados hoy</p>
          <p className="text-lg font-bold">{formatPrice(r.total)}</p>
          <p>Efectivo {formatPrice(r.EFECTIVO)} · Transferencia {formatPrice(r.TRANSFERENCIA)} · Otro {formatPrice(r.OTRO)}</p>
          {r.porCambios > 0 && <p className="text-muted-foreground">De los cuales por cambios: {formatPrice(r.porCambios)}</p>}
        </div>
        <div className="rounded-2xl bg-amber-50 p-3 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="text-[11px]">Reintegros pendientes (no entregados)</p>
          <p className="text-lg font-bold">{formatPrice(desglose.reintegrosPendientes.total)}</p>
          <p>{desglose.reintegrosPendientes.cantidad} abierto{desglose.reintegrosPendientes.cantidad === 1 ? "" : "s"} · generados hoy: {formatPrice(desglose.reintegrosPendientesHoy.total)}</p>
        </div>
      </div>
      <div className="rounded-2xl bg-muted/50 p-3 text-xs">
        <p className="text-[11px] text-muted-foreground">Compensación interna (crédito, no es dinero)</p>
        <p className="text-lg font-bold">{formatPrice(desglose.compensacionInterna)}</p>
      </div>
    </div>
  )
}

function SummaryCard({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={cn("rounded-2xl p-3", highlight ? "bg-primary/10" : "bg-muted/50")}>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={cn("text-lg font-bold", highlight && "text-primary")}>{value}</p>
    </div>
  )
}
