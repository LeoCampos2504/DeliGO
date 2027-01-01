"use client"

import { useRef, useState, type ReactNode } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Archive, Loader2, RefreshCw, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import type { Modo, Plazos } from "@/lib/retencion-invitados/control"
import type { EstadoRetencion, Impedimento, Suceso } from "@/lib/retencion-invitados/panel"
import type { Alcance, Conteo } from "@/lib/retencion-invitados/situacion"

// ============================================
// T7-F19-C7 etapa 3 — Conservación de datos de invitados
// ============================================
// Muestra y pide; nunca decide. Que un plazo valga o que se pueda activar lo resuelve la base (M85, M90 y M91), y esta pantalla muestra su respuesta.
// No recupera bases, no repone objetos ni levanta bloqueos del registro: eso es de la herramienta del operador, con el servicio aislado.

const RUTA = "/api/superadmin/retencion-invitados"
const CLAVE = ["superadmin-retencion-invitados"]
const MOTIVO_MIN = 10
const MOTIVO_MAX = 500

const MODO: Record<Modo, { titulo: string; que: string; clase: string }> = {
  APAGADO: { titulo: "Apagado", que: "No se cuenta ni se retira nada.", clase: "bg-muted text-foreground" },
  SIMULACION: { titulo: "Simulación", que: "Sólo cuenta a qué pedidos les tocaría. No cambia ninguno.", clase: "bg-blue-500/15 text-blue-800 dark:text-blue-300" },
  ACTIVO: { titulo: "Activo", que: "Retira datos todos los días. Lo retirado no se recupera.", clase: "bg-red-500/15 text-red-800 dark:text-red-300" },
}
const FASES: Array<[keyof Conteo, string, string]> = [
  ["fase_a", "Fase A · Cerrar accesos", "Nadie vuelve a entrar al pedido como invitado."],
  ["fase_b", "Fase B · Retirar datos", "Nombre, destino, notas y mensajes del invitado."],
  ["fase_c", "Fase C · Cortar vínculos", "Lo que une el pedido con el navegador que lo hizo."],
]
const MOTIVOS: Record<string, string> = {
  lista: "Listos", pedido_abierto: "Pedido abierto", sin_fecha_de_cierre: "Sin fecha de cierre", sin_plazo: "Sin plazo definido", en_plazo: "Todavía en plazo",
  retenido: "Con retención o en gracia", denunciado: "Denunciado, sin decidir", adjunto_pendiente: "Con archivos sin borrar", ocupado: "Ocupado por otra operación", ya_hecha: "Ya estaba hecha",
}
const IMPEDIMENTOS: Record<Impedimento, string> = {
  production: "Estás en Production: la base no permite activarla hasta que se certifique F19-D y se aprueben los plazos legales.",
  plazos_incompletos: "Faltan plazos o la política sobre los mensajes.",
  sin_simulacion: "Falta una simulación con la configuración actual.",
  simulacion_vencida: "La última simulación tiene más de 24 horas.",
  registro_sin_iniciar: "El registro externo no está iniciado.",
  registro_bloqueado: "El registro externo tiene un bloqueo sin resolver.",
  registro_sin_configurar: "Este servidor no tiene configurado el registro externo.",
}
const INVALIDA: Record<string, string> = {
  plazos_incompletos: "No sirve para activar: faltan plazos o la política sobre los mensajes.",
  configuracion_cambiada: "No sirve para activar: alguien cambió la configuración mientras se contaba.",
  fuera_de_simulacion: "No sirve para activar: alguien cambió el modo mientras se contaba.",
}
const DETENIDA: Record<string, string> = {
  registro_apagado: "el registro externo no está configurado", registro_no_disponible: "el registro externo no respondió", registro_no_integro: "el registro externo tiene un problema",
  apagada: "se apagó durante la corrida", tiempo: "se cumplió el tiempo; sigue en la próxima", limite: "se cumplió el tope; sigue en la próxima",
}
const ALERTAS: Record<string, string> = {
  LATIDO_ATRASADO: "Latido atrasado: más de 15 minutos", REGISTRO_INACCESIBLE: "No se puede leer el registro externo", DECISIONES_SIN_EXPORTAR: "Hay decisiones sin exportar hace más de 15 minutos",
  BAJAS_DEMORADAS: "Hay bajas de cuenta demoradas", BAJAS_EN_REVISION: "Hay bajas de cuenta en revisión", EVIDENCIA_VENCIDA: "Hay contenido que una retención terminada ya no protege",
  CONFLICTO: "El registro tiene un conflicto", REGISTRO_ALTERADO: "El registro fue alterado: lo irreversible está suspendido", COPIA_ATRASADA: "Falta la copia diaria", BASE_SIN_DURABILIDAD: "La base podría perder datos confirmados en un corte",
}
const BLOQUEOS = { recuperacion: "En recuperación", conflicto: "Conflicto", alteracion: "Alteración confirmada" } as const
const CAMPOS: Array<[Exclude<keyof Plazos, "enmascararNegocio">, string, string, number]> = [
  ["diasAcceso", "Cerrar accesos (A)", "Días desde que el pedido se entregó o canceló. Mínimo 30.", 30],
  ["diasDatos", "Retirar datos (B)", "Días desde el cierre. Nunca corre antes que A.", 1],
  ["diasVinculos", "Cortar vínculos (C)", "Días desde el cierre. Nunca corre antes que B.", 1],
  ["diasAuditoria", "Espera después del último acceso", "Días desde que se cerró el último acceso. También demora C.", 0],
]

const fecha = (x: string) => new Date(x).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short", hourCycle: "h23" })
const hace = (ms: number) => { const min = Math.round(ms / 60_000); return min < 1 ? "hace menos de un minuto" : min < 120 ? `hace ${min} min` : `hace ${Math.round(min / 60)} h` }
const politica = (x: boolean | null) => (x === null ? "sin definir" : x ? "se ocultan" : "se conservan")

async function pedir<T>(ruta: string, init?: RequestInit): Promise<T> {
  const res = await fetch(ruta, { cache: "no-store", ...init })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ?? "No se pudo completar. Revisá la conexión.")
  return data as T
}
const enviar = <T,>(ruta: string, method: string, body?: unknown) =>
  pedir<T>(ruta, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })

/** Dos toques en el mismo instante ven el mismo `isPending`: el segundo se descarta acá. */
function useUnaVez() {
  const enviando = useRef(false)
  return { enviar: (hacer: () => void) => { if (!enviando.current) { enviando.current = true; hacer() } }, listo: () => { enviando.current = false } }
}

export function RetencionInvitadosTab() {
  const queryClient = useQueryClient()
  const estado = useQuery({ queryKey: CLAVE, queryFn: () => pedir<EstadoRetencion>(RUTA) })
  const [destino, setDestino] = useState<Modo | null>(null)
  const unaVez = useUnaVez()
  const refrescar = () => queryClient.invalidateQueries({ queryKey: CLAVE })
  const simular = useMutation({
    mutationFn: () => enviar<{ situacion: Conteo; invalida: string | null }>(`${RUTA}/simulacion`, "POST"),
    onSuccess: (r) => (r.invalida ? toast.warning("Simulación hecha", { description: INVALIDA[r.invalida] }) : toast.success("Simulación hecha", { description: "Sirve para activar durante 24 horas, si no cambiás la configuración." })),
    onError: (e: Error) => toast.error("No se completó la simulación", { description: e.message }),
    onSettled: () => { unaVez.listo(); return refrescar() },
  })
  const contar = useMutation({
    mutationFn: () => pedir<{ situacion: Conteo; alcance: Alcance }>(`${RUTA}/conteo`),
    onError: (e: Error) => toast.error("No se pudo contar", { description: e.message }),
  })

  if (estado.isPending) return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin" aria-label="Cargando" /></div>
  if (!estado.data) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive space-y-3" role="alert">
        <p>No se pudo cargar la conservación de datos. {estado.error?.message}</p>
        <Button variant="outline" size="sm" onClick={() => void estado.refetch()}>Reintentar</Button>
      </div>
    )
  }
  const r = estado.data
  const i = r.incidencias

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Conservación de datos de invitados</h2>
          <p className="text-sm text-muted-foreground">Qué pasa, con el tiempo, con los datos de quienes compraron sin cuenta. Importes, stock, caja y estados no cambian nunca.</p>
        </div>
        <Button variant="ghost" size="icon" className="shrink-0" onClick={() => void estado.refetch()} disabled={estado.isFetching} aria-label="Actualizar">
          <RefreshCw className={cn("h-4 w-4", estado.isFetching && "animate-spin")} />
        </Button>
      </div>
      {estado.isError && <p className="text-sm text-destructive" role="alert">No se pudo actualizar. Esto puede estar viejo.</p>}

      <Seccion titulo="Modo" id="modo">
        <div className="flex items-center gap-3">
          <Archive className="h-5 w-5 text-muted-foreground shrink-0" aria-hidden="true" />
          <div>
            <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-sm font-bold", MODO[r.modo].clase)} data-modo={r.modo}>{MODO[r.modo].titulo}</span>
            <p className="text-sm text-muted-foreground mt-1">{MODO[r.modo].que}</p>
          </div>
        </div>
        {r.modo !== "ACTIVO" && r.impedimentos.length > 0 && (
          <div className="rounded-xl bg-muted/50 p-3 text-sm">
            <p className="font-semibold">Para activar falta:</p>
            <ul className="list-disc pl-5 mt-1 space-y-0.5 text-muted-foreground">{r.impedimentos.map((x) => <li key={x}>{IMPEDIMENTOS[x]}</li>)}</ul>
          </div>
        )}
        {r.modo === "ACTIVO" && r.impedimentos.some((x) => x.startsWith("registro_")) && (
          <p className="text-sm text-destructive" role="alert">Está activa, pero no avanza: {r.impedimentos.filter((x) => x.startsWith("registro_")).map((x) => IMPEDIMENTOS[x]).join(" ")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {r.modo === "APAGADO" && <Button size="sm" variant="outline" onClick={() => setDestino("SIMULACION")}>Pasar a simulación</Button>}
          {r.modo === "SIMULACION" && <Button size="sm" variant="destructive" onClick={() => setDestino("ACTIVO")} disabled={r.impedimentos.length > 0}>Activar</Button>}
          {r.modo !== "APAGADO" && <Button size="sm" variant="outline" onClick={() => setDestino("APAGADO")}>Apagar</Button>}
        </div>
      </Seccion>

      {/* Con otra versión se vuelve a montar: nunca se edita sobre valores que otra persona ya cambió. */}
      <FormularioPlazos key={`${r.version}-${r.modo}`} estado={r} alTerminar={refrescar} />

      <Seccion titulo="Simulación" id="simulacion">
        {r.simulacion
          ? <p className="text-sm text-muted-foreground">Última válida: {fecha(r.simulacion.en)}. Sirve para activar hasta el {fecha(r.simulacion.vence)}.</p>
          : <p className="text-sm text-muted-foreground">No hay ninguna simulación válida para la configuración actual.</p>}
        {r.simulacion && <TablaConteo conteo={r.simulacion.situacion} alcance={r.simulacion.alcance} />}
        <Button size="sm" onClick={() => unaVez.enviar(() => simular.mutate())} disabled={r.modo !== "SIMULACION" || simular.isPending}>
          {simular.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}{simular.isPending ? "Contando…" : "Simular ahora"}
        </Button>
        {r.modo !== "SIMULACION" && <p className="text-xs text-muted-foreground">Sólo en modo simulación.</p>}
      </Seccion>

      <Seccion titulo="Pedidos por fase, hoy" id="conteo">
        {contar.data ? <TablaConteo conteo={contar.data.situacion} alcance={contar.data.alcance} /> : <p className="text-sm text-muted-foreground">Recorre todos los pedidos invitados. No cambia nada y no reemplaza a la simulación.</p>}
        <Button size="sm" variant="outline" onClick={() => contar.mutate()} disabled={contar.isPending}>
          {contar.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}{contar.data ? "Contar de nuevo" : "Contar ahora"}
        </Button>
      </Seccion>

      <Seccion titulo={`Pedidos abiertos (${r.abiertos.total})`} id="abiertos">
        <p className="text-sm text-muted-foreground">Sin cierre no hay desde cuándo contar el plazo. DeliGO no los cierra solo: lo hace el negocio.</p>
        {r.abiertos.pedidos.length > 0 && (
          <ul className="rounded-xl border divide-y text-sm">
            {r.abiertos.pedidos.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-x-3 px-3 py-2">
                <span className="font-medium break-words min-w-0">{p.negocio} · #{p.id.slice(-6)}</span>
                <span className="text-muted-foreground">{p.estado.replaceAll("_", " ")} · {fecha(p.creadoEn)}</span>
              </li>
            ))}
          </ul>
        )}
        {r.abiertos.total > r.abiertos.pedidos.length && <p className="text-xs text-muted-foreground">Se muestran los {r.abiertos.pedidos.length} más viejos.</p>}
      </Seccion>

      <Seccion titulo="Registro externo y copias" id="registro">
        {r.registro.estado === "sin_configurar" && <p className="text-sm text-muted-foreground">{r.registro.iniciadoEn ? "Este servidor no tiene configurado el registro externo." : "Todavía no se inició. Sin él no se puede activar."}</p>}
        {r.registro.estado === "no_responde" && <p className="text-sm text-destructive" role="alert">El registro externo no respondió. Los datos de abajo son los de la base.</p>}
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
          <Dato titulo="Entorno" valor={r.registro.entorno ?? "—"} />
          <Dato titulo="Iniciado" valor={r.registro.iniciadoEn ? fecha(r.registro.iniciadoEn) : "No"} />
          <Dato titulo="Bloqueo" valor={r.registro.bloqueo ? BLOQUEOS[r.registro.bloqueo] : "Ninguno"} alerta={r.registro.bloqueo !== null} />
          <Dato titulo="Último latido" valor={r.registro.ultimoLatidoHaceMs === null ? "—" : hace(r.registro.ultimoLatidoHaceMs)} />
          <Dato titulo="Última copia" valor={r.registro.ultimaCopiaEn ? fecha(r.registro.ultimaCopiaEn) : "—"} />
          <Dato titulo="Sin exportar" valor={String(r.registro.sinExportar)} />
        </dl>
        {r.registro.alertas.length > 0 && <ul className="list-disc pl-5 text-sm text-destructive">{r.registro.alertas.map((a) => <li key={a}>{ALERTAS[a] ?? a}</li>)}</ul>}
        {r.registro.bloqueo && <p className="text-xs text-muted-foreground">Un bloqueo se resuelve con la herramienta del operador, nunca desde este panel.</p>}
      </Seccion>

      <Seccion titulo="Incidencias" id="incidencias">
        {i.retencionesTardias + i.denunciasTardias + i.fasesSinResultado === 0 ? <p className="text-sm text-muted-foreground">Ninguna.</p> : (
          <ul className="list-disc pl-5 text-sm space-y-1">
            {i.retencionesTardias > 0 && <li>{i.retencionesTardias} {i.retencionesTardias === 1 ? "retención llegó" : "retenciones llegaron"} cuando los datos del pedido ya se habían retirado. Sólo protege lo que queda.</li>}
            {i.denunciasTardias > 0 && <li>{i.denunciasTardias} {i.denunciasTardias === 1 ? "denuncia llegó" : "denuncias llegaron"} cuando los datos del pedido ya se habían retirado.</li>}
            {i.fasesSinResultado > 0 && <li>{i.fasesSinResultado} {i.fasesSinResultado === 1 ? "fase anunciada todavía no tiene" : "fases anunciadas todavía no tienen"} resultado confirmado.</li>}
          </ul>
        )}
      </Seccion>

      <Seccion titulo="Historial" id="historial">
        {r.historial.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hubo cambios ni corridas.</p> : (
          <ol className="rounded-xl border divide-y text-sm">
            {r.historial.map((s) => (
              <li key={s.id} className="px-3 py-2">
                <p className="text-xs text-muted-foreground">{fecha(s.en)} · {s.por === "superadmin" ? "SuperAdmin" : "Mantenimiento"}</p>
                <p className="break-words">{describir(s)}</p>
                {s.motivo && <p className="text-xs text-muted-foreground break-words">Motivo: {s.motivo}</p>}
              </li>
            ))}
          </ol>
        )}
      </Seccion>

      {destino && <CambiarModo key={destino} estado={r} hasta={destino} alCerrar={() => setDestino(null)} alTerminar={refrescar} />}
    </div>
  )
}

function describir(s: Suceso): string {
  if (s.tipo === "modo") return `Modo: ${s.desde ? `${MODO[s.desde].titulo} → ` : ""}${s.modo ? MODO[s.modo].titulo : ""}`
  if (s.tipo === "plazos" && s.plazos) {
    const p = s.plazos
    return `Plazos: A ${p.diasAcceso ?? "—"}, B ${p.diasDatos ?? "—"}, C ${p.diasVinculos ?? "—"}, espera ${p.diasAuditoria ?? "—"} días. Mensajes del negocio: ${politica(p.enmascararNegocio)}.`
  }
  if (s.tipo === "simulacion") return s.invalida ? `Simulación. ${INVALIDA[s.invalida]}` : "Simulación válida."
  const c = s.corrida
  const suma = (x: Partial<Record<string, number>> | undefined) => Object.values(x ?? {}).reduce<number>((a, b) => a + (b ?? 0), 0)
  const e = c?.ejecutadas ?? {}
  const omitidas = Object.entries(c?.omitidas ?? {}).map(([m, n]) => `${MOTIVOS[m] ?? m}: ${n}`).join(", ")
  return [`Corrida: ${suma(e)} fases (A ${e.fase_a ?? 0}, B ${e.fase_b ?? 0}, C ${e.fase_c ?? 0}).`, omitidas && `Salteados: ${omitidas}.`, c?.fallidas ? `Fallidas: ${c.fallidas}.` : "",
    c?.detenida ? `Se detuvo: ${DETENIDA[c.detenida] ?? c.detenida}.` : ""].filter(Boolean).join(" ")
}

function Seccion({ titulo, id, children }: { titulo: string; id: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4 sm:p-5 shadow-sm space-y-3" aria-labelledby={`retencion-${id}`} data-seccion={id}>
      <h3 id={`retencion-${id}`} className="font-bold">{titulo}</h3>
      {children}
    </section>
  )
}

function Dato({ titulo, valor, alerta = false }: { titulo: string; valor: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl bg-muted/50 p-2.5 min-w-0">
      <dt className="text-xs text-muted-foreground">{titulo}</dt>
      <dd className={cn("font-semibold break-words", alerta && "text-destructive")}>{valor}</dd>
    </div>
  )
}

/** «Listos» es la próxima fase de cada pedido; un pedido viejo sigue con las otras en la misma corrida. Lo que se retiraría es el alcance. */
function TablaConteo({ conteo, alcance }: { conteo: Conteo; alcance: Alcance | null }) {
  return (
    <div className="space-y-2">
    {alcance && (
      <p className="text-sm" data-alcance="">
        Si se activara ahora: <strong>{alcance.fase_a}</strong> {alcance.fase_a === 1 ? "pedido perdería" : "pedidos perderían"} el acceso, <strong>{alcance.fase_b}</strong> los datos
        y <strong>{alcance.fase_c}</strong> los vínculos.
      </p>
    )}
    <p className="text-xs text-muted-foreground">Abajo, cada pedido aparece una vez, en la fase que le toca ahora.</p>
    <div className="grid gap-2 sm:grid-cols-3">
      {FASES.map(([fase, titulo, que]) => {
        const filas = Object.entries(conteo[fase] ?? {}).sort(([a], [b]) => Number(b === "lista") - Number(a === "lista"))
        return (
          <div key={fase} className="rounded-xl border p-3 text-sm" data-fase={fase}>
            <p className="font-semibold">{titulo}</p>
            <p className="text-xs text-muted-foreground mb-2">{que}</p>
            {filas.length === 0 ? <p className="text-muted-foreground">Ningún pedido</p> : (
              <dl>{filas.map(([motivo, n]) => (
                <div key={motivo} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{MOTIVOS[motivo] ?? motivo}</dt><dd className="font-semibold tabular-nums">{n}</dd>
                </div>
              ))}</dl>
            )}
          </div>
        )
      })}
    </div>
    </div>
  )
}

function FormularioPlazos({ estado, alTerminar }: { estado: EstadoRetencion; alTerminar: () => unknown }) {
  const inicial = Object.fromEntries(CAMPOS.map(([k]) => [k, estado.plazos[k] === null ? "" : String(estado.plazos[k])])) as Record<(typeof CAMPOS)[number][0], string>
  const [dias, setDias] = useState(inicial)
  const [mensajes, setMensajes] = useState(estado.plazos.enmascararNegocio === null ? "" : estado.plazos.enmascararNegocio ? "ocultar" : "conservar")
  const [motivo, setMotivo] = useState("")
  const activo = estado.modo === "ACTIVO"
  const unaVez = useUnaVez()
  const valido = (k: (typeof CAMPOS)[number][0], min: number) => dias[k] === "" || (/^\d{1,4}$/.test(dias[k]) && Number(dias[k]) >= min && Number(dias[k]) <= 3650)
  const todosValidos = CAMPOS.every(([k, , , min]) => valido(k, min))
  const cambio = CAMPOS.some(([k]) => dias[k] !== inicial[k]) || mensajes !== (estado.plazos.enmascararNegocio === null ? "" : estado.plazos.enmascararNegocio ? "ocultar" : "conservar")
  const guardar = useMutation({
    mutationFn: () => enviar(RUTA, "PATCH", {
      accion: "plazos", version: estado.version, motivo: motivo.trim(),
      plazos: { ...Object.fromEntries(CAMPOS.map(([k]) => [k, dias[k] === "" ? null : Number(dias[k])])), enmascararNegocio: mensajes === "" ? null : mensajes === "ocultar" },
    }),
    onSuccess: () => toast.success("Configuración guardada", { description: "Antes de activar hace falta una simulación nueva." }),
    onError: (e: Error) => toast.error("No se guardó", { description: e.message }),
    onSettled: () => { unaVez.listo(); return alTerminar() },
  })
  return (
    <Seccion titulo="Plazos y política" id="plazos">
      <p className="text-sm text-muted-foreground">Los plazos legales todavía no están aprobados. Un campo vacío queda sin definir, y así no se puede activar.</p>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!activo && cambio && todosValidos && motivo.trim().length >= MOTIVO_MIN) unaVez.enviar(() => guardar.mutate()) }}>
        <div className="grid gap-4 sm:grid-cols-2">
          {CAMPOS.map(([k, titulo, ayuda, min]) => (
            <div key={k} className="space-y-1">
              <Label htmlFor={`plazo-${k}`}>{titulo}</Label>
              <Input id={`plazo-${k}`} inputMode="numeric" placeholder="Sin definir" value={dias[k]} disabled={activo || guardar.isPending}
                onChange={(e) => setDias({ ...dias, [k]: e.target.value.trim() })} aria-invalid={!valido(k, min) || undefined} aria-describedby={`plazo-${k}-ayuda`} />
              <p id={`plazo-${k}-ayuda`} className={cn("text-xs", valido(k, min) ? "text-muted-foreground" : "text-destructive")}>{valido(k, min) ? ayuda : `Un número entero entre ${min} y 3650.`}</p>
            </div>
          ))}
        </div>
        <div className="space-y-1">
          <Label htmlFor="plazo-mensajes">Mensajes del negocio, del personal y del repartidor</Label>
          <select id="plazo-mensajes" value={mensajes} disabled={activo || guardar.isPending} onChange={(e) => setMensajes(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50">
            <option value="">Sin definir</option>
            <option value="conservar">Conservarlos</option>
            <option value="ocultar">Ocultarlos junto con los del invitado</option>
          </select>
          <p className="text-xs text-muted-foreground">Pueden repetir datos del comprador. Los del invitado se ocultan siempre.</p>
        </div>
        {activo ? <p className="text-sm text-muted-foreground">Con la retención activa no se cambian. Apagala primero.</p> : cambio && (
          <div className="space-y-1">
            <Label htmlFor="plazo-motivo">Motivo del cambio</Label>
            <Textarea id="plazo-motivo" value={motivo} maxLength={MOTIVO_MAX} onChange={(e) => setMotivo(e.target.value)} disabled={guardar.isPending} />
            <p className="text-xs text-muted-foreground">Entre {MOTIVO_MIN} y {MOTIVO_MAX} caracteres, sin datos de personas. Queda en el historial.</p>
          </div>
        )}
        {!activo && (
          <Button type="submit" size="sm" disabled={!cambio || !todosValidos || motivo.trim().length < MOTIVO_MIN || guardar.isPending}>
            {guardar.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}Guardar configuración
          </Button>
        )}
      </form>
    </Seccion>
  )
}

function CambiarModo({ estado, hasta, alCerrar, alTerminar }: { estado: EstadoRetencion; hasta: Modo; alCerrar: () => void; alTerminar: () => unknown }) {
  const [motivo, setMotivo] = useState("")
  const [escrito, setEscrito] = useState("")
  const activa = hasta === "ACTIVO"
  const apaga = hasta === "APAGADO"
  const unaVez = useUnaVez()
  const cambiar = useMutation({
    mutationFn: () => enviar(RUTA, "PATCH", { accion: "modo", desde: estado.modo, hasta, version: estado.version, motivo: motivo.trim(), confirmacion: activa ? escrito : hasta }),
    onSuccess: () => { toast.success(`Modo: ${MODO[hasta].titulo}`); alCerrar() },
    onError: (e: Error) => { toast.error("No se cambió el modo", { description: e.message }); alCerrar() },
    onSettled: () => { unaVez.listo(); return alTerminar() },
  })
  const motivoOk = motivo.trim().length >= MOTIVO_MIN || (apaga && motivo.trim() === "")
  const alcance = estado.simulacion?.alcance
  return (
    <Dialog open onOpenChange={(abierto) => { if (!abierto && !cambiar.isPending) alCerrar() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{activa ? "¿Activar la retención?" : apaga ? "¿Apagar la retención?" : "¿Pasar a simulación?"}</DialogTitle>
          <DialogDescription>
            {activa ? "Desde la próxima corrida diaria, DeliGO va a retirar datos de pedidos invitados con los plazos guardados."
              : apaga ? "Termina el pedido que esté en curso y no empieza ningún otro. Lo que ya se retiró no vuelve."
                : "Va a contar todos los días a qué pedidos les tocaría cada fase. No cambia ninguno."}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (motivoOk && (!activa || escrito === "ACTIVO")) unaVez.enviar(() => cambiar.mutate()) }}>
          {activa && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-950/30 p-3 text-sm text-red-900 dark:text-red-200">
              <TriangleAlert className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Es irreversible.</p>
                <p>Los nombres, destinos, notas y mensajes que se retiren no se recuperan, tampoco desde un respaldo. Apagarla después no los devuelve.</p>
                {alcance && <p className="mt-1">Según la última simulación: {alcance.fase_a} sin acceso, {alcance.fase_b} sin datos y {alcance.fase_c} sin vínculos, entre pedidos ya vencidos.</p>}
              </div>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="modo-motivo">Motivo{apaga && " (opcional)"}</Label>
            <Textarea id="modo-motivo" value={motivo} maxLength={MOTIVO_MAX} onChange={(e) => setMotivo(e.target.value)} disabled={cambiar.isPending} />
            <p className="text-xs text-muted-foreground">Al menos {MOTIVO_MIN} caracteres, sin datos de personas.</p>
          </div>
          {activa && (
            <div className="space-y-1">
              <Label htmlFor="modo-confirmar">Para confirmar, escribí ACTIVO</Label>
              <Input id="modo-confirmar" value={escrito} autoComplete="off" onChange={(e) => setEscrito(e.target.value)} disabled={cambiar.isPending} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={alCerrar} disabled={cambiar.isPending}>Cancelar</Button>
            <Button type="submit" variant={activa ? "destructive" : "default"} disabled={!motivoOk || (activa && escrito !== "ACTIVO") || cambiar.isPending}>
              {cambiar.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}{activa ? "Activar" : apaga ? "Apagar" : "Pasar a simulación"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
