import { NextResponse } from "next/server"

// T7-F19-C7: la consulta el servicio de chat. Con el servicio cerrado el proxy responde 503 SERVICIO_CERRADO antes de llegar acá,
// igual que en cualquier otra ruta: no revela nada que no se vea pidiendo la portada. No toca la base.
export const dynamic = "force-dynamic"
export function GET() {
  return NextResponse.json({ abierto: true }, { headers: { "Cache-Control": "no-store" } })
}
