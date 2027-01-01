# T7-F19-C7 — Retención de datos de compradores invitados: análisis y diseño técnico

**Estado: revisión 3, actualizada el 2026-12-31. Etapas 1 (M85, §5.7), 2A (registro, apertura y bajas; M86 a M88) y 2B (reposición de objetos, M89) aprobadas en la rama
funcional. Ejecutor de las fases (2C, M90, §5.8), aprobado. Panel de SuperAdmin y aviso al vincular (3, M91), en revisión. Todo apagado y sin desplegar. §10 dice qué falta y en qué orden.** D-C7-1, D-C7-2, D-C7-3, D-C7-7, D-C7-10 y D-C7-11 están aprobadas, y R2 es proveedor
candidato para D-C7-16. La revisión 3 reemplaza el procedimiento de §7.2 por el
[contrato del registro externo](T7_F19_C7_REGISTRO_DECISIONES.md). **Ningún plazo está aprobado:** son parámetros sin valor (§5.1).

Base: código `c276e672`, 84 migraciones. Antecedentes: [F19-C §5.3](T7_F19_C_DISENO_TECNICO.md) (P5, D6),
[C3 §3.11 y §3.13](T7_F19_C3_DISENO_TECNICO.md) (retenciones y destino de evidencias), [C6 §13](T7_F19_C6_DISENO_TECNICO.md) (P4).

## 1. Resumen

- Hoy los datos personales del pedido invitado (alias, dirección, coordenadas, notas, chat y avisos) **no vencen nunca**. Sólo
  vencen el acceso (30 días) y los adjuntos.
- C7 propone tres fases desde el cierre del pedido, siempre en este orden: **A)** cerrar accesos y claves, **B)** quitar los datos
  personales y **C)** romper los vínculos técnicos entre pedidos de un mismo navegador. El pedido y sus importes no se borran.
- Necesita **una migración (M85)** y un interruptor propio que nace **apagado**, con modo de simulación.
- **El resultado no es anónimo.** Quedan referencias que permiten relacionar pedidos (§2.6).
- **Restaurar un respaldo viejo es el riesgo más serio** y no se resuelve repitiendo C7: hace falta un registro de decisiones fuera
  de la base (§7.2).
- Lo central se ensayó con un prototipo descartable, fuera del repositorio, sobre PostgreSQL local (§9.1).

## 2. Inventario de datos

«Personal» incluye datos seudónimos: un identificador que permite reunir los pedidos de una misma persona.

### 2.1 Pedido

| Dato | Dónde | Para qué lo necesita el negocio | Hoy vence |
|---|---|---|---|
| Alias | `pedidos.clienteNombre` | Identificar y entregar el pedido; reclamos | No |
| Dirección y referencia | `pedidos.direccion`, `referencia` | Entrega; reclamos | No |
| Coordenadas del destino | `pedidos.lat`, `lng` | Entrega y costo del envío | No |
| Notas libres | `pedidos.notas` | Preparar el pedido | No |
| Huella del envío | `pedidos.idempotencyFingerprint` | Evitar duplicados, sólo en los primeros minutos | No |
| Motivo de cancelación | `pedidos.canceladoMotivo`, `pedido_eventos.nota` | Historial; lo escribe el negocio y es texto libre | No |
| Ítems, importes, tarifa, método de pago, estado y fechas | `pedidos`, `pedido_items` | Contabilidad, deuda, estadísticas | No, y C7 no los toca |

El teléfono queda vacío en un pedido invitado. DeliGO no pide correo, documento ni teléfono, ni guarda la IP en la base.

### 2.2 Sesión, accesos y claves

| Dato | Dónde | Hoy vence |
|---|---|---|
| Sesión invitada (hash del token, fechas) | `sesiones_invitado` | A los 30 días, **sólo si nunca tuvo un pedido** |
| Permiso por pedido | `accesos_pedido_invitado` | El acceso, a los 30 días del cierre. **La fila, nunca** |
| Clave de recuperación (derivado HMAC, nunca la clave) | `claves_recuperacion_invitado` | Nunca. Una `ACTIVA` sigue `ACTIVA` aunque ya no sirva |
| Reservas de canje y contadores | `reservas_canje_invitado`, `presupuesto_canje_invitado` | Limpieza sólo cuando hay canjes nuevos (contadores, 2 días) |
| Intento de compra (huella) | `intentos_compra_invitado` | 30 días |
| Origen del pedido | `pedidos_invitado.sesionOrigenId` | Nunca; inmutable por trigger |
| Límites por actor | `limites_actor.actorRef` (la sesión) | Nunca |
| Cookies y datos locales del navegador | Cookie invitada, cookie de dispositivo (365 días) e intentos en `localStorage` (30 días) | En el navegador, fuera del alcance del servidor |

### 2.3 Chat y avisos

| Dato | Dónde | Hoy vence |
|---|---|---|
| Texto del comprador | `chat_mensajes.texto` | No |
| Texto del negocio y de PyR (puede nombrar al comprador o su dirección) | `chat_mensajes.texto` | No |
| Autor seudónimo y huella del texto | `chat_mensajes.autorRef`, `huellaIdempotencia` | Nunca; inmutables por trigger |
| Adjunto | Almacén privado | 30 días desde el envío o 10 desde el cierre, lo que ocurra antes; salvo retención |
| Registro del adjunto ya borrado | `adjuntos_chat` (`nombrePresentacion`, `sha256`, `autorRef`) | Nunca |
| Avisos al negocio, PyR y repartidores (alias, dirección o hasta 100 caracteres del chat) | `notificaciones` | Nunca, salvo que el destinatario los borre |

### 2.4 Auditoría y otros

| Dato | Dónde | Hoy vence |
|---|---|---|
| Vinculación con una cuenta (cuenta, pedido y sesión invitada) | `audit_logs`, `pedidos_invitado.vinculadoClienteId` | Nunca |
| Retenciones por reclamo | `retenciones_pedido`, `retenciones_elementos` | Protegen hasta 90 días renovables, más 30 de gracia. Las filas, nunca |
| Evaluación de cobertura (precisión y distancia, sin coordenadas) | `evaluaciones_cobertura` | 180 días |
| Registros HTTP de Railway (incluyen IP) | Proveedor | Según el plan |
| Respaldos de la base | Railway y equipo del operador | Sin política definida (F-OPS-01) |
| Avisos push ya enviados | Google, Apple y el dispositivo del destinatario | Fuera de nuestro control |

No encontré copias del alias, la dirección o las notas en caja, ventas, movimientos ni auditorías financieras. Es una revisión
del código; la implementación debe comprobarlo con una prueba sobre la base.

### 2.5 Referencias que relacionan pedidos de una misma sesión

Resultado de leer el código y de buscar el identificador de la sesión en **todas las columnas de todas las tablas**, con pedidos
creados por las rutas reales (chat, adjunto, clave, canje y vinculación).

| Referencia | ¿Apareció en la búsqueda? | Tratamiento |
|---|---|---|
| `pedidos_invitado.sesionOrigenId` | Sí | C: valor aleatorio propio del pedido |
| `accesos_pedido_invitado.sesionId` | Sí | C: se borra la fila |
| `claves_recuperacion_invitado`: `emitidaPorSesionId` y `consumidaPorSesionId` | Sí | C: se borra la fila |
| `chat_mensajes.autorRef` | Sí | C: el mismo valor aleatorio, distinto en cada pedido |
| `adjuntos_chat.autorRef` | Sí | C: ídem |
| `operaciones_adjunto_chat.actorRef` | Sí | Vence a los 2 días **si corre el mantenimiento**. C reemplaza lo que quede |
| `audit_logs.detalle.sesionInvitadaId` (vinculación) | Sí. **Une la sesión con una cuenta** | C: se reemplaza por el valor aleatorio del pedido. El resto de la auditoría no cambia |
| `limites_actor.actorRef` | Sí | C: se borra con el último pedido de la sesión |
| `sesiones_invitado.id` | Sí | C: ídem |
| `presupuesto_canje_invitado.clave` (sesión, pedido o clave) | No, porque no hubo canjes inválidos; surge del código | C: se borran las filas del pedido y de la sesión |
| `intentos_compra_invitado` (sesión, huella e `idempotencyKey` igual a la del pedido) | No, porque el ensayo no usó la ruta de compra; surge del código | Vence a los 30 días. B borra la del pedido |
| `reservas_canje_invitado.sesionId` | No, porque el canje ya la había borrado | A |
| `adjuntos_chat.sha256` y `huella` | No contienen la sesión en claro. El mismo archivo enviado en dos pedidos da el mismo `sha256` | B: valor constante |
| `evaluaciones_cobertura.grupoIntento` | No. Une intentos de una misma compra | 180 días. B lo vacía en el pedido |
| `retenciones_pedido` y `retenciones_elementos` | No. Sólo guardan ids del pedido, del mensaje o del adjunto | Sin cambios |

Dentro de un pedido se conserva la distinción entre sesiones: si hubo un canje, cada una recibe su propio valor.
Los demás pedidos de la sesión conservan el identificador hasta su propia fase C.

### 2.6 Lo que queda después de la fase C

- La cuenta vinculada (`vinculadoClienteId`): es la titular del pedido, por decisión de C6.
- Fecha y hora exactas, negocio, ítems e importes: una combinación poco común puede señalar a una persona.
- El id del pedido y su `idempotencyKey`, aleatoria y distinta en cada compra. No se vacía porque evita una compra duplicada si se
  reintenta un envío viejo.
- Registros de Railway (IP y ruta con el id del pedido), respaldos, avisos push entregados y lo que cada negocio haya copiado.
- Los datos guardados en el navegador del comprador.

Por eso los nombres correctos son **«acceso cerrado»** (A), **«datos personales directos retirados»** (B) y **«vínculos técnicos
internos retirados»** (C). Ni la interfaz, ni los textos legales, ni la documentación deben decir «anonimizado».

## 3. Procesos que ya existen

| Proceso | Qué hace | Qué no hace |
|---|---|---|
| `/api/chat/cleanup` | Adjuntos, mensajes vacíos, evaluaciones, sesiones sin pedidos, intentos y autenticaciones recientes | No toca alias, destino, notas, texto, avisos, accesos ni claves |
| Borrado de cuenta | Quita la identidad de los pedidos de la cuenta, incluidos los vinculados, y enmascara sus mensajes | No toca los mensajes de otras sesiones invitadas ni pedidos sin vincular |
| Retención de SuperAdmin | Impide borrar chat y adjuntos | No protege alias, destino, notas ni avisos |

**Ejecución.** En Production, un programador externo llama al mantenimiento una vez por día (comprobado el 22 y el 23/12). **En
TESTING no hay registro de ninguna ejecución entre el 20 y el 26/12:** ahí no corre ninguna limpieza.

## 4. Hallazgos del análisis

| ID | Hallazgo | Propuesta |
|---|---|---|
| H-C7-01 | P5 no menciona las **notas** del pedido, que son texto libre | Incluirlas en la fase B |
| H-C7-02 | `idempotencyFingerprint` es un SHA-256 **sin clave** de alias, notas, dirección y coordenadas; `huellaIdempotencia`, del texto del mensaje. Quitar el dato y dejar la huella permite confirmar una sospecha probando valores | Borrar las huellas en la fase B. La del pedido ya no se usa una vez vencido el acceso |
| H-C7-03 | `sesionOrigenId` y `autorRef` son iguales en todos los pedidos de un navegador. Si uno se vinculó a una cuenta, **los demás se pueden atribuir a esa persona**, incluso con los datos borrados | Fase C: reemplazarlos por un valor distinto en cada pedido |
| H-C7-04 | Production ya llama al mantenimiento todos los días: agregar ahí la eliminación la **activaría sola al desplegar** | Interruptor propio en la base, apagado por defecto (§5.4) |
| H-C7-05 | Un pedido que nunca se cierra no tiene fecha desde la que contar. Sólo hay cancelación automática para envíos sin repartidor | Mostrar los casos en la simulación; decidir su cierre (D-C7-7) |
| H-C7-06 | La retención por reclamo no protege los datos del pedido. Hoy el borrado de cuenta quita nombre y dirección aunque haya una retención sobre el pedido entero | C7 no ejecuta B ni C con ninguna retención en efecto. Para el borrado de cuenta, decidir (D-C7-8) |
| H-C7-07 | Los avisos no tienen plazo y repiten alias, dirección y texto del chat | Fase B, con los textos neutros que ya usa el borrado de cuenta |
| H-C7-08 | Restaurar un respaldo anterior **trae de vuelta datos ya eliminados** y pierde las decisiones posteriores | Registro externo de decisiones (§7.2) |
| H-C7-09 | F19-C §5.3 dice que los pedidos vinculados siguen la política de cuenta; P4 (C6) dice que conservan los plazos invitados | Vale P4, que es posterior. Confirmar su efecto visible (D-C7-3) |
| H-C7-10 | El registro de un adjunto borrado conserva el nombre del archivo, que puede contener datos personales | Vaciarlo en la fase B |
| H-C7-11 | **El borrado de una cuenta no deja ningún rastro en `audit_logs`.** Al restaurar un respaldo anterior, la cuenta vuelve y nada indica que se había borrado. Afecta ya hoy a cualquier restauración, sin C7 | Registro externo (§7.2). No requiere esperar a C7 |
| H-C7-12 | Un interruptor basado sólo en bloquear su fila deja entrar una operación más mientras se apaga. Se vio en el primer ensayo | Candado de aviso exclusivo (§5.4) |

## 5. Diseño propuesto

### 5.1 Fases, orden y plazos

Los plazos son tres parámetros **sin valor inicial**: `PA`, `PB` y `PC`, más `PR`, el mínimo de auditoría después de una
revocación. La base no admite el modo `ACTIVO` mientras falte alguno. El reloj empieza en `entregadoFecha` o `canceladoFecha`, con
la hora de la base.

| Fase | Se habilita cuando | Qué hace |
|---|---|---|
| **A. Cierre del acceso** | cierre + `PA`. `PA` no puede ser menor que los 30 días de acceso vigentes | Accesos y claves activas pasan a revocados con motivo `retencion`. Se borran las reservas |
| **B. Datos personales** | A hecha **y** cierre + `PB` **y** ninguna retención en efecto **y** ningún adjunto sin borrar | §5.6 |
| **C. Vínculos técnicos** | B hecha **y** cierre + `PC` **y** última revocación + `PR` **y** ninguna retención ni restricción en efecto | §2.5 |

**El orden no depende de los plazos.** Si `PB` fuera 12 meses y `PC` 180 días, C espera a B. La consecuencia: la sesión y sus
vínculos también vivirían 12 meses, más que los 180 días de D6. Es la decisión D-C7-14.

**Irreversible, comprobado por la base:**
- cada marca se escribe una sola vez, y exige la anterior;
- después de A no se puede crear ni reactivar un acceso o una clave;
- después de B no se pueden volver a cargar alias, destino, notas ni huella;
- `sesionOrigenId` sólo cambia en la misma escritura que marca C.

**Revocaciones posteriores al cierre.** Un canje o una vinculación pueden revocar un acceso hasta que corre A; después ya no hay
qué revocar. `PR` se mide desde la última revocación registrada, incluida la de A.

**Retenciones posteriores.** Una creada antes de B frena B y C. Una creada entre B y C frena C, y SuperAdmin debe ver que los
datos ya se habían retirado. Una creada después de C sólo protege lo que queda. Terminada la gracia, la fase sigue sola.

**Nunca cambian:** pedido, ítems, importes, tarifa, deuda, pagos, movimientos, reservas de stock, estado, fechas ni auditorías
financieras. No se borra ningún pedido.

### 5.2 Pedidos sin vincular y vinculados

| Situación | Fase A | Fase B | Fase C |
|---|---|---|---|
| Sin vincular | Completa | Completa | Completa |
| Vinculado, cuenta activa | Ya la hizo la vinculación | Datos cargados como invitado: alias, destino, notas, huella, avisos y mensajes invitados. Los mensajes escritos **con la cuenta** siguen la política de cuenta | Completa. `vinculadoEn` y la cuenta quedan |
| Vinculado, cuenta borrada | Ya hecha | Sólo falta lo que la baja no toca: huellas y mensajes de otras sesiones invitadas | Completa |

La vinculación no reinicia ni extiende plazos.

### 5.3 Reglas de ejecución

1. **Una transacción por pedido**, con el orden de bloqueo de C6 §6.0: pedido → pedido invitado → accesos, claves y reservas →
   mensajes → adjuntos. Selección con `FOR UPDATE SKIP LOCKED` y un tope por corrida [256].
2. **Bajo el bloqueo se vuelve a comprobar** el estado, la fecha, las retenciones y las restricciones. Con **cualquier** retención en
   efecto, de alcance «pedido» o «selección», B y C no tocan nada. Cambia la revisión 1, que saneaba una parte: un pedido a medias es
   difícil de comprobar, y el alias o la dirección pueden ser la evidencia.
3. Se usa la función única `decidirDestinoEvidencia`, con un motivo nuevo. La fase B no se adelanta al almacén: si queda un
   adjunto sin borrar, el pedido se saltea y se informa.
4. **Idempotente:** cada fase deja su marca, que se escribe una sola vez. Un fallo revierte sólo ese pedido.
5. **Registros sólo con conteos** por fase y motivo de omisión. Sin alias, textos ni identificadores de sesión.
6. Corre dentro del mantenimiento autenticado que ya existe, como paso aislado.

### 5.4 Interruptor

Un modo guardado en la base, con valor inicial **`APAGADO`**. `SIMULACION` cuenta sin escribir; `ACTIVO` ejecuta. Sólo lo cambia
SuperAdmin y queda auditado. Pasar a `ACTIVO` exige una simulación reciente. **Desplegar C7 no elimina nada.**

**Cómo corta.** Cada fase toma un candado de aviso compartido y después lee el modo. Cambiar el modo toma el mismo candado en forma
exclusiva. Resultado, medido en el ensayo:
1. una fase ya iniciada **termina su pedido** y confirma, porque cortarla no ahorra nada: es una sola transacción;
2. las que llegan después esperan, leen `APAGADO` y no hacen nada;
3. cuando la pantalla confirma «apagado», **ya no hay ninguna operación de C7 en curso ni puede empezar otra**;
4. la base rechaza una marca escrita por fuera con el modo apagado;
5. si se corta la conexión a mitad de un pedido, ese pedido queda intacto.

El apagado puede demorar lo que dure un pedido; cada transacción tendrá un límite [10 s]. Lo ya confirmado **no se deshace**.

**Qué no detiene:** el borrado de cuentas pedido por un usuario, los plazos actuales de adjuntos y las demás limpiezas del
mantenimiento. Son procesos anteriores a C7, con sus propias reglas.

### 5.5 Migración M85 (aditiva)

| Cambio | Motivo |
|---|---|
| `pedidos_invitado`: `accesoCerradoEn`, `sanitizadoEn`, `desvinculadoTecnicoEn` | Marca de cada fase, en orden y sin vuelta atrás (CHECK y trigger) |
| Trigger de marcas | La base comprueba modo, orden, cierre, plazo, retenciones, restricciones, adjuntos y que la fase esté completa |
| Triggers en accesos, claves y `pedidos` | Impiden reabrir el acceso después de A y volver a cargar datos después de B |
| Reemplazo de `fn_c3_mensaje_autoria_inmutable` y `fn_c6_pedido_invitado_transicion` | Admiten sólo dos excepciones: vaciar huella y clave de idempotencia en la fase B, y reemplazar `autorRef` y `sesionOrigenId` en la fase C |
| Trigger de `adjuntos_chat` | Sólo en un adjunto ya `eliminado`: vaciar `nombrePresentacion` y las huellas del archivo en la fase B, y reemplazar `autorRef` en la C |
| Tabla de control (modo y plazos) e índice parcial de pendientes | Interruptor y selección acotada |
| Tabla de decisiones pendientes de exportar | Registro externo (§7.2) |

No hacen falta las columnas `retencion*` que preveía F19-C: las reemplaza `retenciones_pedido` (DP-2). Los verificadores de M80,
M82 y M84 comparan funciones y triggers, así que se actualizan junto con M85. Sin backfill: los pedidos viejos se procesan
como cualquier otro cuando se active. M85 agrega columnas y tablas, pero **reemplaza tres funciones de seguridad existentes**: esa es la
parte que más revisión necesita.

### 5.6 Alcance exacto de la fase B

La tabla siguiente obliga al ejecutor (etapa 2C), y la base la comprueba entera antes de marcar la fase (§5.7).

| Campo | Tratamiento |
|---|---|
| Alias | «Invitado». Si la cuenta ya se borró, queda «Usuario eliminado» |
| Dirección, referencia, coordenadas y **notas** | Nulo |
| Teléfono | Vacío (un pedido invitado ya no lo tiene) |
| Huella del envío (`idempotencyFingerprint`) y del mensaje (`huellaIdempotencia`, con su clave) | Nulo |
| Mensajes del comprador invitado, de cualquier sesión | «Mensaje no disponible», con `enmascaradoEn` |
| **Mensajes del negocio y de PyR** | Propuesta: igual que los del comprador, porque pueden repetir nombre o dirección. Decide D-C7-6 |
| Mensajes escritos con la **cuenta** vinculada | No se tocan: siguen la política de cuenta |
| **Motivo de cancelación** y notas de los eventos del pedido | «Motivo no disponible» o vacío. Se conservan quién canceló, cuándo y los estados |
| La misma nota copiada en `audit_logs` («pedido.estado_cambiado») | Se vacía sólo esa clave; el resto queda |
| **Avisos** al negocio, PyR y repartidores | Título y cuerpo neutros, con los textos que ya usa el borrado de cuenta |
| Avisos a la cuenta vinculada | No se tocan: son de la propia persona |
| Adjuntos ya borrados: nombre, `sha256` y huella | Nulo, o valor constante donde la base exige un valor |
| Intento de compra del pedido (`intentos_compra_invitado`) | Se borra |
| Cobertura: precisión, distancia y grupo del intento | Nulo en ese pedido |
| Repartidor, empleado y negocio | Fuera de C7: no son datos del comprador |
| Denuncias y reseñas | Hoy un invitado no puede tenerlas. Las de un pedido vinculado siguen la política de cuenta |

**Límite:** el texto libre se borra entero porque no hay forma confiable de quitarle sólo lo personal. Un campo de texto que se
agregue más adelante quedaría afuera; por eso la prueba 6 de §9 recorre toda la base y no una lista de columnas.

### 5.7 M85 implementada (etapa 1)

`20261229150000_t7_f19_c7_retencion_y_registro`. Agrega cuatro columnas nulas a `pedidos_invitado`, cuatro tablas, 24 triggers y las
funciones que usan. No modifica ni borra ningún dato. Diferencias con lo previsto en §5.5:

| Tema | Cómo quedó |
|---|---|
| Nombre de la tercera marca | `desvinculadoEn`. Se agregó `ultimaRevocacionEn`, porque C borra las filas de donde saldría esa fecha |
| Plazos | `diasAcceso` (PA, mínimo 30), `diasDatos` (PB), `diasVinculos` (PC) y `diasAuditoria` (PR). **Sin valor**; sin ellos la base no acepta `ACTIVO` |
| Encendido | Exige además el registro iniciado y sin conflicto. En `ACTIVO` los plazos no se pueden cambiar |
| Autorización de una fase | Modo `ACTIVO` **e intención exportada para ese pedido y esa fase**; o, al recuperar, la decisión importada exacta |
| Restricciones de F19-D | Una sola función, `fn_c7_impedimento`, que F19-D reemplaza. Hoy mira sólo retenciones |
| Mensajes del negocio (D-C7-6) | `enmascararNegocio`, sin valor: hay que decidirlo para poder encender |

**Lo que la base comprueba antes de marcar B:** todas las filas de §5.6, en una sola función, `fn_c7_datos_pendientes`, que devuelve qué falta. La
usan la marca y el verificador. Un tipo de aviso desconocido cuenta como pendiente. También rechaza **enmascarar de más**: lo que la política
conserva no puede cambiar en la misma transacción. La decisión guarda esa política ([contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §6).
**Sigue sin comprobar** un texto personal en una columna que hoy no existe: para eso está la prueba que busca en toda la base (§9.2, punto 6).

**Corregido durante la etapa.** La primera versión bloqueaba el pedido al dar un acceso y podía frenar una vinculación. Lo detectó la suite
de M84. Ahora usa el mismo bloqueo que ya toma la clave foránea.

### 5.8 Ejecutor implementado (etapa 2C)

Sigue §5.1 a §5.6. Qué hace cada modo, los límites y qué frena a un pedido: [contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §20.3. Diferencias con lo previsto:

| Tema | Cómo quedó |
|---|---|
| Registro externo | Se relee entero antes de cada corrida, y cada fase se anuncia antes de ejecutarse |
| Interruptor | Se cambia sólo desde el panel de SuperAdmin, con motivo y auditoría (etapa 3) |
| Simulación | Vale sólo para la versión de la configuración con la que se hizo (M91), e informa a cuántos pedidos alcanzaría cada fase |
| Production | La base no deja encender (M90) |
| Denuncias | Un pedido con una denuncia que ninguna retención cubrió no se toca (M91). Con F19-D manda la retención |
| Archivos al recuperar | Se vuelven a borrar antes de repetir la fase B; sin almacén configurado, la recuperación se detiene |

## 6. Dependencias y concurrencia

### 6.1 Contrato con F19-D

C7 no define la política, pero exige que F19-D cumpla esto:
1. **Denuncia:** en la misma transacción, bloquear el pedido y crear una retención de alcance «pedido». Sin eso, la evidencia puede
   retirarse mientras se revisa.
2. **Restricción:** guardar su **propio sujeto**, que no dependa de que siga existiendo la sesión, y bloquear la fila de la sesión
   antes de crearla.
3. **Efecto:** una restricción vigente frena la fase C de **todos** los pedidos de esa sesión, también los vinculados. Vincular no
   la elude. Si además debe frenar B es la decisión D-C7-15; el ensayo probó la variante más estricta, que frena las dos.
4. **Final:** al vencer la restricción y las retenciones, C7 sigue sola.

C7 consulta todo esto en una única función, bajo bloqueo. Hasta que F19-D exista, esa función sólo mira retenciones.

### 6.2 Concurrencia

Orden de bloqueo: candado del interruptor → pedido → pedido invitado → sesiones, accesos y claves → mensajes → adjuntos. Es el de C6
§6.0 con un nivel previo.

| Contra | Si la otra empezó antes | Si C7 empezó antes |
|---|---|---|
| Crear una retención | C7 saltea el pedido y, en la próxima corrida, la ve | La retención espera y se crea sobre datos ya retirados. SuperAdmin debe verlo |
| Crear una restricción | C7 espera la fila de la sesión y la ve | Espera y frena los demás pedidos de la sesión |
| Vincular | C7 saltea el pedido. Vinculado, siguen B y C | 404: el acceso ya estaba cerrado. Sólo puede cruzarse con A, y con `PA` ≥ 30 días la ventana para vincular ya venció |
| Borrar la cuenta | C7 saltea el pedido; después completa lo que falte | La baja espera y termina bien |
| Canje o mensaje nuevo | El acceso venció antes de A; la aplicación ya los rechaza | La base rechaza el acceso y la clave. M85 debe rechazar también un mensaje nuevo después de B (sin ensayar) |

### 6.3 Otras dependencias

- **Orden recomendado:** C7 puede implementarse y certificarse antes que F19-D, pero **no pasar a `ACTIVO` en Production hasta
  que F19-D exista**; si no, podría borrarse evidencia que todavía nadie puede reservar.
- **F-LEGAL-01** (la baja no borra las suscripciones push): corrección aparte, ajena al comprador invitado. Conviene unirla a la
  limpieza de suscripciones con clave vieja del diagnóstico de push.
- **F-LEGAL-02:** la Política de Privacidad debe describir los plazos que el sistema cumple de verdad. No puede cerrarse hasta que
  C7 esté certificada y sus plazos, aprobados.
- **Mantenimiento en TESTING:** hace falta ejecutarlo ahí, a mano o con un programador (D-C7-10).

## 7. Riesgos y recuperación

### 7.1 Riesgos

| Riesgo | Mitigación |
|---|---|
| **La eliminación no se puede deshacer** | Simulación previa, respaldo verificado antes de la primera corrida activa, tope por corrida e interruptor de corte |
| Borrar evidencia de un reclamo en curso | Retención comprobada bajo bloqueo por la aplicación y por la base |
| Elegir mal un pedido abierto o reciente | Fecha y estado comprobados dentro de la transacción y otra vez por trigger |
| El negocio pierde datos que usaba | Decidir el plazo antes; el historial conserva código, ítems, importes y estado |
| Restaurar datos ya eliminados o evidencia sin su retención | Registro externo de decisiones y procedimiento de §7.2 |
| Bloqueos con ventas en curso | `SKIP LOCKED`, transacciones cortas y mismo orden de bloqueo que C6 |
| Volver a una versión anterior | §7.3 |

**Recuperación.** Un corte a mitad de una corrida deja pedidos completos o sin tocar; la siguiente continúa. Un error de criterio
sólo se recupera desde un respaldo, por pedido y a mano. Por eso la primera corrida activa debe ser chica y revisada.

### 7.2 Restaurar un respaldo antiguo

**Repetir C7 por antigüedad no alcanza, y puede hacer daño.** Ensayo con un respaldo, decisiones posteriores y su restauración:

| Después de restaurar | Sólo repitiendo C7 por antigüedad | Aplicando el registro externo |
|---|---|---|
| Cuenta borrada después del respaldo | **Volvió**, con su nombre y su sesión abierta | Borrada otra vez |
| Pedido con una retención creada después del respaldo | **Se borró la evidencia**: la retención ya no existía | Evidencia conservada |
| Clave y sesión invitada revocadas después del respaldo | **Volvieron a estar activas** | Revocadas |
| Pedido ya saneado | Saneado | Saneado |

**Registro externo y procedimiento:** [contrato](T7_F19_C7_REGISTRO_DECISIONES.md). Corrige dos puntos de la revisión 2: las decisiones se
vuelven a aplicar en su **orden histórico**, no «primero las retenciones», y un respaldo anterior al registro no puede abrirse al público.

### 7.3 Volver a una versión anterior

Se ejecutó el código real de `b98002b0` sobre el esquema con el prototipo y con pedidos ya procesados:

| Prueba | Resultado |
|---|---|
| 19 archivos de integración de ese commit (F19-A a C6 y borrado de cuenta) sobre el esquema del prototipo | 319 de 320 pasan |
| La que falla: E6.5, cupo por fuerza bruta de la reautenticación | Falla igual **sin** el prototipo en esta PC, así que no la causa el esquema. En el CI pasa |
| Pedidos procesados con A, B y C: lista y chat del negocio, lista y chat de la cuenta, rutas invitadas, cambio de estado, mantenimiento, reintento de una compra vieja, baja de cuenta y retención posterior | Mismas respuestas que sin procesar, sin errores |

**Repetido con la M85 corregida (2026-12-29, en local), y sumando las suites de adjuntos:** 374 pruebas pasan y 1 falla, B1. E6.5 pasa con la
base en UTC: fallaba por la hora local de esta PC ([contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §13.1). Detalle de la corrida anterior: E6.5 es la misma de arriba. La otra, B1 de
vinculación, exige que sólo cambien siete tablas, y ahora cambia una más: `registro_decisiones`, que es lo buscado. Las rutas dieron las
mismas respuestas con pedidos en A, B y C, y los verificadores de M80 y M82 pasan.

**Conclusión:** `b98002b0` **sigue siendo compatible** mientras `exigirIntencion` esté apagado. Al encenderlo, el piso sube
([contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §9). El CI no ejecuta código anterior: esta comprobación es sólo local. Además:
- **M85 no se revierte.** Volver a una versión anterior deja sus reglas activas y C7 sin ejecutarse, porque ese código no la conoce.
- La suite de M84 de esa versión pasa con las funciones reemplazadas.
- No se vieron los paneles en pantalla; se comprobaron las respuestas del servidor.

## 8. Decisiones pendientes

### 8.1 Técnicas

| ID | Decisión | Estado |
|---|---|---|
| D-C7-1 | Tres fases con marcas propias y M85 | Aprobada conceptualmente |
| D-C7-2 | Romper el vínculo entre pedidos de un navegador | Aprobada conceptualmente |
| D-C7-10 | Ejecutar el mantenimiento a mano en TESTING durante la certificación | Aprobada conceptualmente |
| D-C7-11 | Reloj controlado en el CI, corrida activa sobre una copia restaurada y sólo simulación en TESTING | Aprobada conceptualmente |
| D-C7-16 | Registro externo de decisiones: dónde se guarda y quién accede | R2 aprobado como candidato. D-C7-17 a D-C7-22 implementadas con almacenamiento simulado y apagadas; falta el plazo máximo de D-C7-21. D-C7-23, decidida: sigue cerrado. Todo en el [contrato](T7_F19_C7_REGISTRO_DECISIONES.md) |

### 8.2 Comerciales (operador)

| ID | Decisión | Recomendación |
|---|---|---|
| D-C7-3 | En un pedido **vinculado con cuenta activa**, ¿el cliente deja de ver su dirección y sus mensajes de invitado al vencer el plazo? | Sí, con un aviso al vincular. **Aviso implementado** (etapa 3) |
| D-C7-4 | ¿Cuánto tiempo necesita el negocio el alias y la dirección para reclamos? | Definirlo junto con D-C7-5 |
| D-C7-7 | Pedidos que nunca se cierran | Aprobada conceptualmente: mostrarlos; no cerrarlos solos |

### 8.3 Legales (operador, con asesoramiento profesional)

| ID | Decisión | Contexto |
|---|---|---|
| D-C7-5 | Plazo de alias, destino, notas y chat | **P5: 90 días.** La recomendación legal del 22/12 propone **12 meses** para dirección, notas y chat, y 3 años para la identidad en pedidos de cuentas. Hay que elegir, y decir si invitados y cuentas pueden diferir |
| D-C7-6 | Texto del **negocio** en el chat invitado | P5 sólo cubre el del comprador, pero el del negocio puede repetir sus datos |
| D-C7-8 | Baja de cuenta con una retención vigente | Hoy se borran nombre y dirección, y se conservan chat y adjuntos |
| D-C7-9 | Plazo de la auditoría de vinculación, las retenciones terminadas y los respaldos | Sin definir |
| D-C7-12 | Conservación contable y fiscal de importes | C7 no los toca; falta confirmar el plazo |
| D-C7-13 | ¿El resultado puede llamarse «anónimo»? | No, por lo que queda después de C (§2.6). Cualquier otra palabra necesita confirmación profesional |
| D-C7-14 | Si `PB` supera los 180 días de D6, ¿se acepta conservar la sesión y sus vínculos hasta entonces? | El orden A → B → C lo impone. La alternativa es un `PB` menor |
| D-C7-15 | ¿Una restricción vigente frena también la fase B de todos los pedidos de la sesión? | Protege más evidencia, pero conserva datos de pedidos sin denuncia. Recomiendo que frene sólo C, y que la denuncia retenga su propio pedido |

**Antes de implementar M85:** revisión independiente de esta revisión y D-C7-16. **Antes de activar:** D-C7-4 a D-C7-6, D-C7-8, D-C7-9,
D-C7-14 y D-C7-15. El código se construye con los plazos sin valor y no puede activarse sin ellos.

## 9. Pruebas

### 9.1 Ensayos ya hechos con el prototipo

PostgreSQL 18.7 local y descartable, 84 migraciones, datos ficticios y las rutas reales. El prototipo **no es M85**: no está en el
repositorio y se descarta. Las cuatro pruebas pasaron con el código
actual y con el de `b98002b0`. La restauración se ensayó sólo con el actual.

| Observación | Qué se comprobó |
|---|---|
| Correlación | Sesión presente en 9 tablas antes. Tras C en dos pedidos, sólo queda junto al tercero; tras C en el tercero, **en ninguna columna de la base** |
| Orden | Con B = 365 días y C = 180, a los 200 días C se rechaza, también por SQL directo. Marcas, accesos y datos no se pueden reabrir |
| Texto libre | Seis textos únicos (alias, dirección, nota, mensaje, mensaje del negocio y motivo): ninguno queda en el pedido después de B. El mensaje de la cuenta se conserva |
| Interruptor | §5.4. El primer diseño falló y se corrigió (H-C7-12) |
| Concurrencia | Retención y baja de cuenta contra las fases en los dos órdenes; restricción durante C; vinculación después de A. Cero interbloqueos |
| Restauración | §7.2 |

**No cubierto:** la ruta de compra real dentro del ensayo, `PR`, la simulación, varias corridas simultáneas, el volumen, las pantallas de
PyR y repartidor, y la exportación externa.

### 9.2 Pruebas previstas para la implementación

**CI, con PostgreSQL real y reloj controlado:**
1. Límite exacto de cada plazo, un milisegundo antes y después; pedido abierto o sin fecha de cierre.
2. Cada fila de §5.2, con mensajes de la cuenta, de la sesión que vinculó y de otra sesión.
3. Retención vigente, en gracia, resuelta y renovada; alcance «pedido» y «selección», que frenan la fase entera; retención creada mientras corre C7.
4. Dos corridas simultáneas, y C7 contra chat, vinculación, canje, cancelación y borrado de cuenta, sin interbloqueos.
5. Corte a mitad y repetición. `APAGADO` y `SIMULACION` no escriben ninguna fila.
6. Búsqueda en **todas** las columnas de texto: con un alias, una dirección y un mensaje únicos, ninguno queda después de la fase B.
7. Importes, ítems, movimientos, reservas y auditorías financieras idénticos antes y después.
8. Triggers: cada excepción nueva sólo pasa en su fase; todo lo demás se sigue rechazando.
9. Los paneles de dueño, PyR, repartidor y cuenta muestran un pedido ya procesado sin errores.
10. Búsqueda de la sesión en toda la base después de C, incluidos canjes inválidos e intentos de compra.
11. Todas las combinaciones de `PA`, `PB`, `PC` y `PR`, incluidas `PC` menor que `PB` y valores vacíos.
12. Interruptor: apagado con una fase en curso, con varias en espera y con el proceso terminado a la fuerza.
13. Restauración completa de §7.2, con la fase C, retenciones resueltas y renovadas, y un registro atrasado.
14. Código de `b98002b0` sobre la M85 definitiva, con pedidos en cada fase.

**Certificación en TESTING (MC7), después de autorizarla:** respaldo y ensayo de M85; despliegue en `APAGADO`; simulación comparada
con una consulta de sólo lectura; corrida activa sobre la copia restaurada; revisión visual de un pedido procesado en esa copia.

## 10. Etapas propuestas

**Conciliado el 2026-12-31.** La etapa 2 de este diseño incluía el ejecutor de las fases y el adaptador de R2, pero lo que se implementó con ese nombre fue sólo el
registro, la apertura y las bajas. El ejecutor de A, B y C se hizo después, como etapa 2C. La etapa 2 queda dividida así:

| Etapa | Contenido | Estado | Necesita antes |
|---|---|---|---|
| 0 | Revisión del diseño y D-C7-16 | Hecha | — |
| 1 | M85, registro con almacenamiento simulado, recuperación | **Aprobada** | — |
| 2A | Firma, latidos, control de apertura, reintento de bajas, herramienta del operador (M86 a M88) | **Aprobada** (`fdeba88b`) | — |
| 2B | Sobres originales, copia cifrada y reposición de objetos (M89) | **Aprobada** (`395d74ed`). Dos casos más, corregidos y aprobados con 2C | — |
| 2C | **Ejecutor de las fases A, B y C**, con simulación, interruptor, límites por lote, auditoría de cada corrida y repetición de las fases al recuperar (M90) | **Aprobada** (`a8fd2822`; [contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §20). Tres correcciones (M91), en revisión con 3. Apagada y sin plazos | — |
| 3 | Panel de SuperAdmin (plazos, simulación, resultados, incidencias) y aviso al vincular (D-C7-3) | **Implementada, en revisión** ([contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §21) | — |
| 4A | Adaptador de almacenamiento real, claves, dónde corren `vigia` y la copia diaria ([diseño](T7_F19_C7_COPIA_DIARIA.md)) | Sin empezar | Autorización de Cloudflare y de credenciales. Independiente de 2C y 3 |
| 4B | TESTING: M85 a M91, ruta «vivo» en Railway, preflight, iniciar el registro, MC7 con la retención en `APAGADO` y simulación | Sin empezar | 2C, 3 y 4A |
| 4C | Production, igual que 4B | Sin empezar | 4B certificada, D-C7-9 y la regla general de F19 |
| 5 | **Activar la retención** | Sin empezar. En Production la base lo impide hasta otra migración (M90) | 4C, F19-D certificada, plazos legales y F-LEGAL-02 |

**El registro puede iniciarse sin activar la retención.** Protege las bajas de cuenta desde el primer día (H-C7-11) y no borra nada por vencimiento. Si se quiere
esa protección antes, 4A y 4B pueden adelantarse **sólo para el registro**, sin 2C ni 3. Lo decide el operador.

**Qué frena cada decisión legal o comercial:**

| Decisión | Frena | No frena |
|---|---|---|
| D-C7-4 y D-C7-5: plazos del alias, el destino, las notas y el chat | 5 | Construir y probar 2C y 3 |
| D-C7-6: mensajes del negocio | 5 | 2C: las dos opciones se construyen y se prueban |
| D-C7-8 y D-C7-15: retención con baja de cuenta, y alcance de una restricción | 5. 2C usa lo recomendado como criterio **provisorio**; si se elige otra cosa, cambia esa parte | 3 y TESTING |
| D-C7-9: plazo de auditoría, registro, copias y respaldos | Fijar el bloqueo del almacenamiento de Production (4C) y compactar | 2C, 3 y TESTING |
| D-C7-12 y D-C7-13: importes, y si puede llamarse «anónimo» | Textos legales | El código |
| D-C7-14: conservar la sesión más de 180 días | 5 | 2C |
| Plazo máximo de una baja en espera (D-C7-21) | Iniciar el registro en Production (4C) | TESTING |
| D-C7-23: pérdida total | Nada: **decidida**, el servicio sigue cerrado | — |

## 11. Respuesta a la revisión independiente

| Observación | Dónde se resuelve |
|---|---|
| 1. Referencias que correlacionan pedidos | §2.5, §2.6 y §9.1 |
| 2. Orden A → B → C, revocaciones y retenciones posteriores | §5.1 |
| 3. Texto libre y no declarar anonimización | §5.6 y §2.6 |
| 4. Recuperación tras restaurar un respaldo | §7.2 y H-C7-11 |
| 5. Desactivación del interruptor | §5.4 y H-C7-12 |
| 6. Compatibilidad con el piso de rollback | §7.3 |
| 7. F19-D y concurrencia | §6.1 y §6.2 |
| 8. Plazos como parámetros pendientes | §5.1 y §8 |
