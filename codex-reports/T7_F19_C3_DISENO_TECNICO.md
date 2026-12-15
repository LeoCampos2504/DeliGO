# T7-F19-C3 · Diseño técnico detallado: acciones, chat y adjuntos privados

Estado: `F19_C3_A1_CERTIFIED_IN_TESTING_OFF` · C3-B `F19_C3_B_IMPLEMENTED` en la rama (§15) (2026-12-14). El diseño (§0–§11) es el final
aprobado; **C3-A0** (§12) está aprobada. **A1 está implementada** en la rama funcional (§14): procesador, autoridad,
rutas, worker, retención, cleanup y consumidores. La viabilidad de A1 está en §13 y su base endurecida en
§13.8–§13.11. Ajustes de la revisión independiente en §14.8: DC-4 con la opción A aplicada y aislamiento
obligatorio antes de procesar; DC-3 se comprueba en TESTING. B, C y D no están implementadas.
**2026-12-14:** A0+A1 **certificadas en TESTING OFF** sobre `d387ff75`, con M80 y M81 aplicadas y la certificación
del operador 7/7 ([certificación](T7_F19_C3_A1_CERTIFICACION_TESTING.md)). La primera promoción (`acec15e6`) respondió
500 porque el servidor cargaba sharp (F-C3-10, §14.9), y se corrigió antes de certificar.

**Historial del documento.**
- 2026-12-11, versión preliminar (`F19_C3_DESIGN_READY_FOR_REVIEW`).
- Revisión preliminar de ChatGPT: `F19_C3_DESIGN_REFINEMENTS_REQUIRED`.
- 2026-12-11, consolidación (`adf832c2`, CI 153/153): decisiones del operador DP-1…DP-4 y nueve ajustes (§0).
- Revisión independiente de ChatGPT sobre `adf832c2`: arquitectura, subdivisión y DP-1…DP-4 conformes; hallazgos H1–H6.
- 2026-12-11, versión final (`846eab71`, CI 153/153): H1–H6 resueltos (§0.1).
- ChatGPT aprobó implementar A0 con nueve condiciones técnicas de aceptación.
- 2026-12-13, implementación de C3-A0 y resolución de esas condiciones (§12).
- Revisión independiente de ChatGPT sobre `3ac67f05` (CI 49178149315, 162/162): A0 aprobada.
- 2026-12-13, viabilidad técnica de A1 (§13).
- Revisión de ChatGPT: viabilidad aprobada condicionalmente (`sharp` 0.35.6, G-1/G-2/G-3 y el tope de `ObjStm`).
- 2026-12-14, endurecimiento de la base de A1 (§13.8–§13.11); la autoría invitada de C se renumera a M82.
- Revisión de ChatGPT de la base: `FOUNDATION_REVIEW_PASS` (CI 49218547112, 165/165); DC-2 autoriza `@cantoo/pdf-lib` 2.11.1.
- 2026-12-14, implementación de A1 (§14).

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

### 0.1 Hallazgos de la revisión independiente (H1–H6)

| Hallazgo | Resolución | Dónde |
|---|---|---|
| H1 · Recursos y cuotas | Un procesamiento simultáneo por réplica; admisión en memoria (solicitudes, bytes en vuelo y cola) y en la base (cuota por actor) **antes** de leer el cuerpo; lectura con tope real de bytes; fila de límites por actor serializada; sin elevar bloqueos de sesión; intentos fallidos contados; límites de texto invitado | §3.2, §3.5, §3.6, §3.9.2, §5.3 |
| H2 · Idempotencia y huérfanos | Huella canónica (original + texto saneado + actor + pedido); integridad SHA-256 del objeto recuperado; replays revalidan la autorización; lease de subida; objetos tardíos y jobs completados con verificación diferida y reconciliación contra el proveedor; límites de almacenamiento separados de las cuotas de intentos | §3.9, §3.10 |
| H3 · PDF y aislamiento | Reconstrucción por lista positiva de claves por tipo de objeto; sin enlaces ni anotaciones; límites aplicados durante el análisis; aislamiento de fallos distinguido del de seguridad, con evaluación de filesystem, `/proc`, red y límites; `qpdf` no es sanitizador | §3.4, §3.5 |
| H4 · Retención | Fórmula única de plazo con prioridad explícita de la retención; elementos ligados al pedido por restricciones de base; estado `eliminando` con reclamo serializado; migración durable de heredados; heredados siempre `attachment`; cierre de F-T7-07 con verificación en el proveedor | §3.8, §3.10, §3.11, §3.13, §6.1 |
| H5 · Cutover y rollback | Instancias y crons viejos contemplados; triggers de base que protegen evidencias retenidas también frente a código viejo; sin garantía de ausencia de pérdida por debajo del piso, con salvaguardas y procedimiento de recuperación; campos de adjunto nulos aceptados; verificador basado en invariantes, no en tablas vacías | §2.2, §6.3 |
| H6 · Autoría, acciones y permisos | `enmascaradoEn` explícito; idempotencia de texto por tipo de actor, identidad y contenido; revalidación con bloqueos compartidos sobre las filas de autoridad; inversión con `repartidor/ubicacion` analizada y resuelta con reintento acotado; tolerancia con `clock_timestamp()` después del bloqueo | §3.9.1, §4.1, §4.2, §5.1–§5.3 |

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
| **C3-C · Chat del invitado** | `autorInvitado`, enmascarado corregido, lectura y escritura, no leídos, adjuntos bidireccionales y compartir comprobante | C3-A1 | **M82** |
| **C3-D · Integración y certificación** | Ajustes visuales finales, matriz manual focalizada completa y certificación conjunta. **Obligatorio (revisión independiente de C3-C, 2026-12-14):** el texto de la cuenta y de PyR adopta el núcleo compartido `crearMensajeChat`, conservando sus contratos, antes de certificar F19 integralmente (§16.8) | A, B y C | — |

**Orden: A0 → A1 → B → C → D** (ajuste 9).
- **A primero:** F-T7-07 es deuda de privacidad de prioridad alta (operador, 2026-12-02) y afecta hoy a las cuentas;
  C depende de A1.
- **B en tercer lugar:** no depende de A ni tiene migración. Una única rama funcional activa obliga a elegir, y A
  tiene más prioridad.
- **C en cuarto lugar:** necesita A1, la corrección del enmascarado y M82.
- **D al final:** certificación conjunta sin repetir lo ya certificado en cada subfase.

**Migraciones agrupadas por dependencia real** (P1, ajuste 9):
- **M80** = adjuntos privados y retención: la necesitan juntas A0 (proyección y descarga) y A1 (subida, retención).
- **M82** = autoría invitada e idempotencia de mensajes: sólo la necesita C. **[renumeración 2026-12-14]** Hasta
  §13 figuraba como M81; ese número quedó para el endurecimiento aditivo del outbox de borrado de A1 (F-C3-05,
  §13.8), que se publica con A0+A1.
- **[ajuste]** El §6 de F19-C agrupaba las dos en la 80. Con A antes que C, P1 («no se incorporan estructuras antes
  de tiempo») lleva a dividirlas. Las migraciones de C5, C6 y C7 pasan a 83, 84 y 85 (antes 82, 83 y 84), con el mismo contenido salvo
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

### 2.2 Protocolo de cutover y rollback (ajustes 1 y 2, H5)

**Invariante del cutover.** Desde el SHA A0+A1, ningún código publicado puede crear adjuntos de chat públicos, y
ningún adjunto privado deja de ser accesible para quien tiene permiso.

**Antes del despliegue** (en cada entorno):
1. Comprobar **por nombre** que existen los tres nombres `PRIVATE_EVIDENCE_CLOUDINARY_*`. Nunca se leen sus valores.
   Si falta alguno, el despliegue no se hace.
2. Respaldo con el procedimiento de M79 y verificación de su suma, sin leer el contenido.
3. Conteos de sólo lectura: mensajes con `imagenUrl` o `archivoUrl` no nulos (línea base de heredados) y jobs del
   outbox pendientes.
4. **Pausa del disparador del cleanup de chat** durante la ventana de despliegue (acción del operador sobre el cron
   que llama a `/api/chat/cleanup`, autorizada junto con el despliegue). Se reanuda sólo cuando la versión nueva
   atiende todas las solicitudes (§2.2, «Superposición»).

**Despliegue:**
1. M80 se aplica con el mecanismo vigente del despliegue (el mismo que aplicó M79), antes de que la versión nueva
   atienda solicitudes. Es aditiva: la versión anterior sigue funcionando sobre el esquema nuevo mientras convivan.
2. **Superposición de versiones e instancias viejas.** Durante el reemplazo, una instancia vieja puede atender
   solicitudes. Efectos posibles y su tratamiento:
   - crear algún adjunto público más: se trata como heredado (§3.10) y se cuenta después;
   - ejecutar su cleanup o su borrado de cuenta: el cleanup está pausado; el borrado de cuenta y cualquier
     escritura vieja sobre evidencias retenidas los bloquean los triggers de M80 (§6.1, «Protección de evidencias»),
     que la versión vieja no puede eludir porque no conoce la variable de sesión que los habilita;
   - procesar jobs del outbox: los jobs `cloudinary_privado` le resultan desconocidos y los marca fallidos sin
     borrarlos (`destroyTarget` devuelve `failed` para proveedores desconocidos), así que la versión nueva los
     completa después.
   - Se registra la hora en que la versión nueva atiende todo (`T_cutover`), confirmada con el despliegue de Railway
     en SUCCESS y la versión anterior detenida.
3. **Clientes desactualizados** (PWA con el bundle anterior en caché), con respuesta uniforme `410`
   `ADJUNTO_CHAT_ACTUALIZAR_APP` y el texto «Actualizá la app para enviar archivos»:
   - `POST /api/upload` con categoría `chat` → `410`; **las demás categorías no cambian** (fotos de productos,
     logos, comprobantes de otros módulos y cualquier uso legítimo existente);
   - `POST /api/chat/mensajes/[pedidoId]` con un valor **no vacío** en `imagenUrl`, `archivoUrl`, `archivoNombre`
     o `archivoTipo` → `410`, sin crear el mensaje, aunque traiga texto;
   - esos mismos campos **ausentes, `null` o `""` se aceptan y se ignoran**: un cliente viejo que manda texto con
     campos de adjunto nulos sigue funcionando (el `chat-view` actual sólo los agrega cuando hay archivo, pero otros
     clientes o versiones podrían mandarlos nulos);
   - el mismo rechazo en cualquier otra ruta de escritura de chat que hoy acepte URLs.
4. Ninguna ruta acepta una URL como adjunto desde el cutover: el único camino de entrada es el archivo
   (`multipart/form-data`) hacia la autoridad privada.

**Verificación posterior** (sólo lectura):
- Conteo de mensajes con `imagenUrl`/`archivoUrl` creados después de `T_cutover`: debe ser **0**. Los creados durante
  la superposición se informan como heredados.
- Ninguna respuesta ni evento con URL de almacenamiento (inspección de red del navegador en la matriz manual).
- Logs sin errores nuevos; conteo de rechazos `410` y de bloqueos de los triggers de protección, sin datos
  personales.
- Reanudación del cleanup y primera ejecución revisada.

**Rollback.**

| Situación | Acción |
|---|---|
| Falla el almacenamiento privado o el procesador | Sin rollback: el diseño **falla cerrado**. Las subidas responden `503` y el texto sigue funcionando. No existe ningún camino de respaldo público. Se corrige hacia adelante |
| Defecto en A0+A1 | Corrección hacia adelante sobre la rama funcional, con el ciclo normal |
| Rollback a un SHA anterior al cutover | **Prohibido** en TESTING y Production una vez publicado A0+A1. El SHA A0+A1 queda registrado como **piso de rollback** en `GIT_DEPLOY_HISTORY.md` y `CODEX_REPORT.md`. El botón de rollback de Railway no se usa por debajo del piso |

**Si igualmente se volviera por debajo del piso** (error humano o catástrofe), **no se garantiza la ausencia de
pérdida ni de exposición**. Efectos conocidos (lista no exhaustiva):
- la versión vieja vuelve a crear adjuntos **públicos** (exposición de privacidad);
- no ve `adjuntos_chat`: los adjuntos privados quedan invisibles; los objetos siguen en el proveedor;
- su cleanup intenta borrar mensajes sin texto ni URL; la FK `RESTRICT` de `adjuntos_chat.mensajeId` hace fallar ese
  paso y, con él, el resto de esa ejecución del cleanup (purgas incluidas);
- la FK **no** protege textos: lo que protege los textos y adjuntos retenidos son los triggers de M80, que siguen
  activos porque la migración no se revierte; sin retención, el borrado de cuenta viejo sobrescribe textos como hoy
  y deja huérfanos los adjuntos privados de esa cuenta (sin exposición, porque son privados);
- los jobs `cloudinary_privado` fallan y se acumulan; si llegan a 200 pueden demorar el procesamiento de los jobs
  públicos del outbox viejo, que lee los 200 más antiguos.

**Salvaguardas:**
- triggers de protección de evidencias en la base (§6.1), independientes del código;
- pausa del cron de cleanup en cada despliegue de C3;
- respaldo previo al despliegue;
- piso de rollback registrado y visible en los traspasos.

**Procedimiento de recuperación** (con autorización del operador):
1. Pausar el cron de cleanup.
2. Redesplegar el SHA del piso (o uno posterior certificado).
3. Conteos de sólo lectura: adjuntos públicos creados en la ventana, mensajes que perdieron referencias, jobs
   fallidos y bloqueos de los triggers.
4. Ejecutar la reconciliación contra el proveedor (§3.10) y la regla única de destino (§3.13) para cuentas
   eliminadas en la ventana.
5. Los adjuntos públicos creados en la ventana siguen la regla de heredados; el cierre de F-T7-07 se posterga.
6. Restaurar desde el respaldo sólo como último recurso y con autorización expresa.
7. Registrar el incidente en `FINDINGS.md`.

**Pisos de las subfases siguientes:**
- **B:** sin piso propio. Volver a A deja sin acciones invitadas y no pierde datos.
- **C:** se entrega en dos commits, **C-lectura** (M82, máscara de §5.2, proyección con `autorInvitado`) y
  **C-escritura** (rutas invitadas de envío). Pueden promoverse juntos. Volver por debajo de C dejaría los mensajes
  invitados enmascarados para el negocio (sólo visual, reversible al redesplegar). Requiere autorización del
  operador como emergencia; la vía normal es corregir hacia adelante.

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

### 3.2 Admisión, solicitud única y tamaños (H1)

- **Formato.** Un solo `multipart/form-data` por adjunto con `file`, `texto` opcional (máximo 2000 caracteres, mismo
  saneado y filtro de teléfonos) y `idempotencyKey` (UUID v4, en cabecera `Idempotency-Key` para conocerla antes de
  leer el cuerpo). El navegador ya no sube a una URL y luego la envía.
- **Tamaños de entrada:** imagen hasta 10 MB y PDF hasta 5 MB, como hoy. Tope del cuerpo completo: 10,5 MB.

**Orden de admisión, todo antes de leer el cuerpo:**

| Paso | Control | Rechazo |
|---|---|---|
| 1 | Autorización preliminar barata (sesión o cookie y pertenencia del pedido) | La uniforme de la familia |
| 2 | `Content-Length` declarado mayor que 10,5 MB | `413` sin leer |
| 3 | **Admisión en memoria por réplica:** como máximo 3 subidas en vuelo (1 procesando y 2 en cola) y 24 MB de bytes reservados en vuelo. Se reserva el `Content-Length` declarado, o el tope de 10,5 MB si no viene | `503 ADJUNTO_OCUPADO` con `Retry-After: 5` |
| 4 | **Admisión durable (T0, §3.9):** revalidación bajo bloqueo, idempotencia por clave y cuota del actor (§3.9.2), con registro del intento | `429 CUOTA_ADJUNTOS` / respuesta de replay |
| 5 | **Lectura con tope real:** se lee `req.body` como flujo contando bytes y se corta al pasar 10,5 MB, haya o no `Content-Length` y aunque mienta | `413` y el intento queda `rechazado` |
| 6 | Interpretación del multipart sobre el buffer ya acotado (`new Response(buffer, { headers }).formData()`); nunca `req.formData()` sobre el flujo sin tope | `400` |

- **Compatibilidad con navegadores y PWA.** `fetch` y `XMLHttpRequest` con `FormData` envían `Content-Length`, y el
  envío desde el share-target de la PWA también arma un `FormData` en la página. Aun así, la ausencia de
  `Content-Length` no se rechaza: el tope real del paso 5 es el control. Pruebas con y sin la cabecera, con valor
  falso menor que el cuerpo y con transferencia por bloques.
- **Proxy de Railway.** El límite de cuerpo del proxy de Railway, si existe, se confirma en la prueba técnica inicial;
  el tope propio no depende de él.
- **Tipo real.** Por bytes y por decodificación o análisis; el MIME y la extensión declarados nunca deciden.
- **Rechazados:** SVG, GIF, HEIC/HEIF, AVIF, TIFF, imágenes animadas o multipágina, y cualquier otro formato.
- La reserva en memoria se libera al terminar la solicitud por cualquier camino (incluida la desconexión del
  cliente).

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

### 3.4 PDF: validación estructural y reconstrucción (DP-1, ajuste 7, H3)

**Principio.** La ausencia de contenido activo se obtiene **por construcción**: el resultado sólo contiene lo que una
lista positiva permite copiar. La búsqueda de nombres prohibidos (denylist) se conserva como rechazo temprano y como
comprobación adicional, pero **no acredita** nada por sí sola. Buscar cadenas en los bytes queda descartado (§7.1 de
F19-C).

**Límites aplicados durante el análisis, no después:**

| Recurso | Límite | Cómo se aplica mientras se procesa |
|---|---|---|
| Entrada | 5 MB | Antes de empezar (§3.2) |
| Objetos indirectos | 20 000 | Se cuentan al enumerar la tabla xref, antes de resolver objetos |
| Páginas | 20 | Al recorrer el árbol de páginas |
| Profundidad de diccionarios, arreglos y árbol de páginas | 64 | Recorrido iterativo con pila explícita y contador (sin recursión del lenguaje) |
| Descompresión acumulada | 50 MB | Cada flujo se decodifica con un tope de salida (por ejemplo `zlib` con `maxOutputLength`) y un contador acumulado; se corta al pasarlo |
| Filtros por flujo | Como máximo 2 encadenados, de la lista `FlateDecode`, `ASCIIHexDecode`, `ASCII85Decode`, `LZWDecode`, `RunLengthDecode`; las imágenes `DCTDecode`, `JPXDecode`, `CCITTFaxDecode`, `JBIG2Decode` se copian sin decodificar | Al leer cada flujo |
| Salida | 10 MB | Contador durante la escritura |
| Tiempo y memoria | §3.5 | Límites del proceso hijo |

Si la biblioteca elegida materializa estructuras sin permitir estos cortes, los límites del proceso (§3.5) son la
contención efectiva, y eso se declara en la evaluación (§3.4.1).

**Pasos:**

1. **Análisis** con un analizador de PDF real. Rechazo si no se puede analizar, está cifrado (`/Encrypt`), pasa un
   límite o el xref no es coherente.
2. **Rechazo temprano** si aparece en cualquier objeto, con nombres normalizados (escapes `#xx` resueltos) e
   incluidos los de `ObjStm`: `/JS`, `/JavaScript`, `/Launch`, `/SubmitForm`, `/ImportData`, `/GoToE`, `/GoToR`,
   `/RichMedia`, `/EmbeddedFile`, `/EmbeddedFiles`, `/FileAttachment`, `/XFA`, `/OpenAction` o `/AA`. Es un filtro
   barato, no la garantía.
3. **Reconstrucción por lista positiva.** Se crea un documento nuevo y, por cada objeto que se copia, se construye un
   diccionario nuevo sólo con las claves permitidas para su tipo; toda otra clave se descarta:

   | Tipo | Claves copiadas |
   |---|---|
   | Catálogo | `/Type /Pages` (nuevo, sin nada heredado) |
   | Página | `/Type /Parent /MediaBox /CropBox /Rotate /Resources /Contents` |
   | Recursos | `/Font /XObject /ExtGState /ColorSpace /Pattern /Shading /ProcSet` |
   | `XObject` imagen | Claves de imagen (`/Width /Height /BitsPerComponent /ColorSpace /Filter /DecodeParms /Decode /Mask /SMask /Interpolate`) |
   | `XObject` de formulario | `/BBox /Matrix /Resources` y su flujo, con la misma lista aplicada a sus recursos (profundidad máxima 8) |
   | Fuentes y descriptores | Claves tipográficas y flujos `FontFile*` |
   | `ExtGState`, patrones y sombreados | Claves gráficas de su tipo |

   - **No se copia nada más:** ni anotaciones (incluidos los enlaces `Link`, `/URI` y `/GoTo` internos, que se
     eliminan todos), ni formularios, ni marcadores, ni metadatos, ni acciones, ni nombres, ni estructura lógica.
   - Los flujos de contenido de las páginas se copian como bytes: describen el dibujo y no pueden ejecutar acciones
     por sí mismos; son los que dan la legibilidad.
4. **Comprobación del resultado.** Se analiza el documento reconstruido con los mismos límites y se exige que no
   contenga ninguna clave fuera de la lista positiva ni ningún nombre del paso 2. Si falla, se rechaza.

**Rechazo para el usuario:** «No pudimos procesar este PDF. Enviá una captura de pantalla del comprobante.»

**Firmas digitales.**
- Una firma PDF cubre rangos de bytes del archivo original. Cualquier reconstrucción la invalida, y además se
  descartan los campos `/Sig` del `AcroForm`.
- **Consecuencia aceptada y comunicada:** el PDF que recibe la otra parte conserva el contenido visible, pero **no
  la validez de la firma**. El chat lo muestra como «Copia del comprobante, sin firma digital».
- Si un reclamo necesitara el original firmado, se pide fuera del chat por soporte. DeliGO no conserva el original
  porque contiene precisamente el contenido no neutralizado.

**Lo que la reconstrucción no garantiza** (sin promesa de seguridad absoluta):
- Reduce la superficie de ataque al quitar acciones, scripts, adjuntos embebidos, formularios, enlaces y
  anotaciones.
- **No** elimina vulnerabilidades del visor del destinatario en fuentes, imágenes o flujos de contenido, que se copian
  tal cual para conservar la legibilidad.
- Mitigaciones: entrega siempre como `attachment` con `nosniff` y `CSP sandbox`; DeliGO nunca lo muestra dentro de su
  origen.
- No es antivirus ni detecta comprobantes falsos; la veracidad la evalúa el negocio, como hoy.

#### 3.4.1 Evaluación de biblioteca (DP-1, sin instalar)

**Criterios** (todos obligatorios):
1. Mantenimiento activo (versiones recientes y correcciones de seguridad atendidas).
2. Licencia compatible con un producto comercial cerrado (MIT, Apache-2.0, BSD).
3. Acceso al modelo de objetos completo (xref, objetos indirectos, `ObjStm`) y **decodificación de flujos bajo
   control del llamador**, para aplicar los límites durante el análisis.
4. Escritura de un documento nuevo a partir de diccionarios construidos (lista positiva).
5. Lenguaje con memoria segura para el análisis (JavaScript puro), por lo explicado en §3.5.
6. Comportamiento ante archivos malformados: error controlado, sin cuelgues ni consumo desbocado, con un corpus de
   fuzzing.
7. Funciona bajo Bun en el proceso hijo y en la imagen de Railway.
8. Tamaño y dependencias transitivas acotados (revisión de `bun.lock`).

**Candidatas a evaluar** (estado de mantenimiento y licencia a verificar, no se da por sabido):

| Candidata | Tipo | A verificar |
|---|---|---|
| `pdf-lib` | JavaScript puro, análisis y escritura | Su última versión publicada es antigua; sin mantenimiento activo no cumple el criterio 1 |
| Forks mantenidos de `pdf-lib` (por ejemplo `@cantoo/pdf-lib`) | Ídem | Actividad, licencia, `ObjStm` y control de la decodificación |
| `pdfjs-dist` (Mozilla) | Analizador sin escritura | Útil para la comprobación del resultado y la extracción de texto de las pruebas de legibilidad; no reconstruye |
| `qpdf` | Binario nativo | Validación y normalización estructural fuerte, pero **no es un sanitizador**: conserva acciones y scripts si no se los quita. Sólo serviría como paso previo de normalización, siempre seguido de la reconstrucción por lista positiva, y exige cambiar la construcción de la imagen de Railway |
| MuPDF (WASM) | Nativo compilado | Licencia AGPL o comercial: en principio no cumple el criterio 2 |

**Regla de decisión:** si una biblioteca JavaScript cumple los ocho criterios en la prueba técnica inicial de A1, se
propone al operador con su versión exacta (DC-2). Si ninguna cumple, se presenta DC-1.

### 3.5 Proceso aislado de procesamiento (DP-1, H1, H3)

**Qué aísla y qué no.**

| Tipo de aislamiento | ¿Lo da el proceso hijo? | Detalle |
|---|---|---|
| **De fallos** | Sí | Un fallo nativo de `libvips`, un cuelgue o un consumo excesivo terminan el hijo, no el servidor |
| **De recursos** | Sí, con límites | Tiempo por trabajo con `SIGKILL`; memoria vigilada por el padre (RSS en `/proc/<pid>/status`) y, si la imagen lo permite, `RLIMIT_AS` al crear el hijo |
| **De seguridad** | **Limitado** | Un atacante que lograra ejecutar código en el hijo tendría el mismo usuario, el mismo filesystem y la misma red que el servidor |

**Evaluación de la superficie de seguridad del hijo** (a verificar en la imagen de Railway, prueba técnica de A1):

| Superficie | Situación esperada | Medida |
|---|---|---|
| Entorno propio | El hijo arranca con entorno vacío salvo `PATH` | Sin secretos en su propio entorno |
| Entorno de otros procesos | Con el mismo usuario, `/proc/<pid-del-padre>/environ` es legible y contiene los secretos del servidor | Evaluar: (a) ejecutar el hijo con otro usuario sin privilegios, si el contenedor lo permite; (b) marcar el padre como no volcable (`PR_SET_DUMPABLE = 0`), que restringe esos archivos de `/proc`. Si ninguna funciona en Railway, es un residual (DC-4) |
| Filesystem | Lectura del directorio de la aplicación y escritura donde el usuario pueda | El hijo recibe los bytes por `stdin` y responde por `stdout`; no abre archivos. Prueba estática de que su código no importa módulos de filesystem ni de red |
| Red | Sin aislamiento por proceso en Railway | Propiedad del código (sin llamadas de red), no un bloqueo del sistema operativo. Se declara |
| Límites del sistema | `RLIMIT_AS`, `RLIMIT_CPU` y `RLIMIT_NOFILE` al crear el hijo, si Bun y la imagen lo permiten | Verificar en la prueba técnica; si no, quedan el tiempo con `SIGKILL` y la vigilancia de memoria |

**Consecuencia de diseño.** Como el aislamiento de seguridad es limitado, se reduce la probabilidad de ejecución de
código en el hijo:
- el análisis de PDF usa una biblioteca de **JavaScript puro** (criterio 5 de §3.4.1), sin código nativo;
- las imágenes usan `sharp`/`libvips` (nativo), con: sólo JPEG, PNG y WebP; versión mantenida al día; límites de
  píxeles y tamaño; y, si la versión de `sharp` lo ofrece, bloqueo de los cargadores y operaciones no usados
  (a verificar).

**Pool y límites (H1):**
- **1 proceso de procesamiento por réplica** al empezar, de larga vida, reciclado cada 200 trabajos o al superar el
  límite de memoria. La cola de espera es la de la admisión en memoria (§3.2: 2 en cola).
- Se escala a 2 **sólo** si las mediciones de §8.3 muestran memoria disponible y latencia que lo justifiquen, con
  autorización informada.
- Tiempo por trabajo: 15 s imagen y 10 s PDF; al vencer, `SIGKILL` y se recrea el hijo.
- Memoria: el padre termina el hijo si el RSS supera el presupuesto de §3.6.
- `sharp` dentro del hijo: `sharp.cache(false)` y `sharp.concurrency(1)`.
- No tiene credenciales del almacenamiento: sube el padre.

### 3.6 Presupuestos de recursos (ajuste 8, H1)

**Ningún valor de esta tabla está medido.** Son estimaciones y objetivos a verificar con el protocolo de §8.3; la
columna «Estado» cambia a «medido» sólo con evidencia registrada.

| Métrica | Presupuesto objetivo | Base de la estimación | Estado |
|---|---|---|---|
| RSS máximo del hijo procesando una imagen de 12 MP | ≤ 300 MB | Decodificación con reducción al cargar de `libvips` | Estimación, a medir |
| RSS máximo del hijo procesando un PDF de 5 MB | ≤ 300 MB, con el presupuesto de descompresión de 50 MB | Tamaño de entrada más objetos en memoria | Estimación, a medir |
| Bytes de cuerpos en memoria por réplica | ≤ 24 MB reservados (§3.2) más el trabajo en curso | Admisión en memoria | Valor de diseño |
| RSS adicional por réplica | ≤ 350 MB (1 hijo más los buffers admitidos) | Suma de los anteriores | Estimación, a medir |
| CPU por imagen de 12 MP (p95) | ≤ 1,5 s | Recodificación JPEG de 2560 px | Estimación, a medir |
| CPU por PDF de 5 MB (p95) | ≤ 2 s | Análisis y reescritura | Estimación, a medir |
| Latencia total de una subida (p95, sin la red del usuario) | ≤ 5 s | Admisión + procesamiento + `put` + transacciones | Estimación, a medir |
| Concurrencia | 1 en proceso y 2 en cola por réplica | Inicio conservador (H1) | Valor de diseño |
| Memoria base del servicio sin adjuntos | Línea base | Métricas de Railway antes de A1 | A medir |

**Regla de ajuste:** si una medición supera un presupuesto, se reducen los límites de entrada o la cola antes de
certificar. La concurrencia sólo sube con mediciones que dejen margen de memoria, informándolo (DC-3 si hacen falta
más recursos).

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
4. Verificar la integridad criptográfica: `sha256(bytes) = sha256` registrado (no sólo el tamaño). Si no coincide,
   503 genérico y aviso sin datos.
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
- Se entregan **siempre** como `attachment`, también las imágenes, porque no fueron neutralizados (§3.10).
- Desde A0, **los navegadores dejan de recibir la URL**.
- El objeto **sigue siendo público** para quien ya tenga la URL, hasta que el cleanup lo borre o se migre a privado
  por una retención (§3.10).

### 3.9 Registro, idempotencia, cuotas y vinculación (H1, H2)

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

**Huella canónica (H2).**
`huella = SHA-256("deligo:adjunto:v1" ‖ autorTipo ‖ autorRef ‖ pedidoId ‖ SHA-256(bytes originales) ‖
SHA-256(texto saneado en NFC))`, con separadores de longitud fija.
- Clave única: `(pedidoId, autorTipo, autorRef, idempotencyKey)`.
- **Misma clave y misma huella:** es el mismo envío; se reanuda o se devuelve el mismo mensaje.
- **Misma clave y otra huella** (otro archivo u otro texto): `409 IDEMPOTENCIA_CONFLICTO`, sin efectos.
- La fila guarda también `sha256` (del resultado neutralizado), que es el que se verifica al recuperar el objeto.

**Estados de `adjuntos_chat`:**

| Estado | Significado | Cuenta para |
|---|---|---|
| `admitido` | Intento registrado en T0, antes de leer el cuerpo | Cuotas de intentos |
| `rechazado` | Cuerpo excedido, formato inválido, procesamiento fallido o abandono; nunca hubo objeto | Cuotas de intentos |
| `pendiente` | Procesado; objeto aún no confirmado (`subidoEn` nulo) o confirmado | Intentos y almacenamiento |
| `vinculado` | Mensaje creado | Intentos, almacenamiento e histórico |
| `descartado` | No se vinculará; borrado encolado | Intentos |
| `eliminando` | Borrado decidido y reclamado por el worker (§3.13) | Intentos |
| `eliminado` | Objeto borrado y verificado | Intentos e histórico |

**Flujo** (cada transacción vuelve a leer después de bloquear; orden de bloqueo de §3.9.1):

| Paso | Dónde | Acción |
|---|---|---|
| 1 | Memoria | Admisión por réplica (§3.2, pasos 1–3) |
| 2 | **T0** | Bloqueos y revalidación (§3.9.1). Si la clave existe → **replay** (abajo). Si no: cuota del actor (§3.9.2) e inserción en `admitido` |
| 3 | Memoria | Lectura con tope real y multipart (§3.2, pasos 5–6). Si falla → `rechazado` (transacción corta) |
| 4 | Proceso hijo | Validar y neutralizar (§3.3–§3.5). Si falla → `rechazado` con el motivo tipificado, sin contenido |
| 5 | **T1** | Bloqueos y revalidación. CAS `admitido → pendiente` con `huella`, `sha256`, metadatos, `storageKey = chat-adjuntos/<id>` y **lease de subida** (`subidaLeaseHasta = clock_timestamp() + 90 s`) |
| 6 | Proveedor | `put` privado con `overwrite: false` (fuera de toda transacción) |
| 7 | **T2** | Bloqueos y revalidación. CAS `pendiente → vinculado` (exige `subidoEn`, lo fija si el `put` respondió bien). Inserta `ChatMensaje`, `mensajeId`, `chatRevision + 1` |
| 8 | Después del commit | Evento realtime con la proyección (§3.7), push existente y respuesta |

**Replay con la misma clave (H2):**
- **Siempre** pasa por los bloqueos y la revalidación de autorización de T0. Si el actor perdió el acceso, recibe la
  respuesta uniforme de su familia aunque el mensaje exista.
- La huella se recalcula con el cuerpo recibido (se lee con el mismo tope; se cuenta como intento); otra huella →
  `409`.
- Según el estado: `vinculado` → el mismo mensaje (200); `pendiente` con lease vigente de otra solicitud → `409
  ADJUNTO_EN_CURSO` con `Retry-After: 2`; `pendiente` con lease vencido → toma el lease y sigue en el paso 6 o 7;
  `admitido` de una solicitud que no terminó → sigue desde el paso 3; `rechazado`, `descartado`, `eliminando` o
  `eliminado` → `410 ADJUNTO_VENCIDO` (el cliente usa una clave nueva).

Nunca se crean dos mensajes (resuelve **F-T7-05**).

**Casos del proveedor (H2):**

| Caso | Resolución |
|---|---|
| Dos `put` simultáneos de la misma fila | Sólo el poseedor del lease sube; el otro recibe `409 ADJUNTO_EN_CURSO` |
| Resultado perdido (el `put` terminó, la respuesta no llegó) | El reintento con la misma clave toma el lease vencido; el `put` con `overwrite: false` informa que el objeto existe (comportamiento a confirmar en la prueba técnica); se **descarga y se verifica su SHA-256** contra `sha256`; si coincide, se fija `subidoEn` y se sigue a T2 |
| Objeto existente con otro contenido | Incidente de integridad: no se vincula, la fila pasa a `descartado`, se encola el borrado y se registra un aviso sin datos |
| Cancelar la solicitud local | **No** cancela la operación remota: el proveedor puede terminar el `put` después. Lo cubren el lease, la verificación diferida y la reconciliación |
| Proveedor que confirma tarde (el objeto aparece después de un timeout o de un borrado) | Ver «Objetos tardíos» en §3.10 |
| Proceso caído entre los pasos 5 y 7 | El barrido de huérfanos |

**Fallos de la revalidación en T1 o T2:** permiso perdido o chat cerrado → la fila pasa a `descartado` en la misma
transacción y se encola su borrado. Respuesta uniforme de la familia. Nunca queda un objeto sin fila ni una fila sin
borrado (resuelve **F-T7-06**).

**Barrido de huérfanos** (dentro del cron de cleanup):
- Una transacción con `FOR UPDATE SKIP LOCKED` sobre filas `admitido` o `pendiente` con `creadoEn` anterior a 1 hora
  y lease vencido, en lotes de 256 ordenados por `creadoEn`.
- `admitido` → `rechazado` (abandono, sin objeto). `pendiente` → `descartado` y job de borrado en la misma
  transacción.
- Las filas de origen `heredado` con retención vigente no se descartan: se reintentan (§3.10).

**Carreras resueltas:**

| Carrera | Resolución |
|---|---|
| T2 frente al barrido | Ambos bloquean la fila: el barrido con `SKIP LOCKED` y exigiendo lease vencido; T2 con el CAS que exige `pendiente`. Gana uno; el otro no hace nada. Si gana el barrido, T2 responde `410` |
| Dos reintentos simultáneos | Clave única, bloqueos y lease serializan; el segundo ve el estado del primero |
| Revocación entre pasos | Cada transacción revalida bajo bloqueos compartidos que la revocación debe esperar (§3.9.1) |
| Borrado de cuenta o retención durante el envío | Bloquean el mismo pedido (orden de §2.6); T2 los ve después del bloqueo |

#### 3.9.1 Revalidación transaccional del actor (H6)

**Garantía.** La revalidación no es sólo una relectura: dentro de T0, T1, T2 y cualquier escritura de chat se toman
bloqueos `FOR SHARE` sobre las **filas de autoridad** del actor. Toda revocación escribe esas filas (`UPDATE` toma `FOR
NO KEY UPDATE` y `DELETE` toma `FOR UPDATE`, ambos incompatibles con `FOR SHARE` en PostgreSQL). Por eso una
revocación concurrente o se confirma antes (y la escritura la ve y se rechaza) o espera a que la escritura termine
(y la escritura quedó ordenada antes de la revocación). No hay ventana intermedia.

**Orden de bloqueo** (compatible con §2.6 de F19-C):
1. `pedidos` del pedido `FOR UPDATE`;
2. `negocios` del pedido `FOR SHARE` (sólo para actores del negocio);
3. filas de autoridad del actor `FOR SHARE`;
4. fila de límites del actor `FOR UPDATE` (§3.9.2), siempre la última;
5. filas de `adjuntos_chat`.

| Actor | Filas de autoridad bloqueadas `FOR SHARE` | Revocaciones que esperan |
|---|---|---|
| Cuenta cliente | Sesión de la cookie y fila `clientes` | Cierre de sesión, bloqueo y borrado de cuenta |
| Dueño | Sesión de la cookie (y `negocios` del paso 2) | Cierre de sesión, suspensión del negocio |
| Terminal PyR | Fila de la terminal y su configuración de scopes | Revocación de la terminal o de su scope |
| Personal PyR | Sesión, fila del empleado o cuenta operativa y su asignación al área `pyr` | Baja, cambio de área, cierre de sesión |
| Invitado | `sesiones_invitado` y `accesos_pedido_invitado` de esa sesión y pedido | Cierre de la sesión invitada, revocación del permiso |

- **Comprobación previa a la implementación:** inventariar cada camino de revocación y confirmar que escribe la fila
  bloqueada; un camino que no la escriba se adapta para que lo haga (sin cambiar su comportamiento visible). Esto
  cierra F-T7-11 para adjuntos y texto.
- **Inversión con `repartidor/ubicacion`:** ese camino toma `negocios FOR SHARE` y luego actualiza `pedidos`. Las
  escrituras de chat toman `pedidos` y luego `negocios FOR SHARE`: dos bloqueos compartidos son compatibles, así que no
  hay interbloqueo. La confirmación sí puede interbloquearse (§4.2).

**Chat abierto para escribir:** el estado no es terminal (`entregado`/`cancelado`); para PyR, los estados activos
vigentes.

#### 3.9.2 Cuotas durables, atómicas y serializadas por actor (H1)

**Autoridad serializada por actor.** Tabla `limites_actor` (M80) con una fila por `(actorTipo, actorRef)`, creada con
`INSERT … ON CONFLICT DO NOTHING` y bloqueada `FOR UPDATE` como **último** bloqueo de T0 (§3.9.1). Todas las
solicitudes de un mismo actor, sobre cualquier pedido, se serializan en esa fila; actores distintos no compiten.
- **Sin elevar bloqueos de sesión:** la sesión invitada sólo se bloquea `FOR SHARE` (autoridad); la cuota global de la
  sesión vive en `limites_actor`, nunca en un `FOR UPDATE` sobre `sesiones_invitado`. Así no hay dos transacciones con
  `FOR SHARE` sobre la sesión intentando pasar a `FOR UPDATE` (interbloqueo clásico de elevación).
- Con la fila bloqueada, los conteos se hacen sobre `adjuntos_chat` (y sobre `chat_mensajes` para el texto, §5.3) con
  índices por actor y fecha; son exactos entre réplicas.

**Qué se cuenta (H1):**
- **Cuotas de intentos:** todas las filas del actor creadas en la ventana, en cualquier estado (`admitido`,
  `rechazado`, `descartado`, …). Los intentos costosos que fallan cuentan igual que los aceptados.
- **Almacenamiento del pedido:** suma de `bytes` de las filas `pendiente` y `vinculado` (objetos que existen o pueden
  existir). Las eliminadas no ocupan almacenamiento.
- **Histórico del pedido:** filas `vinculado` + `eliminando` + `eliminado`, para que borrar no habilite cargas
  ilimitadas.

| Ámbito | Invitado | Cuenta cliente | Negocio, Terminal y personal |
|---|---|---|---|
| Intentos por actor y pedido | 5 por minuto, 20 por día | 5 por minuto, 30 por día | 10 por minuto, 60 por día |
| Intentos por actor, todos los pedidos | 40 por día | 60 por día | 200 por día por negocio |
| Almacenamiento por pedido | 50 MB | ídem | ídem |
| Histórico por pedido | 60 adjuntos | ídem | ídem |

- Los valores son pilotos y F19-D los calibra. El limitador en memoria por IP se conserva como capa blanda, nunca como
  identidad (F-T7-22).
- **Retención de filas para las cuotas:** las filas `rechazado` y `descartado` se purgan a los 30 días (las ventanas
  más largas son de un día); las demás viven mientras exista su mensaje o su evidencia.

### 3.10 Proveedor, objetos tardíos, reconciliación y adjuntos heredados (H2, H4)

- **Sin configuración privada** (`PrivateEvidenceStorageNotConfiguredError`): subidas y descargas responden 503
  `ADJUNTO_NO_DISPONIBLE`; el texto sigue funcionando y el arranque no falla. Nunca hay respaldo público.
- **`get` fallido:** 503 sin URL alternativa.
- **Outbox de borrado** (`chat_attachment_deletion_jobs`):
  - los jobs `cloudinary_privado` se ejecutan con el `delete` del almacén privado, nunca con el cliente público;
  - **[ajuste]** tope de 20 intentos con espera creciente; al alcanzarlo, el job queda marcado y se cuenta en la
    respuesta del cron (sin datos);
  - el worker reclama los jobs con `FOR UPDATE SKIP LOCKED` en lotes.

**Objetos tardíos y jobs ya completados (H2).** Un `put` cancelado localmente o que respondió con timeout puede
materializarse en el proveedor después, incluso después de un borrado exitoso.
- **Verificación diferida:** un job exitoso no se elimina; se marca `completadoEn` y `verificarDespuesDe =
  completadoEn + 24 h`. Pasado ese plazo, se repite el `delete` (idempotente; acepta `not found`) y recién entonces
  se marca `verificadoEn`. Las filas verificadas se purgan a los 30 días.
- **Reconciliación contra el proveedor** (job semanal, en lotes y respetando los límites de la API administrativa del
  proveedor, a verificar):
  1. lista los objetos con prefijo `chat-adjuntos/`;
  2. todo objeto sin fila `pendiente` o `vinculado` (o con fila `descartado`, `eliminando` o `eliminado`) y con más de
     24 h se encola para borrar;
  3. lista los objetos públicos de la carpeta de chat de `guardarArchivo` y encola el borrado de los que no tengan
     un mensaje que los referencie (huérfanos públicos de la subida en dos pasos o de ventanas de superposición);
  4. informa conteos sin datos.

**Adjuntos heredados (URL públicas):**
- Siguen visibles por proxy y **siempre como `attachment`**, también las imágenes, porque no fueron neutralizados (una
  etiqueta `<img>` las sigue mostrando: ignora `Content-Disposition`). Con `nosniff` y `CSP sandbox`. Las rutas
  alias de PyR dejan de usar `inline`.
- El cleanup de 10 días por mensaje los borra como hoy, salvo retención (§3.11).

**Migración durable de heredados retenidos (H4).** Cuando una retención cubre un heredado, se migra a privado sin
llamadas remotas dentro de transacciones y sin perder el original:

| Paso | Dónde | Acción |
|---|---|---|
| 1 | Transacción de la retención (bloqueo del pedido) | Crea la fila `adjuntos_chat` `pendiente` con `origen = heredado`, `mensajeOrigenId` y `storageKey` nuevo. El mensaje conserva su URL |
| 2 | Worker, fuera de transacción | Descarga el objeto público con `redirect: "error"` y tope de tamaño; calcula su SHA-256; `put` privado **sin recodificar** (es evidencia) con `overwrite: false`; descarga de verificación del objeto privado y comparación de SHA-256 |
| 3 | Transacción corta (bloqueo del pedido) | CAS `pendiente → vinculado` con `sha256`, vincula `mensajeId = mensajeOrigenId`, limpia `imagenUrl`/`archivoUrl` del mensaje (habilitado por la variable de sesión de la regla de destino) y encola el borrado del objeto público |
| 4 | Outbox | Borra el objeto público **sólo después** del paso 3 |

- Si el paso 2 falla, se reintenta con espera creciente; mientras tanto la retención protege el heredado del cleanup y
  el original sigue intacto.
- Si la retención termina antes de completar la migración, la fila pasa a `descartado` (borra la copia privada, si
  existe) y el heredado vuelve a la regla de 10 días.
- Un objeto privado subido sin llegar al paso 3 lo encuentra la reconciliación.

**F-T7-07 (H4):**
- Queda resuelto para todo adjunto nuevo desde el cutover.
- **No se declara resuelto para los públicos históricos** sólo por ausencia de referencias en la base. El cierre exige,
  todo verificado y registrado:
  1. cero mensajes con `imagenUrl`/`archivoUrl` no nulos;
  2. cero jobs públicos pendientes o sin verificar;
  3. la reconciliación lista **cero objetos** en la carpeta pública de chat del proveedor;
  4. una muestra de URLs públicas antes conocidas responde `404` después del borrado con invalidación (la duración de
     la caché del CDN se confirma en la prueba técnica).

### 3.11 Retención y plazos de borrado (DP-2, DP-3, ajustes 5 y 6, H4)

**Requisito** (§7.1 de F19-C y DP-3): la retención por reclamo opera antes de cualquier borrado irreversible,
incluido el borrado de cuenta.

**Tabla `retenciones_pedido` (M80, DP-2)**, genérica para cuenta e invitado:
- `id` (PK); `pedidoId` (FK `pedidos` `RESTRICT`); único `(id, pedidoId)` para las FK compuestas;
- `motivo` ∈ {`reclamo`, `contracargo`, `requerimiento_legal`, `seguridad`};
- `alcance` ∈ {`pedido`, `seleccion`}:
  - `pedido`: todos los adjuntos y mensajes del pedido (cuando todavía no se sabe qué es evidencia);
  - `seleccion`: sólo los elementos de `retenciones_elementos`;
- `desde`, **`hasta` NOT NULL** con `hasta ≤ desde + 90 días` (vencimiento obligatorio, DP-3);
- `resueltaEn`, `estadoFinal` ∈ {`resuelta`, `renovada`, `vencida`};
- `creadaPor` y `resueltaPor` (ids de SuperAdmin).

**Elementos seleccionados ligados al pedido (H4).** `retenciones_elementos` lleva `pedidoId` y:
- FK compuesta `(retencionId, pedidoId)` → `retenciones_pedido (id, pedidoId)`;
- FK compuesta `(adjuntoId, pedidoId)` → `adjuntos_chat (id, pedidoId)` (único `(id, pedidoId)` en la tabla nueva);
- para mensajes, un trigger `BEFORE INSERT OR UPDATE` comprueba que `chat_mensajes.pedidoId` del `mensajeId` sea el
  mismo `pedidoId`. Se usa trigger y no FK compuesta para no crear un índice único nuevo sobre `chat_mensajes` en M80.
  `chat_mensajes.pedidoId` no se actualiza en ningún camino (se confirma en la implementación con un contrato
  estático).
- La base rechaza, así, un elemento de otro pedido aunque el código fallara.

**Renovación:** una acción auditada nueva crea otra fila (la anterior queda `renovada`), con motivo y hasta 90 días
más. No hay retención indefinida: si nadie la renueva, vence sola. Se recomienda pasar de `pedido` a `seleccion`
apenas se identifiquen las evidencias («sólo las evidencias necesarias»).

**Vigente** = sin `resueltaEn` y `hasta > now()`. **Gracia:** 30 días después de la resolución o del vencimiento,
como en §5.3 de F19-C.

**Plazo de borrado: una sola fórmula con prioridad explícita (H4).**

1. **Primero, la retención:** si el elemento está cubierto por una retención vigente o en gracia → `conservar`.
   Ningún plazo normal la supera.
2. **Si no hay cobertura**, el adjunto privado se borra al llegar a
   `plazo = min(vinculadoEn + 30 días, cierre + 10 días)`, donde `cierre` = `entregadoFecha` o `canceladoFecha`; si
   el pedido no tiene cierre registrado, el término no existe y vale sólo `vinculadoEn + 30 días`.
3. **Tras una retención** que cubría el elemento: `plazo = max(plazo del punto 2, fin de la retención + 30 días)`.

- Los 30 días desde la vinculación son un **tope absoluto** sin retención: un pedido que cierra al día 25 borra sus
  adjuntos al día 30 (5 días después del cierre), no al 35. El término del cierre sólo puede adelantar el borrado.
- No hay contradicción con P5: todos los plazos sin retención son menores que 90 días desde el cierre.

**Sin almacenamiento indefinido accidental:**
- Sin retención, ningún adjunto `vinculado` vive más de 30 días desde su vinculación, aunque el pedido nunca cierre.
- Con retención, el máximo es el `hasta` de la última retención más 30 días, y cada retención vence en 90 días como
  máximo.
- **Verificador de invariante** (sólo lectura, en la respuesta del cron y en la verificación técnica): cero adjuntos
  `vinculado` con `vinculadoEn` anterior a 31 días que no estén cubiertos por una retención vigente o en gracia.

**Cleanup heredado (URL públicas):** conserva los 10 días por mensaje y **excluye** los cubiertos por retención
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

### 3.13 Regla única de destino: cuenta, cleanup, reclamos, P5 y C7 (ajuste 6, H4, H5)

Una sola función pura `decidirDestinoEvidencia({ elemento, pedido, retenciones, motivo, ahora })` →
`conservar` | `eliminar_ahora` | `eliminar_en(fecha)`, usada por **todos** los caminos de borrado, con la prioridad de
§3.11 (la retención primero). Nadie más decide borrar un adjunto ni sobrescribir el texto de un mensaje retenible.

| Camino | Sin retención | Con retención vigente o en gracia |
|---|---|---|
| Cleanup de adjuntos privados | Plazo de §3.11 | `conservar` |
| Cleanup de heredados | 10 días por mensaje | `conservar` (y migración durable a privado, §3.10) |
| **Borrado de cuenta** | Como hoy: texto reemplazado, punteros limpios, adjuntos a `eliminando` y encolados, todo en la misma transacción | **[ajuste, DP-3]** Se enmascara igual (`enmascaradoEn` desde C-lectura; antes, `clienteId = null`), pero **no** se sobrescribe el texto ni se borran los elementos cubiertos (todos si `alcance = pedido`, sólo los listados si `seleccion`). Los no cubiertos se borran como hoy |
| Fin de la retención de una cuenta eliminada | — | Al vencer la gracia, el cleanup sobrescribe el texto retenido con la constante y borra los adjuntos retenidos (`eliminar_ahora`) |
| Sanitización de C7 (futura) | Plazos de P5 (90 días) | `conservar`; C7 usa esta misma función y `retenciones_pedido` |
| Acción de SuperAdmin «resolver» | — | Registra `resueltaEn`; el borrado queda para el cleanup tras la gracia |

**Serialización entre retención y borrado irreversible (H4).**
- Toda decisión de borrado y toda creación, renovación o resolución de retención bloquean `pedidos` del pedido `FOR
  UPDATE` y deciden bajo ese bloqueo.
- El borrado tiene dos fases:
  1. **decisión:** bajo el bloqueo, el elemento pasa a `eliminando` y se encola el job; una retención creada después
     **revierte** `eliminando → vinculado` y cancela el job, si todavía no fue reclamado;
  2. **reclamo:** el worker, en una transacción corta con el bloqueo del pedido, vuelve a evaluar la regla y marca el
     job `reclamadoEn`; desde ese instante el borrado es irreversible. Luego llama al proveedor fuera de la
     transacción y, al confirmar, pasa el elemento a `eliminado`.
- Una retención creada entre el reclamo y la confirmación **no** puede salvar el elemento: la acción lo informa
  explícitamente a SuperAdmin y lo registra en `AuditLog`. Nunca se pierde una evidencia en silencio.

**Protección en la base (H5).** Triggers de M80 rechazan, para elementos cubiertos por una retención vigente o en
gracia:
- en `chat_mensajes`: `DELETE` y `UPDATE` que cambien `texto`, `imagenUrl`, `archivoUrl`, `archivoNombre` o
  `archivoTipo`;
- en `adjuntos_chat`: el paso a `eliminando` o `eliminado`.

La regla de destino habilita sus propias escrituras con una variable de sesión local a la transacción
(`SET LOCAL deligo.destino_evidencia = '<motivo>'`), que sólo usa cuando la regla ya decidió que el elemento no está
cubierto. El código anterior al cutover no la conoce: una escritura vieja sobre evidencia retenida falla y su
transacción se revierte, sin pérdida.

**Conciliación con P5:** P5 fija 90 días desde el cierre como máximo para datos invitados y preserva reclamos,
evidencias necesarias y registros contables. Los plazos de §3.11 son más cortos y la retención es la única excepción,
siempre con vencimiento. Ningún registro económico se toca.

**Pendiente legal ya registrado:** los plazos legales concretos (contables, fiscales, datos personales y defensa del
consumidor) requieren confirmación del asesoramiento legal del operador antes del piloto (§5.3 de F19-C). Este
diseño no fija plazos legales.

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
- **Tolerancia [ajuste, H6].** Se evalúa **dentro** de la transacción, **después** de obtener el bloqueo del
  pedido, con `SELECT clock_timestamp()` en una sentencia posterior al `FOR UPDATE`. No se usa `now()`, que en
  PostgreSQL es el inicio de la transacción y quedaría atrasado si la transacción esperó el bloqueo. Condición:
  `clock_timestamp() < pedido.fecha + toleranciaCancelacion` (0 = no cancelable). Hoy se evalúa antes y con
  `Date.now()`; la diferencia con la hora del servidor de aplicación (con la que se guardó `fecha`) queda acotada por
  el desfase de relojes, que se declara. La prueba de contrato de la cuenta se conserva.
- **Después del commit** (fuera del núcleo): las mismas notificaciones al negocio, a Operaciones y a los
  repartidores, con `sourceClienteId: null` para el invitado y el alias del snapshot.
- **Pedido de reseña:** sólo para la cuenta. Los invitados no tienen reseñas en F19; no se agregan.

### 4.2 Orden de bloqueo (H6)

**Invitado:**
1. `pedidos FOR UPDATE`.
2. `sesiones_invitado FOR SHARE` (sesión de la cookie, no revocada).
3. `accesos_pedido_invitado FOR SHARE` (sin revocar, de esa sesión) y comprobación de la ventana.
4. `clock_timestamp()` y CAS.
5. `negocios` (deuda) y reservas.

Respeta §2.6: `PedidoInvitado` no cambia y la clave no existe hasta C5. Coincide con C2 (`marcarEstadoRevisado`) y
con la cuenta (pedido → negocio → reservas). La cuenta toma además su sesión y `clientes` `FOR SHARE` (§3.9.1).

| Contraste | Resultado |
|---|---|
| Checkout F19-B | Bloquea la sesión antes de crear el pedido; no hay pedido existente en común |
| Cierre de la sesión invitada | Escribe la sesión; la acción la tiene `FOR SHARE`. Una de las dos espera. Si gana el cierre, la acción ve la sesión revocada y responde 404 |
| Cancelación o transición del negocio | Ambos bloquean primero el pedido. El CAS decide; el perdedor responde conflicto |
| Cancelación del comprador frente a `repartidor/ubicacion` | Sin solapamiento: la cancelación del comprador sólo aplica en `recibido`, `confirmado` y `aceptado`, y la ubicación sólo actualiza pedidos `en_camino` |
| **Confirmación frente a `repartidor/ubicacion`** | **Interbloqueo posible** (abajo) |
| Canje (C5) y vinculación (C6) futuros | Ya diseñados con el mismo orden global |

**Confirmación en `en_camino` frente a `repartidor/ubicacion` (preexistente).**
- `repartidor/ubicacion` ejecuta una sola sentencia que toma `negocios FOR SHARE` y luego actualiza la fila del pedido
  `en_camino` (orden negocio → pedido).
- La confirmación toma la fila del pedido con su CAS y luego actualiza `negocios.deudaTarifa` (orden pedido →
  negocio), y `en_camino` es un estado confirmable.
- Interbloqueo: la ubicación tiene `negocios FOR SHARE` y espera el pedido; la confirmación tiene el pedido y espera
  el bloqueo exclusivo de `negocios`. PostgreSQL lo detecta (tras `deadlock_timeout`, 1 s por defecto) y aborta una de
  las dos con `40P01`. Las dos son atómicas: no quedan efectos parciales, pero hoy la cuenta recibe un error 500 si la
  abortada es la confirmación. Afecta ya a la confirmación de la cuenta (hallazgo nuevo, F-C3-01).
- **Resolución en B:**
  - el núcleo `confirmarRecepcionPorComprador` se ejecuta con **reintento acotado** (3 intentos con espera breve y
    aleatoria) ante `40P01` y `40001`, para los dos compradores; es seguro porque toda la operación (CAS y deuda) está
    en la transacción y el CAS es idempotente;
  - la ubicación no se modifica en C3 (ruta certificada con MODEL-LOCK-A); una muestra abortada se pierde y la
    siguiente la reemplaza, que es el comportamiento actual ante cualquier error;
  - no se invierte el orden global: cambiar la ubicación a pedido → negocio exigiría recertificar sus pruebas de
    concurrencia y queda como endurecimiento futuro, fuera de C3.
- **Prueba:** integración con dos conexiones que fuerzan el entrelazado (barreras), comprobando que la confirmación
  termina con deuda aplicada una sola vez y que la ubicación aborta o se aplica sin estado intermedio.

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

### 5.1 Autoría explícita y enmascarado explícito (M82, H6)

- `chat_mensajes.autorInvitado boolean NOT NULL DEFAULT false`, con `CHECK (NOT "autorInvitado" OR remitente =
  'cliente')`. Es **histórica e inmutable**: la vinculación (C6) asigna `clienteId` y conserva la marca, y ningún borrado
  la cambia.
- `chat_mensajes.enmascaradoEn timestamptz NULL`: marca explícita de mensaje no disponible, independiente de la
  autoría. La fijan el borrado de cuenta (desde C-lectura) y, en el futuro, la sanitización de C7.
- Un mensaje invitado se guarda con `remitente = "cliente"`, `clienteId = null` y `autorInvitado = true`.

### 5.2 Enmascarado compatible con cuentas eliminadas (H6)

`sanitizeDeletedClientChatMessageForRead` enmascara si:
- `enmascaradoEn IS NOT NULL` (regla explícita), **o**
- `remitente = 'cliente' AND clienteId IS NULL AND autorInvitado = false AND enmascaradoEn IS NULL` (filas anteriores
  a M82 de cuentas eliminadas: compatibilidad sin backfill).

| Caso | Resultado |
|---|---|
| Mensaje de una cuenta activa | Visible |
| Mensaje de una cuenta eliminada (anterior o posterior a M82) | Enmascarado; texto original conservado sólo si hay retención (§3.13) |
| Mensaje invitado sin vincular | Visible |
| **Mensaje invitado vinculado (C6) a una cuenta que después se elimina** | El borrado de cuenta actúa por `clienteId`, fija `enmascaradoEn` y queda enmascarado; `autorInvitado = true` se conserva como autoría histórica |
| Mensaje invitado sanitizado por C7 | `enmascaradoEn` (C7) |

Todas las proyecciones pasan por la misma función (§3.7). La descarga de un adjunto cuyo mensaje está enmascarado
responde 404 por las rutas normales.

### 5.3 Lectura, escritura, revisión y no leídos

- **Rutas invitadas.** Usan sólo la cookie invitada y el resolver de C1, nunca la cookie de cuenta.
  - `GET /api/invitado/pedidos/[id]/chat?knownRevision=n`: misma semántica de `unchanged` que la cuenta. Marca
    `leido` en los mensajes `vendedor`/`repartidor` y suma la revisión, en la misma transacción y bajo el orden de
    §2.6.
  - `POST /api/invitado/pedidos/[id]/chat`: texto con el saneado y el filtro de teléfonos existentes.
  - `POST …/chat/adjunto` (§3).
- **Idempotencia del texto (M82, H6).**
  - Columnas `autorTipo`, `autorRef`, `claveIdempotencia uuid` y `huellaIdempotencia char(64)`, todas nulas en las
    filas existentes, con único parcial `(pedidoId, autorTipo, autorRef, claveIdempotencia) WHERE claveIdempotencia
    IS NOT NULL`.
  - `huellaIdempotencia = SHA-256("deligo:texto:v1" ‖ autorTipo ‖ autorRef ‖ pedidoId ‖ texto saneado en NFC)`.
  - Misma clave y misma huella → el mismo mensaje (con revalidación de autorización, como los adjuntos). Misma clave y
    otra huella → `409`.
  - Se aplica al invitado y, por el mismo núcleo, a la cuenta, sin cambiar su contrato: la clave es opcional.
- **Límites de texto invitado (H1),** contados bajo la fila de `limites_actor` (§3.9.2) sobre `chat_mensajes` por
  `autorTipo`/`autorRef`: 10 mensajes por minuto por pedido, 100 por día por sesión, 2000 caracteres por mensaje.
  Exceso → `429`. La cuenta conserva sus límites actuales.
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

### 6.1 M80 (C3-A0, publicada con A1): adjuntos privados, límites y retención

**`adjuntos_chat`:**

| Columna | Tipo |
|---|---|
| `id` | text PK (cuid); único `(id, pedidoId)` |
| `pedidoId` | FK `pedidos` `ON DELETE RESTRICT` |
| `mensajeId` | FK `chat_mensajes` `ON DELETE RESTRICT`, `UNIQUE`, nula hasta `vinculado` |
| `origen` | text, CHECK ∈ {subida, heredado} |
| `mensajeOrigenId` | FK `chat_mensajes` `RESTRICT`, `UNIQUE`, sólo para `heredado` |
| `autorTipo` | text, CHECK ∈ {cliente, invitado, negocio, pyr_terminal, pyr_personal, heredado} |
| `autorRef` | text NOT NULL |
| `idempotencyKey` | uuid NOT NULL |
| `huella` | char(64), nula en `admitido` |
| `tipo` | text, CHECK ∈ {imagen, pdf}, nula en `admitido` |
| `mimeType` | text, CHECK ∈ {image/jpeg, image/png, image/webp, application/pdf} (`image/png` sólo para `heredado`) |
| `bytes` | int, CHECK > 0, nula en `admitido` |
| `sha256` | char(64), nula en `admitido` y `rechazado` |
| `ancho`, `alto`, `paginas` | int NULL |
| `nombrePresentacion` | text ≤ 120 |
| `storageKey` | text `UNIQUE`, CHECK `LIKE 'chat-adjuntos/%'`, nula en `admitido` y `rechazado` |
| `estado` | text, CHECK ∈ {admitido, rechazado, pendiente, vinculado, descartado, eliminando, eliminado} |
| `motivoRechazo` | text tipificado, nulo salvo `rechazado` |
| `subidaLeaseHasta` | timestamptz NULL |
| `creadoEn`, `subidoEn`, `vinculadoEn`, `descartadoEn`, `eliminadoEn` | timestamptz |

**Restricciones e índices:**
- CHECK `estado IN ('admitido','rechazado','pendiente') ⇒ mensajeId IS NULL`.
- CHECK `estado = 'pendiente' ⇒ huella, sha256, storageKey NOT NULL`.
- CHECK `estado IN ('vinculado','eliminando','eliminado') ⇒ mensajeId, subidoEn, vinculadoEn NOT NULL`.
- CHECK `estado = 'descartado' ⇒ descartadoEn NOT NULL`; `estado = 'eliminado' ⇒ eliminadoEn NOT NULL`.
- CHECK `origen = 'heredado' ⇔ mensajeOrigenId IS NOT NULL` y `origen = 'heredado' ⇔ autorTipo = 'heredado'`.
- Único `(pedidoId, autorTipo, autorRef, idempotencyKey)`.
- Índices `(estado, creadoEn)` (huérfanos), `(autorTipo, autorRef, creadoEn)` y `(pedidoId, autorTipo, autorRef,
  creadoEn)` (cuotas) y `(estado, vinculadoEn)` (plazos y verificador).

**Transiciones válidas** (aplicadas por el código con CAS; los CHECK impiden estados incoherentes):
`admitido → rechazado | pendiente`; `pendiente → vinculado | descartado`; `vinculado → eliminando`;
`eliminando → vinculado` (sólo por retención antes del reclamo) `| eliminado`; `descartado → eliminado`.

**`limites_actor`:** PK `(actorTipo, actorRef)`, `creadoEn`. Sin contadores: es sólo la fila de serialización
(§3.9.2).

**`retenciones_pedido`** y **`retenciones_elementos`** (§3.11):
- CHECK de `motivo`, `alcance` y `estadoFinal`; CHECK `hasta > desde AND hasta <= desde + interval '90 days'`;
  CHECK `resueltaEn IS NULL OR estadoFinal IS NOT NULL`; índice `(pedidoId, resueltaEn, hasta)`;
- `retenciones_elementos`: `retencionId`, `pedidoId`, `adjuntoId` nullable, `mensajeId` nullable; CHECK de que
  exactamente uno de los dos no es nulo; FK compuestas `(retencionId, pedidoId)` y `(adjuntoId, pedidoId)`; trigger de
  pertenencia del mensaje al pedido; únicos `(retencionId, adjuntoId)` y `(retencionId, mensajeId)`.

**`chat_attachment_deletion_jobs`:** columnas nuevas nulas `reclamadoEn`, `completadoEn`, `verificarDespuesDe`,
`verificadoEn` y `adjuntoId`. La versión anterior las ignora (no las conoce).

**Protección de evidencias:** funciones y triggers de §3.13 sobre `chat_mensajes` (`BEFORE UPDATE OF texto,
imagenUrl, archivoUrl, archivoNombre, archivoTipo` y `BEFORE DELETE`) y `adjuntos_chat` (`BEFORE UPDATE OF estado`).
Consultan `retenciones_pedido`/`retenciones_elementos` por índice; su costo se mide en la prueba técnica.

### 6.2 M82 (C3-C): autoría invitada, enmascarado e idempotencia de mensajes

- `chat_mensajes.autorInvitado boolean NOT NULL DEFAULT false`:
  - columna con default constante (sólo metadatos en PostgreSQL ≥ 11);
  - CHECK agregado `NOT VALID` y luego `VALIDATE CONSTRAINT`, para no bloquear escrituras durante el recorrido.
- `chat_mensajes.enmascaradoEn timestamptz NULL` (§5.1).
- `chat_mensajes.autorTipo`, `autorRef`, `claveIdempotencia`, `huellaIdempotencia`, nulas, más el índice único
  parcial (§5.3) y un índice `(autorTipo, autorRef, fecha)` para los límites de texto.
  - **[Riesgo bajo]** El volumen de `chat_mensajes` en TESTING y Production se mide (conteo de sólo lectura) antes de
    decidir si los índices requieren `CREATE INDEX CONCURRENTLY` fuera de la transacción de Prisma.

### 6.3 Compatibilidad, respaldo, ensayo y verificación (H5)

**Compatibilidad hacia atrás:**
- Las dos migraciones son aditivas.
- El código anterior a A0 funciona sobre el esquema nuevo: no lee las tablas nuevas, y las columnas tienen default o
  admiten nulo. Los triggers sólo actúan sobre elementos con retención, que no existen hasta A1.
- Rollback: §2.2.

**Respaldo:** de TESTING antes de cada despliegue con migración (procedimiento de M79), con verificación de la suma
sin leer el contenido. Production, con su propia autorización.

**Ensayo:**
- El CI aplica todas las migraciones sobre PostgreSQL efímero.
- M80 crea tablas, triggers y columnas nulas en `chat_attachment_deletion_jobs`: el CI basta, más el costo de los
  triggers medido en TESTING.
- M82 toca `chat_mensajes`: ensayo aislado sobre una copia del respaldo de Production antes de su publicación.

**Verificador posterior de sólo lectura, basado en invariantes (H5).** Puede correr en cualquier momento después del
despliegue, con filas legítimas ya creadas; **no** exige tablas vacías:
- estructura: columnas, tipos, defaults, CHECK (definiciones canónicas, módulo la asociatividad de `AND`/`OR`), FK con
  `RESTRICT`, índices únicos y parciales, triggers presentes y habilitados;
- invariantes de datos: cero filas que violen las reglas de estado (redundante con los CHECK, detecta restricciones
  `NOT VALID`); cero `retenciones_elementos` de otro pedido; cero retenciones con más de 90 días; cero adjuntos fuera
  del verificador de §3.11; cero jobs `cloudinary_privado` con más de 20 intentos sin marcar;
- M82: `autorInvitado = true` sólo en filas con `remitente = 'cliente'` y, antes de C-escritura, cero filas con
  `autorInvitado = true`;
- conteos informados (no exigidos en cero) de filas por estado.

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
| R-19 | Superposición de versiones en el despliegue | Adjuntos públicos de esa ventana tratados como heredados y contados después del cutover; cron de cleanup pausado |
| R-20 | Código viejo (instancia superpuesta o rollback) sobrescribe evidencia retenida | Triggers de protección en la base (§3.13, §6.1) |
| R-21 | Interbloqueo confirmación ↔ ubicación del repartidor (F-C3-01, preexistente) | Reintento acotado del núcleo de confirmación ante `40P01`/`40001` (§4.2) |
| R-22 | Aislamiento de seguridad limitado del proceso hijo | Analizador de PDF en JavaScript puro, formatos de imagen mínimos, evaluación de usuario separado y padre no volcable (DC-4) |
| R-23 | Objetos tardíos del proveedor después de un borrado | Verificación diferida de 24 h y reconciliación semanal (§3.10) |
| R-24 | Elevación de bloqueos sobre la sesión invitada | Fila de límites por actor; la sesión sólo se bloquea `FOR SHARE` (§3.9.2) |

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

**Migraciones:** M80 y M82 aplicadas y verificador de sólo lectura en verde.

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
4. 3 subidas simultáneas (1 procesando y 2 en cola) y una cuarta que debe recibir `503 ADJUNTO_OCUPADO` sin que se lea su cuerpo; 20 subidas seguidas de un mismo actor para comprobar la cuota (`429`).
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
  aislamiento probado; M82 verificada.
- **D:** la matriz de §8.4 conciliada, con la certificación móvil real de los flujos invitados como condición previa
  al lanzamiento, ya registrada.

---

### 8.6 Pruebas de los hallazgos H1–H6

Forman parte de la aceptación de su subfase (A0+A1 para H1–H5, B y C para H6). «Concurrente» = integración con
PostgreSQL efímero y dos o más conexiones con barreras.

| Hallazgo | Deterministas | Concurrentes |
|---|---|---|
| H1 | Admisión en memoria: cuarta subida → `503` sin leer el cuerpo; reserva de bytes liberada al desconectar. Cuerpo sin `Content-Length`, con valor falso menor y por bloques → corte real en 10,5 MB. `req.formData()` no se usa sobre el flujo (contrato estático). Límites de texto invitado | Dos solicitudes del mismo actor sobre **pedidos distintos** no superan la cuota global; intentos fallidos cuentan; dos transacciones sobre la misma sesión invitada no se interbloquean (sin elevación) |
| H2 | Huella: mismo archivo con otro texto → `409`; otro actor → independiente. Replay de un actor sin acceso → respuesta uniforme. Objeto existente con otro SHA-256 → `descartado`. Verificación diferida repite el `delete` a las 24 h. Reconciliación encola objetos sin fila | Dos `put` simultáneos de la misma fila (sólo uno con lease); resultado perdido y reintento; barrido frente a T2 con lease vigente y vencido |
| H3 | Lista positiva: un PDF con claves desconocidas en página, recursos y catálogo sale sin ellas; enlaces `Link`/`URI`/`GoTo` eliminados; recursión de `XObject` de formulario cortada a 8; bomba de compresión cortada durante la decodificación (no después); salida mayor que 10 MB rechazada. Proceso hijo: entorno vacío, sin módulos de red ni filesystem (estático), terminación por tiempo y memoria | — |
| H4 | Fórmula de plazo con pedido cerrado al día 25 → borrado al día 30; retención supera cualquier plazo; gracia. Elemento de otro pedido rechazado por la base (FK compuesta y trigger). Heredados siempre `attachment` | Retención frente a decisión de borrado (`eliminando → vinculado`); retención frente a reclamo del worker (informada, no silenciosa); migración durable de heredado con fallo en cada paso, sin pérdida del original ni huérfanos |
| H5 | `POST` de texto con campos de adjunto `null`/`""` → aceptado; con valor → `410`. Verificador sobre tablas con filas legítimas → en verde | Trigger rechaza `UPDATE`/`DELETE` de evidencia retenida desde una conexión que imita al código viejo (sin variable de sesión); la regla de destino con variable de sesión sí borra lo no cubierto |
| H6 | Enmascarado de mensaje invitado vinculado y luego cuenta eliminada (autoría conservada). Idempotencia de texto por tipo de actor, identidad y huella. Tolerancia con `clock_timestamp()` | Revocación de cada tipo de actor frente a una escritura de chat (o se rechaza o queda ordenada antes, nunca intermedia); confirmación frente a ubicación del repartidor con reintento (deuda una sola vez); tolerancia evaluada después de esperar un bloqueo que cruza el límite → rechazo |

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
| DC-4 | Ni el usuario separado ni el padre no volcable funcionan en Railway (§3.5) | Aceptar el residual declarado (analizador de PDF en JavaScript puro y `libvips` acotado) o diferir PDF |

**Decisiones técnicas que no requieren al operador** (dentro de P1, P3 y P5): división de M80/M82 y renumeración (M81 = endurecimiento del outbox, §13.8);
plazos de 10 días desde el cierre y 30 días para pedidos abiertos; tope del outbox; `attachment` para todo PDF;
límites piloto; pool de un proceso por réplica; leyenda de copia sin firma; reintento acotado de la confirmación;
triggers de protección de evidencias.

---

## 11. Próximo paso

Revisión de la viabilidad técnica de A1 (§13) y decisión sobre DC-2 y DC-4. Después, autorización para implementar
C3-A1 en la rama funcional. A0 y A1 se publican juntos (DP-4): A0 nunca se promueve sola.

---

## 12. Implementación de C3-A0 (2026-12-13)

Estado: `F19_C3_A0_IMPLEMENTED — READY_FOR_INDEPENDENT_REVIEW`. Un commit sobre `846eab71` en la rama funcional.
Sin promoción ni despliegue, sin M80 en Railway, sin dependencias de PDF. A1, B y C no se adelantaron.

### 12.1 Qué se implementó

| Pieza | Archivos |
|---|---|
| M80 aditiva | `prisma/migrations/20261213000000_t7_f19_c3_a0_adjuntos_privados/migration.sql`, `prisma/schema.prisma` |
| Proyecciones con campos permitidos (§3.7) | `src/lib/adjuntos-chat/proyeccion.ts`. La usan el GET y el POST de la cuenta, el evento `chat.message.created`, la lista de conversaciones y los GET de Terminal y personal PyR |
| Descargas autorizadas (§3.8) | `src/lib/adjuntos-chat/descarga.ts`. Rutas nuevas `…/adjuntos/[adjuntoId]` de cuenta, Terminal y personal PyR; los alias `…/[messageId]/adjunto` usan el mismo resolvedor. `src/lib/chat-acceso-cuenta.ts` es `verifyChatAccess`, extraída sin cambios |
| Almacén privado | `get` de `private-evidence-storage.ts` (§12.3) |
| Heredados | `chat-adjunto-stream.ts`: siempre `attachment`, CSP `sandbox`, CORP `same-origin`, tope de bytes y de tiempo |
| URL públicas rechazadas | POST del chat responde `410 ADJUNTO_CHAT_ACTUALIZAR_APP` ante un campo de adjunto no vacío. `/api/upload` responde 410 sólo para `category=chat`; sus otras categorías no cambian |
| Clientes | `chat-store`, `realtime-types`, `realtime-publish`, `chat-view`, `attachment-preview-modal` y las dos páginas PyR. El PDF se descarga, nunca se embebe; la imagen se muestra con `<img>` desde la ruta autorizada |
| Chat en vivo | `mini-services/chat-service`: el evento se reconstruye con claves exactas y el adjunto se valida. La forma vieja se acepta y se traduce a `h_<id>`, sin reenviar URLs. El relay heredado del navegador sólo reenvía texto |
| Outbox heredado | `processPendingChatAttachmentDeletions` toma sólo jobs públicos: sin `adjuntoId`, proveedor `cloudinary`/`local`, `select` explícito (§12.4, F-C3-02) |
| Verificador de sólo lectura | `src/lib/adjuntos-chat/verificador-m80.ts`: tablas, 14 triggers habilitados, restricciones validadas e invariantes de datos |

**Identificadores de adjunto.** Un adjunto privado se identifica con el id de `adjuntos_chat`. Uno heredado (URL
vieja), con `h_<mensajeId>`. Un mensaje enmascarado (cuenta eliminada) devuelve `adjunto: null`.

**Contrato del adjunto proyectado.** Tiene exactamente `{id, tipo, nombre, bytes, ancho, alto, disponible}`. El
mensaje de la cuenta y del evento tiene exactamente `{id, pedidoId, remitente, texto, fecha, leido, adjunto}`:
`clienteId` sale de la proyección, porque ningún consumidor lo lee. PyR conserva sus claves (`texto`/`contenido` en
null si están vacíos, `emisor`) con el mismo adjunto.

### 12.2 Condiciones técnicas de la aprobación de A0

| # | Condición | Resolución en A0 |
|---|---|---|
| 1 | `descartado → eliminado` válido sin mensaje, `subidoEn` ni `vinculadoEn` | `adjuntos_chat_eliminado_check` admite dos caminos: el vinculado (mensaje, `subidoEn` y `vinculadoEn`) y el descartado (sin mensaje ni `vinculadoEn`, con `descartadoEn`). Un descartado conserva `storageKey` para el borrado. Probado de punta a punta |
| 2 | Pertenencia al mismo pedido entre el adjunto y su mensaje | Se verifica en el trigger de INSERT (`mensajeOrigenId`) y de UPDATE (todo `mensajeId` nuevo). `pedidoId` es inmutable en el adjunto y en `chat_mensajes` (`c3_mensaje_pedido_inmutable`). FK compuestas `(adjuntoId, pedidoId)` y `(retencionId, pedidoId)` en los elementos retenidos |
| 3 | CHECK, nulos y heredados pendientes | Un heredado nace `pendiente` sin sha256, huella, bytes ni mime, con `autorRef = mensajeOrigenId`, y sólo se vincula a ese mensaje. `subidoEn` exige sha256, bytes, mime, clave y tipo. Cada transición legítima se probó contra los CHECK (§12.5) |
| 4 | Fencing del lease | Ver la explicación debajo de esta tabla |
| 5 | Cuotas por operaciones reales | Tabla `operaciones_adjunto_chat`: una fila por admisión o replay que volvió a leer el cuerpo, con `bytesLeidos`. Las cuotas de A1 cuentan estas filas, no las filas únicas por clave. La lógica de conteo es de A1 (§12.4) |
| 6 | Memoria por bytes reales o por el máximo | `bytesReservados` (≥ `bytes`) en el registro. La reserva en memoria por el máximo permitido, sin confiar en `Content-Length`, es código de A1 (§12.4) |
| 7 | Almacenamiento de descartados y en borrado | `bytesReservados` se conserva en `descartado`, `eliminando` y `eliminado` hasta `borradoVerificadoEn`. El cálculo del límite histórico con reservas concurrentes, serializado en `limites_actor`, es de A1 (§12.4) |
| 8 | Retención coherente mensaje ↔ adjunto, outbox y carrera | Ver la explicación debajo de esta tabla |
| 9 | Documentación focalizada | Esta sección. Lo que pertenece a A1 figura como condición de implementación de A1, no como adelanto |

**Condición 4: fencing del lease.** El lease es la tripleta token, vencimiento y versión, y se acompaña de la
columna de paso `leaseTokenPresentado`. El trigger la lee y la vacía, así que en reposo siempre es nula (CHECK).
- Confirmar o cambiar el contenido exige presentar el token vigente.
- Renovar sólo puede la titular.
- Una sucesora toma el lease sólo si venció: con la versión +1 y sin otro cambio en la misma escritura.
- Abandonar puede la titular, o el barrido cuando el lease venció o no existe, y sólo cambia el estado.
- Una solicitud con el lease vencido no confirma ni toca la fila de su sucesora.

**Condición 8: retención, outbox y carrera.** `fn_c3_cubierto` cubre el mensaje y su adjunto juntos: retener uno
protege al otro, también por `mensajeOrigenId`. Las protecciones son triggers sin variables de sesión ni `SET LOCAL`;
ninguna escritura las salta.
- `vinculado → eliminando`: se rechaza si el adjunto está cubierto, después de esperar a la retención en curso con
  `FOR KEY SHARE` del pedido. La retención toma el pedido `FOR UPDATE`.
- Reclamo del worker (`reclamadoEn`): es el punto irreversible. Sólo vale para `eliminando` no cubierto o para
  `descartado`, y nunca se deshace.
- `eliminando → vinculado`: sólo antes del reclamo.
- `eliminado`: sólo con un reclamo.
- Un job privado reclamado no se borra sin `verificadoEn`.
- Mensajes cubiertos: no se borran ni cambian contenido. Las únicas excepciones son la marca de lectura, el
  enmascarado por `clienteId` y la limpieza de URL de un heredado ya migrado y vinculado.
- La carrera retención ↔ paso a `eliminando` se prueba con dos transacciones reales: la segunda espera el bloqueo
  y, al confirmarse la retención, se rechaza.

**Orden de bloqueo para el código de A1.** Tomar primero el pedido: reclamo, retención y decisión de borrado. Los
bloqueos de los triggers son defensa en profundidad. Un orden incorrecto sólo puede producir un interbloqueo que
PostgreSQL aborta sin efectos parciales.

### 12.3 Descarga del almacén privado

`get` ya no sigue redirecciones abiertas:
- usa `redirect: "manual"` y acepta a lo sumo una redirección: `https`, host `res.cloudinary.com`, sin puerto ni
  credenciales, dentro de `/<cloudName>/`;
- corta a los 10 s;
- corta por bytes, con `maxBytes` y el valor por defecto de 10,5 MB: por `Content-Length` declarado y por lo
  realmente leído;
- verifica `sha256` si se informa.

La moderación de reseñas no cambia de contrato (`get({ storageKey })`) y sus pruebas siguen en verde. **No
verificado contra el proveedor real:** la suite `private-evidence-storage.integration` exige credenciales de la nube
aislada de TESTING (`CLOUDINARY_TEST_*`), que esta sesión no usa por política. Hay que confirmar la descarga real de
una evidencia de moderación en TESTING antes de promover A0+A1 (F-C3-03).

### 12.4 Condiciones de implementación de A1 (no adelantadas)

1. **Memoria.** Reservar en memoria por el máximo permitido o por los bytes realmente leídos, nunca por
   `Content-Length`. El presupuesto agregado no se excede con una cabecera falsa (condición 6).
2. **Cuotas.** Contar las filas de `operaciones_adjunto_chat`, con el replay costoso incluido, en la misma
   transacción que la fila `limites_actor FOR UPDATE` (condición 5).
3. **Almacenamiento.** Sumar `bytesReservados` de todo adjunto no verificado como borrado (`borradoVerificadoEn`
   nulo), incluidos `descartado`, `eliminando` y `eliminado`. El límite histórico se evalúa serializado por actor con
   las reservas concurrentes (condición 7).
4. **Worker privado.** Proceso propio para `provider = cloudinary_privado`. Reclama tomando primero el pedido y
   verifica a las 24 h. El procesador heredado ya los excluye (F-C3-02).
5. **Borrados de mensajes.** El cleanup histórico y el borrado de cuenta deben pasar por la regla única de §3.13. La
   FK `adjuntos_chat.mensajeId` es `RESTRICT`: borrar un mensaje con adjunto vinculado falla hasta que A1 resuelva su
   destino.
6. **Rutas de subida.** Las de PyR (`…/mensajes/[pedidoId]/adjunto` de Terminal y `…/pedidos/[id]/mensajes/adjunto`
   personal) **siguen creando adjuntos públicos en A0**, como prevé §3.1: se adaptan a la autoridad privada en A1. Es
   otra razón por la que A0 no se promueve sola.
7. **Envío del chat.** `chat-view` y el flujo de compartir conservan su subida por `/api/upload`, que en A0 responde
   410 y muestra «Actualizá la app para enviar archivos». A1 los conecta a la subida privada.
8. **Verificación diferida y reconciliación.** Usan `completadoEn`, `verificarDespuesDe`, `verificadoEn` y
   `agotadoEn`, ya presentes en el outbox.

### 12.5 Validación ejecutada

| Validación | Resultado |
|---|---|
| Proyección y resolvedor de descargas, deterministas (`adjuntos-chat.test.ts`) | 15/15 |
| Almacén privado: redirecciones, tamaño e integridad (`private-evidence-storage-descarga.test.ts`) | 6/6 |
| Contrato estático de A0 (`t7-f19-c3-a0-privacidad.contract.test.ts`) | 10/10 |
| Ruta de descarga de la cuenta | 4/4 |
| Ruta de mensajes del chat | 22/22. A: claves exactas; D: 410 en 6 variantes; D2: nulos y vacíos ignorados; D3: 400 sin texto |
| `/api/upload` | 7/7: `chat` responde 410 para toda sesión; logos sigue en 200 |
| M80 sobre PostgreSQL 18.6 efímero local (UTC, loopback; `m80.integration.test.ts`) | 21/21, con la carrera real de dos transacciones |
| `prisma migrate diff` | Sin deriva propia de M80; la deriva preexistente de otras tablas no cambia |
| Chat en vivo (`node --test`) | 104/104: 98 previas y 6 nuevas |
| Regresión de chat y realtime | `chat-attachment-deletion` 20, `chat-store` 1, `chat-history-resync` 68, `realtime-manager` 29, `realtime-publish` 7 y las dos lecturas PyR 7+7 |
| Regresión de componentes | `chat-view` 10, `chat-sheet` 25, `chat-fab` 4, `share-target-flow` 6, página PyR 18 y contrato C2 26 |
| Regresión de moderación de reseñas | `private-evidence-storage` 5, `review-moderation-evidence-download` 1 y las integraciones `evidence` 6, `server` 10 y `business` 4 |
| Integración con M80 aplicada | `client-account-deletion-chat` 18/18 y `chat-historical-cleanup` 10/10 (con `CLEANUP_SECRET` ficticio local) |
| Calidad | TypeScript completo exit 0 con 0 errores; ESLint exit 0 en 40 archivos; `git diff --check` limpio |

**Fixtures actualizados.** En los tests previos se adaptaron a la proyección nueva, sin debilitar aserciones:
- `chat-store`, `chat-history-resync`, `realtime-manager` y `realtime-publish`;
- las dos integraciones, que ahora exigen `adjunto: null` y la ausencia de campos de URL.

**Limitaciones locales.**
- `chat-consumer-static-contract` da 42/43 en Windows: `chat-history-resync.ts` está en CRLF en la copia de trabajo
  (sin cambios en este commit). En el CI Linux es LF.
- `private-evidence-storage.integration` no corrió: requiere credenciales reales.
- No hubo recorrido en navegador: A0 no se promueve sola y el envío de adjuntos se reconecta en A1.

**CI.** Se sumaron pasos para las pruebas nuevas y las afectadas que no estaban en el workflow. El chat en vivo
corre con sus propias dependencias (`bun install --frozen-lockfile` en `mini-services/chat-service`).

### 12.6 Despliegue futuro (con A1)

- **Chat en vivo.** Se despliega desde la misma rama. Si la web nueva publica antes de que se actualice el
  servicio, el esquema viejo rechaza la clave `adjunto` (`SCHEMA_UNKNOWN_FIELD`). Mientras tanto quedan como respaldo
  el relay heredado y la resincronización de 90 s. Conviene desplegar primero el chat en vivo, que acepta ambas
  formas.
- **Orden con M80.** El cliente Prisma nuevo lee las columnas de M80. `migrate deploy` corre antes de servir y el
  código nuevo no se ejecuta contra una base sin M80. Por esto el procesador heredado usa `select` explícito.
- **Cliente Prisma compartido.** `node_modules` de esta copia es una unión hacia `deligo-dev-local`. `prisma
  generate` regeneró allí el cliente con M80 (mismo efecto que F-T4-04). Antes de usar esa copia contra una base sin
  M80, conviene regenerar su cliente.
- **Verificador.** `verificarM80` es de sólo lectura y debe quedar en verde después de aplicar M80 en TESTING, antes
  de habilitar A1.

---

## 13. Viabilidad técnica de A1 (2026-12-13)

Estado: `F19_C3_A1_TECHNICAL_FEASIBILITY — READY_FOR_REVIEW`. Baseline `3ac67f05`. Aprobada condicionalmente;
las condiciones se resuelven en §13.8–§13.11.

Pruebas aisladas y descartables, fuera del repositorio, con fixtures ficticios y sin secretos:
- un prototipo del hijo de §3.3–§3.5;
- una app Next 16.1.3 mínima con salida standalone;
- PostgreSQL 18.6 efímero local.

No se instaló ninguna dependencia en el proyecto ni cambió el lockfile. La autoridad completa de A1 no está
implementada.

**Entorno:** Windows 11 x64 y Bun 1.3.14. Esta máquina no tiene Linux (ni WSL ni Docker): lo de Linux x64 queda para
el paso de CI de §8.3 y la prueba técnica en TESTING.

### 13.1 Compatibilidad comprobada

| Tema | Resultado |
|---|---|
| `sharp` bajo Bun | Carga y procesa bajo Bun 1.3.14 (binario win32): **0.34.5**, la versión del lockfile, y **0.35.6** |
| `sharp` en standalone | Next ya incluye `sharp` y `@img` en `.next/standalone` (optimizador de imágenes; visto en un build local anterior, 0.34.5) |
| Hijo en el build | App Next 16.1.3 con `outputFileTracingIncludes`: el script del hijo y su cierre de dependencias (`sharp`, `@img`, la biblioteca de PDF y sus dependencias) quedaron en la salida standalone, unos 29 MB más. `bun server.js` levantó el hijo desde la salida y procesó una foto de 12 MP (215 ms) y un PDF (58 ms). Sin cambiar el comando de arranque, Railpack ni paquetes del sistema |
| Raíz de trazado | En el laboratorio, Next tomó como raíz una carpeta superior con otro lockfile y anidó la salida. En el repo la raíz es la del proyecto; igual conviene fijar `outputFileTracingRoot` al agregar los includes |
| Avisos de `sharp` | **`bun audit` marca `sharp 0.34.5` con 3 avisos altos** (F-C3-04): libvips (GHSA-f88m-g3jw-g9cj, corregido en 0.35.0), libheif/AVIF (GHSA-rgj7-g3m4-5g8c, 0.35.4) y librsvg/SVG (GHSA-wq5f-xc86-pv6w, 0.35.5). Con 0.35.6 (libvips 8.18.8): sin avisos. **A1 requiere `sharp` 0.35.6** |
| Cargadores de imagen | `sharp.block({ operation: ["VipsForeignLoad"] })` más `unblock` de `VipsForeignLoadJpeg`, `VipsForeignLoadPng` y `VipsForeignLoadWebp`. Así sólo cargan esos tres formatos; GIF, SVG, TIFF y AVIF fallan antes de decodificarse (verificado). Una lista de bloqueo por nombres es frágil: el cargador GIF se llama `VipsForeignLoadNsgif`, y la primera prueba lo dejó pasar hasta la comprobación de formato |
| Neutralización de imagen | La salida no tiene EXIF, GPS, XMP, IPTC ni ICC. La foto con orientación 6 sale rotada y a 2560 px. Con transparencia sale WebP. La bomba de 400 MP, el GIF y el SVG se rechazan |

### 13.2 Biblioteca de PDF (DP-1, §3.4.1)

| Criterio | `@cantoo/pdf-lib` **2.11.1** | Observación |
|---|---|---|
| 1 Mantenimiento | Cumple | 122 versiones desde 2021; 2.11.1 del 2026-09-15 y ritmo mensual. `pdf-lib` 1.17.1 no se actualiza desde 2022. `@pdfme/pdf-lib` 6.2.8 está activa, pero publica casi sólo versiones `-dev` dentro del monorepo de pdfme |
| 2 Licencia | Cumple | MIT; transitivas MIT y 0BSD. MuPDF es AGPL (descartada) |
| 3 Modelo de objetos y decodificación | **Parcial** | Ver la explicación debajo de esta tabla |
| 4 Documento nuevo por lista positiva | Cumple | Ver la explicación debajo de esta tabla |
| 5 JavaScript puro | Cumple | Sin código nativo |
| 6 Malformados | Cumple con contención | 1500 mutaciones (bytes cambiados, truncado, duplicado y borrado): sin cuelgues ni cortes; máximo 419 ms y 191 MB. 10 terminan en una excepción no clasificada, que se responde como rechazo genérico |
| 7 Bun y standalone | Cumple en Windows | Linux x64 queda para el paso de CI de §8.3 |
| 8 Tamaño y dependencias | Cumple | 31 MB sin comprimir (8,9 MB trazados en standalone). Dependencias: `tslib` (ya en el lockfile), `fflate`, `culori`, `node-html-better-parser` y `html-entities` |

**Criterio 3.** Acceso completo a xref, objetos indirectos y `ObjStm` ya expandidos, y a los flujos crudos.
- Los flujos que se copian se miden con `zlib` nativo y `maxOutputLength`, dentro del presupuesto de 50 MB: una
  bomba de 1 GiB en el contenido de una página se rechaza en 44 ms.
- **El analizador descomprime `ObjStm` y los flujos xref sin tope.** Una bomba de 1 GiB en un `ObjStm` llegó a
  2,15 GB y 6 s sin vigilancia.
- Contención efectiva, como prevé §3.4: la vigilancia de RSS del hijo, que la cortó a los 655 ms con 350 MB
  (sondeo cada 250 ms).

**Criterio 4.** Probado con un PDF de Chrome (70 KB, fuentes TrueType incrustadas, un enlace), uno de 4,1 MB y
8 páginas, uno con `ObjStm` y uno con anotaciones y formulario:
- texto idéntico (extraído con `pdfjs-dist`), mismas páginas y anotaciones en 0;
- render sin diferencias, salvo el campo de formulario eliminado (0,44 % de píxeles);
- la comprobación del resultado sólo admite claves de la lista positiva, sin nombres prohibidos.

El PDF con JavaScript, `Launch`, adjunto embebido y `OpenAction` se rechaza en el paso 2.

**Recomendación (DC-2): `@cantoo/pdf-lib` 2.11.1 con versión exacta.**
- `@pdfme/pdf-lib` dio los mismos resultados funcionales y tiempos parecidos, pero su forma de publicación es menos
  previsible.
- `pdfjs-dist` no va al runtime: trae un binario nativo opcional (`@napi-rs/canvas`). Sirve sólo como herramienta
  de prueba de legibilidad, si se autoriza como dependencia de desarrollo.
- `qpdf` no hace falta (DC-1 no aplica).

### 13.3 Aislamiento del hijo (§3.5)

| Superficie | Comprobado | Pendiente |
|---|---|---|
| Entorno propio | Con `env` explícito, el hijo no ve las variables del padre (verificado con una ficticia). Windows agrega variables del sistema | Confirmar en Linux que sólo queda `PATH` |
| Entorno del padre (`/proc/<pid>/environ`) | No verificable en Windows | Ver la explicación debajo de esta tabla (DC-4) |
| Filesystem y red | El hijo recibe y devuelve bytes por `stdin`/`stdout`. El prototipo sólo importa `sharp`, `node:crypto`, `node:zlib` y la biblioteca de PDF | Es una propiedad del código (prueba estática de imports), no un bloqueo del sistema operativo |
| Tiempo | `Bun.spawn` con `timeout` y `killSignal: "SIGKILL"`: un bucle infinito terminó a los 1035 ms | — |
| Memoria | La vigilancia del RSS por el padre cortó la bomba `ObjStm` | En Linux, leer `VmRSS` de `/proc/<pid>/status` cada 50 ms. `RLIMIT_AS` no se probó: la reserva virtual de JavaScriptCore probablemente lo vuelva inviable |
| Binario PIE | — | Los avisos de `sharp` recomiendan ejecutables PIE. Verificar en CI que el binario de Bun lo sea (`readelf -h`: `Type: DYN`) |

**Entorno del padre.** No es verificable en Windows.
- `Bun.spawn` no ofrece `uid`/`gid` ni límites `rlimit`. Un usuario separado exigiría que el contenedor corra como
  root y lanzar el hijo con `setpriv` o `runuser`.
- El padre no volcable se puede marcar con `prctl(PR_SET_DUMPABLE, 0)` vía `bun:ffi`. Si el hijo corre con el mismo
  usuario root, no protege.
- **Probable residual (DC-4).** Se confirma con una sonda de sólo lectura en la prueba técnica de A1 en TESTING,
  con autorización de esa etapa: `id -u`, `prctl` y la lectura de `/proc/<padre>/environ` desde el hijo.

### 13.4 Mediciones locales (§3.6, §8.3)

Un hijo de larga vida con 20 trabajos seguidos por fixture, `sharp` 0.35.6 y `@cantoo/pdf-lib`. La CPU es la del
hijo por trabajo; el RSS, el del proceso hijo completo (con unos 101 MB de base: Bun, `sharp` y la biblioteca
cargados).

| Fixture | CPU p50 / p95 | Tiempo del hijo | RSS máximo del hijo | Presupuesto |
|---|---|---|---|---|
| Foto 12 MP, JPEG 6,6 MB (ruido: peor caso) | 313 / 375 ms | ≈ 210 ms | 263 MB | CPU ≤ 1,5 s y RSS ≤ 300 MB: cumple con poco margen de RSS |
| Foto WebP 3,3 MB | 360 / 422 ms | ≈ 300 ms | 163 MB | Cumple |
| Captura PNG 1170×2532 | 281 / 298 ms | ≈ 280 ms | 124 MB | Cumple |
| PDF de Chrome 4,1 MB, 8 páginas | 235 / 359 ms | ≈ 240 ms | 239 MB | CPU ≤ 2 s: cumple |
| PDF de Chrome 68 KB | ≈ 0–16 ms | ≈ 31 ms | — | Cumple |
| 100 trabajos en el mismo hijo | — | — | 276 MB | Sin crecimiento sostenido |

**Por trabajo, desde el padre (p95):**
- hasta 705 ms con `sharp` 0.34.5 y 488 ms con 0.35.6;
- incluyen la transferencia y la vigilancia por `tasklist` (cada sondeo bloquea al padre unos 100 ms).

**No medido:** la latencia total con `put` y transacciones, y la línea base de Railway. Quedan para la prueba en
TESTING de §8.3.

**Limitaciones.**
- Las mediciones son en Windows, no en Linux; el RSS es el working set de `tasklist`.
- Las fotos son sintéticas, y los PDF son de Chromium y de `pdf-lib`: no hay escaneados ni de bancos reales.

Con el margen de RSS de la foto de 12 MP, DC-3 no corresponde por ahora. Si Linux supera los 300 MB, se baja el tope
de entrada o se aplica la regla de §3.6.

### 13.5 Autoridades de M80 para A1

| Necesidad de A1 | M80 | Estado |
|---|---|---|
| Cuotas por operaciones reales, incluidos replays | `operaciones_adjunto_chat` (`admision`/`replay`, `bytesLeidos`, índices por actor y pedido) y `limites_actor` para serializar | Suficiente |
| Reservas de memoria y almacenamiento | `bytesReservados` hasta `borradoVerificadoEn` e índice por autor | Suficiente |
| Fencing del lease | Trigger (A0: 21/21) | Suficiente |
| Vinculación transaccional | `pendiente → vinculado` con token, mismo pedido, `subidoEn` y mensaje único | Suficiente. **Condición:** A1 graba `pendiente` con `storageKey` **antes** del `put`, para que todo objeto tenga fila |
| Worker privado y verificación diferida | Columnas del outbox, reclamo irreversible y job reclamado no borrable sin verificar | **Huecos G-1, G-2 y G-3** (debajo de esta tabla) |
| Objetos tardíos | `storageKey` única, y `descartado` conserva la clave | Suficiente con la condición anterior, más G-1 para los jobs de huérfanos |
| Retención y borrado de cuenta | `fn_c3_cubierto`, protección de mensajes y FK `RESTRICT` | Suficiente. El destino lo resuelve A1 (§12.4.5) |
| Migración durable de heredados | `pendiente` con `mensajeOrigenId` único y vínculo sólo a su mensaje | Suficiente |

Los huecos que pidió revisar el operador se probaron con transacciones reales en PostgreSQL 18.6 efímero (F-C3-05).

- **G-1. Identidad del job.** M80 acepta:
  - un job de un adjunto con la `storageKey` **de otro adjunto**;
  - un segundo job para el mismo adjunto;
  - un job para un adjunto vinculado (no en borrado);
  - un job privado sin adjunto con cualquier clave;
  - cambiar el `identifier` después de creado el job.

  El helper `jobPara` de la integración ya usa una clave distinta de la del adjunto, y M80 lo acepta.
- **G-2. Reclamo frente a reversión.** El trigger del reclamo lee el adjunto sin bloquear su fila. Con el reclamo y
  la reversión `eliminando → vinculado` concurrentes, en los dos órdenes, ambos se confirman: queda un adjunto
  `vinculado` con su borrado reclamado. El worker borraría el objeto de un adjunto vigente.
- **G-3. Purga antes de verificar.** Se puede borrar la fila de un `descartado` sin job ni borrado verificado, y su
  objeto queda sin rastro. `verificadoEn` se acepta antes de `verificarDespuesDe`.

  Lo que sí se rechaza:
  - borrar un job reclamado sin verificar;
  - borrar un adjunto que todavía tiene job;
  - `verificadoEn` sin `completadoEn`.

**Corrección propuesta.** Una migración aditiva de A1, publicada con A0+A1, en lugar de reescribir M80 ya revisada:

1. Un trigger de INSERT del outbox:
   - un job privado con adjunto exige `identifier = storageKey` y el adjunto en `eliminando` o `descartado`;
   - un job privado sin adjunto exige una clave `chat-adjuntos/…` que ningún adjunto tenga.

   Además: `provider`, `resourceType` e `identifier` inmutables, e índice único parcial por `adjuntoId`.
2. El reclamo bloquea la fila del adjunto (`FOR UPDATE`) después del pedido. El worker sigue el orden pedido →
   adjunto → job.
3. La purga de `descartado` y `eliminado` exige `borradoVerificadoEn`. `verificadoEn` exige haber pasado
   `verificarDespuesDe`, y `borradoVerificadoEn` exige el job verificado.
4. Se corrige `jobPara` en la integración (endurece la prueba, no la debilita). Se agregan las tres sondas como
   pruebas de integración.

Se conservan todos los requisitos de §12.4.

### 13.6 Dependencias y cambios de infraestructura para A1

| Cambio | Detalle | Requiere |
|---|---|---|
| `@cantoo/pdf-lib` | Versión exacta 2.11.1 | DC-2 |
| `sharp` | `^0.34.3` (lockfile 0.34.5) → 0.35.6. Next 16.1.3 declara `sharp ^0.34.4` y conservará su propia copia 0.34.5 para el optimizador | DC-2 (cambio del lockfile) |
| `next.config.ts` | `outputFileTracingIncludes` para las rutas de subida (hijo y su cierre de dependencias) y `outputFileTracingRoot` | Implementación de A1 |
| CI | Paso de §8.3 sobre `.next/standalone` en Linux: el hijo procesa una imagen y un PDF, sólo cargan JPEG/PNG/WebP, Bun es PIE y el entorno del hijo queda vacío | Implementación de A1 |
| Railway | Sin cambios de imagen, Railpack, comando ni paquetes del sistema. La sonda de aislamiento y las mediciones de §8.3 se hacen en TESTING | Autorización de esa etapa |

### 13.7 Decisiones condicionales

- **DC-1:** no corresponde, porque una biblioteca JavaScript cumple.
- **DC-2 (corresponde):** autorizar `@cantoo/pdf-lib` 2.11.1 y `sharp` 0.35.6, con el cambio de `bun.lock`.
- **DC-3:** no corresponde con las mediciones locales. Se reevalúa con las de Linux y TESTING.
- **DC-4 (probable):** si la sonda en TESTING confirma que el hijo comparte usuario con el padre y que `/proc` del
  padre es legible, aceptar el residual declarado (PDF en JavaScript puro, cargadores de imagen por lista positiva,
  `sharp` al día y entorno vacío) o diferir el PDF.

### 13.8 Endurecimiento de la base (2026-12-14): `sharp` 0.35.6 y M81

Revisión de ChatGPT sobre §13: **viabilidad aprobada condicionalmente**. El operador autorizó `sharp` 0.35.6, la
corrección de G-1/G-2/G-3 con una migración aditiva y la resolución del tope de `ObjStm` antes de instalar la
biblioteca de PDF. Commits sobre `3ac67f05`: `420fdf11` (§13), `33983d98` (`sharp`), `e0c0e5d1` (M81) y `9f743ce9`
(inventarios de migraciones con M81).

**`sharp` 0.35.6 (`33983d98`).**
- `package.json` fija `"sharp": "0.35.6"` (antes `^0.34.3`); `bun.lock` con `sharp` 0.35.6, `@img/*` 0.35.6 y libvips
  1.3.5 (8.18.8). `bun install --frozen-lockfile` posterior: sin cambios.
- Next 16.1.3 declara `sharp ^0.34.4` y conserva su copia anidada `next/node_modules/sharp` 0.34.5 para el optimizador
  (F-C3-04 residual). Next y Bun no cambian.
- `bun audit`: los tres avisos de `sharp` sólo aparecen por `next › sharp`.
- Prueba de plataforma nueva en el CI ([plataforma-procesador.test.ts](../src/lib/adjuntos-chat/plataforma-procesador.test.ts)):
  - versión exacta y libvips ≥ 8.18; cargadores por lista positiva (JPEG, PNG y WebP cargan; GIF, TIFF, AVIF y SVG
    se rechazan);
  - un hijo con `env: {}` no ve una variable ficticia del padre (en Linux, entorno vacío); `timeout` con `SIGKILL`
    corta un bucle infinito;
  - sólo en Linux: el padre lee `VmRSS` del hijo en `/proc/<pid>/status` (afirmado), y se registran sin afirmar el
    tipo ELF de Bun (PIE o no; en el CI no lo es, F-C3-07) y la evidencia de DC-4 (uid y si `/proc/<padre>/environ`
    es legible, sin valores).
- Un paso del CI informa qué copias de `sharp` quedan en `.next/standalone` después del build.
- Local (Windows): la prueba nueva da 4 pasan y 2 omitidas (las de Linux); el contrato existente de íconos con
  `sharp`, 12/12.

**M81 (`e0c0e5d1`)**, `20261213120000_t7_f19_c3_a1_endurecimiento_borrado`, aditiva: no toca el archivo de M80.
Redefine con `CREATE OR REPLACE` tres funciones de trigger de M80 y agrega dos triggers, un CHECK y un índice único.

| Requisito | Implementación |
|---|---|
| Identidad inmutable del job | `id`, `provider`, `resourceType`, `identifier`, `createdAt` y `adjuntoId` inmutables para todo job (`DELIGO_C3_JOB_IDENTIDAD_INMUTABLE`, `…_ADJUNTO_INMUTABLE`) |
| Correspondencia exacta | CHECK `identidad_privada`: `provider = cloudinary_privado` ⇔ prefijo `chat-adjuntos/`, `resourceType = raw` y la forma de la clave. Trigger de INSERT: un job privado con adjunto exige `identifier = storageKey` (`…_CLAVE_DISTINTA`) y el adjunto en `eliminando` o `descartado` (`…_ADJUNTO_NO_BORRABLE`); uno sin adjunto, una clave que ningún adjunto tenga (`…_CLAVE_DE_ADJUNTO`) |
| Unicidad | Índice único `chat_attachment_deletion_jobs_adjuntoId_key`; en Prisma, `jobBorrado` opcional |
| INSERT y UPDATE | El job nace sin marcas ni intentos (`…_ESTADO_INICIAL_INVALIDO`). El reclamo vuelve a comprobar estado, clave y cobertura de retención. Un adjunto que toma o cambia una `storageKey` con borrado de otro adjunto o huérfano falla (`DELIGO_C3_CLAVE_CON_BORRADO`). Un candado consultivo por clave (`fn_c3_bloquear_clave`) serializa alta y reclamo de jobs con la asignación de claves |
| Serialización del reclamo frente a la reversión | El reclamo toma el pedido `FOR KEY SHARE` y después el adjunto `FOR NO KEY UPDATE`, en el orden global. La reversión `eliminando → vinculado` concurrente espera y luego falla, o el reclamo espera y falla con `RECLAMO_ESTADO_INVALIDO` |
| Sin purga antes del borrado verificado | La fila de un adjunto `descartado`, o `eliminado` sin `borradoVerificadoEn`, no se borra (`DELIGO_C3_BORRADO_SIN_VERIFICAR`). Un job sin reclamar de un adjunto en borrado no se borra (`…_PENDIENTE_DE_BORRADO`). `borradoVerificadoEn` exige un job verificado con la misma clave y queda inmutable |
| Plazo de la verificación diferida | La base pone `completadoEn` y `verificarDespuesDe = completadoEn + 24 h`; `verificadoEn` antes del plazo falla (`VERIFICACION_PREMATURA`). Las marcas se ponen una sola vez (`…_MARCA_INMUTABLE`) |
| Estados y transiciones | Revisados: `pendiente → … → eliminando → (job) → reclamo → completado → verificado → borradoVerificadoEn → purga`; `descartado` sigue el mismo camino. Los jobs públicos conservan su flujo: sólo ganan la identidad inmutable |

**Pruebas.**
- [m81.integration.test.ts](../src/lib/adjuntos-chat/m81.integration.test.ts): 7 pruebas con las reproducciones de
  G-1, G-2 (carrera real de dos transacciones en los dos órdenes, comprobando que la segunda espera) y G-3, más el
  ciclo diferido completo. Sobre PostgreSQL 18 efímero local: **7/7 con M81 y 0/7 sobre una base sólo con M80**.
- [m80.integration.test.ts](../src/lib/adjuntos-chat/m80.integration.test.ts) 21/21: ajustada a la regla nueva sin
  quitar aserciones (los jobs se crean con la clave del adjunto y en borrado; la verificación inmediata ahora espera
  el rechazo por plazo).
- El verificador de sólo lectura `verificarM80` incluye los dos triggers nuevos (16) y tres invariantes más.
- Primera corrida del CI (49215146955, sobre `f441c451`): falló `client-account-deletion-chat.integration`, que
  «reparaba» un job público fallido cambiando su `identifier`, algo que M81 prohíbe y que el procesador nunca hace.
  `4401e105` repara el destino en la misma ruta (reemplaza el directorio por un archivo), sin tocar el job ni quitar
  aserciones. Local: 18/18, y `chat-historical-cleanup.integration`, 10/10.
- Segunda corrida (49215965221, PostgreSQL 16): `m81.integration` reescribía `borradoVerificadoEn` con `new Date()`,
  que cayó en el mismo milisegundo que la marca de la base. Una escritura igual no es un cambio, y el trigger la acepta
  con razón. `46d484ff` usa valores a 72 h en las dos comprobaciones de inmutabilidad de marcas (local 7/7).
- **CI en verde: 49217764789 sobre `b39021a8`** (5 min 8 s), con la prueba de plataforma en Linux x64, M81, el build
  y el informe de `sharp` en standalone. Los valores que registran los pasos (VmRSS, DC-4 y versiones de `sharp`
  en standalone) están en el log de la corrida, que requiere iniciar sesión en GitHub; no se leyeron.
- Tercera corrida (49216703397): M81 en verde. La prueba de plataforma afirmaba que Bun es PIE y en Linux no lo es
  (F-C3-07). `e60b7e13` lo registra como evidencia sin afirmarlo y corrige un error de tipos de la prueba del reintento del
  outbox.
- Los inventarios de migraciones T7-F1, T7-F2 y T7-F4 pasan a 81 (`9f743ce9`). La primera corrida local de esos tres
  archivos dio un fallo transitorio (8,8 s con la caché fría); las dos siguientes, 27/27.

**Renumeración.** La autoría invitada de C3-C pasa de M81 a **M82** (§2, §5, §6.2, §8 y §10), y las de C5–C7, a 83–85.

### 13.9 Tope de descompresión durante el análisis del PDF (H3)

**Causa.** Al cargar, `@cantoo/pdf-lib` sólo decodifica los flujos de nivel superior con `/Type /ObjStm` o
`/Type /XRef` (`PDFParser.parseIndirectObject`), sin tope de salida.

**Solución: precontrol previo a la carga**, sin parches internos. Usa sólo la API pública de la biblioteca y `zlib`:
1. Recorre los encabezados `n g obj` en el mismo orden que el analizador y analiza cada objeto con el
   `PDFObjectParser` público de la biblioteca. Así los límites de cada flujo son los mismos que verá la carga.
2. Es candidato todo flujo con `/Type` igual a `ObjStm` o `XRef`, o con `/Type` indirecto. Los nombres se comparan ya
   decodificados (`/Obj#53tm` es `ObjStm`); con claves repetidas vale la última, igual que en la carga.
3. Para un candidato sólo se admite no tener filtro o un único `/FlateDecode` directo. LZW, cadenas de filtros,
   filtros indirectos y cualquier otro se rechazan (`filtro_no_admitido`).
4. Se mide con `zlib.inflateRawSync` y `maxOutputLength`. La cabecera zlib se valida como en la biblioteca y la suma
   adler32 no se exige, igual que en la biblioteca. **El corte ocurre durante la descompresión**; un flujo que
   `zlib` no decodifica entero se rechaza (`flujo_corrupto`).
5. El tamaño decodificado se descuenta del presupuesto total de 50 MB, que se comparte con la copia posterior.
   Además hay un **sublímite de 8 MB** para lo que decodifica la carga. Un `ObjStm` legítimo de 48 MB pasaba el
   presupuesto, pero el hijo llegó a 316 MB de RSS (la biblioteca materializa sus objetos, unas 5 veces el tamaño).
   Los `ObjStm` reales miden KB.
6. `/N` del `ObjStm` debe ser un número directo dentro del límite de objetos.

**Política de filtros en la copia** (también ajustada):
- Flate sólo como primer filtro, medido sobre los bytes crudos.
- LZW fuera de la lista positiva: su expansión no está acotada por el formato.
- RunLength se cuenta a 64:1 y sólo como último filtro.
- `[/ASCII85Decode /FlateDecode]` se rechaza, como antes. Si aparece en documentos reales, se decodifica primero el
  ASCII (que reduce el tamaño) y después se infla con tope.

**Verificación en el laboratorio** (`@cantoo/pdf-lib` 2.11.1, compilación cjs).
- **Observador:** envuelve `decodePDFRawStream` y registra cada decodificación con la huella del flujo crudo y el
  tamaño de salida. Comprueba que toda decodificación haya sido medida antes por el precontrol, con una salida no
  mayor que la medida.
- **Fixtures:** 28 archivos (legítimos, bombas y casos límite). Todas las decodificaciones estuvieron dentro del
  precontrol.

| Caso | Sin precontrol | Con precontrol |
|---|---|---|
| Bomba `ObjStm` 1 GiB | 1024 MB decodificados, 2,15 GB de RSS, 6,5 s | `descompresion`, 59 ms, 146 MB |
| Bomba en xref de flujo, 200 MB | 200 MB decodificados, 563 MB de RSS; el PDF se acepta | `descompresion`, 44 ms |
| `/Type` indirecto, 200 MB | La carga no lo decodifica | `descompresion` (rechazo conservador) |
| `/Obj#53tm`, 200 MB | 200 MB decodificados | `descompresion` |
| `/Type` duplicado (`XObject` y después `ObjStm`) | 200 MB decodificados | `descompresion` |
| `/Type` duplicado (`ObjStm` y después `XObject`) | No es candidato para ninguno de los dos | Se acepta; 0 decodificaciones |
| `[/FlateDecode /FlateDecode]`, LZW, filtro indirecto | Decodificados por la biblioteca | `filtro_no_admitido` |
| `[/FlateDecode]` en arreglo, 200 MB | — | `descompresion` |
| Adler32 inválida: bomba y `ObjStm` chico | Se decodifican | Bomba: `descompresion`; chico: se acepta (1 decodificación medida) |
| Distancia de copia anterior al inicio | La carga falla | `flujo_corrupto` |
| Dos `ObjStm` de 5 MB (10 > 8) | — | `descompresion`, sin decodificar |
| `ObjStm` de 6 MB más contenido de 45 MB (51 > 50) | — | `descompresion` en la copia: presupuesto compartido |
| `ObjStm` de 6 MB más contenido de 40 MB | — | Se acepta; RSS del hijo 205 MB |
| `ObjStm` de 7 MB | — | Se acepta; RSS 133 MB |
| PDF de Chrome, con `ObjStm`, con anotaciones, malicioso y profundo | — | Mismos resultados que en §13.2 |

**Fuzzing sobre el mecanismo actualizado.**
- 1500 mutaciones de cinco fixtures (incluida la bomba `ObjStm`), con el observador activo.
- Resultado: 593 decodificaciones observadas y **0 fuera del precontrol**; máximo 439 ms y 222 MB.
- Resultados por caso:

| Resultado | Casos |
|---|---|
| Aceptados | 676 |
| `no_analizable` | 353 |
| `descompresion` | 298 |
| `flujo_corrupto` | 160 |
| Otros rechazos | 5 |
| Excepciones no clasificadas | 8 |

  Las excepciones no clasificadas ocurren después de la carga y se responden como rechazo genérico (§13.2,
  criterio 6).

**Mantenimiento.** El precontrol depende de dos hechos de la biblioteca:
- qué flujos decodifica al cargar;
- su analizador público.

Al actualizar la versión exacta, la prueba del observador se vuelve a correr sobre los mismos fixtures y falla si la
biblioteca empieza a decodificar otro flujo sin medir. **Conclusión:** H3 se cumple sin parchear la biblioteca, y
`@cantoo/pdf-lib` 2.11.1 sigue siendo la candidata. La dependencia no se instaló en el proyecto.

**Alternativas, si el revisor no acepta el precontrol:**
- normalizar con `qpdf` en el hijo (binario del sistema: cambio de imagen en Railway);
- usar `pdfjs-dist` sólo para el análisis (descartado como runtime en §13.2);
- diferir el PDF y lanzar A1 sólo con imágenes.

### 13.10 Recursos: un proceso, inicio bajo demanda y apagado por inactividad

Medido en el laboratorio con un pool de un hijo como máximo, trabajos serializados, inicio bajo demanda y apagado
tras un período sin trabajos (con 2 s para la prueba). Se hicieron 10 arranques.

| Medida | p50 | Máximo |
|---|---|---|
| Primer trabajo con arranque en frío (captura PNG) | 766 ms | 2286 ms (primer arranque, caché de disco fría) |
| Mismo trabajo con el hijo caliente | 312 ms | 334 ms |
| Primer trabajo con arranque en frío (PDF de 68 KB) | 576 ms | 589 ms |
| Mismo trabajo caliente | 57 ms | 146 ms |
| Apagado ordenado (cierre de `stdin`) | 23 ms | 33 ms (código 0) |

- El arranque cuesta unos 0,5 s por primer trabajo: Bun, `sharp` y la biblioteca de PDF.
- Un trabajo que llega durante el apagado arranca un hijo nuevo y no se pierde.

**Recomendación.**
- Un solo proceso simultáneo por réplica.
- Inicio bajo demanda y apagado tras **60 s** sin trabajos. Los 101 MB de reposo sólo se ocupan mientras hay
  adjuntos en curso, a cambio de unos 0,5 s más en la primera subida después de un período inactivo.
- Reciclado cada 200 trabajos.
- La vigilancia de RSS y tiempo del padre sigue, como segunda barrera.

**Evidencia de Linux x64 (CI 49216703397, Bun 1.2.22).** El binario de Bun es `ET_EXEC`, **no PIE** (F-C3-07): ASLR
no cubre el ejecutable. Es un residual más de DC-4, a confirmar con el Bun de Railway. La prueba de plataforma lo
registra en cada corrida sin afirmarlo (`e60b7e13`).

**Lo que esto no es.** El hijo no es una frontera de seguridad: corre con el mismo usuario y en el mismo contenedor
(§13.3). Aísla fallos y recursos, no privilegios. **DC-3 y DC-4 siguen pendientes** hasta la evidencia del entorno
real:
- el CI de Linux x64 registra PIE, `VmRSS` y la legibilidad de `/proc/<padre>/environ`, sin valores;
- la sonda de TESTING se hace con la autorización de esa etapa.

### 13.11 Estado

`F19_C3_A1_FOUNDATION_HARDENED — READY_FOR_REVIEW`.
- Base de A1 endurecida en la rama funcional: `sharp` 0.35.6, M81 y la prueba de plataforma de Linux en el CI.
- Precontrol del PDF verificado en el laboratorio.
- DC-2: `sharp` 0.35.6 ya autorizado y aplicado. Queda por decidir `@cantoo/pdf-lib` 2.11.1 con el precontrol de
  §13.9. DC-3 y DC-4 siguen pendientes.
- La dependencia de PDF no se instaló; la autoridad completa de A1 no está implementada.
- Sin promoción ni despliegue; M80 y M81 no están aplicadas en Railway; interruptores y Production sin cambios.

---

## 14. Implementación de A1 (2026-12-14)

Autorización del operador «T7-F19-C3-A1 — Implementación de la autoridad privada». La revisión de ChatGPT de la base
fue `FOUNDATION_REVIEW_PASS`. Baseline `ccdfe384` (CI 49218547112, 165/165). DC-2 autorizó `@cantoo/pdf-lib` 2.11.1
exacta, sólo con el precontrol de §13.9. No se actualizaron Next ni Bun, y el laboratorio de §13 se reutilizó sin
repetir la viabilidad.

### 14.1 Commits (rama funcional, push fast-forward, sin promoción)

| Commit | Bloque |
|---|---|
| `983ae16b` | Procesador. Precontrol del PDF antes de cargar; presupuesto acumulado de 50 MB con sublímite de carga de 8 MB; reconstrucción por lista positiva con verificación del resultado; límites estructurales durante el análisis; `sharp` 0.35.6 con lista positiva JPEG/PNG/WebP, recodificación y sin metadatos; rechazo cerrado. Pool: un proceso por réplica, inicio bajo demanda, apagado a los 60 s sin trabajos y reciclado cada 200. El observador se prueba sobre la variante ES que importa Bun y que usa el bundle. |
| `7941c2aa` | DC-4: aislamiento del hijo con no_new_privs, Landlock y seccomp TSYNC, sin cambios de infraestructura. `PR_SET_DUMPABLE` del padre queda preparado pero no activado. |
| `a9f69d89` | Autoridad. Admisión acotada antes de materializar el cuerpo; T0/T1/T2 con bloqueos; cuotas por operaciones reales; reservas de memoria, almacenamiento e histórico; idempotencia por actor, pedido y contenido; fencing del lease; subida privada con `overwrite:false`; verificación SHA-256; revalidación transaccional. |
| `ddbc95f2` | Rutas de subida: cuenta (Cliente y dueño), Terminal y personal PyR. Se elimina el guardado público de PyR. |
| `26e2167b` | Worker, retención y cleanup (§14.2). |
| `d9460a29` | Consumidores: chat-view, share-target y las páginas PyR (§14.3). |
| `18397294` | DC-4: corrección de las reglas Landlock sobre archivos (§14.4). |
| `be7301dd` | DC-4: la sonda del archivo ajeno pasa a un directorio fuera de las rutas permitidas (§14.4). |

### 14.2 Worker, retención y cleanup (M80 y M81, sin migraciones nuevas)

- **Regla única de destino** (`destino.ts`), la misma para el cleanup y para el borrado de cuenta:
  1. la retención va primero, vigente o dentro de sus 30 días de gracia;
  2. el borrado de cuenta y el fin de un mensaje retenido se aplican de inmediato;
  3. si no, el plazo de §3.11: privado = mín(vinculadoEn + 30 d, cierre + 10 d); heredado = 10 d por el mensaje.

  Nunca se borra antes del fin de una retención que lo cubrió más 30 días.
- **Worker privado** (`borrado.ts`):
  - Reclamo bajo el bloqueo del pedido, volviendo a evaluar la retención. Si una retención entró antes del reclamo, se revierte a vinculado y se cancela el job.
  - Un job obsoleto (adjunto ya vinculado) se cancela sin reclamo, y un rechazo de la base no frena el lote.
  - Usa la identidad exacta del job. El borrado se confirma en el proveedor (`exists() == false`) antes de `completadoEn`.
  - Pasadas 24 h se repite el borrado y la comprobación antes de `verificadoEn` y `borradoVerificadoEn`.
  - Reintentos con espera creciente; a los 20 intentos el job queda agotado.
- **Reconciliación**: recorre el prefijo privado. Los objetos con más de 24 h sin adjunto se encolan como huérfanos, también si reaparecen después de un job verificado. Un objeto que reaparece tras el borrado verificado de su adjunto se vuelve a borrar.
- **Retención de SuperAdmin** (`retencion.ts` y `/api/superadmin/retenciones/**`): crear, renovar y resolver.
  - El vencimiento es obligatorio (de 1 a 90 días) y `desde`/`hasta` salen de un único instante.
  - Al crear se revierte lo que estaba en eliminando sin reclamo. Lo ya reclamado se informa y se audita como pérdida, nunca se pierde en silencio.
  - Al crear también se genera el paso 1 de los heredados cubiertos.
- **Acceso auditado**: lista y descarga sólo con un motivo de acceso y sólo mientras la retención está en efecto (después, 404). La descarga siempre va como attachment, con integridad verificada, y `AuditLog` no guarda contenido.
- **Migración durable de heredados** (`heredados.ts`):
  - toma del lease;
  - descarga con el validador existente;
  - copia privada sin recodificar y verificada por SHA-256;
  - vínculo y limpieza de las URL en una sola transacción, con job del objeto público.

  Si la retención termina antes, la copia queda descartada con su job y el mensaje vuelve a la regla de 10 días.
- **Cleanup** (`/api/chat/cleanup`):
  - mantenimiento privado en pasos aislados, que reportan sólo conteos;
  - heredados y mensajes vacíos por lotes de 256 bajo el bloqueo de los pedidos, con `NOT EXISTS` de adjunto y de elemento de retención;
  - reconciliación semanal o con `?reconciliar=1`.
- **Borrado de cuenta**:
  - un mensaje cubierto sólo se enmascara (`clienteId = null`), conservando texto y adjunto; se termina al vencer la gracia (`finalizarMensajesDeCuentasEliminadas`);
  - un adjunto privado no cubierto pasa a eliminando con su job en la misma transacción;
  - las subidas en curso del Cliente se cierran.

### 14.3 Consumidores

Un helper de navegador (`adjuntos-chat/cliente.ts`) envía multipart a las rutas privadas.
- La clave de idempotencia es estable por adjunto elegido.
- Reintenta con la misma clave sólo ante error de red, 503 (respetando `Retry-After`) y 409 `ADJUNTO_EN_CURSO`.
- Informa 422, 413, 429, 401 y 403 tal cual.

ChatView y share-target (Cliente/dueño) usan `POST /api/chat/mensajes/[pedidoId]/adjunto?actorFamily=<familia>`; las
páginas PyR usan sus rutas. Desaparecen `/api/upload` del chat y las URL en el cuerpo del mensaje, y se mantiene el
rechazo de URL públicas nuevas (410).

### 14.4 DC-4: evidencia del CI y opciones

El CI 49231052759 (Linux x64, Bun 1.2.22) registró cuatro sondas:

| Sonda | Resultado |
|---|---|
| Control sin aislamiento | Lee el `environ` del padre y archivos ajenos, escribe, hace exec, manda señales y abre TCP. |
| Aislado | no_new_privs y seccomp activos: escritura, exec, señales al padre (EPERM) y TCP (ECONNREFUSED) bloqueados. **Landlock no quedó activo**: `landlock_regla`, porque READ_DIR sobre `/etc/ld.so.cache` (un archivo) da EINVAL. Por eso el `environ` del padre y los archivos ajenos seguían legibles. |
| Padre no volcable | `PR_SET_DUMPABLE=0` en el padre bloquea por sí solo su `environ` (EACCES). |
| Hijo real del procesador | Procesa imagen y PDF aislado, con el mismo estado que la sonda aislada. |

`18397294` corrige la regla: sobre un archivo se usa sólo READ_FILE y nunca se amplían los derechos. Desde ese commit
las pruebas fallan ante un error de carga de reglas (la ausencia de Landlock en el kernel se sigue informando sin
fallar).

En el CI 49232289861, Landlock quedó **activo** (ABI 8):
- el `environ` del padre queda bloqueado (EACCES) dentro del hijo aislado;
- el hijo real del procesador procesa imagen y PDF con no_new_privs, Landlock y seccomp, sin error.

Esa corrida falló sólo por un defecto de la propia sonda: el archivo «ajeno» estaba dentro del directorio del hijo, que
Landlock permite por diseño. `be7301dd` lo mueve a un directorio fuera de toda ruta permitida, con la misma aserción.

CI 49307954329 (`be7301dd`, en verde), hijo aislado en el runner:
- `environ` del padre y archivo ajeno bloqueados (EACCES);
- escritura, exec y señales bloqueadas (EPERM);
- TCP bloqueado (ECONNREFUSED).

La opción A y Landlock bloquean el `environ` cada uno por su cuenta. Falta confirmar el kernel de Railway (opción B).

Opciones (ninguna aplicada; requieren decisión del operador):

| Opción | Alcance | Costo |
|---|---|---|
| A. Activar `protegerProcesoPadre()` en el servidor (**autorizada y aplicada**, §14.8) | Sólo código: el padre deja de ser volcable y su `environ` queda ilegible para el hijo aunque falte Landlock. Probado en el CI. | Sin costo de infraestructura. Se pierden los volcados de memoria del servidor. |
| B. Sonda en TESTING (DeliGO Copy) | Confirmar Landlock, seccomp y el estado del hijo con el kernel real de Railway. | Requiere autorizar la promoción a TESTING; sin costo adicional. |
| C. Procesador como servicio separado de Railway | Contenedor propio sin secretos en el entorno y sólo red privada: frontera real de proceso y credenciales. | Un servicio adicional facturado por memoria y CPU (del orden del hijo medido: ~100 MB en reposo y hasta ~260 MB por trabajo). Más despliegue y operación. Cambio de infraestructura: no se aplica sin autorización. |
| D. Otro uid para el hijo | No viable en el contenedor de Railway sin privilegios. | — |

Recomendación técnica: A + B ahora (sin infraestructura), y C sólo si la sonda de TESTING muestra que falta Landlock o
seccomp en Railway.

### 14.5 Validación local (PostgreSQL 18 efímero con M80 y M81)

- **Pruebas nuevas**: `retencion.integration` 10/10, `destino` 10/10 y `cliente` 4/4.
- **Afectadas, todas en verde**:
  - subida.integration 11/11, m80 21/21, m81 7/7;
  - chat-historical-cleanup.integration 10/10, client-account-deletion-chat.integration 18/18;
  - contrato A0 10/10;
  - rutas de adjunto: cuenta 8/8, Terminal 11/11, personal 19/19;
  - chat-view 11/11, share-target 6/6;
  - contratos estáticos que recorren rutas 293/293.
- **Herramientas**: tsc 0 errores; eslint sin errores en lo tocado; diff check limpio.
- **Limitación local**: `chat-consumer-static-contract` da 42/43 por CRLF en `chat-history-resync.ts` (sin cambios; ya registrado en A0).
- **Autoridad**: el CI de cada push, que también corre el build standalone. En verde: 49224699591, 49225644762, 49227140293,
  49228075956, 49231052759, 49231947151 y 49307954329 (`be7301dd`). 49232289861 falló sólo por la sonda del archivo ajeno.

### 14.6 Pendiente y fuera de alcance

- DC-4: opción A aplicada; falta la sonda B en TESTING. DC-3: medición operativa en TESTING (§14.8).
- Sin TESTING ni Production. M80 y M81 no están aplicadas en Railway. Secretos e interruptores sin cambios.
- Pendiente:
  - reconciliación de huérfanos públicos;
  - histórico de F-T7-07;
  - recorrido manual en navegador (requiere TESTING con M80/M81);
  - B, C y D, sin adelantar.

### 14.8 Ajustes de la revisión independiente (2026-12-14)

Revisión de ChatGPT sobre `73136299` (CI 49307954329 y 49309383293, 173/173). Decisiones del operador: DC-4 opción A;
DC-3 sin servicios nuevos ni cambios de límites, con medición en TESTING.

**DC-4: aislamiento obligatorio antes de procesar.**
- **Opción A** (`procesador/padre.ts`):
  - el proceso que lanza al hijo hace PR_SET_DUMPABLE=0 antes del primer lanzamiento y lo verifica con PR_GET_DUMPABLE;
  - `bun:ffi` se importa en el runtime real, fuera del empaquetado de Next;
  - si el servidor no corre con Bun, la protección no se aplica y los adjuntos se rechazan.
- **Saludo del hijo:** al arrancar y antes de recibir bytes, el hijo informa su aislamiento. Es confiable porque precede
  a todo contenido no confiable. Antes de aislarse, el hijo comprueba la opción A con sus credenciales reales: abre y
  cierra `/proc/<padre>/environ` sin leerlo y exige EACCES o EPERM.
- **Requisitos** (`procesador/requisitos.ts`): padre no volcable, linux-x64, no_new_privs, Landlock, seccomp,
  `environ` del padre bloqueado y sin errores.
  - Obligatorio en Linux y con NODE_ENV=production; ningún interruptor lo desactiva.
  - En el desarrollo local en Windows no se exige.
  - El hijo además se niega a procesar si le falta algo.
- **Sin aislamiento:**
  - el archivo no llega al hijo;
  - la ruta responde 503 `ADJUNTO_NO_DISPONIBLE` y el admitido o pendiente queda reanudable con la misma clave;
  - durante 60 s no se lanza otro hijo y las subidas responden 503 sin leer el cuerpo ni contar cuota;
  - el log registra los faltantes, sin contenido;
  - el texto, las descargas y el resto de DeliGO no dependen del procesador.
- Nunca hay dos hijos vivos: antes de lanzar uno se espera la salida del anterior (tope de 3 s; si no sale, se rechaza).

**Admisión: tope de tiempo (F-C3-09).**
- Ni `leerCuerpoAcotado` ni una capa verificable del servidor standalone cortaban una subida lenta, detenida o
  desconectada, así que una solicitud incompleta podía retener una de las 3 ranuras.
- Ahora la lectura tiene un tope de 60 s en total y de 15 s sin datos, dentro del lease de 90 s, y se corta si el cliente se
  desconecta.
- Al cortar, se cancela el flujo y la ruta rechaza el admitido como `abandono` (lease liberado). Además libera la ranura y la
  reserva, y responde 408 `ADJUNTO_TIEMPO_AGOTADO`, que el cliente no reintenta.

**DC-3: revisión focalizada, sin cambios de límites.**
- Admisión acotada a 3 solicitudes por réplica y la cola del pool sólo con solicitudes que tienen ranura.
- Los 24 MiB son bytes recibidos, no el total: el multipart, el archivo materializado y la trama IPC agregan copias
  transitorias, hasta unas 4–5 veces el cuerpo por solicitud.
- Los 300 MiB del hijo son un umbral vigilado por sondeo (SIGKILL), no un límite del sistema operativo.

**Procedimiento compacto para TESTING** (bajo autorización separada; datos ficticios; sólo métricas de Railway y logs
sin contenido):
1. **DC-4 (sonda B):**
   - tras el despliegue, el primer adjunto debe dejar en el log `procesador aislado` con `runtime: bun`,
     `padreProtegido: true`, Landlock, seccomp, no_new_privs y `entornoPadreBloqueado: true`;
   - si aparece `sin aislamiento obligatorio`, los adjuntos quedan en 503 y decide el operador.
2. **DC-3:**
   - memoria del servicio en reposo y con el hijo en reposo;
   - pico con una foto de 10 MB y con un PDF de 5 MB;
   - tres subidas simultáneas;
   - un archivo rechazado y otro por encima del límite;
   - liberación al terminar y apagado del hijo a los 60 s;
   - sin OOM, reinicios ni degradación del resto del servicio.

### 14.9 Frontera padre/hijo en el artefacto (F-C3-10, 2026-12-14)

- **Síntoma en TESTING** (`acec15e6`, DeliGO Copy `51932615`): la primera subida respondió 500 con «Failed to load
  external module sharp-20c6a5da84e2135f … libvips-cpp.so.8.18.8: cannot open shared object file».
- **Causa:**
  - `subida.ts` y `procesador/pool.ts` importaban `detectarTipo` y `sha256Hex` desde `procesar.ts`;
  - `procesar.ts` importa `imagen.ts` (sharp) y `pdf.ts` (@cantoo/pdf-lib);
  - Turbopack dejó sharp como externo de la ruta, y el trazado de Next no copió la libvips nativa;
  - la ruta fallaba al evaluarse, antes de autenticar y de lanzar el hijo.
- **Corrección** (mínima, sin cambios de arquitectura, aislamiento, límites ni dependencias):
  - `procesador/tipo.ts` contiene la detección por bytes, el hash y el tipo del resultado, sólo con `node:crypto`;
  - el servidor importa `./tipo`;
  - `procesar.ts` queda exclusivo del hijo.
- **Invariante:** el servidor nunca importa, ni siquiera de forma transitiva, sharp, `@img/*`, `@cantoo/pdf-lib` ni los
  módulos del hijo. Esas dependencias viven sólo en `procesador-adjuntos/`, con su copia completa de `@img`.
- **Regresión:**
  - `frontera-servidor.test.ts` recorre el grafo de importaciones desde `src/app`;
  - el paso del CI «Servidor standalone sin el procesamiento de adjuntos» revisa el servidor compilado y la libvips
    del hijo.

### 14.7 Estado

`F19_C3_A1_CERTIFIED_IN_TESTING_OFF` (2026-12-14, `d387ff75`; ver la certificación). Siguiente: C3-B (§4), con autorización.

---

## 15. Implementación de C3-B (2026-12-14)

Autorización del operador «T7-F19-C3-B — Implementación autorizada», conforme a §4 y al alcance de la certificación de
A1 (§6). Sin migraciones, sin cambios en la ruta de ubicación del repartidor, sin promoción.

### 15.1 Qué se implementó

- **Núcleos compartidos** en `src/lib/pedido-acciones-comprador.ts`: `cancelarPorComprador` y
  `confirmarRecepcionPorComprador`, más las envolturas con su transacción y los avisos posteriores al commit.
  - Salen de `PUT /api/cliente/pedidos/[id]` con los mismos estados, CAS, mensajes, códigos HTTP y efectos para la
    cuenta: `aplicarEfectosCancelacion` (motivo `CANCELADO_CLIENTE`), incremento condicional de deuda, alerta de deuda
    dentro de la transacción y despacho posterior.
  - El pedido se bloquea `FOR UPDATE` al empezar, para los dos compradores.
  - La tolerancia se evalúa después del bloqueo con `clock_timestamp()`, en el mismo orden de comprobaciones que antes.
  - **F-C3-01:** la confirmación se reintenta hasta 3 veces, con una espera aleatoria de 20 a 80 ms, ante
    `P2034`/`40P01`/`40001`. Los errores de dominio no se reintentan.
- **Invitado:**
  - `bloquearAccesoPedidoInvitado` (`sesion-invitado.ts`) toma la sesión `FOR SHARE` y el permiso `FOR SHARE`, y
    después relee la autorización de C1 (permiso vigente, credencial no revocada y ventana);
  - el CAS exige `clienteId: null`.
- **Rutas** `POST /api/invitado/pedidos/[id]/cancelar` y `/confirmar`:
  - mismo origen y sólo la cookie invitada;
  - `private, no-store`;
  - 404 uniforme `PEDIDO_NO_DISPONIBLE`;
  - 409 con el mismo mensaje que la cuenta, para cualquier rechazo de negocio (estado, tolerancia, sin cupo de deuda);
  - la repetición de la confirmación responde el mismo éxito;
  - nunca consultan el interruptor;
  - avisos con `sourceClienteId: null` y el alias del pedido; sin pedido de reseña.
- **Interfaz:**
  - `detalle-pedido-invitado.tsx` muestra «Cancelar pedido» (con el mismo diálogo) y «Confirmar recepción», con las
    condiciones y los textos de la cuenta, y la leyenda «Recepción confirmada…»;
  - tras la acción se invalida `["invitado"]` y se emite la señal entre pestañas de C2; ante 404 el pedido sale de
    las listas;
  - el detalle expone `toleranciaCancelacion`, sólo para orientar la interfaz.
- **Contratos estáticos** actualizados a la nueva ubicación del sitio de cancelación del comprador (R3A-I2 y C2
  estado-revisado), con las mismas comprobaciones.

### 15.2 Pruebas

- **Nuevas:**
  - `pedido-acciones-comprador.test.ts` (puras): reintento, errores reintentables y condiciones visibles;
  - `t7-f19-c3-b-acciones.integration.test.ts`, en el CI sobre el PostgreSQL efímero con compras OFF:
    - cancelación con aviso y repetición 409;
    - tolerancia en la transacción y negocio con tolerancia 0;
    - 404 uniforme: otro invitado, sin cookie, sólo la cuenta, permiso revocado, sesión cerrada, pedido de cuenta y
      fuera de la ventana;
    - 403 de otro origen;
    - deuda una sola vez y repetición idempotente;
    - 4 confirmaciones concurrentes;
    - rollback sin cupo;
    - contrato de la cuenta;
    - entrelazado confirmación ↔ ubicación con dos conexiones reales.
- **Ajustadas** (campo nuevo del detalle): las listas de claves de `acceso-comprador-pedido.test.ts` y de
  `t7-f19-c1-acceso.integration.test.ts`.

### 15.3 Matriz breve de certificación manual en TESTING

**Promovida el 2026-12-14:** `f8fee4e8` en DeliGO Copy `87b5b5e2`, CI 49376454830, 81 migraciones, OFF/OFF. La matriz
operativa con pasos exactos y la preparación mínima de datos está en
`deligo-testing-backups\F19-C3-B-MATRIZ-CERTIFICACION-TESTING.txt`.

Interruptor de compras invitadas OFF y pedidos invitados QA ya existentes.

| # | Caso | Esperado |
|---|---|---|
| B1 | El invitado cancela un pedido «Recibido» dentro de la tolerancia | Diálogo de la cuenta; «Pedido cancelado»; el negocio recibe el aviso con el alias; estado «Cancelado» en las dos pestañas |
| B2 | Cancelar fuera de la tolerancia (o con el pedido ya «Preparando») | El botón no aparece; si la pantalla estaba abierta, el servidor responde con el mensaje de la cuenta y el detalle se actualiza |
| B3 | El negocio pasa un pedido a «En camino» o «Listo para retirar»; el invitado confirma la recepción | «¡Recepción confirmada!…»; aparece la leyenda; la deuda del negocio sube una sola vez (consulta de sólo lectura) |
| B4 | Doble toque o dos pestañas sobre «Confirmar recepción» | Un solo efecto y un solo aviso |
| B5 | Pedido de otro navegador, o tras cerrar la sesión invitada | 404 «Este pedido ya no está disponible» |
| B6 | Regresión de la cuenta: cancelar y confirmar desde «Mis pedidos» de una cuenta | Igual que antes |

**Resultado (2026-12-14):** certificada 6/6 por el operador, con deuda 1050 → 1150 → 1250 (una tarifa por
confirmación) y sin 5xx. Detalle y limitaciones en
[T7_F19_C3_B_CERTIFICACION_TESTING.md](T7_F19_C3_B_CERTIFICACION_TESTING.md).

## 16. Implementación de C3-C (2026-12-14)

Autorización del operador «Autorizo la implementación de C3-C según el diseño técnico aprobado», con el alcance completo
(incluido compartir comprobantes desde el teléfono) y M82 desarrollada y probada sólo en bases efímeras. Fuente: §5,
§3.7–§3.9, §6.2 y el alcance de la certificación de C3-B §7. Sin promoción a `testing-codex` ni `main`.

### 16.1 Commits (rama funcional, push fast-forward)

- **C-lectura** `e10567bc`: M82, esquema, verificador, regla de enmascarado, proyecciones, descarga, borrado de cuenta,
  limpieza y la integración de M82.
- **C-escritura** `d7f3b2b3`: autoridad invitada, núcleo de texto, rutas, no leídos, interfaz, compartir comprobante y
  las pruebas nuevas conectadas al CI.

### 16.2 M82 (`20261214200000_t7_f19_c3_c_chat_invitado`, SHA-256 `281df8db…3d13214`)

- `chat_mensajes`: `autorInvitado` BOOLEAN NOT NULL DEFAULT false, `enmascaradoEn` TIMESTAMP(3), `autorTipo`,
  `autorRef`, `claveIdempotencia` UUID y `huellaIdempotencia` CHAR(64). Las filas existentes quedan en false/NULL.
- 4 CHECK agregados `NOT VALID` y después `VALIDATE`:
  - autoría invitada sólo con `remitente='cliente'`;
  - `autorTipo` en cliente / invitado / negocio / pyr_terminal / pyr_personal;
  - autor completo (tipo y referencia juntos; `invitado` exige `autorInvitado`);
  - una clave de idempotencia exige autor y huella.
- Índice único parcial `(pedidoId, autorTipo, autorRef, claveIdempotencia)` con clave, e índice
  `(autorTipo, autorRef, fecha)`.
- Trigger `c3_mensaje_autoria_inmutable`: la autoría y la idempotencia no cambian; `enmascaradoEn`, una vez fijado,
  no se revierte ni se mueve.
- **Desvío registrado:** `enmascaradoEn` es TIMESTAMP(3) (convención del repositorio), no timestamptz.
- **Índices dentro de la transacción de Prisma** (sin `CONCURRENTLY`). La decisión se confirma con el conteo de
  sólo lectura de `chat_mensajes` antes de promover; Production necesita su propio conteo, en una sesión separada del
  operador.

### 16.3 Qué se implementó

- **Enmascarado** (`adjuntos-chat/enmascarado.ts`, regla pura única): se enmascara si `enmascaradoEn` no es nulo, o si
  es una fila de cliente sin cuenta que no es invitada (compatibilidad anterior a M82).
  - El borrado de cuenta fija `enmascaradoEn`.
  - La limpieza de cuentas eliminadas no toca mensajes invitados.
  - Las proyecciones de cuenta, Terminal y PyR exponen `autorInvitado`, sin otros cambios.
- **Autoridad invitada** (`autoridadInvitado`): `autorTipo='invitado'` y `autorRef` = id de sesión.
  - Se revalida bajo el bloqueo del pedido con la MISMA sesión (`bloquearAccesoPedidoInvitado` con sesión esperada) y
    el chat abierto.
  - Orden de bloqueos: pedido `FOR UPDATE` → sesión y acceso `FOR SHARE` → `limites_actor`.
- **Núcleo de texto** `crearMensajeChat` (`adjuntos-chat/mensajes.ts`): una transacción con bloqueo, revalidación,
  idempotencia por clave y huella SHA-256 (misma huella → mismo mensaje; otra → 409), límites y `chatRevision + 1`.
- **Rutas invitadas** (`/api/invitado/pedidos/[id]/chat`): mismo origen, `private, no-store`, 404 uniforme
  `PEDIDO_NO_DISPONIBLE` y nunca consultan el interruptor de compras.
  - `GET ?knownRevision=n`: camino barato si la revisión no cambió; lectura completa con marca de leídos del negocio y
    el repartidor.
  - `POST`: texto con `Idempotency-Key` obligatoria; 201 nuevo / 200 repetición; 409 `CHAT_CERRADO` o
    `IDEMPOTENCIA_CONFLICTO`; 429 `LIMITE_MENSAJES`.
  - `POST …/adjunto`: `subirAdjuntoChat` con la autoridad invitada.
  - `GET …/adjuntos/[adjuntoId]`: descarga con integridad por la autoridad privada de A1; 503 si no se pudo obtener;
    nunca redirige.
  - Los avisos al negocio salen con `sourceClienteId` nulo, reutilizando el push existente.
- **Límites del invitado:** texto 10 por minuto por pedido y 100 por día por sesión, 2000 caracteres; adjuntos 5 por
  minuto y 20 por día por pedido, 40 por día por sesión (`CUOTAS.invitado`).
  - **Desvío registrado:** un texto de más de 2000 caracteres responde 400 `TEXTO_EXTENSO` (no 429).
- **No leídos sin sondeo nuevo:** `chatNoLeidos` en el resumen, el listado (por pedido) y el detalle invitados, en el
  mismo snapshot. La burbuja suma el total invitado al de la cuenta.
- **Interfaz:**
  - botón «Chat con el negocio» con indicador en el detalle invitado; hoja propia que reutiliza `MessageBubble` de
    `ChatView`;
  - sondeo de 10 s sólo con la hoja abierta y la página visible, espera creciente hasta 60 s ante fallos; cerrada,
    no hace ninguna consulta;
  - claves de idempotencia estables por contenido (un doble toque no duplica);
  - un cambio de generación cierra la hoja; un 404 la cierra y quita el pedido;
  - las tarjetas del listado muestran el indicador de mensajes.
  - **Desvío registrado:** no se inyectó un transporte en `ChatView` (la cuenta conserva su componente intacto); el
    chat se abre desde el detalle, al que lleva el panel rápido de C2.
- **Compartir comprobante** (`share-target-flow.tsx`): ofrece los pedidos activos del listado invitado; si falla la
  lista de la cuenta pero hay pedidos invitados, se ofrecen igual; el envío va por la ruta invitada y «Ir al chat»
  abre la pestaña invitada.
- **Sin cambios:** chat de la cuenta (su `POST` de texto no adoptó el núcleo ni la idempotencia, queda pendiente),
  rutas de texto de PyR, Terminal, permisos del negocio y la ruta de ubicación del repartidor.

### 16.4 Pruebas

- **Nuevas:**
  - `t7-f19-c3-c-chat.test.ts` (unitarias y contratos estáticos): 13/13 local;
  - `adjuntos-chat/m82.integration.test.ts`: compatibilidad de inserciones anteriores, CHECK, índice único, trigger y
    verificador;
  - `t7-f19-c3-c-chat.integration.test.ts` (compras OFF en todo el archivo): texto, autoría, aviso sin cuenta de
    origen, idempotencia y conflicto, 400/403, matriz de 404, la ruta de la cuenta da 403 a un pedido invitado,
    leídos, revisión y no leídos, chat cerrado y fuera de ventana, 429, 4 envíos concurrentes con la misma clave,
    revocación mientras espera el bloqueo, adjunto (subida, repetición, descarga y sesión ajena), enmascarado y
    limpieza, verificador.
- **Ajustadas de forma aditiva:** listas de claves con `chatNoLeidos` y `autorInvitado`, fixture de realtime, las
  rutas del contrato de privacidad de A0 y los inventarios de migraciones de T7-F1, F2 y F4 (M82 como migración 82,
  igual que se hizo con M79 y M81).
- **CI:** el run 49394954157 sobre `d7f3b2b3` falló en el inventario de migraciones de T7-F1 (faltaba M82). Se corrigió
  en el commit siguiente; el CI corta en el primer paso fallido, así que el resultado de referencia es el del commit
  posterior.
- **PostgreSQL 18 local efímero con las 82 migraciones:** M82 5/5 y chat invitado 10/10; también pasaron las
  integraciones afectadas: M80 21/21, M81 7/7, retención 10/10, subida 12/12, chat del borrado de cuenta 18/18,
  C1 14/14, C2 9/9 y C3-B 10/10. Ese ensayo encontró dos defectos de la propia etapa, ya corregidos:
  - el 404 de la descarga invitada no usaba el cuerpo uniforme;
  - la prueba necesitaba sustituir el almacén privado del runtime (la descarga certificada de A1 no cambia).
- **Fallos locales preexistentes, ajenos a C3-C:** `client-account-deletion.test.ts` (su mock de `$queryRaw` no
  admite el `Prisma.sql` de A1; no está en el CI), `negocio-salon.test.ts` (requiere `DATABASE_URL`) y una aserción
  CRLF de `chat-consumer-static-contract.test.ts` en la copia de Windows.
- `bunx tsc`, `bunx eslint` de lo tocado y `git diff --check`: código de salida 0.

### 16.5 Preparación de la promoción (no ejecutada)

Script `deligo-testing-backups\respaldar-y-verificar-m82-f19-c3-c-testing.ps1`, basado en el de M80/M81 (conexión de
sólo lectura, URL oculta):

- `-Fase Conteo`: identidad, migraciones, OFF/OFF, M82 ausente, filas y tamaño de `chat_mensajes`.
- `-Fase Respaldo`: 81 migraciones, M82 ausente, catálogo y huellas, `pg_dump` con inventario, lectura completa y
  SHA-256; ensayo en PostgreSQL 18 local efímero con `prisma migrate deploy` (sólo M82, con duración), datos y
  catálogo históricos idénticos y verificador de M82 en PASS.
- `-Fase Postdeploy -Referencia <carpeta>`: 82 migraciones con el checksum de Git, catálogo y huellas frente al
  respaldo, objetos nuevos idénticos al ensayo y verificador en PASS.

### 16.6 Matriz breve de certificación manual en TESTING (MC3-11 a MC3-14)

Requiere aplicar M82 en TESTING (respaldo y ensayo previos) y una ventana breve de compras invitadas para crear un
pedido desde la interfaz.

| # | Caso | Esperado |
|---|---|---|
| MC3-11 | El invitado y el negocio se escriben, con una imagen y un PDF; el negocio responde con la hoja cerrada | Mensajes en los dos lados; el indicador del invitado aparece en la burbuja, la tarjeta y el detalle, y se limpia al abrir; un solo aviso por mensaje; SQL: `autorTipo='invitado'`, `clienteId` nulo |
| MC3-12 | Compartir un comprobante desde el teléfono como invitado | El pedido aparece como destino; el mensaje queda vinculado con autoría invitada |
| MC3-13 | Cerrar la sesión invitada y reintentar la descarga o el envío | 404 «Este pedido ya no está disponible» |
| MC3-14 | Cuenta e invitado en el mismo navegador, en dos pestañas | Sin mezcla de chats ni de indicadores; el chat de la cuenta funciona igual que antes |

### 16.7 Estado

Implementada, revisada y promovida a TESTING el 2026-12-14 (`c1a0f580`, M82 aplicada en el despliegue `49b84c04`).
**Certificada en TESTING OFF el 2026-12-15** sobre `15acee70` (incluye la corrección F-C3-14 del evento realtime);
MC3-11 a MC3-14 aprobadas. Respaldo, ensayo (incluida la incompatibilidad PostgreSQL 18.6/18.7,
F-C3-13), despliegue y matriz: [T7_F19_C3_C_CERTIFICACION_TESTING.md](T7_F19_C3_C_CERTIFICACION_TESTING.md).
Production intacta.

### 16.8 Ajustes de la revisión independiente (2026-12-14)

Revisión de `d36fe239` (CI 182/182). Aceptados: `enmascaradoEn` TIMESTAMP(3), 400 para el texto extenso y la hoja
invitada propia que reutiliza `MessageBubble`. Ajustes pedidos antes de promover:

1. **Compartir comprobante:**
   - la lista de destinos separa visualmente «Pedidos de tu cuenta» y «Pedidos como invitado» (sólo cuenta: una lista
     sin título, como antes);
   - cada familia tiene su propio tope, así que los pedidos invitados no quedan fuera por las conversaciones de la
     cuenta;
   - «Ir al chat» de un pedido invitado abre la conversación de ESE pedido:
     `/cliente/mis-pedidos?pestana=invitado&chatInvitado=<id>` abre su detalle con la hoja del chat. El parámetro se
     consume una vez y se quita de la URL. No se usa `?chat=`, que es del chat global de la cuenta. La cuenta sigue
     por `?chat=`.
2. **Compositor con el pedido terminado:** se reprodujo por análisis del código. Un cambio de estado no incrementa
   `chatRevision`, y el camino barato (`unchanged`) no informaba el estado, así que con la hoja abierta el compositor
   seguía visible hasta el primer envío rechazado.
   - Corrección: `unchanged` incluye `abierto`, y el cliente pasa `previo` a `abierto: false` (nunca lo reabre).
   - La integración nueva (pedido `en_camino` → `entregado` sin cambiar la revisión) habría fallado con el código
     anterior, que no devolvía `abierto`.
3. **Tarea obligatoria de C3-D:** el `POST` de texto de la cuenta y las rutas de texto de PyR adoptan
   `crearMensajeChat`, conservando sus contratos (respuestas, códigos, avisos, realtime y `chatRevision`). Se hace
   antes de certificar F19 integralmente.
4. **F-C3-12** queda para resolver antes de Production ([FINDINGS](FINDINGS.md)).

Pruebas de los ajustes:
- unitarias de C3-C 16/16;
- C2 UI 10/10, C2 comportamiento 9/9, C2 acceso unificado 36/36 y su contrato 26/26, share-target 6/6;
- integración del chat invitado 11/11 sobre PostgreSQL 18 efímero;
- `bunx tsc`, `bunx eslint` de lo tocado y `git diff --check` en 0.

Un contrato de C2 prohíbe el identificador `abrirChat` en el código invitado: la prop nueva se llama
`abrirHojaChat`.

## 17. Implementación de C3-D (2026-12-15)

Plan aprobado por el operador tras la revisión independiente, con dos decisiones: realtime para los mensajes de la
Terminal y del personal PyR, y adopción de los seis estados activos canónicos de PyR. Sin migraciones (M82 ya admite
la autoría de todas las familias). Rama funcional; sin promover.

### 17.1 Qué se implementó

- **Núcleo compartido para el texto de las tres familias.** `src/app/api/chat/mensajes/[pedidoId]/route.ts` (cliente y
  dueño), `src/app/api/operaciones/pyr/mensajes/[pedidoId]/route.ts` (Terminal) y
  `src/app/api/operativo/pyr/pedidos/[id]/mensajes/route.ts` (personal) escriben sólo con `crearMensajeChat` y su
  autoridad (`autoridadCuenta`, `autoridadTerminal`, `autoridadPersonal`), sin clave de idempotencia ni límites del
  núcleo: cada una conserva sus comprobaciones previas, su límite en memoria y sus respuestas. Ya no queda ningún
  `chatMensaje.create` en el código de producción.
- **Saneado único.** Las tres rutas usan `sanearTextoChat` (`admision.ts`) y dejan sus copias locales del escape de HTML
  y del filtro de teléfonos (el patrón era idéntico carácter por carácter).
- **Mapeo de resultados.** Cuenta: `cerrado` → 400 «No se puede chatear en un pedido finalizado» (el de siempre),
  `sin_acceso` → 403 «Sin acceso a este chat». Terminal: rechazo del núcleo → se revalida el acceso; revocada o sin
  scope → su respuesta (401/403); vigente → 409 genérico. Personal: igual, con 401/403 con estado o 404 genérico. Un
  resultado imposible sin clave ni límites (`conflicto`, `limite`) termina en 500.
- **`revalidarLectura` de la cuenta** (`actores.ts`): distingue «chat cerrado» de «sin acceso» para el 400. Lee la
  sesión sin bloquear (`sesionCuenta(..., false)`), así que no agrega bloqueos sobre sesiones ni clientes después del
  pedido. Sólo la usa `crearMensajeChat`; las subidas de A1 no cambian.
- **Autoría privada.** Los mensajes nuevos guardan `autorTipo`/`autorRef`: cliente → su id (y `clienteId`), dueño → el
  negocio, Terminal → la terminal, personal → la cuenta operativa. `MENSAJE_FUENTE_SELECT` no los selecciona; ninguna
  respuesta ni evento los expone. El histórico (autoría NULL) no se toca; el trigger de M82 impide cambiarla.
- **Realtime de PyR (decisión 1).** `avisos.publicarMensajeConfirmado(mensajeId)` relee el mensaje con la proyección
  permitida y lo publica con el contrato de la cuenta (`chat.message.created`, eventId = id del mensaje). Se llama una
  sola vez, después del commit, para el texto de la Terminal y del personal y para sus adjuntos nuevos (no en un replay).
  Best-effort: nunca lanza ni cambia la respuesta. Los avisos push no cambian.
- **Estados canónicos (decisión 2, cambio intencional).** El texto de la Terminal y del personal admitía los cuatro
  estados literales `recibido`, `preparando`, `en_camino`, `listo_para_retirar`; ahora admite los seis de
  `PYR_ACTIVE_ESTADOS_NO_MESA` (se suman `aceptado` y `esperando_repartidor`), igual que su GET, el listado y sus
  adjuntos. Cubierto por el contrato estático y por la integración (los seis estados, en las dos familias).

### 17.2 Orden de bloqueo (punto 4 de la revisión)

- `crearMensajeChat` bloquea el pedido FOR UPDATE, revalida la autoridad (FOR SHARE) e inserta una fila nueva: no toca
  filas existentes de `chat_mensajes`. El GET de la cuenta y los GET de PyR bloquean filas de mensajes (marcado de
  leídos) y después el pedido. No hay ciclo entre ambos: el GET espera al envío o el envío espera al GET. La integración
  lo ejerce con envíos y marcados concurrentes (cuenta y Terminal): todos 200, sin abortos.
- Antes de C3-D el envío de la cuenta tampoco bloqueaba el pedido primero; C3-D no agrega ningún orden nuevo con filas
  de mensajes.
- Se encontró un orden mixto **preexistente** que C3-D no cambia: los GET con marcado de leídos y la eliminación de
  cuenta van mensajes → pedido, y la limpieza de mensajes de cuentas eliminadas (`limpieza.ts`) va pedido → mensajes.
  Pasar sólo el GET a pedido → mensajes crearía un ciclo nuevo con la eliminación de cuenta. Queda registrado como
  **F-C3-17** con una propuesta conjunta; no se modificó.

### 17.3 Pruebas

- **Locales (sin base):** rutas de la cuenta 27/27, Terminal 13/13, personal 12/12, adjuntos PyR 13/13 y 21/21,
  adjuntos de la cuenta 8/8, contrato C3-D 11/11, contrato A0 10/10, C3-C 16/16, contrato realtime 6/6, publicación
  7/7, transiciones PyR 13/13. TypeScript con código de salida 0; ESLint de lo tocado y `git diff --check` limpios.
  Las fallas locales de `chat-consumer-static-contract` (finales de línea CRLF de esta copia) y de
  `client-account-deletion.test.ts` (F-C3-12) son las ya conocidas y no tocan archivos de C3-D.
- **Pruebas de rutas adaptadas:** un sustituto del núcleo con la misma forma de resultado reproduce su transacción
  sobre los mocks, así que H, I, PYR-REV-01/02/11 siguen comprobando creación y revisión en una transacción; se suman
  delegación con la autoridad correcta, saneado, mapeo de cada resultado y la publicación realtime. Ninguna prueba se
  quitó. Dos contratos cambiaron a propósito: C3-C ya no exige que las rutas eviten el núcleo (conserva el aislamiento
  del invitado) y A0 exige la relectura con la proyección. El mock canónico de `@/lib/auth` suma `hashSessionToken` y
  `OPERATIONAL_SESSION_USER_TYPE`.
- **Integración nueva sobre PostgreSQL, sólo en el CI** (`t7-f19-c3-d-chat.integration.test.ts`, rutas reales): autoría
  y chatRevision de cliente y dueño con el histórico intacto; Terminal y personal en los seis estados; fuera de alcance
  (terminado, otro negocio, mesa) con 400/403/409/404 y sin mensaje; revocación de sesión, Terminal y área PyR y
  finalización del pedido entre la comprobación previa y el bloqueo, con dos conexiones; envíos y marcados de leídos
  concurrentes; eliminación de cuenta sobre mensajes del núcleo (enmascarado, autoría inmutable, texto neutro para el
  negocio); verificador de M82 con invariantes en 0. Dos pasos nuevos en el workflow.

### 17.4 Matriz breve de certificación manual en TESTING (MD-1 a MD-5)

Compras invitadas y cobertura OFF; sin migración, sin respaldo.

| # | Prueba | Resultado esperado |
|---|---|---|
| MD-1 | El cliente escribe en un pedido activo de su cuenta, con el chat del negocio abierto | Aparece en vivo en el negocio; aviso al negocio |
| MD-2 | El dueño responde | Aparece en vivo en el cliente; aviso al cliente |
| MD-3 | La Terminal PyR responde con texto y con un adjunto, también en un pedido «Aceptado» | Texto y adjunto aparecen en vivo en el cliente, una sola vez cada uno (nuevo); aviso al cliente |
| MD-4 | El personal PyR responde con texto y con un adjunto, también en «Esperando repartidor» | Igual que MD-3 |
| MD-5 | Pedido entregado: intentar escribir desde los tres | Cuenta 400 «finalizado»; Terminal 409; personal 404; ningún mensaje |

Evidencia: logs de chat en vivo con `result=published` para cada mensaje, ningún 5xx, y una consulta de sólo lectura
con la autoría de los mensajes nuevos (sin texto) y las invariantes de M82 en 0.

### 17.5 Idempotencia: alcance

La protección contra reintentos duplicados de los adjuntos (clave `Idempotency-Key` de A1: el mismo envío devuelve el
mismo mensaje y no se vuelve a publicar) **no** se extiende al texto. El texto de la cuenta, de la Terminal y del
personal PyR sigue sin clave de idempotencia (`clave: null`), como antes de C3-D: un reintento del cliente crea otro
mensaje. Sólo el texto invitado usa la clave del núcleo. Darle idempotencia al texto de la cuenta y de PyR sería un
cambio de contrato aparte (el cliente tendría que enviar la clave), no autorizado.

### 17.6 Promoción a TESTING (2026-12-15)

Revisión independiente aprobada (CI 49462909821, 185/185). `testing-codex` avanzó por fast-forward de `15acee70` a
`23a09780` a las 04:37Z, sin cambios en `prisma/`. CI de `testing-codex` 49464465329 en verde. DeliGO Copy `0c006d3d` SUCCESS («82 migrations
found», «No pending migrations to apply.», listo 04:39:01Z); chat en vivo `6a81f243` y Review Moderation Expiry
SUCCESS; Mesa Occupancy Cron SKIPPED. OFF/OFF; sin errores ni 5xx después del arranque. Certificación MD-1 a MD-5
preparada; resultado en §17.7. F-C3-17 queda
como obligatorio antes de Production; F19-C4 no empieza hasta certificar C3-D.

### 17.7 Estado — CERTIFICADA EN TESTING OFF (2026-12-15)

MD-1 a MD-5 aprobadas (operador, 2026-12-15); revisión independiente de Railway desde 04:39Z: 8 publicaciones con ids únicos, 0 rechazos, POST 400 en el pedido finalizado uqqk6f; evidencia SQL 04:59:32Z: 82 migraciones, OFF/OFF, 8 mensajes de uqqk6f (1 cliente, 1 negocio, 4 pyr_terminal, 2 pyr_personal), 2 adjuntos PDF vinculados, 7 avisos al cliente y 1 al negocio, invariantes en 0, ningún mensaje posterior a la finalización. Hallazgo nuevo no bloqueante: F-C3-18 (historial de la Terminal PyR fuera de orden cronológico). F-C3-12 y
F-C3-17 siguen obligatorios antes de Production. Sigue el diseño de F19-C4 (sin implementar). F-C3-12
sigue siendo obligatorio antes de Production; F-C3-15 y F-C3-16 siguen registrados, sin implementar.
