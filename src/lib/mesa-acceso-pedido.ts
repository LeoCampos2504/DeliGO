// ============================================
// DeliGO — Clasificación del rechazo de un pedido público de mesa (T7-F5, F-T7-16)
// ============================================
// Puro: decide si el rechazo de POST /api/pedidos significa que ESTE navegador
// perdió la credencial de ocupación de la mesa. Sólo los dos códigos que el
// servidor emite para eso (403 MESA_OCCUPANCY_REQUIRED / MESA_OCCUPANCY_INVALID)
// cuentan: un 403 de geocerca, de permisos o cualquier otro NUNCA se trata como
// pérdida de sesión. MESA_OCCUPANCY_UNAVAILABLE (409, personal/negocio sin
// calibrar) tampoco: no es un problema de la credencial del cliente.

export type RechazoPedidoMesa = "credencial_ocupacion" | "otro"

const CODIGOS_CREDENCIAL_OCUPACION = new Set(["MESA_OCCUPANCY_REQUIRED", "MESA_OCCUPANCY_INVALID"])

export function clasificarRechazoPedidoMesa(status: number, code: unknown): RechazoPedidoMesa {
  return status === 403 && typeof code === "string" && CODIGOS_CREDENCIAL_OCUPACION.has(code)
    ? "credencial_ocupacion"
    : "otro"
}
