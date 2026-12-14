/// <reference types="bun-types" />

// T7-F19-C1: pruebas unitarias sin base de datos. Las consultas reales, la matriz de permisos y la
// ausencia de escrituras están en `t7-f19-c1-acceso.integration.test.ts`.
import { describe, expect, test } from "bun:test"
import { NextRequest } from "next/server"
import { SESSION_COOKIE_NAME } from "@/lib/auth"
import { filtroPedidosComprador, idPedidoConsultable, PEDIDO_INVITADO_NO_DISPONIBLE } from "@/lib/acceso-comprador-pedido"
import {
  codificarCursorListado, codigoPublicoPedido, decodificarCursorListado, proyectarDetalleInvitado, proyectarResumenInvitado,
  type FilaDetallePedidoInvitado,
} from "@/lib/pedido-comprador-proyeccion"
import { INVITADO_COOKIE } from "@/lib/sesion-invitado"
import { respuestaTrackingComprador, type PedidoTrackingComprador } from "@/lib/tracking-comprador"

const TOKEN = "t".repeat(43)

function req(cookie?: string) {
  const headers = new Headers()
  if (cookie) headers.set("Cookie", cookie)
  return new NextRequest("https://deligo.test/api/invitado/pedidos", { headers })
}

function fila(extra: Partial<FilaDetallePedidoInvitado> = {}): FilaDetallePedidoInvitado {
  return {
    id: "ckpedidoabc123", negocioNombre: "Local", negocioSlug: "local", metodoEntrega: "domicilio", metodoPago: "efectivo",
    estado: "preparando", fecha: new Date("2026-12-01T10:00:00.000Z"), totalProductos: 100, precioDelivery: 20,
    tarifaServicio: 5, total: 125, clienteNombre: "Alias", direccion: "Calle 1", referencia: "Portón verde",
    canceladoPor: null, canceladoMotivo: null, canceladoFecha: null, entregadoFecha: null, clienteConfirmaRecibido: false,
    items: [{ nombre: "Producto", varianteNombre: null, precio: 50, cantidad: 2, agregados: "[]", secciones: "{}",
      ingredientesQuitados: "[]", talle: "", color: "" }],
    negocio: { logoUrl: null, colorPrincipal: "#000000", lat: -34.6, lng: -58.4, aprobado: true, suspendido: false, toleranciaCancelacion: 5 },
    ...extra,
  }
}

const CLAVES_RESUMEN = ["activo", "codigo", "colorPrincipal", "estado", "fecha", "id", "logoUrl", "metodoEntrega",
  "negocioNombre", "negocioSlug", "total"]
const CLAVES_DETALLE = [...CLAVES_RESUMEN, "accesoHasta", "alias", "canceladoFecha", "canceladoMotivo", "canceladoPor",
  "clienteConfirmaRecibido", "direccion", "entregadoFecha", "items", "metodoPago", "precioDelivery", "referencia",
  "tarifaServicio", "toleranciaCancelacion", "totalProductos", "ubicacionLocal"].sort()

describe("familia explícita", () => {
  test("la familia invitada ignora la cookie de cuenta y exige una cookie invitada bien formada", async () => {
    expect(await filtroPedidosComprador(req(), "invitado")).toBeNull()
    expect(await filtroPedidosComprador(req(`${SESSION_COOKIE_NAME}=${crypto.randomUUID()}`), "invitado")).toBeNull()
    expect(await filtroPedidosComprador(req(`${INVITADO_COOKIE}=corto`), "invitado")).toBeNull()
    const filtro = await filtroPedidosComprador(req(`${INVITADO_COOKIE}=${TOKEN}`), "invitado")
    const texto = JSON.stringify(filtro)
    expect(texto).toContain('"clienteId":null')
    expect(texto).toContain('"pedidoInvitado"')
    expect(texto).toContain('"revocadoEn":null')
    expect(texto).toContain('"revocadaEn":null')
    expect(texto).not.toContain(TOKEN)
  })

  test("ids imposibles no llegan a la base y la respuesta de rechazo es única", () => {
    expect(idPedidoConsultable("ckpedidoabc123")).toBe(true)
    expect(idPedidoConsultable("test-f19-uuid-pedido_1")).toBe(true)
    for (const malo of ["", "a".repeat(129), "../x", "a b", "a%00", "ñ"]) expect(idPedidoConsultable(malo)).toBe(false)
    expect(PEDIDO_INVITADO_NO_DISPONIBLE).toEqual({ status: 404, body: { code: "PEDIDO_NO_DISPONIBLE" } })
  })
})

describe("proyección invitada", () => {
  test("el resumen y el detalle exponen exactamente la lista de campos permitidos", () => {
    expect(Object.keys(proyectarResumenInvitado(fila())).sort()).toEqual([...CLAVES_RESUMEN].sort())
    const detalle = proyectarDetalleInvitado(fila())
    expect(Object.keys(detalle).sort()).toEqual(CLAVES_DETALLE)
    expect(Object.keys(detalle.items[0]).sort()).toEqual(["agregados", "cantidad", "color", "ingredientesQuitados",
      "nombre", "precio", "secciones", "talle", "varianteNombre"])
    expect(detalle.codigo).toBe(codigoPublicoPedido("ckpedidoabc123"))
    expect(detalle.codigo).toBe("abc123")
  })

  test("campos extra de la fila nunca se filtran a la respuesta", () => {
    const contaminada = { ...fila(), clienteTelefono: "1122334455", negocioId: "neg-interno", clienteId: "cli",
      idempotencyKey: "clave", notas: "privado", lat: -34.1, lng: -58.1, repartidorNombre: "Repartidor",
      deudaAcumulada: true } as unknown as FilaDetallePedidoInvitado
    const texto = JSON.stringify(proyectarDetalleInvitado(contaminada))
    for (const prohibido of ["1122334455", "neg-interno", "clave", "privado", "-34.1", "Repartidor", "deudaAcumulada",
      "clienteTelefono", "clienteId", "negocioId", "idempotency"]) {
      expect(texto).not.toContain(prohibido)
    }
  })

  test("dirección sólo en domicilio, ubicación del local sólo con retiro listo y ventana sólo al cerrar", () => {
    expect(proyectarDetalleInvitado(fila()).direccion).toBe("Calle 1")
    const retiro = proyectarDetalleInvitado(fila({ metodoEntrega: "retiro", estado: "preparando" }))
    expect(retiro.direccion).toBeNull()
    expect(retiro.referencia).toBeNull()
    expect(retiro.ubicacionLocal).toBeNull()
    const listo = proyectarDetalleInvitado(fila({ metodoEntrega: "retiro", estado: "listo_para_retirar" }))
    expect(listo.ubicacionLocal).toEqual({ lat: -34.6, lng: -58.4 })
    expect(proyectarDetalleInvitado(fila()).accesoHasta).toBeNull()
    const entregado = proyectarDetalleInvitado(fila({ estado: "entregado", entregadoFecha: new Date("2026-12-01T00:00:00.000Z") }))
    expect(entregado.accesoHasta).toBe("2026-12-31T00:00:00.000Z")
    expect(entregado.activo).toBe(false)
    const cancelado = proyectarDetalleInvitado(fila({ estado: "cancelado", canceladoPor: "vendedor", canceladoMotivo: "Sin stock",
      canceladoFecha: new Date("2026-12-02T00:00:00.000Z") }))
    expect(cancelado.canceladoMotivo).toBe("Sin stock")
    expect(cancelado.accesoHasta).toBe("2027-01-01T00:00:00.000Z")
    expect(proyectarDetalleInvitado(fila({ canceladoMotivo: "residuo" })).canceladoMotivo).toBeNull()
  })

  test("D-C2-6: el detalle invitado no expone seguimiento ni coordenadas fuera del local de retiro", () => {
    for (const estado of ["recibido", "preparando", "esperando_repartidor", "en_camino", "entregado"]) {
      const detalle = proyectarDetalleInvitado(fila({ estado }))
      expect("seguimientoDisponible" in detalle).toBe(false)
      expect(detalle.ubicacionLocal).toBeNull()
      expect(JSON.stringify(detalle)).not.toMatch(/"repartidor|seguimiento|-34\.6|-58\.4/)
    }
    expect(proyectarDetalleInvitado(fila({ metodoEntrega: "retiro", estado: "listo_para_retirar" })).ubicacionLocal)
      .toEqual({ lat: -34.6, lng: -58.4 })
  })
})

describe("ítems anidados", () => {
  test("agregados, secciones e ingredientes salen de los parsers compartidos sin campos internos", () => {
    const item = {
      nombre: "Hamburguesa", varianteNombre: "Doble", precio: 10, cantidad: 1, talle: "", color: "",
      agregados: JSON.stringify([{ id: "agregado-interno", nombre: "Queso", precio: 2, tipo: "extra", stockId: "s1", costo: 1 },
        { nombre: "" }, "basura"]),
      secciones: JSON.stringify({ Punto: "Jugoso", Salsas: { Ketchup: 2, Vacia: 0 }, "": "x", Raro: { a: "no" } }),
      ingredientesQuitados: JSON.stringify([{ nombre: "Cebolla", grupo: "Verduras", productoIngredienteId: "pi-1" }, "Tomate"]),
    }
    const [proyectado] = proyectarDetalleInvitado(fila({ items: [item] })).items
    expect(proyectado.agregados).toEqual([{ nombre: "Queso", precio: 2 }])
    expect(proyectado.secciones).toEqual({ Punto: "Jugoso", Salsas: { Ketchup: 2 } })
    expect(proyectado.ingredientesQuitados).toEqual(["Cebolla", "Tomate"])
    const texto = JSON.stringify(proyectado)
    for (const prohibido of ["agregado-interno", "stockId", "costo", "tipo", "productoIngredienteId", "pi-1", "grupo"]) {
      expect(texto).not.toContain(prohibido)
    }
    const roto = proyectarDetalleInvitado(fila({ items: [{ ...item, agregados: "{no json", secciones: "[]", ingredientesQuitados: "7" }] }))
    expect(roto.items[0]).toMatchObject({ agregados: [], secciones: {}, ingredientesQuitados: [] })
  })
})

describe("ubicación del local", () => {
  const listo = { metodoEntrega: "retiro", estado: "listo_para_retirar" }
  const negocio = fila().negocio
  test("sólo con la disponibilidad pública vigente del negocio y coordenadas válidas", () => {
    expect(proyectarDetalleInvitado(fila(listo)).ubicacionLocal).toEqual({ lat: -34.6, lng: -58.4 })
    for (const cambio of [{ suspendido: true }, { aprobado: false }, { lat: null }, { lng: Number.NaN }]) {
      expect(proyectarDetalleInvitado(fila({ ...listo, negocio: { ...negocio, ...cambio } })).ubicacionLocal).toBeNull()
    }
    expect(proyectarDetalleInvitado(fila({ metodoEntrega: "retiro", estado: "preparando" })).ubicacionLocal).toBeNull()
    expect(proyectarDetalleInvitado(fila({ estado: "listo_para_retirar" })).ubicacionLocal).toBeNull()
  })
})

describe("cursores por sección", () => {
  test("ida y vuelta exacta, sección explícita y rechazo de cursores manipulados", () => {
    const fila = { fecha: new Date("2026-11-30T12:34:56.789Z"), id: "ckpedido_1-x" }
    expect(decodificarCursorListado(codificarCursorListado("activos", fila))).toEqual({ seccion: "activos", ...fila })
    expect(decodificarCursorListado(codificarCursorListado("recientes", fila))).toEqual({ seccion: "recientes", ...fila })
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url")
    const f = fila.fecha.toISOString()
    for (const malo of ["", "!!", "a".repeat(301), b64({ s: "a", f: "ayer", i: "x" }), b64({ s: "a", f }), b64({ f, i: "x" }),
      b64({ s: "x", f, i: "x" }), b64({ s: "a", f, i: "a b" }), b64({ s: "r", f: "2026-11-30T12:34:56Z", i: "x" }), b64([1, 2]),
      Buffer.from("no es json").toString("base64url")]) {
      expect(decodificarCursorListado(malo)).toBeNull()
    }
  })
})

describe("tracking compartido", () => {
  const pedido: PedidoTrackingComprador = {
    estado: "en_camino", metodoEntrega: "domicilio", seguimientoDeliveryHabilitado: true, repartidorLat: -34.6,
    repartidorLng: -58.4, repartidorLastUpdate: new Date("2026-12-09T10:00:00.000Z"), locationRevision: 0,
    lat: -34.5, lng: -58.3, direccion: "Calle 1", negocioLat: null, negocioLng: null, negocioNombre: "Local",
  }
  const negocio = { lat: -34.7, lng: -58.7, logoUrl: null, colorPrincipal: "#111111", seguimientoDeliveryActivo: true }

  test("mismo orden de decisión y forma que el contrato histórico", async () => {
    let cargas = 0
    const cargar = async () => { cargas++; return negocio }
    expect(await respuestaTrackingComprador({ ...pedido, estado: "preparando" }, cargar)).toEqual({ trackable: false })
    expect(await respuestaTrackingComprador({ ...pedido, repartidorLat: null }, cargar)).toEqual({ trackable: false })
    expect(cargas).toBe(0)
    expect(await respuestaTrackingComprador({ ...pedido, seguimientoDeliveryHabilitado: false }, cargar))
      .toEqual({ trackable: false, trackingDisabled: true })
    expect(await respuestaTrackingComprador(pedido, async () => ({ ...negocio, seguimientoDeliveryActivo: false })))
      .toEqual({ trackable: false, trackingDisabled: true })
    expect(await respuestaTrackingComprador(pedido, async () => null)).toEqual({ trackable: false, trackingDisabled: true })
    expect(await respuestaTrackingComprador(pedido, cargar)).toEqual({
      trackable: true, repartidorLat: -34.6, repartidorLng: -58.4, repartidorLastUpdate: "2026-12-09T10:00:00.000Z",
      version: 0, destinoLat: -34.5, destinoLng: -58.3, destinoDireccion: "Calle 1", negocioLat: -34.7, negocioLng: -58.7,
      negocioNombre: "Local", negocioLogoUrl: null, negocioColorPrincipal: "#111111", estado: "en_camino",
    })
  })
})
