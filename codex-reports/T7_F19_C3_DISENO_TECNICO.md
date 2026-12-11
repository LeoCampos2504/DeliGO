# T7-F19-C3 · Diseño técnico detallado: acciones, chat y adjuntos privados

Estado: `F19_C3_DESIGN_CONSOLIDATED — READY_FOR_INDEPENDENT_REVIEW` (2026-12-11). Diseño documental: sin código
funcional, migraciones ejecutables, dependencias, despliegues ni cambios de interruptores, pedidos o entornos.

**Historial del documento.**
- 2026-12-11, versión preliminar (`F19_C3_DESIGN_READY_FOR_REVIEW`).
- Revisión preliminar de ChatGPT: `F19_C3_DESIGN_REFINEMENTS_REQUIRED`.
- 2026-12-11, esta consolidación: decisiones del operador DP-1…DP-4 y los nueve ajustes pedidos (§0).

**Baseline.** Rama funcional `codex/t7-f19-c-acceso-invitado` = `63caa546`. TESTING = `100a1e63` (CI 153/153, 79
migraciones, OFF/OFF). Production = `35c3b2d8`, intacta. C1, C2, iconografía y F-ICO-1 cerrados.

**Autoridades que este documento no repite ni reabre.**
- [T7_F19_DISENO_PEDIDOS_INVITADO.md](T7_F19_DISENO_PEDIDOS_INVITADO.md): D1–D8.
- [T7_F19_C_DISENO_TECNICO.md](T7_F19_C_DISENO_TECNICO.md): P1–P6, §2.6 (orden global de bloqueo), §3, §5.3, §6, §7 y
  las condiciones de aceptación de §7.1.
- [T7_F19_C2_DISENO_TECNICO.md](T7_F19_C2_DISENO_TECNICO.md): D-C2-1…7. **D-C2-6:** el invitado no recibe ubicación
  ni mapa del repartidor.
- `FINDINGS.md`: F-T7-05, F-T7-06, F-T7-07 y F-T7-11.

Este documento detalla y, donde el código lo exige, corrige el §3 del diseño F19-C. Cada corrección se marca
**[ajuste]** con su motivo. Las que cambian estructuras ya diseñadas en F19-C (numeración de migraciones y
ubicación de la retención) quedaron aprobadas por el operador en DP-2 o se derivan de P1.

---

## 0. Decisiones del operador y ajustes aplicados

| Origen | Contenido | Dónde |
|---|---|---|
| **DP-1** aprobada | Validación estructural y reconstrucción segura de PDF en proceso aislado. Evaluar una biblioteca mantenida, los límites de recursos y la ausencia de contenido activo en el resultado. No instalar todavía | §3.4, §3.5 |
| **DP-2** aprobada | Tabla genérica de retención en M80 | §3.11, §6.1 |
| **DP-3** aprobada | Conservar sólo las evidencias necesarias ante reclamos vigentes, incluso al eliminar una cuenta. Acceso restringido, auditado y con vencimiento | §3.11, §3.12 |
| **DP-4** | No se autoriza interrumpir los adjuntos en Production. Evaluar desarrollo separado de A0 y A1 con publicación conjunta compatible | §2.1 (viable, sin interrupción en ningún entorno) |
| Ajuste 1 | Cutover y rollback sin volver a admitir adjuntos públicos | §2.2 |
| Ajuste 2 | `/api/upload` conserva sus otros usos; el chat no acepta URLs públicas nuevas por rutas antiguas ni clientes desactualizados | §2.2, §3.1 |
| Ajuste 3 | Proyecciones HTTP y realtime con campos permitidos explícitamente | §3.7 |
| Ajuste 4 | Retención de evidencias distinta de la autorización para acceder a ellas | §3.12 |
| Ajuste 5 | Pedidos abiertos durante mucho tiempo sin almacenamiento indefinido | §3.11 |
| Ajuste 6 | Borrado de cuenta, cleanup, reclamos, P5 y C7 conciliados, sin pérdida irreversible de evidencias protegidas | §3.11, §3.13 |
| Ajuste 7 | Pérdida de firmas digitales y legibilidad de los PDF reconstruidos; sin prometer seguridad absoluta | §3.4 |
| Ajuste 8 | Pruebas de compatibilidad y presupuestos medibles de CPU, RAM y concurrencia; estimaciones separadas de mediciones | §3.6, §8.3 |
| Ajuste 9 | Se mantiene A0 → A1 → B → C → D y las migraciones agrupadas por dependencia real | §2 |

---

## 1. Inventario real del código (leído en `63caa546`)

### 1.1 Adjuntos: productores

| Productor | Camino actual | Almacenamiento | Problemas |
|---|---|---|---|
| Cliente y dueño (chat cliente↔negocio) | `chat-view.tsx` sube a `POST /api/upload?actorFamily=…` (categoría `chat`), recibe la URL y la manda a `POST /api/chat/mensajes/[pedidoId]` como `imagenUrl`/`archivoUrl` | `subida-imagen.guardarArchivo` → Cloudinary `upload` (**entrega pública**) en `chat/<pedidoId>`; disco local sólo en desarrollo | F-T7-07: la URL pública llega al navegador y al payload realtime. Dos pasos sin vínculo: un archivo subido y nunca enviado queda huérfano (equivalente a F-T7-06). Sin idempotencia. El POST revalida el pedido fuera de la transacción y no bloquea la fila (patrón F-T7-11) |
| PyR desde Terminal Operativa | `POST /api/operaciones/pyr/mensajes/[pedidoId]/adjunto` → `pyr-adjunto.ts` | Igual (`guardarArchivo`, pública) | F-T7-05 (sin idempotencia), F-T7-06 (sube antes del bloqueo), F-T7-07 |
| PyR desde cuenta personal | `POST /api/operativo/pyr/pedidos/[id]/mensajes/adjunto` → `pyr-adjunto.ts` | Igual | Los mismos, más F-T7-11 |
| Compartir comprobante (cliente, negocio y Terminal) | `share-target-flow.tsx` → `/api/upload` y luego el POST de mensajes de cada familia | Igual | Exige cuenta o Terminal: el invitado no puede usarlo |
| Evidencia de moderación de reseñas (no es chat) | `review-moderation-evidence*` | `private-evidence-storage`: Cloudinary `raw` + `authenticated`, prefijo `review-moderation/` | Modelo a reutilizar |

**Validación de contenido existente.** `subida-imagen.firmaValida` y `review-moderation-evidence-file` comprueban
sólo los primeros bytes (JPEG, PNG, WebP y `%PDF-`). No se decodifica la imagen, no se analiza el PDF, no se
recodifica y no hay límite de píxeles.

**`sharp`.** Está en `package.json` (`^0.34.3`), pero **ningún archivo de `src/` lo importa hoy**. No está
verificado que funcione bajo Bun en Railway (`bun .next/standalone/server.js`, salida `standalone`).

**PDF.** No hay ninguna biblioteca de análisis de PDF instalada.

### 1.2 Adjuntos: consumidores y descargas

| Consumidor | Cómo obtiene el archivo |
|---|---|
| `chat-view.tsx` (cliente y dueño) | Recibe `imagenUrl`/`archivoUrl` en `GET /api/chat/mensajes/[pedidoId]` y en el evento `chat.message.created`, y los usa directamente como `src` o enlace (**URL pública en el navegador**) |
| `GET /api/chat/conversaciones` | Selecciona `imagenUrl`/`archivoUrl` sólo para derivar la vista previa (`"📷 Imagen"`/`"📄 …"`) |
| `chat-store` | Vista previa de texto (contrato de API conservado) |
| Terminal y personal PyR | `toAdjuntoDTO` sin URL. Descarga por `GET …/[messageId]/adjunto`: autoriza, revalida la URL guardada (`validateChatImageUrl`/`validateChatPdfUrl`) y la entrega con `chat-adjunto-stream.resolveAdjuntoBytes`, con `fetch(…, { redirect: "error" })` e `inline` **también para PDF** |
| Push | Sólo texto de vista previa; ningún adjunto |
| Realtime | El POST de mensajes de la cuenta publica `chat.message.created` con `payload: { ...mensaje, … }`, **que incluye `imagenUrl`/`archivoUrl` y cualquier columna futura**. Las rutas PyR no publican realtime |

**Almacenamiento privado existente** (`private-evidence-storage.ts`):
- `put` con `overwrite: false` y verificación de `public_id`;
- `get` con `private_download_url` de 60 s generada en el servidor, pero **`fetch(…, { redirect: "follow" })`**,
  sin límite de tamaño, sin timeout y sin verificar la integridad;
- `delete` con `invalidate: true`; acepta `ok` y `not found`;
- `getPrivateEvidenceStorage()` lanza `PrivateEvidenceStorageNotConfiguredError` si falta alguno de los tres nombres
  `PRIVATE_EVIDENCE_CLOUDINARY_*`.

### 1.3 Adjuntos: limpieza y borrado de cuenta

| Mecanismo | Comportamiento actual |
|---|---|
| `GET/POST /api/chat/cleanup` (cron con `CLEANUP_SECRET`) | Paso 0: procesa el outbox. Paso 1: mensajes con `fecha` anterior a **10 días**, con URL, **sin importar el estado del pedido ni reclamos**, y sin `take`. Paso 2: en una transacción encola los jobs, borra los punteros y suma `chatRevision`. Paso 3: borra en el proveedor. **Paso 4: elimina los mensajes con `texto = ""` y sin URL** |
| `ChatAttachmentDeletionJob` | Outbox único `(provider, resourceType, identifier)`. `provider` ∈ `cloudinary`, `local`. Usa el cliente Cloudinary **público**. Reintenta **sin tope** de intentos y sin `SKIP LOCKED` (es idempotente) |
| Borrado de cuenta (`client-account-deletion.ts`) | En la misma transacción: encola el borrado de los adjuntos de la cuenta y, en sus mensajes `remitente = "cliente"`, fija `clienteId = null`, **reemplaza el texto por «Mensaje no disponible»** y limpia los punteros. Irreversible e independiente de cualquier reclamo |

**Consecuencias directas para C3** (verificadas en el código):
- **R-01.** El paso 4 borraría todo mensaje de adjunto privado sin texto, porque sus columnas de URL quedan nulas.
- **R-02.** El borrado de 10 días y el borrado de cuenta son irreversibles y no consultan reclamos. La retención
  debe existir **antes** de cualquier borrado nuevo y alcanzar también al borrado de cuenta (DP-3).

### 1.4 Acciones del comprador

`PUT /api/cliente/pedidos/[id]` (`action: "cancelar" | "confirmar"`) contiene la lógica **en la ruta**:

- **Cancelar.**
  - Estados `recibido`, `confirmado` y `aceptado`.
  - Tolerancia `negocio.toleranciaCancelacion` (5 min por defecto; 0 = no cancelable), evaluada antes de la
    transacción con `Date.now()`.
  - Transacción:
    1. relectura;
    2. CAS `updateMany` con `{ id, clienteId, estado ∈ cancelables }`;
    3. `aplicarEfectosCancelacion(tx, { motivo: "CANCELADO_CLIENTE" })`: reversión única de deuda
       (`revertirTarifaSiCorresponde`, Seguridad-2C.1) y liberación de reservas ACTIVA (R3A).
  - `DeudaReversionError` revierte todo.
  - Después del commit: push al negocio y `notifyOperationsOrderCancelled`.
- **Confirmar.**
  - Estados `listo_para_retirar` y `en_camino`.
  - Transacción:
    1. CAS con `{ clienteConfirmaRecibido: false, estado ∈ confirmables }`;
    2. incremento condicional de `negocio.deudaTarifa` (Seguridad-2B, `DebtLimitExceededError` revierte la
       confirmación);
    3. alerta de deuda a SuperAdmin si cruza el 80 %.
  - Después del commit: push al negocio y a los repartidores, y pedido de reseña diferido (sólo con `clienteId`).

**Orden de bloqueo efectivo:** fila `pedidos` (CAS) → fila `negocios` (deuda) → reservas y stock. Coincide con el
cierre por el negocio. `repartidor/ubicacion` toma `negocios FOR SHARE` antes de actualizar `pedidos`, pero sólo en
`en_camino`, que no se solapa con los estados cancelables (sin inversión sobre la misma fila).

### 1.5 Chat, no leídos y revisión

- **Acceso actual.** `verifyChatAccess` (cuenta `cliente` por `clienteId`, `negocio` por `negocioId`, nunca mesa). El
  dueño **ya puede leer y escribir** en pedidos invitados; la Terminal y el personal PyR también (filtran negocio, no
  mesa y estados activos, no `clienteId`).
- **Enmascarado.** `sanitizeDeletedClientChatMessageForRead` reemplaza todo mensaje `remitente = "cliente"` con
  `clienteId = null`. Hoy **ocultaría todo mensaje invitado**, también al negocio.
- **Cierre.** POST rechaza `entregado` y `cancelado` (sólo lectura tras el cierre). PyR escribe sólo en estados
  activos.
- **Revisión.** `Pedido.chatRevision` se incrementa en la transacción de cada escritura. El GET acepta
  `knownRevision` y responde `unchanged` si coincide (P2-T04 MODEL_R).
- **Lectura.** El GET marca `leido = true` los mensajes del otro lado y suma la revisión en la misma transacción.
  `leido` es un único booleano por mensaje (lectura por lado, no por sesión).
- **No leídos.** `GET /api/chat/no-leidos` sólo para cuentas: cuenta `remitente ∈ {vendedor, repartidor}` con
  `leido = false` en pedidos no terminales.
- **Sondeo y realtime de la cuenta.** Realtime más una resincronización de seguridad cada 90 s
  (`chat-history-resync`); no leídos cada 15 s visible; lista de conversaciones cada 10 s con la hoja abierta.
- **Sondeo invitado de C2** (`use-pedidos-invitado.ts`): resumen cada 30 s con activos, y lista y detalle cada 15 s
  visibles. Sin realtime.

### 1.6 Resolver invitado y orden de bloqueo existente

- **Lectura.** `resolverAccesoPedidoInvitado` y `pedidoAccesibleInvitado` (C1): vínculo `PedidoInvitado`, permiso sin
  revocar de la credencial de la cookie, sesión no revocada y ventana de 30 días. No leen la cookie de cuenta.
- **Escritura de C2.** `marcarEstadoRevisadoInvitado` bloquea `pedidos FOR SHARE` → `sesiones_invitado FOR SHARE` →
  CAS sobre `accesos_pedido_invitado`, compatible con §2.6 de F19-C
  (`Pedido` → `PedidoInvitado` → `clave` → `sesión` → `permiso`).
- **Checkout F19-B.** Bloquea la sesión (`bloquearSesionInvitadoParaCompra`) antes de **crear** el pedido. No compite
  con acciones sobre pedidos existentes.
- **Cierre de sesión.** `revocarSesionInvitado` actualiza la sesión sin bloquear pedidos.

---

## 2. Subdivisión, publicación y cutover

| Subfase | Alcance | Depende de | Migración |
|---|---|---|---|
| **C3-A0 · Compatibilidad** | Proyecciones con campos permitidos (§3.7) para todas las familias y el realtime; descarga por proxy de adjuntos privados y heredados; el chat deja de aceptar URLs; `/api/upload` deja de aceptar sólo la categoría `chat`; corrección de `private-evidence-storage.get` | C2 | **M80** |
| **C3-A1 · Autoridad privada** | Subida privada única para cuenta, dueño, Terminal y PyR personal; procesador aislado; idempotencia; cuotas; huérfanos; retención y acceso a evidencias; ajustes de cleanup y borrado de cuenta | C3-A0 | — (usa M80) |
| **C3-B · Acciones del invitado** | Núcleos compartidos de cancelar y confirmar; rutas invitadas; botones en el detalle invitado | C2 (independiente de A) | — |
| **C3-C · Chat del invitado** | `autorInvitado`, enmascarado corregido, lectura y escritura, no leídos, adjuntos bidireccionales y compartir comprobante | C3-A1 | **M81** |
| **C3-D · Integración y certificación** | Ajustes visuales finales, matriz manual focalizada completa y certificación conjunta | A, B y C | — |

**Orden: A0 → A1 → B → C → D** (ajuste 9).
- **A primero:** F-T7-07 es deuda de privacidad de prioridad alta (operador, 2026-12-02) y afecta hoy a las cuentas;
  C depende de A1.
- **B en tercer lugar:** no depende de A ni tiene migración. Una única rama funcional activa obliga a elegir, y A
  tiene más prioridad.
- **C en cuarto lugar:** necesita A1, la corrección del enmascarado y M81.
- **D al final:** certificación conjunta sin repetir lo ya certificado en cada subfase.

**Migraciones agrupadas por dependencia real** (P1, ajuste 9):
- **M80** = adjuntos privados y retención: la necesitan juntas A0 (proyección y descarga) y A1 (subida, retención).
- **M81** = autoría invitada e idempotencia de mensajes: sólo la necesita C.
- **[ajuste]** El §6 de F19-C agrupaba las dos en la 80. Con A antes que C, P1 («no se incorporan estructuras antes
  de tiempo») lleva a dividirlas. Las migraciones de C5, C6 y C7 pasan a 82, 83 y 84, con el mismo contenido salvo
  la retención, que C7 toma de M80 (DP-2).

### 2.1 Desarrollo separado y publicación conjunta de A0 y A1 (DP-4)

**Resultado de la evaluación: viable y sin interrupción de adjuntos en ningún entorno.**

| Aspecto | Diseño |
|---|---|
| Desarrollo | A0 y A1 son **dos commits** (o dos grupos de commits) en la rama funcional, cada uno con su CI completo y su revisión de ChatGPT |
| Por qué separados | A0 cambia contratos de lectura de todos los actores; A1 agrega el procesamiento de archivos. Revisarlos por separado reduce el diff de cada revisión |
| Promoción | **A0 nunca se promueve solo.** `testing-codex` recibe por fast-forward la punta de A1, que contiene A0. La certificación en TESTING cubre los dos |
| Production | Recibe por fast-forward exactamente ese SHA certificado (A0+A1), como exige `DEVELOPMENT_WORKFLOW.md` |
| Por qué no publicar A0 solo | A0 solo sin subidas sería una interrupción. A0 solo **conservando** la subida pública evitaría la interrupción, pero dejaría una versión publicada capaz de volver a crear adjuntos públicos, y un rollback de A1 caería en ella. La publicación conjunta elimina las dos cosas |

### 2.2 Protocolo de cutover y rollback (ajustes 1 y 2)

**Invariante del cutover.** Desde el SHA A0+A1, ningún código publicado puede crear adjuntos de chat públicos, y
ningún adjunto privado deja de ser accesible para quien tiene permiso.

**Antes del despliegue** (en cada entorno, sólo lectura):
1. Comprobar **por nombre** que existen los tres nombres `PRIVATE_EVIDENCE_CLOUDINARY_*`. Nunca se leen sus valores.
   Si falta alguno, el despliegue no se hace.
2. Respaldo con el procedimiento de M79 y verificación de su suma, sin leer el contenido.
3. Conteo de `chat_mensajes` con `imagenUrl` o `archivoUrl` no nulos (línea base de heredados).

**Despliegue:**
1. M80 se aplica con el mecanismo vigente del despliegue (el mismo que aplicó M79), antes de que la versión nueva
   atienda solicitudes. Es aditiva: la versión anterior sigue funcionando sobre el esquema nuevo mientras convivan.
2. **Superposición de versiones.** Durante el reemplazo de instancias, la versión anterior puede atender unos
   instantes y crear algún adjunto público más. Se trata como heredado (§3.10). Se registra la hora del fin del
   despliegue (`T_cutover`).
3. **Clientes desactualizados** (PWA con el bundle anterior en caché), con respuesta uniforme `410`
   `ADJUNTO_CHAT_ACTUALIZAR_APP` y el texto «Actualizá la app para enviar archivos»:
   - `POST /api/upload` con categoría `chat` → `410`; **las demás categorías no cambian** (fotos de productos,
     logos, comprobantes de otros módulos y cualquier uso legítimo existente);
   - `POST /api/chat/mensajes/[pedidoId]` con `imagenUrl`, `archivoUrl`, `archivoNombre` o `archivoTipo` en el
     cuerpo → `410`, sin crear el mensaje, aunque traiga texto. El cliente nuevo nunca manda esos campos;
   - el mismo rechazo en cualquier otra ruta de escritura de chat que hoy acepte URLs;
   - el texto sin esos campos sigue funcionando en los clientes viejos.
4. Ninguna ruta acepta una URL como adjunto desde el cutover: el único camino de entrada es el archivo
   (`multipart/form-data`) hacia la autoridad privada.

**Verificación posterior** (sólo lectura):
- Conteo de mensajes con `imagenUrl`/`archivoUrl` creados después de `T_cutover` + 5 min: debe ser **0**.
- Ninguna respuesta ni evento con URL de almacenamiento (inspección de red del navegador en la matriz manual).
- Logs sin errores nuevos y conteo de rechazos `410` (clientes viejos), sin datos personales.

**Rollback.**

| Situación | Acción |
|---|---|
| Falla el almacenamiento privado o el procesador | Sin rollback: el diseño **falla cerrado**. Las subidas responden `503` y el texto sigue funcionando. No existe ningún camino de respaldo público en el código. Se corrige hacia adelante |
| Defecto en A0+A1 | Corrección hacia adelante sobre la rama funcional, con el ciclo normal |
| Rollback a un SHA anterior al cutover | **Prohibido** en TESTING y Production una vez publicado A0+A1, porque volvería a crear adjuntos públicos. El SHA A0+A1 queda registrado como **piso de rollback** en `GIT_DEPLOY_HISTORY.md` y `CODEX_REPORT.md`. El botón de rollback de Railway no se usa por debajo del piso |
| Si igualmente ocurriera (error humano o catástrofe) | Los datos no se pierden: la versión vieja no ve `adjuntos_chat`, así que los adjuntos privados quedan invisibles pero intactos; su cleanup intentaría borrar mensajes sin texto ni URL y la FK `RESTRICT` de `adjuntos_chat.mensajeId` hace fallar ese paso. Se vuelve al piso de inmediato con autorización del operador y se cuentan los públicos creados en la ventana |

**Pisos de las subfases siguientes:**
- **B:** sin piso propio. Volver a A deja sin acciones invitadas y no pierde datos.
- **C:** se entrega en dos commits, **C-lectura** (M81, máscara de §5.2, proyección con `autorInvitado`) y
  **C-escritura** (rutas invitadas de envío). Pueden promoverse juntos. Volver por debajo de C dejaría los mensajes
  invitados enmascarados para el negocio (sólo visual, reversible al redesplegar, sin pérdida de datos). Por eso
  requiere autorización del operador como emergencia; la vía normal es corregir hacia adelante.

---

## 3. C3-A · Autoridad privada única de adjuntos

### 3.1 Módulos y actores

| Módulo | Responsabilidad | Reutiliza |
|---|---|---|
| `src/lib/adjuntos-chat/almacen.ts` | `put`, `get` y `delete` privados con prefijo `chat-adjuntos/` | `private-evidence-storage` (se generaliza el prefijo y se corrige `get`, §3.8) y `private-evidence-storage-runtime` (mismos nombres de configuración) |
| `src/lib/adjuntos-chat/procesador/` | Proceso aislado que valida y neutraliza imágenes y PDF (§3.3–§3.5) | `sharp` (ya en dependencias) y la biblioteca de PDF que resulte de DP-1 |
| `src/lib/adjuntos-chat/autoridad.ts` | Registro, cuotas, idempotencia, vinculación y descarte | `ChatAttachmentDeletionJob`, `chatRevision` y el resolver de cada actor |
| `src/lib/adjuntos-chat/proyeccion.ts` | Proyecciones con campos permitidos (§3.7) | `sanitizeDeletedClientChatMessageForRead` |
| `src/lib/adjuntos-chat/entrega.ts` | Obtención segura y cabeceras de descarga | `chat-adjunto-stream` (se generaliza a bytes ya obtenidos; PDF pasa a `attachment`) |
| `src/lib/adjuntos-chat/destino.ts` | Regla única de conservación y borrado (§3.13) | — |

**Actores y autoridades** (cada ruta decide quién; la autoridad decide qué y cómo):

| Actor | Ruta de subida (nueva o adaptada) | Autorización existente |
|---|---|---|
| Cuenta cliente | `POST /api/chat/mensajes/[pedidoId]/adjunto` | `validateSession` + `verifyChatAccess` |
| Dueño | Misma ruta, familia `negocio` | Ídem |
| Terminal PyR | `POST /api/operaciones/pyr/mensajes/[pedidoId]/adjunto` (adaptada) | `requireOperacionesScope(…, "pyr.mensajes.responder")` |
| Personal PyR | `POST /api/operativo/pyr/pedidos/[id]/mensajes/adjunto` (adaptada) | `resolveOperativoAreaForSlug(…, "pyr")` |
| Invitado (C3-C) | `POST /api/invitado/pedidos/[id]/chat/adjunto` | Resolver de C1, revalidado en la transacción |

**`/api/upload`:** sólo la categoría `chat` responde `410` desde A0 (§2.2). Las demás categorías, sus validaciones y
su almacenamiento no cambian, con una prueba de regresión por categoría.

### 3.2 Solicitud única y tamaños

- **Formato.** Un solo `multipart/form-data` por adjunto con `file`, `texto` opcional (máximo 2000 caracteres, mismo
  saneado y filtro de teléfonos) y `idempotencyKey` (UUID v4). El navegador ya no sube a una URL y luego la envía.
- **Antes de leer el cuerpo:**
  - `Content-Length` obligatorio y menor o igual a 10,5 MB; si no, 413 sin leer el cuerpo;
  - autorización preliminar (barata) para no procesar archivos de quien no tiene acceso.
- **Tamaños de entrada:** imagen hasta 10 MB y PDF hasta 5 MB, como hoy.
- **Tipo real.** Por bytes y por decodificación o análisis; el MIME y la extensión declarados nunca deciden.
- **Rechazados:** SVG, GIF, HEIC/HEIF, AVIF, TIFF, imágenes animadas o multipágina, y cualquier otro formato.

### 3.3 Imágenes

1. `sharp(bytes, { limitInputPixels: 25_000_000, failOn: "error", sequentialRead: true, animated: false })`.
2. `metadata()`:
   - formato ∈ {jpeg, png, webp};
   - `pages` ausente o 1;
   - ancho y alto ≤ 8000;
   - ancho × alto ≤ 25 MP.
   Si falla, 422 «Imagen no admitida» (sin detalle técnico).
3. `rotate()` (aplica la orientación EXIF) → `resize({ width: 2560, height: 2560, fit: "inside",
   withoutEnlargement: true })` → `jpeg({ quality: 82 })`, o `webp({ quality: 82 })` si el original tenía
   transparencia. **Sin `withMetadata()`:** se eliminan EXIF, GPS, XMP, IPTC y el perfil ICC (salida en sRGB).
4. Se guardan sólo los bytes resultantes y su `sha256`, más `ancho` y `alto` de salida.
5. **Prueba de neutralización:** se vuelve a leer `metadata()` del resultado y se exige que no tenga `exif`, `xmp`
   ni `iptc`. Si los tiene, se rechaza (defensa contra cambios de versión de `sharp`).

**Legibilidad:** 2560 px en el lado mayor y calidad 82 conservan legible un comprobante fotografiado o una captura
de pantalla. La matriz manual lo verifica con comprobantes reales de prueba.

### 3.4 PDF: validación estructural y reconstrucción (DP-1, ajuste 7)

**Rechazado por diseño:** buscar cadenas como `/JavaScript` en los bytes. No ve los flujos comprimidos, los objetos
en `ObjStm` ni los nombres ofuscados (`/J#61vaScript`) (§7.1 de F19-C).

**Diseño: analizar, decidir sobre el modelo de objetos y reconstruir por lista de permitidos.**

1. **Análisis completo** con un analizador de PDF real (biblioteca según §3.4.1).
   - Se rechaza si el archivo no se puede analizar, está cifrado (`/Encrypt`) o tiene más de 20 páginas o más de
     20 000 objetos indirectos.
   - Se rechaza si el anidamiento de diccionarios o arreglos pasa de 64 niveles o el xref no es coherente.
2. **Recorrido de todos los objetos indirectos**, incluidos los de `ObjStm`, con los nombres normalizados (escapes
   `#xx` resueltos).
   - Se decodifica cada flujo con filtros `FlateDecode`, `ASCIIHexDecode`, `ASCII85Decode`, `LZWDecode` y
     `RunLengthDecode`, con un **presupuesto acumulado de 50 MB descomprimidos** (anti-bomba).
   - Pasar el presupuesto o encontrar un filtro desconocido en un flujo que no sea imagen es rechazo.
   - Las imágenes (`DCTDecode`, `JPXDecode`, `CCITTFaxDecode`, `JBIG2Decode`) no se decodifican, pero cuentan su
     tamaño.
3. **Rechazo** si aparece en cualquier diccionario:
   - `/JS` o `/JavaScript`;
   - `/Launch`, `/SubmitForm`, `/ImportData`, `/GoToE` o `/GoToR`;
   - `/RichMedia`, `/EmbeddedFile`, `/EmbeddedFiles`, `/FileAttachment` o `/XFA`;
   - `/OpenAction` o `/AA` con una acción distinta de `/GoTo` interna.
4. **Reconstrucción.** Documento nuevo con **sólo las páginas copiadas**.
   - Se copian intactos los flujos de contenido y los recursos de cada página (fuentes, imágenes, `XObject`,
     espacios de color), que son los que dan la legibilidad.
   - Sin catálogo heredado: se descartan `OpenAction`, `AA`, `Names`, `AcroForm`, `Outlines` y `Metadata`.
   - En cada página se eliminan `/AA` y toda anotación que no sea `Link` con acción `/URI` http(s) o `/GoTo`
     interna. Los formularios y widgets se pierden; un comprobante no los necesita.
   - Se guarda el resultado reconstruido; el original no se conserva.
5. **Confirmación.** Se vuelve a analizar el resultado con los pasos 1–3 y se exige que no quede ningún elemento de
   la lista del paso 3 (ausencia de contenido activo verificada sobre el resultado, no supuesta). Si falla, se
   rechaza.

**Rechazo para el usuario:** «No pudimos procesar este PDF. Enviá una captura de pantalla del comprobante.»

**Firmas digitales.**
- Una firma PDF cubre rangos de bytes del archivo original. Cualquier reconstrucción la invalida, y además se
  descartan los campos `/Sig` del `AcroForm`.
- **Consecuencia aceptada y comunicada:** el PDF que recibe la otra parte conserva el contenido visible, pero **no
  la validez de la firma**. En el chat se informa «Copia del comprobante, sin firma digital».
- Si un reclamo necesitara el original firmado, se pide fuera del chat por soporte. DeliGO no conserva el original
  porque contiene precisamente el contenido no neutralizado.

**Lo que la reconstrucción no garantiza** (sin promesa de seguridad absoluta):
- Reduce la superficie de ataque al quitar acciones, scripts, adjuntos embebidos, formularios y anotaciones
  activas.
- **No** elimina vulnerabilidades del visor del usuario en el procesamiento de fuentes, imágenes o flujos de
  contenido, que se copian tal cual para conservar la legibilidad.
- Mitigaciones adicionales:
  - el PDF se entrega siempre como `attachment` con `nosniff` y `CSP sandbox`;
  - DeliGO nunca lo muestra dentro de su origen;
  - el visor es el del dispositivo del destinatario.
- La validación no es antivirus ni análisis de contenido engañoso (por ejemplo, un comprobante falso). La veracidad
  del comprobante la evalúa el negocio, como hoy.

#### 3.4.1 Evaluación de biblioteca (DP-1, sin instalar)

**Criterios** (todos obligatorios):
1. Mantenimiento activo (versiones recientes y correcciones de seguridad atendidas).
2. Licencia compatible con un producto comercial cerrado (MIT, Apache-2.0, BSD).
3. Acceso al modelo de objetos completo (objetos indirectos, `ObjStm`, decodificación de flujos con límite) y
   escritura de un documento nuevo con páginas copiadas.
4. Comportamiento ante archivos malformados: error controlado, sin cuelgues ni consumo desbocado, comprobado con un
   corpus de fuzzing.
5. Funciona bajo Bun en el proceso aislado y en la imagen de Railway.
6. Tamaño y dependencias transitivas acotados (revisión de `bun.lock`).

**Candidatas a evaluar** (el estado de mantenimiento y licencia se verifica en la evaluación, no se da por sabido):

| Candidata | Tipo | A verificar |
|---|---|---|
| `pdf-lib` | JavaScript puro, análisis y escritura | Su última versión publicada es antigua; si no tiene mantenimiento activo, no cumple el criterio 1 |
| Forks mantenidos de `pdf-lib` (por ejemplo `@cantoo/pdf-lib`) | Ídem | Actividad, licencia y cobertura de `ObjStm` |
| `pdfjs-dist` (Mozilla) | Analizador sin escritura | Útil para el nuevo análisis del resultado y las pruebas de legibilidad (extracción de texto); no reconstruye |
| `qpdf` | Binario nativo | Validación estructural fuerte, pero exige cambiar la construcción de la imagen de Railway |
| MuPDF (WASM) | Nativo compilado | Licencia AGPL o comercial: en principio no cumple el criterio 2 |

**Regla de decisión:**
- Si una biblioteca JavaScript cumple los seis criterios en la prueba técnica inicial de A1, se propone al operador
  para instalarla, con su versión exacta.
- Si ninguna cumple, se presentan dos opciones con su costo: `qpdf` (cambio en la construcción de Railway) o sólo
  imágenes en C3, con PDF diferido. Las dos requieren una decisión nueva del operador.

### 3.5 Proceso aislado de procesamiento (DP-1)

- **Aislamiento:** imágenes y PDF se procesan en **procesos hijos** (no en hilos del servidor), así un fallo nativo
  de `libvips` o del analizador termina el hijo y no el servidor.
- **Pool:** 2 procesos por réplica, de larga vida, reciclados cada 200 trabajos o al superar el límite de memoria.
  Cola de 4. Con la cola llena: 503 `ADJUNTO_OCUPADO` con `Retry-After: 5`.
- **Límites por trabajo:**
  - tiempo de 15 s para imagen y 10 s para PDF; al vencer, `SIGKILL` del hijo y se recrea;
  - memoria: el padre vigila el RSS del hijo (`/proc/<pid>/status` en Linux) y lo termina si supera el presupuesto
    de §3.6.
- **Sin acceso a secretos:** el hijo se crea con un entorno **vacío** salvo `PATH` (ninguna variable del servidor) y
  sólo recibe los bytes por `stdin`; devuelve el resultado y metadatos por `stdout`. No tiene credenciales del
  almacenamiento: sube el padre.
- **Red:** el código del hijo no hace llamadas de red. Railway no ofrece aislamiento de red por proceso, así que es
  una propiedad del código, verificada por prueba estática, no un bloqueo del sistema operativo. Se declara.
- **`sharp`** dentro del hijo: `sharp.cache(false)` y `sharp.concurrency(1)`.

### 3.6 Presupuestos de recursos (ajuste 8)

**Ningún valor de esta tabla está medido.** Son estimaciones y objetivos a verificar con el protocolo de §8.3; la
columna «Estado» cambia a «medido» sólo con evidencia registrada.

| Métrica | Presupuesto objetivo | Base de la estimación | Estado |
|---|---|---|---|
| RSS máximo de un hijo procesando una imagen de 12 MP | ≤ 300 MB | Decodificación con reducción al cargar de `libvips` | Estimación, a medir |
| RSS máximo de un hijo procesando un PDF de 5 MB | ≤ 300 MB, con el presupuesto de descompresión de 50 MB | Tamaño de entrada más objetos en memoria | Estimación, a medir |
| RSS adicional por réplica con el pool lleno | ≤ 650 MB (2 hijos más su base) | Suma de los anteriores | Estimación, a medir |
| CPU por imagen de 12 MP (p95) | ≤ 1,5 s | Recodificación JPEG de 2560 px | Estimación, a medir |
| CPU por PDF de 5 MB (p95) | ≤ 2 s | Análisis y reescritura | Estimación, a medir |
| Latencia total de una subida (p95, sin la red del usuario) | ≤ 5 s | Procesamiento + `put` + transacciones | Estimación, a medir |
| Concurrencia | 2 en proceso y 4 en cola por réplica | Proteger el servidor de chat y pedidos | Valor de diseño |
| Memoria base del servicio sin adjuntos | Línea base | Métricas de Railway antes de A1 | A medir |

**Regla de ajuste:** si la medición supera un presupuesto, se baja el pool a 1 o se reducen los límites de entrada
antes de certificar. Nunca se suben sin evidencia y sin informarlo.

### 3.7 Proyecciones con campos permitidos (ajuste 3)

**Regla.** Ninguna respuesta HTTP ni evento realtime de chat se arma con `...mensaje`, `...fila` ni con el
resultado de Prisma sin filtrar. Cada audiencia tiene una función que **construye** el objeto campo por campo:

| Campo | Cuenta cliente | Negocio y PyR | Invitado (C) | Evento realtime |
|---|---|---|---|---|
| `id`, `pedidoId`, `remitente`, `texto`, `fecha`, `leido` | Sí | Sí | Sí | Sí |
| `autorInvitado` (desde C-lectura) | Sí | Sí | Sí | Sí |
| `adjunto: { id, tipo, nombre, bytes, ancho?, alto?, disponible }` | Sí | Sí | Sí | Sí |
| `clienteId` | Sólo si un consumidor actual lo usa (se confirma en A0); si no, se excluye | No | No | No |
| `imagenUrl`, `archivoUrl`, `storageKey`, `sha256`, `autorRef`, `claveIdempotencia`, ids de sesión, terminal o empleado | **Nunca** | **Nunca** | **Nunca** | **Nunca** |

**Puntos de proyección inventariados** (todos pasan por estas funciones):
- `GET` y respuesta del `POST` de `/api/chat/mensajes/[pedidoId]`;
- evento `chat.message.created`: el tipo `ChatMessageCreatedPayload` se reduce a los campos de la tabla;
- evento `chat.messages.read` (sólo ids y revisión);
- `GET /api/chat/conversaciones` (vista previa calculada a partir de la proyección, sin seleccionar URLs);
- `GET` y respuestas de las rutas PyR de Terminal y personal;
- rutas invitadas (C);
- push y notificaciones: sólo texto de vista previa, como hoy.

**Enmascarado:** la proyección aplica primero `sanitizeDeletedClientChatMessageForRead` (§5.2); un mensaje
enmascarado sale con `adjunto: null` en todas las audiencias.

**Pruebas:**
- de contrato por audiencia: el conjunto de claves serializadas es **exactamente** el permitido (no sólo «no
  contiene URL»);
- estática: ninguna ruta de chat ni publicador realtime usa *spread* del modelo;
- de que ninguna respuesta ni evento contiene `res.cloudinary.com`, `imagenUrl` ni `archivoUrl`.

### 3.8 Descarga

**Rutas** (una por familia, sin URL de almacenamiento):
- `GET /api/chat/mensajes/[pedidoId]/adjuntos/[adjuntoId]` (cuenta cliente y dueño);
- `GET /api/operaciones/pyr/mensajes/[pedidoId]/adjuntos/[adjuntoId]` (Terminal) y la equivalente de PyR personal;
  las rutas `…/[messageId]/adjunto` actuales se conservan como alias;
- `GET /api/invitado/pedidos/[id]/chat/adjuntos/[adjuntoId]` (C3-C);
- acceso de SuperAdmin a evidencias retenidas (§3.12).

**Heredados:** la proyección les da `id = "h_<mensajeId>"` y la misma ruta los resuelve con el validador de URL
existente.

**Pasos de cada descarga:**

1. Resolver el actor y el pedido con la autoridad de la familia (G1 de F19-C, en cada solicitud).
2. Comprobar que el adjunto pertenece a ese pedido, está `vinculado` y que el mensaje no está enmascarado.
3. Obtener los bytes:
   - `fetch(urlFirmada60s, { redirect: "manual", signal: AbortSignal.timeout(10_000) })`, sin cookies ni cabeceras
     del usuario;
   - **200:** se acepta;
   - **3xx:** se sigue **una sola vez** y sólo si `Location` es `https:`, el host es exactamente el del CDN del
     proveedor (allowlist fija, hoy `res.cloudinary.com`) y la ruta empieza por `/<cloudName>/`;
   - cualquier otra redirección, código o error: 503 genérico;
   - se lee con un tope igual a `bytes` del registro.
4. Verificar que `sha256(bytes) = sha256` registrado. Si no coincide, 503 genérico y aviso sin datos.
5. Responder con:
   - `Content-Type` del tipo validado;
   - `Content-Disposition: inline` para imágenes recodificadas y `attachment` para PDF, con el nombre saneado;
   - `X-Content-Type-Options: nosniff`;
   - `Cache-Control: private, no-store`;
   - `Cross-Origin-Resource-Policy: same-origin`;
   - `Content-Security-Policy: default-src 'none'; sandbox`.

**Redirección.** No está verificado si el endpoint de descarga de Cloudinary responde directo o con una redirección.
Se comprueba en TESTING al inicio de A1 (R-07). La regla «una redirección a un host fijo» cubre los dos casos sin
aceptar destinos arbitrarios. `private-evidence-storage.get` adopta la misma regla, con una prueba que demuestra que
deja de seguir redirecciones abiertas.

**Heredados** (URL pública guardada):
- La ruta los obtiene en el servidor con `chat-adjunto-stream` (`redirect: "error"`).
- Pasan a entregarse con `attachment` para PDF.
- Desde A0, **los navegadores dejan de recibir la URL**.
- El objeto **sigue siendo público** para quien ya tenga la URL, hasta que el cleanup lo borre o se migre a privado
  por una retención (§3.10).

### 3.9 Registro, idempotencia, cuotas y vinculación

**Identidad del autor.** Se guarda como `autorTipo` ∈ {`cliente`, `invitado`, `negocio`, `pyr_terminal`,
`pyr_personal`, `heredado`} y `autorRef`:

| `autorTipo` | `autorRef` |
|---|---|
| `cliente` | `clienteId` |
| `invitado` | id de la sesión invitada |
| `negocio` | `negocioId` |
| `pyr_terminal` | id de la terminal |
| `pyr_personal` | id del empleado o cuenta operativa |
| `heredado` | id del mensaje de origen (sólo migración por retención, §3.10) |

**Idempotencia atada al actor, al pedido y al contenido.**
- Clave única: `(pedidoId, autorTipo, autorRef, idempotencyKey)`.
- La fila guarda `sha256Origen` (de los bytes recibidos) y `sha256` (del resultado).
- **Misma clave con el mismo `sha256Origen`:** es el mismo envío y se reanuda (ver abajo).
- **Misma clave con otro contenido:** 409 `IDEMPOTENCIA_CONFLICTO`, sin efectos.
- Una clave de otro actor u otro pedido nunca coincide.

**Flujo** (cada transacción vuelve a leer después de bloquear):

| Paso | Dónde | Acción |
|---|---|---|
| 1 | Proceso aislado | Validar y neutralizar (§3.3–§3.5). Nada se guarda todavía |
| 2 | **T1** | Bloquear `pedidos` del pedido `FOR UPDATE`. Revalidar el actor (§3.9.1). Buscar la clave: si existe, reanudar según su estado. Si no, comprobar las cuotas (§3.9.2) e insertar la fila en `pendiente`, con `storageKey = chat-adjuntos/<id>` |
| 3 | Proveedor | `put` privado con `overwrite: false`. Si el objeto ya existe con esa clave (reintento), se acepta sólo si `bytes` coincide |
| 4 | **T2** | Bloquear `pedidos` del pedido `FOR UPDATE`. Revalidar el actor y el chat abierto. CAS `pendiente → vinculado` con `subidoEn` no nulo. Insertar `ChatMensaje` y `mensajeId`. `chatRevision + 1` |
| 5 | Después del commit | Evento realtime con la proyección (§3.7), push existente y respuesta con el mensaje |

**Reanudación por estado de la clave:**
- `vinculado`: devuelve el mismo mensaje (200).
- `pendiente` sin `subidoEn`: repite el paso 3 y luego el 4.
- `pendiente` con `subidoEn`: repite el paso 4.
- `descartado` o `eliminado`: 410 `ADJUNTO_VENCIDO`. El cliente genera una clave nueva.

Nunca se crean dos mensajes (resuelve **F-T7-05**).

**Fallos:**
- **`put` fallido:** la fila sigue `pendiente`; 503 `ADJUNTO_NO_DISPONIBLE`. El reintento con la misma clave es
  seguro.
- **T2 con permiso perdido o chat cerrado:** en la misma T2, la fila pasa a `descartado` y se encola su borrado. La
  respuesta es la uniforme de la familia (404 invitado o 403 cuenta). Nunca queda un objeto sin fila ni una fila sin
  borrado (resuelve **F-T7-06**).
- **Proceso caído entre los pasos 3 y 4:** la fila `pendiente` la recoge el barrido de huérfanos.

**Barrido de huérfanos** (dentro del cron de cleanup existente):
- Una transacción con `SELECT … WHERE estado = 'pendiente' AND creadoEn < now() - interval '1 hour'
  ORDER BY creadoEn LIMIT 256 FOR UPDATE SKIP LOCKED`.
- Pasa las filas a `descartado` y encola sus jobs (`provider = cloudinary_privado`, `resourceType = raw`,
  `identifier = storageKey`) en la misma transacción.

**Carreras resueltas:**

| Carrera | Resolución |
|---|---|
| Vinculación (T2) frente al barrido | Ambos bloquean la fila del adjunto: el barrido con `SKIP LOCKED` y T2 con el CAS que exige `pendiente`. Si gana el barrido, T2 no vincula y responde 410. Si gana T2, el barrido ya no la ve `pendiente` |
| `put` tardío después del borrado | El barrido sólo toma filas de más de 1 h y una solicitud dura como máximo 60 s. El job de borrado repite `destroy` si el objeto reaparece (idempotente) |
| Dos reintentos simultáneos con la misma clave | La clave única y el bloqueo del pedido en T1 y T2 serializan; el segundo ve la fila del primero y reanuda o devuelve el mismo mensaje |
| Revocación entre T1 y T2 | T2 revalida bajo bloqueo; el adjunto se descarta (no se repite el patrón F-T7-11) |
| Borrado de cuenta o retención durante el envío | El borrado de cuenta y la retención bloquean el mismo pedido (orden de §2.6); T2 los ve después del bloqueo |

#### 3.9.1 Revalidación transaccional del actor

Dentro de T1, T2 y cualquier otra escritura, siempre después de bloquear `pedidos` del pedido:

| Actor | Revalidación bajo bloqueo |
|---|---|
| Cuenta cliente | `pedido.clienteId = cliente`, cuenta no eliminada ni bloqueada, no mesa |
| Dueño | `pedido.negocioId = negocio`, no mesa |
| Terminal PyR | Terminal activa con el scope y del negocio del pedido (lectura en la misma transacción) |
| Personal PyR | Empleado o cuenta activa con el área `pyr` en el negocio (lectura en la misma transacción; cierra F-T7-11 para adjuntos) |
| Invitado | `sesiones_invitado FOR SHARE` → `accesos_pedido_invitado` sin revocar, de esa sesión, dentro de la ventana (§2.6) |

**Chat abierto para escribir:** el estado no es terminal (`entregado`/`cancelado`); para PyR, los estados activos
vigentes.

#### 3.9.2 Cuotas durables y atómicas

Se cuentan sobre las filas de `adjuntos_chat` (pendientes incluidos) **bajo el bloqueo del pedido** en T1. Las
filas son la fuente, así que el conteo es atómico entre réplicas.

| Ámbito | Invitado | Cuenta cliente | Negocio, Terminal y personal |
|---|---|---|---|
| Por autor y pedido | 5 por minuto, 20 por día | 5 por minuto, 30 por día | 10 por minuto, 60 por día |
| Por sesión o cuenta, todos los pedidos | 40 por día (bloqueo de `sesiones_invitado FOR UPDATE` después de `pedidos`, orden de §2.6) | 60 por día (conteo bajo el bloqueo del pedido) | — |
| Total del pedido | 50 MB y 60 adjuntos | ídem | ídem |

Los valores son pilotos y F19-D los calibra. El limitador en memoria por IP se conserva como capa blanda, nunca
como identidad (F-T7-22).

### 3.10 Fallos del proveedor, configuración ausente y adjuntos heredados

- **Sin configuración privada** (`PrivateEvidenceStorageNotConfiguredError`): subidas y descargas responden 503
  `ADJUNTO_NO_DISPONIBLE`; el texto sigue funcionando y el arranque no falla. Nunca hay respaldo público.
- **`get` fallido:** 503 sin URL alternativa.
- **`delete` fallido:** el job reintenta.
  - **[ajuste]** Tope de 20 intentos con espera creciente (`lastAttemptAt`). Al alcanzarlo, el job queda marcado y
    se cuenta en la respuesta del cron (observable, sin datos). Hoy reintenta sin tope.
  - Los jobs `cloudinary_privado` se ejecutan con el `delete` del almacén privado, nunca con el cliente público.

**Adjuntos heredados (URL públicas):**
- Siguen visibles por proxy (§3.8) y el cleanup de 10 días por mensaje los borra como hoy.
- **[ajuste] Migración a privado por retención.** Cuando SuperAdmin crea una retención sobre un pedido con
  heredados, en la misma acción el servidor:
  1. los obtiene con `chat-adjunto-stream`;
  2. los guarda en el almacén privado **sin recodificar** (son evidencia), con fila `autorTipo = heredado`, estado
     `vinculado` y el `sha256` de los bytes originales;
  3. limpia `imagenUrl`/`archivoUrl` del mensaje y encola el borrado del objeto público.
  Si la obtención falla, la retención se crea igual y el heredado sigue público y retenido (residual declarado
  hasta reintentar).
- **F-T7-07:**
  - Queda resuelto para todo adjunto nuevo desde el cutover.
  - **No se declara resuelto para los públicos históricos** mientras alguno siga accesible por su URL. Como el
    cleanup borra los heredados a los 10 días y los retenidos se migran a privado, se espera conteo cero unos 10
    días después del cutover. Se cierra **sólo** con una consulta de sólo lectura que dé cero mensajes con
    `imagenUrl`/`archivoUrl` no nulos y cero jobs públicos pendientes.

### 3.11 Retención y plazos de borrado (DP-2, DP-3, ajustes 5 y 6)

**Requisito** (§7.1 de F19-C y DP-3): la retención por reclamo opera antes de cualquier borrado irreversible,
incluido el borrado de cuenta.

**Tabla `retenciones_pedido` (M80, DP-2)**, genérica para cuenta e invitado:
- `id` (PK); `pedidoId` (FK `pedidos` `RESTRICT`, índice);
- `motivo` ∈ {`reclamo`, `contracargo`, `requerimiento_legal`, `seguridad`};
- `alcance` ∈ {`pedido`, `seleccion`}:
  - `pedido`: todos los adjuntos y mensajes del pedido (cuando todavía no se sabe qué es evidencia);
  - `seleccion`: sólo los adjuntos y mensajes listados en `retenciones_elementos`
    (`retencionId`, `adjuntoId` o `mensajeId`);
- `desde`, **`hasta` NOT NULL** con `hasta ≤ desde + 90 días` (vencimiento obligatorio, DP-3);
- `resueltaEn`, `estadoFinal` ∈ {`resuelta`, `renovada`, `vencida`};
- `creadaPor` y `resueltaPor` (ids de SuperAdmin).

**Renovación:** una acción auditada nueva crea otra fila (la anterior queda `renovada`), con motivo y hasta 90 días
más. No hay retención indefinida: si nadie la renueva, vence sola. Se recomienda pasar de `pedido` a `seleccion`
apenas se identifiquen las evidencias («sólo las evidencias necesarias»).

**Vigente** = sin `resueltaEn` y `hasta > now()`. **Gracia:** 30 días después de la resolución o del vencimiento,
como en §5.3 de F19-C.

**Plazos de borrado de adjuntos privados nuevos** (se aplica el **primero** que se cumpla):

| Situación del pedido | Plazo | Motivo |
|---|---|---|
| Terminal con cierre registrado (`entregadoFecha` o `canceladoFecha`) | Cierre + 10 días | Conserva la regla vigente de 10 días, contada desde que el adjunto deja de usarse |
| Terminal sin fecha de cierre registrada (datos antiguos) | `vinculadoEn` + 10 días | Evita depender de una fecha ausente |
| **No terminal (pedido abierto)** | **`vinculadoEn` + 30 días** | Tope para pedidos que quedan abiertos por error o abandono: ningún adjunto vive indefinidamente aunque el pedido nunca cierre. Coincide con la ventana de acceso invitado (D6) |
| Con retención vigente sobre ese adjunto | Se suspende el borrado | DP-3 |
| Fin de retención | `max(plazo normal, fin de la retención + 30 días)` | Gracia de §5.3 de F19-C |

**Sin almacenamiento indefinido accidental:**
- Todo adjunto `vinculado` sin retención tiene un plazo máximo de 30 días desde su vinculación.
- Con retención, el máximo es el `hasta` de la última retención más 30 días, y cada retención vence en 90 días como
  máximo.
- **Verificador de invariante** (sólo lectura, en la respuesta del cron y en la verificación técnica): cero adjuntos
  `vinculado` con `vinculadoEn` anterior a 31 días que no estén cubiertos por una retención vigente o en gracia.

**Cleanup heredado (URL públicas):** conserva los 10 días por mensaje, pero **excluye** los pedidos con una retención
vigente o en gracia (desde A1).

**Paso 4 del cleanup [ajuste, R-01]:** además de exigir texto vacío y sin URL, excluye los mensajes con un adjunto en
`adjuntos_chat` (`NOT EXISTS`).

**Lotes:** los pasos 1 y 4 pasan a lotes de 256 con orden determinista. Hoy no tienen `take`.

### 3.12 Retención no es autorización (ajuste 4, DP-3)

**Principio.** La retención **impide el borrado**; nunca concede, amplía ni prolonga el acceso.

| Quién | Acceso a un adjunto o mensaje retenido |
|---|---|
| Actor con acceso normal vigente (cuenta activa dueña del pedido, invitado dentro de su ventana, negocio, PyR) | El mismo que sin retención, por sus rutas normales y con sus reglas. Si su acceso termina (ventana invitada vencida, revocación), lo pierde aunque la evidencia siga retenida |
| Mensajes de una cuenta eliminada (enmascarados) | **Nadie** por las rutas normales: siguen enmascarados para todas las audiencias, incluido el negocio |
| SuperAdmin | Sólo mientras la retención esté vigente o en gracia, por la ruta dedicada `GET /api/superadmin/retenciones/[retencionId]/evidencias` (lista) y `…/evidencias/[elementoId]` (descarga) |

**Ruta de SuperAdmin:**
- Requiere sesión SuperAdmin y un **motivo de acceso** en cada solicitud.
- Cada lista o descarga se registra en `AuditLog`: actor, retención, pedido, elemento, motivo y fecha, **sin
  contenido**.
- Descarga siempre `attachment` (también imágenes), `private, no-store`, `nosniff`, `CSP sandbox`.
- Muestra el texto original de los mensajes retenidos de cuentas eliminadas, que ninguna otra audiencia ve.
- Al vencer la gracia responde 404 aunque el borrado todavía no se haya ejecutado.
- Si el negocio necesita una evidencia para un reclamo, la pide por soporte; SuperAdmin la obtiene con este acceso
  auditado.

### 3.13 Regla única de destino: cuenta, cleanup, reclamos, P5 y C7 (ajuste 6)

Una sola función pura `decidirDestinoEvidencia({ elemento, pedido, retenciones, motivo, ahora })` →
`conservar` | `eliminar_ahora` | `eliminar_en(fecha)`, usada por **todos** los caminos de borrado. Nadie más decide
borrar un adjunto ni sobrescribir el texto de un mensaje retenible.

| Camino | Sin retención | Con retención vigente o en gracia |
|---|---|---|
| Cleanup de adjuntos privados | Plazos de §3.11 | `conservar` |
| Cleanup de heredados | 10 días por mensaje | `conservar` (y migración a privado al crear la retención) |
| **Borrado de cuenta** | Como hoy: texto reemplazado, punteros limpios, adjuntos `eliminado` y encolados, todo en la misma transacción | **[ajuste, DP-3]** Se enmascara igual (`clienteId = null`, invisible para todas las audiencias), pero **no** se sobrescribe el texto ni se borran los adjuntos **cubiertos por la retención** (todos si `alcance = pedido`, sólo los listados si `seleccion`). Los no cubiertos se borran como hoy |
| Fin de la retención de una cuenta eliminada | — | Al vencer la gracia, el cleanup sobrescribe el texto retenido con la constante y borra los adjuntos retenidos (`eliminar_ahora`), sin esperar otros plazos |
| Sanitización de C7 (futura) | Plazos de P5 (90 días) | `conservar`; C7 usa esta misma función y `retenciones_pedido` |
| Acción de SuperAdmin «resolver» | — | Registra `resueltaEn`; el borrado queda para el cleanup tras la gracia |

**Conciliación con P5:** P5 fija 90 días desde el cierre como máximo para datos invitados y preserva reclamos,
evidencias necesarias y registros contables. Los plazos de §3.11 son más cortos (10 o 30 días) y la retención es la
única excepción, siempre con vencimiento. Ningún registro económico se toca.

**Sin pérdida irreversible de evidencias protegidas:** ningún camino borra un elemento cubierto por una retención
vigente o en gracia, y el borrado de cuenta respeta la misma regla en la misma transacción, bajo el bloqueo del
pedido. Las pruebas de §8.2 cubren cada fila de la tabla.

**Pendiente legal ya registrado:** los plazos legales concretos (contables, fiscales, datos personales y defensa del
consumidor) requieren confirmación del asesoramiento legal del operador antes del piloto (§5.3 de F19-C). Este
diseño no fija plazos legales.

---

## 4. C3-B · Acciones del invitado

### 4.1 Núcleos compartidos (sin duplicar lógica financiera ni de stock)

La lógica sale de `PUT /api/cliente/pedidos/[id]` a `src/lib/pedido-acciones-comprador.ts`, **sin cambiar su
comportamiento para la cuenta**:

```ts
type Comprador =
  | { tipo: "cuenta"; clienteId: string }
  | { tipo: "invitado"; sesionId: string }

cancelarPorComprador(tx, { pedidoId, comprador, ahoraDb }) →
  "cancelado" | "conflicto" | "fuera_de_tolerancia" | "no_cancelable" | "no_encontrado"

confirmarRecepcionPorComprador(tx, { pedidoId, comprador, ahoraDb }) →
  "confirmado" | "ya_confirmado" | "estado_invalido" | "no_encontrado"   // + debtAlert
```

- **Errores de dominio:** `DeudaReversionError` y `DebtLimitExceededError` siguen revirtiendo toda la transacción.
- **Efectos:** `aplicarEfectosCancelacion` (deuda y reservas, R3A) y el incremento condicional de deuda (Seguridad-2B)
  son **las mismas funciones** para los dos compradores.
- **Predicado del CAS:**
  - cuenta: `{ id, clienteId }`, como hoy;
  - invitado: `{ id, clienteId: null }`, más el permiso revalidado bajo bloqueo.
- **Tolerancia [ajuste].** Se evalúa **dentro** de la transacción con la hora de la base (`now()`) y la fila
  bloqueada, para los dos compradores. Hoy se evalúa antes, con `Date.now()`; los resultados son iguales salvo en el
  límite exacto. La prueba de contrato de la cuenta se conserva.
- **Después del commit** (fuera del núcleo): las mismas notificaciones al negocio, a Operaciones y a los
  repartidores, con `sourceClienteId: null` para el invitado y el alias del snapshot.
- **Pedido de reseña:** sólo para la cuenta. Los invitados no tienen reseñas en F19; no se agregan.

### 4.2 Orden de bloqueo

**Invitado:**
1. `pedidos FOR UPDATE`.
2. `sesiones_invitado FOR SHARE` (sesión de la cookie, no revocada).
3. Lectura de `accesos_pedido_invitado` (sin revocar, de esa sesión) y de la ventana.
4. CAS.
5. `negocios` (deuda) y reservas.

Respeta §2.6: `PedidoInvitado` no cambia y la clave no existe hasta C5. Coincide con C2 (`marcarEstadoRevisado`) y
con la cuenta (pedido → negocio → reservas).

| Contraste | Resultado |
|---|---|
| Checkout F19-B | Bloquea la sesión antes de crear el pedido; no hay pedido existente en común |
| Cierre de la sesión invitada | Actualiza la sesión; la acción la tiene `FOR SHARE`. Una de las dos espera. Si gana el cierre, la acción ve la sesión revocada y responde 404 |
| Cancelación o transición del negocio | Ambos bloquean primero el pedido. El CAS decide; el perdedor responde conflicto |
| Repartidor `en_camino` | Ver §1.4: no se solapan los estados |
| Canje (C5) y vinculación (C6) futuros | Ya diseñados con el mismo orden global |

### 4.3 Rutas e interfaz

- **Rutas:**
  - `POST /api/invitado/pedidos/[id]/cancelar` y `POST /api/invitado/pedidos/[id]/confirmar`;
  - cookie invitada únicamente; `rechazarMutacionInvitadoDeOtroOrigen`; `private, no-store`;
  - 404 uniforme para pedido ajeno, inexistente, revocado o fuera de la ventana;
  - 409 para un conflicto de estado, con el mismo mensaje que la cuenta.
- **Con compras invitadas OFF** las acciones siguen disponibles (D7). Nunca se consulta el interruptor.
- **Interfaz:**
  - el detalle invitado (`detalle-pedido-invitado.tsx`) muestra «Cancelar pedido» y «Confirmar recepción» con las
    mismas condiciones visibles y textos que el panel de la cuenta;
  - tras la acción emite la señal entre pestañas de C2 e invalida `["invitado"]`;
  - sin mapa ni ubicación del repartidor (D-C2-6).

---

## 5. C3-C · Chat del invitado

### 5.1 Autoría explícita (M81)

- `chat_mensajes.autorInvitado boolean NOT NULL DEFAULT false`, con `CHECK (NOT "autorInvitado" OR remitente =
  'cliente')`.
- Un mensaje invitado se guarda con `remitente = "cliente"`, `clienteId = null` y `autorInvitado = true`.
- La vinculación (C6) le asignará `clienteId` y **conserva** la marca.

### 5.2 Enmascarado compatible con cuentas eliminadas

`sanitizeDeletedClientChatMessageForRead` enmascara sólo
`remitente = "cliente" AND clienteId IS NULL AND autorInvitado = false`:
- un mensaje de una cuenta eliminada sigue enmascarado (texto «Mensaje no disponible» y `adjunto: null`), también
  cuando su texto original se conserva por una retención (§3.13);
- un mensaje invitado se ve;
- un mensaje invitado ya vinculado a una cuenta que luego se borra queda enmascarado por el borrado de cuenta
  existente (que actúa por `clienteId`).

Todas las proyecciones pasan por la misma función (§3.7). La descarga de un adjunto cuyo mensaje está enmascarado
responde 404 por las rutas normales.

### 5.3 Lectura, escritura, revisión y no leídos

- **Rutas invitadas.** Usan sólo la cookie invitada y el resolver de C1, nunca la cookie de cuenta.
  - `GET /api/invitado/pedidos/[id]/chat?knownRevision=n`: misma semántica de `unchanged` que la cuenta. Marca
    `leido` en los mensajes `vendedor`/`repartidor` y suma la revisión, en la misma transacción y bajo el orden de
    §2.6.
  - `POST /api/invitado/pedidos/[id]/chat`: texto con el saneado y el filtro de teléfonos existentes.
  - `POST …/chat/adjunto` (§3).
- **Idempotencia del texto (M81).**
  - `chat_mensajes.claveIdempotencia uuid NULL` y `autorRef text NULL`, con único parcial
    `(pedidoId, autorRef, claveIdempotencia) WHERE claveIdempotencia IS NOT NULL`.
  - Un reintento devuelve el mismo mensaje.
  - Se aplica al invitado y, por el mismo núcleo, a la cuenta, sin cambiar su contrato: la clave es opcional.
- **Núcleo `crearMensajeChat(tx, actor, contenido)`.** Bloqueo del pedido, revalidación (§3.9.1), chat abierto,
  inserción y `chatRevision + 1`. Lo usan las rutas de texto de todas las familias y la vinculación de adjuntos.
  Cierra para el texto el patrón F-T7-11.
- **Política de cierre:**
  - se escribe mientras el pedido no sea terminal, igual que la cuenta;
  - se lee durante toda la ventana de acceso de 30 días (D6);
  - los adjuntos ya borrados se muestran como «Archivo no disponible» (`adjunto.disponible = false`).
- **No leídos sin polling nuevo:**
  - el resumen invitado (30 s con activos) agrega `chatNoLeidos` (total, contado bajo la misma instantánea
    `RepeatableRead`);
  - el listado y el detalle (15 s) agregan `chatNoLeidos` por pedido.
  - Criterio: `remitente ∈ {vendedor, repartidor}` y `leido = false` en pedidos autorizados no terminales, igual que
    la cuenta.
- **Negocio, Terminal y PyR.** Sin cambios de permisos: ya cubren pedidos invitados. Los mensajes invitados cuentan
  como `remitente = cliente` en sus no leídos. El push al negocio se reutiliza. El invitado no recibe push (D4).

### 5.4 Sondeo acotado en C3 (sin adelantar C4)

| Situación | Consulta | Intervalo |
|---|---|---|
| Chat invitado abierto y visible | `GET …/chat?knownRevision` | 10 s; una solicitud en vuelo; espera creciente hasta 60 s ante errores; se detiene al cerrar u ocultar |
| Chat cerrado | Ninguna nueva: `chatNoLeidos` llega en el resumen, la lista y el detalle existentes | Los de C2 |

- Sin realtime para el invitado hasta C4: el componente de chat invitado no monta `useRealtime`.
- Sin ubicación del repartidor (D-C2-6).
- El sondeo de la cuenta (realtime más 90 s) no cambia.

### 5.5 Interfaz e integración con Mis pedidos

- **Reutilización.** `ChatView` se reutiliza con un **transporte inyectado** (`cuenta` | `invitado`), que cambia:
  - las URLs de GET, POST y adjuntos;
  - la ausencia de realtime;
  - la clave de idempotencia.
- **Store separado.** El invitado no usa el `chat-store` de la cuenta; tiene su propio estado, con clave
  `["invitado", generacion, "chat", pedidoId]`.
- **Sin burbuja nueva** (D8 y D-C2-1):
  - el chat se abre desde el detalle invitado y desde el panel rápido de C2;
  - el indicador de no leídos se suma al de la burbuja existente.
- **Aislamiento entre cuenta e invitado y entre pestañas:**
  - un cambio de `ambito` (identidad invitada de C2) sube la generación, cierra la hoja de chat invitado, descarta
    los mensajes y cancela el sondeo;
  - una respuesta de otra generación se descarta;
  - la cuenta y el invitado nunca comparten caché, store ni la ruta de envío;
  - un 404 del chat invitado quita el pedido como en C2.
- **Coordinador de capas de C2:** la hoja de chat invitado excluye el panel rápido, igual que el ChatSheet de la
  cuenta.

### 5.6 Compartir comprobantes desde el dispositivo

- `/cliente/share-target` hoy exige cuenta. Pasa a ofrecer:
  - con cuenta: el flujo actual, adaptado a la subida única (§3.2);
  - sin cuenta y con sesión invitada con pedidos activos autorizados: elegir uno del **listado invitado**
    (`GET /api/invitado/pedidos`, sección activos), nunca del resumen, que no expone ids;
  - con ambas: dos secciones separadas, «Mis pedidos» y «Pedidos como invitado».
- El envío usa la ruta de adjunto de la familia elegida (§3), con una clave de idempotencia generada al entrar.
- PDF rechazado: el mensaje sugiere enviar una captura.
- Imagen grande: se recodifica en el servidor; el cliente no la redimensiona.
- `/negocio/share-target` y `/operaciones/share-target` pasan a la subida única en A1, sin cambio de interfaz.

---

## 6. Migraciones

### 6.1 M80 (C3-A0, publicada con A1): adjuntos privados y retención

**`adjuntos_chat`:**

| Columna | Tipo |
|---|---|
| `id` | text PK (cuid) |
| `pedidoId` | FK `pedidos` `ON DELETE RESTRICT` |
| `mensajeId` | FK `chat_mensajes` `ON DELETE RESTRICT`, `UNIQUE`, nula mientras está `pendiente` |
| `autorTipo` | text, CHECK ∈ {cliente, invitado, negocio, pyr_terminal, pyr_personal, heredado} |
| `autorRef` | text NOT NULL |
| `idempotencyKey` | uuid NOT NULL |
| `tipo` | text, CHECK ∈ {imagen, pdf} |
| `mimeType` | text, CHECK ∈ {image/jpeg, image/png, image/webp, application/pdf} (`image/png` sólo para `heredado`, que no se recodifica) |
| `bytes` | int, CHECK > 0 |
| `sha256`, `sha256Origen` | char(64) |
| `ancho`, `alto`, `paginas` | int NULL |
| `nombrePresentacion` | text ≤ 120 |
| `storageKey` | text `UNIQUE`, CHECK `LIKE 'chat-adjuntos/%'` |
| `estado` | text, CHECK ∈ {pendiente, vinculado, descartado, eliminado} |
| `creadoEn`, `subidoEn`, `vinculadoEn`, `descartadoEn`, `eliminadoEn` | timestamptz |

**Restricciones e índices:**
- CHECK `estado = 'pendiente' ⇒ mensajeId IS NULL`.
- CHECK `estado = 'vinculado' ⇒ mensajeId IS NOT NULL AND subidoEn IS NOT NULL AND vinculadoEn IS NOT NULL`.
- CHECK `estado = 'descartado' ⇒ descartadoEn IS NOT NULL`; `estado = 'eliminado' ⇒ eliminadoEn IS NOT NULL`.
- Único `(pedidoId, autorTipo, autorRef, idempotencyKey)`.
- Índice `(estado, creadoEn)` para huérfanos.
- Índice `(pedidoId, autorTipo, autorRef, creadoEn)` para cuotas.
- Índice `(estado, vinculadoEn)` para plazos y el verificador de invariante.

**Transiciones válidas** (las aplica el código con CAS; los CHECK impiden estados incoherentes):
`pendiente → vinculado`, `pendiente → descartado`, `vinculado → eliminado`, `descartado → eliminado`. Ninguna vuelve
atrás.

**`retenciones_pedido`** (§3.11):
- CHECK de `motivo`, `alcance` y `estadoFinal`;
- CHECK `hasta > desde AND hasta <= desde + interval '90 days'`;
- CHECK `resueltaEn IS NULL OR estadoFinal IS NOT NULL`;
- índice `(pedidoId, resueltaEn, hasta)`.

**`retenciones_elementos`:**
- `retencionId` FK `RESTRICT`; `adjuntoId` FK nullable; `mensajeId` FK nullable;
- CHECK de que exactamente uno de los dos no es nulo;
- únicos `(retencionId, adjuntoId)` y `(retencionId, mensajeId)`.

**`chat_attachment_deletion_jobs`:** sin cambio de esquema. El tope de intentos es de código, porque `attempts` ya
existe; el valor de `provider` `cloudinary_privado` es texto libre en la columna actual.

### 6.2 M81 (C3-C): autoría invitada e idempotencia de mensajes

- `chat_mensajes.autorInvitado boolean NOT NULL DEFAULT false`:
  - columna con default constante (sólo metadatos en PostgreSQL ≥ 11);
  - CHECK agregado `NOT VALID` y luego `VALIDATE CONSTRAINT`, para no bloquear escrituras durante el recorrido.
- `chat_mensajes.claveIdempotencia uuid NULL` y `autorRef text NULL`, más el índice único parcial (§5.3).
  - **[Riesgo bajo]** El volumen de `chat_mensajes` en TESTING y Production se mide (conteo de sólo lectura) antes de
    decidir si hace falta `CREATE INDEX CONCURRENTLY` fuera de la transacción de Prisma.

### 6.3 Compatibilidad, respaldo, ensayo y verificación

**Compatibilidad hacia atrás:**
- Las dos migraciones son aditivas.
- El código anterior a A0 funciona sobre el esquema nuevo: no lee las tablas nuevas, y las columnas tienen default o
  admiten nulo.
- Rollback: §2.2.

**Respaldo:** de TESTING antes de cada despliegue con migración (procedimiento de M79), con verificación de la suma
sin leer el contenido. Production, con su propia autorización.

**Ensayo:**
- El CI aplica todas las migraciones sobre PostgreSQL efímero.
- M80 sólo crea tablas nuevas: con el CI basta.
- M81 toca `chat_mensajes`: ensayo aislado sobre una copia del respaldo de Production antes de su publicación, como
  en ensayos anteriores.

**Verificador posterior de sólo lectura:**
- columnas, tipos y defaults;
- CHECK con definiciones canónicas (módulo la asociatividad de `AND`/`OR`);
- índices únicos y parciales;
- FKs con `RESTRICT`;
- `adjuntos_chat`, `retenciones_pedido` y `retenciones_elementos` vacías tras el despliegue;
- `autorInvitado = false` en todas las filas existentes (M81).

---

## 7. Riesgos y soluciones

| ID | Riesgo | Solución |
|---|---|---|
| R-01 | El paso 4 del cleanup borra los mensajes de adjunto privado sin texto | `NOT EXISTS adjuntos_chat` en el paso 4; además, la FK `RESTRICT` hace fallar el borrado antes que perder la referencia. Prueba de integración específica |
| R-02 | Borrado irreversible sin retención, también al borrar una cuenta | `retenciones_pedido` en M80 y la regla única de destino (§3.13) en todos los caminos de borrado |
| R-03 | La URL pública llega por el payload realtime o por campos no previstos | Proyecciones con campos permitidos (§3.7) y pruebas de conjunto exacto de claves |
| R-04 | El enmascarado oculta los mensajes invitados | §5.2, con prueba de las cuatro combinaciones |
| R-05 | Validación ingenua de PDF | §3.4: análisis completo, decodificación con presupuesto, reconstrucción por lista de permitidos y nuevo análisis del resultado |
| R-06 | DoS por imágenes o PDF | `Content-Length` previo, `limitInputPixels`, pool y cola, tiempos máximos, vigilancia de memoria, presupuesto de descompresión y cuotas durables |
| R-07 | Redirección del proveedor desconocida | Regla de una redirección a host fijo; verificación en TESTING al inicio de A1 |
| R-08 | `sharp`, procesos hijos y la biblioteca de PDF bajo Bun en Railway no verificados | Prueba de compatibilidad en CI sobre la salida `standalone` y prueba técnica inicial de A1 en TESTING (§8.3). Si `sharp` no carga bajo Bun, A1 se detiene y se informa, sin cambiar el runtime por cuenta propia |
| R-09 | Costo de memoria y CPU en Railway | Presupuestos de §3.6, medidos con el protocolo de §8.3 antes de certificar |
| R-10 | Rollback que vuelve a crear públicos | Publicación conjunta A0+A1 y piso de rollback (§2.1, §2.2) |
| R-11 | Egreso: las descargas pasan por el monolito | Imágenes recodificadas (≤ 2560 px) y PDF ≤ 5 MB; `no-store`; se mide en TESTING |
| R-12 | Ventana entre la revocación y una descarga en curso | G1: cada descarga resuelve el permiso. Una respuesta ya en transmisión termina; declarado |
| R-13 | Adjuntos heredados siguen públicos | Residual declarado; cleanup de 10 días y migración a privado por retención; F-T7-07 histórico abierto hasta conteo cero |
| R-14 | Cuenta e invitado en el mismo navegador | Rutas, cachés y stores separados; generación de C2; pruebas DOM de cambio de identidad con la hoja abierta |
| R-15 | Lectura compartida (`leido` por mensaje) | Aceptado: «leído por el comprador», no por sesión. Coherente con `readBy: "comprador"` de C4 |
| R-16 | Clientes desactualizados que envían URLs | Rechazo `410` uniforme en todas las rutas de escritura de chat (§2.2) |
| R-17 | PDF reconstruido sin firma o menos legible | Firma: pérdida aceptada y comunicada. Legibilidad: contenido y recursos copiados intactos, con pruebas de extracción de texto y revisión manual (§8) |
| R-18 | Evidencia retenida accesible de más | Retención separada del acceso; ruta de SuperAdmin auditada y con vencimiento (§3.12) |
| R-19 | Superposición de versiones en el despliegue | Adjuntos públicos de esa ventana tratados como heredados y contados después del cutover |

---

## 8. Pruebas, presupuestos, matriz manual, aceptación

### 8.1 Pruebas deterministas (nuevas, sin red)

**Imágenes** (fixtures generados en la prueba):
- JPEG con EXIF y GPS → sin metadatos y orientación aplicada;
- PNG con transparencia → WebP;
- WebP animado, GIF, SVG, HEIC, TIFF → rechazo;
- 9000×100 y 6000×5000 → rechazo por dimensión o píxeles;
- bytes truncados → rechazo.

**PDF** (fixtures construidos en la prueba):
- PDF simple → aceptado y reconstruido;
- `/OpenAction` con JavaScript en un flujo Flate dentro de `ObjStm` → rechazo;
- nombre ofuscado `/J#61vaScript` → rechazo;
- `/EmbeddedFile`, `/Launch`, `/XFA` y `/AA` → rechazo;
- cifrado → rechazo;
- bomba de compresión (más de 50 MB) → rechazo dentro del presupuesto;
- xref roto → rechazo;
- anotación `Link` `/URI` https conservada y `Widget` eliminada;
- **legibilidad:** PDF tipo comprobante con fuentes incrustadas, imagen y tablas → mismo número de páginas, mismas
  dimensiones y **mismo texto extraído** antes y después;
- **firma:** PDF firmado → aceptado sin `/Sig` ni `AcroForm` en el resultado;
- **resultado sin contenido activo:** el nuevo análisis del resultado no encuentra ningún elemento de la lista.

**Proceso aislado:**
- un trabajo que excede el tiempo es terminado y el pool se recupera;
- un hijo que supera el presupuesto de memoria es terminado;
- el entorno del hijo no contiene ninguna variable del servidor (sólo `PATH`);
- prueba estática: el código del hijo no importa módulos de red.

**Autoridad (con el almacén simulado):**
- idempotencia: misma clave y mismo contenido (un mensaje), otro contenido (409), otro actor (independiente);
- reanudación por cada estado;
- `put` fallido sin mensaje;
- configuración ausente → 503 y texto que sigue funcionando.

**Descarga:**
- 200 directo;
- 302 al CDN permitido;
- 302 a otro host, `http:`, doble redirección y cuerpo mayor que `bytes` → 503;
- `sha256` distinto → 503;
- cabeceras exactas;
- PDF siempre `attachment`.

**Proyecciones (§3.7):** conjunto exacto de claves por audiencia, sin *spread* y sin URL.

**Compatibilidad de clientes:**
- `/api/upload` con categoría `chat` → `410`;
- **cada otra categoría de `/api/upload` → mismo comportamiento que antes** (regresión);
- `POST` de mensajes con `imagenUrl`, `archivoUrl`, `archivoNombre` o `archivoTipo`, con y sin texto → `410` y sin
  mensaje creado;
- `POST` de texto sin esos campos → igual que antes.

**Regla de destino (§3.13):** una prueba por cada fila de la tabla y por cada plazo de §3.11, incluido el pedido
abierto a los 30 días.

**Enmascarado:** las cuatro combinaciones de R-04, más el texto retenido de una cuenta eliminada (enmascarado para
todos, visible sólo por la ruta de SuperAdmin).

**Núcleos de acciones:** las mismas respuestas para la cuenta antes y después de la extracción (caracterización
contra el comportamiento actual).

### 8.2 Integración con PostgreSQL efímero (CI)

**Carreras de adjuntos:**
- T2 contra el barrido con dos conexiones;
- dos reintentos simultáneos;
- revocación invitada entre T1 y T2 → `descartado` y job encolado;
- cuotas con dos conexiones concurrentes que no superan el límite.

**Cleanup y retención:**
- el paso 4 no borra un mensaje de adjunto privado;
- plazos: cierre + 10 días, pedido abierto + 30 días, terminal sin fecha;
- retención vigente: ni adjuntos nuevos ni heredados se borran; fin + gracia: se borran;
- retención con `alcance = seleccion`: sólo lo listado se conserva;
- CHECK de vencimiento máximo de 90 días;
- verificador de invariante en cero;
- lotes y tope de intentos del outbox.

**Borrado de cuenta:** sin retención (como hoy) y con retención (texto y adjuntos cubiertos conservados y
enmascarados; los no cubiertos borrados), en la misma transacción y en concurrencia con un envío.

**Acceso a evidencias:** SuperAdmin con retención vigente (200 y `AuditLog` sin contenido), tras la gracia (404),
sin motivo (400), otros roles (403/404).

**Acciones invitadas:**
- cancelación con reservas y deuda revertidas una sola vez;
- cancelación concurrente del negocio y del invitado;
- confirmación con deuda una sola vez y `DebtLimitExceeded` que revierte;
- cierre de sesión concurrente;
- compras OFF;
- pedido ajeno igual a inexistente.

**Chat invitado:**
- `knownRevision`;
- marca de lectura;
- `chatNoLeidos` en el resumen y el detalle;
- idempotencia de texto;
- chat cerrado al terminar el pedido;
- negocio y PyR ven los mensajes invitados sin máscara.

**Migraciones:** M80 y M81 aplicadas y verificador de sólo lectura en verde.

### 8.3 Compatibilidad de plataforma y protocolo de medición (ajuste 8)

**Compatibilidad en CI** (nuevo paso, después del build existente):
- un script ejecutado con `bun` sobre `.next/standalone` crea un hijo del procesador, procesa una imagen y un PDF de
  fixtures y verifica el resultado;
- demuestra que `sharp` y la biblioteca de PDF quedaron incluidos en la salida `standalone` y cargan bajo Bun en
  Linux x64;
- falla el CI si no cargan.

**Prueba técnica inicial de A1 en TESTING** (con autorización de esa etapa, fixtures de QA, sin datos reales):
1. Línea base: CPU y memoria del servicio en las métricas de Railway durante 30 min sin subidas.
2. Comportamiento del proveedor: descarga privada directa o con redirección (R-07).
3. 20 subidas secuenciales de una imagen de 12 MP y 20 de un PDF de 5 MB.
4. 6 subidas simultáneas (pool de 2 y cola de 4) y una séptima que debe recibir `503 ADJUNTO_OCUPADO`.
5. Registro: tiempos por trabajo y RSS máximo del hijo desde logs de la aplicación (sólo números, sin contenido ni
   identificadores personales), y CPU y memoria del servicio desde las métricas de Railway.

**Resultados:** se registran en la certificación de A1 como **mediciones**, junto a la tabla de §3.6. Cada
presupuesto superado se informa y se corrige según la regla de §3.6 antes de certificar.

### 8.4 Matriz manual focalizada en TESTING (OFF/OFF)

| ID | Caso | Evidencia de Claude |
|---|---|---|
| MC3-01 | Cuenta: enviar imagen con GPS y PDF de prueba al negocio; el negocio los ve | SQL de sólo lectura: `adjuntos_chat` `vinculado` con mensaje y sin URL en `chat_mensajes`; respuestas sin URL |
| MC3-02 | Terminal y personal PyR: enviar un comprobante al cliente | Ídem |
| MC3-03 | Abrir un adjunto heredado | Proxy con 200; el navegador no recibe la URL (red del navegador) |
| MC3-04 | PDF con JavaScript de prueba | Rechazo con el mensaje de captura; sin fila ni objeto |
| MC3-05 | PDF de comprobante real de prueba | Se abre legible en el teléfono, con la leyenda de copia sin firma |
| MC3-06 | Reintento por corte de red simulado | Un solo mensaje |
| MC3-07 | Cliente con el bundle anterior (pestaña abierta antes del despliegue) | `410` al enviar un archivo; el texto funciona |
| MC3-08 | Otro uso de `/api/upload` (por ejemplo, foto de producto) | Sin cambios |
| MC3-09 | Invitado: cancelar dentro de la tolerancia (pedido QA autorizado en ventana QA) | SQL: estado, `canceladoPor`, reservas liberadas y deuda revertida una vez |
| MC3-10 | Invitado: confirmar recepción | SQL: confirmación y deuda una vez |
| MC3-11 | Chat invitado bidireccional con imagen y PDF, y no leídos en la burbuja | SQL y respuestas |
| MC3-12 | Compartir comprobante como invitado desde el teléfono | Mensaje vinculado |
| MC3-13 | Revocación: cerrar la sesión invitada y reintentar la descarga | 404 |
| MC3-14 | Cuenta e invitado en el mismo navegador y en dos pestañas | Sin mezcla de chats ni de no leídos |
| MC3-15 | Cleanup en TESTING con fixtures fechados y una retención | Conteos del cron; la retención conserva; verificador en cero |
| MC3-16 | SuperAdmin accede a una evidencia retenida | `AuditLog` con motivo y sin contenido |

**Requisitos de la matriz:**
- Los casos invitados que crean pedidos requieren una ventana QA de compras invitadas autorizada por el operador.
- Sin esa ventana se registran «no ejecutables por datos».
- Las consultas son de sólo lectura.

### 8.5 Aceptación por subfase

- **A0+A1** (certificación conjunta):
  - ninguna respuesta ni evento con URL de almacenamiento; proyecciones con conjunto exacto de claves;
  - `/api/upload` sin categoría `chat` y con las demás intactas; clientes viejos rechazados con `410`;
  - todos los adjuntos nuevos de todos los actores en `adjuntos_chat` privados;
  - F-T7-05 y F-T7-06 resueltos (pruebas de §8.2); F-T7-07 resuelto para lo nuevo;
  - retención, regla de destino y acceso de SuperAdmin operativos;
  - R-01 cerrado; verificador de invariante en cero;
  - compatibilidad de plataforma en CI y mediciones de §8.3 registradas dentro de presupuesto;
  - conteo posterior al cutover de públicos nuevos = 0;
  - piso de rollback registrado.
- **B:** mismos efectos que la cuenta; caracterización de la cuenta sin cambios; orden de bloqueo probado con
  concurrencia.
- **C:** chat invitado bidireccional; enmascarado correcto; no leídos sin consultas nuevas en segundo plano;
  aislamiento probado; M81 verificada.
- **D:** la matriz de §8.4 conciliada, con la certificación móvil real de los flujos invitados como condición previa
  al lanzamiento, ya registrada.

---

## 9. Contratos que no cambian

- Reglas comerciales:
  - estados y transiciones (`order-transitions.ts`);
  - tolerancias;
  - R3A y reservas;
  - Seguridad-2B/2C;
  - deuda;
  - notificaciones existentes.
- Rutas de cuenta: forma de sus respuestas salvo `adjunto` en lugar de las URL en los mensajes de chat (cambio
  coordinado con sus consumidores en el mismo commit).
- `/api/upload` para todas las categorías que no son `chat`.
- Vista previa de texto del chat (`"📷 Imagen"`/`"📄 Archivo"`).
- Interruptores, D7 y la ventana de 30 días.
- Sin tracking geográfico invitado, sin realtime invitado y sin push invitado.
- Sin recuperación, vinculación ni sanitización: siguen en C4–C7.

---

## 10. Decisiones

**Resueltas por el operador (2026-12-11):** DP-1, DP-2, DP-3 y DP-4 (§0).

**Decisiones condicionales** (sólo si se cumple la condición):

| ID | Condición | Qué se pedirá |
|---|---|---|
| DC-1 | Ninguna biblioteca JavaScript cumple los criterios de §3.4.1 | Elegir entre `qpdf` en la imagen de Railway o sólo imágenes en C3, con PDF diferido |
| DC-2 | La biblioteca elegida cumple | Autorización para instalarla, con nombre y versión exactos |
| DC-3 | Una medición de §8.3 supera un presupuesto sin solución dentro de los límites de §3.6 | Aceptar límites menores o más recursos en Railway |

**Decisiones técnicas que no requieren al operador** (dentro de P1, P3 y P5): división de M80/M81 y renumeración;
plazos de 10 días desde el cierre y 30 días para pedidos abiertos; tope del outbox; `attachment` para todo PDF;
límites piloto; pool de procesos; leyenda de copia sin firma.

---

## 11. Próximo paso

Revisión independiente de este documento consolidado (ChatGPT, directamente en GitHub). Después, autorización para
implementar C3-A0 y C3-A1 en la rama funcional, con publicación conjunta.
