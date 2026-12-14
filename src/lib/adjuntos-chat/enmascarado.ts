// T7-F19-C3-C (M82, diseño §5.2): regla única de mensaje de chat no disponible, sin dependencias (la usan la lectura
// común, la proyección y la descarga). Enmascara si
// - `enmascaradoEn` está fijado (regla explícita: borrado de cuenta desde M82 y, en el futuro, la sanitización de C7), o
// - el mensaje es del comprador sin `clienteId`, sin autoría invitada y sin marca explícita (filas anteriores a M82 de
//   cuentas eliminadas: compatibilidad sin backfill).
// Un mensaje invitado sin vincular (`autorInvitado = true`, `clienteId = null`) queda visible. Quien no lee las columnas
// nuevas (`undefined`) conserva la regla anterior.
export function mensajeChatEnmascarado(m: {
  remitente: string
  clienteId: string | null
  autorInvitado?: boolean | null
  enmascaradoEn?: Date | string | null
}): boolean {
  if (m.enmascaradoEn !== undefined && m.enmascaradoEn !== null) return true
  return m.remitente === "cliente" && m.clienteId === null && m.autorInvitado !== true
}
