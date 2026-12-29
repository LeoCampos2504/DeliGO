// Next llama a register() una vez por proceso del servidor y espera a que termine antes de atender el primer pedido. Con el registro
// exigido vuelve enseguida: el servicio nace cerrado y se abre cuando la verificación termina.
// T7-F19-C7: comprueba si la base se puede abrir al público y deja corriendo el trabajo del registro (contrato §16).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return
  const { iniciarControlDeApertura } = await import("@/lib/registro-decisiones/trabajador")
  await iniciarControlDeApertura()
}
