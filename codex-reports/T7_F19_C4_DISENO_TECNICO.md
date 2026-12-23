# T7-F19-C4 — Mensajes en vivo y «escribiendo…» para el comprador invitado (DISEÑO, sin implementar)

Fecha: 2026-12-15. Estado: `F19_C4_DESIGN_PENDING_REVIEW` (revisión 2: incorpora H1–H5 de la revisión independiente de
`1219a387`, resumidos en §14). Base: C3-D certificada en TESTING OFF (`23a09780`).
Sin migraciones. Sin Production. Compras invitadas y cobertura siguen OFF.

Concreta para C4 el §4 del [diseño F19-C](T7_F19_C_DISENO_TECNICO.md) (P6, G1–G4) con las decisiones del operador del
2026-12-15:

- **Revocación desde el servidor (opción B):** G1–G3 son el mecanismo; los 120 s (G4) sólo son el respaldo.
- **Sondeo:** consulta de estado cada 30 s con la conexión activa y respaldo de 10 s sin conexión. El servidor sigue
  siendo la autoridad del estado.

## 1. Alcance

- El invitado recibe en vivo los mensajes nuevos de su pedido (dueño, Terminal y personal PyR) y ve «escribiendo…»
  del dueño. El dueño ve «escribiendo…» del invitado.
- La revocación por sesión completa y por pedido individual queda lista para C5 (canje de clave) y C6 (vinculación).
  En C4 la usan el cierre de sesión invitada y la purga o vencimiento de sesiones.
- **Fuera de alcance:**
  - push para el invitado;
  - «escribiendo…» de la Terminal y del personal PyR (no tienen socket);
  - marcado de leídos en vivo;
  - fan-out entre réplicas (P2-T09);
  - F-C3-15, F-C3-16 y F-C3-18.
- **Prohibido:** cualquier tracking geográfico para invitados (D-C2-6). Ver §8.
- El HTTP sigue siendo la autoridad: leer, enviar y marcar leídos van por las rutas invitadas de C3-C. El socket sólo
  adelanta la entrega.

## 2. Infraestructura reutilizada

| Pieza | Hoy | En C4 |
|---|---|---|
| Servicio de chat en vivo (`mini-services/chat-service`) | Socket.IO. Token de actor `socket-actor` y capacidad `room-capability`, de 120 s. Sesión comprobada al conectar (`/api/internal/realtime/session`, HMAC). Filtro de destinatarios por scope, limitadores por socket, deduplicación `type:eventId`, puente interno de publicación con esquema estricto | Familia `invitado`, filtro G2, órdenes G3 |
| Publicación | `publishRealtimeEvent` y `publicarMensajeConfirmado`, con la proyección A0 de siete claves | Se agrega un campo de sobre interno (§4.2); el payload no cambia |
| `RealtimeManager` | Reconexión con backoff, resync, dependencias inyectables | Instancia propia del invitado |
| Chat invitado (C3-C) | Sondeo de 10 s, sólo con la hoja abierta y la pestaña visible; fusión sin duplicados del mensaje propio | Fusión también de lo entrante; el sondeo pasa a respaldo |
| Predicados invitados | `resolverAccesoPedidoInvitado` y 404 uniforme, sin la cookie de cuenta | Autorizan el token y la sala (G1) |

**Réplicas verificadas.** El chat en vivo de TESTING tiene 1 réplica (`multiRegionConfig.sfo.numReplicas = 1`, 15/12).
Production debe verificarse en su propia sesión antes de promover C4; con más de una réplica rige §4.5.

## 3. Actor invitado y autorización de canales (G1)

- **Token:** ruta nueva `POST /api/invitado/realtime/token`.
  - Lee sólo la cookie invitada, con el mismo origen y Fetch Metadata que las demás rutas invitadas.
  - Con la sesión vigente emite un `socket-actor` con:
    - `userType: "invitado"`;
    - `sid` = id de la sesión invitada, sólo dentro del token firmado que guarda el propio navegador;
    - `sub` = seudónimo opaco: HMAC del id de la sesión con un ámbito propio de realtime, como los valores opacos de C2;
    - `scopes: ["chat:read","chat:typing"]`;
    - 120 s.
  - Sin sesión vigente → 404 uniforme. Límite: 10 por minuto por sesión.
- **Sala:** ruta nueva `POST /api/invitado/realtime/sala` con `{ pedidoId }`.
  - Autoriza con `resolverAccesoPedidoInvitado` (vínculo, permiso sin revocar, ventana del pedido) y
    `metodoEntrega !== "mesa"`. Cualquier fallo → 404 uniforme.
  - Emite un `room-capability` para `pedido:<id>` con `chat:read` y `chat:typing`, con el mismo `sub` y `sid`, 120 s.
    Límite: 20 por minuto por sesión.
- **Por qué rutas propias:** las de cuenta (`/api/realtime/token|authorize`) no cambian, siguen sin aceptar la familia
  invitada, y las rutas invitadas nunca leen la cookie de cuenta (regla de C2 y C3-C).
- **Servicio de chat:**
  - `invitado` entra en `ALLOWED_USER_TYPES`.
  - `canUseScope("invitado")` admite sólo `chat:read` y `chat:typing`.
  - Se ignoran para el invitado como **emisor**: `message-sent`, `mark-read`, `location-update`, `join-room`
    (heredado) y cualquier scope de tracking.
  - **Como destinatario (H2)**, el invitado queda excluido de todo lo que no pase por el filtro G2: el relay heredado
    `new-message` (desde `message-sent`), `messages-read` (desde `mark-read` y desde el puente) y el evento
    `chat.message.created` de cuentas. El contenido privado sólo le llega por el evento propio de §4.2.

## 4. Revocación desde el servidor

### 4.1 Revalidación al conectar y al reconectar

- El servicio pide `{ sid, familia: "invitado" }` al endpoint interno.
- El endpoint responde `valid` sólo si la sesión invitada existe, no está revocada y no venció.
- Toda reconexión pasa otra vez por esa comprobación, y toda unión a una sala por la ruta de §3: una sesión o un permiso
  revocados no vuelven a entrar.

### 4.2 G2 · Evento propio del comprador invitado con su destinatario vigente

- **Dos publicaciones independientes por mensaje de un pedido invitado (H3):**
  - La de siempre, `chat.message.created`, sin cambios en su sobre ni en su payload: el servicio nuevo la entrega sólo a
    sockets que **no** son invitados.
  - Una nueva, `chat.message.created.comprador`, con el mismo payload de siete claves y un campo de sobre
    `destinatario` (el seudónimo `sub` del único permiso vigente, o `null`). El servicio la entrega sólo a sockets
    `invitado` cuyo `sub` coincide, que tienen permiso de sala vigente con `chat:read` y sin marca de revocación
    (§4.6). El campo nunca sale del servicio.
- **Predicado completo de acceso vigente:** el destinatario se lee después del commit del mensaje con el mismo predicado
  que `resolverAccesoPedidoInvitado`, pero por `pedidoId`:
  - vínculo `PedidoInvitado`;
  - permiso con `revocadoEn` nulo;
  - sesión sin revocar y vigente;
  - pedido en su ventana;
  - `metodoEntrega` distinto de `mesa`.
- **Un solo permiso activo por pedido (H5):** el índice único parcial `accesos_pedido_invitado_un_activo` (M de F19-A)
  garantiza a lo sumo un destinatario. C5 revoca el permiso anterior y concede el nuevo en la misma transacción.
- **Fallo de la consulta del destinatario:** no se publica el evento del comprador (falla cerrado para el invitado, que
  se recupera con la consulta de 30 s de §6) y la publicación a las cuentas sigue igual.
- **Reintentos del puente:** el evento del comprador recalcula el destinatario en cada intento (el sobre se arma dentro
  del intento, con el mismo `eventId`). Además, el servicio descarta la entrega si el `sub` tiene una marca de
  revocación para ese pedido o esa sesión. Un reintento tardío no llega a un destinatario revocado.
- **Deduplicación separada (H2):** la clave del evento del comprador es `chat.message.created.comprador:<id>`. Nunca la
  reclama el relay heredado, así que una entrega del relay a las cuentas no suprime la del invitado, y viceversa.
- Es independiente de G3 y de la cooperación del navegador: con el permiso revocado, el destinatario es `null` o no
  coincide.

### 4.3 G3 · Expulsión de salas (órdenes internas idempotentes)

- **Órdenes nuevas del puente HMAC** (no son eventos públicos; van a un endpoint interno propio del servicio, con su
  propio esquema estricto):
  - `revocar-acceso { pedidoId, sub }`: retira el permiso de sala de ese seudónimo sólo en ese pedido. Lo usan C5
    (canje) y C6 (vinculación).
  - `revocar-sesion { sub }`: retira todas las salas de ese seudónimo y desconecta sus sockets. Sólo para revocar la
    sesión ENTERA: hoy, el cierre de sesión invitada. Transferir un pedido en C5 (recuperación) o vincularlo en C6 usa
    `revocar-acceso` sobre ese pedido y NUNCA revoca la sesión ni sus demás pedidos (H5; condición 5 de la
    autorización del 2026-12-15). La purga sólo borra sesiones sin pedidos (sin salas que cortar) y el vencimiento queda
    cubierto por G4 (token y sala de 120 s y comprobación de sesión al conectar).
- **Efecto en el servicio:**
  - Saca los sockets de la sala, borra el permiso y su temporizador, y emite al socket afectado `acceso-revocado
    { pedidoId }` o `sesion-revocada {}`, sin ningún identificador de sesión.
  - Si el socket estaba escribiendo, emite `user-stop-typing` a la sala (§7).
- **Idempotencia:** permiso ausente, socket ya desconectado u orden repetida → 200 sin efecto. Cada orden lleva
  `ordenId` y se deduplica con la caché existente.
- **Llamada del monolito:** siempre después del commit de la revocación. Un reintento con espera. Si falla, se
  registra sin datos personales y quedan G2 y G4.

### 4.6 Marcas de revocación: una capacidad anterior no deshace una orden G3 (H1)

- Cada orden G3 deja una **marca** en el servicio:
  - `revocar-acceso` → `(sub, pedidoId, revocadaEn)`;
  - `revocar-sesion` → `(sub, revocadaEn)`.
  - `revocadaEn` está en segundos, redondeado hacia arriba.
- **Se rechaza** todo token o capacidad con `iat <= revocadaEn` para esa marca:
  - `join-order-room` comprueba la marca después de verificar la firma y **en el mismo tramo síncrono** que
    `setRoomGrant`. Como no hay `await` entre la comprobación y el registro, una orden que llega durante la
    verificación queda vista.
  - Al conectar (`io.use`, después de `validateSession`) y en el handler `connection`, antes de registrar el socket,
    se compara el `iat` del token de actor con la marca de sesión: si es anterior, se desconecta. Así se cierra la
    carrera entre la validación y el registro.
  - En cada entrega del evento del comprador y de «escribiendo…» al invitado.
- **Una nueva capacidad emitida después de la revocación:** sólo la obtiene quien pase G1. Una sesión revocada no la
  obtiene; la sesión nueva de C5 tiene otro `sub`. Una emitida en el mismo segundo que la marca se rechaza y el
  cliente la vuelve a pedir.
- **Duración y memoria:**
  - Cada marca vive 130 s (la vida máxima del token más el margen de reloj) y se barre cada 30 s.
  - Tope de 5.000 marcas. Si se alcanza, el servicio rechaza nuevas conexiones y uniones de invitados (falla cerrado
    para ellos, sin tocar las cuentas) y registra `revocation_store_full`.
- **Órdenes:**
  - Endpoint interno propio con HMAC, cuerpo de 2 KB como máximo y 50 órdenes por segundo (las de más reciben 429 y el
    monolito reintenta).
  - Cada orden lleva `ordenId`, deduplicado en la caché existente con su propio prefijo.

### 4.4 G4 · Respaldo de 120 s

El token y la capacidad vencen a los 120 s y su renovación exige G1. Sólo cubre lo que no pasa por el monolito
(«escribiendo…») cuando G3 no llegó.

**Actualización 2026-12-23 (H-C6-11, diseño C6 §4.5):** la unión a la sala y «escribiendo…» consultan ahora el permiso
vigente en cada acción. Los 120 s sólo acotan cuánto permanece conectado a la sala, sin recibir ni emitir, un socket cuya
orden se perdió. Vale en cualquier réplica: reemplaza lo dicho en §4.5 sobre lo que queda en otra réplica.

### 4.5 Entre réplicas

- G1 y la revalidación al conectar valen en cualquier réplica.
- G2 vale en todas las réplicas, porque el puente publica a la réplica que recibe el evento y el filtro viaja en el
  evento. Con más de una réplica, la entrega en sí ya es parcial hoy para todos los actores (P2-T09).
- G3 llega sólo a la réplica que recibe la orden. Con N réplicas, el monolito no puede dirigir la orden a cada una sin
  fan-out (P2-T09). Lo mismo vale para las marcas de §4.6: en otra réplica, una capacidad anterior podría volver a
  unirse a la sala, pero el evento del comprador ya no la tiene como destinataria (G2). Lo que queda en otra réplica:
  sólo «escribiendo…», hasta 120 s (G4).
- **Verificación:**
  - TESTING tiene 1 réplica: G3 es completa. La prueba entre réplicas va en la integración del CI con dos instancias del
    servicio en el mismo proceso de prueba: G2 filtra en las dos y G3 sólo en la que recibe.
  - Production: contar sus réplicas antes de promover.

## 5. Aislamiento entre cuenta e invitado

- Cliente propio del invitado (`realtime-client-invitado.ts`) y su propia instancia de `RealtimeManager`, sin
  `auth-store`, `withActorFamily` ni `@/lib/auth`. Una pestaña con cuenta y otra como invitado tienen sockets, tokens y
  suscripciones separados.
- **Sin identificadores de sesión en eventos públicos:**
  - El «escribiendo…» del invitado sale como `{ pedidoId, userId: <seudónimo>, userType: "invitado",
    userName: "Invitado" }`.
  - `acceso-revocado` y `sesion-revocada` no llevan `sid` ni `sub`.
  - La proyección de mensajes no cambia: sin `autorTipo`, `autorRef` ni `autorInvitado` (contrato cruzado de F-C3-14).
  - `messages-read`, si algún día se publica, usará `readBy: "comprador"`.
- **Contrato estático:** los módulos invitados no importan `realtime-client.ts`, `auth-store` ni `@/lib/auth`, y las
  rutas de cuenta no importan los de realtime invitado.

## 6. Reconexión, reconciliación, deduplicación y sondeo

- **Conexión:**
  - Sólo con la hoja de chat abierta y la pestaña visible.
  - Con la hoja cerrada, o la pestaña oculta más de 30 s, se cierra el socket. Con el chat cerrado no hay sockets ni
    consultas.
- **Reconexión:** con el backoff del `RealtimeManager`. Al volver a unirse a la sala se hace **una** relectura con la
  GET invitada existente; la reconciliación usa `chatRevision`, como la cuenta.
- **Deduplicación:** el servidor ya deduplica por `chat.message.created:<id>`, y el cliente fusiona por id de mensaje.
  Socket, relectura y mensaje propio nunca duplican.
- **Sondeo:**
  - Con el socket conectado y la sala unida: no hay sondeo de mensajes, y queda una consulta liviana de estado cada
    30 s (estado del pedido y cierre del compositor, con el servidor como autoridad).
  - **Reconciliación con el socket conectado (H4):** la consulta de 30 s devuelve también `chatRevision`. Si es mayor que
    la local, se hace **una** relectura con la GET invitada, fusionando por id. Así un mensaje cuya publicación falló
    aparece en 30 s como máximo, sin desconectar el socket y sin volver al sondeo completo.
  - Sin socket, o con token o sala rechazados: sondeo de 10 s con backoff a 60 s (el de C3-C).
  - Ante un 404 de token o sala, o al recibir `acceso-revocado` o `sesion-revocada`: se abandona la sala, se limpia el
    manager y se hace una consulta; si la ruta HTTP también responde 404, se aplica el cierre de C3-C (chat cerrado,
    «ya no disponible»). Sin reintentos rápidos.

## 7. «Escribiendo…» bidireccional

- **Emisión:** `typing` como mucho cada 2 s mientras se escribe; `stop-typing` a los 3 s sin teclear, al enviar o al
  cerrar la hoja. El limitador del servicio (30 cada 10 s) no cambia.
- **Recepción:** se apaga a los 3 s sin eventos. La hoja invitada usa el componente corregido en F-C3-14, sin recorte
  y sin mover la vista si el usuario está leyendo mensajes anteriores.
- **Limpieza en el servidor:** el servicio recuerda en qué salas escribió cada socket en los últimos 3 s. Al
  desconectar, al salir de la sala o al recibir una orden G3, emite `user-stop-typing` a esas salas. Se aplica a todas
  las familias, porque mejora también a la cuenta sin cambiar su contrato.
- Sólo se entrega «escribiendo…» a sockets con un permiso de sala vigente y sin marca de revocación: G3 corta la
  recepción al instante en esa réplica.
- **Varias pestañas del mismo actor:** comparten `sub`. El servicio emite `user-stop-typing` por un socket que se va
  sólo si ningún otro socket del mismo actor escribió en esa sala en los últimos 3 s. Al revocar la sesión, se limpian
  todas sus pestañas a la vez.

## 8. Prohibición de tracking geográfico

El invitado nunca recibe ubicación del repartidor:

- la política no emite `tracking:*` para `invitado`;
- `canUseScope` los rechaza;
- el relay `location-update` y los eventos `tracking.location.updated` del puente excluyen a los sockets `invitado`
  por familia, además de por scope;
- `/api/invitado/pedidos/[id]/tracking` sigue respondiendo `{"trackable":false}` (D-C2-6).

Lo cubren pruebas del servicio y el contrato estático.

## 9. Compatibilidad entre versiones, promoción y rollback (H3)

El servicio de chat valida el sobre con un esquema estricto: un campo desconocido en `chat.message.created` rechaza el
evento entero (F-C3-14). Por eso C4 **no agrega campos** a ese evento: el invitado recibe un **tipo nuevo**
(`chat.message.created.comprador`). Un servicio anterior rechaza ese tipo (`SCHEMA_UNKNOWN_TYPE`) sin afectar a la
publicación de las cuentas, que es otra solicitud.

| Servicio | Monolito | Resultado |
|---|---|---|
| Nuevo | Anterior | Sin evento del comprador: el invitado sigue con el sondeo. Las cuentas, igual |
| Anterior | Nuevo | El evento del comprador se rechaza (registrado); las cuentas reciben igual. El servicio anterior no conoce la familia `invitado` y rechaza su conexión: el invitado sigue con el sondeo. Las órdenes G3 reciben 404 y quedan G1, G2 y G4 |
| Endpoint de sesión anterior | Servicio nuevo | El `sid` invitado no existe en `sesiones` → `valid:false`, falla cerrado |

- **Promoción en dos pasos**, para no depender del orden de arranque de Railway:
  1. **Commit A** en `testing-codex`:
     - servicio de chat nuevo (familia `invitado`, tipo del comprador, órdenes G3, marcas, exclusiones de H2);
     - endpoint de sesión con `familia`;
     - las rutas de §3 responden 404 y el monolito no publica el tipo nuevo.
     - Se verifica que la cuenta, PyR y C3-C no cambian (logs con `result=published`).
  2. **Commit B:** el monolito habilita las rutas de §3, publica el evento del comprador y envía las órdenes G3.
- **Rollback:** cualquier orden es seguro según la tabla. Lo preferido es revertir primero el monolito (redespliegue del
  despliegue anterior de DeliGO Copy) y después el servicio. Ninguna combinación rechaza eventos de cuentas.
- El contrato cruzado del CI (F-C3-14) se amplía:
  - el evento de cuentas sigue con su sobre exacto;
  - el tipo nuevo se valida contra el esquema del servicio;
  - el servicio anterior (fijado en una prueba) rechaza sólo el tipo nuevo.

## 10. Consumo de recursos y su medición en TESTING

- **Esperado:**
  - un socket por pestaña invitada con la hoja abierta;
  - al conectar, una comprobación de sesión;
  - cada 120 s, token y sala;
  - con el socket activo, unas 3 solicitudes por minuto frente a las 6 del sondeo de 10 s.
- **Medición real en la ventana de certificación:**
  - logs del servicio con conexiones activas, `role=invitado`, rechazos, órdenes G3 y `result=published`;
  - métricas de Railway de CPU y memoria del chat en vivo y de DeliGO Copy, antes, durante y después;
  - solicitudes HTTP por minuto a las rutas invitadas (token, sala, estado, chat), sacadas de los logs HTTP.
  - Se informa lo medido, con sus límites (muestras de 60 s, contenedor completo).

## 11. Archivos previstos

- **Nuevos:**
  - `src/app/api/invitado/realtime/token/route.ts`;
  - `src/app/api/invitado/realtime/sala/route.ts`;
  - `src/lib/realtime-invitado.ts`: seudónimo, emisión, destinatario vigente, evento del comprador y órdenes G3 (con reintento);
  - `src/lib/realtime-client-invitado.ts`;
  - en el servicio de chat, `internal-revoke-handler.js` y `internal-revoke-schema.js`.
- **Cambian:**
  - `realtime-auth.ts`, `realtime-policy.ts` y `realtime-publish.ts`;
  - `adjuntos-chat/avisos.ts`, que agrega el campo en los pedidos invitados;
  - `api/internal/realtime/session/route.ts` y `sesion-invitado.ts`;
  - la ruta de cierre de sesión invitada, para la orden `revocar-sesion` después del commit;
  - en el servicio de chat, `index.js`, `internal-publish-schema.js`, `internal-publish-handler.js` e
    `internal-session-check-client.js`;
  - `chat-invitado.tsx`, `chat-invitado-cliente.ts`, `proxy.ts` y el workflow del CI.
- **Sin cambios:** las rutas de cuenta y de PyR, la proyección, el esquema y M82.

## 12. Pruebas

### 12.1 Locales y en el CI

- Seudónimo: estable por sesión, distinto entre sesiones, sin el id.
- Política: `invitado` sólo con `chat:read` y `chat:typing`, nunca tracking.
- Fusión y deduplicación, reconciliación por `chatRevision` y conmutación del sondeo entre 10 s y 30 s.
- Contrato estático de aislamiento y de ausencia de identificadores (§5, §8).
- Contrato cruzado: el evento de cuentas sin cambios y el tipo `chat.message.created.comprador` contra el esquema del servicio.

### 12.2 Servicio de chat (`mini-services/chat-service/test`)

- Familia `invitado` aceptada; scopes y tracking rechazados por scope y por familia.
- G2:
  - un socket invitado conectado cuyo `sub` no coincide con el destinatario no recibe el evento del comprador;
  - con destinatario `null`, no recibe ningún invitado; el `chat.message.created` de cuentas nunca llega a un invitado;
  - la cuenta recibe igual.
- G3 sin cooperación del navegador:
  - un socket de prueba que ignora todo deja de recibir mensajes y «escribiendo…» en cuanto llega la orden;
  - `revocar-sesion` lo desconecta;
  - una orden repetida, o sobre un permiso ausente, no tiene efecto.
- G4: con un TTL corto inyectado, el permiso vence sin ninguna orden.
- Reconexión: con la comprobación de sesión en `false` se rechaza; con la sesión vigente pero sin permiso de sala, la
  unión se rechaza.
- «Escribiendo…»: `user-stop-typing` emitido al desconectar, al salir y al revocar; el payload del invitado no lleva
  identidad.
- Dos instancias del servicio: G2 filtra en las dos y G3 sólo en la que recibe la orden (§4.5).
- Compatibilidad: el servicio nuevo sin eventos del comprador (monolito anterior); la comprobación de sesión sin `familia`.

### 12.3 Integración sobre PostgreSQL, sólo en el CI

- Token y sala con 404 uniforme:
  - sin cookie, otro invitado, sólo cookie de cuenta;
  - permiso revocado, sesión revocada;
  - pedido de cuenta, mesa, fuera de la ventana.
- Endpoint interno con sesión invitada vigente, revocada e inexistente.
- El destinatario se lee después del commit con el predicado completo y excluye un permiso o una sesión revocados.
- El cierre de sesión emite `revocar-sesion` sólo después del commit; un fallo del puente no cambia la respuesta.

### 12.4 Certificación manual en TESTING (MC4-1 a MC4-7)

1. Dueño → invitado en vivo, sin esperar al sondeo.
2. «Escribiendo…» en los dos sentidos, que se apaga al dejar de escribir y al cerrar la pestaña del otro lado.
3. Terminal y personal PyR → invitado en vivo (texto y adjunto), una vez cada uno.
4. Corte de red en el invitado: sondeo de respaldo y, al volver, una relectura sin duplicados.
5. **Revocación sin cooperación:** con el chat abierto en la pestaña 1, cerrar la sesión invitada desde la pestaña 2 del
   mismo navegador (la pestaña 1 no se entera). En la pestaña 1, un mensaje nuevo del dueño no llega. En los logs, la
   orden G3 y el socket fuera de la sala; HTTP 404 en las rutas.
6. Cuenta e invitado en dos pestañas: sin mezclar mensajes ni «escribiendo…».
7. Ningún dato de ubicación del repartidor en un pedido invitado a domicilio «En camino».

**Evidencia:** logs del servicio, mediciones de §10, ningún 5xx y la consulta de sólo lectura de C3-C.

### 12.5 Pruebas agregadas por H1–H5

- **H1:**
  - un socket que ignora la revocación reintenta `join-order-room` con la capacidad anterior y no entra;
  - una orden que llega mientras se verifica una capacidad gana;
  - una revocación de sesión entre `validateSession` y el registro desconecta;
  - con el tope de marcas alcanzado, falla cerrado sólo para invitados.
- **H2:**
  - el invitado no recibe el relay `message-sent` ni `messages-read`;
  - con el relay heredado entregando primero a las cuentas, el invitado igual recibe el evento del comprador una vez.
- **H3:**
  - un servicio anterior rechaza sólo el tipo nuevo y las cuentas reciben;
  - si falla la consulta del destinatario, no hay evento del comprador y la cuenta sí lo recibe.
- **H4:** con la publicación fallida y el socket conectado, la consulta de 30 s ve otra `chatRevision` y una relectura
  trae el mensaje sin duplicar.
- **H5:**
  - nunca hay dos destinatarios;
  - un reintento recalcula el destinatario y no entrega a uno revocado;
  - `revocar-acceso` conserva los otros pedidos de la sesión.
- **Vencimiento y varias pestañas:**
  - el permiso vence en dos pestañas del mismo invitado;
  - «escribiendo…» se limpia sólo cuando ninguna pestaña escribe;
  - `revocar-sesion` limpia las dos.

## 13. Riesgos

- Contrato entre servicios: promoción en dos pasos (§9) y contrato cruzado en el CI.
- Varias réplicas en Production: G3 parcial (§4.5). Se verifica antes de promover.
- Destinatario leído antes del commit de una revocación concurrente: el evento puede llegar en esa
  ventana de milisegundos (lo que admite G2).
- Fuga de identidad: seudónimo y pruebas explícitas.

## 14. Ajustes de la revisión independiente de `1219a387` (H1–H5)

| # | Pedido | Solución en este diseño |
|---|---|---|
| H1 | Que una capacidad anterior no deshaga una orden G3; carreras entre la validación y el registro | Marcas de revocación por `(sub, pedido)` y por `sub`, con `aut <= revocadaEn + 2 s` rechazado al unirse, al conectar y al entregar (`aut` = instante previo a la consulta del permiso, no el `iat`; §15); comprobación y registro sin `await` entre ambos; marcas acotadas (§4.6) |
| H2 | El invitado excluido como destinatario del relay heredado, `mark-read` y `messages-read`; deduplicación sin suprimir su entrega | Exclusión por familia en `new-message` heredado, `messages-read` y el `chat.message.created` de cuentas; tipo propio con clave de deduplicación separada (§3, §4.2) |
| H3 | Matriz corregida (el servicio anterior rechaza campos nuevos); promoción y rollback seguros; fallo de la consulta de destinatarios cerrado sólo para el invitado | Tipo nuevo en lugar de un campo en el evento existente; dos pasos; rollback seguro en cualquier orden; publicación de cuentas independiente (§9, §4.2) |
| H4 | La consulta de 30 s reconcilia por `chatRevision` con el socket conectado | Relectura única si la revisión cambió; prueba de publicación fallida sin desconexión (§6, §12.5) |
| H5 | Un solo permiso activo por pedido; C5 revoca sólo el pedido transferido; `revocar-sesion` sólo para la sesión entera | Índice único parcial existente; destinatario único; `revocar-acceso` para C5 y C6, `revocar-sesion` para cierre, purga y vencimiento (§4.2, §4.3) |
| Adicionales | Predicado completo en G2; reintentos sin destinatarios revocados; memoria, límites y deduplicación de G3; vencimiento y «escribiendo…» con varias pestañas | §4.2, §4.6, §7 y §12.5 |

## 15. Implementación (2026-12-15, rama funcional, sin promover)

Autorizada por el operador el 2026-12-15 sobre la revisión 2 (`4649a38d`, F19_C4_DESIGN_APPROVED), con seis
condiciones de aceptación. Sin migraciones; compras invitadas y cobertura OFF.

### 15.1 Commits (promoción en dos pasos, §9)

| Paso | Commit | Contenido |
|---|---|---|
| A | `8058c227` (CI 49470802484 verde) | Servicio de chat: familia `invitado` (sólo `chat:read`/`chat:typing`, `aut` obligatorio), evento `chat.message.created.comprador` sólo a su `destinatario`, órdenes G3 en `/internal/realtime/revocar` con marcas acotadas, exclusión del invitado del relay heredado, `messages-read`, el evento de cuentas y el tracking, «escribiendo…» con limpieza entre pestañas. Endpoint interno de sesión con `familia: "invitado"`. El monolito todavía no emite tokens ni el evento nuevo. |
| B | `c6ee38cc` (CI 49481703384 verde, 189/189 pasos) | Monolito y navegador: rutas `/api/invitado/realtime/token` y `/sala`, publicación única, orden `revocar-sesion` al cerrar la sesión, gestor propio del invitado y hoja en vivo. |

### 15.2 Condiciones de aceptación

1. **Productores.** Todos pasan por `publicarMensajeChat` (`avisos.ts`): texto y adjunto de la cuenta y del dueño
   (la ruta de texto ya no llama a `publishRealtimeEvent`), invitado, Terminal y personal PyR. Cada mensaje publica
   una vez el evento de cuentas y, sólo con un permiso invitado vigente, una vez el del comprador. Prueba estática de
   que ninguna ruta de mensajes publica por fuera e integración con las rutas reales.
2. **Carrera autorización–firma.** Las marcas comparan `aut` (milisegundos del monolito tomados ANTES de consultar la
   sesión o el permiso), no el `iat`: una autorización obtenida antes de revocar no recupera acceso aunque se firme
   después. Margen de reloj de 2 s (`aut <= revocadaEn + 2000` se rechaza); `revocadaEn` se toma después del commit.
   Las marcas duran 135 s (más que el token de 120 s). Pruebas: capacidad anterior y capacidad «autorizada antes,
   firmada después», margen, vencimiento de marcas y revocación durante la validación de la conexión.
3. **Tope de marcas.** Al superar 5.000 el almacén queda degradado: expulsa a todos los sockets invitados conectados,
   bloquea su emisión y su recepción (evento del comprador y «escribiendo…») y rechaza conexiones invitadas nuevas; las
   cuentas no se ven afectadas. Sale del modo degradado al bajar del 80 %.
4. **chatRevision.** Un mensaje recibido en vivo se incorpora por id sin tocar la revisión; la cobertura es siempre la
   de la última lectura completa. La relectura (al reconectar, tras un mensaje del otro lado y cada 30 s si la revisión
   cambió) aplica la instantánea del servidor, que reemplaza la versión local de cada mensaje (enmascarado o
   modificado) y conserva los recibidos después de la lectura.
5. **§4.3 corregido:** C5 y C6 usan `revocar-acceso` sobre el pedido transferido; `revocar-sesion` sólo revoca la
   sesión entera.
6. **Pruebas** (§15.3): separación de publicaciones, compatibilidad con el esquema anterior (fijado como `fixture`),
   publicación fallida sin desconexión, carreras G3 y dos réplicas.

### 15.3 Pruebas

| Prueba | Dónde | Resultado local |
|---|---|---|
| `mini-services/chat-service/test/invitado-realtime.test.js` (familia, G2/H2, H3 con el esquema anterior, G3/H1 sin cooperación, margen y vencimiento de marcas, revocación durante la conexión, almacén degradado, «escribiendo…» con varias pestañas y vencimiento, tracking, dos réplicas) | CI (paso del chat en vivo) | 20/20; suite del servicio 124/124 |
| `src/lib/realtime-invitado.test.ts` (seudónimo, tokens con `aut`, destinatario recalculado por intento, fallo de la consulta y de la publicación, órdenes G3, productores) | CI | 12/12 |
| `src/lib/realtime-invitado-cliente.test.ts` (aislamiento de la cuenta, 404 como sesión inválida, scopes sin tracking, fusión por id sin adelantar la revisión, instantánea del servidor) | CI | 8/8 |
| `src/app/api/internal/realtime/session/route.test.ts` (familia invitado) | CI | 18/18 |
| `src/lib/t7-f19-c4-realtime-invitado.integration.test.ts` (token y sala con 404 uniforme y 403, G2 con predicado completo, sesión interna, orden al cerrar la sesión posterior al `aut`, separación de publicaciones) | CI; también en un PostgreSQL 18.7 local desechable | 5/5 |
| Contratos A0, C3-C y C3-D actualizados a la publicación única (más estrictos: la ruta de la cuenta no publica por su cuenta) | CI | 10/10, 16/16, 11/11 |

Fallas locales ajenas a C4 (no están en el CI): `client-account-deletion.test.ts` (F-C3-12),
`pyr-chat-notification.test.ts` y `route.stock-mode.test.ts` (sustitutos incompletos de módulos).

### 15.4 Diferencias con el diseño

- La comparación de las marcas usa `aut`, no `iat` (condición 2).
- La consulta del destinatario se hace por pedido (`sesionDestinatariaPedidoInvitado`) con el mismo predicado que
  `resolverAccesoPedidoInvitado`; un pedido sin permiso invitado vigente no publica el evento del comprador.
- La hoja relee una vez al (re)conectar y, agrupado, 1,5 s después de un mensaje del negocio o del repartidor (marca
  como leído y reconcilia), además de la consulta de 30 s.
- `/api/invitado/realtime/*` no necesita cambios en `proxy.ts`: `/api/invitado/*` ya está fuera de las familias de
  cuenta y cada ruta comprueba el origen.

### 15.5 Correcciones de la revisión independiente de `79a982d6`

| Hallazgo | Commit | Corrección | Prueba |
|---|---|---|---|
| H-C4-01 | `5f551352` (paso A) | Una orden descartada por saturación no deja marca: el almacén queda degradado al menos hasta que vencen todas las credenciales que revocaba (`degradadoHasta` = descarte + 135 s, extendido por cada descarte), además de bajar del 80 %. | Marcas de distintas edades con vaciado anticipado; un segundo descarte extiende el plazo; sin bajar del 80 % no sale. |
| H-C4-02 | `5f551352` (paso A) | `stop-typing` pasa por `clearTyping` (modo voluntario): no apaga el aviso si otra pestaña del mismo actor escribió en los últimos 3 s. | Dos pestañas invitadas: detener en una no emite; detener en la otra sí; una cuenta con una sola pestaña sigue emitiendo. |
| H-C4-03 | `0382b297` (paso B; CI 49500865983 verde) | El sondeo de 30 s exige la sala unida con `chat:read` y la capacidad sin vencer (`RealtimeManager.hasActiveRoom`, sólo lectura), no el socket; se reevalúa con cada cambio del gestor y cada segundo, y una revocación la deja inactiva. Cualquier pérdida vuelve a 10 s. | Con el gestor real: reconexión, rechazo de la unión y de la capacidad, renovación fallida, revocación de acceso y de sesión, revocación de otro pedido. |

Locales: servicio de chat 127/127; cliente invitado 13/13 con `realtime-manager`, C3-C y `realtime-invitado` (70/70); tsc y eslint 0.
Fallas locales ajenas a C4: `pyr-chat-notification.test.ts` (3 fallas) y `route.stock-mode.test.ts` (`hashSessionToken` ausente en su sustituto) dan exactamente el mismo resultado en `23a09780` (anterior a C4) y en HEAD: preexistentes.

### 15.6 Pendiente

Sólo para Production: contar las réplicas del chat en vivo antes de promover, y los obligatorios generales de F19
(F-C3-12, F-C3-17, versión de PostgreSQL de Production por F-C3-13). La certificación en TESTING está en §16.

## 16. Certificación en TESTING (2026-12-16): CERTIFIED_IN_TESTING_OFF

### 16.1 Promociones y CI

| Paso | `testing-codex` | CI | Railway |
|---|---|---|---|
| A (servicio de chat) | `23a09780` → `8058c227` (15/12 17:43Z) | 49605981551 rojo por la prueba inestable del token (F-C4-02, corregida en `7678dc58`) | DeliGO Copy `d4398493`, chat `38a95215`: SUCCESS |
| B (monolito y navegador) | `8058c227` → `de864664` (15/12 18:10Z) | 49611668527 verde | `42a567f9`, `cfd19ee7`: SUCCESS |
| Corrección MC4-4 | `de864664` → `6e28257c` (15/12 18:40Z) | 49617688610 trabado 6 h y cancelado (F-C4-03); reintento único en la rama, `8cbb4df8` (mismo código de aplicación + límite de tiempo del paso): 49728812099 verde 189/189 | `d498398d`, `a943c34b`, `59927cd7`: SUCCESS |

En todos: 82 migraciones, ninguna pendiente; compras invitadas OFF y cobertura OFF; ninguna respuesta 5xx en DeliGO
Copy desde el 15/12 18:42Z (consultado el 16/12 18:08Z). `8cbb4df8` (workflow y documentación) no se desplegó.

### 16.2 Resultado de la certificación manual

| # | Resultado | Evidencia principal |
|---|---|---|
| MC4-1 | Aprobada | Mensajes al instante en los dos sentidos (15/12, 18:20–18:27Z) |
| MC4-2 | Aprobada | «Escribiendo…» en los dos sentidos, se apaga por inactividad y al cerrar el chat |
| MC4-3 | Aprobada | Terminal y personal PyR: texto y adjuntos al invitado |
| MC4-4 | Aprobada tras la corrección `6e28257c` | Pedido 3g6wxq: modo avión sin cerrar el chat; reconexión sola a las 17:28:51Z del 16/12 (token y sala 200, `socket_connected role=invitado`), publicación posterior al instante y sondeo de 30 s restablecido |
| MC4-5 | Aprobada | Sesión nueva de un solo pedido (44xiaz): DELETE 204 a las 17:45:43Z, `internal_revoke result=applied accion=revocar-sesion sockets=0` (el socket ya se había cerrado porque la ventana del chat había quedado tapada: la sala sólo vive con la hoja abierta y visible), 404 posteriores, aislamiento SQL |
| MC4-5b | Aprobada | Sesión nueva de un solo pedido (9esfo9), ventanas lado a lado: `internal_revoke ... sockets=1` a las 18:02:41Z, expulsión del socket activo; «MC45B» (18:03:01Z) publicado sólo para cuentas |
| MC4-6 | Aprobada | Cuenta registrada e invitado en el mismo equipo, sin cruces |
| MC4-7 | Aprobada | Chat operativo con el pedido en camino; ningún dato de ubicación al invitado |

Evidencia SQL final (operador): 82 migraciones, OFF/OFF, la sesión jfozjxf3 y sus seis pedidos intactos; sólo se
revocaron las dos sesiones creadas para MC4-5 y MC4-5b.

### 16.3 Chat en vivo (logs, 15/12 18:10Z – 16/12 18:08Z)

- 22 mensajes a pedidos invitados con el sujeto vigente: cada uno publicó `chat.message.created` y
  `chat.message.created.comprador` con el mismo `eventId`, ambos `result=published`.
- 4 mensajes publicados sólo para cuentas. Entre ellos «MC45» (17:45:52Z) y «MC45B» (18:03:01Z), los dos posteriores a
  su revocación: G2 no encontró destinatario invitado y no hubo evento del comprador.
- Cero rechazos de esquema, cero `result=rejected` y ningún error del servicio. Los únicos `npm error … SIGTERM` son
  de los contenedores reemplazados en los despliegues del 15/12.

### 16.4 Frecuencia de sondeo (MC4-4, pedido 3g6wxq)

- Con la sala unida: `GET …/chat` a las 17:28:58, 17:29:28, 17:29:59 y 17:30:29 (cada 30 s). Renovación de la sala a
  los ~106 s (antes de los 120 s de la capacidad).
- Con el chat cerrado o la pestaña oculta (17:31:09–17:39:54): ninguna solicitud del invitado.
- Aparte del chat, el detalle del pedido se consulta cada ~15 s mientras está abierto: es el refresco del detalle de
  C2, no del chat de C4.
- Todas las rutas invitadas en la ventana 17:20–18:10Z: unas 275 solicitudes (~5,5/min con varias pestañas y
  pruebas), sin 5xx. Token: 15 × 200 y 2 × 404 (después de revocar). Sala: 22 × 200.

### 16.5 Consumo de recursos (ventana 16/12 17:20–18:10Z, pasos de 5 min)

| Servicio | CPU (vCPU) | Memoria | Referencia antes de las pruebas |
|---|---|---|---|
| Chat en vivo | 0,0003–0,0012, media ~0,0005 | 61 → 122 MB, estable desde 17:35 | 0,0002 vCPU; 27–41 MB |
| DeliGO Copy | 0,0034–0,0124, media ~0,006 | 132 → 295 MB | 0,0027 vCPU; 131–353 MB |

Observación (no bloqueante, para revisar antes de Production): la memoria del chat en vivo sube con la actividad y
no volvió a bajar en la ventana (28 MB tras el despliegue del 15/12, ~50 MB después de 22 h sin uso, 122 MB al
terminar). Con este volumen de pruebas no se puede distinguir un montículo que el recolector todavía no liberó de una
retención. Conviene mirarla otra vez tras unas horas sin uso.

### 16.6 Pedidos QA

44xiaz (MC4-5) y 9esfo9 (MC4-5b) quedaron sin acceso invitado. Si siguen abiertos, los cancela el negocio por el
flujo normal.
