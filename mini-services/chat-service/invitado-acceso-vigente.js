// T7-F19-C6 (H-C6-11): permiso vigente del comprador invitado, consultado al monolito en el momento de cada acción.
//
// Una orden G3 puede no llegar (servicio caído, red) o perderse con un reinicio (las marcas viven en memoria). Lo que
// pasa por el monolito no depende de ella (los mensajes salen con destinatario recalculado), pero la unión a la sala y
// «escribiendo…» sólo los decide este servicio. Por eso, antes de unir a un invitado y antes de emitir o entregarle una
// escritura, se pregunta a la autoridad si la sesión `sid` conserva el permiso sobre el pedido.
//
// - La consulta empieza SIEMPRE después de la acción que autoriza: una acción posterior al commit de la revocación nunca
//   usa una respuesta leída antes. No hay caché de resultados.
// - Por (sid, pedido) hay a lo sumo una consulta en curso y una en espera: las acciones que llegan mientras tanto
//   comparten la que todavía no empezó. Acota la carga y conserva el orden (typing antes que stop-typing).
// - Falla cerrado: sin respuesta afirmativa explícita no se autoriza. Sólo una negativa explícita («inactive») expulsa;
//   un error transitorio descarta la acción sin sacar al socket de la sala.

function createGuestAccessGate(consultar) {
  // clave → { enCurso: Promise, enEspera: Promise | null }
  const entradas = new Map()

  async function ejecutar(sid, pedidoId) {
    try {
      const r = await consultar(sid, pedidoId)
      if (r && r.valid === true) return "vigente"
      return r && r.reason === "inactive" ? "revocado" : "indeterminado"
    } catch {
      return "indeterminado"
    }
  }

  /** "vigente" | "revocado" | "indeterminado", según una consulta iniciada después de esta llamada. */
  function verificar(sid, pedidoId) {
    const clave = sid + ":" + pedidoId
    const entrada = entradas.get(clave)
    if (entrada) {
      entrada.enEspera ||= entrada.enCurso.then(() => ejecutar(sid, pedidoId))
      return entrada.enEspera
    }
    const nueva = { enCurso: ejecutar(sid, pedidoId), enEspera: null }
    entradas.set(clave, nueva)
    const avanzar = () => {
      if (!nueva.enEspera) {
        entradas.delete(clave)
        return
      }
      nueva.enCurso = nueva.enEspera
      nueva.enEspera = null
      void nueva.enCurso.then(avanzar)
    }
    void nueva.enCurso.then(avanzar)
    return nueva.enCurso
  }

  return { verificar, tamano: () => entradas.size }
}

module.exports = { createGuestAccessGate }
