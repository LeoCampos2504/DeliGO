# T7-F19-C · Diseño técnico de acceso y experiencia del invitado

Estado: `F19_C_DESIGN_CONSOLIDATED` (2026-12-09). **C1** `F19_C1_CERTIFIED_IN_TESTING_OFF` (`6496a2eb`, [certificación](T7_F19_C1_CERTIFICACION_TESTING.md)). **C2** `F19_C2_DESIGN_PUBLISHED — READY_FOR_IMPLEMENTATION_REVIEW` ([diseño técnico C2](T7_F19_C2_DISENO_TECNICO.md), decisiones D-C2-1…7 aprobadas). **D-C2-6 modifica este diseño:** el invitado no recibe el seguimiento geográfico del repartidor. Prevalece sobre §4.1, §4.2, §7 y §8 donde digan lo contrario.

- Diseño documental. No hay código, migraciones, despliegues ni cambios de interruptores o secretos.
- Rama `codex/t7-f19-c-acceso-invitado`. La versión anterior (`F19_C_DESIGN_READY_FOR_REVIEW`) se reemplaza por esta consolidación, que incorpora P1–P6 y la revisión técnica de ChatGPT.

**Autoridades.**
- Decisiones D1–D8 y §3–§8 de [T7_F19_DISENO_PEDIDOS_INVITADO.md](T7_F19_DISENO_PEDIDOS_INVITADO.md).
- Certificaciones F19-A y F19-B en [T7_F19_B_CERTIFICACION_TESTING.md](T7_F19_B_CERTIFICACION_TESTING.md) y en `TEST_AUTHORITY.md`.

**C3 (2026-12-11):** detalle en [T7_F19_C3_DISENO_TECNICO.md](T7_F19_C3_DISENO_TECNICO.md). Por P1 y DP-2, la migración 80 de §6 se divide en M80 (adjuntos privados y retención genérica `retenciones_pedido`, que reemplaza las columnas `retencion*` de `pedidos_invitado` de §5.3) y M81 (autoría invitada); las de C5–C7 pasan a 82–84. DP-3 hace obligatorio el vencimiento de la retención. **Renumeración (2026-12-14, F19-C3-A1):** M81 pasa a ser el endurecimiento aditivo del outbox de borrado privado de A1 (F-C3-05); la autoría invitada pasa a **M82** y las de C5–C7 a **83–85**. La tabla siguiente conserva la numeración original de este documento.

Este documento no repite esas autoridades. Modifica sólo el orden del canje de §3.2, por la razón explicada en §2.5.

## 0. Decisiones del operador aprobadas el 2026-12-09

| ID | Decisión | Dónde se aplica |
|---|---|---|
| P1 | Migraciones aditivas agrupadas según las dependencias reales de cada subfase. No se incorporan estructuras antes de tiempo ni es obligatorio crear una migración por subfase. | §6 |
| P2 | Secreto dedicado e independiente para las claves privadas de recuperación, con rotación. El operador provisiona los valores. | §2.1 |
| P3 | Los invitados envían y reciben imágenes y PDF con controles de seguridad. Resolver F-T7-07 es requisito previo. | §3 |
| P4 | Vinculación voluntaria con autenticación de cuenta de 10 minutos o menos y permiso invitado vigente. | §5.1 |
| P5 | Sanitización de alias, destino, mensajes y adjuntos a los 90 días del cierre. Se preservan reclamos, evidencias necesarias y registros contables. D6 se mantiene. | §5.3 |
| P6 | Revocación realtime inmediata, con un vencimiento máximo de respaldo de 120 s y revalidación de permisos. | §4 |

## 1. Baseline reutilizado (`5fb18208`)

El análisis de la versión anterior sigue vigente y no se repite.

| Pieza existente | Se reutiliza para |
|---|---|
| [sesion-invitado.ts](../src/lib/sesion-invitado.ts): `credencial`, `pedidoVigente`, `sesionVigente`, `resolverAccesoPedidoInvitado`, `crearSesionInvitado`, la renovación en dos pasos y la purga de sesiones vacías | Base del resolver común y del canje |
| Índice parcial de la migración 76 (un permiso invitado activo por pedido) | Atomicidad de la transferencia |
| Patrón `PresupuestoSesionInvitado` (fila única con `FOR UPDATE`) | Presupuesto de canje |
| [private-evidence-storage.ts](../src/lib/private-evidence-storage.ts): Cloudinary `raw` y `authenticated`, URL firmada de 60 s generada sólo en el servidor | Autoridad privada de adjuntos (§3) |
| [review-moderation-evidence-file.ts](../src/lib/review-moderation-evidence-file.ts) y [subida-imagen.ts](../src/lib/subida-imagen.ts): firmas JPEG, PNG, WebP y PDF, y sha256 | Validación de contenido real |
| `sharp` (dependencia existente) | Recodificación de imágenes sin metadatos |
| `ChatAttachmentDeletionJob` (`provider`, `resourceType`, `identifier` y reintentos) | Borrado diferido y reintentable de objetos privados |
| [chat-adjunto-stream.ts](../src/lib/chat-adjunto-stream.ts) | Cabeceras seguras de entrega. Se generaliza a bytes de almacenamiento privado |
| Puente interno HMAC monolito → chat-service ([realtime-publish.ts](../src/lib/realtime-publish.ts)) | Revocación y filtrado por destinatario (§4) |
| `sesionOperativaReciente` ([caja-pin-service.ts](../src/lib/caja-pin-service.ts)): `Sesion.createdAt` dentro de 10 min | Autenticación reciente (§5.1) |
| `AuditLog` | Auditoría de la suspensión por reclamo |

**Contradicción técnica confirmada:** `sanitizeDeletedClientChatMessageForRead` enmascara todo mensaje con
`remitente=cliente` y `clienteId=null`. Sin la marca `autorInvitado` ocultaría los mensajes invitados. No es
comercial. La marca entra en C3 (§6).

## 2. Recuperación con clave privada

### 2.1 Clave y secreto (P2)

- **Clave:** 130 bits de `crypto.randomBytes`. Formato `DG1-` más 26 caracteres Crockford base32 en grupos de 4 y un carácter de control para detectar errores de tipeo en el cliente.
- **Derivado:** `digest = HMAC-SHA256(K_v, "deligo:f19:recuperacion:v1" ‖ clave normalizada)` con índice único, más `versionSecreto`.
- **Secreto:** variables `INVITADO_RECUPERACION_HMAC_KEY` y `INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR`, de 32 o más caracteres, iguales en todas las réplicas. El operador provisiona los valores y nunca se leen ni se imprimen.
- **Rotación:**
  - La emisión siempre usa la versión vigente.
  - El canje calcula el digest con la vigente y, si existe, con la anterior, siempre con las dos operaciones para mantener el tiempo uniforme.
  - Al retirar `_ANTERIOR`, las claves activas emitidas con ella dejan de canjearse. El titular conserva el acceso original y puede regenerar la clave.
- **Configuración ausente o menor de 32 caracteres:** emisión y canje responden 503 cerrado. Nunca se emite una clave sin derivado.
- **Exclusiones:**
  - La clave viaja sólo en el cuerpo POST, con `private, no-store`.
  - Nunca va en la URL, la query, cabeceras propias, logs, analítica, `localStorage`, `sessionStorage` ni IndexedDB.
  - Los handlers no registran cuerpos.
  - El campo usa `autocomplete=off`, `spellcheck=false` y `autocapitalize=characters`.
  - La clave sólo vive en la memoria de la pestaña y se borra tras confirmar o cerrar.

### 2.2 Emisión y regeneración

`POST /api/invitado/pedidos/[id]/clave`:

1. Exige `Origin` estricto, sesión con permiso vigente (resolver común) y pedido en ventana y sin vincular.
2. En una transacción, con el orden de bloqueo global de §2.6:
   1. Bloquea `PedidoInvitado` y la clave activa.
   2. Revoca la anterior (`motivo = regenerada`). Sus reservas quedan sin efecto, porque la confirmación exige una clave activa.
   3. Inserta la nueva.
3. Límite durable de 10 emisiones por pedido cada 24 h, contado sobre las filas.
4. Si se pierde la respuesta, el usuario regenera. La clave perdida nunca se mostró y queda revocada.

### 2.3 Estados

**Clave:** `ACTIVA → CONSUMIDA`, o `ACTIVA → REVOCADA` (regenerada, vinculación o retención).

**Reserva:** una fila independiente por clave y sesión, en `reservas_canje_invitado` con PK `(claveId, sesionId)` y `venceEn` = creación + 10 min.

- Una reserva no altera la clave, ni el permiso original, ni las reservas de otras sesiones.
- Repetir la reserva desde la misma sesión renueva `venceEn` en forma idempotente.

**Permiso:** el original sigue vigente hasta que una confirmación lo revoca en la misma transacción que concede el nuevo.

### 2.4 Protocolo

Ambos pasos corren bajo el Web Lock `deligo:sesion-invitada` (F19-B), así que no compiten con la emisión, la renovación ni el cierre de la misma pestaña o de otra. Ninguno consulta `bloquearConfigComprasInvitado` ni el presupuesto de compras, y ninguno crea pedidos. Funcionan con las compras OFF.

**Paso 1 · `POST /api/invitado/recuperar` con `{ clave }` (reserva sin consumir).**

1. Origen estricto. Calcula el digest o los digests y busca una clave activa con pedido en ventana y sin vincular (una lectura indexada).
2. **Clave no válida** (inexistente, consumida, revocada, pedido vencido o vinculado):
   1. Carga una unidad al presupuesto global de intentos inválidos (§2.7).
   2. Responde **404 `no_verificable`** uniforme, o 429 si el presupuesto se agotó.
   3. Nunca crea una sesión.
3. **Clave válida:** carga una unidad al presupuesto propio de la clave, con un máximo de 10 reservas por hora. Al exceder responde 429.
4. En una transacción:
   1. Bloquea en orden global y revalida.
   2. Si la cookie trae una sesión vigente, la usa. No la reemplaza y conserva sus otros pedidos.
   3. Si falta o está vencida o revocada, crea una con `crearSesionInvitado` y `expiraSinPedidosEn` = ahora + 24 h.
   4. Hace upsert de la reserva.
   5. Si esa sesión ya tiene el permiso activo, responde `ya_autorizado` sin reservar.
5. Tras el commit, entrega `Set-Cookie` sólo si creó la sesión. Responde `{ estado: "reservado", reserva: <id de la clave> }`.

**Paso 2 · `POST /api/invitado/recuperar/confirmar` con `{ reserva }` (consumo con control acreditado).**

1. El cliente confirma sólo después de que `GET /api/invitado/sesion` acredite la cookie.
2. El servidor exige `Origin` estricto y que la cookie resuelva una **sesión vigente** (`sesionVigente`).
3. En una transacción:
   1. Bloquea en orden global.
   2. Exige: clave `ACTIVA`, reserva propia de esa sesión con `venceEn > ahora`, pedido en ventana y sin vincular.
   3. Marca `consumidaEn` y `consumidaPorSesionId`.
   4. Revoca el permiso activo anterior (`motivo = canje`).
   5. Concede el nuevo.
   6. Borra las reservas de la clave.
4. Después del commit: revocación realtime (§4) y señal de refresco entre pestañas.
5. **Reintento:** si la clave ya fue consumida por **esta** sesión, responde `autorizado` sin efectos.
6. **Reserva vencida o inexistente para esta sesión:** responde `repetir_reserva`. El cliente repite el paso 1 si aún tiene la clave en memoria; si no, la pide otra vez. No revela nada sobre otras sesiones.
7. Cualquier otro caso devuelve 404 uniforme.

### 2.5 Escenarios acreditados por diseño

| Escenario | Resultado |
|---|---|
| Se pierde la respuesta del paso 1 antes de aplicarse la cookie | La clave sigue activa y el permiso original intacto. La sesión creada queda vacía y se purga a las 24 h. Repetir el paso 1 crea otra sesión y otra reserva. |
| Se pierde la respuesta del paso 1 con la cookie ya aplicada | El cliente lee la sesión y confirma, o repite el paso 1: misma sesión y reserva renovada. |
| Se pierde la respuesta del paso 2 (clave ya consumida) | La cookie está acreditada antes del paso 2. El reintento devuelve `autorizado` y el resumen ya lista el pedido. |
| Recarga, cierre o corte entre pasos | La reserva vence a los 10 min sin efectos. El permiso original sigue vigente y se repite el paso 1. |
| Dos dispositivos con la misma clave | Dos reservas independientes. La primera confirmación gana: consume y transfiere. La segunda encuentra la clave consumida por otra sesión y recibe 404. Para recuperar el segundo, el titular emite otra clave desde el primero. |
| Reservas repetidas por quien tiene la clave | No desplazan reservas ajenas. La confirmación sólo mira la reserva propia. El presupuesto por clave limita las reservas nuevas, nunca las confirmaciones. |
| Inundación de claves inválidas | Consume sólo el presupuesto global de inválidas. Las claves válidas usan su propio presupuesto y no quedan bloqueadas. |
| Reintento desde un tercero sin la cookie | No puede confirmar, porque la reserva es por sesión. La idempotencia exige que `consumidaPorSesionId` sea la sesión de la cookie. |
| Regeneración durante un canje | Ambas operaciones bloquean `PedidoInvitado` primero. Si la regeneración confirma antes, la confirmación encuentra la clave revocada y responde 404. Si la confirmación va primero, el dispositivo original perdió el permiso y su regeneración responde 404. |
| Sesión existente con otros pedidos | Se reutiliza y no se pisa su cookie. El permiso nuevo se suma. |
| Renovación de token concurrente (F19-A) | La reserva usa `sesionId`, que no cambia al renovar. `credencial()` acepta el token vigente y el pendiente. |
| Cierre de la sesión invitada entre pasos | La sesión queda revocada y el paso 2 falla. Repetir el paso 1 crea otra sesión. |
| Permiso original | Se conserva hasta que una confirmación lo revoca en la misma transacción que concede el nuevo. |

**Invariante.** La clave se consume sólo en una solicitud autenticada por la sesión que recibe el permiso, y después de
que esa sesión quedó acreditada en el navegador. No existe el estado «clave consumida sin cookie».

Esto ajusta §3.2 del diseño F19: allí la sesión se creaba y la clave se consumía en la misma respuesta. Se mantiene la
atomicidad de consumo, concesión y revocación.

### 2.6 Orden global de bloqueo

`Pedido` → `PedidoInvitado` → `clave` → `sesión` → `permiso`.

Lo aplican el canje, la regeneración, la vinculación, la cancelación, la confirmación y el envío de chat o adjuntos.
Así no hay interbloqueos entre ellos. Cada operación vuelve a leer su estado después de bloquear.

### 2.7 Límites (indispensables para F19-C; la calibración es de F19-D)

**Presupuesto global de inválidas.**
- Tabla de fila única `presupuesto_canje_invitado`.
- 20 por minuto y 600 por día como valores piloto.
- Se carga sólo en los intentos sin clave válida.

**Presupuesto por clave.** 10 reservas por hora, contadas sobre `reservas_canje_invitado`. Las filas se conservan 1 h tras vencer.

**IP.** Limitador en memoria existente, sólo como capa blanda. No es identidad (F-T7-22).

**Respuesta uniforme.** Mismo código, cuerpo y cabeceras para toda clave no válida. Se calcula siempre el mismo número
de HMAC y se hace una búsqueda indexada.

## 3. Adjuntos bidireccionales y F-T7-07 (P3)

### 3.1 Dependencias reales

- **F-T7-07 (URL pública):** **dependencia bloqueante**. Una URL pública no se puede revocar y constituiría una autorización independiente.
- **F-T7-06 (objeto subido antes del bloqueo):** **dependencia real**. En almacenamiento privado, un huérfano es un dato personal sin referencia ni borrado.
- **F-T7-05 (sin idempotencia):** **dependencia real** para el invitado. Una respuesta perdida con reintento duplicaría el mensaje.
- **F-T7-11:** no es dependencia. Su patrón (revalidar fuera de la transacción) queda prohibido.

### 3.2 Autoridad única de adjuntos de chat

`src/lib/adjuntos-chat.ts` reemplaza el camino público para **todos** los adjuntos nuevos de chat: cuenta, negocio,
PyR e invitado. No es una solución paralela. Generaliza `private-evidence-storage` con un prefijo de clave propio
(`chat-adjuntos/<uuid>`) y la misma configuración privada.

1. **Autorizar.** Resolver común para el comprador (§4 y §7) o la guarda vigente del negocio o PyR. Además, `capacidades.chat_escribir`: no es de mesa y no es terminal.
2. **Validar en memoria** antes de subir:
   - Tamaño de entrada: imagen hasta 10 MB y PDF hasta 5 MB.
   - Firma real: JPEG, PNG o WebP por magic bytes y decodificación completa con `sharp`; PDF por `%PDF-`. El MIME y la extensión declarados no deciden.
   - Rechazo de SVG, HEIC/AVIF (fuera del conjunto), GIF y animados.
3. **Neutralizar:**
   - **Imágenes:** se recodifican con `sharp`, con orientación aplicada, a un máximo de 2560 px de lado y en JPEG o WebP. **Sin metadatos** (EXIF, GPS, XMP e IPTC eliminados). Se guarda el resultado, nunca el original.
   - **PDF:** se rechaza un PDF cifrado (`/Encrypt`) o que contenga `/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile`, `/RichMedia`, `/XFA`, `/SubmitForm` o `/ImportData`.
     - Límite declarado: la búsqueda no ve dentro de flujos comprimidos.
     - La entrega es siempre `attachment` con `nosniff`, así que el navegador de DeliGO nunca lo interpreta inline.
4. **Registrar antes de subir.** Inserta `adjuntos_chat` en estado `pendiente`, con:
   - `storageKey`, `sha256` del resultado, `bytes`, `tipo`, `nombrePresentacion` saneado;
   - `pedidoId`, lado y `autorInvitado`;
   - `idempotencyKey` (UUID del cliente, único por pedido).
5. **Subir** con `put` privado (`overwrite: false`).
6. **Vincular** en la transacción del mensaje:
   1. Bloqueo global y revalidación del permiso con `FOR SHARE`.
   2. Inserción de `ChatMensaje`.
   3. Adjunto `vinculado` con `mensajeId`.
   4. `chatRevision` + 1.
   5. Si la transacción falla, el adjunto queda `pendiente` y se encola su borrado.
7. **Reintento con la misma `idempotencyKey`:** devuelve el mismo mensaje si ya se vinculó, o reanuda desde el paso 5 o 6 si quedó `pendiente`. Nunca crea un segundo mensaje.
8. **Huérfanos:** cada `pendiente` de más de 1 h se borra del proveedor mediante `ChatAttachmentDeletionJob` (`provider = cloudinary_privado`) y luego se marca `eliminado`.

### 3.3 Acceso, revocación y entrega

- **URLs:** ningún cliente recibe `storageKey` ni URL de almacenamiento. La proyección de mensaje entrega `adjunto: { id, tipo, nombre, bytes }`.
- **Descarga:** `GET …/adjuntos/[adjuntoId]` en cada familia de rutas: invitado, cuenta, negocio y PyR (la PyR existente se adapta).
  1. Resuelve el actor y el pedido.
  2. Comprueba que el adjunto pertenece a ese pedido y está `vinculado`.
  3. Obtiene los bytes con una URL firmada de 60 s generada sólo en el servidor, sin seguir redirecciones.
  4. Responde con `Content-Type` del tipo validado y `X-Content-Type-Options: nosniff`.
  5. Usa `Content-Disposition` `inline` sólo para imágenes recodificadas y `attachment` para PDF.
  6. Agrega `Cache-Control: private, no-store` y `Cross-Origin-Resource-Policy: same-origin`.
- **Revocación:** inmediata. Cada descarga resuelve el permiso vigente y la URL firmada vence a los 60 s sin salir del servidor. Una URL nunca autoriza nada por sí sola.
- **Límites durables por pedido**, contados sobre las filas:
  - invitado: 5 por minuto y 20 por día;
  - 50 MB por pedido en total;
  - el negocio conserva sus límites vigentes y sólo comparte el total por pedido.
- **Fallos del proveedor:**
  - `put` fallido: 503 genérico y el adjunto `pendiente` se borra o reintenta. El reintento con la misma clave es seguro.
  - `get` fallido: 503 genérico, sin URL alternativa.
  - `delete` fallido: el job reintenta con un tope y queda observable.
  - Sin configuración privada: las subidas de chat responden 503 y los mensajes de texto siguen funcionando.
- **Comprobantes de transferencia:** capturas (imágenes) o PDF de bancos y billeteras quedan dentro de los formatos y límites.
  - El flujo «compartir comprobante» (`share-target-flow`) se extiende al invitado eligiendo un pedido del resumen. Hoy exige cuenta.
  - Un PDF bancario con JavaScript embebido se rechaza con un mensaje que sugiere enviar una captura.
  - Certificar con comprobantes de prueba reales de los bancos y billeteras del piloto.
- **Adjuntos heredados:** las URL públicas existentes se siguen sirviendo por sus rutas actuales hasta que el cleanup vigente de 10 días los elimine. Desde la publicación de C3, no se crean adjuntos públicos. F-T7-07 queda resuelto para lo nuevo al desplegar C3, y en su totalidad cuando venza el último adjunto heredado.
- **Retención:** el cleanup vigente de adjuntos (10 días) se mantiene. P5 fija 90 días como máximo para los adjuntos invitados que sobrevivan a una suspensión. La suspensión por reclamo (§5.3) detiene ambos.

## 4. Revocación realtime (P6)

### 4.1 Actor invitado

- **Actor y token:**
  - `REALTIME_USER_TYPES` agrega `invitado`.
  - `POST /api/realtime/token?actorFamily=invitado` emite un token de 120 s con `sub` y `sid` = id de la sesión invitada.
- **Validación de la sesión:**
  - Al conectar, `/api/internal/realtime/session` valida el `sid` contra `sesiones_invitado` con `sesionVigente`.
  - Una sesión revocada o vencida no conecta ni reconecta.
- **Capacidad por pedido:**
  - `POST /api/realtime/authorize` resuelve el permiso con el resolver común.
  - La política pura recibe `compradorInvitadoSesionId`.
  - Scopes del invitado: `chat:read` y `chat:typing`, con 120 s. Nunca `tracking:watch` (D-C2-6), `tracking:publish` ni el relay heredado `message-sent`.
- **Privacidad:** el evento `messages-read` no expone el `sid` invitado y usa `readBy: "comprador"`.

### 4.2 Garantías, de la más fuerte a la de respaldo

| Garantía | Alcance | Depende de |
|---|---|---|
| **G1 · Inmediata y determinista** | HTTP: detalle, chat, adjuntos, acciones, emisión de tokens y capacidades. Cada solicitud resuelve el permiso en la base después del commit de la revocación. Un actor desplazado no renueva su capacidad. | Sólo PostgreSQL |
| **G2 · Inmediata para eventos publicados por el monolito, en todas las réplicas** | Cada evento de chat, estado o tracking del puente lleva `compradorAutorizado` (los eventos de ubicación del repartidor nunca se entregan a sockets invitados, D-C2-6), el `sid` invitado con permiso activo leído al publicar. El chat-service entrega a sockets invitados sólo si coincide; si es nulo, a ninguno. | Que el evento se lea después del commit de la revocación. Un evento cuya lectura fue anterior puede llegar dentro de esa misma ventana de milisegundos. |
| **G3 · Expulsión rápida de la sala, sujeta a disponibilidad** | Después del commit, el puente HMAC publica `revocar-acceso { pedidoId, sid }`. El chat-service retira el permiso de sala de ese `sid` sólo en ese pedido, saca los sockets de la sala y emite `acceso-revocado`. Es idempotente: duplicados o permisos ausentes no tienen efecto. | Chat-service accesible. Llega sólo a la réplica que recibe la llamada. Un reintento con espera; si falla, se registra sin datos y aplica G4. |
| **G4 · Respaldo de 120 s como máximo** | El permiso de sala y el token de actor vencen a los 120 s y la renovación exige G1, así que un actor desplazado no la obtiene. | Reloj del chat-service |

**Lo que no se afirma:**
- Eventos de origen local del chat-service (typing y `location-update` del repartidor) que no pasan por el monolito.
- Pérdida de G3 o una réplica no alcanzada.

En esos casos un socket desplazado puede recibirlos hasta que venza su permiso, con un máximo de 120 s. Es un respaldo
y no una ventana de autorización: G1 y G2 ya niegan todo dato que pase por el monolito.

La invariante vigente se respeta: `IMMEDIATE_NEW_CONNECT_REJECTION_WITH_EXISTING_SOCKET_DISTRIBUTED_DEBT` (P2-T09). La
expulsión en todas las réplicas exige el fan-out de P2-T09, que no es parte de F19-C.

**Antes de C4.** Verificar en TESTING cuántas réplicas tiene el chat-service. Hoy los `location-update` sólo llegan a
sockets de la misma réplica, lo que sugiere una sola. Es una **hipótesis** que no se verificó.

### 4.3 Reconexión, vencimiento y alcance

- **Reconexión con credenciales anteriores:**
  - El token de actor vence a los 120 s y la sesión se revalida al conectar.
  - Una sesión desplazada por canje sigue válida para sus **otros** pedidos, pero no obtiene la capacidad del pedido transferido.
- **Revocación por pedido:** canje y vinculación revocan sólo la sala del pedido afectado. El cierre de la sesión invitada revoca todas las salas de ese `sid` y desconecta sus sockets.
- **Cliente:** `RealtimeManager` abandona la sala al recibir `acceso-revocado`, o cuando el pedido desaparece del resumen o una capacidad se rechaza.
- **Orden de despliegue:** el chat-service es un servicio de Railway aparte con autodeploy desde `/mini-services/chat-service`. Se despliega **antes** que el monolito, y es compatible porque el actor `invitado` y los campos nuevos de evento sólo los emite el monolito nuevo.

## 5. Vinculación, sanitización y reclamos

### 5.1 Autenticación reciente acreditada en el servidor (P4)

- **Qué cuenta como autenticación:** las cuentas cliente sólo obtienen `Sesion` al autenticarse:
  - contraseña: `auth/login`;
  - Google: `auth/google/callback` y `consent`;
  - enlace de verificación de correo: `auth/verify-email`.
- **Sin renovación:** `Sesion.expiresAt` se fija al crear y no se extiende. La única actualización existente (`findSesionByToken`) migra el token legacy a hash y no toca `createdAt`.
- **Por lo tanto:** `Sesion.createdAt` = instante de autenticación. Es el mismo criterio de `sesionOperativaReciente` (Caja), ya certificado.
- **Guarda nueva `sesionClienteReciente(req, 10 min)`:**
  - cuenta `cliente` no vencida ni bloqueada;
  - `ahora − createdAt ≤ 10 min`, con `ahora` leído de la base en la transacción.
- **Invariante:** si en el futuro se introduce rotación o extensión de sesiones, debe conservar un `autenticadaEn` propio. Rotar o extender no es reautenticar.
- **Interfaz:** «Confirmar identidad» vuelve al login de contraseña o Google y regresa a Mis pedidos. La intención guarda sólo el `pedidoId`, que no es credencial, en memoria o `sessionStorage`.

### 5.2 Vinculación

`POST /api/cliente/pedidos/vincular-invitado` con `{ pedidoId }`.

**Exige:**
- autenticación reciente;
- permiso invitado vigente de la cookie;
- pedido en ventana, con `clienteId` nulo y `vinculadoEn` nulo.

**Transacción**, con el orden global:

1. CAS `Pedido.clienteId := cuenta`. El snapshot comercial no cambia: alias, importes y tarifa.
2. Escribe `PedidoInvitado.vinculadoClienteId` y `vinculadoEn` una sola vez.
3. Revoca todos los permisos invitados del pedido (`motivo = vinculacion`) y la clave activa, con sus reservas.
4. Asigna `clienteId` a los mensajes con `autorInvitado = true` y conserva la marca.
5. Escribe `AuditLog`.

**Reintentos y concurrencia:**
- Ya vinculado a la misma cuenta: responde `vinculado` en forma idempotente.
- Otra cuenta o sin permiso: 404 uniforme.

**Puntos y beneficios:**
- No hay sistema de puntos.
- Invariante: un pedido con `vinculadoEn` no genera beneficios retroactivos.

**Origen invitado preservado:**
- `PedidoInvitado` nunca se borra, y `sesionOrigenId` y `vinculadoEn` son inmutables.
- El borrado de cuenta anula `vinculadoClienteId` (`SET NULL`) y conserva `vinculadoEn`.
- La sanitización escribe `sanitizadoEn` y no toca el vínculo.
- El resolver y el canje excluyen `vinculadoEn` no nulo, así que un pedido vinculado nunca vuelve a ser accesible como invitado.

**Borrado de cuenta:** sin cambios en `client-account-deletion.ts`. Cubre los mensajes del pedido vinculado porque tienen `clienteId`.

### 5.3 Sanitización y autoridad de reclamos (P5 y D6)

**Plazos, contados desde el cierre registrado** (`entregadoFecha` o `canceladoFecha`):

| Dato | Plazo | Efecto |
|---|---|---|
| Permiso invitado y clave | Acceso de 30 días (D6). Las filas se conservan 180 días como auditoría de seguridad (D6) | Se borran permisos, claves y reservas. La purga existente borra las sesiones vacías |
| Alias y destino (`clienteNombre`, dirección, coordenadas y referencia) | 90 días (P5) | Alias → «Invitado» y destino → nulo. Se escribe `sanitizadoEn` |
| Texto de chat invitado | 90 días | Constante fija y `chatRevision` + 1 |
| Adjuntos | 10 días (cleanup vigente). 90 días como máximo si hubo suspensión | Borrado del objeto privado y adjunto `eliminado` |
| Notificaciones del pedido que embeben el alias | 90 días | Texto neutral, por `pedidoId` y `tipo` |

**Nunca se tocan:** el pedido, ítems, importes, tarifas, pagos, movimientos, reservas, deudas ni auditorías
comerciales. Ningún pedido se elimina. Los pedidos vinculados siguen la política de cuenta.

**Autoridad de reclamos.** No existe un modelo de reclamos y F19-C no lo crea. Se usa una **suspensión de retención**
en `PedidoInvitado`:

- **Campos:** `retencionSuspendidaDesde`, `retencionSuspendidaHasta` (nula = indefinida hasta resolver), `motivoRetencion` (`reclamo`, `contracargo`, `requerimiento_legal` o `seguridad`) y `retencionResueltaEn`.
- **Quién la fija:** sólo SuperAdmin, mediante una acción auditada en `AuditLog` (actor, motivo y fechas, sin contenido privado). El negocio puede pedirla por soporte.
- **Al resolver:** SuperAdmin registra `retencionResueltaEn`. La sanitización queda habilitada **30 días después de la resolución** si ya se pasó el plazo de 90 días. Si no, aplica el plazo original.
- **Alcance de la suspensión:** detiene la sanitización de §5.3 y el cleanup de adjuntos de ese pedido.

**Obligaciones legales.**
- El diseño no modifica registros económicos, así que conserva lo exigible para contabilidad e impuestos.
- Limita los datos personales a lo necesario y permite conservarlos ante reclamos.
- Los plazos legales concretos de conservación contable y fiscal, protección de datos personales y defensa del consumidor requieren confirmación del asesoramiento legal del operador antes del piloto.

**Job de sanitización:**
- Lotes de 256 con `FOR UPDATE SKIP LOCKED`.
- Idempotente: `sanitizadoEn` se escribe una sola vez.
- Observable: conteos por tipo, sin datos.
- Corre dentro del mantenimiento autenticado existente, también con compras OFF.

## 6. Migraciones agrupadas por dependencia real (P1)

| Migración | Subfase | Contenido | Motivo |
|---|---|---|---|
| — | C1 | Ninguna | La lectura usa sólo estructuras de las migraciones 76 a 78 |
| **79** | C2 | `accesos_pedido_invitado.estadoRevisado text NULL` | «Cambio sin revisar» por sesión |
| **80** | C3 | `chat_mensajes.autorInvitado boolean NOT NULL DEFAULT false`, con CHECK `autorInvitado ⇒ remitente='cliente'`. Tabla `adjuntos_chat`. | Autoría invitada y autoridad privada de adjuntos |
| — | C4 | Ninguna | Realtime sin persistencia nueva |
| **81** | C5 | Tablas `claves_recuperacion_invitado`, `reservas_canje_invitado` y `presupuesto_canje_invitado`, más `accesos_pedido_invitado.motivoRevocacion` | Recuperación |
| **82** | C6 | `pedidos_invitado.vinculadoClienteId` (FK `clientes`, `SET NULL`) y `vinculadoEn`, con CHECK `vinculadoClienteId ⇒ vinculadoEn` | Vinculación |
| **83** | C7 | `pedidos_invitado.sanitizadoEn`, `retencionSuspendidaDesde`, `retencionSuspendidaHasta`, `motivoRetencion` y `retencionResueltaEn`, con CHECKs de motivo y fechas | Retención |

**Detalle de `adjuntos_chat` (80):**
- Columnas: `id`, `pedidoId` (FK), `mensajeId` (FK `chat_mensajes`, único, nulo mientras está pendiente), `lado` (`cliente` o `vendedor`), `autorInvitado`, `storageKey` único, `tipo` (`imagen` o `pdf`), `mimeType`, `bytes`, `sha256`, `nombrePresentacion`, `estado` (`pendiente`, `vinculado` o `eliminado`), `idempotencyKey` y fechas.
- Índices y restricciones:
  - único `(pedidoId, idempotencyKey)`;
  - índice `(estado, creadoEn)` para los huérfanos;
  - CHECK `estado = 'vinculado' ⇔ mensajeId IS NOT NULL`.

**Detalle de las tablas de clave (81):**
- Índice parcial único `(pedidoId) WHERE consumidaEn IS NULL AND revocadaEn IS NULL`.
- CHECK: no consumida y revocada a la vez.
- Motivos `{regenerada, vinculacion, retencion}`.
- Reservas con FK y `CASCADE` a clave y sesión.
- Presupuesto de fila única con CHECK `id = 1`, sembrado.

**Compatibilidad en todas las migraciones:**
- Son aditivas, con columnas nulas o con default constante.
- El código anterior funciona sobre el esquema nuevo.
- Rollback: redesplegar el commit anterior, sin migración inversa.
- Ninguna migración histórica se modifica.
- Si el operador autoriza ciclos conjuntos (C5 y C6, por ejemplo), sus migraciones se fusionan en una.

**Respaldo y ensayo**, según `DEVELOPMENT_WORKFLOW.md`:
- Respaldo de TESTING antes de cada despliegue con migración.
- CI aplica sobre PostgreSQL efímero.
- Ensayo aislado para Production cuando el riesgo es alto, recomendado para la 80, que toca `chat_mensajes`.
- Verificador de sólo lectura de CHECKs, índices y semillas.

## 7. Subfases

Cada subfase pasa por CI, TESTING, certificación manual focalizada y autorización propia. Compras invitadas siguen OFF
salvo una ventana QA autorizada. Ninguna adelanta F19-D, más allá de los límites indispensables de §2.7 y §3.3.

| Subfase | Depende de | Alcance | Pruebas focalizadas (nuevas) | Manual esencial | Aceptación |
|---|---|---|---|---|---|
| **C1** Autoridad común y lectura | F19-B | Ver §8 | Matriz de actores. Ajeno igual a inexistente. Ventana de 30 días. OFF. Sesión revocada | Ver §8 | Resolver único y cero cambios de contrato en las rutas de cuenta |
| **C2** Burbuja y Mis pedidos (detalle en [T7_F19_C2_DISENO_TECNICO.md](T7_F19_C2_DISENO_TECNICO.md)) | C1, migración 79 (sólo `estadoRevisado`) | Burbuja en los layouts de `/cliente` y `/n`, `SeccionMisPedidos` con pestañas Cuenta e Invitado, `/cliente/mis-pedidos` sin autenticación obligatoria y lugar reservado para la recuperación (formulario en C5), resumen con claves opacas de novedad, revisión condicionada, avisos deduplicados entre pestañas, restricción del tracking invitado (D-C2-6), detalle extraído de `client-orders-panel` sin duplicar, coordinador de capas, señal entre pestañas y `estadoRevisado` | Una instancia al navegar. Ocultamiento con teclado o diálogo. Dos pedidos. Estado revisado por sesión | Teléfono estrecho con carrito y teclado, Atrás entre negocios, zoom y foco | Sin solapamientos ni datos privados para dibujar |
| **C3** Acciones, chat y adjuntos | C2, migración 80, configuración privada presente (sólo nombres) | Núcleos compartidos de cancelar y confirmar, con R3A y Seguridad-2B intactos. Chat invitado. `autorInvitado` y enmascarado corregido. No leídos. Autoridad única de adjuntos para todos los actores. Rutas de descarga. Huérfanos. Idempotencia. Límites. Comprobantes | Cancelación con reservas y deuda una sola vez. Revocación concurrente. Rechazo por firma o contenido activo. Metadatos eliminados. Reintento idempotente. `put` fallido sin mensaje. Huérfano borrado. Cuenta borrada sigue enmascarada. Ninguna respuesta con URL | Cancelar y confirmar con SQL de sólo lectura. Chat bidireccional con imagen y PDF. Comprobante de prueba. Descarga revocada tras cierre | Mismos efectos que la cuenta. Ningún adjunto nuevo público. F-T7-05, F-T7-06 y F-T7-07 resueltos para lo nuevo |
| **C4** Realtime invitado | C3. Réplicas del chat-service verificadas | Actor `invitado`, `canUseScope`, `compradorAutorizado` en eventos (G2), `revocar-acceso` (G3), `readBy` neutro y abandono de salas en el cliente | Política pura. Filtrado G2 por `sid`. Expulsión G3 idempotente. Reconexión de una sesión revocada rechazada. `message-sent`, `tracking:publish` y `tracking:watch` denegados al invitado (D-C2-6) | Dos navegadores: cierre de sesión que retira la sala y estado en vivo sin ubicación del repartidor | G1–G4 medidos y descritos sin «instantáneo» sin calificar |
| **C5** Clave y recuperación | C4, migración 81, secreto provisionado | Todo §2 y formulario de recuperación | Todos los escenarios de §2.5. Rotación con `_ANTERIOR`. Tiempo y forma uniformes. Presupuestos. Ninguna clave en logs ni almacenamiento web | Emitir, recuperar en otro navegador, original desplazado, corte entre pasos, dos dispositivos y regeneración simultánea | Ningún escenario deja al titular sin acceso y el original se conserva hasta transferir |
| **C6** Vinculación | C5, migración 82 | Todo §5.1–§5.2 | Sesión de más de 10 min rechazada. Login fresco aceptado. Concurrencia con canje y cancelación. Idempotencia. Borrado de cuenta sin reapertura | Vincular con reautenticación y borrar una cuenta QA | Origen y auditoría preservados. Permisos, clave y sala revocados |
| **C7** Retención | C6, migración 83 | Job de §5.3, suspensión SuperAdmin auditada y verificación de crons | Plazos 30/90/180. Suspensión y resolución +30. Idempotencia. `SKIP LOCKED`. Datos contables intactos. Vinculados excluidos | Fixtures con fechas controladas y consulta de sólo lectura | Purga acotada, observable y reversible por suspensión |

**Riesgos y dependencias transversales:**
- Configuración privada de Cloudinary presente en cada entorno: se verifica sólo por nombre y es requisito de C3.
- Secreto de recuperación provisionado: requisito de C5.
- Réplicas del chat-service: requisito de C4.
- Despliegue coordinado de dos servicios en C4.
- Certificación móvil real: condición previa al lanzamiento, ya registrada.
- F-T7-22 sigue abierto; la IP nunca es identidad.
- Confirmación legal de plazos antes del piloto.
- P2-T09 (fan-out) fuera de alcance, con su residual declarado en G3 y G4.

**F19-D:** calibrar presupuestos y límites, añadir reportes por pedido propio (usan el resolver de C1) y conectar el
pedido de suspensión por soporte. El bloqueo de D5 sólo afecta compras nuevas, nunca el acceso.

### 7.1 Condiciones de aceptación registradas en la revisión de C1 (ChatGPT, 2026-12-09)

Son requisitos de aceptación de cada subfase, no se implementan en C1 y no reabren P1–P6.

- **C3:**
  - Buscar nombres en el PDF no prueba la ausencia de contenido activo comprimido u ofuscado. C3 debe definir una validación estructural segura.
  - Acotar los píxeles decodificados, la memoria y la concurrencia del procesamiento de imágenes.
  - La idempotencia de adjuntos se ata al actor, al pedido y al hash del contenido, no sólo al UUID.
  - Resolver las carreras entre carga, vinculación y limpieza.
- **C4:**
  - P6 exige revocación inmediata, con respaldo de 120 s.
  - Durante esa ventana no se acepta una exposición deliberada del tracking local ni de datos privados.
  - D-C2-6: el invitado nunca recibe la ubicación del repartidor por realtime, ni con un permiso vigente.
  - Revalidar el destinatario y resolver la revocación entre réplicas aunque falle la notificación.
  - No confundir el vencimiento de la credencial con la autorización vigente.
- **C5:**
  - Los presupuestos cuentan operaciones reales; no dependen sólo de filas con upsert.
  - Evitar reservas renovables indefinidamente y que el consumo de cuota bloquee al titular.
  - El canje de claves válidas sigue siendo posible durante la rotación.
  - Al confirmar el reintento de una clave ya consumida, revalidar el permiso vigente.
- **C3–C7:**
  - Contrastar el orden global de bloqueo con las autoridades existentes de F19-A/B y con las transiciones del pedido.
  - No introducir un orden incompatible con el checkout actual.
- **C7:**
  - Armonizar la limpieza de 10 días con los 90 días de P5.
  - La retención por reclamo debe poder operar antes de cualquier borrado irreversible.
  - Especificar la retención de pedidos vinculados, la preservación contable y las obligaciones legales.

## 8. Alcance exacto propuesto para implementar C1

**Sin migración. Sin interfaz. Sin cambios de comportamiento para cuentas.**

1. **`src/lib/acceso-comprador-pedido.ts`:**
   - `resolverCompradorPedido(db, req, pedidoId, ahora)` → `cuenta | invitado | null`. Reutiliza `getAuthenticatedCliente` y `resolverAccesoPedidoInvitado` sin cambiarlos.
   - `capacidadesLectura(pedido, actor, negocio)` es pura: `detalle` y `tracking` con `isTrackingCoreEligible`.
   - Las capacidades de escritura, `bloquearCompradorEnTx` y realtime quedan para C3 y C4.
2. **`src/lib/pedido-comprador-proyeccion.ts`:** proyección compartida de detalle y listado, y la de tracking. Se extraen de `GET /api/cliente/pedidos` y de `GET /api/pedidos/[id]/tracking` con salida byte a byte idéntica para cuentas. Reseña y repetir quedan sólo en la cuenta.
3. **Rutas nuevas de sólo lectura**, con `invitadoJson` (`private, no-store`), sin emitir sesiones y válidas con OFF:
   - `GET /api/invitado/pedidos`: id, código público, negocio (nombre, slug, logo, color), modalidad, estado, total y fecha. Separa activos y recientes con `TERMINAL_ESTADOS`.
   - `GET /api/invitado/pedidos/[id]`: detalle compartido. El pedido ajeno, inexistente, fuera de ventana, de mesa, de cuenta o de cuenta borrada devuelve el mismo 404.
   - `GET /api/invitado/pedidos/[id]/tracking`: misma proyección y la misma regla que la cuenta. **Reemplazado en C2 por D-C2-6:** respuesta constante `200 {"trackable":false}` para un pedido invitado autorizado, sin leer ni devolver datos del repartidor; el detalle pierde `seguimientoDisponible` (diseño C2, §1.2).
4. **Pruebas:**
   - `src/lib/acceso-comprador-pedido.test.ts`: unitarias del resolver puro y de las capacidades.
   - `src/lib/t7-f19-c1-acceso.integration.test.ts`: PostgreSQL. Matriz de invitados A y B, cuenta, negocio, mesa, cuenta borrada y operación interna. Ventana. OFF. Sesión revocada. Uniformidad del 404.
   - Un paso nuevo en `.github/workflows/f10-b2-2-e-testing.yml`.
   - Las pruebas existentes de las rutas de cuenta deben seguir verdes sin cambios.
5. **Manual en TESTING:**
   - Con el navegador que compró en F19-B, abrir `/api/invitado/pedidos` y ver sus pedidos con compras OFF.
   - En otro navegador, la lista vacía y 404 para el id del primero.
   - Comparar el detalle y el tracking de un pedido de cuenta antes y después del despliegue.
6. **Fuera de C1:** burbuja, no leídos, chat, adjuntos, acciones, realtime, clave, vinculación y retención.

### 8.1 Implementación de C1 (2026-12-09)

Ajustes respecto de §8, por las precisiones de la autorización de C1 y por la revisión de ChatGPT del informe local:

- **Resolver:** se implementó `filtroPedidosComprador(req, familia, ahora)` en lugar de `resolverCompradorPedido(...)`.
  - Devuelve el `where` que la ruta combina con su propia lectura, en una sola consulta. Así no hay ventana entre comprobar el permiso y exponer datos.
  - La familia la fija la ruta.
  - El predicado invitado `pedidoAccesibleInvitado` reutiliza `credencial` y la misma ventana de `resolverAccesoPedidoInvitado`, extraída a `pedidoEnVentana` sin cambio de comportamiento.
  - Una prueba de integración acredita que listado, detalle y tracking coinciden con `resolverAccesoPedidoInvitado` pedido por pedido.
- **Proyección:** el invitado no recibe la proyección amplia del listado de cuenta. Tiene listas explícitas de campos (`pedido-comprador-proyeccion.ts`).
  - Los ítems se proyectan con los parsers compartidos de `pedido-item-personalizacion`: agregados con nombre y precio, secciones saneadas y nombres de ingredientes quitados. Sin el id del ítem ni campos internos del JSON persistido.
  - La ubicación del local se muestra sólo en retiro listo para retirar, con las coordenadas actuales y sólo mientras el negocio es público (`aprobado` y no `suspendido`, la compuerta del perfil público).
- **Rutas de cuenta:** no se reconectaron. `getAuthenticatedCliente` colapsa en `null` tres casos: sin cookie, actor que no es cliente y cliente inexistente. El tracking histórico responde 401, 403 y 404 en esos casos, y conservarlos exige no unificarlos.
  - Sólo la transformación de tracking pasó a `tracking-comprador.ts` (pura). Mantiene el mismo orden de decisión, las mismas consultas y la misma forma.
- **Capacidades:** `seguimientoDisponible` del detalle usa `isTrackingCoreEligible`. Las capacidades de escritura siguen en C3.
- **Listado (`pedidos-invitado-listado.ts`):**
  - Dos secciones, `activos` y `recientes`. Cada una se pagina de a 20, en orden `fecha desc, id desc`, con su propio cursor opaco (`?activos=` / `?recientes=`).
  - Todo pedido autorizado es alcanzable. Ya no hay tope ni marca de truncado.
  - Los cursores sólo marcan una posición. Se validan sin consultar la base y el filtro de acceso se vuelve a aplicar en cada lectura.
  - La primera página lee ambas secciones en una transacción `REPEATABLE READ` de sólo lectura (mismo patrón que `caja/ventas`), sin bloqueos explícitos ni cambios en el orden de locks de F19-A/B.
  - Entre páginas pueden verse cambios legítimos (un pedido cerrado pasa de sección).
- **Errores:** un 500 en las rutas invitadas es genérico, con `private, no-store` y sin el mensaje interno.
