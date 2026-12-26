# T7-F19-C7 — Retención de datos de compradores invitados: análisis y diseño técnico

**Estado: DISEÑO, revisión 1 (2026-12-26), para revisión independiente. Nada implementado.** El operador autorizó sólo el
análisis y el diseño. No hay código, migración ni borrado nuevo. Ningún plazo de este documento es definitivo: los que ya
figuraban en P5 y D6 se tratan como propuesta hasta que el operador los ratifique (§8).

Base: código `c276e672`, 84 migraciones. Antecedentes: [F19-C §5.3](T7_F19_C_DISENO_TECNICO.md) (P5, D6),
[C3 §3.11 y §3.13](T7_F19_C3_DISENO_TECNICO.md) (retenciones y destino de evidencias), [C6 §13](T7_F19_C6_DISENO_TECNICO.md) (P4).

## 1. Resumen

- Hoy los datos personales del pedido invitado (alias, dirección, coordenadas, notas, chat y avisos) **no vencen nunca**. Sólo
  vencen el acceso (30 días) y los adjuntos.
- C7 propone tres fases contadas desde el cierre del pedido: **A)** cerrar accesos y claves, **B)** quitar los datos personales
  y **C)** romper los vínculos técnicos entre pedidos de un mismo navegador. El pedido y sus importes no se borran.
- Necesita **una migración (M85)**, aditiva, y un interruptor propio que nace **apagado**, con modo de simulación.
- Hay contradicciones previas que el operador debe resolver, sobre todo el plazo: 90 días según P5 contra 12 meses según la
  recomendación de la línea legal.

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
| H-C7-06 | La retención por reclamo no protege los datos del pedido. Hoy el borrado de cuenta quita nombre y dirección aunque haya una retención sobre el pedido entero | C7 respeta la retención de alcance «pedido» para todo. Para el borrado de cuenta, decidir (D-C7-8) |
| H-C7-07 | Los avisos no tienen plazo y repiten alias, dirección y texto del chat | Fase B, con los textos neutros que ya usa el borrado de cuenta |
| H-C7-08 | Restaurar un respaldo anterior **trae de vuelta datos ya eliminados** | Ejecutar C7 antes de reabrir el servicio (§7) |
| H-C7-09 | F19-C §5.3 dice que los pedidos vinculados siguen la política de cuenta; P4 (C6) dice que conservan los plazos invitados | Vale P4, que es posterior. Confirmar su efecto visible (D-C7-3) |
| H-C7-10 | El registro de un adjunto borrado conserva el nombre del archivo, que puede contener datos personales | Vaciarlo en la fase B |

## 5. Diseño propuesto

### 5.1 Fases

El reloj empieza en `entregadoFecha` o `canceladoFecha`, con la hora de la base. Los plazos entre corchetes son propuesta.

| Fase | Plazo | Qué hace |
|---|---|---|
| **A. Cierre del acceso** | [30 días] | Accesos vigentes y claves `ACTIVA` pasan a revocados con motivo `retencion` (ya admitido por la base). Se borran sus reservas |
| **B. Datos personales** | [90 días] | Alias → «Invitado». Dirección, referencia, coordenadas, notas y huella → nulo. Texto del comprador → «Mensaje no disponible». Avisos → texto neutro. Nombre de los adjuntos ya borrados → nulo. `chatRevision` + 1 y `sanitizadoEn` |
| **C. Vínculos técnicos** | [180 días] | Se borran accesos y claves. `sesionOrigenId` y `autorRef` pasan a un valor aleatorio propio del pedido. La limpieza actual borra las sesiones que quedan sin accesos, y se borran sus `limites_actor` |

**Nunca cambian:** pedido, ítems, importes, tarifa, deuda, pagos, movimientos, reservas de stock, estado, fechas ni auditorías
financieras. No se borra ningún pedido.

Para un acceso o una clave revocados después del cierre, la fase C cuenta desde la revocación, así se cumplen los 180 días de
auditoría de D6.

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
2. **Bajo el bloqueo se vuelve a comprobar** el estado, la fecha y las retenciones. Con una retención vigente o en gracia:
   - alcance «pedido»: no se toca nada de las fases B y C;
   - alcance «selección»: se conservan los elementos elegidos, y el pedido no se marca como terminado.
3. Se usa la función única `decidirDestinoEvidencia`, con un motivo nuevo. La fase B no se adelanta al almacén: si queda un
   adjunto sin borrar, el pedido se saltea y se informa.
4. **Idempotente:** cada fase deja su marca, que se escribe una sola vez. Un fallo revierte sólo ese pedido.
5. **Registros sólo con conteos** por fase y motivo de omisión. Sin alias, textos ni identificadores de sesión.
6. Corre dentro del mantenimiento autenticado que ya existe, como paso aislado.

### 5.4 Interruptor

Un modo guardado en la base, con valor inicial **`APAGADO`**:
- `APAGADO`: no hace nada.
- `SIMULACION`: calcula y cuenta lo que haría; no escribe.
- `ACTIVO`: ejecuta.

Sólo lo cambia SuperAdmin y queda auditado. Pasar a `ACTIVO` exige una simulación reciente. **Desplegar C7 no elimina nada.**

### 5.5 Migración M85 (aditiva)

| Cambio | Motivo |
|---|---|
| `pedidos_invitado`: `accesoCerradoEn`, `sanitizadoEn`, `desvinculadoTecnicoEn` | Marca de cada fase, en orden y sin vuelta atrás (CHECK y trigger) |
| Trigger al escribir `sanitizadoEn` | La base rechaza la fase B sobre un pedido sin cerrar o con una retención de alcance «pedido» en efecto |
| Reemplazo de `fn_c3_mensaje_autoria_inmutable` y `fn_c6_pedido_invitado_transicion` | Admiten sólo dos excepciones: vaciar huella y clave de idempotencia en la fase B, y reemplazar `autorRef` y `sesionOrigenId` en la fase C |
| Trigger de `adjuntos_chat` | Sólo en un adjunto ya `eliminado`: vaciar `nombrePresentacion` y las huellas del archivo en la fase B, y reemplazar `autorRef` en la C |
| Modo de C7 e índice parcial de pendientes | Interruptor y selección acotada |

No hacen falta las columnas `retencion*` que preveía F19-C: las reemplaza `retenciones_pedido` (DP-2). Los verificadores de M80,
M82 y M84 comparan funciones y triggers, así que se actualizan junto con M85. Sin backfill: los pedidos viejos se procesan
como cualquier otro cuando se active.

## 6. Dependencias

- **F19-D:** una denuncia o un bloqueo de invitado (F-C5-04) necesita evidencia y un sujeto. F19-D debe crear una **retención** al
  recibir la denuncia, y C7 no debe borrar la sesión de un comprador con una restricción vigente. C7 deja ese control en un
  único lugar, sin definir la política. D6 prevé 90 días para señales de dispositivo y 180 para auditoría de seguridad.
- **Orden recomendado:** C7 puede implementarse y certificarse antes que F19-D, pero **no pasar a `ACTIVO` en Production hasta
  que F19-D exista**; si no, podría borrarse evidencia que todavía nadie puede reservar.
- **F-LEGAL-01** (la baja no borra las suscripciones push): corrección aparte, ajena al comprador invitado. Conviene unirla a la
  limpieza de suscripciones con clave vieja del diagnóstico de push.
- **F-LEGAL-02:** la Política de Privacidad debe describir los plazos que el sistema cumple de verdad. No puede cerrarse hasta que
  C7 esté certificada y sus plazos, aprobados.
- **Mantenimiento en TESTING:** hace falta ejecutarlo ahí, a mano o con un programador (D-C7-10).

## 7. Riesgos y recuperación

| Riesgo | Mitigación |
|---|---|
| **La eliminación no se puede deshacer** | Simulación previa, respaldo verificado antes de la primera corrida activa, tope por corrida e interruptor de corte |
| Borrar evidencia de un reclamo en curso | Retención comprobada bajo bloqueo por la aplicación y por la base |
| Elegir mal un pedido abierto o reciente | Fecha y estado comprobados dentro de la transacción y otra vez por trigger |
| El negocio pierde datos que usaba | Decidir el plazo antes; el historial conserva código, ítems, importes y estado |
| Restaurar datos ya eliminados | Tras restaurar: servicio cerrado, C7 en `SIMULACION`, revisión, `ACTIVO`, y recién después abrir |
| Bloqueos con ventas en curso | `SKIP LOCKED`, transacciones cortas y mismo orden de bloqueo que C6 |
| Volver a una versión anterior | Con las fases hechas, el código de C6 lee alias «Invitado» y campos nulos sin error; hay que probarlo. El piso sigue en `b98002b0` |

**Recuperación.** Un corte a mitad de una corrida deja pedidos completos o sin tocar; la siguiente continúa. Un error de criterio
sólo se recupera desde un respaldo, por pedido y a mano. Por eso la primera corrida activa debe ser chica y revisada.

## 8. Decisiones pendientes

### 8.1 Técnicas (las recomienda Claude; las valida la revisión independiente)

| ID | Decisión | Recomendación |
|---|---|---|
| D-C7-1 | Tres fases con marcas propias y M85 | Sí |
| D-C7-2 | Romper el vínculo entre pedidos de un navegador (H-C7-03) | Sí, en la fase C |
| D-C7-10 | Cómo correr el mantenimiento en TESTING | A mano durante la certificación, sin un servicio nuevo |
| D-C7-11 | Cómo certificar sin esperar 90 días ni alterar fechas en TESTING | Reloj controlado en el CI, corrida activa sobre una **copia restaurada** de TESTING y sólo simulación en TESTING |

### 8.2 Comerciales (operador)

| ID | Decisión | Recomendación |
|---|---|---|
| D-C7-3 | En un pedido **vinculado con cuenta activa**, ¿el cliente deja de ver su dirección y sus mensajes de invitado al vencer el plazo? | Sí, por P4, con un aviso al vincular |
| D-C7-4 | ¿Cuánto tiempo necesita el negocio el alias y la dirección para reclamos? | Definirlo junto con D-C7-5 |
| D-C7-7 | Pedidos que nunca se cierran | Mostrarlos al negocio o a SuperAdmin; no cerrarlos solos |

### 8.3 Legales (operador, con asesoramiento profesional)

| ID | Decisión | Contexto |
|---|---|---|
| D-C7-5 | Plazo de alias, destino, notas y chat | **P5: 90 días.** La recomendación legal del 22/12 propone **12 meses** para dirección, notas y chat, y 3 años para la identidad en pedidos de cuentas. Hay que elegir, y decir si invitados y cuentas pueden diferir |
| D-C7-6 | Texto del **negocio** en el chat invitado | P5 sólo cubre el del comprador, pero el del negocio puede repetir sus datos |
| D-C7-8 | Baja de cuenta con una retención vigente | Hoy se borran nombre y dirección, y se conservan chat y adjuntos |
| D-C7-9 | Plazo de la auditoría de vinculación, las retenciones terminadas y los respaldos | Sin definir |
| D-C7-12 | Conservación contable y fiscal de importes | C7 no los toca; falta confirmar el plazo |
| D-C7-13 | ¿El resultado puede llamarse «anónimo»? | Hasta la fase C es seudónimo. No prometer anonimato en los textos públicos sin esa confirmación |

**Bloquean la implementación:** D-C7-1, D-C7-2 y D-C7-3. **Bloquean la activación:** D-C7-4 a D-C7-6 y D-C7-8. El código puede
construirse con los plazos en un solo lugar y sin activarlo.

## 9. Pruebas previstas

**CI, con PostgreSQL real y reloj controlado:**
1. Límite exacto de cada plazo, un milisegundo antes y después; pedido abierto o sin fecha de cierre.
2. Cada fila de §5.2, con mensajes de la cuenta, de la sesión que vinculó y de otra sesión.
3. Retención vigente, en gracia, resuelta y renovada; alcance «pedido» y «selección»; retención creada mientras corre C7.
4. Dos corridas simultáneas, y C7 contra chat, vinculación, canje, cancelación y borrado de cuenta, sin interbloqueos.
5. Corte a mitad y repetición. `APAGADO` y `SIMULACION` no escriben ninguna fila.
6. Búsqueda en **todas** las columnas de texto: con un alias, una dirección y un mensaje únicos, ninguno queda después de la fase B.
7. Importes, ítems, movimientos, reservas y auditorías financieras idénticos antes y después.
8. Triggers: cada excepción nueva sólo pasa en su fase; todo lo demás se sigue rechazando.
9. Los paneles de dueño, PyR, repartidor y cuenta muestran un pedido ya procesado sin errores.

**Certificación en TESTING (MC7), después de autorizarla:** respaldo y ensayo de M85; despliegue en `APAGADO`; simulación comparada
con una consulta de sólo lectura; corrida activa sobre la copia restaurada; revisión visual de un pedido procesado en esa copia.

## 10. Etapas propuestas

| Etapa | Contenido | Condición |
|---|---|---|
| 0 | Revisión independiente y decisiones que bloquean la implementación | — |
| 1 | M85 con sus verificadores y pruebas de base | Autorización |
| 2 | Fases A, B y C, simulación e interruptor | Etapa 1 revisada |
| 3 | Panel de SuperAdmin y aviso al vincular, si se aprueba D-C7-3 | Etapa 2 revisada |
| 4 | Promoción a TESTING en `APAGADO` y MC7 | Autorización |
| 5 | Activación | F19-D certificada, plazos legales aprobados y F-LEGAL-02 lista |
