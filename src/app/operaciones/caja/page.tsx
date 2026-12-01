"use client"

// ============================================
// T7-F2 — DeliGO Operaciones: Caja en modo terminal (PC de mostrador)
// ============================================
// Misma Caja que la del celular del empleado (VenderView, turno, salidas, ventas anteriores con
// devoluciones y cambios), con diseño de escritorio: catálogo y búsqueda a la izquierda, carrito siempre
// visible a la derecha, total y «Cobrar» destacados (diseño lg de VenderView, sin el ancho máximo del
// celular). Todas las operaciones van a las MISMAS rutas /api/operativo/caja/[slug]/** con el contexto de
// terminal (lo agrega el proveedor): el servidor atribuye cada una al responsable identificado con su PIN
// y registra la terminal en la auditoría. El lector USB se escucha cuando el foco no está en un campo.

import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { BadgeCheck, ClipboardList, Package, PackageCheck, ShoppingCart, Tag, Wallet } from "lucide-react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { VenderView, type CajaVenderSource } from "@/components/business/caja-tab"
import { OperationalShiftPanel } from "@/components/business/operational-shift-panel"
import { CajaVentasHistorial, type CajaDevolucionesEndpoints } from "@/components/business/caja-devoluciones"
import { CajaSalidasCajero } from "@/components/business/caja-salidas-cajero"
import { hayAltaPendiente } from "@/lib/catalogo-pendientes"
import { useCajaTerminal } from "@/components/operaciones/caja-terminal-provider"

type Pestana = "vender" | "turno" | "ventas" | "salidas"

const PESTANAS: Array<{ id: Pestana; texto: string; icono: typeof ShoppingCart }> = [
  { id: "vender", texto: "Vender", icono: ShoppingCart },
  { id: "turno", texto: "Turno", icono: Wallet },
  { id: "ventas", texto: "Ventas anteriores", icono: ClipboardList },
  { id: "salidas", texto: "Salidas de Caja", icono: Wallet },
]

export default function TerminalCajaPage() {
  const t = useCajaTerminal()
  const { negocio, responsable } = t
  const [pestana, setPestana] = useState<Pestana>("vender")
  const [turnoAbiertoId, setTurnoAbiertoId] = useState<string | null | undefined>(undefined)
  const [turnoResumen, setTurnoResumen] = useState<{ id: string; cajaNombre: string } | null>(null)
  const conTurno = typeof turnoAbiertoId === "string"
  const base = `/api/operativo/caja/${encodeURIComponent(negocio.slug)}`
  const recargar = t.recargar

  // 401 de una ruta de Caja: la identificación terminó o cambió → se vuelve a leer el contexto.
  const accesoPerdido = useCallback(() => recargar(), [recargar])

  const source = useMemo<CajaVenderSource>(() => ({
    attemptScope: t.attemptScope,
    productosUrl: `${base}/productos`,
    productosQueryKey: ["terminal-caja-productos", responsable.empleadoId, negocio.id],
    categoriasUrl: null,
    categoriasQueryKey: ["terminal-caja-categorias", responsable.empleadoId, negocio.id],
    ventasUrl: `${base}/ventas`,
    ventasHoyQueryKey: null,
    retirosUrl: `${base}/retiros-personales`,
    onAccessLost: accesoPerdido,
    lectorUsbGlobal: true,
  }), [t.attemptScope, base, responsable.empleadoId, negocio.id, accesoPerdido])

  const devoluciones = useMemo<CajaDevolucionesEndpoints>(() => ({
    historialUrl: `${base}/ventas/historial`,
    ventaUrl: (id) => `${base}/ventas/${encodeURIComponent(id)}/devoluciones`,
    reintegroUrl: (id) => `${base}/devoluciones/${encodeURIComponent(id)}/reintegro`,
    queryScope: ["terminal-caja-devoluciones", responsable.empleadoId, negocio.id],
    invalidateAlso: [["terminal-caja-productos", responsable.empleadoId, negocio.id]],
    irAVender: () => setPestana("vender"),
    comercial: {
      contexto: { negocioId: negocio.id, actor: `EMPLEADO:${responsable.empleadoId}` },
      cambioUrl: (id) => `${base}/ventas/${encodeURIComponent(id)}/cambios`,
      cotizacionUrl: (id) => `${base}/ventas/${encodeURIComponent(id)}/cambios/cotizacion`,
      verificarCambioUrl: (id) => `${base}/ventas/${encodeURIComponent(id)}/cambios/verificacion`,
      verificarAdicionalUrl: (id) => `${base}/ventas/${encodeURIComponent(id)}/adicionales/verificacion`,
      cadenaUrl: (id) => `${base}/ventas/${encodeURIComponent(id)}/cadena`,
      catalogo: { productosUrl: source.productosUrl, queryKey: source.productosQueryKey },
    },
  }), [base, responsable.empleadoId, negocio.id, source.productosUrl, source.productosQueryKey])

  return (
    <main className="min-h-[calc(100vh-3.25rem)] bg-background">
      <div className="mx-auto w-full max-w-[1600px] space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Secciones de Caja" className="flex flex-wrap gap-1.5">
            {PESTANAS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={pestana === p.id ? "default" : "outline"}
                className="h-10 gap-1.5 rounded-xl"
                aria-pressed={pestana === p.id}
                onClick={() => setPestana(p.id)}
              >
                <p.icono className="h-4 w-4" /> {p.texto}
              </Button>
            ))}
          </nav>
          <span
            data-testid="terminal-indicador-turno"
            className={cn(
              "ml-auto flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-semibold",
              conTurno && turnoResumen?.id === turnoAbiertoId
                ? "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"
                : "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
            )}
          >
            <BadgeCheck className="h-4 w-4" />
            {conTurno && turnoResumen?.id === turnoAbiertoId ? `Turno abierto · ${turnoResumen.cajaNombre}` : turnoAbiertoId === undefined ? "Verificando turno…" : "Sin turno abierto"}
          </span>
        </div>

        {/* El panel de turno siempre está montado (informa el turno al resto); se ve en «Turno» o si no hay turno. */}
        <section className={cn(pestana === "turno" || (pestana === "vender" && turnoAbiertoId === null) ? "block" : "hidden")} aria-label="Caja y turno">
          <OperationalShiftPanel
            slug={negocio.slug}
            negocioId={negocio.id}
            empleadoId={responsable.empleadoId}
            empleadoNombre={responsable.nombre}
            onAccessLost={accesoPerdido}
            onTurnoChange={setTurnoAbiertoId}
            onTurnoResumen={setTurnoResumen}
          />
        </section>

        <section className={pestana === "vender" ? "block" : "hidden"} aria-label="Vender" id="caja-vender">
          <VenderView negocioId={negocio.id} source={source} />
        </section>

        {pestana === "ventas" && (
          <section aria-label="Ventas anteriores" className="rounded-2xl border border-border bg-card p-3">
            <CajaVentasHistorial endpoints={devoluciones} titulo="Ventas anteriores: gestionar, devolver o anular" />
          </section>
        )}

        {pestana === "salidas" && (
          <CajaSalidasCajero slug={negocio.slug} negocioId={negocio.id} empleadoId={responsable.empleadoId} turnoKey={turnoAbiertoId} onAccessLost={accesoPerdido} />
        )}

        <nav aria-label="Otras funciones de Caja" className="grid gap-2 sm:grid-cols-3">
          <Button asChild variant="outline" className="h-11 justify-start rounded-xl text-sm">
            <Link href="/operaciones/caja/recepciones"><PackageCheck className="mr-2 h-4 w-4" />Recibir mercadería</Link>
          </Button>
          <EtiquetasAcceso slug={negocio.slug} />
          <CatalogoAcceso slug={negocio.slug} />
        </nav>
      </div>
    </main>
  )
}

function EtiquetasAcceso({ slug }: { slug: string }) {
  const { data } = useQuery<{ pendientes: number }>({
    queryKey: ["terminal-etiquetas-pendientes", slug],
    queryFn: async () => {
      const res = await fetch(`/api/operativo/caja/${encodeURIComponent(slug)}/etiquetas-precio?estado=PENDIENTES`, { cache: "no-store" })
      if (!res.ok) throw new Error("etiquetas")
      return res.json()
    },
  })
  const n = data?.pendientes ?? 0
  return (
    <Button asChild variant={n > 0 ? "default" : "outline"} className="h-11 justify-start rounded-xl text-sm">
      <Link href="/operaciones/caja/etiquetas"><Tag className="mr-2 h-4 w-4" />{n > 0 ? `Etiquetas: ${n} pendientes` : "Etiquetas de góndola"}</Link>
    </Button>
  )
}

function CatalogoAcceso({ slug }: { slug: string }) {
  const { data } = useQuery<{ operadorId?: string; permisos: { vigente: boolean } }>({
    queryKey: ["terminal-catalogo-permisos", slug],
    queryFn: async () => {
      const res = await fetch(`/api/operativo/caja/${encodeURIComponent(slug)}/catalogo?soloPermisos=1`, { cache: "no-store" })
      if (!res.ok) throw new Error("catalogo")
      return res.json()
    },
  })
  // T7-F4: con el permiso vencido, el acceso aparece sólo si ESTE responsable dejó un guardado sin confirmar.
  const pendiente = !data?.permisos.vigente && hayAltaPendiente(slug, data?.operadorId)
  if (!data?.permisos.vigente && !pendiente) return null
  return (
    <Button asChild variant="outline" className="h-11 justify-start rounded-xl text-sm">
      <Link href="/operaciones/caja/productos"><Package className="mr-2 h-4 w-4" />{pendiente ? "Productos: guardado sin confirmar" : "Productos (carga del catálogo)"}</Link>
    </Button>
  )
}
