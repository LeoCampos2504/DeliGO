# T7-F19-C4 — Mensajes en vivo y «escribiendo…» para el comprador invitado (DISEÑO, sin implementar)

Fecha: 2026-12-15. Estado: `F19_C4_DESIGN_PENDING_REVIEW`. Base: C3-D certificada en TESTING OFF (`23a09780`).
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
  - Se ignoran para el invitado: `message-sent`, `mark-read`, `location-update`, `join-room` (heredado) y cualquier
    scope de tracking.

## 4. Revocación desde el servidor

### 4.1 Revalidación al conectar y al reconectar

- El servicio pide `{ sid, familia: "invitado" }` al endpoint interno.
- El endpoint responde `valid` sólo si la sesión invitada existe, no está revocada y no venció.
- Toda reconexión pasa otra vez por esa comprobación, y toda unión a una sala por la ruta de §3: una sesión o un permiso
  revocados no vuelven a entrar.

### 4.2 G2 · Filtrado de eventos según el permiso vigente

- **Al publicar:** el monolito agrega al sobre interno de cada evento `chat.message.created` de un pedido invitado el
  campo `compradorAutorizado`.
  - Contiene los seudónimos (`sub`) de las sesiones con permiso activo, leídos **después del commit** del mensaje.
    Es una lista porque C5 puede dejar más de una sesión con acceso durante la transferencia. Si no hay ninguna, va
    vacía.
- **En el servicio:**
  - Entrega a un socket `invitado` sólo si su `sub` figura en la lista. Si el campo falta (monolito anterior) o está
    vacío, no entrega a ningún invitado: falla cerrado.
  - Los destinatarios de cuenta no cambian.
  - El campo nunca sale del servicio: se valida en el esquema del sobre y no se copia al payload de siete claves.
- Es independiente de G3 y de la cooperación del navegador: aunque falle la expulsión, los mensajes de un pedido
  revocado ya no llegan.

### 4.3 G3 · Expulsión de salas (órdenes internas idempotentes)

- **Órdenes nuevas del puente HMAC** (no son eventos públicos; van a un endpoint interno propio del servicio, con su
  propio esquema estricto):
  - `revocar-acceso { pedidoId, sub }`: retira el permiso de sala de ese seudónimo sólo en ese pedido. Lo usan C5
    (canje) y C6 (vinculación).
  - `revocar-sesion { sub }`: retira todas las salas de ese seudónimo y desconecta sus sockets. Lo usan el cierre de
    sesión, la purga o el vencimiento y el desplazamiento de C5.
- **Efecto en el servicio:**
  - Saca los sockets de la sala, borra el permiso y su temporizador, y emite al socket afectado `acceso-revocado
    { pedidoId }` o `sesion-revocada {}`, sin ningún identificador de sesión.
  - Si el socket estaba escribiendo, emite `user-stop-typing` a la sala (§7).
- **Idempotencia:** permiso ausente, socket ya desconectado u orden repetida → 200 sin efecto. Cada orden lleva
  `ordenId` y se deduplica con la caché existente.
- **Llamada del monolito:** siempre después del commit de la revocación. Un reintento con espera. Si falla, se
  registra sin datos personales y quedan G2 y G4.

### 4.4 G4 · Respaldo de 120 s

El token y la capacidad vencen a los 120 s y su renovación exige G1. Sólo cubre lo que no pasa por el monolito
(«escribiendo…») cuando G3 no llegó.

### 4.5 Entre réplicas

- G1 y la revalidación al conectar valen en cualquier réplica.
- G2 vale en todas las réplicas, porque el puente publica a la réplica que recibe el evento y el filtro viaja en el
  evento. Con más de una réplica, la entrega en sí ya es parcial hoy para todos los actores (P2-T09).
- G3 llega sólo a la réplica que recibe la orden. Con N réplicas, el monolito no puede dirigir la orden a cada una sin
  fan-out (P2-T09). Lo que queda en otra réplica: sólo «escribiendo…», hasta 120 s (G4).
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
- Sólo se entrega «escribiendo…» a sockets con un permiso de sala vigente: G3 corta la recepción al instante en esa
  réplica.

## 8. Prohibición de tracking geográfico

El invitado nunca recibe ubicación del repartidor:

- la política no emite `tracking:*` para `invitado`;
- `canUseScope` los rechaza;
- el relay `location-update` y los eventos `tracking.location.updated` del puente excluyen a los sockets `invitado`
  por familia, además de por scope;
- `/api/invitado/pedidos/[id]/tracking` sigue respondiendo `{"trackable":false}` (D-C2-6).

Lo cubren pruebas del servicio y el contrato estático.

## 9. Compatibilidad entre versiones (dos servicios)

Railway despliega los dos servicios desde el mismo push y en cualquier orden. Si el monolito nuevo publicara campos que
el servicio anterior no conoce, se repetiría F-C3-14. Para evitarlo, la promoción se hace en dos pasos:

1. **Paso 1 (`testing-codex` en el commit A):**
   - Servicio de chat nuevo: acepta `invitado`, el campo opcional `compradorAutorizado` y las órdenes G3, y filtra
     fallando cerrado.
   - Endpoint interno de sesión: acepta `familia`.
   - El monolito todavía no publica el campo nuevo ni emite tokens invitados (las rutas de §3 responden 404).
   - Se comprueba que la cuenta, PyR y C3-C no cambian.
2. **Paso 2 (`testing-codex` en el commit B):** el monolito publica `compradorAutorizado`, habilita las rutas de §3 y
   envía las órdenes G3.

**Combinaciones toleradas:**

| Servicio | Monolito | Resultado |
|---|---|---|
| Nuevo | Anterior | Sin campo, ningún invitado recibe nada |
| Anterior | Nuevo | No ocurre si se respeta el orden de los pasos. Si ocurriera, las rutas invitadas emitirían tokens que el servicio anterior rechaza al conectar (familia desconocida), sin afectar a la cuenta |
| Endpoint anterior | Servicio nuevo | El `sid` invitado no existe en `sesiones` → `valid:false`, falla cerrado |

El contrato cruzado del CI (F-C3-14) se amplía al sobre nuevo.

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
  - `src/lib/realtime-invitado.ts`: seudónimo, emisión, lista `compradorAutorizado` y órdenes G3 (con reintento);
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
- Contrato cruzado del sobre con `compradorAutorizado`.

### 12.2 Servicio de chat (`mini-services/chat-service/test`)

- Familia `invitado` aceptada; scopes y tracking rechazados por scope y por familia.
- G2:
  - un socket invitado conectado cuyo `sub` no figura no recibe el evento;
  - sin el campo, no recibe ningún invitado;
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
- Compatibilidad: el servicio nuevo con eventos sin el campo; la comprobación de sesión sin `familia`.

### 12.3 Integración sobre PostgreSQL, sólo en el CI

- Token y sala con 404 uniforme:
  - sin cookie, otro invitado, sólo cookie de cuenta;
  - permiso revocado, sesión revocada;
  - pedido de cuenta, mesa, fuera de la ventana.
- Endpoint interno con sesión invitada vigente, revocada e inexistente.
- La lista `compradorAutorizado` se lee después del commit y excluye un permiso revocado.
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

## 13. Riesgos

- Contrato entre servicios: promoción en dos pasos (§9) y contrato cruzado en el CI.
- Varias réplicas en Production: G3 parcial (§4.5). Se verifica antes de promover.
- Lista `compradorAutorizado` leída antes del commit de una revocación concurrente: el evento puede llegar en esa
  ventana de milisegundos (lo que admite G2).
- Fuga de identidad: seudónimo y pruebas explícitas.
